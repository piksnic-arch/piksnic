// The couple's page: schedule, photos with favourites for the album, payments by UPI, and the guest QR code.
import QRCode from 'qrcode';
import { api, esc, rupees, fmtDate, fmtRange, fmtTime, daysFromToday, toast, confirmBox, copyText, waLink } from '../ui.js';
import { go, logout, session } from '../main.js';
import { gridHtml, lightbox, downloadAll } from '../gallery.js';
import { frameHtml, wireFrame } from '../frame.js';
import { wmFrom, wmDownloads } from '../watermark.js';
import { clientWaiting } from './onboarding.js';

const TABS = [['', 'Overview'], ['photos', 'Photos'], ['payments', 'Payments']];
const photoSrc = (p, kind) => `/api/photos/${p.id}/${kind}`;
let app, parts;

export async function couplePage(root, p) {
  app = root; parts = p;
  const tab = parts[0] || '';
  app.innerHTML = `<p class="muted pad">Loading…</p>`;
  let d;
  try { d = await api('/client'); }
  catch (ex) {
    if (ex.status === 401) { session.user = null; session.studio = null; return go('/login', { replace: true }); }
    app.innerHTML = `<main class="center-page"><h1 class="display">No wedding yet</h1><p class="muted">${esc(ex.message)}</p><button class="btn ghost" data-out>Log out</button></main>`;
    app.querySelector('[data-out]').onclick = logout;
    return;
  }
  if (!d.wedding && d.access?.length) return go(d.access[0].dest, { replace: true });
  if (!d.wedding) return clientWaiting(app, d.profile);
  const w = d.wedding;
  // Clients only ever see their photo gallery, never a dashboard.
  if (w.gallery_token) return go('/p/' + w.gallery_token, { replace: true });
  const days = w.start_date ? daysFromToday(w.start_date) : null;
  document.body.className = 'glass';
  if (w.cover_photo_id) document.body.style.setProperty('--glass-photo', `url(/api/photos/${w.cover_photo_id}/thumb)`);
  app.innerHTML = `
  <div class="couple">
    ${frameHtml({
      brand: d.studio.name, home: '/couple', active: tab,
      items: TABS.map(([k, l]) => [`/couple${k ? '/' + k : ''}`, l, k]),
      left: `${esc(w.couple)}<br>${esc(fmtRange(w.start_date, w.end_date))}${w.city ? '<br>' + esc(w.city) : ''}`,
      right: `<span>© ${new Date().getFullYear()} ${esc(d.studio.name)}</span><span>${esc(session.user.name)} / <button data-out>Log out</button></span>`,
    })}
    <main class="pad" id="ctab">
      <section class="c-hero">
        <p class="eyebrow">${days > 0 ? `${days} days to go` : days === 0 ? 'Today is the day' : 'Married'}</p>
        <h1 class="display">${esc(w.couple)}</h1>
        <p class="muted">${fmtRange(w.start_date, w.end_date)}${w.venue ? ' · ' + esc(w.venue) : ''}${w.city ? ', ' + esc(w.city) : ''}</p>
      </section>
      <div id="cbody"></div>
    </main>
  </div>`;
  wireFrame(app);
  app.querySelector('[data-out]').onclick = logout;
  const el = app.querySelector('#cbody');
  if (tab === 'photos') photosTab(el, d);
  else if (tab === 'payments') paymentsTab(el, d);
  else homeTab(el, d);
}
const refresh = () => couplePage(app, parts);

