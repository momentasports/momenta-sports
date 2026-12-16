-- Admin workflow, offline walk-ins, manually collected payment, enquiry inbox, and slot maintenance.
alter table public.bookings alter column customer_email drop not null;
alter table public.bookings add column booking_mode text not null default 'online' check(booking_mode in ('online','offline'));
alter table public.bookings add column amount_paid integer not null default 0 check(amount_paid>=0);
alter table public.bookings add column payment_method text check(payment_method in ('online','cash','upi','card','bank_transfer','other'));
alter table public.bookings add column admin_notes text not null default '';
alter table public.bookings add column razorpay_order_id text;
alter table public.bookings add constraint amount_paid_not_over_total check(amount_paid<=total_amount);
alter table public.enquiries add column read_at timestamptz;
alter table public.enquiries add column archived_at timestamptz;
alter table public.enquiries add column source text not null default 'website' check(source in ('website','admin'));
create index if not exists bookings_mode_idx on public.bookings(booking_mode,booking_date);

create or replace function public.admin_create_offline_booking(
 p_customer_name text,p_customer_phone text,p_customer_email text,p_sport text,p_booking_date date,
 p_start_time time,p_end_time time,p_total_amount integer,p_amount_paid integer,p_payment_method text,p_shuttle_required boolean default null,p_admin_notes text default ''
) returns table(id uuid,booking_reference text) language plpgsql security definer set search_path=public,extensions as $$
declare v_resource uuid;v_booking_id uuid;v_slot time;v_status public.payment_state;
begin
 if not public.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 if p_booking_date<current_date or p_start_time<time '05:00' or p_end_time<=p_start_time or p_end_time>time '24:00' then raise exception 'Invalid booking date or hours'; end if;
 if extract(epoch from(p_end_time-p_start_time))::int%3600<>0 then raise exception 'Use whole hourly slots'; end if;
 if p_sport not in('Football','Cricket','Badminton') then raise exception 'Unsupported sport'; end if;
 if p_total_amount<0 or p_amount_paid<0 or p_amount_paid>p_total_amount then raise exception 'Invalid payment amount'; end if;
 if p_payment_method not in('cash','upi','card','bank_transfer','other') then raise exception 'Choose a valid offline payment method'; end if;
 if (p_sport='Badminton')<>(p_shuttle_required is not null) then raise exception 'Badminton requires a shuttle choice; turf sports do not'; end if;
 select id into v_resource from public.resources where resource_name=case when p_sport='Badminton' then 'badminton_court' else 'shared_turf' end and active;
 if v_resource is null then raise exception 'Resource unavailable'; end if;
 v_status:=case when p_amount_paid=p_total_amount then 'paid'::public.payment_state when p_amount_paid=0 then 'unpaid'::public.payment_state else 'pending'::public.payment_state end;
 insert into public.bookings(customer_name,customer_phone,customer_email,sport,resource_id,booking_date,start_time,end_time,duration,shuttle_required,total_amount,amount_paid,payment_method,payment_status,booking_status,booking_mode,admin_notes)
 values(trim(p_customer_name),trim(p_customer_phone),nullif(lower(trim(coalesce(p_customer_email,''))),''),p_sport,v_resource,p_booking_date,p_start_time,p_end_time,extract(epoch from(p_end_time-p_start_time))/3600,p_shuttle_required,p_total_amount,p_amount_paid,p_payment_method,v_status,'confirmed','offline',coalesce(p_admin_notes,'')) returning bookings.id into v_booking_id;
 begin
  v_slot:=p_start_time;
  while v_slot<p_end_time loop
   insert into public.booking_slots(booking_id,resource_id,booking_date,slot_start,slot_end,status) values(v_booking_id,v_resource,p_booking_date,v_slot,v_slot+interval '1 hour','booked');
   v_slot:=v_slot+interval '1 hour';
  end loop;
 exception when exclusion_violation then
  raise exception 'This resource and time was just booked or blocked. Refresh and choose another slot';
 end;
 return query select b.id,b.booking_reference from public.bookings b where b.id=v_booking_id;
end $$;

