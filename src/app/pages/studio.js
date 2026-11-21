// Photographer dashboard: Today, Calendar, Weddings (with functions, photos, tasks, payments, guests),
// Payments, Team and Settings.
import QRCode from 'qrcode';
import {
  api, esc, rupees, fmtDate, fmtRange, fmtTime, today, daysFromToday, initials, toast, modal, confirmBox,
  copyText, waLink, field, statusLabel, parseDate,
} from '../ui.js';
import { go, logout, session, loadSession } from '../main.js';
import { gridHtml, lightbox } from '../gallery.js';

const NAV = [
  ['', 'Today'], ['calendar', 'Calendar'], ['weddings', 'Weddings'], ['payments', 'Payments'], ['team', 'Team'], ['settings', 'Settings'],
];
const FUNCTIONS = ['Roka', 'Engagement', 'Haldi', 'Mehndi', 'Sangeet', 'Wedding', 'Reception'];
const photoSrc = (p, kind) => `/api/photos/${p.id}/${kind}`;

let app, parts;

// Line icons for the side menu (24px, white strokes).
const ICONS = {
  '': '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/><circle cx="12" cy="15" r="1.3" fill="currentColor" stroke="none"/>',
  weddings: '<circle cx="9" cy="14" r="5.5"/><circle cx="15" cy="14" r="5.5"/><path d="M10.5 4.5L12 3l1.5 1.5L12 6z"/>',
  payments: '<path d="M7 4.5h10M7 9h10M7 4.5c5.5 0 6.5 9-.5 9L14 20"/>',
  team: '<circle cx="9" cy="8.5" r="3.2"/><path d="M3.5 19.5c.6-3.4 2.8-5.2 5.5-5.2s4.9 1.8 5.5 5.2"/><circle cx="16.5" cy="9.5" r="2.5"/><path d="M16.5 14.4c2.2.1 3.6 1.6 4 4.6"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2.8l1.6 2.4 2.8-.7.7 2.8 2.4 1.6-1.3 2.6 1.3 2.6-2.4 1.6-.7 2.8-2.8-.7L12 21.2l-1.6-2.4-2.8.7-.7-2.8-2.4-1.6L5.8 12 4.5 9.4l2.4-1.6.7-2.8 2.8.7z"/>',
};
const icon = (k) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[k]}</svg>`;

// The side menu stays on screen between pages, so the curved line can glide to the new page.
function sideShell(section) {
  app.innerHTML = `
  <div class="dash">
    <aside class="side">
      <a class="wordmark" href="/studio" data-link><b>${esc(session.studio?.name || 'Your')}</b></a>
      <div class="rail-wrap">
        <nav class="rail-nav">${NAV.map(([k, l]) => `<a href="/studio${k ? '/' + k : ''}" data-link data-k="${k}" class="${section === k ? 'on' : ''}"><span class="rl">${l}</span><span class="ri">${icon(k)}</span></a>`).join('')}</nav>
        <svg class="rail-line" aria-hidden="true"><path class="rail-glow"/><path class="rail-path"/></svg>
        <span class="rail-node" aria-hidden="true"><i></i><b></b></span>
      </div>
      <div class="side-me"><span class="av">${esc(initials(session.user.name))}</span><div><b>${esc(session.user.name)}</b><button class="link" data-act="logout">Log out</button></div></div>
    </aside>
    <main class="dash-main" id="view"></main>
  </div>`;
  app.querySelector('[data-act=logout]').onclick = logout;
  const wrap = app.querySelector('.rail-wrap');
  const nav = wrap.querySelector('.rail-nav');
  // Hovering pulls the line towards that item; leaving lets it settle back on the open page.
  nav.querySelectorAll('a').forEach((a) => a.addEventListener('mouseenter', () => moveRail(a, true)));
  nav.addEventListener('mouseleave', () => moveRail(nav.querySelector('a.on'), false));
  new ResizeObserver(() => moveRail(nav.querySelector('a.on'), false, true)).observe(wrap);
}

function moveRail(a, hover = false, instant = false) {
  const wrap = app.querySelector('.rail-wrap');
  if (!wrap || !a) return;
  const svg = wrap.querySelector('.rail-line'), node = wrap.querySelector('.rail-node');
  const W = svg.clientWidth, H = wrap.clientHeight;
  const wr = wrap.getBoundingClientRect(), rr = a.querySelector('.ri').getBoundingClientRect();
  const y = rr.top - wr.top + rr.height / 2;
  const rest = W - 6, bump = 12, reach = 78;
  const d = `M ${rest} -20 L ${rest} ${y - reach * 1.6} C ${rest} ${y - reach * 0.7}, ${bump} ${y - reach * 0.55}, ${bump} ${y} C ${bump} ${y + reach * 0.55}, ${rest} ${y + reach * 0.7}, ${rest} ${y + reach * 1.6} L ${rest} ${H + 20}`;
  wrap.classList.toggle('instant', instant);
  svg.querySelectorAll('path').forEach((p) => (p.style.d = `path('${d}')`));
  node.style.transform = `translate(${wrap.clientWidth - W + bump}px, ${y}px)`;
  node.querySelector('b').textContent = `Step 0${NAV.findIndex(([k]) => k === a.dataset.k) + 1}`;
  wrap.classList.toggle('hovering', hover);
  if (instant) requestAnimationFrame(() => wrap.classList.remove('instant'));
}

export async function studioPage(root, p) {
  app = root; parts = p;
  const section = parts[0] || '';
  document.body.className = 'glass';
  if (!app.querySelector('.dash .rail-nav')) sideShell(section);
  app.querySelectorAll('.rail-nav a').forEach((a) => a.classList.toggle('on', a.dataset.k === section));
  moveRail(app.querySelector('.rail-nav a.on'), false, !app.querySelector('.rail-path').style.d);
  const view = app.querySelector('#view');
  const key = parts.join('/');
  if (view.dataset.key !== key) { view.dataset.key = key; view.innerHTML = '<p class="muted pad">Loading…</p>'; }
  try {
    if (section === '') await todayView(view);
    else if (section === 'calendar') await calendarView(view);
    else if (section === 'weddings' && parts[1]) await weddingView(view, +parts[1], parts[2] || 'overview');
    else if (section === 'weddings') await weddingsView(view);
    else if (section === 'payments') await paymentsView(view);
    else if (section === 'team') await teamView(view);
    else if (section === 'settings') await settingsView(view);
    else view.innerHTML = `<p class="pad">Page not found.</p>`;
  } catch (ex) {
    if (ex.status === 401) return go('/login', { replace: true });
    view.innerHTML = `<div class="pad"><h2>Could not load this page</h2><p class="muted">${esc(ex.message)}</p><button class="btn dark" onclick="location.reload()">Try again</button></div>`;
  }
}
const refresh = () => studioPage(app, parts);

// ---------- new / edit wedding ----------
// "Upload photos": pick which wedding, then open its Photos tab (a new wedding first if there is none).
function uploadPhotos(weddings) {
  if (!weddings.length) { toast('Add the wedding first, then its photos'); return newWedding('photos'); }
  if (weddings.length === 1) return go(`/studio/weddings/${weddings[0].id}/photos`);
  modal({
    title: 'Upload photos to…', submitLabel: 'Continue',
    html: `<label class="field"><span>Wedding</span><select name="wid">${weddings.map((w) => `<option value="${w.id}">${esc(w.couple)} · ${fmtRange(w.start_date, w.end_date)}</option>`).join('')}</select></label>`,
    onSubmit: (d) => go(`/studio/weddings/${d.wid}/photos`),
  });
}

function newWedding(after = 'functions') {
  modal({
    title: 'New wedding', submitLabel: 'Create wedding', wide: true,
    html: `<div class="grid2">
      ${field("Couple's names", 'couple', { required: true, placeholder: 'Ananya & Rohan' })}
      ${field('City', 'city', { placeholder: 'Udaipur' })}
      ${field('Venue', 'venue', { placeholder: 'Leela Palace' })}
      ${field('Package amount (₹)', 'package_amount', { type: 'number', attrs: 'min="0" step="1000"' })}
      ${field('First day', 'start_date', { type: 'date' })}
      ${field('Last day', 'end_date', { type: 'date' })}
      ${field("Client's name", 'client_name', { placeholder: 'Who you deal with' })}
      ${field("Client's mobile", 'client_phone', { type: 'tel' })}
      ${field("Client's email", 'client_email', { type: 'email' })}
    </div>
    <p class="label">Functions to shoot</p>
    <div class="chips">${FUNCTIONS.map((f) => `<label class="chip"><input type="checkbox" name="fn_${f}" ${['Haldi', 'Mehndi', 'Wedding'].includes(f) ? 'checked' : ''} /><span>${f}</span></label>`).join('')}</div>
    <p class="small muted">You can set times, venues and crew for each function next.</p>`,
    onSubmit: async (d) => {
      if (!d.couple?.trim()) throw new Error("Please enter the couple's names");
      d.functions = FUNCTIONS.filter((f) => d['fn_' + f]);
      if (d.end_date && d.start_date && d.end_date < d.start_date) throw new Error('The last day is before the first day');
      if (!d.end_date) d.end_date = d.start_date;
      const r = await api('/weddings', { method: 'POST', body: d });
      toast('Wedding created');
      go(`/studio/weddings/${r.id}/${after}`);
    },
  });
}

function editWedding(w) {
  modal({
    title: 'Edit wedding', wide: true,
    html: `<div class="grid2">
      ${field("Couple's names", 'couple', { required: true, value: w.couple })}
      ${field('City', 'city', { value: w.city })}
      ${field('Venue', 'venue', { value: w.venue })}
      ${field('Package amount (₹)', 'package_amount', { type: 'number', value: w.package_amount || '' })}
      ${field('First day', 'start_date', { type: 'date', value: w.start_date })}
      ${field('Last day', 'end_date', { type: 'date', value: w.end_date })}
      ${field("Client's name", 'client_name', { value: w.client_name })}
      ${field("Client's mobile", 'client_phone', { type: 'tel', value: w.client_phone })}
      ${field("Client's email", 'client_email', { type: 'email', value: w.client_email })}
    </div>`,
    onSubmit: async (d) => {
      if (!d.couple?.trim()) throw new Error("Please enter the couple's names");
      await api('/weddings/' + w.id, { method: 'PATCH', body: d });
      toast('Saved');
      refresh();
    },
  });
}

// ---------- Today ----------
async function todayView(view) {
  const o = await api('/overview');
  const name = session.user.name.split(' ')[0];
  const h = new Date().getHours();
  const hello = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  const wById = Object.fromEntries(o.weddings.map((w) => [w.id, w]));
  const crewById = Object.fromEntries(o.crew.map((c) => [c.id, c]));
  const t = today();
  const upcoming = o.events.filter((e) => e.date && e.date >= t && daysFromToday(e.date) <= 14);
  const openTasks = o.tasks.filter((x) => x.status !== 'done').slice(0, 6);
  const due = o.payments.filter((p) => !p.paid_at && p.due_date && daysFromToday(p.due_date) <= 14);
  const dueTotal = o.payments.filter((p) => !p.paid_at).reduce((s, p) => s + p.amount, 0);
  const picksWaiting = o.weddings.filter((w) => w.picks_submitted_at && w.status === 'editing');
  const guests = o.weddings.reduce((s, w) => s + w.guest_count, 0);

  if (!o.weddings.length) {
    view.innerHTML = `<div class="pad empty-hero">
      <div class="btns"><button class="btn dark lg" data-new>+ Add wedding</button><button class="btn ghost lg" data-upload>Upload photos</button></div>
    </div>`;
    view.querySelector('[data-new]').onclick = () => newWedding();
    view.querySelector('[data-upload]').onclick = () => uploadPhotos(o.weddings);
    return;
  }

  view.innerHTML = `<div class="pad">
    <div class="head-row"><h1 class="display">${hello}, <em>${esc(name)}.</em></h1>
      <div class="btns"><button class="btn dark" data-new>+ Add wedding</button><button class="btn ghost" data-upload>Upload photos</button></div></div>
    <p class="lead muted">${upcoming.length ? `${upcoming.length} shoot${upcoming.length > 1 ? 's' : ''} in the next two weeks.` : 'No shoots in the next two weeks.'}</p>

    <div class="stats">
      <div><b>${o.weddings.filter((w) => w.end_date >= t).length}</b><span>Upcoming weddings</span></div>
      <div><b>${o.weekPhotos.toLocaleString('en-IN')}</b><span>Photos uploaded this week</span></div>
      <div><b>${rupees(dueTotal)}</b><span>Still to collect</span></div>
      <div><b>${guests}</b><span>Guests found their photos</span></div>
    </div>

    <div class="cols">
      <section>
        <h2 class="h2">Next shoots</h2>
        ${upcoming.length ? `<ul class="rows">${upcoming.map((e) => `
          <li><a href="/studio/weddings/${e.wedding_id}/functions" data-link class="row">
            <span class="date-box"><b>${parseDate(e.date).getDate()}</b>${fmtDate(e.date).split(' ')[1]}</span>
            <span class="grow"><b>${esc(e.name)} · ${esc(wById[e.wedding_id]?.couple)}</b>
            <small>${esc([fmtTime(e.time), e.venue].filter(Boolean).join(' · ') || 'Time not set')}</small></span>
            <span class="crew">${e.crew.length ? e.crew.map((c) => `<i title="${esc(crewById[c]?.name)}">${esc(initials(crewById[c]?.name))}</i>`).join('') : '<em class="warn">No crew</em>'}</span>
          </a></li>`).join('')}</ul>` : '<p class="muted">Nothing booked soon.</p>'}

        <h2 class="h2">Editing tasks</h2>
        ${openTasks.length ? `<ul class="rows">${openTasks.map((x) => `
          <li class="row"><input type="checkbox" data-done="${x.id}" aria-label="Mark done" />
            <span class="grow"><b>${esc(x.title)}</b><small>${esc(wById[x.wedding_id]?.couple)}${x.crew_id ? ' · ' + esc(crewById[x.crew_id]?.name) : ''}${x.due_date ? ' · due ' + fmtDate(x.due_date) : ''}</small></span>
            <span class="badge ${x.status}">${x.status === 'doing' ? 'In progress' : 'To do'}</span></li>`).join('')}</ul>` : '<p class="muted">All caught up.</p>'}
      </section>
      <section>
        <h2 class="h2">Payments due soon</h2>
        ${due.length ? `<ul class="rows">${due.map((p) => {
          const w = wById[p.wedding_id]; const late = daysFromToday(p.due_date) < 0;
          return `<li class="row"><span class="grow"><b>${rupees(p.amount)} · ${esc(w?.couple)}</b>
            <small class="${late ? 'warn' : ''}">${esc(p.label)} · ${late ? 'overdue since' : 'due'} ${fmtDate(p.due_date)}${p.client_marked_paid_at ? ' · couple says paid' : ''}</small></span>
            <button class="btn sm ghost" data-paid="${p.id}">Mark paid</button></li>`;
        }).join('')}</ul>` : '<p class="muted">Nothing due in the next two weeks.</p>'}

        ${picksWaiting.length ? `<h2 class="h2">Couples' picks to edit</h2><ul class="rows">${picksWaiting.map((w) => `
          <li><a class="row" href="/studio/weddings/${w.id}/photos" data-link><span class="grow"><b>${esc(w.couple)}</b><small>${w.pick_count} photos picked</small></span><span>›</span></a></li>`).join('')}</ul>` : ''}

        <h2 class="h2">Weddings</h2>
        <ul class="rows">${o.weddings.slice(0, 5).map((w) => `
          <li><a class="row" href="/studio/weddings/${w.id}" data-link><span class="grow"><b>${esc(w.couple)}</b><small>${fmtRange(w.start_date, w.end_date)}${w.city ? ' · ' + esc(w.city) : ''}</small></span><span class="badge">${statusLabel[w.status] || w.status}</span></a></li>`).join('')}</ul>
      </section>
    </div>
  </div>`;

  view.querySelector('[data-new]').onclick = () => newWedding();
  view.querySelector('[data-upload]').onclick = () => uploadPhotos(o.weddings);
  view.querySelectorAll('[data-done]').forEach((c) => c.addEventListener('change', async () => {
    await api('/tasks/' + c.dataset.done, { method: 'PATCH', body: { status: 'done' } }); toast('Task done'); refresh();
  }));
  view.querySelectorAll('[data-paid]').forEach((b) => b.addEventListener('click', async () => {
    await api('/payments/' + b.dataset.paid, { method: 'PATCH', body: { paid: true } }); toast('Marked as paid'); refresh();
  }));
}

// ---------- Calendar ----------
let calMonth = null;
async function calendarView(view) {
  const o = await api('/overview');
  if (!calMonth) { const d = new Date(); calMonth = new Date(d.getFullYear(), d.getMonth(), 1); }
  const wById = Object.fromEntries(o.weddings.map((w) => [w.id, w]));
  const y = calMonth.getFullYear(), m = calMonth.getMonth();
  const first = new Date(y, m, 1), startPad = (first.getDay() + 6) % 7, days = new Date(y, m + 1, 0).getDate();
  const key = (d) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const byDate = {};
  o.events.forEach((e) => { (byDate[e.date] ||= []).push(e); });
  const cells = [];
  for (let i = 0; i < startPad; i++) cells.push('<div class="cal-cell empty"></div>');
  for (let d = 1; d <= days; d++) {
    const k = key(d), evs = byDate[k] || [];
    cells.push(`<div class="cal-cell ${k === today() ? 'is-today' : ''}"><span class="dn">${d}</span>${evs.map((e) => `
      <a href="/studio/weddings/${e.wedding_id}/functions" data-link class="ev" title="${esc(e.name + ' · ' + (wById[e.wedding_id]?.couple || ''))}">
        ${e.time ? `<small>${fmtTime(e.time)}</small> ` : ''}${esc(e.name)} · ${esc(wById[e.wedding_id]?.couple.split('&')[0] || '')}</a>`).join('')}</div>`);
  }
  const monthEvents = o.events.filter((e) => e.date?.startsWith(key(1).slice(0, 7)));
  view.innerHTML = `<div class="pad">
    <div class="head-row"><h1 class="display">${first.toLocaleString('en-IN', { month: 'long' })} <span class="muted">${y}</span></h1>
      <div class="btns"><button class="btn ghost sm" data-m="-1">‹ Prev</button><button class="btn ghost sm" data-m="0">Today</button><button class="btn ghost sm" data-m="1">Next ›</button></div></div>
    <p class="muted">${monthEvents.length} shoot${monthEvents.length === 1 ? '' : 's'} this month. Click a shoot to change its time, venue or crew.</p>
    <div class="cal-grid">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => `<div class="cal-h">${d}</div>`).join('')}${cells.join('')}</div>
  </div>`;
  view.querySelectorAll('[data-m]').forEach((b) => b.addEventListener('click', () => {
    const k = +b.dataset.m;
    calMonth = k === 0 ? new Date(new Date().getFullYear(), new Date().getMonth(), 1) : new Date(y, m + k, 1);
    calendarView(view);
  }));
}

// ---------- Weddings list ----------
async function weddingsView(view) {
  const o = await api('/overview');
  let q = '', st = 'all';
  view.innerHTML = `<div class="pad">
    <div class="head-row"><h1 class="display">Weddings</h1><button class="btn dark" data-new>+ New wedding</button></div>
    <div class="toolbar"><input type="search" placeholder="Search couple, city or client" class="search" aria-label="Search weddings" />
      <div class="chips">${['all', 'booked', 'shot', 'editing', 'delivered'].map((s) => `<button class="chip-btn ${s === 'all' ? 'on' : ''}" data-st="${s}">${s === 'all' ? 'All' : statusLabel[s]}</button>`).join('')}</div></div>
    <div id="wlist"></div></div>`;
  view.querySelector('[data-new]').onclick = () => newWedding();
  const list = view.querySelector('#wlist');
  const draw = () => {
    const rows = o.weddings.filter((w) => (st === 'all' || w.status === st) && `${w.couple} ${w.city} ${w.client_name}`.toLowerCase().includes(q));
    list.innerHTML = rows.length ? `<div class="wcards">${rows.map((w) => `
      <a class="wcard" href="/studio/weddings/${w.id}" data-link>
        <div class="wc-img">${w.cover_photo_id ? `<img src="/api/photos/${w.cover_photo_id}/thumb" alt="" loading="lazy" />` : `<span>${esc(initials(w.couple))}</span>`}</div>
        <div class="wc-body"><b>${esc(w.couple)}</b><small>${fmtRange(w.start_date, w.end_date)}${w.city ? ' · ' + esc(w.city) : ''}</small>
          <div class="wc-meta"><span class="badge">${statusLabel[w.status] || w.status}</span><span>${w.event_count} functions</span><span>${w.photo_count} photos</span>${w.due_amount ? `<span class="warn">${rupees(w.due_amount)} due</span>` : ''}</div></div>
      </a>`).join('')}</div>` : `<p class="muted">${o.weddings.length ? 'No weddings match.' : 'No weddings yet. Add your first one.'}</p>`;
  };
  view.querySelector('.search').addEventListener('input', (e) => { q = e.target.value.toLowerCase().trim(); draw(); });
  view.querySelectorAll('[data-st]').forEach((b) => b.addEventListener('click', () => {
    st = b.dataset.st; view.querySelectorAll('[data-st]').forEach((x) => x.classList.toggle('on', x === b)); draw();
  }));
  draw();
}

// ---------- One wedding ----------
const TABS = [['overview', 'Overview'], ['functions', 'Functions & crew'], ['photos', 'Photos'], ['tasks', 'Tasks'], ['payments', 'Payments'], ['guests', 'Guests']];

async function weddingView(view, id, tab) {
  const d = await api('/weddings/' + id);
  const w = d.wedding;
  view.innerHTML = `<div class="pad">
    <a href="/studio/weddings" data-link class="back">‹ All weddings</a>
    <div class="head-row"><div><h1 class="display">${esc(w.couple)}</h1>
      <p class="muted">${fmtRange(w.start_date, w.end_date)}${w.venue ? ' · ' + esc(w.venue) : ''}${w.city ? ', ' + esc(w.city) : ''}</p></div>
      <div class="btns"><select class="status-sel" aria-label="Wedding status">${Object.entries(statusLabel).map(([k, l]) => `<option value="${k}" ${w.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <button class="btn ghost sm" data-edit>Edit</button></div></div>
    <nav class="tabs">${TABS.map(([k, l]) => `<a href="/studio/weddings/${id}/${k}" data-link class="${tab === k ? 'on' : ''}">${l}${k === 'photos' ? ` <small>${d.photos.length}</small>` : ''}</a>`).join('')}</nav>
    <div id="tab"></div></div>`;
  view.querySelector('[data-edit]').onclick = () => editWedding(w);
  view.querySelector('.status-sel').onchange = async (e) => { await api('/weddings/' + id, { method: 'PATCH', body: { status: e.target.value } }); toast('Status updated'); };
  const el = view.querySelector('#tab');
  const fn = { overview: overviewTab, functions: functionsTab, photos: photosTab, tasks: tasksTab, payments: paymentsTab, guests: guestsTab }[tab] || overviewTab;
  await fn(el, d);
}

async function overviewTab(el, d) {
  const w = d.wedding;
  const invite = `${location.origin}/invite/${w.invite_token}`;
  const guestUrl = `${location.origin}/g/${w.guest_code}`;
  const paid = d.payments.filter((p) => p.paid_at).reduce((s, p) => s + p.amount, 0);
  const due = d.payments.filter((p) => !p.paid_at).reduce((s, p) => s + p.amount, 0);
  const picks = d.photos.filter((p) => p.picked).length;
  const qr = await QRCode.toDataURL(guestUrl, { margin: 1, width: 360, color: { dark: '#141414', light: '#ffffff' } });
  el.innerHTML = `
  <div class="stats">
    <div><b>${d.events.length}</b><span>Functions</span></div>
    <div><b>${d.photos.length}</b><span>Photos</span></div>
    <div><b>${picks}</b><span>Couple's picks${w.picks_submitted_at ? ' (sent)' : ''}</span></div>
    <div><b>${rupees(due)}</b><span>Due · ${rupees(paid)} paid</span></div>
  </div>
  <div class="cards2">
    <section class="card">
      <h3>The couple's page</h3>
      ${d.clientUser ? `<p><b>${esc(d.clientUser.name)}</b> has joined (${esc(d.clientUser.email)}). They can see the schedule, photos and payments, and pick favourites.</p>`
        : `<p class="muted">Send this private link to ${esc(w.client_name || 'the couple')}. They create a login and see their schedule, photos and payments.</p>
          <div class="linkbox"><input readonly value="${esc(invite)}" aria-label="Invite link" /><button class="btn sm ghost" data-copy="${esc(invite)}">Copy</button></div>
          <a class="btn sm wa" target="_blank" rel="noopener" href="${esc(waLink(w.client_phone, `Hi ${w.client_name || ''}! Your wedding page with ${session.studio?.name || 'us'} is ready. Create your login here: ${invite}`))}">Send on WhatsApp</a>`}
      ${w.picks_submitted_at ? `<p class="note">The couple sent ${picks} picks on ${fmtDate(w.picks_submitted_at.slice(0, 10))}. <button class="link" data-reopen>Let them change picks</button></p>` : ''}
    </section>
    <section class="card qr-card">
      <h3>Guest photo finder</h3>
      <p class="muted">Print this QR code for the venue, or share the link. Guests take a selfie and see only their photos.</p>
      <div class="qr-row"><img src="${qr}" alt="QR code for guests" width="150" height="150" />
        <div><p class="code">Code <b>${esc(w.guest_code)}</b></p>
          <div class="btns col"><button class="btn sm ghost" data-copy="${esc(guestUrl)}">Copy link</button>
          <a class="btn sm ghost" href="${qr}" download="guest-qr-${esc(w.guest_code)}.png">Download QR</a>
          <a class="btn sm ghost" href="/g/${esc(w.guest_code)}" target="_blank" rel="noopener">Open guest page</a>
          <a class="btn sm wa" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(`Find your photos from ${w.couple}'s wedding with one selfie: ${guestUrl}`)}">Share on WhatsApp</a></div></div></div>
    </section>
  </div>
  <section class="card">
    <h3>Details</h3>
    <dl class="dl"><dt>Client</dt><dd>${esc(w.client_name || '—')}${w.client_phone ? ' · ' + esc(w.client_phone) : ''}${w.client_email ? ' · ' + esc(w.client_email) : ''}</dd>
    <dt>Package</dt><dd>${rupees(w.package_amount)}</dd><dt>Venue</dt><dd>${esc(w.venue || '—')}</dd></dl>
    <button class="btn sm danger" data-del>Delete wedding</button>
  </section>`;
  el.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () => copyText(b.dataset.copy)));
  el.querySelector('[data-reopen]')?.addEventListener('click', async () => { await api(`/weddings/${w.id}/reopen-picks`, { method: 'POST' }); toast('The couple can change their picks again'); refresh(); });
  el.querySelector('[data-del]').addEventListener('click', async () => {
    if (!(await confirmBox(`Delete ${w.couple} with all its photos, payments and guests? This cannot be undone.`, 'Delete wedding'))) return;
    await api('/weddings/' + w.id, { method: 'DELETE' }); toast('Wedding deleted'); go('/studio/weddings');
  });
}

function eventForm(e, crew) {
  return `<div class="grid2">
    <label class="field"><span>Function</span><input name="name" list="fnlist" required value="${esc(e?.name || '')}" placeholder="Haldi" /></label>
    <datalist id="fnlist">${FUNCTIONS.map((f) => `<option value="${f}">`).join('')}</datalist>
    ${field('Date', 'date', { type: 'date', value: e?.date || '' })}
    ${field('Start time', 'time', { type: 'time', value: e?.time || '' })}
    ${field('Venue', 'venue', { value: e?.venue || '' })}
  </div>
  <label class="field"><span>Notes for the crew</span><textarea name="notes" rows="2">${esc(e?.notes || '')}</textarea></label>
  <p class="label">Crew on this shoot</p>
  ${crew.length ? `<div class="chips">${crew.map((c) => `<label class="chip"><input type="checkbox" name="crew_${c.id}" ${e?.crew?.includes(c.id) ? 'checked' : ''} /><span>${esc(c.name)} <small>${esc(c.role)}</small></span></label>`).join('')}</div>`
    : '<p class="small muted">No team members yet. Add them on the Team page.</p>'}`;
}
const crewFrom = (d, crew) => crew.filter((c) => d['crew_' + c.id]).map((c) => c.id);

async function functionsTab(el, d) {
  const w = d.wedding;
  const crewById = Object.fromEntries(d.crew.map((c) => [c.id, c]));
  el.innerHTML = `
  <div class="head-row"><p class="muted">Each function gets its own date, time, venue and crew.</p><button class="btn dark sm" data-add>+ Add function</button></div>
  ${d.events.length ? `<ul class="rows big">${d.events.map((e) => `
    <li class="row">
      <span class="date-box">${e.date ? `<b>${parseDate(e.date).getDate()}</b>${fmtDate(e.date).split(' ')[1]}` : '<b>–</b>'}</span>
      <span class="grow"><b>${esc(e.name)}</b><small>${esc([fmtDate(e.date, true), fmtTime(e.time), e.venue].filter(Boolean).join(' · ') || 'Date and time not set')}</small>
        ${e.notes ? `<small class="note-line">${esc(e.notes)}</small>` : ''}
        <span class="crew-names">${e.crew.length ? e.crew.map((c) => `<i>${esc(crewById[c]?.name || '')}</i>`).join('') : '<em class="warn">No crew assigned</em>'}</span></span>
      <span class="btns">
        ${e.crew.length ? `<a class="btn sm wa" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(`Shoot reminder: ${e.name} for ${w.couple}, ${fmtDate(e.date, true)}${e.time ? ' at ' + fmtTime(e.time) : ''}${e.venue ? ', ' + e.venue : ''}. Crew: ${e.crew.map((c) => crewById[c]?.name).join(', ')}.${e.notes ? ' Notes: ' + e.notes : ''}`)}">Remind crew</a>` : ''}
        <button class="btn sm ghost" data-edit="${e.id}">Edit</button><button class="btn sm ghost" data-del="${e.id}" aria-label="Delete">Delete</button></span>
    </li>`).join('')}</ul>` : '<p class="muted">No functions yet.</p>'}`;
  el.querySelector('[data-add]').onclick = () => modal({
    title: 'Add function', wide: true, html: eventForm({ date: w.start_date, venue: w.venue }, d.crew),
    onSubmit: async (f) => { if (!f.name?.trim()) throw new Error('Please name the function'); await api(`/weddings/${w.id}/events`, { method: 'POST', body: { ...f, crew: crewFrom(f, d.crew) } }); toast('Function added'); refresh(); },
  });
  el.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => {
    const e = d.events.find((x) => x.id === +b.dataset.edit);
    modal({
      title: 'Edit ' + e.name, wide: true, html: eventForm(e, d.crew),
      onSubmit: async (f) => { await api('/events/' + e.id, { method: 'PATCH', body: { ...f, crew: crewFrom(f, d.crew) } }); toast('Saved'); refresh(); },
    });
  }));
  el.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    if (!(await confirmBox('Delete this function? Its photos stay in the wedding.', 'Delete'))) return;
    await api('/events/' + b.dataset.del, { method: 'DELETE' }); toast('Function deleted'); refresh();
  }));
}

const SAMPLE_PHOTOS = ['couple', 'bride-portrait', 'bride-sisters', 'haldi-face', 'haldi-family', 'haldi-joy', 'haldi-dance', 'mehndi-pair', 'mehndi-hand', 'bride-veil', 'bride-red', 'pheras', 'couple-hands', 'bride-flowers', 'ritual', 'decor'];

async function photosTab(el, d) {
  const w = d.wedding;
  const evName = Object.fromEntries(d.events.map((e) => [e.id, e.name]));
  let filter = 'all';
  el.innerHTML = `
  <div class="upload-box">
    <div><b>Upload photos</b><p class="small muted">JPG or PNG. Faces are found automatically so guests can search with a selfie.</p></div>
    <select class="upl-ev" aria-label="Function">${d.events.length ? '' : '<option value="">No function</option>'}${d.events.map((e) => `<option value="${e.id}">${esc(e.name)}</option>`).join('')}</select>
    <label class="btn dark">Choose photos<input type="file" accept="image/*" multiple hidden class="upl" /></label>
    ${d.photos.length ? '' : '<button class="btn ghost" data-sample>Add sample photos</button>'}
  </div>
  <div class="progress" hidden><div class="bar"><i></i></div><p></p></div>
  <div class="toolbar">
    <div class="chips"><button class="chip-btn on" data-f="all">All ${d.photos.length}</button>
      <button class="chip-btn" data-f="picked">Couple's picks ${d.photos.filter((p) => p.picked).length}</button>
      ${d.events.map((e) => `<button class="chip-btn" data-f="${e.id}">${esc(e.name)} ${d.photos.filter((p) => p.event_id === e.id).length}</button>`).join('')}</div>
    ${d.photos.some((p) => p.picked) ? '<button class="btn sm ghost" data-picklist>Download picks list</button>' : ''}
  </div>
  <div id="grid"></div>`;
  const grid = el.querySelector('#grid');
  const shown = () => d.photos.filter((p) => filter === 'all' || (filter === 'picked' ? p.picked : p.event_id === +filter));
  const draw = () => {
    const ps = shown();
    grid.innerHTML = ps.length ? gridHtml(ps, photoSrc, (p) => `
      ${p.picked ? '<span class="heart on" title="Couple picked this">♥</span>' : ''}
      ${p.id === w.cover_photo_id ? '<span class="ph-tag">Cover</span>' : ''}
      <span class="ph-info">${p.face_count} face${p.face_count === 1 ? '' : 's'}${p.event_id ? ' · ' + esc(evName[p.event_id] || '') : ''}</span>`)
      : `<p class="muted">${d.photos.length ? 'No photos here.' : 'No photos yet. Upload the first ones above.'}</p>`;
    grid.querySelectorAll('[data-open]').forEach((img) => img.addEventListener('click', () => {
      const lb = lightbox(ps, +img.dataset.open, photoSrc, (p) => `
        <a class="btn sm ghost light" href="/api/photos/${p.id}/full?download=1" download>Download</a>
        <button class="btn sm ghost light" data-cover="${p.id}">Make cover</button>
        <button class="btn sm danger" data-delp="${p.id}">Delete</button>`);
      const dlg = document.querySelector('dialog.lightbox');
      dlg.addEventListener('click', async (e) => {
        const c = e.target.closest('[data-cover]'), x = e.target.closest('[data-delp]');
        if (c) { await api('/weddings/' + w.id, { method: 'PATCH', body: { cover_photo_id: +c.dataset.cover } }); toast('Cover photo set'); w.cover_photo_id = +c.dataset.cover; }
        if (x) { lb.close(); if (await confirmBox('Delete this photo?', 'Delete')) { await api('/photos/' + x.dataset.delp, { method: 'DELETE' }); toast('Photo deleted'); refresh(); } }
      });
    }));
  };
  el.querySelectorAll('[data-f]').forEach((b) => b.addEventListener('click', () => {
    filter = b.dataset.f; el.querySelectorAll('[data-f]').forEach((x) => x.classList.toggle('on', x === b)); draw();
  }));
  el.querySelector('[data-picklist]')?.addEventListener('click', () => {
    const rows = [['photo_id', 'file_name', 'function'], ...d.photos.filter((p) => p.picked).map((p) => [p.id, p.filename, evName[p.event_id] || ''])];
    const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `${w.couple.replace(/\W+/g, '-')}-picks.csv`; a.click();
  });

  const upload = async (files) => {
    const prog = el.querySelector('.progress'), bar = prog.querySelector('i'), txt = prog.querySelector('p');
    prog.hidden = false;
    el.querySelectorAll('.upload-box button, .upload-box label, .upload-box select').forEach((x) => x.classList.add('disabled'));
    txt.textContent = 'Getting face recognition ready…';
    const { preparePhoto, loadFaces } = await import('../faces.js');
    try { await loadFaces(); } catch { toast('Face recognition could not start. Photos will upload without it.', 'bad'); }
    const eventId = el.querySelector('.upl-ev').value;
    let ok = 0, faces = 0;
    for (let n = 0; n < files.length; n++) {
      const f = files[n];
      txt.textContent = `Uploading ${n + 1} of ${files.length} · finding faces…`;
      bar.style.width = `${(n / files.length) * 100}%`;
      try {
        const p = await preparePhoto(f.file || f);
        const form = new FormData();
        form.append('full', p.full, 'full.jpg'); form.append('thumb', p.thumb, 'thumb.jpg');
        form.append('faces', JSON.stringify(p.faces)); form.append('width', p.width); form.append('height', p.height);
        form.append('filename', f.name); form.append('event_id', eventId);
        await api(`/weddings/${w.id}/photos`, { method: 'POST', form });
        ok++; faces += p.faces.length;
      } catch (ex) { toast(`${f.name}: ${ex.message}`, 'bad'); }
    }
    bar.style.width = '100%';
    toast(`${ok} photo${ok === 1 ? '' : 's'} uploaded · ${faces} faces found`);
    refresh();
  };
  el.querySelector('.upl').addEventListener('change', (e) => { const fs = [...e.target.files]; if (fs.length) upload(fs); });
  el.querySelector('[data-sample]')?.addEventListener('click', async (e) => {
    e.target.disabled = true; e.target.textContent = 'Loading samples…';
    const files = [];
    for (const n of SAMPLE_PHOTOS) {
      const r = await fetch(`/photos/${n}.jpg`);
      if (r.ok) files.push({ name: n + '.jpg', file: await r.blob() });
    }
    upload(files);
  });
  draw();
}

async function tasksTab(el, d) {
  const w = d.wedding;
  const crewById = Object.fromEntries(d.crew.map((c) => [c.id, c]));
  const crewOptions = (sel) => `<option value="">Nobody yet</option>${d.crew.map((c) => `<option value="${c.id}" ${sel === c.id ? 'selected' : ''}>${esc(c.name)} (${esc(c.role)})</option>`).join('')}`;
  el.innerHTML = `
  <div class="head-row"><p class="muted">Editing work for this wedding. Assign each task to someone in your team.</p><button class="btn dark sm" data-add>+ Add task</button></div>
  ${d.tasks.length ? `<ul class="rows">${d.tasks.map((t) => `
    <li class="row ${t.status === 'done' ? 'done' : ''}">
      <span class="grow"><b>${esc(t.title)}</b><small>${t.crew_id ? esc(crewById[t.crew_id]?.name) : 'Not assigned'}${t.due_date ? ' · due ' + fmtDate(t.due_date) : ''}</small></span>
      <select data-assign="${t.id}" aria-label="Assign to">${crewOptions(t.crew_id)}</select>
      <select data-status="${t.id}" aria-label="Status"><option value="todo" ${t.status === 'todo' ? 'selected' : ''}>To do</option><option value="doing" ${t.status === 'doing' ? 'selected' : ''}>In progress</option><option value="done" ${t.status === 'done' ? 'selected' : ''}>Done</option></select>
      ${t.crew_id && crewById[t.crew_id]?.phone ? `<a class="btn sm wa" target="_blank" rel="noopener" href="${esc(waLink(crewById[t.crew_id].phone, `Hi ${crewById[t.crew_id].name}, new task for ${w.couple}: ${t.title}${t.due_date ? ', due ' + fmtDate(t.due_date) : ''}.`))}">WhatsApp</a>` : ''}
      <button class="btn sm ghost" data-del="${t.id}">Delete</button>
    </li>`).join('')}</ul>` : '<p class="muted">No tasks yet.</p>'}`;
  el.querySelector('[data-add]').onclick = () => modal({
    title: 'Add task',
    html: `${field('Task', 'title', { required: true, placeholder: 'Edit wedding day photos' })}
      <label class="field"><span>Assign to</span><select name="crew_id">${crewOptions(d.crew.find((c) => /edit/i.test(c.role))?.id)}</select></label>
      ${field('Due date', 'due_date', { type: 'date' })}`,
    onSubmit: async (f) => { if (!f.title?.trim()) throw new Error('Please describe the task'); await api(`/weddings/${w.id}/tasks`, { method: 'POST', body: f }); toast('Task added'); refresh(); },
  });
  el.querySelectorAll('[data-status]').forEach((s) => s.addEventListener('change', async () => { await api('/tasks/' + s.dataset.status, { method: 'PATCH', body: { status: s.value } }); toast('Updated'); refresh(); }));
  el.querySelectorAll('[data-assign]').forEach((s) => s.addEventListener('change', async () => { await api('/tasks/' + s.dataset.assign, { method: 'PATCH', body: { crew_id: s.value } }); toast('Assigned'); refresh(); }));
  el.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => { await api('/tasks/' + b.dataset.del, { method: 'DELETE' }); toast('Task deleted'); refresh(); }));
}

function paymentRows(payments, wById, showCouple) {
  const upi = session.studio?.upi_id;
  return `<ul class="rows">${payments.map((p) => {
    const w = wById[p.wedding_id];
    const late = !p.paid_at && p.due_date && daysFromToday(p.due_date) < 0;
    const msg = `Hi ${w?.client_name || ''}, a gentle reminder: ${rupees(p.amount)} (${p.label}) for ${w?.couple} is ${late ? 'overdue since' : 'due on'} ${fmtDate(p.due_date)}.${upi ? ` UPI: ${upi}` : ''} You can also pay from your wedding page. Thank you!`;
    return `<li class="row ${p.paid_at ? 'done' : ''}">
      <span class="grow"><b>${rupees(p.amount)} · ${esc(p.label)}${showCouple ? ' · ' + esc(w?.couple) : ''}</b>
      <small class="${late ? 'warn' : ''}">${p.paid_at ? 'Paid on ' + fmtDate(p.paid_at.slice(0, 10)) : (p.due_date ? (late ? 'Overdue since ' : 'Due ') + fmtDate(p.due_date) : 'No due date')}${!p.paid_at && p.client_marked_paid_at ? ' · couple says they paid, please check' : ''}</small></span>
      ${p.paid_at ? `<button class="btn sm ghost" data-unpaid="${p.id}">Undo</button>`
        : `<a class="btn sm wa" target="_blank" rel="noopener" href="${esc(waLink(w?.client_phone, msg))}">Remind</a><button class="btn sm dark" data-paid="${p.id}">Mark paid</button>`}
      ${showCouple ? '' : `<button class="btn sm ghost" data-delpay="${p.id}">Delete</button>`}
    </li>`;
  }).join('')}</ul>`;
}
function wirePayments(el) {
  el.querySelectorAll('[data-paid]').forEach((b) => b.addEventListener('click', async () => { await api('/payments/' + b.dataset.paid, { method: 'PATCH', body: { paid: true } }); toast('Marked as paid'); refresh(); }));
  el.querySelectorAll('[data-unpaid]').forEach((b) => b.addEventListener('click', async () => { await api('/payments/' + b.dataset.unpaid, { method: 'PATCH', body: { paid: false } }); toast('Marked as not paid'); refresh(); }));
  el.querySelectorAll('[data-delpay]').forEach((b) => b.addEventListener('click', async () => { if (await confirmBox('Delete this payment?', 'Delete')) { await api('/payments/' + b.dataset.delpay, { method: 'DELETE' }); toast('Deleted'); refresh(); } }));
}

async function paymentsTab(el, d) {
  const w = d.wedding;
  const paid = d.payments.filter((p) => p.paid_at).reduce((s, p) => s + p.amount, 0);
  const planned = d.payments.reduce((s, p) => s + p.amount, 0);
  el.innerHTML = `
  <div class="stats"><div><b>${rupees(w.package_amount)}</b><span>Package</span></div><div><b>${rupees(paid)}</b><span>Received</span></div>
    <div><b>${rupees(planned - paid)}</b><span>Still due</span></div>
    ${w.package_amount && planned !== w.package_amount ? `<div><b class="warn">${rupees(w.package_amount - planned)}</b><span>Not yet in a payment</span></div>` : ''}</div>
  <div class="head-row"><p class="muted">Split the package into instalments. The couple sees these and can pay by UPI.${session.studio?.upi_id ? '' : ' <a href="/studio/settings" data-link>Add your UPI ID</a> so they can.'}</p><button class="btn dark sm" data-add>+ Add payment</button></div>
  ${d.payments.length ? paymentRows(d.payments, { [w.id]: w }, false) : '<p class="muted">No payments yet.</p>'}`;
  el.querySelector('[data-add]').onclick = () => modal({
    title: 'Add payment',
    html: `${field('What for', 'label', { placeholder: 'Advance', required: true })}${field('Amount (₹)', 'amount', { type: 'number', required: true, attrs: 'min="1"', value: planned < w.package_amount ? w.package_amount - planned : '' })}${field('Due date', 'due_date', { type: 'date' })}`,
    onSubmit: async (f) => { await api(`/weddings/${w.id}/payments`, { method: 'POST', body: f }); toast('Payment added'); refresh(); },
  });
  wirePayments(el);
}

async function guestsTab(el, d) {
  const w = d.wedding;
  el.innerHTML = `
  <div class="stats"><div><b>${d.guests.guests}</b><span>Guests searched</span></div><div><b>${d.guests.matches}</b><span>Photos found</span></div><div><b>${d.guests.downloads}</b><span>Downloads</span></div><div><b>${d.photos.reduce((s, p) => s + p.face_count, 0)}</b><span>Faces indexed</span></div></div>
  <p class="muted">Share the QR code from the Overview tab. Guest code: <b>${esc(w.guest_code)}</b> · <a href="/g/${esc(w.guest_code)}" target="_blank" rel="noopener">Open guest page</a></p>
  ${d.guestList.length ? `<table class="table"><thead><tr><th>Guest</th><th>Mobile</th><th>Photos found</th><th>Downloads</th><th>When</th></tr></thead><tbody>
    ${d.guestList.map((g) => `<tr><td>${esc(g.name || 'Guest')}</td><td>${esc(g.phone || '—')}</td><td>${g.found}</td><td>${g.downloads}</td><td>${fmtDate(g.created_at.slice(0, 10))}</td></tr>`).join('')}</tbody></table>`
    : '<p class="muted">No guests yet.</p>'}`;
}

// ---------- Payments (all weddings) ----------
async function paymentsView(view) {
  const o = await api('/overview');
  const wById = Object.fromEntries(o.weddings.map((w) => [w.id, w]));
  let show = 'due';
  const due = o.payments.filter((p) => !p.paid_at), paid = o.payments.filter((p) => p.paid_at);
  const sum = (a) => a.reduce((s, p) => s + p.amount, 0);
  view.innerHTML = `<div class="pad">
    <h1 class="display">Payments</h1>
    <div class="stats"><div><b>${rupees(sum(due))}</b><span>To collect</span></div><div><b class="warn">${rupees(sum(due.filter((p) => p.due_date && daysFromToday(p.due_date) < 0)))}</b><span>Overdue</span></div><div><b>${rupees(sum(paid))}</b><span>Received</span></div></div>
    <div class="chips"><button class="chip-btn on" data-s="due">Due ${due.length}</button><button class="chip-btn" data-s="paid">Paid ${paid.length}</button></div>
    <div id="plist"></div></div>`;
  const draw = () => {
    const rows = show === 'due' ? due : paid;
    const box = view.querySelector('#plist');
    box.innerHTML = rows.length ? paymentRows(rows, wById, true) : '<p class="muted">Nothing here.</p>';
    wirePayments(box);
  };
  view.querySelectorAll('[data-s]').forEach((b) => b.addEventListener('click', () => { show = b.dataset.s; view.querySelectorAll('[data-s]').forEach((x) => x.classList.toggle('on', x === b)); draw(); }));
  draw();
}

// ---------- Team ----------
async function teamView(view) {
  const o = await api('/overview');
  const t = today();
  view.innerHTML = `<div class="pad">
    <div class="head-row"><h1 class="display">Team</h1><button class="btn dark" data-add>+ Add member</button></div>
    <p class="muted">Photographers, cinematographers and editors. Assign them to shoots and editing tasks.</p>
    ${o.crew.length ? `<ul class="rows">${o.crew.map((c) => {
      const shoots = o.events.filter((e) => e.crew.includes(c.id) && e.date >= t).length;
      const tasks = o.tasks.filter((x) => x.crew_id === c.id && x.status !== 'done').length;
      return `<li class="row"><span class="av">${esc(initials(c.name))}</span><span class="grow"><b>${esc(c.name)}</b><small>${esc(c.role)}${c.phone ? ' · ' + esc(c.phone) : ''} · ${shoots} upcoming shoot${shoots === 1 ? '' : 's'} · ${tasks} open task${tasks === 1 ? '' : 's'}</small></span>
        ${c.phone ? `<a class="btn sm wa" target="_blank" rel="noopener" href="${esc(waLink(c.phone, `Hi ${c.name}, `))}">WhatsApp</a>` : ''}<button class="btn sm ghost" data-del="${c.id}">Remove</button></li>`;
    }).join('')}</ul>` : '<p class="muted">No team members yet.</p>'}</div>`;
  view.querySelector('[data-add]').onclick = () => modal({
    title: 'Add team member',
    html: `${field('Name', 'name', { required: true })}<label class="field"><span>Role</span><select name="role"><option>Photographer</option><option>Cinematographer</option><option>Editor</option><option>Assistant</option><option>Drone operator</option></select></label>${field('Mobile (for WhatsApp)', 'phone', { type: 'tel' })}`,
    onSubmit: async (f) => { if (!f.name?.trim()) throw new Error('Please enter a name'); await api('/crew', { method: 'POST', body: f }); toast('Team member added'); refresh(); },
  });
  view.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    if (!(await confirmBox('Remove this person from your team? They will be taken off their shoots and tasks.', 'Remove'))) return;
    await api('/crew/' + b.dataset.del, { method: 'DELETE' }); toast('Removed'); refresh();
  }));
}

// ---------- Settings ----------
async function settingsView(view) {
  await loadSession();
  const s = session.studio || {};
  view.innerHTML = `<div class="pad narrow">
    <h1 class="display">Settings</h1>
    <form class="card" novalidate>
      <h3>Studio</h3>
      ${field('Studio name', 'name', { value: s.name, required: true })}
      ${field('Studio mobile', 'phone', { type: 'tel', value: s.phone })}
      ${field('UPI ID (couples pay you here)', 'upi_id', { value: s.upi_id, placeholder: 'yourstudio@okhdfc' })}
      <p class="form-error" role="alert"></p>
      <button class="btn dark" type="submit">Save</button>
    </form>
    <section class="card"><h3>Your account</h3><p>${esc(session.user.name)} · ${esc(session.user.email)}</p><button class="btn ghost" data-out>Log out</button></section>
  </div>`;
  const f = view.querySelector('form');
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = f.querySelector('.form-error'); err.textContent = '';
    try { await api('/studio', { method: 'PATCH', body: Object.fromEntries(new FormData(f)) }); await loadSession(); toast('Settings saved'); refresh(); }
    catch (ex) { err.textContent = ex.message; }
  });
  view.querySelector('[data-out]').onclick = logout;
}
