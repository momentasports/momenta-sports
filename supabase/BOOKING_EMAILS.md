# Booking confirmation emails

Newly confirmed online and walk-in bookings enter `booking_email_outbox`.
The scheduled worker sends a branded email with the customer's greeting,
reference, sport, date, time in IST, payment summary, venue map and precautions.
Bookings already confirmed before the migration are not emailed. Cancelled or
ended bookings are skipped. The offline form requires an email address.

## Set up delivery

1. Create a [Resend](https://resend.com/) account and verify the sending domain
   `momentasports.in`. Add the DNS records Resend requests at your active DNS
   provider. Keep your existing Zoho mail records.
2. Create a Resend API key for sending email.
3. In Supabase **Edge Functions → Secrets**, set `RESEND_API_KEY` to that key
   and `MOMENTA_BOOKING_EMAIL_FROM` to a verified sender such as
   `Momenta Sports <bookings@momentasports.in>`. Keep the key out of GitHub.
4. Once the worker, database migration and scheduled job are deployed, create
   a new booking using an email you control and check its delivery in Resend.

The queue is processed every minute when work is due. Delivery failures are
retried with increasing delays. After 20 hours of attempts the record is marked
failed for review. The table `public.booking_email_outbox` records status and
the provider message ID. If the provider settings are missing, jobs remain
pending until configured.

The worker needs the internal `MOMENTA_BOOKING_MAIL_TOKEN` Edge Function
secret and matching `momenta_booking_mail_token` Vault secret. Provision both
as part of deployment and keep them out of source control.
