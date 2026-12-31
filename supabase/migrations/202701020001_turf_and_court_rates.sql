-- Whole-hour turf discounts and badminton add-ons.
alter table public.pricing add column if not exists multi_hour_rate integer
  check (multi_hour_rate is null or multi_hour_rate > 0);
alter table public.bookings add column if not exists racket_required boolean not null default false;
alter table public.bookings add column if not exists price_breakdown jsonb;

update public.pricing set
  rate = case when start_time < time '17:00' then 1099 else 1299 end,
  multi_hour_rate = case when start_time < time '17:00' then 999 else 1199 end
where sport in ('Football','Cricket') and active;

-- Replace the old shuttle-inclusive court prices with base court rates.
update public.pricing set active=false where sport='Badminton' and active;
insert into public.pricing(resource_id,sport,start_time,end_time,rate,shuttle_required)
select id,'Badminton',time '05:00',time '17:00',349,false
from public.resources where resource_name='badminton_court'
union all
select id,'Badminton',time '17:00',time '23:59:59',399,false
from public.resources where resource_name='badminton_court';

-- Preserve the final hour ending at midnight.
create or replace function public.create_booking_hold(p_name text,p_phone text,p_email text,p_sport text,p_date date,p_start time,p_end time,p_shuttle boolean,p_amount integer)
returns table(booking_id uuid,booking_reference text,hold_expires_at timestamptz) language plpgsql security definer set search_path=public,extensions as $$
declare v_resource uuid;v_id uuid;v_expiry timestamptz:=now()+interval '8 minutes';v_slot time;
begin
 if p_date<(now() at time zone 'Asia/Kolkata')::date or p_start<time '05:00' or p_end<=p_start or p_end>time '24:00' then raise exception 'Invalid date or operating hours';end if;
 if extract(epoch from(p_end-p_start))::int%3600<>0 then raise exception 'Bookings must use full hourly slots';end if;
 if p_sport not in('Football','Cricket','Badminton') then raise exception 'Unsupported sport';end if;
 if (p_sport='Badminton')<>(p_shuttle is not null) then raise exception 'Invalid shuttle choice';end if;
 select id into v_resource from resources where resource_name=case when p_sport='Badminton' then 'badminton_court' else 'shared_turf' end and active;
 if v_resource is null then raise exception 'Resource unavailable';end if;
 if exists(select 1 from blocked_slots b where b.resource_id=v_resource and b.booking_date=p_date and b.start_time<p_end and b.end_time>p_start) then raise exception 'One or more selected slots are blocked';end if;
 update payment_holds set status='expired' where status='active' and expires_at<=now();
 delete from booking_slots s using payment_holds h where s.booking_id=h.booking_id and h.status='expired' and s.status='held';
 insert into bookings(customer_name,customer_phone,customer_email,sport,resource_id,booking_date,start_time,end_time,duration,shuttle_required,total_amount)
 values(trim(p_name),trim(p_phone),lower(trim(p_email)),p_sport,v_resource,p_date,p_start,p_end,extract(epoch from(p_end-p_start))/3600,p_shuttle,p_amount) returning id into v_id;
 begin
  v_slot:=p_start;
  while v_slot<p_end loop
   insert into booking_slots(booking_id,resource_id,booking_date,slot_start,slot_end,status) values(v_id,v_resource,p_date,v_slot,case when v_slot=time '23:00' then time '24:00' else v_slot+interval '1 hour' end,'held');
   if v_slot=time '23:00' then exit; end if; v_slot:=v_slot+interval '1 hour';
  end loop;
 exception when exclusion_violation then delete from bookings where id=v_id;raise exception 'One or more selected slots are no longer available';
 end;
 insert into payment_holds(booking_id,resource_id,booking_date,start_time,end_time,expires_at) values(v_id,v_resource,p_date,p_start,p_end,v_expiry);
 return query select b.id,b.booking_reference,v_expiry from bookings b where b.id=v_id;
end $$;
