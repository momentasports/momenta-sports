# Momenta backend and launch checklist

The Supabase schema, Edge Functions, public booking connection, and `/admin/` console are implemented in this workspace. They are not live until a Supabase project, payment account, and static website host are configured.

## Services and access needed

- **Supabase:** create a project owned by Momenta. Keep the project URL and publishable key for the public configs. Do not share or expose the server secret key; enter it only in Supabase server settings.
- **Admin:** create the admin Auth user directly in Supabase with a new password, then set its email as `MOMENTA_ADMIN_EMAIL`. The login page uses the username alias `admin.momenta`. The password pasted in chat is exposed; rotate it and do not reuse it.
- **Payments:** activate a Razorpay merchant account. Begin with Test keys, configured only in Supabase Edge Function secrets. Configure the `order.paid` webhook. Replace them with live keys only after test-mode checkout and verification work.
- **Hosting:** use Vercel or Cloudflare Pages for the static site. Supabase provides database, Auth, Storage, Realtime, and server functions, not this website's static file hosting.
- **Email (optional):** configure a transactional email provider and verified sender domain for enquiry notifications.
- **Domain:** use the DNS records shown by your host for `momentasports.in`; keep Zoho MX/SPF/DKIM records if you use Zoho mail.

## Deployment sequence

Follow [the detailed setup guide](supabase/DEPLOYMENT_GUIDE.md). In short:

1. Create the Supabase project and apply both SQL migrations in filename order.
2. Create the admin Auth user and assign its `admin` profile role using the SQL in the guide.
3. Deploy all Supabase Edge Functions and configure server-side secrets.
4. Put only the Supabase URL and publishable key in `public-config.js` and `admin/config.js`.
5. Connect this folder/repository to Vercel or Cloudflare Pages and deploy the site root. The admin is at `https://momentasports.in/admin/` on the same domain.
6. Add the exact custom-domain DNS records shown in the hosting dashboard through Zoho Domains. Preserve mail records and verify HTTPS.
7. Exercise admin login, enquiry inbox, offline booking, rescheduling, blocked times, payment recording, and Razorpay Test checkout before switching to live payment keys.

## Current limits

No project credentials or service accounts have been connected, so the migrations have not been applied and no public deployment, live database, admin account, or payment gateway has been created. Supabase Free has quotas and may pause inactive projects; plan for a paid tier if booking availability must not be interrupted.
