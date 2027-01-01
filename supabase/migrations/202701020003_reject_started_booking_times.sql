-- Prevent online reservations for times that have already started in India.
create or replace function public.create_booking_hold(
 p_name text,p_phone text,p_email text,p_sport text,p_date date,
 p_start time,p_end time,p_shuttle boolean,p_amount integer
) returns table(booking_id uuid,booking_reference text,hold_expires_at timestamptz)
language plpgsql security definer set search_path=public,extensions as $$
declare
 v_resource uuid; v_id uuid; v_expiry timestamptz:=now()+interval '8 minutes';
 v_slot time; v_hours integer; v_count integer; v_base integer;
 v_racket boolean:=false; v_shuttle_cost integer:=0; v_lines jsonb;
begin
 if (p_date+p_start)<=(now() at time zone 'Asia/Kolkata') then raise exception 'This time has already started. Please choose a later slot.'; end if;
 if p_date<(now() at time zone 'Asia/Kolkata')::date or p_start<time '05:00'
    or p_end<=p_start or p_end>time '24:00' then raise exception 'Invalid date or operating hours'; end if;
 if extract(epoch from(p_end-p_start))::int%3600<>0 then raise exception 'Bookings must use full hourly slots'; end if;
 if p_sport not in ('Football','Cricket','Badminton') then raise exception 'Unsupported sport'; end if;
 if (p_sport='Badminton')<>(p_shuttle is not null) then raise exception 'Invalid shuttle choice'; end if;
 select r.id into v_resource from resources r
 where r.resource_name=case when p_sport='Badminton' then 'badminton_court' else 'shared_turf' end and r.active;
 if v_resource is null then raise exception 'Resource unavailable'; end if;
 if exists(select 1 from blocked_slots b where b.resource_id=v_resource and b.booking_date=p_date
    and b.start_time<p_end and b.end_time>p_start) then raise exception 'One or more selected slots are blocked'; end if;

 v_hours:=extract(epoch from(p_end-p_start))::int/3600;
 select coalesce(sum(q.rate*q.quantity),0),coalesce(sum(q.quantity),0),
   coalesce(jsonb_agg(jsonb_build_object(
     'label',case when p_sport='Badminton' then 'Badminton court time' else 'Turf court time' end,
     'quantity',q.quantity,'rate',q.rate,'amount',q.rate*q.quantity
   ) order by q.first_hour),'[]'::jsonb)
 into v_base,v_count,v_lines
 from (
   select case when p_sport<>'Badminton' and v_hours>=2 then p.multi_hour_rate else p.rate end as rate,
     count(*)::integer as quantity,min(h.slot) as first_hour
   from generate_series(p_date+p_start,p_date+p_end-interval '1 hour',interval '1 hour') as h(slot)
   join pricing p on p.resource_id=v_resource and p.sport=p_sport and p.active
     and p.shuttle_required is not distinct from (case when p_sport='Badminton' then false else null end)
     and p.start_time<=h.slot::time and p.end_time>h.slot::time
   group by 1
 ) q;
 if v_count<>v_hours or v_base<=0 then raise exception 'A price is missing for the selected hour'; end if;
 if p_sport='Badminton' then
   if p_shuttle then
     v_shuttle_cost:=50*v_hours;
     v_lines:=v_lines||jsonb_build_array(jsonb_build_object('label','Shuttle','quantity',v_hours,'rate',50,'amount',v_shuttle_cost));
   end if;
   v_racket:=p_amount=v_base+v_shuttle_cost+100*v_hours;
   if v_racket then
     v_lines:=v_lines||jsonb_build_array(jsonb_build_object('label','Racket pair','quantity',v_hours,'rate',100,'amount',100*v_hours));
   end if;
 end if;
 if p_amount<>v_base+v_shuttle_cost+(case when v_racket then 100*v_hours else 0 end) then
   raise exception 'The booking price has changed. Please review the total.';
 end if;

 update payment_holds set status='expired' where status='active' and expires_at<=now();
 delete from booking_slots s using payment_holds h where s.booking_id=h.booking_id and h.status='expired' and s.status='held';
 insert into bookings(customer_name,customer_phone,customer_email,sport,resource_id,booking_date,start_time,end_time,
   duration,shuttle_required,total_amount,racket_required,price_breakdown)
 values(trim(p_name),trim(p_phone),lower(trim(p_email)),p_sport,v_resource,p_date,p_start,p_end,
   v_hours,p_shuttle,p_amount,v_racket,v_lines) returning id into v_id;
 begin
   v_slot:=p_start;
   while v_slot<p_end loop
     insert into booking_slots(booking_id,resource_id,booking_date,slot_start,slot_end,status)
     values(v_id,v_resource,p_date,v_slot,case when v_slot=time '23:00' then time '24:00' else v_slot+interval '1 hour' end,'held');
     if v_slot=time '23:00' then exit; end if;
     v_slot:=v_slot+interval '1 hour';
   end loop;
 exception when exclusion_violation then
   raise exception 'One or more selected slots are no longer available';
 end;
 insert into payment_holds(booking_id,resource_id,booking_date,start_time,end_time,expires_at)
 values(v_id,v_resource,p_date,p_start,p_end,v_expiry);
 return query select b.id,b.booking_reference,v_expiry from bookings b where b.id=v_id;
end $$;
