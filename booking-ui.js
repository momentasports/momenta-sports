let livePrices = [];
let pricingReady = false;
let displayedBillTotal = 0;

function quoteSelection() {
  const sport = state.resource === 'badminton_court' ? 'Badminton' : (state.sport || 'Football');
  return MomentaPricing.quote({ sport, hours: state.slots, racket: state.racket, shuttle: state.shuttle === true }, livePrices);
}

function currentPrice(hour) {
  if (!pricingReady) return 0;
  const sport = state.resource === 'badminton_court' ? 'Badminton' : (state.sport || 'Football');
  return MomentaPricing.quote({ sport, hours: [hour] }, livePrices).total;
}

function moneyINR(value) {
  return '₹' + Number(value).toLocaleString('en-IN');
}

function renderSessionOptions() {
  const turf = state.resource === 'shared_turf';
  const court = state.resource === 'badminton_court';
  $('#sessionOptions').hidden = !turf && !court;
  $('#sessionSport').hidden = !turf;
  $('#sessionAddons').hidden = !court;
  $$('[data-session-sport]').forEach(b => {
    const active = turf && b.dataset.sessionSport === state.sport;
    b.classList.toggle('active', active);
    b.setAttribute('aria-pressed', String(active));
  });
  $('#racketAddon').checked = state.racket;
  $('#shuttleAddon').checked = state.shuttle === true;
}

function updateSummary() {
  renderSessionOptions();
  const turf = state.resource === 'shared_turf';
  const sport = turf ? (state.sport || 'Turf') : 'Badminton';
  const complete = state.resource && state.date && state.slots.length && (!turf || state.sport);
  $('#summaryTitle').textContent = state.resource ? sport + ' session' : 'Build your game.';
  $('#summaryHint').textContent = state.resource
    ? 'Choose your session options and review your estimate.'
    : 'Select a court, date and time to see your booking summary.';
  const details = $('#summaryDetails');
  details.replaceChildren();
  $('#summaryTotal').textContent = '₹—';
  $('#continueBooking').disabled = true;
  if (!state.resource || !state.date || !state.slots.length || !pricingReady) return;
  const start = Math.min(...state.slots), end = Math.max(...state.slots) + 1;
  const rows = [
    ['Court', turf ? 'Turf' : 'Badminton Court'],
    ['Date', state.date.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })],
    ['Time', fmtTime(start) + ' – ' + fmtTime(end)],
    ['Duration', state.slots.length + (state.slots.length === 1 ? ' hour' : ' hours')]
  ];
  if (turf) rows.unshift(['Game', state.sport || 'Choose above']);
  const quote = quoteSelection();
  rows.forEach(([label, value]) => {
    const row = document.createElement('div');
    row.className = 'summary-row';
    const name = document.createElement('span'), amount = document.createElement('b');
    name.textContent = label; amount.textContent = value;
    row.append(name, amount); details.append(row);
  });
  $('#summaryTotal').textContent = moneyINR(quote.total);
  $('#continueBooking').disabled = !complete;
}

function renderBill(lines, total) {
  displayedBillTotal = total;
  const bill = $('#billLines');
  bill.replaceChildren();
  for (const line of lines) {
    const row = document.createElement('div');
    row.className = 'summary-row';
    const label = document.createElement('span'), amount = document.createElement('b');
    label.textContent = line.label + ' · ' + line.quantity + ' × ' + moneyINR(line.rate);
    amount.textContent = moneyINR(line.amount);
    row.append(label, amount); bill.append(row);
  }
  $('#billTotal').textContent = moneyINR(total);
}

$$('.sport-card').forEach(button => button.onclick = () => {
  state.resource = button.dataset.resource;
  state.sport = null; state.shuttle = false; state.racket = false; state.slots = [];
  $$('.sport-card').forEach(b => b.classList.toggle('active', b === button));
  paintSlots(); updateSummary();
});
$$('[data-session-sport]').forEach(button => button.onclick = () => {
  state.sport = button.dataset.sessionSport;
  updateSummary();
});
$('#racketAddon').onchange = event => { state.racket = event.target.checked; updateSummary(); };
$('#shuttleAddon').onchange = event => { state.shuttle = event.target.checked; updateSummary(); };

async function loadBookingPrices() {
  const note = $('#pricingNotice'), cfg = window.MOMENTA_CONFIG;
  pricingReady = false;
  try {
    const response = await fetch(cfg.supabaseUrl + '/rest/v1/pricing?select=sport,start_time,end_time,rate,multi_hour_rate,shuttle_required&active=eq.true&order=start_time', {
      headers: { apikey: cfg.supabasePublishableKey }
    });
    if (!response.ok) throw new Error('Prices unavailable');
    const rows = await response.json();
    for (const sport of ['Football', 'Cricket', 'Badminton']) {
      for (let hour = 5; hour < 24; hour++) {
        MomentaPricing.quote({ sport, hours: [hour] }, rows);
        if (sport !== 'Badminton') MomentaPricing.quote({ sport, hours: [hour, hour] }, rows);
      }
    }
    livePrices = rows; pricingReady = true; note.hidden = true;
    if (state.resource && state.date) paintSlots();
    updateSummary();
  } catch {
    note.hidden = false;
    note.replaceChildren(document.createTextNode('Live prices could not be loaded. '));
    const retry = document.createElement('button');
    retry.type = 'button'; retry.textContent = 'Try again'; retry.onclick = loadBookingPrices;
    note.append(retry); updateSummary();
  }
}
loadBookingPrices();
