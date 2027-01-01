import "../supabase/functions/_shared/booking-pricing.js";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { MOMENTA_SUPABASE_URL, MOMENTA_SUPABASE_PUBLISHABLE_KEY } from "./config.js";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const escapeHtml = (value = "") => String(value).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const dateFmt = value => value ? new Date(`${value}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—";
const timeFmt = value => { if (!value) return "—"; const [h, m] = String(value).slice(0, 5).split(":").map(Number); if (h === 24) return "12:00 AM"; return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
const money = value => `₹${Number(value || 0).toLocaleString("en-IN")}`;
const indiaDayFormat = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" });
const indiaToday = () => {
  const parts = Object.fromEntries(indiaDayFormat.formatToParts(new Date()).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};
let todayISO = indiaToday();
let db = null, currentBookings = [], currentEnquiries = [], currentBlocks = [], currentPricing = [], currentPage = "overview", toastTimer;

function toast(message, isError = false) {
  const node = $("#toast"); node.textContent = message; node.className = `toast ${isError ? "error-toast" : "success-toast"}`; node.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => node.hidden = true, 4000);
}
function fail(error, target = null) {
  const message = error?.message || "Something went wrong. Check the Supabase setup and try again.";
  if (target) target.textContent = message; else toast(message, true);
}
function setBusy(button, busy, label = "Saving…") {
  if (!button.dataset.original) button.dataset.original = button.textContent.trim();
  button.disabled = busy; button.textContent = busy ? label : button.dataset.original;
}
function makeTimeOptions(select, selected = "") {
  const vals = [];
  for (let h = 5; h < 24; h++) vals.push(`${String(h).padStart(2, "0")}:00`);
  vals.push("24:00");
  select.innerHTML = vals.map(v => `<option value="${v}">${timeFmt(v)}</option>`).join("");
  if (selected) select.value = String(selected).slice(0, 5);
}

async function startAdmin() {
  const { data: { user } } = await db.auth.getUser();
  if (!user) return showLogin();
  const { data: profile, error } = await db.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (error || profile?.role !== "admin") { await db.auth.signOut(); return showLogin("This account is not authorized for Momenta admin."); }
  $("#loginView").hidden = true; $("#appView").hidden = false;
  await reloadAll(); subscribeRealtime();
}
function showLogin(message = "") { $("#appView").hidden = true; $("#loginView").hidden = false; $("#loginError").textContent = message; }

function setPasswordVisible(visible) {
  const input = $("#adminPassword"), button = $("#togglePassword");
  input.type = visible ? "text" : "password";
  button.textContent = visible ? "HIDE" : "SHOW";
  button.setAttribute("aria-label", visible ? "Hide password" : "Show password");
  button.setAttribute("aria-pressed", String(visible));
}
$("#togglePassword").addEventListener("click", () => setPasswordVisible($("#adminPassword").type === "password"));

if (MOMENTA_SUPABASE_URL.includes("YOUR_PROJECT_REF") || MOMENTA_SUPABASE_PUBLISHABLE_KEY.includes("YOUR_SUPABASE")) {
  $("#loginError").textContent = "Admin backend not configured yet. Add the Supabase URL and publishable key in admin/config.js, then deploy the Supabase functions and migrations.";
} else {
  db = createClient(MOMENTA_SUPABASE_URL, MOMENTA_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
  startAdmin().catch(e => fail(e, $("#loginError")));
}

$("#loginForm").addEventListener("submit", async event => {
  event.preventDefault();
  if (!db) return;
  const loginForm = event.currentTarget;
  const button = $("button[type=submit]", loginForm), form = new FormData(loginForm);
  const errorNode = $("#loginError"); errorNode.textContent = ""; setBusy(button, true, "CHECKING…");
  try {
    if (String(form.get("username") || "").trim().toLowerCase() !== "momentasports@gmail.com") {
      throw new Error("Use the Momenta admin email address.");
    }
    const response = await fetch(`${MOMENTA_SUPABASE_URL}/functions/v1/admin-login`, {
      method: "POST", headers: { "Content-Type": "application/json", apikey: MOMENTA_SUPABASE_PUBLISHABLE_KEY },
      body: JSON.stringify({ username: "admin.momenta", password: form.get("password") })
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "Sign-in failed");
    const { error } = await db.auth.setSession({ access_token: payload.session.access_token, refresh_token: payload.session.refresh_token });
    if (error) throw error;
    loginForm.reset(); setPasswordVisible(false);
    await startAdmin();
  } catch (error) { fail(error, errorNode); }
  finally { setBusy(button, false); }
});

async function reloadAll() {
  const [bookings, attempts, enquiries, blocks, pricing] = await Promise.all([
    db.from("bookings").select("*,resources(resource_name)").eq("booking_status","confirmed").order("booking_date", { ascending: false }).limit(1000),
    db.from("bookings").select("*,resources(resource_name)").neq("booking_status","confirmed").order("created_at", { ascending: false }).limit(200),
    db.from("enquiries").select("*").order("created_at", { ascending: false }).limit(500),
    db.from("blocked_slots").select("*,resources(resource_name)").order("booking_date", { ascending: true }),
    db.from("pricing").select("resource_id,sport,start_time,end_time,rate,multi_hour_rate,shuttle_required,active,resources(resource_name)").eq("active",true)
  ]);
  const err = bookings.error || attempts.error || enquiries.error || blocks.error || pricing.error; if (err) throw err;
  currentBookings = [...(bookings.data || []), ...(attempts.data || [])]; currentEnquiries = enquiries.data || []; currentBlocks = blocks.data || []; currentPricing=pricing.data||[];
  renderCurrentPage(); updateUnread();
}
function subscribeRealtime() {
  db.channel("momenta-admin-live")
    .on("postgres_changes", { event: "*", schema: "public", table: "bookings" }, () => reloadAll().catch(fail))
    .on("postgres_changes", { event: "*", schema: "public", table: "enquiries" }, () => reloadAll().catch(fail))
    .on("postgres_changes", { event: "*", schema: "public", table: "booking_slots" }, () => reloadAll().catch(fail))
    .subscribe();
}
function updateUnread() {
  const n = currentEnquiries.filter(x => x.status === "new").length;
  for (const badge of [$("#sideUnread"), $("#unreadBadge")]) { badge.textContent = n > 99 ? "99+" : n; badge.hidden = n === 0; }
}
function navigate(page) {
  currentPage = page;
  $$(".page").forEach(x => x.hidden = true);
  const direct = $(`#${page}Page`); (direct || $("#genericPage")).hidden = false;
  $$(".side-link").forEach(x => x.classList.toggle("active", x.dataset.page === page));
  const labels = { overview: "Dashboard", bookings: "Bookings", schedule: "Calendar & walk-ins", enquiries: "Enquiries / Inbox", customers: "Customers", gallery: "Gallery management", packages: "Monthly packages", pricing: "Pricing & availability", settings: "Website settings", faqs: "FAQs" };
  $("#pageTitle").textContent = labels[page] || "Dashboard"; $("#sidebar").classList.remove("open"); renderCurrentPage();
}
$$ (".side-link").forEach(b => b.addEventListener("click", () => navigate(b.dataset.page)));
$("#menuButton").addEventListener("click", () => $("#sidebar").classList.toggle("open"));
$("#logoutButton").addEventListener("click", async () => { if (db) await db.auth.signOut(); currentBookings = []; currentEnquiries = []; showLogin(); });
$("#messageButton").addEventListener("click", () => { const drawer = $("#messageDrawer"); drawer.hidden = !drawer.hidden; if (!drawer.hidden) renderDrawer(); });