create or replace function public.admin_reschedule_booking(p_booking_id uuid,p_booking_date date,p_start_time time,p_end_time time)
returns void language plpgsql security definer set search_path=public as $$
declare v_booking public.bookings%rowtype;v_slot time;v_slot_status public.slot_state;
begin
 if not public.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 if p_booking_date<current_date or p_start_time<time '05:00' or p_end_time<=p_start_time or p_end_time>time '24:00' then raise exception 'Invalid booking date or hours'; end if;
 if extract(epoch from(p_end_time-p_start_time))::int%3600<>0 then raise exception 'Use whole hourly slots'; end if;
 select * into v_booking from public.bookings where bookings.id=p_booking_id for update;
 if not found or v_booking.booking_status in('cancelled','expired') then raise exception 'Booking not found or inactive'; end if;
 v_slot_status:=case when v_booking.payment_status='paid' then 'booked'::public.slot_state else 'held'::public.slot_state end;
 delete from public.booking_slots where booking_id=p_booking_id;
 begin
  v_slot:=p_start_time;
  while v_slot<p_end_time loop
   insert into public.booking_slots(booking_id,resource_id,booking_date,slot_start,slot_end,status) values(p_booking_id,v_booking.resource_id,p_booking_date,v_slot,v_slot+interval '1 hour',v_slot_status);
   v_slot:=v_slot+interval '1 hour';
  end loop;
 exception when exclusion_violation then raise exception 'That time overlaps another booking or blocked slot';
 end;
 update public.bookings set booking_date=p_booking_date,start_time=p_start_time,end_time=p_end_time,duration=extract(epoch from(p_end_time-p_start_time))/3600,updated_at=now() where id=p_booking_id;
end $$;

create or replace function public.admin_block_resource_time(p_resource_name text,p_booking_date date,p_start_time time,p_end_time time,p_reason text default 'Offline closure')
returns uuid language plpgsql security definer set search_path=public as $$
declare v_resource uuid;v_block uuid;v_slot time;
begin
 if not public.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 if p_booking_date<current_date or p_start_time<time '05:00' or p_end_time<=p_start_time or p_end_time>time '24:00' then raise exception 'Invalid date or hours'; end if;
 if extract(epoch from(p_end_time-p_start_time))::int%3600<>0 then raise exception 'Use whole hourly slots'; end if;
 select id into v_resource from public.resources where resource_name=p_resource_name and active;
 if v_resource is null then raise exception 'Unknown resource'; end if;
 insert into public.blocked_slots(resource_id,booking_date,start_time,end_time,reason) values(v_resource,p_booking_date,p_start_time,p_end_time,coalesce(nullif(trim(p_reason),''),'Unavailable')) returning id into v_block;
 begin
  v_slot:=p_start_time;
  while v_slot<p_end_time loop
   insert into public.booking_slots(booking_id,resource_id,booking_date,slot_start,slot_end,status) values(null,v_resource,p_booking_date,v_slot,v_slot+interval '1 hour','blocked');
   v_slot:=v_slot+interval '1 hour';
  end loop;
 exception when exclusion_violation then raise exception 'The selected time already contains a booking or block';
 end;
 return v_block;
end $$;

create or replace function public.admin_unblock_resource_time(p_block_id uuid)
returns void language plpgsql security definer set search_path=public as $$
begin
 if not public.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 delete from public.booking_slots s using public.blocked_slots b where b.id=p_block_id and s.booking_id is null and s.status='blocked' and s.resource_id=b.resource_id and s.booking_date=b.booking_date and s.slot_start>=b.start_time and s.slot_end<=b.end_time;
 delete from public.blocked_slots where id=p_block_id;
end $$;

create or replace function public.admin_update_payment(p_booking_id uuid,p_amount_paid integer,p_payment_method text)
returns void language plpgsql security definer set search_path=public as $$
declare v_total integer;v_status public.payment_state;
begin
 if not public.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 select total_amount into v_total from public.bookings where id=p_booking_id for update;
 if not found then raise exception 'Booking not found'; end if;
 if p_amount_paid<0 or p_amount_paid>v_total then raise exception 'Payment amount must be between zero and the booking total'; end if;
 if p_payment_method not in('online','cash','upi','card','bank_transfer','other') then raise exception 'Invalid payment method'; end if;
 v_status:=case when p_amount_paid=v_total then 'paid'::public.payment_state when p_amount_paid=0 then 'unpaid'::public.payment_state else 'pending'::public.payment_state end;
 update public.bookings set amount_paid=p_amount_paid,payment_method=p_payment_method,payment_status=v_status,updated_at=now() where id=p_booking_id;
