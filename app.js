const $=(s,r=document)=>r.querySelector(s), $$=(s,r=document)=>[...r.querySelectorAll(s)];
const galleryImages=[
 ['images/m1.jpg','Momenta moment 1'],['images/m2.jpg','Momenta moment 2'],['images/m3.jpg','Momenta moment 3'],['images/m4.jpg','Momenta moment 4'],['images/m5.jpg','Momenta moment 5'],['images/m6.jpg','Momenta moment 6'],['images/m7.jpg','Momenta moment 7'],['images/m8.jpg','Momenta moment 8'],['images/m9.jpeg','Momenta moment 9'],['images/m10.jpeg','Momenta moment 10']
].map((x,i)=>({url:x[0],title:x[1],id:i}));
let shuffled=[...galleryImages].sort(()=>Math.random()-.5),page=0,lightIndex=0;
function paintGallery(){const grid=$('#galleryGrid'),set=Array.from({length:4},(_,i)=>shuffled[(page*4+i)%shuffled.length]);grid.innerHTML=set.map((im,i)=>`<button class="gallery-item" data-index="${(page*4+i)%shuffled.length}" data-caption="${im.title}" aria-label="View ${im.title}"><img loading="lazy" src="${im.url}" alt="${im.title} at Momenta sports turf"></button>`).join('');$$('.gallery-item',grid).forEach(btn=>btn.onclick=()=>openLightbox(Number(btn.dataset.index)));}
$('#seeMore').onclick=()=>{page=(page+1)%Math.max(1,Math.ceil(shuffled.length/4));if(page===0){const prev=shuffled.map(i=>i.id).join(',');do{shuffled=[...galleryImages].sort(()=>Math.random()-.5)}while(shuffled.length>4&&shuffled.slice(0,4).map(i=>i.id).join(',')===prev);}paintGallery();};paintGallery();
const light=$('#lightbox');function openLightbox(i){lightIndex=i;showLight();light.showModal()}function showLight(){$('#lightboxImage').src=shuffled[lightIndex].url;$('#lightboxImage').alt=shuffled[lightIndex].title;$('#lightboxCount').textContent=`${lightIndex+1} / ${shuffled.length}`}$('.lightbox-close').onclick=()=>light.close();$('.lightbox-prev').onclick=()=>{lightIndex=(lightIndex-1+shuffled.length)%shuffled.length;showLight()};$('.lightbox-next').onclick=()=>{lightIndex=(lightIndex+1)%shuffled.length;showLight()};light.addEventListener('click',e=>{if(e.target===light)light.close()});document.addEventListener('keydown',e=>{if(!light.open)return;if(e.key==='ArrowRight')$('.lightbox-next').click();if(e.key==='ArrowLeft')$('.lightbox-prev').click()});
const state={resource:null,sport:null,shuttle:null,date:null,slots:[]};const rates={shared_turf:{day:1299,peak:1499},badminton_court:{false:399,true:499}};let availabilitySequence=0,publicRealtimeClient=null;
const dateList=$('#dateList');
const indiaDateParts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'});
function bookingToday(){const p=Object.fromEntries(indiaDateParts.formatToParts(new Date()).map(x=>[x.type,x.value]));return new Date(Number(p.year),Number(p.month)-1,Number(p.day));}
let renderedBookingDay='';
function syncBookingDates(){
 const today=bookingToday(),key=isoDate(today);if(key===renderedBookingDay)return;
 renderedBookingDay=key;const selected=state.date?isoDate(state.date):null;
 if(selected&&selected<key){state.date=null;state.slots=[];}
 dateList.replaceChildren();
 for(let i=0;i<30;i++){const d=new Date(today);d.setDate(d.getDate()+i);const b=document.createElement('button');b.type='button';b.className='date-button';b.classList.toggle('active',isoDate(d)===selected);
 b.innerHTML='<span>'+d.toLocaleDateString('en-IN',{weekday:'short'})+'</span><b>'+d.getDate()+'</b><small>'+d.toLocaleDateString('en-IN',{month:'short'})+'</small>';b.setAttribute('aria-label',d.toDateString());
 b.onclick=()=>{state.date=d;state.slots=[];$$('.date-button').forEach(x=>x.classList.remove('active'));b.classList.add('active');paintSlots();updateSummary()};dateList.append(b)}
 if(selected&&!state.date){paintSlots();updateSummary()}
}
syncBookingDates();
document.addEventListener('visibilitychange',()=>{if(!document.hidden)syncBookingDates()});
window.addEventListener('focus',syncBookingDates);window.setInterval(syncBookingDates,60000);
$$('.sport-card').forEach(b=>b.onclick=()=>{document.getElementById(`availabilityNotice`)?.remove();state.resource=b.dataset.resource;state.sport=null;state.shuttle=null;state.slots=[];$$('.sport-card').forEach(x=>x.classList.toggle('active',x===b));$('#sportChoice').hidden=state.resource!=='shared_turf';$('#shuttleChoice').hidden=state.resource!=='badminton_court';$('#slotList').innerHTML='<p class="placeholder">Choose your game options and a date to see times.</p>';updateSummary()});$$('[data-sport]').forEach(b=>b.onclick=()=>{state.sport=b.dataset.sport;$$('[data-sport]').forEach(x=>x.classList.toggle('active',x===b));paintSlots();updateSummary()});$$('[data-shuttle]').forEach(b=>b.onclick=()=>{state.shuttle=b.dataset.shuttle==='true';$$('[data-shuttle]').forEach(x=>x.classList.toggle('active',x===b));paintSlots();updateSummary()});
let livePrices=[], pricingReady=false;
function priceAt(sport,hour,shuttle=null){
 const time=String(hour).padStart(2,'0')+':00:00';
 const row=livePrices.find(p=>p.sport===sport&&p.shuttle_required===shuttle&&p.start_time<=time&&p.end_time>time);
 return row?Number(row.rate):null;
}
function currentPrice(hour){
 const sport=state.resource==='shared_turf'?(state.sport||'Football'):'Badminton';
 return priceAt(sport,hour,sport==='Badminton'?state.shuttle:null) ??
  (state.resource==='shared_turf'?(hour>=17?rates.shared_turf.peak:rates.shared_turf.day):rates.badminton_court[String(state.shuttle)]);
}
async function loadBookingPrices(){
 const note=$('#pricingNotice'),cfg=window.MOMENTA_CONFIG;
 pricingReady=false;
 try{
  const response=await fetch(cfg.supabaseUrl+'/rest/v1/pricing?select=sport,start_time,end_time,rate,shuttle_required&active=eq.true&order=start_time',{headers:{apikey:cfg.supabasePublishableKey}});
  if(!response.ok)throw new Error('Prices unavailable');
  const rows=await response.json();
  for(const sport of ['Football','Cricket','Badminton'])for(const shuttle of sport==='Badminton'?[false,true]:[null])for(let h=5;h<24;h++){
   const time=String(h).padStart(2,'0')+':00:00';
   if(!rows.some(p=>p.sport===sport&&p.shuttle_required===shuttle&&p.start_time<=time&&p.end_time>time))throw new Error('Prices incomplete');
  }
  livePrices=rows;pricingReady=true;note.hidden=true;
  const money=n=>'₹'+n.toLocaleString('en-IN');
  const day=priceAt('Football',5),evening=priceAt('Football',17);
  const same=Array.from({length:19},(_,i)=>i+5).every(h=>priceAt('Football',h)===priceAt('Cricket',h));
  $('#turfPriceLabel').textContent=same?money(day)+' / hour before 5 PM · '+money(evening)+' / hour from 5 PM':'Rates vary by sport and time';
  if(state.resource&&state.date)paintSlots();
  updateSummary();
 }catch(error){
  note.hidden=false;note.replaceChildren(document.createTextNode('Live prices could not be loaded. '));
  const retry=document.createElement('button');retry.type='button';retry.textContent='Try again';retry.onclick=loadBookingPrices;note.append(retry);
  updateSummary();
 }
}