function renderCurrentPage() {
  if (!db || $("#appView").hidden) return;
  if (currentPage === "overview") renderOverview();
  else if (currentPage === "bookings") renderBookings();
  else if (currentPage === "schedule") renderSchedule();
  else if (currentPage === "enquiries") renderEnquiries();
  else if (currentPage === "customers") renderCustomers();
  else renderGeneric(currentPage);
}
function statusChip(status) { const s = String(status || "unknown").toLowerCase(); return `<span class="status ${escapeHtml(s)}">${escapeHtml(s.replaceAll("_", " "))}</span>`; }
function bookingTable(rows, withActions = true) {
  if (!rows.length) return `<div class="empty-state">No bookings found.</div>`;
  return `<div class="table-wrap"><table class="data-table"><thead><tr><th>BOOKING / CUSTOMER</th><th>SPORT · RESOURCE</th><th>DATE &amp; TIME</th><th>MODE</th><th>PAID / TOTAL</th><th>PAYMENT</th><th>STATUS</th>${withActions ? "<th>ACTIONS</th>" : ""}</tr></thead><tbody>${rows.map(b => `<tr>
    <td><strong>${escapeHtml(b.booking_reference)}</strong><small>${escapeHtml(b.customer_name)} · ${escapeHtml(b.customer_phone)}</small><small>${escapeHtml(b.customer_email || "No email recorded")}</small></td>
    <td>${escapeHtml(b.sport)}<small>${b.resources?.resource_name === "shared_turf" ? "Shared Turf" : "Badminton Court"}${b.shuttle_required === null ? "" : b.shuttle_required ? " · Shuttle" : " · No shuttle"}</small></td>
    <td>${dateFmt(b.booking_date)}<small>${timeFmt(b.start_time)} – ${timeFmt(b.end_time)} · ${b.duration}h</small></td>
    <td><span class="mode-chip ${escapeHtml(b.booking_mode || "online")}">${escapeHtml(b.booking_mode || "online")}</span></td>
    <td><strong>${money(b.amount_paid)} / ${money(b.total_amount)}</strong><small>${escapeHtml(b.payment_method || "—")}</small></td>
    <td>${statusChip(b.payment_status)}</td><td>${statusChip(b.booking_status)}</td>
    ${withActions && b.booking_status === "confirmed" ? `<td><button class="small-action" data-action="reschedule" data-id="${escapeHtml(b.id)}">Change time</button><button class="small-action" data-action="payment" data-id="${escapeHtml(b.id)}">Payment</button>${b.booking_status === "cancelled" ? "" : `<button class="small-action danger" data-action="cancel" data-id="${escapeHtml(b.id)}">Cancel</button>`}</td>` : ""}</tr>`).join("")}</tbody></table></div>`;
}
function renderOverview() {
  const active = currentBookings.filter(b => b.booking_status === "confirmed");
  const today = active.filter(b => b.booking_date === todayISO);
  const future = active.filter(b => b.booking_date >= todayISO).length;
  const collected = active.reduce((n, b) => n + Number(b.amount_paid || 0), 0);
  const pending = active.filter(b => ["pending", "unpaid"].includes(b.payment_status)).length;
  const unread = currentEnquiries.filter(e => e.status === "new").length;
  const latest = [...active].sort((a, b) => `${b.booking_date}${b.start_time}`.localeCompare(`${a.booking_date}${a.start_time}`)).slice(0, 6);
  $("#overviewPage").innerHTML = `<div class="stats-grid">
    <article class="stat-card"><span>Total bookings</span><strong>${active.length}</strong><small>Confirmed reservations</small></article>
    <article class="stat-card"><span>Today's bookings</span><strong>${today.length}</strong><small>${dateFmt(todayISO)}</small></article>
    <article class="stat-card"><span>Upcoming</span><strong>${future}</strong><small>Active future reservations</small></article>
    <article class="stat-card"><span>Payments collected</span><strong>${money(collected)}</strong><small>${pending} bookings have a balance</small></article>
    </div><div class="overview-grid"><section class="panel"><div class="panel-head"><h3>Recent bookings</h3><button class="small-action" data-nav="bookings">VIEW ALL</button></div>${bookingTable(latest,false)}</section>
    <section class="panel"><div class="panel-head"><h3>Enquiry inbox</h3><button class="small-action" data-nav="enquiries">OPEN INBOX · ${unread} NEW</button></div>${renderEnquiryBrief(currentEnquiries.slice(0,5))}</section></div>`;
  bindNavButtons();
}
function renderEnquiryBrief(rows) { return rows.length ? rows.map(e => `<div class="message-item ${e.status === "new" ? "new" : ""}"><h4>${escapeHtml(e.subject)}</h4><small>${escapeHtml(e.customer_name)} · ${dateFmt(String(e.created_at || "").slice(0,10))}</small><p>${escapeHtml(e.message).slice(0,130)}${e.message.length > 130 ? "…" : ""}</p></div>`).join("") : `<div class="empty-state">No enquiries yet.</div>`; }
function bindNavButtons() { $$('[data-nav]').forEach(b => b.addEventListener("click", () => navigate(b.dataset.nav))); }
function bindBookingActions(root = document) {
  $$('[data-action]', root).forEach(btn => btn.addEventListener("click", () => {
    const booking = currentBookings.find(b => b.id === btn.dataset.id); if (!booking) return;
    if (btn.dataset.action === "reschedule") openReschedule(booking);
    if (btn.dataset.action === "payment") openPayment(booking);
    if (btn.dataset.action === "cancel") cancelBooking(booking);
  }));
}
function renderBookings() {
  const dates = [...new Set(currentBookings.map(b => b.booking_date))].sort();
  $("#bookingsPage").innerHTML = `<div class="page-heading"><div><h3>All reservations</h3><p>Online and walk-in bookings share the physical resource calendar.</p></div><div class="button-row"><button class="primary" id="newWalkIn">+ ADD WALK-IN</button><button class="secondary" id="exportCsv">EXPORT CSV</button></div></div>
    <div class="toolbar"><input id="bookingSearch" placeholder="Search name, reference, phone or email"><select id="bookingSport"><option value="">All sports</option><option>Football</option><option>Cricket</option><option>Badminton</option></select><select id="bookingMode"><option value="">All modes</option><option value="online">Online</option><option value="offline">Offline</option></select><select id="bookingStatusFilter" aria-label="Booking status"><option value="confirmed">Confirmed bookings</option><option value="pending">Pending attempts</option><option value="expired">Expired attempts</option><option value="cancelled">Cancelled bookings</option><option value="all">All records</option></select><select id="bookingPay"><option value="">All payment status</option><option value="paid">Paid</option><option value="pending">Pending</option><option value="unpaid">Unpaid</option><option value="failed">Failed</option></select><input id="bookingDate" type="date" aria-label="Filter by date"></div><div id="bookingTable"></div>`;
  $("#newWalkIn").onclick = openOffline; $("#exportCsv").onclick = exportBookings;
  ["bookingSearch", "bookingSport", "bookingMode", "bookingStatusFilter", "bookingPay", "bookingDate"].forEach(id => $(`#${id}`).addEventListener("input", filterBookings));
  filterBookings();
}
function filterBookings() {
  const q = $("#bookingSearch").value.trim().toLowerCase(), sport = $("#bookingSport").value, mode = $("#bookingMode").value, pay = $("#bookingPay").value, date = $("#bookingDate").value;
  const status = $("#bookingStatusFilter").value;
  const rows = currentBookings.filter(b => (status === "all" || b.booking_status === status) && (!q || [b.booking_reference,b.customer_name,b.customer_phone,b.customer_email].some(v => String(v || "").toLowerCase().includes(q))) && (!sport || b.sport === sport) && (!mode || (b.booking_mode || "online") === mode) && (!pay || b.payment_status === pay) && (!date || b.booking_date === date));
  $("#bookingTable").innerHTML = bookingTable(rows); bindBookingActions($("#bookingTable"));
}
function exportBookings() {
  const cols = ["booking_reference","customer_name","customer_phone","customer_email","sport","resource","booking_date","start_time","end_time","duration","booking_mode","amount_paid","total_amount","payment_method","payment_status","booking_status"];
  const status = $("#bookingStatusFilter")?.value || "confirmed";
  const rows = currentBookings.filter(b => status === "all" || b.booking_status === status);
  const csv = [cols.join(","), ...rows.map(b => cols.map(k => `"${String(k === "resource" ? b.resources?.resource_name : b[k] ?? "").replaceAll('"','""')}"`).join(","))].join("\r\n");
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" })); a.download = `momenta-bookings-${todayISO}.csv`; a.click(); URL.revokeObjectURL(a.href);
}

