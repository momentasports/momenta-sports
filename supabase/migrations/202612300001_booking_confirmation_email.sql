-- Queue one confirmation for each newly confirmed booking. Existing bookings are not emailed.
create table public.booking_email_outbox (
  booking_id uuid primary key references public.bookings(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','processing','sent','failed','skipped')),
  attempts integer not null default 0,
  first_attempt_at timestamptz,
  next_attempt_at timestamptz not null default now(),
  lease_until timestamptz,
  provider_id text,
  last_error text,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.booking_email_outbox enable row level security;
grant select, update on public.booking_email_outbox to service_role;

create function public.enqueue_booking_confirmation() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.booking_status = 'confirmed' then
    if tg_op = 'INSERT' then
      insert into public.booking_email_outbox(booking_id,status,last_error)
      values(new.id,case when nullif(trim(new.customer_email),'') is null then 'skipped' else 'pending' end,
        case when nullif(trim(new.customer_email),'') is null then 'Customer email missing' end)
      on conflict (booking_id) do nothing;
    elsif old.booking_status is distinct from 'confirmed' then
      insert into public.booking_email_outbox(booking_id,status,last_error)
      values(new.id,case when nullif(trim(new.customer_email),'') is null then 'skipped' else 'pending' end,
        case when nullif(trim(new.customer_email),'') is null then 'Customer email missing' end)
      on conflict (booking_id) do nothing;
    end if;
  end if;
  return new;
end $$;
create trigger booking_confirmation_queue after insert or update of booking_status on public.bookings
for each row execute function public.enqueue_booking_confirmation();

create function public.claim_booking_emails(p_limit integer default 10)
returns table(booking_id uuid, attempt integer) language plpgsql security definer set search_path = public as $$
begin
  update public.booking_email_outbox o set status='failed', last_error='Retry window expired', lease_until=null
    where (o.status='pending' or (o.status='processing' and o.lease_until<=now()))
      and o.first_attempt_at < now()-interval '20 hours';
  return query
  with due as (
    select o.booking_id from public.booking_email_outbox o
    where (o.status='pending' and o.next_attempt_at<=now())
       or (o.status='processing' and o.lease_until<=now())
    order by o.next_attempt_at for update skip locked limit greatest(1,least(p_limit,20))
  )
  update public.booking_email_outbox o set status='processing', attempts=o.attempts+1,
    first_attempt_at=coalesce(o.first_attempt_at,now()), lease_until=now()+interval '5 minutes'
  from due where o.booking_id=due.booking_id returning o.booking_id,o.attempts;
end $$;
revoke all on function public.claim_booking_emails(integer) from public,anon,authenticated;
grant execute on function public.claim_booking_emails(integer) to service_role;

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;
-- The job starts sending once the worker token and email provider are configured.
select cron.schedule('momenta-booking-emails','* * * * *', $job$
  select net.http_post(
    url := 'https://zqcveuuyurwxfjksvzbp.supabase.co/functions/v1/send-booking-emails',
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || decrypted_secret),
    body := '{}'::jsonb
  ) from vault.decrypted_secrets where name='momenta_booking_mail_token'
    and exists (select 1 from public.booking_email_outbox o where
      (o.status='pending' and o.next_attempt_at<=now()) or
      (o.status='processing' and o.lease_until<=now()));
$job$);