end $$;

create or replace function public.admin_set_enquiry_status(p_enquiry_id uuid,p_status public.enquiry_state)
returns void language plpgsql security definer set search_path=public as $$
begin
 if not public.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 update public.enquiries set status=p_status,read_at=case when p_status in('read','archived') then coalesce(read_at,now()) else null end,archived_at=case when p_status='archived' then now() else null end where id=p_enquiry_id;
end $$;

-- Private data is readable and writable only by authenticated admins. Public forms use Edge Functions.
create policy bookings_admin_select on public.bookings for select to authenticated using(public.is_admin());
create policy bookings_admin_update on public.bookings for update to authenticated using(public.is_admin()) with check(public.is_admin());
create policy enquiries_admin_select on public.enquiries for select to authenticated using(public.is_admin());
create policy enquiries_admin_update on public.enquiries for update to authenticated using(public.is_admin()) with check(public.is_admin());
create policy blocked_admin_select on public.blocked_slots for select to authenticated using(public.is_admin());
create policy profiles_self_select on public.profiles for select to authenticated using(id=auth.uid() or public.is_admin());
grant select on public.profiles,public.bookings,public.enquiries,public.blocked_slots to authenticated;
grant update on public.bookings,public.enquiries to authenticated;
grant execute on function public.admin_create_offline_booking(text,text,text,text,date,time,time,integer,integer,text,boolean,text) to authenticated;
grant execute on function public.admin_reschedule_booking(uuid,date,time,time) to authenticated;
grant execute on function public.admin_block_resource_time(text,date,time,time,text) to authenticated;
grant execute on function public.admin_unblock_resource_time(uuid) to authenticated;
grant execute on function public.admin_update_payment(uuid,integer,text) to authenticated;
grant execute on function public.admin_set_enquiry_status(uuid,public.enquiry_state) to authenticated;
revoke all on function public.admin_create_offline_booking(text,text,text,text,date,time,time,integer,integer,text,boolean,text) from public,anon;
revoke all on function public.admin_reschedule_booking(uuid,date,time,time) from public,anon;
revoke all on function public.admin_block_resource_time(text,date,time,time,text) from public,anon;
revoke all on function public.admin_unblock_resource_time(uuid) from public,anon;
revoke all on function public.admin_update_payment(uuid,integer,text) from public,anon;
revoke all on function public.admin_set_enquiry_status(uuid,public.enquiry_state) from public,anon;

create table public.public_rate_limits(
 fingerprint text primary key,
 window_started_at timestamptz not null default now(),
 hit_count integer not null default 0 check(hit_count>=0)
);
alter table public.public_rate_limits enable row level security;
create or replace function public.consume_public_rate_limit(p_fingerprint text,p_limit integer default 5,p_window_seconds integer default 1800)
returns boolean language plpgsql security definer set search_path=public as $$
declare v_count integer;
begin
 insert into public.public_rate_limits(fingerprint,window_started_at,hit_count) values(p_fingerprint,now(),1)
 on conflict(fingerprint) do update set window_started_at=case when public_rate_limits.window_started_at+make_interval(secs=>p_window_seconds)<=now() then now() else public_rate_limits.window_started_at end,
 hit_count=case when public_rate_limits.window_started_at+make_interval(secs=>p_window_seconds)<=now() then 1 else public_rate_limits.hit_count+1 end
 returning hit_count into v_count;
 return v_count<=p_limit;
end $$;
revoke all on function public.consume_public_rate_limit(text,integer,integer) from public,anon,authenticated;
grant execute on function public.consume_public_rate_limit(text,integer,integer) to service_role;

create or replace function public.admin_cancel_booking(p_booking_id uuid)
returns void language plpgsql security definer set search_path=public as $$
begin
 if not public.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 update public.bookings set booking_status='cancelled',updated_at=now() where id=p_booking_id and booking_status not in('cancelled','expired');
 if not found then raise exception 'Booking not found or already inactive'; end if;
 delete from public.booking_slots where booking_id=p_booking_id;
 update public.payment_holds set status='released' where booking_id=p_booking_id and status='active';