function renderSchedule() {
  const blocks = currentBlocks.length ? currentBlocks.map(x => `<div class="block-row"><span><strong>${escapeHtml(x.resources?.resource_name === "shared_turf" ? "Shared Turf" : "Badminton Court")}</strong><small>${dateFmt(x.booking_date)} · ${timeFmt(x.start_time)}–${timeFmt(x.end_time)} · ${escapeHtml(x.reason)}</small></span><button class="small-action danger" data-unblock="${escapeHtml(x.id)}">UNBLOCK</button></div>`).join("") : `<p class="muted">No blocked dates or times.</p>`;
  $("#schedulePage").innerHTML = `<div class="page-heading"><div><h3>Calendar &amp; walk-ins</h3><p>Record a customer who books at the facility, or block a resource for a closure.</p></div><button class="primary" id="scheduleWalkIn">+ NEW OFFLINE BOOKING</button></div>
    <div class="schedule-grid"><section class="panel"><h3>Block dates or hours</h3><form id="blockForm" class="schedule-form"><label>Physical resource<select name="resource"><option value="shared_turf">SHARED TURF · Football + Cricket</option><option value="badminton_court">BADMINTON COURT</option></select></label><label>Date<input type="date" name="booking_date" min="${todayISO}" required></label><div class="form-grid"><label>Start<select name="start_time" required></select></label><label>End<select name="end_time" required></select></label></div><label>Reason<input name="reason" placeholder="Maintenance, closure, etc." required></label><button class="primary" type="submit">BLOCK RESOURCE TIME</button><p class="error" id="blockError"></p></form></section>
    <section class="panel"><h3>Current blocks</h3>${blocks}</section></div>
    <section class="panel" style="margin-top:14px"><div class="panel-head"><h3>Reservations for a date</h3><input id="calendarDate" type="date" value="${todayISO}" aria-label="Calendar date"></div><div id="dayCalendar"></div></section>`;
  $("#scheduleWalkIn").onclick = openOffline;
  const form = $("#blockForm"); makeTimeOptions($('[name=start_time]', form), "05:00"); makeTimeOptions($('[name=end_time]', form), "24:00");
  form.addEventListener("submit", blockTime); $("#calendarDate").addEventListener("change", renderDay); renderDay();
  $$('[data-unblock]').forEach(b => b.addEventListener("click", () => unblockTime(b.dataset.unblock)));
}
function renderDay() {
  const date = $("#calendarDate")?.value; if (!date) return;
  const bookings = currentBookings.filter(b => b.booking_date === date && b.booking_status === "confirmed").sort((a,b) => a.start_time.localeCompare(b.start_time));
  const blocks = currentBlocks.filter(b => b.booking_date === date);
  const items = [...bookings.map(b => ({ start:b.start_time, text:`${b.sport} · ${b.customer_name} · ${b.booking_mode || "online"}`, sub:`${timeFmt(b.start_time)}–${timeFmt(b.end_time)} · ${b.resources?.resource_name === "shared_turf" ? "Shared Turf" : "Badminton Court"}`,status:b.payment_status })), ...blocks.map(b => ({start:b.start_time,text:b.resources?.resource_name === "shared_turf" ? "Shared Turf block" : "Badminton Court block",sub:`${timeFmt(b.start_time)}–${timeFmt(b.end_time)} · ${b.reason}`,status:"blocked"}))].sort((a,b)=>a.start.localeCompare(b.start));
  $("#dayCalendar").innerHTML = items.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>TIME</th><th>RESERVATION / BLOCK</th><th>STATUS</th></tr></thead><tbody>${items.map(x=>`<tr><td>${timeFmt(x.start)}</td><td>${escapeHtml(x.text)}<small>${escapeHtml(x.sub)}</small></td><td>${statusChip(x.status)}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty-state">No reservations or blocks for ${dateFmt(date)}.</div>`;
}
async function blockTime(event) {
  event.preventDefault(); const form = event.currentTarget, data = new FormData(form), error = $("#blockError"), button = $("button[type=submit]", form); error.textContent = ""; setBusy(button,true);
  try { const { error: e } = await db.rpc("admin_block_resource_time", { p_resource_name:data.get("resource"),p_booking_date:data.get("booking_date"),p_start_time:data.get("start_time"),p_end_time:data.get("end_time"),p_reason:data.get("reason") }); if(e) throw e; form.reset(); await reloadAll(); toast("Resource time blocked."); }
  catch(e) { fail(e,error); } finally { setBusy(button,false); }
}
async function unblockTime(id) { if(!confirm("Remove this block and make its time available again?")) return; const {error}=await db.rpc("admin_unblock_resource_time",{p_block_id:id}); if(error)return fail(error); await reloadAll(); toast("Block removed."); }

function renderEnquiries() {
  $("#enquiriesPage").innerHTML = `<div class="page-heading"><div><h3>Customer messages</h3><p>Website enquiries appear here as soon as they are saved in Supabase.</p></div><button class="secondary" id="refreshEnquiries">REFRESH</button></div>${renderEnquiryList(currentEnquiries)}`;
  $("#refreshEnquiries").onclick = () => reloadAll().catch(fail); bindEnquiryActions($("#enquiriesPage"));
}
function renderEnquiryList(rows) {
  return rows.length ? `<section class="panel">${rows.map(e => `<article class="message-item ${e.status === "new" ? "new" : ""}"><div class="panel-head"><h4>${escapeHtml(e.subject)}</h4>${statusChip(e.status)}</div><small>${escapeHtml(e.customer_name)} · ${escapeHtml(e.customer_email)} · ${escapeHtml(e.customer_phone)} · ${new Date(e.created_at).toLocaleString("en-IN")}</small><p>${escapeHtml(e.message)}</p><div class="message-actions"><a class="small-action" href="mailto:${encodeURIComponent(e.customer_email)}?subject=${encodeURIComponent(`Re: ${e.subject}`)}">REPLY BY EMAIL</a><a class="small-action" href="https://wa.me/${escapeHtml(String(e.customer_phone).replace(/\D/g,""))}" target="_blank" rel="noreferrer">WHATSAPP</a><button class="small-action" data-enquiry-status="${e.status === "new" ? "read" : "new"}" data-id="${escapeHtml(e.id)}">MARK ${e.status === "new" ? "READ" : "UNREAD"}</button><button class="small-action" data-enquiry-status="archived" data-id="${escapeHtml(e.id)}">ARCHIVE</button></div></article>`).join("")}</section>` : `<div class="empty-state">No enquiries have been submitted.</div>`;
}
function bindEnquiryActions(root) { $$('[data-enquiry-status]',root).forEach(b=>b.addEventListener("click",async()=>{const {error}=await db.rpc("admin_set_enquiry_status",{p_enquiry_id:b.dataset.id,p_status:b.dataset.enquiryStatus});if(error)return fail(error);await reloadAll();toast("Enquiry updated.")})); }
function renderDrawer() { const d=$("#messageDrawer"); d.innerHTML=`<div class="drawer-head"><div><p class="eyebrow">MOMENTA INBOX</p><h3>Customer enquiries</h3></div><button class="close-modal" id="closeDrawer" aria-label="Close inbox">×</button></div>${renderEnquiryList(currentEnquiries)}`; $("#closeDrawer").onclick=()=>d.hidden=true; bindEnquiryActions(d); }

function renderCustomers() {
  const grouped = new Map();
  for (const b of currentBookings) { const key = (b.customer_email || b.customer_phone).toLowerCase(); if(!grouped.has(key)) grouped.set(key,{name:b.customer_name,phone:b.customer_phone,email:b.customer_email,total:0,spend:0,last:b.booking_date}); const c=grouped.get(key); c.total++;c.spend+=Number(b.amount_paid||0);if(b.booking_date>c.last)c.last=b.booking_date; }
  const customers=[...grouped.values()].sort((a,b)=>b.spend-a.spend);
  $("#customersPage").innerHTML=`<div class="page-heading"><div><h3>Customers</h3><p>Summary from recorded reservations.</p></div><input id="customerSearch" placeholder="Search customers"></div><div class="customer-grid" id="customerGrid">${customerCards(customers)}</div>`;
  $("#customerSearch").addEventListener("input",e=>{$("#customerGrid").innerHTML=customerCards(customers.filter(c=>[c.name,c.phone,c.email].some(x=>String(x||"").toLowerCase().includes(e.target.value.toLowerCase()))))});
}
function customerCards(rows){return rows.length?rows.map(c=>`<article class="customer-card"><h4>${escapeHtml(c.name)}</h4><p>${escapeHtml(c.phone)} · ${escapeHtml(c.email||"No email")}</p><small>${c.total} booking${c.total===1?"":"s"} · ${money(c.spend)} paid · last ${dateFmt(c.last)}</small></article>`).join(""):`<div class="empty-state">No customer records yet.</div>`;}

async function renderGeneric(page) {
  const host=$("#genericPage"); host.innerHTML=`<div class="empty-state">Loading ${escapeHtml(page)}…</div>`;
  try {
    if(page==="gallery"){
      const {data,error}=await db.from("gallery").select("*").order("display_order");if(error)throw error;
      host.innerHTML=`<div class="page-heading"><div><h3>Gallery management</h3><p>Private Storage uploads; only published database records should appear on the public website.</p></div></div><form id="galleryUpload" class="panel toolbar"><input name="title" placeholder="Image title" required><input name="description" placeholder="Short description"><input name="image" type="file" accept="image/jpeg,image/png,image/webp" required><button class="primary">UPLOAD IMAGE</button></form><div class="panel"><div class="table-wrap"><table class="data-table"><thead><tr><th>TITLE</th><th>DESCRIPTION</th><th>ORDER</th><th>FEATURED</th><th>PUBLISHED</th><th>ACTION</th></tr></thead><tbody>${(data||[]).map(x=>`<tr><td><input data-field="title" value="${escapeHtml(x.title)}" data-row="${escapeHtml(x.id)}"></td><td><input data-field="description" value="${escapeHtml(x.description)}" data-row="${escapeHtml(x.id)}"></td><td><input data-field="display_order" type="number" value="${x.display_order}" data-row="${escapeHtml(x.id)}"></td><td><input data-field="is_featured" type="checkbox" ${x.is_featured?"checked":""} data-row="${escapeHtml(x.id)}"></td><td><input data-field="published" type="checkbox" ${x.published?"checked":""} data-row="${escapeHtml(x.id)}"></td><td><button class="small-action" data-save-gallery="${escapeHtml(x.id)}">SAVE</button><button class="small-action danger" data-delete-gallery="${escapeHtml(x.id)}">DELETE</button></td></tr>`).join("")||`<tr><td colspan="6">No uploaded images yet.</td></tr>`}</tbody></table></div></div>`;
      $("#galleryUpload").addEventListener("submit",uploadGallery);$$("[data-save-gallery]").forEach(b=>b.onclick=()=>saveGallery(b.dataset.saveGallery));$$("[data-delete-gallery]").forEach(b=>b.onclick=()=>deleteGallery(b.dataset.deleteGallery));return;
    }
    if(page==="packages"){
      const {data,error}=await db.from("packages").select("*").order("display_order");if(error)throw error;
      host.innerHTML=`<div class="page-heading"><div><h3>Monthly packages</h3><p>Update public names, amounts, benefits and visibility.</p></div></div><form id="packageNew" class="panel toolbar"><input name="name" placeholder="Package name" required><input name="price" type="number" placeholder="₹ price" min="0" required><input name="description" placeholder="Benefits / description"><button class="primary">ADD PACKAGE</button></form><div class="panel"><div class="table-wrap"><table class="data-table"><thead><tr><th>NAME</th><th>PRICE</th><th>DESCRIPTION</th><th>ACTIVE</th><th>ORDER</th><th>ACTION</th></tr></thead><tbody>${(data||[]).map(x=>`<tr><td><input data-f="name" value="${escapeHtml(x.name)}" data-id="${x.id}"></td><td><input data-f="price" type="number" min="0" value="${x.price}" data-id="${x.id}"></td><td><input data-f="description" value="${escapeHtml(x.description)}" data-id="${x.id}"></td><td><input data-f="active" type="checkbox" ${x.active?"checked":""} data-id="${x.id}"></td><td><input data-f="display_order" type="number" value="${x.display_order}" data-id="${x.id}"></td><td><button class="small-action" data-save-package="${x.id}">SAVE</button><button class="small-action danger" data-delete-package="${x.id}">DELETE</button></td></tr>`).join("")}</tbody></table></div></div>`;
      $("#packageNew").onsubmit=addPackage;$$('[data-save-package]').forEach(b=>b.onclick=()=>savePackage(b.dataset.savePackage));$$('[data-delete-package]').forEach(b=>b.onclick=()=>deleteRow("packages",b.dataset.deletePackage));return;
    }
    if(page==="pricing"){
      const {data,error}=await db.from("pricing").select("*,resources(resource_name)").eq("active",true).order("sport").order("start_time");if(error)throw error;
      host.innerHTML=`<div class="page-heading"><div><h3>Pricing &amp; availability</h3><p>Football and Cricket prices apply to the shared turf. Turf discounts apply from two hours. Badminton add-ons are charged separately.</p></div></div><div class="panel"><div class="table-wrap"><table class="data-table"><thead><tr><th>RESOURCE</th><th>SPORT</th><th>FROM</th><th>UNTIL</th><th>₹ / HOUR</th><th>₹ / HOUR (2+)</th><th>ACTIVE</th><th>ACTION</th></tr></thead><tbody>${(data||[]).map(x=>`<tr><td>${x.resources?.resource_name==="shared_turf"?"Shared Turf":"Badminton Court"}</td><td>${escapeHtml(x.sport)}</td><td>${timeFmt(x.start_time)}</td><td>${timeFmt(x.end_time)}</td><td><input data-rate="rate" type="number" min="0" value="${x.rate}" data-id="${x.id}"></td><td><input data-rate="multi" type="number" min="0" value="${x.multi_hour_rate??""}" data-id="${x.id}" ${x.multi_hour_rate===null?"disabled":""}></td><td><input data-rate="active" type="checkbox" ${x.active?"checked":""} data-id="${x.id}"></td><td><button class="small-action" data-save-price="${x.id}">SAVE</button></td></tr>`).join("")}</tbody></table></div></div>`;
      $$('[data-save-price]').forEach(b=>b.onclick=()=>savePrice(b.dataset.savePrice));return;
    }
    if(page==="faqs"){
      const {data,error}=await db.from("faqs").select("*").order("display_order");if(error)throw error;
      host.innerHTML=`<div class="page-heading"><div><h3>Frequently asked questions</h3><p>Edit answers shown on the public site.</p></div></div><form id="faqNew" class="panel"><div class="form-grid"><label>Question<input name="question" required></label><label>Answer<input name="answer" required></label><label>Display order<input name="display_order" type="number" value="0"></label><button class="primary">ADD FAQ</button></div></form><div class="panel" style="margin-top:12px"><div class="table-wrap"><table class="data-table"><thead><tr><th>QUESTION</th><th>ANSWER</th><th>ACTIVE</th><th>ORDER</th><th>ACTION</th></tr></thead><tbody>${(data||[]).map(x=>`<tr><td><input data-faq="question" value="${escapeHtml(x.question)}" data-id="${x.id}"></td><td><input data-faq="answer" value="${escapeHtml(x.answer)}" data-id="${x.id}"></td><td><input data-faq="active" type="checkbox" ${x.active?"checked":""} data-id="${x.id}"></td><td><input data-faq="display_order" type="number" value="${x.display_order}" data-id="${x.id}"></td><td><button class="small-action" data-save-faq="${x.id}">SAVE</button><button class="small-action danger" data-delete-faq="${x.id}">DELETE</button></td></tr>`).join("")}</tbody></table></div></div>`;
      $("#faqNew").onsubmit=addFaq;$$('[data-save-faq]').forEach(b=>b.onclick=()=>saveFaq(b.dataset.saveFaq));$$('[data-delete-faq]').forEach(b=>b.onclick=()=>deleteRow("faqs",b.dataset.id));return;
    }
    if(page==="settings"){
      const {data,error}=await db.from("website_settings").select("*").order("setting_key");if(error)throw error;
      host.innerHTML=`<div class="page-heading"><div><h3>Website settings</h3><p>Values are stored as JSON. Publicly readable keys are limited by database policy.</p></div></div><form id="settingNew" class="panel toolbar"><input name="setting_key" placeholder="setting_key" required><input name="setting_value" placeholder='JSON value e.g. "09:00–18:00"' required><button class="primary">ADD SETTING</button></form><div class="panel"><div class="table-wrap"><table class="data-table"><thead><tr><th>KEY</th><th>VALUE (JSON)</th><th>ACTION</th></tr></thead><tbody>${(data||[]).map(x=>`<tr><td><strong>${escapeHtml(x.setting_key)}</strong></td><td><input data-setting="value" value="${escapeHtml(JSON.stringify(x.setting_value))}" data-id="${x.id}"></td><td><button class="small-action" data-save-setting="${x.id}">SAVE</button><button class="small-action danger" data-delete-setting="${x.id}">DELETE</button></td></tr>`).join("")}</tbody></table></div></div>`;
      $("#settingNew").onsubmit=addSetting;$$('[data-save-setting]').forEach(b=>b.onclick=()=>saveSetting(b.dataset.id));$$('[data-delete-setting]').forEach(b=>b.onclick=()=>deleteRow("website_settings",b.dataset.id));return;
    }
  } catch(error) { fail(error); host.innerHTML=`<div class="empty-state">${escapeHtml(error.message)}</div>`; }
}

async function saveGallery(id){const v=field=>{const e=$(`[data-row="${id}"][data-field="${field}"]`);return e.type==="checkbox"?e.checked:field==="display_order"?Number(e.value):e.value};const {error}=await db.from("gallery").update({title:v("title"),description:v("description"),display_order:v("display_order"),is_featured:v("is_featured"),published:v("published")}).eq("id",id);if(error)return fail(error);toast("Gallery item updated.");}
async function uploadGallery(e){e.preventDefault();const f=e.currentTarget,d=new FormData(f),file=d.get("image"),button=$("button",f);if(!file||!file.size)return; if(file.size>8*1024*1024)return toast("Choose an image under 8 MB.",true);setBusy(button,true,"UPLOADING…");try{const extension=file.name.split(".").pop().toLowerCase();if(!["jpg","jpeg","png","webp"].includes(extension))throw new Error("Upload a JPG, PNG, or WebP image.");const path=`${crypto.randomUUID()}.${extension}`;const {error:uploadError}=await db.storage.from("momenta-gallery").upload(path,file,{contentType:file.type,upsert:false});if(uploadError)throw uploadError;const {error}=await db.from("gallery").insert({image_url:path,storage_path:path,title:d.get("title"),description:d.get("description"),display_order:currentBookings.length,published:false});if(error){await db.storage.from("momenta-gallery").remove([path]);throw error;}toast("Image uploaded as unpublished.");await renderGeneric("gallery");}catch(error){fail(error);}finally{setBusy(button,false);}}
async function deleteGallery(id){const row=await db.from("gallery").select("storage_path").eq("id",id).maybeSingle();if(row.error)return fail(row.error);if(!confirm("Delete this gallery image? It will be removed from Storage and the gallery."))return;if(row.data?.storage_path){const {error}=await db.storage.from("momenta-gallery").remove([row.data.storage_path]);if(error)return fail(error);}await deleteRow("gallery",id);}
async function addPackage(e){e.preventDefault();const d=Object.fromEntries(new FormData(e.currentTarget));const {error}=await db.from("packages").insert({name:d.name,price:Number(d.price),description:d.description||"",benefits:d.description?[d.description]:[],display_order:currentBookings.length,active:true});if(error)return fail(error);toast("Package added.");await renderGeneric("packages");}
async function savePackage(id){const val=f=>{const x=$(`[data-id="${id}"][data-f="${f}"]`);return x.type==="checkbox"?x.checked:f==="price"||f==="display_order"?Number(x.value):x.value};const {error}=await db.from("packages").update({name:val("name"),price:val("price"),description:val("description"),display_order:val("display_order"),active:val("active"),benefits:val("description")?[val("description")]:[]}).eq("id",id);if(error)return fail(error);toast("Package saved.");}
async function savePrice(id){const rate=Number($(`[data-rate="rate"][data-id="${id}"]`).value),active=$(`[data-rate="active"][data-id="${id}"]`).checked;const multiField=$(`[data-rate="multi"][data-id="${id}"]`),multi_hour_rate=multiField.disabled?null:Number(multiField.value);const {error}=await db.from("pricing").update({rate,multi_hour_rate,active}).eq("id",id);if(error)return fail(error);toast("Pricing updated.");await reloadAll();}
async function addFaq(e){e.preventDefault();const d=Object.fromEntries(new FormData(e.currentTarget));const {error}=await db.from("faqs").insert({question:d.question,answer:d.answer,display_order:Number(d.display_order)||0,active:true});if(error)return fail(error);toast("FAQ added.");await renderGeneric("faqs");}
async function saveFaq(id){const value=f=>{const e=$(`[data-faq="${f}"][data-id="${id}"]`);return e.type==="checkbox"?e.checked:f==="display_order"?Number(e.value):e.value};const {error}=await db.from("faqs").update({question:value("question"),answer:value("answer"),active:value("active"),display_order:value("display_order")}).eq("id",id);if(error)return fail(error);toast("FAQ saved.");}
async function addSetting(e){e.preventDefault();const d=Object.fromEntries(new FormData(e.currentTarget));try{const value=JSON.parse(d.setting_value);const {error}=await db.from("website_settings").insert({setting_key:d.setting_key,setting_value:value});if(error)throw error;toast("Setting added.");await renderGeneric("settings");}catch(error){fail(error);}}
async function saveSetting(id){const field=$(`[data-setting="value"][data-id="${id}"]`);try{const value=JSON.parse(field.value);const {error}=await db.from("website_settings").update({setting_value:value,updated_at:new Date().toISOString()}).eq("id",id);if(error)throw error;toast("Setting saved.");}catch(error){fail(error);}}
async function deleteRow(table,id){if(!confirm(`Delete this ${table.slice(0,-1)} record?`))return;const {error}=await db.from(table).delete().eq("id",id);if(error)return fail(error);toast("Record deleted.");await renderGeneric(currentPage);}

function openOffline() {
  const form=$("#offlineForm"); form.reset(); form.booking_date.value=todayISO; form.start_time.value="17:00"; form.end_time.value="18:00"; form.amount_paid.value="0"; $(".shuttle-field").hidden=true; $("#offlineRacketField").hidden=true; $("#offlineError").textContent="";
  $("#offlineDialog").showModal(); updateOfflinePrice();
}
for(const name of ["start_time","end_time"]) for(const target of [$("#offlineForm [name="+name+"]"),$("#rescheduleForm [name="+name+"]")]) makeTimeOptions(target,name==="start_time"?"17:00":"18:00");
$("#offlineForm [name=sport]").addEventListener("change",e=>{$(".shuttle-field").hidden=e.target.value!=="Badminton"; $("#offlineRacketField").hidden=e.target.value!=="Badminton"; updateOfflinePrice()});
$("#offlineForm [name=shuttle_required]").addEventListener("change",updateOfflinePrice);
$("#offlineForm [name=booking_date]").addEventListener("change",updateOfflinePrice);
$("#offlineForm [name=start_time]").addEventListener("change",updateOfflinePrice);
$("#offlineForm [name=end_time]").addEventListener("change",updateOfflinePrice);
function updateOfflinePrice(){
 const form=$("#offlineForm");if(!form)return;
 const sport=form.sport.value,start=Number(String(form.start_time.value).slice(0,2)),end=Number(String(form.end_time.value).slice(0,2));
 const hours=Array.from({length:Math.max(0,end-start)},(_,i)=>start+i);
 if(!hours.length)return;
 try {
  const prices=currentPricing.map(p=>({...p}));
  const quote=MomentaPricing.quote({sport,hours,racket:sport==="Badminton"&&form.racket_required.checked,shuttle:sport==="Badminton"&&form.shuttle_required.value==="true"},prices);
  form.total_amount.value=quote.total;
 } catch { form.total_amount.value=""; }
}
$("#offlineForm [name=racket_required]").addEventListener("change",updateOfflinePrice);
function openReschedule(b){const f=$("#rescheduleForm");f.booking_id.value=b.id;f.booking_date.value=b.booking_date;makeTimeOptions(f.start_time,b.start_time);makeTimeOptions(f.end_time,b.end_time);$("#rescheduleError").textContent="";$("#rescheduleDialog").showModal();}
function openPayment(b){const f=$("#paymentForm");f.booking_id.value=b.id;f.amount_paid.value=b.amount_paid||0;f.payment_method.value=b.payment_method||"online";$("#paymentError").textContent="";$("#paymentDialog").showModal();}
$("#offlineForm").addEventListener("submit",async event=>{event.preventDefault();const f=event.currentTarget,d=new FormData(f),btn=$("button[type=submit]",f),err=$("#offlineError");err.textContent="";setBusy(btn,true);
  try{const sport=d.get("sport");const args={p_customer_name:d.get("customer_name"),p_customer_phone:d.get("customer_phone"),p_customer_email:d.get("customer_email"),p_sport:sport,p_booking_date:d.get("booking_date"),p_start_time:d.get("start_time"),p_end_time:d.get("end_time"),p_total_amount:Number(d.get("total_amount")),p_amount_paid:Number(d.get("amount_paid")),p_payment_method:d.get("payment_method"),p_shuttle_required:sport==="Badminton"?d.get("shuttle_required")==="true":null,p_admin_notes:d.get("admin_notes")};const {data,error}=await db.rpc("admin_create_offline_booking",args);if(error)throw error;
 const id=data?.[0]?.id;
 if(id&&sport==="Badminton"&&d.get("racket_required")){
   const {error:detailError}=await db.from("bookings").update({racket_required:true}).eq("id",id);
   if(detailError)toast("Booking saved. Racket detail could not be recorded.");
 }
 $("#offlineDialog").close();await reloadAll();toast(`Walk-in saved: ${data?.[0]?.booking_reference||"booking"}`)}catch(e){fail(e,err)}finally{setBusy(btn,false)}
});
$("#rescheduleForm").addEventListener("submit",async event=>{event.preventDefault();const f=event.currentTarget,d=new FormData(f),btn=$("button[type=submit]",f),err=$("#rescheduleError");err.textContent="";setBusy(btn,true);
 try{const {error}=await db.rpc("admin_reschedule_booking",{p_booking_id:d.get("booking_id"),p_booking_date:d.get("booking_date"),p_start_time:d.get("start_time"),p_end_time:d.get("end_time")});if(error)throw error;$("#rescheduleDialog").close();await reloadAll();toast("Booking date and time updated.")}catch(e){fail(e,err)}finally{setBusy(btn,false)}
});
$("#paymentForm").addEventListener("submit",async event=>{event.preventDefault();const f=event.currentTarget,d=new FormData(f),btn=$("button[type=submit]",f),err=$("#paymentError");err.textContent="";setBusy(btn,true);
 try{const {error}=await db.rpc("admin_update_payment",{p_booking_id:d.get("booking_id"),p_amount_paid:Number(d.get("amount_paid")),p_payment_method:d.get("payment_method")});if(error)throw error;$("#paymentDialog").close();await reloadAll();toast("Payment amount updated.")}catch(e){fail(e,err)}finally{setBusy(btn,false)}
});
async function cancelBooking(b){if(!confirm(`Cancel ${b.booking_reference}? The occupied slots will be released. Any payment refund must be processed separately.`))return;const {error}=await db.rpc("admin_cancel_booking",{p_booking_id:b.id});if(error)return fail(error);await reloadAll();toast("Booking cancelled and slots released.");}
for(const id of ["offlineDialog","rescheduleDialog","paymentDialog"]) $$("[data-close="+id+"]").forEach(b=>b.addEventListener("click",()=>$("#"+id).close()));

const adminDateInput=$("#offlineForm [name=booking_date]");adminDateInput.min=todayISO;$("#blockForm [name=booking_date]")?.setAttribute("min",todayISO);
function syncAdminDay() {
  const next = indiaToday(); if (next === todayISO) return;
  const previous = todayISO; todayISO = next;
  for (const input of $$("[name=booking_date]")) {
    input.min = next;
    if (!input.value || input.value === previous || input.value < next) input.value = next;
  }
  const calendar = $("#calendarDate");
  if (calendar?.value === previous) { calendar.value = next; renderDay(); }
  if (currentPage === "overview" && !$("#appView").hidden) renderCurrentPage();
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) syncAdminDay(); });
window.addEventListener("focus", syncAdminDay);
window.setInterval(syncAdminDay, 60000);
for(const dialog of $$('dialog')) dialog.addEventListener("click",e=>{if(e.target===dialog)dialog.close()});

function refreshAdminDate(){const day=indiaToday();if(day!==todayISO){todayISO=day;if(db&& !$("#appView").hidden)renderCurrentPage();}}
window.addEventListener("focus",refreshAdminDate);
window.setInterval(refreshAdminDate,60000);
