-- Momenta booking foundation. Apply with Supabase CLI after creating a project.
create extension if not exists pgcrypto;
create extension if not exists btree_gist;
create type public.app_role as enum ('admin');
create type public.payment_state as enum ('unpaid','pending','paid','failed','refunded');
create type public.booking_state as enum ('pending','confirmed','cancelled','expired');
create type public.slot_state as enum ('held','booked','blocked');
create type public.enquiry_state as enum ('new','read','archived');
create table public.profiles(id uuid primary key references auth.users(id) on delete cascade,email text not null,role public.app_role,created_at timestamptz not null default now());
create table public.resources(id uuid primary key default gen_random_uuid(),resource_name text not null unique,resource_type text not null,active boolean not null default true);
insert into public.resources(resource_name,resource_type) values('shared_turf','turf'),('badminton_court','court');
create table public.bookings(
 id uuid primary key default gen_random_uuid(),booking_reference text not null unique default ('MOM-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,10))),
 customer_name text not null check(length(customer_name) between 2 and 120),customer_phone text not null check(length(customer_phone) between 7 and 25),customer_email text not null,
 sport text not null check(sport in ('Football','Cricket','Badminton')),resource_id uuid not null references public.resources(id),booking_date date not null,start_time time not null,end_time time not null,
 duration integer not null check(duration>0),shuttle_required boolean,total_amount integer not null check(total_amount>=0),payment_status public.payment_state not null default 'pending',
 booking_status public.booking_state not null default 'pending',payment_reference text,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 check(end_time>start_time),check(duration=extract(epoch from(end_time-start_time))/3600),
 check((sport='Badminton' and shuttle_required is not null) or (sport<>'Badminton' and shuttle_required is null))
);
create index bookings_date_resource_idx on public.bookings(resource_id,booking_date);
create index bookings_customer_idx on public.bookings(customer_email,customer_phone);
create table public.booking_slots(
 id uuid primary key default gen_random_uuid(),booking_id uuid references public.bookings(id) on delete cascade,resource_id uuid not null references public.resources(id),booking_date date not null,
 slot_start time not null,slot_end time not null,status public.slot_state not null,created_at timestamptz not null default now(),check(slot_end>slot_start),
 exclude using gist(resource_id with =,booking_date with =,tsrange((booking_date+slot_start)::timestamp,(booking_date+slot_end)::timestamp,'[)') with &&) where(status in ('held','booked','blocked'))
);
create index booking_slots_lookup_idx on public.booking_slots(resource_id,booking_date,status);
create table public.payment_holds(id uuid primary key default gen_random_uuid(),booking_id uuid not null references public.bookings(id) on delete cascade,resource_id uuid not null references public.resources(id),booking_date date not null,start_time time not null,end_time time not null,expires_at timestamptz not null,status text not null default 'active' check(status in ('active','released','expired','paid')),created_at timestamptz not null default now());
create table public.enquiries(id uuid primary key default gen_random_uuid(),customer_name text not null,customer_email text not null,customer_phone text not null,subject text not null,message text not null check(length(message) between 5 and 5000),status public.enquiry_state not null default 'new',created_at timestamptz not null default now());
create index enquiries_new_idx on public.enquiries(created_at desc) where status='new';
create table public.pricing(id uuid primary key default gen_random_uuid(),resource_id uuid not null references public.resources(id),sport text not null,start_time time not null,end_time time not null,rate integer not null check(rate>=0),shuttle_required boolean,active boolean not null default true,check(end_time>start_time));
insert into public.pricing(resource_id,sport,start_time,end_time,rate,shuttle_required)
select id,'Football','05:00'::time,'17:00'::time,1299,null::boolean from resources where resource_name='shared_turf' union all
select id,'Football','17:00'::time,'23:59:59'::time,1499,null::boolean from resources where resource_name='shared_turf' union all
select id,'Cricket','05:00'::time,'17:00'::time,1299,null::boolean from resources where resource_name='shared_turf' union all
select id,'Cricket','17:00'::time,'23:59:59'::time,1499,null::boolean from resources where resource_name='shared_turf' union all
select id,'Badminton','05:00'::time,'23:59:59'::time,399,false from resources where resource_name='badminton_court' union all
select id,'Badminton','05:00'::time,'23:59:59'::time,499,true from resources where resource_name='badminton_court';
create table public.packages(id uuid primary key default gen_random_uuid(),name text not null,price integer not null check(price>=0),description text not null default '',benefits jsonb not null default '[]'::jsonb,active boolean not null default true,display_order integer not null default 0,updated_at timestamptz not null default now());
insert into public.packages(name,price,description,benefits,display_order) values
('Football / Cricket Regular',4999,'6 Hours Turf Play','["6 hours turf play"]',1),('Football / Cricket Pro',7999,'10 Hours + 1 Free Hour','["10 hours","1 free hour"]',2),('Badminton Regular',1999,'8 Hours Court Play Without Shuttle','["8 hours court play","Without shuttle"]',3),('Badminton Pro',2999,'12 Hours Court Play With Shuttle','["12 hours court play","With shuttle"]',4),('All-In-One Combo',8999,'8 Hours Turf + 8 Hours Badminton','["8 hours turf","8 hours badminton"]',5);
create table public.gallery(id uuid primary key default gen_random_uuid(),image_url text not null,storage_path text,title text not null default '',description text not null default '',display_order integer not null default 0,is_featured boolean not null default false,published boolean not null default false,created_at timestamptz not null default now());
create table public.faqs(id uuid primary key default gen_random_uuid(),question text not null,answer text not null,display_order integer not null default 0,active boolean not null default true);
create table public.blocked_slots(id uuid primary key default gen_random_uuid(),resource_id uuid not null references public.resources(id),booking_date date not null,start_time time not null,end_time time not null,reason text not null default 'Unavailable',created_at timestamptz not null default now(),check(end_time>start_time));
create table public.website_settings(id uuid primary key default gen_random_uuid(),setting_key text not null unique,setting_value jsonb not null default 'null'::jsonb,updated_at timestamptz not null default now());
-- The server RPC fixes sport-to-resource mapping and inserts hourly claims atomically.
create or replace function public.create_booking_hold(p_name text,p_phone text,p_email text,p_sport text,p_date date,p_start time,p_end time,p_shuttle boolean,p_amount integer)
returns table(booking_id uuid,booking_reference text,hold_expires_at timestamptz) language plpgsql security definer set search_path=public,extensions as $$
declare v_resource uuid;v_id uuid;v_expiry timestamptz:=now()+interval '8 minutes';v_slot time;
begin
 if p_date<current_date or p_start<time '05:00' or p_end<=p_start or p_end>time '24:00' then raise exception 'Invalid date or operating hours';end if;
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
   insert into booking_slots(booking_id,resource_id,booking_date,slot_start,slot_end,status) values(v_id,v_resource,p_date,v_slot,v_slot+interval '1 hour','held');v_slot:=v_slot+interval '1 hour';
  end loop;
 exception when exclusion_violation then delete from bookings where id=v_id;raise exception 'One or more selected slots are no longer available';
 end;
 insert into payment_holds(booking_id,resource_id,booking_date,start_time,end_time,expires_at) values(v_id,v_resource,p_date,p_start,p_end,v_expiry);
 return query select b.id,b.booking_reference,v_expiry from bookings b where b.id=v_id;
end $$;
create or replace function public.confirm_paid_booking(p_booking_id uuid,p_payment_reference text) returns void language plpgsql security definer set search_path=public as $$
begin update bookings set payment_status='paid',booking_status='confirmed',payment_reference=p_payment_reference,updated_at=now() where id=p_booking_id and payment_status='pending' and booking_status='pending';
if not found then raise exception 'Booking cannot be confirmed';end if;update booking_slots set status='booked' where booking_id=p_booking_id and status='held';update payment_holds set status='paid' where booking_id=p_booking_id and status='active';end $$;
create or replace function public.is_admin() returns boolean language sql stable security definer set search_path=public as $$ select exists(select 1 from profiles where id=auth.uid() and role='admin') $$;
alter table public.profiles enable row level security;alter table public.resources enable row level security;alter table public.bookings enable row level security;alter table public.booking_slots enable row level security;alter table public.payment_holds enable row level security;alter table public.enquiries enable row level security;alter table public.pricing enable row level security;alter table public.packages enable row level security;alter table public.gallery enable row level security;alter table public.faqs enable row level security;alter table public.blocked_slots enable row level security;alter table public.website_settings enable row level security;
create policy profiles_admin_read on profiles for select using(is_admin());create policy resources_public_read on resources for select using(active);create policy bookings_admin_all on bookings for all using(is_admin()) with check(is_admin());
create policy slots_busy_read on booking_slots for select using(status in('held','booked','blocked') or is_admin());create policy holds_admin_all on payment_holds for all using(is_admin()) with check(is_admin());create policy enquiries_admin_all on enquiries for all using(is_admin()) with check(is_admin());
create policy pricing_public_read on pricing for select using(active);create policy packages_public_read on packages for select using(active);create policy gallery_public_read on gallery for select using(published);create policy faqs_public_read on faqs for select using(active);create policy blocked_public_read on blocked_slots for select using(true);
create policy settings_public_read on website_settings for select using(setting_key in('business_name','business_address','operating_hours','public_contact','whatsapp_number','maps_url','instagram_url','hero_headline','hero_description','hero_image'));
create policy resources_admin_write on resources for all using(is_admin()) with check(is_admin());create policy slots_admin_write on booking_slots for all using(is_admin()) with check(is_admin());create policy pricing_admin_write on pricing for all using(is_admin()) with check(is_admin());create policy packages_admin_write on packages for all using(is_admin()) with check(is_admin());create policy gallery_admin_write on gallery for all using(is_admin()) with check(is_admin());create policy faqs_admin_write on faqs for all using(is_admin()) with check(is_admin());create policy blocked_admin_write on blocked_slots for all using(is_admin()) with check(is_admin());create policy settings_admin_write on website_settings for all using(is_admin()) with check(is_admin());
revoke all on function public.create_booking_hold(text,text,text,text,date,time,time,boolean,integer) from public,anon,authenticated;revoke all on function public.confirm_paid_booking(uuid,text) from public,anon,authenticated;
grant execute on function public.create_booking_hold(text,text,text,text,date,time,time,boolean,integer) to service_role;grant execute on function public.confirm_paid_booking(uuid,text) to service_role;
-- Public availability reads only physical resource and time fields (never booking/customer IDs).
revoke all on public.booking_slots from anon,authenticated;
grant select(resource_id,booking_date,slot_start,slot_end,status) on public.booking_slots to anon,authenticated;
alter publication supabase_realtime add table public.booking_slots;alter publication supabase_realtime add table public.enquiries;