async function homeTab(el, d) {
  const w = d.wedding;
  const due = d.payments.filter((p) => !p.paid_at);
  const picks = d.photos.filter((p) => p.picked).length;
  const guestUrl = `${location.origin}/g/${w.guest_code}`;
  const qr = await QRCode.toDataURL(guestUrl, { margin: 1, width: 320 });
  el.innerHTML = `
  <div class="cols">
    <section>
      <h2 class="h2">Event schedule</h2>
      ${d.events.length ? `<ul class="rows big">${d.events.map((e) => `
        <li class="row"><span class="date-box">${e.date ? `<b>${new Date(e.date + 'T00:00').getDate()}</b>${fmtDate(e.date).split(' ')[1]}` : '<b>–</b>'}</span>
        <span class="grow"><b>${esc(e.name)}</b>${e.date || e.time || e.venue ? `<small>${esc([fmtDate(e.date, true), fmtTime(e.time), e.venue].filter(Boolean).join(' · '))}</small>` : ''}</span></li>`).join('')}</ul>`
        : '<p class="muted">Your photographer has not added a schedule yet.</p>'}
    </section>
    <section>
      <h2 class="h2">At a glance</h2>
      <ul class="rows">
        <li><a class="row" href="/couple/photos" data-link><span class="grow"><b>${d.photos.length} photos</b><small>${w.picks_submitted_at ? `You sent ${picks} favourites for the album` : picks ? `${picks} favourites picked so far` : 'Pick your favourites for the album'}</small></span><span>›</span></a></li>
        <li><a class="row" href="/couple/payments" data-link><span class="grow"><b>${due.length ? rupees(due.reduce((s, p) => s + p.amount, 0)) + ' due' : 'All paid'}</b><small>${due.length ? `Next: ${esc(due[0].label)}${due[0].due_date ? ' by ' + fmtDate(due[0].due_date) : ''}` : 'Thank you!'}</small></span><span>›</span></a></li>
        <li class="row"><span class="grow"><b>${esc(d.studio.name)}</b><small>Your photographer${d.studio.phone ? ' · ' + esc(d.studio.phone) : ''}</small></span>
          ${d.studio.phone ? `<a class="btn sm wa" target="_blank" rel="noopener" href="${esc(waLink(d.studio.phone, `Hi! This is ${session.user.name} (${w.couple}). `))}">WhatsApp</a>` : ''}</li>
      </ul>
      <section class="card qr-card">
        <h3>Photos for your guests</h3>
        <p class="muted">Put this QR code on your welcome board or send the link to your family group. Guests take a selfie and get only their photos.</p>
        <div class="qr-row"><img src="${qr}" alt="QR code for guests" width="130" height="130" />
          <div class="btns col"><button class="btn sm ghost" data-copy>Copy link</button><a class="btn sm ghost" href="${qr}" download="guest-qr.png">Download QR</a>
          <a class="btn sm wa" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(`Find your photos from our wedding with one selfie: ${guestUrl}`)}">Share on WhatsApp</a></div></div>
      </section>
    </section>
  </div>`;
  el.querySelector('[data-copy]').onclick = () => copyText(guestUrl);
}

function photosTab(el, d) {
  const wm = wmFrom(d);
  let offWm = () => {};
  const w = d.wedding;
  const locked = !!w.picks_submitted_at;
  const evName = Object.fromEntries(d.events.map((e) => [e.id, e.name]));
  let filter = 'all';
  const count = () => d.photos.filter((p) => p.picked).length;
  el.innerHTML = `
  <div class="head-row"><div><h2 class="h2">Your photos</h2>
    <p class="muted">${locked ? `You sent ${count()} favourites to ${esc(d.studio.name)} on ${fmtDate(w.picks_submitted_at.slice(0, 10))}. Your selection is saved.` : 'Tap the heart on the photos you want in your album, then send your picks.'}</p></div>
    <div class="btns">${w.gallery_on && d.photos.length ? `<a class="btn sm ghost" href="/p/${w.gallery_token}" target="_blank" rel="noopener">Open your gallery</a>` : ''}${d.photos.length ? '<button class="btn sm ghost" data-dlall>Download all</button>' : ''}${locked ? '' : `<button class="btn dark" data-submit ${count() ? '' : 'disabled'}>Send <span class="pc">${count()}</span> picks</button>`}</div></div>
  <div class="chips"><button class="chip-btn on" data-f="all">All ${d.photos.length}</button><button class="chip-btn" data-f="picked">Favourites <span class="pc">${count()}</span></button>
    ${d.events.filter((e) => d.photos.some((p) => p.event_id === e.id)).map((e) => `<button class="chip-btn" data-f="${e.id}">${esc(e.name)}</button>`).join('')}</div>
  <div id="grid"></div>`;
  const grid = el.querySelector('#grid');
  const updateCount = () => {
    el.querySelectorAll('.pc').forEach((x) => (x.textContent = count()));
    const s = el.querySelector('[data-submit]'); if (s) s.disabled = !count();
  };
  const toggle = async (p) => {
    if (locked) return toast('Your picks are already sent. Ask your photographer if you want to change them.');
    const want = !p.picked;
    p.picked = want ? 1 : 0;
    updateCount();
    try { await api('/picks/' + p.id, { method: 'POST', body: { picked: want } }); }
    catch (ex) { p.picked = want ? 0 : 1; updateCount(); toast(ex.message, 'bad'); }
  };
  const draw = () => {
    const ps = d.photos.filter((p) => filter === 'all' || (filter === 'picked' ? p.picked : p.event_id === +filter));
    grid.innerHTML = ps.length ? gridHtml(ps, photoSrc, (p) => `<button class="heart ${p.picked ? 'on' : ''}" data-heart="${p.id}" aria-label="Favourite">♥</button>${p.event_id ? `<span class="ph-info">${esc(evName[p.event_id] || '')}</span>` : ''}`)
      : `<p class="muted">${d.photos.length ? 'No photos here yet.' : 'Your photos will appear here after the shoot.'}</p>`;
    grid.querySelectorAll('[data-heart]').forEach((b) => b.addEventListener('click', async (e) => {
      e.stopPropagation();
      const p = d.photos.find((x) => x.id === +b.dataset.heart);
      await toggle(p);
      b.classList.toggle('on', !!p.picked); b.closest('.ph').classList.toggle('picked', !!p.picked);
      if (filter === 'picked') draw();
    }));
    grid.querySelectorAll('[data-open]').forEach((img) => img.addEventListener('click', () => {
      const lb = lightbox(ps, +img.dataset.open, photoSrc, (p) => `
        <button class="btn sm ${p.picked ? 'dark' : 'ghost light'}" data-lbheart>${p.picked ? '♥ Favourite' : '♡ Add to favourites'}</button>
        <a class="btn sm ghost light" href="/api/photos/${p.id}/full?download=1" download>Download</a>`);
      offWm(); offWm = wmDownloads(document.querySelector('dialog.lightbox'), wm); // downloads save the watermarked photo
      document.querySelector('dialog.lightbox').addEventListener('click', async (e) => {
        if (!e.target.closest('[data-lbheart]')) return;
        await toggle(lb.current()); lb.redraw(); draw();
      });
    }));
  };
  el.querySelectorAll('[data-f]').forEach((b) => b.addEventListener('click', () => { filter = b.dataset.f; el.querySelectorAll('[data-f]').forEach((x) => x.classList.toggle('on', x === b)); draw(); }));
  el.querySelector('[data-submit]')?.addEventListener('click', async () => {
    if (!(await confirmBox(`Send your ${count()} favourites to ${d.studio.name}? After this they start on your album and you can't change picks.`, 'Send picks'))) return;
    try { await api('/client/picks/submit', { method: 'POST' }); toast('Favourites sent.'); refresh(); }
    catch (ex) { toast(ex.message, 'bad'); }
  });
  el.querySelector('[data-dlall]')?.addEventListener('click', (e) => {
    const btn = e.target;
    downloadAll(d.photos.map((p) => `/api/photos/${p.id}/full?download=1`), (n, t) => { btn.textContent = n < t ? `Downloading ${n}/${t}` : 'Download all'; }, 'photos', wm);
  });
  draw();
}

