import { createClient } from "npm:@supabase/supabase-js@2";

function serverKey(): string {
  const raw = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (raw) {
    const keys = JSON.parse(raw) as Record<string, string>;
    const key = keys.default ?? Object.values(keys)[0];
    if (key) return key;
  }
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!legacy) throw new Error("Missing server key");
  return legacy;
}

const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHtml = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, c => entities[c] ?? c);
function indiaClock() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(new Date()).map(p => [p.type, p.value]));
  return { date: parts.year + "-" + parts.month + "-" + parts.day, time: parts.hour + ":" + parts.minute };
}
const money = (n: number) => "₹" + Number(n || 0).toLocaleString("en-IN");
function timeLabel(value: string) {
  const [h, m] = String(value).slice(0, 5).split(":").map(Number);
  if (h === 24) return "12:00 AM (midnight)";
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
function message(b: Record<string, any>) {
  const date = new Intl.DateTimeFormat("en-IN", {
    weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC"
  }).format(new Date(b.booking_date + "T12:00:00Z"));
  const rows = [
    ["Booking reference", b.booking_reference],
    ["Sport", b.sport],
    ["Playing surface", b.sport === "Badminton" ? "Badminton Court" : "Shared Turf"],
    ["Date", date],
    ["Time (IST)", timeLabel(b.start_time) + " – " + timeLabel(b.end_time)],
    ["Duration", b.duration + (b.duration === 1 ? " hour" : " hours")],
    ...(b.sport === "Badminton" ? [["Shuttle", b.shuttle_required ? "Included" : "Not required"]] : []),
    ["Booking type", b.booking_mode === "offline" ? "Walk-in" : "Online"],
    ["Total", money(b.total_amount)],
    ["Paid", money(b.amount_paid)],
    ["Balance", money(Math.max(0, b.total_amount - b.amount_paid))]
  ];
  const precautions = [
    "Please arrive 10 minutes before your slot and have your booking reference ready.",
    "Wear suitable sports shoes and use non-marking shoes on the badminton court.",
    "Warm up, stay hydrated and follow the staff's venue and safety instructions."
  ];
  const address = "Momenta Multi Sports Turf, Chandauti Rd, beside Bharat School, Hanuman Nagar, Gaya, Bihar 823001";
  const maps = "https://maps.app.goo.gl/mBWzNbScMivRRvdMA";
  const greeting = `Hi ${b.customer_name},`;
  const intro = "Your Momenta booking is confirmed. We look forward to welcoming you!";
  const contact = "For help, WhatsApp +91 80848 47375.";
  const text = [greeting, "", intro, "", ...rows.map(([k,v]) => `${k}: ${v}`), "", "Location: " + address, "Google Maps: " + maps, "", "Before you play", ...precautions.map(p => "• " + p), "", contact, "Momenta Multi Sports Turf"].join("\n");
  const html = `<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#102c24;line-height:1.6">
    <div style="background:#102c24;color:#d7f23b;padding:20px;font-weight:bold">MOMENTA MULTI SPORTS TURF</div>
    <div style="padding:20px"><h2 style="margin:0">Booking confirmed</h2><p>${escapeHtml(greeting)}</p><p>${escapeHtml(intro)}</p>
    <table style="border-collapse:collapse;width:100%">${rows.map(([k,v]) => `<tr><td style="padding:7px;border-bottom:1px solid #ddd">${escapeHtml(k)}</td><td style="padding:7px;border-bottom:1px solid #ddd;text-align:right"><b>${escapeHtml(v)}</b></td></tr>`).join("")}</table>
    <p><b>Location</b><br>${escapeHtml(address)}<br><a href="${maps}">Open Google Maps</a></p>
    <h3>Before you play</h3><ul>${precautions.map(p => `<li>${escapeHtml(p)}</li>`).join("")}</ul><p>${escapeHtml(contact)}</p></div></div>`;
  return { text, html };
}

Deno.serve(async req => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const token = Deno.env.get("MOMENTA_BOOKING_MAIL_TOKEN");
  if (!token || req.headers.get("authorization") !== "Bearer " + token)
    return new Response("Unauthorized", { status: 401 });
  const mailKey = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("MOMENTA_BOOKING_EMAIL_FROM") ?? Deno.env.get("MOMENTA_EMAIL_FROM");
  if (!mailKey || !from) return Response.json({ configured: false }, { status: 503 });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, serverKey(), { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: jobs, error } = await db.rpc("claim_booking_emails", { p_limit: 10 });
  if (error) { console.error("Could not claim booking emails"); return new Response("Queue unavailable", { status: 500 }); }
  let sent = 0, skipped = 0, retry = 0;
  for (const job of jobs ?? []) {
    const finish = async (fields: Record<string, unknown>) => {
      const { error: updateError } = await db.from("booking_email_outbox").update({ ...fields, lease_until: null })
        .eq("booking_id", job.booking_id).eq("attempts", job.attempt);
      if (updateError) console.error("Could not update booking email status");
    };
    try {
      const { data: b, error: bookingError } = await db.from("bookings")
        .select("customer_name,customer_email,booking_reference,booking_status,sport,booking_date,start_time,end_time,duration,shuttle_required,booking_mode,total_amount,amount_paid")
        .eq("id", job.booking_id).single();
      if (bookingError) throw new Error("Booking lookup failed");
      const email = String(b.customer_email ?? "").trim();
      const now = indiaClock();
      const ended = b.booking_date < now.date || (b.booking_date === now.date && String(b.end_time).slice(0, 5) <= now.time);
      if (b.booking_status !== "confirmed" || ended || !/^\S+@\S+\.\S+$/.test(email)) {
        await finish({ status: "skipped", last_error: "Booking inactive, ended or customer email missing" });
        skipped++; continue;
      }
      const content = message(b);
      const replyTo = Deno.env.get("MOMENTA_ADMIN_EMAIL");
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST", signal: AbortSignal.timeout(12000),
        headers: { Authorization: "Bearer " + mailKey, "Content-Type": "application/json",
          "Idempotency-Key": "momenta-booking-confirmation/" + job.booking_id },
        body: JSON.stringify({ from, to: [email], subject: "Momenta booking confirmed · " + b.booking_reference,
          ...content, ...(replyTo ? { reply_to: replyTo } : {}) })
      });
      if (!response.ok) throw new Error("Email provider returned HTTP " + response.status);
      const result = await response.json();
      if (!result.id) throw new Error("Email provider returned no message ID");
      await finish({ status: "sent", provider_id: result.id, sent_at: new Date().toISOString(), last_error: null });
      sent++;
    } catch (e) {
      const delay = Math.min(3600, 60 * Math.pow(2, Math.min(Number(job.attempt) - 1, 6)));
      await finish({ status: "pending", next_attempt_at: new Date(Date.now() + delay * 1000).toISOString(),
        last_error: e instanceof Error ? e.message.slice(0, 160) : "Email delivery failed" });
      retry++;
    }
  }
  return Response.json({ sent, skipped, retry });
});