end $$;
grant execute on function public.admin_cancel_booking(uuid) to authenticated;
revoke all on function public.admin_cancel_booking(uuid) from public,anon;

create or replace function public.confirm_paid_booking(p_booking_id uuid,p_payment_reference text) returns void language plpgsql security definer set search_path=public as $$
begin
 update public.bookings set payment_status='paid',booking_status='confirmed',payment_reference=p_payment_reference,amount_paid=total_amount,payment_method='online',updated_at=now()
 where id=p_booking_id and payment_status='pending' and booking_status='pending'
 and exists(select 1 from public.payment_holds h where h.booking_id=p_booking_id and h.status='active' and h.expires_at>now());
 if not found then raise exception 'Booking hold is expired or booking cannot be confirmed'; end if;
 update public.booking_slots set status='booked' where booking_id=p_booking_id and status='held';
 if not found then raise exception 'Active slot hold not found'; end if;
 update public.payment_holds set status='paid' where booking_id=p_booking_id and status='active';
end $$;
revoke all on function public.confirm_paid_booking(uuid,text) from public,anon,authenticated;
grant execute on function public.confirm_paid_booking(uuid,text) to service_role;

create or replace function public.release_booking_hold(p_booking_id uuid)
returns void language plpgsql security definer set search_path=public as $$
begin
 update public.payment_holds set status='released' where booking_id=p_booking_id and status='active';
 delete from public.booking_slots where booking_id=p_booking_id and status='held';
 update public.bookings set booking_status='expired',payment_status='failed',updated_at=now() where id=p_booking_id and booking_status='pending' and payment_status='pending';
end $$;
revoke all on function public.release_booking_hold(uuid) from public,anon,authenticated;
grant execute on function public.release_booking_hold(uuid) to service_role;
alter publication supabase_realtime add table public.bookings;

create or replace function public.expire_stale_payment_holds()
returns integer language plpgsql security definer set search_path=public as $$
declare v_count integer;
begin
 update public.payment_holds set status='expired' where status='active' and expires_at<=now();
 get diagnostics v_count=row_count;
 delete from public.booking_slots s using public.payment_holds h where s.booking_id=h.booking_id and h.status='expired' and s.status='held';
 update public.bookings b set booking_status='expired',payment_status='failed',updated_at=now()
 where b.booking_status='pending' and b.payment_status='pending' and exists(select 1 from public.payment_holds h where h.booking_id=b.id and h.status='expired');
 return v_count;
end $$;
revoke all on function public.expire_stale_payment_holds() from public,anon,authenticated;
grant execute on function public.expire_stale_payment_holds() to service_role;

-- Grant the dashboard table privileges; each write remains protected by admin RLS policies.
grant select,insert,update,delete on public.packages,public.pricing,public.gallery,public.faqs,public.website_settings,public.resources to authenticated;
create policy settings_admin_all on public.website_settings for all to authenticated using(public.is_admin()) with check(public.is_admin());
create policy gallery_admin_select on public.gallery for select to authenticated using(public.is_admin());
create policy faqs_admin_select on public.faqs for select to authenticated using(public.is_admin());
create policy packages_admin_select on public.packages for select to authenticated using(public.is_admin());
create policy pricing_admin_select on public.pricing for select to authenticated using(public.is_admin());
create policy resources_admin_select on public.resources for select to authenticated using(public.is_admin());

insert into storage.buckets(id,name,public) values('momenta-gallery','momenta-gallery',false)
on conflict(id) do update set public=false;
create policy momenta_gallery_admin_read on storage.objects for select to authenticated using(bucket_id='momenta-gallery' and public.is_admin());
create policy momenta_gallery_admin_insert on storage.objects for insert to authenticated with check(bucket_id='momenta-gallery' and public.is_admin());
create policy momenta_gallery_admin_update on storage.objects for update to authenticated using(bucket_id='momenta-gallery' and public.is_admin()) with check(bucket_id='momenta-gallery' and public.is_admin());
create policy momenta_gallery_admin_delete on storage.objects for delete to authenticated using(bucket_id='momenta-gallery' and public.is_admin());