function paymentsTab(el, d) {
  const w = d.wedding, upi = d.studio.upi_id;
  const paid = d.payments.filter((p) => p.paid_at).reduce((s, p) => s + p.amount, 0);
  const total = d.payments.reduce((s, p) => s + p.amount, 0);
  const upiLink = (p) => `upi://pay?pa=${encodeURIComponent(upi)}&pn=${encodeURIComponent(d.studio.name)}&am=${p.amount}&cu=INR&tn=${encodeURIComponent(`${w.couple} - ${p.label}`)}`;
  el.innerHTML = `
  <h2 class="h2">Payments</h2>
  <div class="stats"><div><b>${rupees(total || w.package_amount)}</b><span>Total</span></div><div><b>${rupees(paid)}</b><span>Paid</span></div><div><b>${rupees(total - paid)}</b><span>Remaining</span></div></div>
  ${d.payments.length ? `<ul class="rows">${d.payments.map((p) => `
    <li class="row ${p.paid_at ? 'done' : ''}"><span class="grow"><b>${rupees(p.amount)} · ${esc(p.label)}</b>
      <small>${p.paid_at ? 'Paid · thank you' : p.client_marked_paid_at ? 'You told us you paid · waiting for the studio to confirm' : p.due_date ? 'Due by ' + fmtDate(p.due_date) : 'Due'}</small></span>
      ${p.paid_at ? '<span class="badge done">Paid</span>' : `
        ${upi ? `<a class="btn sm dark" href="${esc(upiLink(p))}">Pay by UPI</a><button class="btn sm ghost" data-upi>Copy UPI ID</button>` : ''}
        ${p.client_marked_paid_at ? '' : `<button class="btn sm ghost" data-told="${p.id}">I've paid</button>`}`}
    </li>`).join('')}</ul>
    ${upi ? `<p class="small muted">“Pay by UPI” opens GPay, PhonePe or Paytm on your phone. On a computer, copy the UPI ID <b>${esc(upi)}</b> and pay from your phone.</p>` : '<p class="small muted">Your photographer will share how to pay.</p>'}`
    : '<p class="muted">No payments yet.</p>'}`;
  el.querySelectorAll('[data-upi]').forEach((b) => b.addEventListener('click', () => copyText(upi, 'UPI ID copied')));
  el.querySelectorAll('[data-told]').forEach((b) => b.addEventListener('click', async () => {
    await api(`/client/payments/${b.dataset.told}/paid`, { method: 'POST' }); toast('Thanks! We told the studio.'); refresh();
  }));
}
