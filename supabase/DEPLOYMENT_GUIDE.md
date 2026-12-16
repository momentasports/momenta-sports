# Momenta setup and deployment

## Important login security

The admin password pasted into the chat must be treated as exposed. Do not reuse it. Create the admin with a new password directly in Supabase Auth. The admin page accepts the username alias `admin.momenta`; the Edge Function maps that alias to the private `MOMENTA_ADMIN_EMAIL` setting and asks Supabase Auth to verify the password. The password is not in website files or database settings.

## 1. Connect the Supabase project

1. Open the Momenta project at `https://supabase.com/dashboard/project/zqcveuuyurwxfjksvzbp` with an account that has project access.
2. Open **Project Settings → API Keys**. Copy the browser-safe publishable key into `public-config.js` and `admin/config.js`. The project URL is already set to `https://zqcveuuyurwxfjksvzbp.supabase.co`.
3. Never put the Supabase secret/service-role key in either config file, the public repository, or browser code.

## 2. Apply database migrations

Run these in order in **Supabase → SQL Editor**, or deploy them with the Supabase CLI:

1. `migrations/202612110001_initial_schema.sql`
2. `migrations/202612150001_admin_and_offline_bookings.sql`

The migration creates the two resources, exclusion constraints, admin-only RLS policies, offline booking and rescheduling functions, enquiry inbox fields, pricing/content tables, and the private gallery bucket. Football and Cricket both map to `shared_turf`.

## 3. Create the first admin account

1. In **Authentication → Users**, create/ invite the business admin email using a fresh, unique password. Disable public sign-ups in Auth settings.
2. In SQL Editor, assign the admin role (replace the email):

```sql
insert into public.profiles (id, email, role)
select id, email, 'admin'::public.app_role
from auth.users
where email = 'YOUR_ADMIN_EMAIL'
on conflict (id) do update set email = excluded.email, role = 'admin';
```

3. Set the `MOMENTA_ADMIN_EMAIL` Edge Function secret to that same email. The login name remains `admin.momenta`.

## 4. Deploy Edge Functions

Install the Supabase CLI, authenticate, link this project, push the migrations, and deploy the functions from the project root:

```text
supabase login
supabase link --project-ref zqcveuuyurwxfjksvzbp
supabase db push
supabase functions deploy
```

The functions handle admin sign-in, enquiry creation/email, live availability, server-calculated booking orders, Razorpay payment verification and webhook handling, public content/sign URLs, and expired hold cleanup.

## 5. Add server secrets

In **Supabase → Edge Functions → Secrets**, add:

- `MOMENTA_SITE_ORIGIN` = `https://momentasports.in` (or whichever single canonical host you use)
- `MOMENTA_ADMIN_EMAIL` = the Auth email created above
- `MOMENTA_CRON_SECRET` = a newly generated random secret
- `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` = test credentials first
- `RAZORPAY_WEBHOOK_SECRET` = a new webhook signing secret configured in Razorpay
- `RESEND_API_KEY`, `MOMENTA_EMAIL_FROM` = after verifying the sender domain, if you want email notifications

Supabase injects the project URL and its secret key into Edge Functions. If setting a secret key manually, use the **server-only** secret key field, never the publishable key. Supabase recommends the new publishable/secret key types; the secret key bypasses RLS and must remain server-side.

Configure Razorpay to send the `order.paid` webhook event to:

```text
https://zqcveuuyurwxfjksvzbp.supabase.co/functions/v1/razorpay-webhook
```

Set up a recurring Supabase Cron request to `expire-booking-holds` every minute, with `Authorization: Bearer YOUR_MOMENTA_CRON_SECRET`. Availability reads also expire stale holds, but Cron cleans them up even when nobody is browsing.

## 6. Configure public/admin app

1. Put the project URL and publishable key into `public-config.js` and `admin/config.js`.
2. Keep the public website root and `/admin/` in the same deployment. Admin entry is `https://momentasports.in/admin/`; no second domain or separate site is needed.
3. Configure `MOMENTA_SITE_ORIGIN` to exactly match the canonical domain. If you use both `www` and apex, redirect one to the other.
4. Add public monthly packages, gallery images, FAQs, and public settings in the admin page. Gallery files are private in Storage; the public content function signs only published images.

## 7. Host website and connect Zoho domain

Supabase hosts the database, Auth, Storage, Realtime, and Edge Functions; it is not the static website host. Use a static host such as Vercel or Cloudflare Pages for this HTML/CSS/JS site. Create a project from a private source repository, set the framework preset to **Other**, leave the build command empty, and deploy the repository root.

In Vercel, add `momentasports.in` and `www.momentasports.in` to the project. Vercel will show the exact DNS values for the project. In Zoho Domains DNS, add those A/CNAME records and verify the domain in Vercel. Keep existing Zoho MX, SPF, DKIM and other mail records so domain email continues to work. After DNS verification, check that HTTPS is active and redirect `www` to the apex domain (or the reverse).

## 8. Production switch

Test the preview with Razorpay test mode, then test shared turf conflicts, Badminton independence, offline walk-ins, reschedules, blocked time, partial/full payment totals, enquiry inbox, admin role protection, hold expiry and mobile layout. Activate the Razorpay merchant account, replace test secrets with live secrets in Supabase, confirm the webhook URL/event and then deploy the production domain.

## Free-plan note

Supabase Free is suitable to get started, but its included quotas apply and a project with too little database activity can be paused after a week. A sports booking business relying on the site should budget for a paid Supabase plan if an automatic pause or usage ceiling would interrupt real reservations.
