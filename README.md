# Momenta Multi Sports Turf

Responsive public website and a Supabase booking foundation for Momenta in Chandauti, Gaya.

## Run the public preview

Open `index.html` in a browser or serve this folder with any static web server. The public experience is ready to review. Until a Supabase project and server functions are configured, booking checkout and enquiry submission stop with an explicit message; no fake reservation, payment, or enquiry is created.

## Configure production services

Follow [the Supabase and deployment guide](supabase/DEPLOYMENT_GUIDE.md). The public and admin configs already point to the Momenta Supabase project; add its browser-safe publishable key before using the app. The database migrations and Edge Function implementations are included in this repository; deploy them before enabling bookings.

## Availability model

Football and Cricket map server-side to the single `shared_turf` resource. Badminton maps to `badminton_court`. `booking_slots` has a PostgreSQL GiST exclusion constraint on resource, date, and overlapping time ranges. The RPC creates a pending booking and inserts each hourly held slot in one transaction, so concurrent Football/Cricket attempts cannot claim the same turf. Only the server payment verification function can turn held slots into booked slots.

## Admin and online booking

The admin console is available at `/admin/` in the same site. Once Supabase is configured it authenticates through Supabase Auth, lists bookings and payment totals, provides offline walk-in creation, rescheduling, payment recording, resource blocking, enquiry inbox, customers, gallery, package, pricing, FAQ, and website-setting editors. The online checkout creates an atomic slot hold, creates a Razorpay order on the server, and confirms a booking only after server-side payment verification. No booking or payment is created until the project keys, Edge Functions, and gateway account are configured.
