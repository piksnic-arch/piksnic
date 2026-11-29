// Piksnic Event Cloud (/event-cloud): the exclusive one-time product page. Payment is pending:
// "Reserve" stores a request on the server (POST /api/event-cloud/reserve) and the team confirms it.
import { api, toast, modal, esc } from '../ui.js';
import { landingTop } from './landing.js';
import { EVENT_CLOUD, ecMonths, ecPack } from '../event-cloud.js';

const inr = (n) => n.toLocaleString('en-IN');
const tick = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.2 4.2L19 7"/></svg>';
// Who took each photo in the collage: the story is "professional + guest photos in one gallery".
// Our own wedding photos (public/demo, also used by the quotation templates and the demo gallery).
const SHOTS = [
  ['wedding-bride-forest.jpg', 'Photographer'], ['wedding-guests.jpg', 'Guest'], ['wedding-kiss.jpg', 'Photographer'],
  ['wedding-joke.jpg', 'Guest'], ['wedding-walk.jpg', 'Photographer'], ['wedding-henna.jpg', 'Guest'],
];

export function eventCloudPage(app, session) {
  const u = session.user;
  const dash = u ? (u.role === 'photographer' ? '/studio' : '/couple') : null;
  document.body.className = 'lx-body ec-body';
  document.title = 'Piksnic Event Cloud · One Event. Every Memory.';
  document.querySelector('link[rel=canonical]')?.setAttribute('href', 'https://www.piksnic.com/event-cloud');
  const months = ecMonths();
  app.innerHTML = `
  <div class="ec-bg" aria-hidden="true"></div>
  <div class="ec-page">
    ${landingTop('event-cloud', dash)}

    <header class="ec-hero">
      <p class="ec-kicker ec-in"><span class="ec-star" aria-hidden="true">\u2726</span> Exclusive \u00b7 <b>${EVENT_CLOUD.name}</b></p>
      <h1 class="ec-in">One Event.<br>Every Memory.</h1>
      <p class="ec-lead ec-in">Captured by everyone. Connected by <span class="pk-name">piksnic</span>.</p>
      <p class="ec-offer ec-in">Exclusive launch offer \u00b7 Pay for ${EVENT_CLOUD.paidMonths} months. Get <b>${EVENT_CLOUD.bonusMonths} month FREE.</b></p>
    </header>

    <section class="ec-story">
      <div class="ec-collage ec-in" aria-hidden="true">${SHOTS.map(([f, who], i) => `<figure class="s${i}"><img src="/demo/${f}" alt="" loading="lazy" decoding="async"><figcaption>${who}</figcaption></figure>`).join('')}</div>
      <div class="ec-text">
        <p class="ec-label ec-in">The whole story</p>
        <h2 class="ec-in">Every guest is a storyteller.</h2>
        <p class="ec-in">You capture the moments that matter. Your guests catch the ones in between: the cousins on the dance floor, the grandmother\u2019s smile, the view from the back row.</p>
        <p class="ec-in">With Event Cloud, everyone attending scans a QR code or opens a link and adds their photos. Yours and theirs come together in one private gallery, and face recognition helps every guest find themselves in seconds.</p>
        <p class="ec-in ec-quiet">One complete collection of memories, captured by photographers and guests.</p>
      </div>
    </section>

    <section class="ec-story ec-flip">
      <div class="ec-text">
        <p class="ec-label ec-in">For photographers</p>
        <h2 class="ec-in">A new line on every wedding quote.</h2>
        <p class="ec-in">Event Cloud is more than a gallery. It\u2019s an additional revenue stream for your studio.</p>
        <ul class="ec-points">
          <li class="ec-in"><b>Include it in your packages.</b> Offer Event Cloud as part of your wedding and event packages.</li>
          <li class="ec-in"><b>Set your own price.</b> You buy it once from <span class="pk-name">piksnic</span>, and you decide what your clients pay.</li>
          <li class="ec-in"><b>Charge upfront.</b> Collect it from your client with the booking. No subscriptions to manage.</li>
        </ul>
      </div>
      <div class="ec-margin ec-in" aria-hidden="true">
        <div><span>Your cost</span><b>One-time</b></div>
        <i></i>
        <div><span>Your price</span><b>Your call</b></div>
        <i></i>
        <div class="on"><span>The difference</span><b>Yours to keep</b></div>
      </div>
    </section>

    <section class="ec-packs" id="packs" aria-labelledby="ec-packs-h">
      <p class="ec-label ec-in">Choose your Event Cloud</p>
      <h2 id="ec-packs-h" class="ec-in">One payment. One event. Every photo.</h2>
      <p class="ec-offer ec-in">Launch offer \u00b7 Pay for ${EVENT_CLOUD.paidMonths} months, get <b>1 month FREE</b></p>
      <div class="ec-table ec-in" role="table" aria-label="Event Cloud packs">
        <div class="ec-tr ec-th" role="row"><span role="columnheader">Photo capacity</span><span role="columnheader">Validity</span><span role="columnheader">One-time price</span><span></span></div>
        ${EVENT_CLOUD.packs.map((p) => `<div class="ec-tr" role="row">
          <span role="cell" class="ec-cap"><b>${inr(p.photos)}</b> photos</span>
          <span role="cell" class="ec-val">${EVENT_CLOUD.paidMonths} + <em>${EVENT_CLOUD.bonusMonths} month FREE</em></span>
          <span role="cell" class="ec-price">\u20b9${inr(p.price)}</span>
          <span role="cell"><button type="button" class="ec-reserve" data-pack="${p.id}" aria-label="Reserve ${inr(p.photos)} photos">Reserve</button></span>
        </div>`).join('')}
      </div>
      <p class="ec-fine ec-in">One-time payment, no auto-renewal. Prices exclude GST.</p>
    </section>

    <section class="ec-feats" aria-labelledby="ec-feats-h">
      <p class="ec-label ec-in">Exclusive features</p>
      <h2 id="ec-feats-h" class="ec-in">Everything an event deserves.</h2>
      <ul>${EVENT_CLOUD.features.map((f) => `<li class="ec-in">${tick}<span>${f}</span></li>`).join('')}</ul>
    </section>

    <section class="ec-time" aria-labelledby="ec-time-h">
      <p class="ec-label ec-in">How access works</p>
      <h2 id="ec-time-h" class="ec-in">${months} months of memories, then your choice.</h2>
      <ol class="ec-line ec-in">
        <li><b>Day 1</b><span>Gallery opens. Guests start adding photos.</span></li>
        <li><b>Months 1\u20133</b><span>The months you pay for.</span></li>
        <li class="gift"><b>Month 4</b><span>Free, as our launch gift.</span></li>
        <li><b>After month 4</b><span>Access pauses unless the photographer or client extends it.</span></li>
      </ol>
      <p class="ec-in ec-quiet">Reminders go out before the gallery expires, so nobody is caught by surprise.</p>
    </section>

    <section class="ec-end">
      <h2 class="ec-in">Give every event the gallery it deserves.</h2>
      <a class="lx-btn light ec-in" href="#packs">Reserve Event Cloud</a>
      <p class="ec-fine ec-in">Online payment is coming soon. Reserve now and we\u2019ll confirm your pack and payment details personally.</p>
    </section>

    <footer class="lx-foot">
      <span>\u00a9 ${new Date().getFullYear()} <span class="pk-name">piksnic</span></span>
      <a href="/about" data-link>About us</a>
      <a href="/privacy" data-link>Privacy</a>
      <a href="/terms" data-link>Terms</a>
      <a href="mailto:support@piksnic.com">Contact</a>
    </footer>
  </div>`;

  // Same-page anchor without changing the address.
  app.querySelector('.ec-end a[href="#packs"]').addEventListener('click', (e) => { e.preventDefault(); app.querySelector('#packs').scrollIntoView({ behavior: 'smooth' }); });

  app.querySelectorAll('[data-pack]').forEach((b) => b.addEventListener('click', () => reserve(b.dataset.pack, u)));

  // Elements rise in as they scroll into view.
  const items = app.querySelectorAll('.ec-in');
  if (!('IntersectionObserver' in window)) return items.forEach((el) => el.classList.add('on'));
  const io = new IntersectionObserver((list) => list.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('on'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -6% 0px' });
  let prev = null, n = 0;
  items.forEach((el) => { n = el.parentElement === prev ? n + 1 : 0; prev = el.parentElement; el.style.transitionDelay = `${Math.min(n, 5) * 80}ms`; io.observe(el); });
}

function reserve(packId, user) {
  const pack = ecPack(packId);
  modal({
    title: 'Reserve Event Cloud', submitLabel: 'Reserve',
    html: `<p class="small muted">${inr(pack.photos)} photos \u00b7 ${EVENT_CLOUD.paidMonths} + ${EVENT_CLOUD.bonusMonths} month FREE \u00b7 \u20b9${inr(pack.price)} one time. Online payment is coming soon: we\u2019ll confirm your reservation and send payment details.</p>
      <label class="field"><span>Pack</span><select name="pack">${EVENT_CLOUD.packs.map((p) => `<option value="${p.id}"${p.id === pack.id ? ' selected' : ''}>${inr(p.photos)} photos \u00b7 \u20b9${inr(p.price)}</option>`).join('')}</select></label>
      <label class="field"><span>Your name</span><input name="name" required maxlength="80" value="${esc(user?.name || '')}" /></label>
      <label class="field"><span>Email or phone</span><input name="contact" required maxlength="120" value="${esc(user?.email || '')}" /></label>
      <label class="field"><span>Studio</span><input name="studio" maxlength="120" /></label>
      <label class="field"><span>Event date</span><input name="event_date" type="date" /></label>
      <label class="field"><span>Anything we should know?</span><textarea name="message" rows="2" maxlength="2000"></textarea></label>`,
    onSubmit: async (d) => {
      const r = await api('/event-cloud/reserve', { method: 'POST', body: d });
      toast(`Reserved: ${inr(r.photos)} photos. We\u2019ll email payment details; your event appears in your dashboard once paid.`);
    },
  });
}
