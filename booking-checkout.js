const bookingDialog = $('#bookingDialog');
const bookingForm = $('#customerForm');
const bookingStatus = $('#bookingStatus');
const bookingResult = $('#bookingResult');
let pendingCheckout = null;
let checkoutBusy = false;

function showBookingForm(message = '') {
  bookingForm.hidden = false;
  bookingResult.hidden = true;
  $('#dialogSummary').hidden = false;
  $('.bill-breakdown').hidden = false;
  $('.dialog-copy').hidden = false;
  bookingStatus.textContent = message;
  if (!bookingDialog.open) bookingDialog.showModal();
  $('.booking-dialog-body').scrollTop = 0;
}

function showBookingResult(title, message) {
  bookingForm.hidden = true;
  bookingResult.hidden = false;
  $('#dialogSummary').hidden = true;
  $('.bill-breakdown').hidden = true;
  $('.dialog-copy').hidden = true;
  $('#bookingResultTitle').textContent = title;
  $('#bookingResultDetails').textContent = message;
  bookingStatus.textContent = '';
  if (!bookingDialog.open) bookingDialog.showModal();
  $('.booking-dialog-body').scrollTop = 0;
}

$('#continueBooking').onclick = () => {
  $('#dialogSummary').innerHTML = '<h3>Booking details</h3>' + $('#summaryDetails').innerHTML;
  const quote = quoteSelection();
  renderBill(quote.lines, quote.total);
  showBookingForm();
};
$$('[data-close-booking]').forEach(button => button.addEventListener('click', () => bookingDialog.close()));
bookingDialog.addEventListener('click', event => {
  if (event.target === bookingDialog) bookingDialog.close();
});

bookingForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (checkoutBusy) return;
  const cfg = window.MOMENTA_CONFIG;
  const button = bookingForm.querySelector('button[type=submit]');
  if (!cfg || cfg.supabaseUrl.includes('YOUR_PROJECT_REF') || cfg.supabasePublishableKey.includes('YOUR_SUPABASE')) {
    bookingStatus.textContent = 'Online booking is temporarily unavailable. Please contact Momenta.';
    return;
  }
  if (!window.Razorpay) {
    bookingStatus.textContent = 'Payment checkout could not load. Please try again.';
    return;
  }
  checkoutBusy = true;
  button.disabled = true;
  button.textContent = 'PREPARING PAYMENT…';
  bookingStatus.textContent = '';
  try {
    const details = Object.fromEntries(new FormData(bookingForm).entries());
    const sport = state.resource === 'badminton_court' ? 'Badminton' : state.sport;
    if (!sport || !state.date || !state.slots.length) throw new Error('Please complete your booking selection.');
    const start = Math.min(...state.slots), end = Math.max(...state.slots) + 1;
    const date = new Date(state.date), duration = state.slots.length;
    const payload = {
      name: details.name, phone: details.phone, email: details.email, sport, date: isoDate(date),
      start_time: String(start).padStart(2, '0') + ':00:00',
      end_time: String(end).padStart(2, '0') + ':00:00',
      shuttle_required: state.resource === 'badminton_court' ? state.shuttle === true : null,
      racket_required: state.resource === 'badminton_court' && state.racket
    };
    const selection = JSON.stringify(payload);
    let order = pendingCheckout?.selection === selection &&
      Date.parse(pendingCheckout.order.expires_at) > Date.now() ? pendingCheckout.order : null;
    if (!order) {
      const response = await fetch(cfg.supabaseUrl + '/functions/v1/create-booking-order', {
        method: 'POST', headers: { 'Content-Type': 'application/json', apikey: cfg.supabasePublishableKey },
        body: JSON.stringify(payload)
      });
      order = await response.json();
      if (!response.ok) throw new Error(order.error || 'Selected slot is no longer available.');
      pendingCheckout = { selection, order };
    }
    if (order.price_breakdown) {
      const changed = displayedBillTotal !== order.amount / 100;
      renderBill(order.price_breakdown, order.amount / 100);
      if (changed) {
        bookingStatus.textContent = 'The price has changed. Please review the updated breakdown before proceeding.';
        return;
      }
    }

    // Closing the form while the order is preparing should cancel opening checkout.
    if (!bookingDialog.open) return;

    // Native modal dialogs occupy the browser top layer. Close ours before
    // opening Razorpay so its checkout remains visible and interactive.
    bookingDialog.close();
    let paymentFailure = '';
    const checkout = new Razorpay({
      key: order.key_id, amount: order.amount, currency: order.currency,
      name: 'MOMENTA MULTI SPORTS TURF', description: sport + ' · ' + duration + ' hour(s)',
      order_id: order.order_id,
      prefill: { name: details.name, email: details.email, contact: details.phone },
      notes: { booking_reference: order.booking_reference }, theme: { color: '#102c24' },
      handler: async result => {
        pendingCheckout = null;
        try {
          const verify = await fetch(cfg.supabaseUrl + '/functions/v1/verify-booking-payment', {
            method: 'POST', headers: { 'Content-Type': 'application/json', apikey: cfg.supabasePublishableKey },
            body: JSON.stringify({
              booking_id: order.booking_id, razorpay_order_id: result.razorpay_order_id,
              razorpay_payment_id: result.razorpay_payment_id, razorpay_signature: result.razorpay_signature
            })
          });
          const verified = await verify.json();
          if (!verify.ok) throw new Error(verified.error || 'Payment verification is pending. Contact Momenta with your reference.');
          bookingForm.reset();
          setTimeout(() => showBookingResult('Booking confirmed', [
            'Booking reference: ' + verified.booking_reference, 'Sport: ' + sport,
            'Date: ' + date.toLocaleDateString('en-IN'), 'Time: ' + fmtTime(start) + ' – ' + fmtTime(end),
            'Duration: ' + duration + (duration === 1 ? ' hour' : ' hours'), 'Amount paid: ₹' + (order.amount / 100).toLocaleString('en-IN'),
            '', 'A confirmation email will be sent to ' + details.email + '.'
          ].join('\n')), 100);
        } catch (error) {
          setTimeout(() => showBookingResult('Payment verification pending',
            (error.message || 'Contact Momenta before paying again.') + '\nBooking reference: ' + order.booking_reference), 100);
        }
      },
      modal: { ondismiss: () => {
        checkoutBusy = false;
        button.disabled = false;
        button.textContent = 'PROCEED TO PAYMENT ↗';
        showBookingForm(paymentFailure || 'Payment was cancelled. Your temporary reservation will expire automatically.');
      } }
    });
    checkout.on('payment.failed', failure => {
      paymentFailure = failure.error?.description || 'Payment failed. You can retry in checkout.';
    });
    checkout.open();
  } catch (error) {
    showBookingForm(error.message || 'Unable to start checkout. Please try again.');
  } finally {
    checkoutBusy = false;
    button.disabled = false;
    button.textContent = 'PROCEED TO PAYMENT ↗';
  }
});