function paintSlots(){document.getElementById(`availabilityNotice`)?.remove();const box=$('#slotList');if(!state.resource||!state.date||(state.resource==='shared_turf'&&!state.sport)||(state.resource==='badminton_court'&&state.shuttle===null)){box.innerHTML='<p class="placeholder">Choose your game options and a date to see times.</p>';return}const cfg=window.MOMENTA_CONFIG;if(!cfg||cfg.supabaseUrl.includes('YOUR_PROJECT_REF')||cfg.supabasePublishableKey.includes('YOUR_SUPABASE')){box.innerHTML='<p class="placeholder">Live availability is not connected yet. Configure Supabase to select a slot.</p>';return}box.innerHTML='';for(let h=5;h<24;h++){const b=document.createElement('button');b.className='slot';b.classList.toggle('selected',state.slots.includes(h));b.dataset.hour=h;b.textContent=`${fmtTime(h)} – ${fmtTime(h+1)}`;b.title=`₹${currentPrice(h).toLocaleString('en-IN')} for this hour · Checking live availability…`;b.disabled=true;b.onclick=()=>toggleSlot(h);box.append(b)}refreshAvailability();}
function isoDate(d){return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`}
async function refreshAvailability(){
 const cfg=window.MOMENTA_CONFIG;if(!cfg||!state.date||!state.resource)return;
 const seq=++availabilitySequence,date=isoDate(state.date),resource=state.resource;
 const current=()=>seq===availabilitySequence&&state.date&&isoDate(state.date)===date&&state.resource===resource;
 try{
  const response=await fetch(`${cfg.supabaseUrl}/functions/v1/get-availability?date=${encodeURIComponent(date)}&resource=${encodeURIComponent(resource)}`,{headers:{apikey:cfg.supabasePublishableKey}});
  const result=await response.json();if(!response.ok)throw new Error(result.error||'Could not load availability');
  if(!current())return;
  const busy=new Map();for(const row of result.unavailable||[])busy.set(Number(String(row.slot_start).slice(0,2)),row.status);
  $('#availabilityNotice')?.remove();
  $$('.slot').forEach(b=>{const h=Number(b.dataset.hour),status=busy.get(h);b.disabled=Boolean(status);b.classList.toggle('unavailable',Boolean(status));b.classList.toggle('booked',status==='booked'||status==='blocked');b.classList.toggle('held',status==='held');b.title=status==='held'?'Temporarily unavailable — a booking hold is active':status==='blocked'?'Unavailable — resource blocked':status==='booked'?'Already booked':`Available · ₹${currentPrice(h).toLocaleString('en-IN')} for this hour`});
  const remaining=state.slots.filter(h=>!busy.has(h));if(remaining.length!==state.slots.length){state.slots=remaining;$$('.slot').forEach(b=>b.classList.toggle('selected',remaining.includes(Number(b.dataset.hour))));updateSummary()}
 }catch(error){
  if(!current())return;
  $$('.slot').forEach(b=>{b.disabled=true;b.title='Live availability could not be loaded'});
  let notice=$('#availabilityNotice');if(!notice){notice=document.createElement('div');notice.id='availabilityNotice';notice.className='placeholder';$('#slotList').after(notice)}
  notice.replaceChildren(document.createTextNode('Live availability could not be loaded. '));
  const retry=document.createElement('button');retry.type='button';retry.textContent='Try again';retry.onclick=()=>{notice.remove();refreshAvailability()};notice.append(retry);
 }
}
async function connectAvailabilityRealtime(){const cfg=window.MOMENTA_CONFIG;if(!cfg||cfg.supabaseUrl.includes('YOUR_PROJECT_REF')||cfg.supabasePublishableKey.includes('YOUR_SUPABASE'))return;try{const {createClient}=await import('https://esm.sh/@supabase/supabase-js@2');publicRealtimeClient=createClient(cfg.supabaseUrl,cfg.supabasePublishableKey);publicRealtimeClient.channel('momenta-public-slot-updates').on('postgres_changes',{event:'*',schema:'public',table:'booking_slots'},()=>{if(state.resource&&state.date)refreshAvailability()}).subscribe();}catch(error){console.warn('Availability realtime did not connect; booking still checks the database before holding.',error)}}
connectAvailabilityRealtime();
// Poll even if the optional Realtime client cannot be loaded.
window.setInterval(()=>{if(document.visibilityState==='visible'&&state.resource&&state.date&&$('.slot'))refreshAvailability()},20000);
function fmtTime(h){const hour=h%24;return `${hour%12||12}:00 ${hour<12?'AM':'PM'}`}
function toggleSlot(h){const arr=state.slots;const ix=arr.indexOf(h);if(ix!==-1)arr.splice(ix);else if(!arr.length)arr.push(h);else{const lo=Math.min(...arr),hi=Math.max(...arr);if(h===lo-1||h===hi+1)arr.push(h);else{arr.splice(0,arr.length,h)}}arr.sort((a,b)=>a-b);$$('.slot').forEach(b=>b.classList.toggle('selected',arr.includes(Number(b.dataset.hour))));updateSummary()}
function updateSummary(){const complete=state.resource&&state.date&&state.slots.length&&(state.resource==='shared_turf'?state.sport:state.shuttle!==null);const sport=state.resource==='badminton_court'?'Badminton':state.sport;$('#summaryTitle').textContent=complete?`${sport} session`:'Build your game.';$('#summaryHint').textContent=complete?'Your game, your people. Here are the details.':'Select a sport, date and time to see your booking summary.';const details=$('#summaryDetails');if(!complete){details.innerHTML='';$('#summaryTotal').textContent='₹—';$('#continueBooking').disabled=true;return}const start=Math.min(...state.slots),end=Math.max(...state.slots)+1,amount=state.slots.reduce((sum,h)=>sum+currentPrice(h),0);const d=state.date.toLocaleDateString('en-IN',{day:'numeric',month:'long',year:'numeric'});let rows=[['Sport',sport],['Resource',state.resource==='shared_turf'?'Shared Turf':'Badminton Court'],['Date',d],['Time',`${fmtTime(start)} – ${fmtTime(end)}`],['Duration',`${state.slots.length} ${state.slots.length===1?'hour':'hours'}`]];if(state.resource==='badminton_court')rows.push(['Shuttle',state.shuttle?'Included':'Not required']);if(state.resource==='shared_turf'&&state.slots.some(h=>h<17)&&state.slots.some(h=>h>=17))rows.push(['Rates','₹1,299 before 5 PM · ₹1,499 after']);else rows.push(['Hourly rate',`₹${currentPrice(start).toLocaleString('en-IN')}`]);details.innerHTML=rows.map(r=>`<div class="summary-row"><span>${r[0]}</span><b>${r[1]}</b></div>`).join('');$('#summaryTotal').textContent=`₹${amount.toLocaleString('en-IN')}`;$('#continueBooking').disabled=!pricingReady;}
$('#enquiryForm').onsubmit=async e=>{e.preventDefault();const status=$('#enquiryStatus'),cfg=window.MOMENTA_CONFIG;if(!cfg||cfg.supabaseUrl.includes('YOUR_PROJECT_REF')||cfg.supabasePublishableKey.includes('YOUR_SUPABASE')){status.textContent='Enquiry is not connected yet. Please contact Momenta directly.';return}const form=e.currentTarget,data=Object.fromEntries(new FormData(form).entries());const button=form.querySelector('button[type=submit]');button.disabled=true;button.textContent='SENDING…';status.textContent='';try{const response=await fetch(`${cfg.supabaseUrl}/functions/v1/submit-enquiry`,{method:'POST',headers:{'Content-Type':'application/json',apikey:cfg.supabasePublishableKey},body:JSON.stringify(data)});const result=await response.json();if(!response.ok)throw new Error(result.error||'Enquiry could not be submitted.');status.textContent=`Thanks — your enquiry was sent. Reference: ${result.id}`;form.reset()}catch(error){status.textContent=error.message||'Enquiry could not be submitted. Please try again.'}finally{button.disabled=false;button.innerHTML='SEND ENQUIRY <span>↗</span>'}};
function safeText(value){return String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function bindPackageEnquiries(){$$('.pkg-link').forEach(a=>{const msg=`Hello Momenta! I am interested in the ${a.dataset.package} monthly package. Please share more details.`;a.href=`https://wa.me/918084847375?text=${encodeURIComponent(msg)}`;a.target='_blank';a.rel='noreferrer'})}
bindPackageEnquiries();
async function loadPublicContent(){const cfg=window.MOMENTA_CONFIG;if(!cfg||cfg.supabaseUrl.includes('YOUR_PROJECT_REF')||cfg.supabasePublishableKey.includes('YOUR_SUPABASE'))return;try{const response=await fetch(`${cfg.supabaseUrl}/functions/v1/get-public-content`,{headers:{apikey:cfg.supabasePublishableKey}});if(!response.ok)return;const content=await response.json();if(content.gallery?.length){galleryImages.splice(0,galleryImages.length,...content.gallery.filter(x=>x.signed_url).map((x,i)=>({id:x.id,url:x.signed_url,title:x.title||`Momenta moment ${i+1}`})));shuffled=[...galleryImages].sort(()=>Math.random()-.5);page=0;paintGallery()}if(content.packages?.length){$('.package-grid').innerHTML=content.packages.map((x,i)=>`<article class="package ${x.name.toLowerCase().includes('all-in-one')?'featured':''}"><span class="pkg-type">PACKAGE · ${String(i+1).padStart(2,'0')}</span><h3>${safeText(x.name)}</h3><p>${safeText(x.description||'Monthly sports package')}</p><strong>₹${Number(x.price).toLocaleString('en-IN')}<small> / month</small></strong><div class="pkg-perk">${(Array.isArray(x.benefits)?x.benefits:[]).map(safeText).join(' · ')||safeText(x.description||'Enquire for details')}</div><a class="pkg-link" data-package="${safeText(x.name)}" href="#contact">ENQUIRE NOW <span>↗</span></a></article>`).join('');bindPackageEnquiries()}if(content.faqs?.length){$('.faq-list').innerHTML=content.faqs.map(x=>`<details><summary>${safeText(x.question)}<span>+</span></summary><p>${safeText(x.answer)}</p></details>`).join('')}for(const x of content.pricing||[]){const resource=x.resources?.resource_name;if(resource==='shared_turf'&&(x.sport==='Football'||x.sport==='Cricket')){if(String(x.start_time)<='17:00:00')rates.shared_turf.day=Number(x.rate);else rates.shared_turf.peak=Number(x.rate)}else if(resource==='badminton_court'&&x.sport==='Badminton')rates.badminton_court[String(Boolean(x.shuttle_required))]=Number(x.rate)}if(state.resource&&state.date)paintSlots();const hero=content.settings?.hero_image;if(typeof hero==='string'&&/^https?:\/\//i.test(hero))$('.hero-photo img').src=hero;}catch(error){console.warn('Managed public content could not be loaded; built-in content remains visible.',error)}}
loadPublicContent();
const toggle=$('.menu-toggle'),nav=$('.nav');toggle.onclick=()=>{const open=nav.classList.toggle('open');toggle.setAttribute('aria-expanded',String(open));toggle.textContent=open?'×':'☰'};$$('.nav a').forEach(a=>a.addEventListener('click',()=>{nav.classList.remove('open');toggle.setAttribute('aria-expanded','false');toggle.textContent='☰'}));const topbar=$('#topbar');window.addEventListener('scroll',()=>topbar.classList.toggle('scrolled',window.scrollY>25),{passive:true});

loadBookingPrices();
