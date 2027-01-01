-- Exercises booking persistence in a subtransaction. All test rows are rolled back.
do $test$
declare
  v_id uuid;
  v_date date := (now() at time zone 'Asia/Kolkata')::date + 3650;
  v_total integer;
  v_racket boolean;
  v_lines jsonb;
begin
  begin
    select h.booking_id into v_id from public.create_booking_hold(
      'Booking test','0000000000','booking-test@example.invalid','Football',
      v_date,time '05:00',time '07:00',null,1998
    ) h;
    select b.total_amount,b.racket_required,b.price_breakdown into v_total,v_racket,v_lines
      from public.bookings b where b.id=v_id;
    if v_total<>1998 or v_racket or v_lines is null then
      raise exception 'Turf booking calculation failed';
    end if;

    select h.booking_id into v_id from public.create_booking_hold(
      'Booking test','0000000000','booking-test@example.invalid','Badminton',
      v_date,time '05:00',time '07:00',true,998
    ) h;
    select b.total_amount,b.racket_required,b.price_breakdown into v_total,v_racket,v_lines
      from public.bookings b where b.id=v_id;
    if v_total<>998 or not v_racket or v_lines is null then
      raise exception 'Badminton booking calculation failed';
    end if;
    raise exception using errcode='ZX001',message='Roll back test bookings';
  exception when sqlstate 'ZX001' then
    raise notice 'Booking checks passed; test bookings rolled back';
  end;
end $test$;

-- A past slot must be rejected before a reservation is made.
do $past$
begin
  begin
    perform public.create_booking_hold(
      'Booking test','0000000000','booking-test@example.invalid','Football',
      (now() at time zone 'Asia/Kolkata')::date - 1,time '05:00',time '06:00',null,1099
    );
    raise exception 'A past booking was unexpectedly accepted';
  exception when others then
    if sqlerrm not like 'This time has already started%' then raise; end if;
  end;
end $past$;
