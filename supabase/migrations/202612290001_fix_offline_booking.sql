-- Qualify resource columns and use India booking dates.
create or replace function public.admin_create_offline_booking(
 p_customer_name text,p_customer_phone text,p_customer_email text,p_sport text,p_booking_date date,
 p_start_time time,p_end_time time,p_total_amount integer,p_amount_paid integer,p_payment_method text,p_shuttle_required boolean default null,p_admin_notes text default ''
) returns table(id uuid,booking_reference text) language plpgsql security definer set search_path=public,extensions as $$
declare v_resource uuid;v_booking_id uuid;v_slot time;v_slot_end time;v_status public.payment_state;
begin
 if not public.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
 if p_booking_date<(now() at time zone 'Asia/Kolkata')::date or p_start_time<time '05:00' or p_end_time<=p_start_time or p_end_time>time '24:00' then raise exception 'Invalid booking date or hours'; end if;
 if extract(epoch from(p_end_time-p_start_time))::int%3600<>0 then raise exception 'Use whole hourly slots'; end if;
 if p_sport not in('Football','Cricket','Badminton') then raise exception 'Unsupported sport'; end if;
 if p_total_amount<0 or p_amount_paid<0 or p_amount_paid>p_total_amount then raise exception 'Invalid payment amount'; end if;
 if p_payment_method not in('cash','upi','card','bank_transfer','other') then raise exception 'Choose a valid offline payment method'; end if;
 if (p_sport='Badminton')<>(p_shuttle_required is not null) then raise exception 'Badminton requires a shuttle choice; turf sports do not'; end if;
 select r.id into v_resource from public.resources r where r.resource_name=case when p_sport='Badminton' then 'badminton_court' else 'shared_turf' end and r.active;
 if v_resource is null then raise exception 'Resource unavailable'; end if;
 v_status:=case when p_amount_paid=p_total_amount then 'paid'::public.payment_state when p_amount_paid=0 then 'unpaid'::public.payment_state else 'pending'::public.payment_state end;
 insert into public.bookings(customer_name,customer_phone,customer_email,sport,resource_id,booking_date,start_time,end_time,duration,shuttle_required,total_amount,amount_paid,payment_method,payment_status,booking_status,booking_mode,admin_notes)
 values(trim(p_customer_name),trim(p_customer_phone),nullif(lower(trim(coalesce(p_customer_email,''))),''),p_sport,v_resource,p_booking_date,p_start_time,p_end_time,extract(epoch from(p_end_time-p_start_time))/3600,p_shuttle_required,p_total_amount,p_amount_paid,p_payment_method,v_status,'confirmed','offline',coalesce(p_admin_notes,'')) returning bookings.id into v_booking_id;
 begin
  v_slot:=p_start_time;
  while v_slot<p_end_time loop
   v_slot_end:=case when v_slot=time '23:00' then time '24:00' else v_slot+interval '1 hour' end;
   insert into public.booking_slots(booking_id,resource_id,booking_date,slot_start,slot_end,status) values(v_booking_id,v_resource,p_booking_date,v_slot,v_slot_end,'booked');
   v_slot:=v_slot_end;
  end loop;
 exception when exclusion_violation then
  raise exception 'This resource and time was just booked or blocked. Refresh and choose another slot';
 end;
 return query select b.id,b.booking_reference from public.bookings b where b.id=v_booking_id;
end $$;
