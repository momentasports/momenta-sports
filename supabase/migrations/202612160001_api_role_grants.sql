-- Table grants are required in addition to RLS policies. Anonymous reads are
-- limited to the already-public content policies. Server table rights below
-- cover only the columns/actions used by the Edge Functions.
grant select on public.resources, public.pricing, public.packages, public.gallery, public.faqs, public.website_settings to anon;

grant select on public.resources, public.pricing, public.booking_slots, public.bookings to service_role;
grant update (razorpay_order_id) on public.bookings to service_role;
grant select, insert on public.enquiries to service_role;
