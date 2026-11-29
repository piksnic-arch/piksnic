// Photographer pages: Dashboard, Calendar (shoots, bookings, events, reminders), Projects (any shoot: weddings,
// portraits, events…; each has overview, photos, gallery, tasks, guests; client picks and editing), Storage, Team, Settings.
// Internally a project is still a "wedding" row and lives under /studio/weddings.
import QRCode from 'qrcode';
import { photographerPackage } from '../packages.js';
import { cloudPanel, cloudRequests } from '../event-cloud-panel.js';
import { videoTab } from '../videos.js';
import { holdUpdates } from '../updates.js';

import {
  api, esc, fmtDate, fmtRange, fmtTime, today, daysFromToday, initials, toast, modal, confirmBox,
  copyText, waLink, field, statusLabel, parseDate,
} from '../ui.js';
import { go, logout, session, loadSession } from '../main.js';
import { gridHtml, lightbox, downloadAll } from '../gallery.js';
import { layoutHtml, LAYOUTS } from '../layouts.js';
import { wmFrom, wmTag, WM_POS, posXY, cleanLogo } from '../watermark.js';
import { frameHtml, wireFrame, setActive } from '../frame.js';

const NAV = [
  ['', 'Dashboard'], ['calendar', 'Calendar'], ['weddings', 'Projects'], ['my-studio', 'My Studio'], ['imports', 'Import'], ['storage', 'Storage'], ['team', 'Team'], ['settings', 'Settings'],
];
const photoSrc = (p, kind) => `/api/photos/${p.id}/${kind}`;

let app, parts;

// The page frame stays on screen between pages; only the centre card changes.
function sideShell(section) {
  const studio = session.studio?.name || 'Your Studio';
  app.innerHTML = `
  <div class="dash">
    ${frameHtml({
      brand: studio, home: '/studio', active: section,
      items: NAV.map(([k, l]) => [`/studio${k ? '/' + k : ''}`, l, k]),
      left: '',
      right: `<span>© ${new Date().getFullYear()} ${esc(studio)}</span><span>${esc(session.user.name)} / <button data-act="logout">Log out</button></span>`,
    })}
    <main class="dash-main" id="view"></main>
  </div>`;
  app.querySelector('[data-act=logout]').onclick = logout;
  wireFrame(app);
}

export async function studioPage(root, p) {
  app = root; parts = p;
  const section = parts[0] || '';
  document.body.className = 'glass';
  if (!app.querySelector('.dash .fr-nav')) sideShell(section);
  else wireFrame(app);
  setActive(app, ['quotations', 'portfolio'].includes(section) ? 'my-studio' : section);
  let view = app.querySelector('#view');
  const key = parts.join('/');
  if (view.dataset.key !== key) {
    const nextView = view.cloneNode(false);
    view.replaceWith(nextView);
    view = nextView;
    view.dataset.key = key;
  }
  // Fast responses should never flash a loading message. Slow requests still
  // announce progress; detached routes cannot overwrite the current screen.
  view.setAttribute('aria-busy', 'true');
  const loading = setTimeout(() => {
    if (view.isConnected && !view.hasChildNodes()) view.innerHTML = '<p class="muted pad" role="status">Loading…</p>';
  }, 180);
  const lazyView = async (modulePromise, name, ...args) => {
    const module = await modulePromise;
    if (view.isConnected) return module[name](view, ...args);
  };
  try {
    if (section === '') await todayView(view);
    else if (section === 'calendar') await calendarView(view);
    else if (section === 'weddings' && parts[1]) await weddingView(view, +parts[1], parts[2] || 'overview');
    else if (section === 'weddings') await weddingsView(view);
    else if (section === 'my-studio') await lazyView(import('./my-studio.js'), 'myStudioView');
    else if (section === 'quotations') await lazyView(import('./quotations.js'), 'quotationsView', parts[1]);
    else if (section === 'portfolio') await lazyView(import('./portfolio.js'), 'portfolioView');
    else if (section === 'imports') await lazyView(import('./imports.js'), 'importsView');
    else if (section === 'storage') await storageView(view);
    else if (section === 'team') await teamView(view);
    else if (section === 'settings') await settingsView(view);
    else view.innerHTML = `<p class="pad">Page not found.</p>`;
  } catch (ex) {
    if (!view.isConnected) return;
    if (ex.status === 401) {
      session.user = null; session.studio = null;
      return go('/login', { replace: true });
    }
    view.innerHTML = `<div class="pad"><h2>Could not load this page</h2><p class="muted">${esc(ex.message)}</p><button class="btn dark" onclick="location.reload()">Try again</button></div>`;
  } finally {
    clearTimeout(loading);
    view.removeAttribute('aria-busy');
  }
}
const refresh = () => studioPage(app, parts);

// ---------- new / edit project ----------
// "Upload photos": pick which project, then open its Photos tab (a new project first if there is none).
function uploadPhotos(weddings) {
  if (!weddings.length) { toast('Add the project first, then its photos'); return newWedding('photos'); }
  if (weddings.length === 1) return go(`/studio/weddings/${weddings[0].id}/photos`);
  modal({
    title: 'Upload photos to…', submitLabel: 'Continue',
    html: `<label class="field"><span>Project</span><select name="wid">${weddings.map((w) => `<option value="${w.id}">${esc(w.couple)} · ${fmtRange(w.start_date, w.end_date)}</option>`).join('')}</select></label>`,
    onSubmit: (d) => go(`/studio/weddings/${d.wid}/photos`),
  });
}

const KINDS = ['Wedding', 'Pre-wedding', 'Engagement', 'Birthday', 'Baby & family', 'Maternity', 'Portrait', 'Fashion', 'Corporate event', 'Product & brand', 'Other'];
const kindSelect = (v = 'Wedding') => `<label class="field"><span>Type of shoot</span><select name="kind">${(KINDS.includes(v) ? KINDS : [v, ...KINDS]).map((k) => `<option ${k === v ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select></label>`;

function newWedding(after = 'photos') {
  modal({
    title: 'New project', submitLabel: 'Create project', wide: true,
    html: `<div class="grid2">
      ${field('Project name', 'couple', { required: true, placeholder: 'e.g. Ananya & Rohan, or Mehta family' })}
      ${kindSelect()}
      ${field("Client's name", 'client_name', {})}
      ${field('City', 'city', {})}
      ${field('First day', 'start_date', { type: 'date' })}
      ${field('Last day', 'end_date', { type: 'date' })}
    </div>`,
    onSubmit: async (d) => {
      if (!d.couple?.trim()) throw new Error('Please give the project a name');
      d.couple = d.couple.trim();
      if (d.end_date && d.start_date && d.end_date < d.start_date) throw new Error('The last day is before the first day');
      if (!d.end_date) d.end_date = d.start_date;
      const r = await api('/weddings', { method: 'POST', body: d });
      toast('Project created');
      go(`/studio/weddings/${r.id}/${after}`);
    },
  });
}

function editWedding(w) {
  modal({
    title: 'Edit project', wide: true,
    html: `<div class="grid2">
      ${field('Project name', 'couple', { required: true, value: w.couple })}
      ${kindSelect(w.kind)}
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
      if (!d.couple?.trim()) throw new Error('Please give the project a name');
      if (d.end_date && d.start_date && d.end_date < d.start_date) throw new Error('The last day is before the first day');
      await api('/weddings/' + w.id, { method: 'PATCH', body: d });
      toast('Saved');
      refresh();
    },
  });
}

// ---------- Dashboard ----------
async function todayView(view) {
  const o = await api('/overview');
  const name = session.user.name.split(' ')[0];
  const h = new Date().getHours();
  const hello = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  const wById = Object.fromEntries(o.weddings.map((w) => [w.id, w]));
  const crewById = Object.fromEntries(o.crew.map((c) => [c.id, c]));
  const t = localToday();
  const upcoming = o.weddings.filter((w) => w.end_date >= t && daysFromToday(w.start_date || w.end_date) <= 30)
    .sort((a, b) => (a.start_date || '').localeCompare(b.start_date || ''));
  const openTasks = o.tasks.filter((x) => x.status !== 'done').slice(0, 6);
  const soon = calEntries(o).filter((x) => x.kind !== 'shoot' && !x.done && x.date >= t && daysFromToday(x.date) <= 14);
  const picksWaiting = o.weddings.filter((w) => w.picks_submitted_at && w.status === 'editing');
  const guests = o.weddings.reduce((s, w) => s + w.guest_count, 0);

  if (!o.weddings.length) {
    view.innerHTML = `<div class="pad empty-hero">
      <div class="btns"><button class="btn clear" data-upload>Upload photos</button></div>
      <div data-ec-requests></div>
    </div>`;
    view.querySelector('[data-upload]').onclick = () => uploadPhotos(o.weddings);
    cloudRequests(view.querySelector('[data-ec-requests]'));
    return;
  }

  view.innerHTML = `<div class="pad">
    <div class="head-row"><h1 class="display">${hello}, <em>${esc(name)}.</em></h1>
      <div class="btns"><button class="btn ghost" data-upload>Upload photos</button></div></div>
    <p class="lead muted">${upcoming.length ? `${upcoming.length} shoot${upcoming.length > 1 ? 's' : ''} in the next 30 days.` : 'No shoots in the next 30 days.'}</p>

    <div class="stats">
      <div><b>${o.weddings.filter((w) => w.end_date >= t).length}</b><span>Upcoming shoots</span></div>
      <div><b>${o.weekPhotos.toLocaleString('en-IN')}</b><span>Photos uploaded this week</span></div>
      <div><b>${o.tasks.filter((x) => x.status !== 'done').length}</b><span>Editing tasks open</span></div>
      <div><b>${guests}</b><span>Guests found their photos</span></div>
    </div>
    <div data-ec-requests></div>

    <div class="cols">
      <section>
        <h2 class="h2">Coming up</h2>
        ${upcoming.length ? `<ul class="rows">${upcoming.map((w) => `
          <li><a href="/studio/weddings/${w.id}" data-link class="row">
            <span class="date-box"><b>${parseDate(w.start_date || w.end_date).getDate()}</b>${fmtDate(w.start_date || w.end_date).split(' ')[1]}</span>
            <span class="grow"><b>${esc(w.couple)}</b><small>${esc([fmtRange(w.start_date, w.end_date), w.city].filter(Boolean).join(' · '))}</small></span>
          </a></li>`).join('')}</ul>` : '<p class="muted">Nothing booked soon.</p>'}

        <h2 class="h2">Editing tasks</h2>
        ${openTasks.length ? `<ul class="rows">${openTasks.map((x) => `
          <li class="row"><input type="checkbox" data-done="${x.id}" aria-label="Mark done" />
            <span class="grow"><b>${esc(x.title)}</b><small>${esc(wById[x.wedding_id]?.couple)}${x.crew_id ? ' · ' + esc(crewById[x.crew_id]?.name) : ''}${x.due_date ? ' · due ' + fmtDate(x.due_date) : ''}</small></span>
            <span class="badge ${x.status}">${x.status === 'doing' ? 'In progress' : 'To do'}</span></li>`).join('')}</ul>` : '<p class="muted">All caught up.</p>'}
      </section>
      <section>
        <h2 class="h2">Bookings, events &amp; reminders</h2>
        ${soon.length ? `<ul class="ag-list">${soon.map((x) => `<li class="ag k-${x.kind}"><b class="bar"></b>
          <a class="grow" href="/studio/calendar" data-link data-cal="${x.date}"><strong>${esc(x.title)}</strong><small>${esc([fmtDate(x.date), fmtTime(x.time), KIND[x.kind]].filter(Boolean).join(' · '))}</small></a></li>`).join('')}</ul>`
          : '<p class="muted">Nothing in the next two weeks. <a href="/studio/calendar" data-link class="link">Open calendar</a></p>'}

        ${picksWaiting.length ? `<h2 class="h2">Couples' picks to edit</h2><ul class="rows">${picksWaiting.map((w) => `
          <li><a class="row" href="/studio/weddings/${w.id}/photos" data-link><span class="grow"><b>${esc(w.couple)}</b><small>${w.pick_count} photos picked</small></span><span>›</span></a></li>`).join('')}</ul>` : ''}

        <h2 class="h2">Projects</h2>
        <ul class="rows">${o.weddings.slice(0, 5).map((w) => `
          <li><a class="row" href="/studio/weddings/${w.id}" data-link><span class="grow"><b>${esc(w.couple)}</b><small>${fmtRange(w.start_date, w.end_date)}${w.city ? ' · ' + esc(w.city) : ''}</small></span><span class="badge">${statusLabel[w.status] || w.status}</span></a></li>`).join('')}</ul>
      </section>
    </div>
  </div>`;

  view.querySelector('[data-upload]').onclick = () => uploadPhotos(o.weddings);
  cloudRequests(view.querySelector('[data-ec-requests]'));
  view.querySelectorAll('[data-cal]').forEach((a) => a.addEventListener('click', () => calJump(a.dataset.cal)));
  view.querySelectorAll('[data-done]').forEach((c) => c.addEventListener('change', async () => {
    await api('/tasks/' + c.dataset.done, { method: 'PATCH', body: { status: 'done' } }); toast('Task done'); refresh();
  }));
}

// ---------- Calendar: small month, any year/month/day, colour-coded entries ----------
const KIND = { shoot: 'Shoot', booking: 'Booking', event: 'Event', reminder: 'Reminder' };
const MONTH_NAMES = [...Array(12)].map((_, i) => new Date(2000, i, 1).toLocaleString('en-IN', { month: 'long' }));
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const localToday = () => ymd(new Date());
let cal = null; // { y, m, sel, hide }

function calJump(date) {
  const d = parseDate(date);
  cal = { hide: cal?.hide || new Set(), y: d.getFullYear(), m: d.getMonth(), sel: date };
}

// Shoot days plus the bookings, events and reminders added by hand, sorted by date and time.
function calEntries(o) {
  const wById = Object.fromEntries(o.weddings.map((w) => [w.id, w]));
  const list = [];
  o.weddings.forEach((w) => {
    if (!w.start_date) return;
    const end = parseDate(w.end_date || w.start_date);
    for (let d = parseDate(w.start_date), n = 1; d <= end && n <= 10; d.setDate(d.getDate() + 1), n++) {
      list.push({ kind: 'shoot', date: ymd(d), title: w.couple, sub: w.city, href: `/studio/weddings/${w.id}` });
    }
  });
  (o.items || []).forEach((it) => list.push({
    kind: it.kind, id: it.id, item: it, date: it.date, time: it.time, title: it.title, done: !!it.done,
    sub: [it.wedding_id && wById[it.wedding_id]?.couple, it.notes].filter(Boolean).join(' · '),
  }));
  return list.sort((a, b) => (a.date + (a.time || '99')).localeCompare(b.date + (b.time || '99')));
}

function itemForm(o, it = {}) {
  const editing = !!it.id;
  modal({
    title: editing ? `Edit ${KIND[it.kind].toLowerCase()}` : 'Add to calendar', submitLabel: editing ? 'Save' : 'Add',
    html: `<div class="chips kind-pick">${['booking', 'event', 'reminder'].map((k) => `<label class="chip"><input type="radio" name="kind" value="${k}" ${(it.kind || 'booking') === k ? 'checked' : ''} /><span><b class="dot k-${k}"></b>${KIND[k]}</span></label>`).join('')}</div>
      ${field('Title', 'title', { required: true, value: it.title || '', placeholder: 'e.g. Call Mehta family about pre-wedding shoot' })}
      <div class="grid2">${field('Date', 'date', { type: 'date', required: true, value: it.date || localToday() })}${field('Time (optional)', 'time', { type: 'time', value: it.time || '' })}</div>
      <label class="field"><span>Wedding (optional)</span><select name="wedding_id"><option value="">None</option>${o.weddings.map((w) => `<option value="${w.id}" ${it.wedding_id === w.id ? 'selected' : ''}>${esc(w.couple)}</option>`).join('')}</select></label>
      <label class="field"><span>Notes (optional)</span><textarea name="notes" rows="2">${esc(it.notes || '')}</textarea></label>`,
    onSubmit: async (d) => {
      if (!d.title?.trim()) throw new Error('Please enter a title');
      if (!d.date) throw new Error('Please pick a date');
      await api(editing ? '/calendar/' + it.id : '/calendar', { method: editing ? 'PATCH' : 'POST', body: d });
      calJump(d.date);
      toast(editing ? 'Saved' : `${KIND[d.kind]} added`);
      refresh();
    },
  });
}

// Edit mode for adjusting page layout: open a page with ?edit to turn it on (it lasts for this tab), ?edit=0 or Done to leave.
function reminderEditing() {
  const p = new URLSearchParams(location.search);
  try {
    if (p.has('edit')) { if (p.get('edit') === '0') sessionStorage.removeItem('piksnic-layout-edit'); else sessionStorage.setItem('piksnic-layout-edit', '1'); }
    return sessionStorage.getItem('piksnic-layout-edit') === '1';
  } catch { return p.has('edit') && p.get('edit') !== '0'; }
}

async function calendarView(view) {
  const [o, lay] = await Promise.all([api('/overview'), api('/layout/calendar-reminders').catch(() => ({ layout: null, can_edit: false }))]);
  // The WhatsApp Reminders box layout is set by the site owner and is the same for every customer.
  // Until the owner saves one, the box uses the layout set in the draft on 27 Nov 2026.
  let shared = lay.layout || { x: 366, y: 449, pw: 878, title: 'Your personal assistant, right on WhatsApp.', badge: 'Coming soon', lines: [] };
  const canEditLayout = !!lay.can_edit;
  // Saves go out one after another; <html data-layout-saving> is set while one is on its way.
  let saving = Promise.resolve(), pendingSaves = 0;
  // In edit mode the title, badge and each line of text can be typed into directly.
  const ed = () => (canEditLayout && reminderEditing() ? ' contenteditable="plaintext-only" spellcheck="false"' : '');
  if (!cal) calJump(localToday());
  const all = calEntries(o);
  const row = (x, withDate) => `<li class="ag k-${x.kind} ${x.done ? 'done' : ''}"><b class="bar"></b>
      ${x.kind === 'reminder' ? `<input type="checkbox" data-done="${x.id}" ${x.done ? 'checked' : ''} aria-label="Mark done" />` : ''}
      ${x.href ? `<a href="${x.href}" data-link class="grow">` : `<span class="grow" ${withDate ? `data-pick="${x.date}"` : ''}>`}
        <strong>${esc(x.title)}</strong><small>${esc([withDate ? fmtDate(x.date) : '', fmtTime(x.time), KIND[x.kind], x.sub].filter(Boolean).join(' · '))}</small>${x.href ? '</a>' : '</span>'}
      ${x.item ? `<span class="ag-act"><button class="link" data-edit="${x.id}">Edit</button><button class="link" data-del="${x.id}">Delete</button></span>` : ''}</li>`;

  const draw = () => {
    const { y, m, sel, hide } = cal;
    const shown = all.filter((x) => !hide.has(x.kind));
    const byDate = {};
    shown.forEach((x) => (byDate[x.date] ||= []).push(x));
    const pad = (new Date(y, m, 1).getDay() + 6) % 7, days = new Date(y, m + 1, 0).getDate(), t = localToday();
    const cells = [];
    for (let i = 0; i < pad; i++) cells.push('<span class="mc empty"></span>');
    for (let d = 1; d <= days; d++) {
      const k = ymd(new Date(y, m, d)), xs = byDate[k] || [];
      cells.push(`<button class="mc ${k === t ? 'today' : ''} ${k === sel ? 'sel' : ''}" data-day="${k}" aria-label="${d} ${MONTH_NAMES[m]}${xs.length ? `, ${xs.length} item${xs.length > 1 ? 's' : ''}` : ''}">
        <span>${d}</span><i>${[...new Set(xs.map((x) => x.kind))].map((k2) => `<b class="k-${k2}"></b>`).join('')}</i></button>`);
    }
    const years = [];
    for (let k = y - 10; k <= y + 10; k++) years.push(k);
    const dayList = byDate[sel] || [];
    const soon = shown.filter((x) => x.date > sel && !x.done).slice(0, 6);
    const monthCount = shown.filter((x) => x.date.startsWith(`${y}-${String(m + 1).padStart(2, '0')}`)).length;
    const sd = parseDate(sel);
    view.innerHTML = `<div class="pad">
      <div class="head-row"><div><h1 class="display">Calendar</h1><p class="muted small">${monthCount} item${monthCount === 1 ? '' : 's'} in ${MONTH_NAMES[m]}</p></div>
        <div class="btns"><button class="btn dark" data-add>+ Add</button></div></div>
      <section class="card reminder-card${canEditLayout && reminderEditing() ? ' editing' : ''}" aria-labelledby="whatsapp-reminders-title">
        <div class="reminder-inner">
        <div class="row"><img class="wa-logo" src="/assistant-logo.svg" alt="" width="36" height="36" draggable="false" /><h3 id="whatsapp-reminders-title" class="grow" data-edit-text="title"${ed()}>${esc(shared.title ?? 'WhatsApp Reminders')}</h3>${(shared.badge ?? 'Coming soon') || ed() ? `<span class="badge" data-edit-text="badge"${ed()}>${esc(shared.badge ?? 'Coming soon')}</span>` : ''}</div>
        ${(shared.lines ?? ['Your personal assistant, right on WhatsApp.']).map((t, i) => `<p class="reminder-line"><span data-edit-line="${i}"${ed()}>${esc(t)}</span>${ed() ? `<button class="reminder-line-del" data-line-del="${i}" aria-label="Remove this line" title="Remove this line">×</button>` : ''}</p>`).join('')}
        </div>
        ${canEditLayout && reminderEditing() ? `<div class="reminder-edit-bar"><button class="reminder-handle" aria-label="Move the WhatsApp Reminders box (drag, or use arrow keys)" title="Drag to move">⠿ Move</button><button data-line-add>+ Add line</button><button data-reminder-home>Reset position</button><button data-reminder-reset>Reset size</button><button data-reminder-text-reset>Reset text</button><button data-reminder-done>Done</button></div>
        ${['n', 's', 'e', 'w', 'ne', 'nw', 'sw'].map((d) => `<span class="rz rz-${d}" data-rz="${d}" aria-hidden="true"></span>`).join('')}
        <button class="reminder-resize" data-reminder-resize data-rz="se" aria-label="Resize WhatsApp Reminders box" title="Drag any edge or corner to resize"></button>` : ''}
      </section>
      <div class="cal-legend" role="group" aria-label="Show or hide">${Object.entries(KIND).map(([k, l]) => `<button class="lg-item ${hide.has(k) ? 'off' : ''}" data-kind="${k}" aria-pressed="${!hide.has(k)}"><b class="k-${k}"></b>${l}</button>`).join('')}</div>
      <div class="cal2">
        <section class="mcal">
          <div class="mnav">
            <button class="ib" data-y="-1" title="Previous year" aria-label="Previous year">«</button>
            <button class="ib" data-m="-1" title="Previous month" aria-label="Previous month">‹</button>
            <select data-month aria-label="Month">${MONTH_NAMES.map((n, i) => `<option value="${i}" ${i === m ? 'selected' : ''}>${n.slice(0, 3)}</option>`).join('')}</select>
            <select data-year aria-label="Year">${years.map((v) => `<option ${v === y ? 'selected' : ''}>${v}</option>`).join('')}</select>
            <button class="ib" data-m="1" title="Next month" aria-label="Next month">›</button>
            <button class="ib" data-y="1" title="Next year" aria-label="Next year">»</button>
          </div>
          <div class="mgrid">${['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((d) => `<span class="mh">${d}</span>`).join('')}${cells.join('')}</div>
          <div class="mfoot"><button class="btn sm ghost" data-today>Today</button>
            <label class="goto"><span>Go to date</span><input type="date" data-goto value="${sel}" /></label></div>
        </section>
        <section class="agenda">
          <div class="ag-head"><div><p class="label">${sd.toLocaleDateString('en-IN', { weekday: 'long' })}</p><h2>${sd.getDate()} ${MONTH_NAMES[sd.getMonth()]} ${sd.getFullYear()}</h2></div>
            <button class="btn sm ghost" data-add>+ Add on this day</button></div>
          ${dayList.length ? `<ul class="ag-list">${dayList.map((x) => row(x, false)).join('')}</ul>` : '<p class="muted small ag-empty">Nothing on this day.</p>'}
          <p class="label ag-soon">After this day</p>
          ${soon.length ? `<ul class="ag-list">${soon.map((x) => row(x, true)).join('')}</ul>` : '<p class="muted small">Nothing coming up.</p>'}
        </section>
      </div></div>`;
    wire();
  };

  const move = (y, m, sel) => { const d = new Date(y, m, 1); cal.y = d.getFullYear(); cal.m = d.getMonth(); if (sel) cal.sel = sel; draw(); };
  const wire = () => {
    const q = (s) => view.querySelectorAll(s);
    const card = view.querySelector('.reminder-card'), pad = card.parentElement;
    // Layout controls exist only in edit mode (?edit). Customers get the box at its saved size and spot, nothing else.
    const editing = card.classList.contains('editing');
    // Saved in pixels on the owner's screen (pw = its page width); narrower screens get it scaled down to fit.
    const fit = () => (shared.pw ? Math.min(1, pad.clientWidth / shared.pw) : 1);
    // On a phone, customers get the box in its normal place at full width (readable, never covering the calendar);
    // the saved spot and size are for wider screens. The edited text is used everywhere.
    const phoneView = !editing && pad.clientWidth < 600;
    const savedPos = () => (!phoneView && Number.isFinite(shared.x) && Number.isFinite(shared.y) ? [shared.x * fit(), shared.y] : null);
    const persist = () => {
      if (!editing) return;
      // Always saved (even when everything is reset), so a reset box doesn't fall back to the built-in starting layout.
      const send = { method: 'PUT', body: { pw: Math.round(pad.clientWidth / fit()), ...shared } };
      pendingSaves++; document.documentElement.dataset.layoutSaving = '1';
      saving = saving.then(() => api('/layout/calendar-reminders', send)).catch((err) => toast(err.message || 'Could not save the layout'))
        .finally(() => { if (--pendingSaves === 0) delete document.documentElement.dataset.layoutSaving; });
    };
    if (getComputedStyle(pad).position === 'static') pad.style.position = 'relative';
    const clamp = (x, y) => [
      Math.round(Math.min(Math.max(0, x), Math.max(0, pad.clientWidth - card.offsetWidth))),
      Math.round(Math.min(Math.max(0, y), Math.max(0, pad.clientHeight - card.offsetHeight))),
    ];
    // Free placement: the card floats over the page at x/y inside this page's panel.
    const floatAt = (x, y) => {
      if (!card.classList.contains('floating')) { card.style.width ||= card.offsetWidth + 'px'; card.classList.add('floating'); }
      [x, y] = clamp(x, y);
      card.style.left = x + 'px'; card.style.top = y + 'px';
      return [x, y];
    };
    const savePos = (xy) => { if (!editing) return; if (xy) { const f = fit(); shared = { ...shared, x: Math.round(xy[0] / f), y: xy[1], pw: Math.round(pad.clientWidth / f) }; } else { delete shared.x; delete shared.y; } persist(); };
    const goHome = () => { card.classList.remove('floating'); card.style.left = card.style.top = ''; if (!Number.isFinite(shared.w)) setDefaultSize(); };
    { const p = savedPos(); if (p) floatAt(p[0], p[1]); }
    const homeBtn = view.querySelector('[data-reminder-home]');
    if (homeBtn) homeBtn.onclick = () => { goHome(); savePos(null); toast('WhatsApp Reminders back in place'); };
    const handle = view.querySelector('.reminder-handle');
    let drag = null;
    const endDrag = () => { drag = null; pad.classList.remove('reminder-dragging'); };
    card.onpointerdown = (e) => {
      if (!editing || !e.isPrimary || e.button !== 0 || e.target.closest('[contenteditable]') || (e.target.closest('button, a, input') && !e.target.closest('.reminder-handle'))) return;
      const r = card.getBoundingClientRect(), pr = pad.getBoundingClientRect();
      drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, x: r.left - pr.left, y: r.top - pr.top, moving: false };
      card.setPointerCapture(e.pointerId);
    };
    card.onpointermove = (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
      if (!drag.moving && Math.hypot(dx, dy) < 6) return;
      e.preventDefault();
      drag.moving = true;
      pad.classList.add('reminder-dragging');
      floatAt(drag.x + dx, drag.y + dy);
    };
    card.onpointerup = (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      const moved = drag.moving;
      endDrag();
      if (card.hasPointerCapture(e.pointerId)) card.releasePointerCapture(e.pointerId);
      if (moved) savePos(clamp(parseFloat(card.style.left), parseFloat(card.style.top)));
    };
    card.onpointercancel = card.onlostpointercapture = endDrag;
    if (handle) handle.onkeydown = (e) => {
      const s = e.shiftKey ? 50 : 10, d = { ArrowRight: [s, 0], ArrowLeft: [-s, 0], ArrowDown: [0, s], ArrowUp: [0, -s] }[e.key];
      if (!d) return;
      e.preventDefault();
      const r = card.getBoundingClientRect(), pr = pad.getBoundingClientRect();
      savePos(floatAt(r.left - pr.left + d[0], r.top - pr.top + d[1]));
    };
    const onWinResize = () => { if (!document.body.contains(card)) return removeEventListener('resize', onWinResize); if (card.classList.contains('floating')) floatAt(parseFloat(card.style.left), parseFloat(card.style.top)); };
    addEventListener('resize', onWinResize);
    const grip = view.querySelector('[data-reminder-resize]');
    // Everything inside the card is laid out once at a base size, then scaled as one piece to fit the card,
    // so text, logo, badge and buttons all grow and shrink together.
    const inner = card.querySelector('.reminder-inner');
    const saved = !phoneView && Number.isFinite(shared.w) && Number.isFinite(shared.h) ? { w: shared.w * fit(), h: shared.h * fit(), bw: shared.bw } : null;
    const padCs = getComputedStyle(pad);
    const availW = pad.clientWidth - parseFloat(padCs.paddingLeft) - parseFloat(padCs.paddingRight);
    // Without a saved size the box is only as wide as its content (a compact pill), never wider than the page.
    inner.style.width = 'max-content';
    const measureW = () => { inner.style.width = 'max-content'; const w = Math.round(Math.min(availW, Math.ceil(inner.offsetWidth) + 2)); inner.style.width = w + 'px'; return w; };
    let baseW = saved?.bw > 0 ? Math.round(saved.bw) : measureW();
    inner.style.width = baseW + 'px';
    // Web fonts can arrive after the first measure: re-measure the compact pill once they have.
    if (!(saved?.bw > 0)) document.fonts?.ready.then(() => { if (!document.body.contains(card) || !isDefault) return; baseW = measureW(); setDefaultSize(); keepInside(); });
    const borderX = card.offsetWidth - card.clientWidth, borderY = card.offsetHeight - card.clientHeight;
    let isDefault = true;
    // Base height is read live: it can change once the web fonts finish loading.
    const fitContent = () => {
      const baseH = inner.offsetHeight;
      if (isDefault) card.style.height = baseH + borderY + 'px';
      const cw = card.clientWidth, ch = card.clientHeight;
      if (!cw || !ch) return;
      const s = Math.min(cw / baseW, ch / baseH);
      const ox = (cw - baseW * s) / 2, oy = (ch - baseH * s) / 2;
      inner.style.transform = `translate(${ox}px, ${oy}px) scale(${s})`;
      card.style.setProperty('--reminder-scale', s.toFixed(3));
    };
    // After a size change, a moved card is pulled back inside the page if it now sticks out.
    const keepInside = () => { if (card.classList.contains('floating')) savePos(floatAt(parseFloat(card.style.left), parseFloat(card.style.top))); };
    function setDefaultSize() { isDefault = true; card.style.width = baseW + borderX + 'px'; fitContent(); }
    const applySize = (s) => { if (!s) return setDefaultSize(); isDefault = false; card.style.width = s.w + 'px'; card.style.height = s.h + 'px'; fitContent(); };
    const storeSize = () => {
      isDefault = false; if (!editing) return; const f = fit(); shared = { ...shared, w: Math.round(card.offsetWidth / f), h: Math.round(card.offsetHeight / f), bw: baseW, pw: Math.round(pad.clientWidth / f) }; persist(); };
    applySize(saved && saved.w > 0 && saved.h > 0 ? saved : null);
    const ro = new ResizeObserver(fitContent);
    ro.observe(card); ro.observe(inner);
    // Restore the saved spot again now that the saved size is applied (a wide default could have pushed it left).
    { const p = savedPos(); if (p) floatAt(p[0], p[1]); }
    // Resize from any side or corner. Left/top edges keep the opposite edge where it is.
    const MIN_W = 160, MIN_H = 60;
    let rs = null;
    q('[data-rz]').forEach((el) => {
      el.onpointerdown = (e) => {
        if (!e.isPrimary || e.button !== 0) return;
        e.preventDefault(); e.stopPropagation();
        const dir = el.dataset.rz;
        let r = card.getBoundingClientRect(), pr = pad.getBoundingClientRect();
        if (/[nw]/.test(dir) && !card.classList.contains('floating')) { floatAt(r.left - pr.left, r.top - pr.top); r = card.getBoundingClientRect(); pr = pad.getBoundingClientRect(); }
        rs = { id: e.pointerId, dir, sx: e.clientX, sy: e.clientY, x: r.left - pr.left, y: r.top - pr.top, w: r.width, h: r.height, el };
        el.setPointerCapture(e.pointerId);
        card.classList.add('resizing');
        isDefault = false;
      };
      el.onpointermove = (e) => {
        if (!rs || rs.id !== e.pointerId) return;
        const { dir } = rs, dx = e.clientX - rs.sx, dy = e.clientY - rs.sy, floating = card.classList.contains('floating');
        const cs = getComputedStyle(pad), inner = pad.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
        let { x, y, w, h } = rs;
        if (dir.includes('e')) w = Math.min(floating ? pad.clientWidth - x : inner, Math.max(MIN_W, rs.w + dx));
        if (dir.includes('w')) { x = Math.min(rs.x + rs.w - MIN_W, Math.max(0, rs.x + dx)); w = rs.x + rs.w - x; }
        card.style.width = Math.round(w) + 'px';
        if (dir.includes('s')) h = Math.max(MIN_H, Math.min(floating ? pad.clientHeight - y : 1200, rs.h + dy));
        else if (dir.includes('n')) { y = Math.min(rs.y + rs.h - MIN_H, Math.max(0, rs.y + dy)); h = rs.y + rs.h - y; }
        card.style.height = Math.round(h) + 'px';
        fitContent();
        if (floating) { card.style.left = Math.round(x) + 'px'; card.style.top = Math.round(y) + 'px'; }
      };
      el.onpointerup = el.onpointercancel = (e) => endResize(e);
      el.onclick = (e) => e.stopPropagation();
    });
    const endResize = (e) => {
      if (!rs || (e && rs.id !== e.pointerId)) return;
      rs = null; card.classList.remove('resizing');
      storeSize();
      if (card.classList.contains('floating')) savePos(floatAt(parseFloat(card.style.left), parseFloat(card.style.top)));
    };
    if (grip) grip.onkeydown = (e) => {
      const step = e.shiftKey ? 40 : 10, d = { ArrowRight: [step, 0], ArrowLeft: [-step, 0], ArrowDown: [0, step], ArrowUp: [0, -step] }[e.key];
      if (!d) return;
      e.preventDefault();
      const r = card.getBoundingClientRect();
      card.style.width = Math.min(pad.clientWidth, Math.max(MIN_W, r.width + d[0])) + 'px';
      card.style.height = Math.min(1200, Math.max(MIN_H, r.height + d[1])) + 'px';
      fitContent();
      storeSize();
    };
    // Text editing: typing saves shortly after you stop; adding/removing lines redraws the box.
    let textTimer = 0;
    const readText = () => {
      const t = card.querySelector('[data-edit-text="title"]'), b = card.querySelector('[data-edit-text="badge"]');
      shared = { ...shared, title: t.textContent.trim().slice(0, 80), badge: b ? b.textContent.trim().slice(0, 30) : '', lines: [...card.querySelectorAll('[data-edit-line]')].map((el) => el.textContent.trim().slice(0, 240)) };
    };
    const saveText = () => { clearTimeout(textTimer); textTimer = 0; readText(); persist(); };
    if (editing) {
      card.querySelectorAll('[contenteditable]').forEach((el) => {
        el.oninput = () => { clearTimeout(textTimer); document.documentElement.dataset.layoutSaving = '1'; textTimer = setTimeout(saveText, 500); };
        el.onblur = () => { if (textTimer) saveText(); };
        el.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); el.blur(); } };
      });
      card.querySelectorAll('[data-line-del]').forEach((b) => (b.onclick = () => { readText(); shared.lines.splice(+b.dataset.lineDel, 1); persist(); draw(); }));
      card.querySelector('[data-line-add]').onclick = () => {
        readText();
        if (shared.lines.length >= 8) return toast('Up to 8 lines of text');
        shared.lines.push('New line'); persist(); draw();
        const last = [...view.querySelectorAll('.reminder-card [data-edit-line]')].pop();
        if (last) { last.focus(); getSelection().selectAllChildren(last); }
      };
      card.querySelector('[data-reminder-text-reset]').onclick = () => { clearTimeout(textTimer); textTimer = 0; delete shared.title; delete shared.badge; delete shared.lines; persist(); draw(); toast('Text back to the original'); };
    }
    const doneBtn = view.querySelector('[data-reminder-done]');
    if (doneBtn) doneBtn.onclick = () => { if (textTimer) saveText(); try { sessionStorage.removeItem('piksnic-layout-edit'); } catch { /* ignore */ } history.replaceState(history.state, '', location.pathname); draw(); };
    const resetBtn = view.querySelector('[data-reminder-reset]');
    if (resetBtn) resetBtn.onclick = () => {
      applySize(null);
      keepInside();
      delete shared.w; delete shared.h; delete shared.bw; persist();
      toast('WhatsApp Reminders size reset');
    };
    q('[data-day]').forEach((b) => (b.onclick = () => { cal.sel = b.dataset.day; draw(); }));
    q('[data-pick]').forEach((b) => (b.onclick = () => { const d = parseDate(b.dataset.pick); move(d.getFullYear(), d.getMonth(), b.dataset.pick); }));
    q('[data-m]').forEach((b) => (b.onclick = () => move(cal.y, cal.m + +b.dataset.m)));
    q('[data-y]').forEach((b) => (b.onclick = () => move(cal.y + +b.dataset.y, cal.m)));
    view.querySelector('[data-month]').onchange = (e) => move(cal.y, +e.target.value);
    view.querySelector('[data-year]').onchange = (e) => move(+e.target.value, cal.m);
    view.querySelector('[data-today]').onclick = () => { const n = new Date(); move(n.getFullYear(), n.getMonth(), localToday()); };
    view.querySelector('[data-goto]').onchange = (e) => { const d = parseDate(e.target.value); if (d) move(d.getFullYear(), d.getMonth(), e.target.value); };
    q('[data-kind]').forEach((b) => (b.onclick = () => { const k = b.dataset.kind; if (cal.hide.has(k)) cal.hide.delete(k); else cal.hide.add(k); draw(); }));
    q('[data-add]').forEach((b) => (b.onclick = () => itemForm(o, { date: cal.sel })));
    q('[data-edit]').forEach((b) => (b.onclick = () => itemForm(o, o.items.find((i) => i.id === +b.dataset.edit))));
    q('[data-del]').forEach((b) => (b.onclick = async () => {
      if (!(await confirmBox('Delete this from your calendar?', 'Delete'))) return;
      await api('/calendar/' + b.dataset.del, { method: 'DELETE' }); toast('Deleted'); refresh();
    }));
    q('[data-done]').forEach((c) => (c.onchange = async () => {
      await api('/calendar/' + c.dataset.done, { method: 'PATCH', body: { done: c.checked } });
      toast(c.checked ? 'Reminder done' : 'Reminder reopened'); refresh();
    }));
  };
  draw();
}

// ---------- Projects: every shoot with its photos, client selections, editing progress and sharing ----------
let wTab = 'all', wQ = '', phW = '';
async function weddingsView(view) {
  const [o, photos] = await Promise.all([api('/overview'), api('/photos')]);
  const wById = Object.fromEntries(o.weddings.map((w) => [w.id, w]));
  const crewById = Object.fromEntries(o.crew.map((c) => [c.id, c]));
  const progress = (w) => {
    const ts = o.tasks.filter((x) => x.wedding_id === w.id), done = ts.filter((x) => x.status === 'done').length;
    return { n: ts.length, done, pct: ts.length ? Math.round((done * 100) / ts.length) : w.status === 'delivered' ? 100 : 0 };
  };
  const pickState = (w) => (w.picks_submitted_at ? `Sent ${fmtDate(w.picks_submitted_at.slice(0, 10))}`
    : w.pick_count ? 'Still choosing' : w.gallery_on ? 'Waiting for client' : 'Share the gallery first');
  const pbar = (p) => `<span class="pbar" title="${p.pct}% done"><i style="width:${p.pct}%"></i></span><small>${p.n ? `${p.done}/${p.n} tasks` : 'No tasks'}</small>`;
  if (!['all', 'picks'].includes(wTab)) wTab = 'all';
  const tabs = [['all', 'All projects', o.weddings.length], ['picks', 'Client picks', o.weddings.filter((w) => w.pick_count).length]];

  view.innerHTML = `<div class="pad projects-page">
    <div class="head-row"><h1 class="display">Projects</h1>
      <div class="btns"><button class="btn ghost" data-upload>Upload photos</button><button class="btn dark" data-new>+ New project</button></div></div>
    <nav class="seg" role="tablist">${tabs.map(([k, l, n]) => `<button role="tab" data-wt="${k}" class="${wTab === k ? 'on' : ''}" aria-selected="${wTab === k}">${l} <small>${n}</small></button>`).join('')}</nav>
    <div id="wbody"></div></div>`;
  view.querySelector('[data-new]').onclick = () => newWedding();
  view.querySelector('[data-upload]').onclick = () => uploadPhotos(o.weddings);
  view.querySelectorAll('[data-wt]').forEach((b) => (b.onclick = () => { wTab = b.dataset.wt; weddingsView(view); }));
  const body = view.querySelector('#wbody');

  const statusSel = (w) => `<select class="status-sel" data-status="${w.id}" aria-label="Status of ${esc(w.couple)}">${Object.entries(statusLabel).map(([k, l]) => `<option value="${k}" ${w.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  const wireStatus = (el) => el.querySelectorAll('[data-status]').forEach((s) => (s.onchange = async () => {
    await api('/weddings/' + s.dataset.status, { method: 'PATCH', body: { status: s.value } }); wById[s.dataset.status].status = s.value; toast('Status updated');
  }));

  if (wTab === 'all') {
    body.innerHTML = `<div class="toolbar"><input type="search" placeholder="Search name, type, city or client" class="search" aria-label="Search projects" value="${esc(wQ)}" /></div>
      <div id="wlist"></div>`;
    const list = body.querySelector('#wlist');
    const byW = {};
    photos.forEach((p) => (byW[p.wedding_id] ||= []).push(p));
    const clientLink = (w) => `${location.origin}/p/${w.gallery_token}\nHost access key: ${fmtKey(w.client_key)}`;
    const draw = () => {
      const rows = o.weddings.filter((w) => `${w.couple} ${w.kind} ${w.city} ${w.client_name}`.toLowerCase().includes(wQ));
      list.innerHTML = rows.length ? `<div class="pj-list">${rows.map((w) => {
        const ps = byW[w.id] || [], more = ps.length - 5;
        return `<article class="pj">
          <a class="pj-cover" href="/studio/weddings/${w.id}" data-link aria-label="Open ${esc(w.couple)}">${w.cover_photo_id || ps[0] ? `<img src="/api/photos/${w.cover_photo_id || ps[0].id}/thumb" alt="" loading="lazy" />` : `<span>${esc(initials(w.couple))}</span>`}</a>
          <div class="pj-body">
            <div class="pj-head"><a class="wcard" href="/studio/weddings/${w.id}" data-link><b>${esc(w.couple)}</b>
              <small>${esc([w.kind || 'Wedding', fmtRange(w.start_date, w.end_date), w.city].filter(Boolean).join(' · '))}</small></a></div>
            <div class="pj-stats">
              <a class="pj-stat" href="/studio/weddings/${w.id}/photos" data-link><span class="label">Photos</span>
                ${ps.length ? `<span class="pj-strip">${ps.slice(0, 5).map((p) => `<img src="${photoSrc(p, 'thumb')}" alt="" loading="lazy" />`).join('')}${more > 0 ? `<i>+${more}</i>` : ''}</span>` : '<b>None yet</b>'}</a>
              <a class="pj-stat" href="/studio/weddings/${w.id}/photos" data-link><span class="label">Client selections</span><b>${w.pick_count || 0} <em>${pickState(w)}</em></b></a>
            </div>
            <div class="pj-share">${w.gallery_on
              ? `<span class="pj-dot on">Gallery shared</span>
                <a class="btn sm wa" target="_blank" rel="noopener" href="${esc(waLink(w.client_phone, `Your photos from ${session.studio?.name || 'us'} are ready: ${clientLink(w)}`))}">WhatsApp</a>
                <a class="btn sm ghost" href="/p/${w.gallery_token}" target="_blank" rel="noopener">Open gallery</a>`
              : `<span class="pj-dot">Not shared</span>${ps.length ? `<button class="btn sm ghost" data-sharenow="${w.id}">Share gallery</button>` : `<a class="btn sm ghost" href="/studio/weddings/${w.id}/photos" data-link>Upload photos</a>`}`}
              ${ps.length ? `<button class="btn sm ghost" data-genkey="client" data-w="${w.id}">Copy host link + key</button><button class="btn sm ghost" data-genkey="guest" data-w="${w.id}">Copy guest link + key</button>` : ''}
              <a class="link small" href="/studio/weddings/${w.id}/gallery" data-link>Gallery design</a></div>
          </div></article>`;
      }).join('')}</div>` : `<p class="muted">${o.weddings.length ? 'No projects match.' : 'No projects yet. Add your first one.'}</p>`;
      list.querySelectorAll('[data-genkey]').forEach((b) => (b.onclick = async () => {
        const w = wById[b.dataset.w], host = b.dataset.genkey === 'client';
        const r = await api(`/weddings/${w.id}/keys`, { method: 'POST', body: { role: b.dataset.genkey } });
        if (host) w.client_key = r.key; else w.guest_key = r.key;
        w.gallery_on = 1; draw();
        showKey(w, host, r.key);
      }));
      list.querySelectorAll('[data-sharenow]').forEach((b) => (b.onclick = async () => {
        const w = wById[b.dataset.sharenow];
        await api('/weddings/' + w.id, { method: 'PATCH', body: { gallery_on: true } });
        w.gallery_on = 1; draw(); copyText(clientLink(w)); toast('Gallery shared. Client link copied');
      }));
    };
    body.querySelector('.search').addEventListener('input', (e) => { wQ = e.target.value.toLowerCase().trim(); draw(); });
    draw();
  }

  if (wTab === 'picks') {
    const ws = [...o.weddings].sort((a, b) => (b.picks_submitted_at ? 2 : b.pick_count ? 1 : 0) - (a.picks_submitted_at ? 2 : a.pick_count ? 1 : 0));
    body.innerHTML = ws.length ? `<ul class="pk-list">${ws.map((w) => {
      const picked = photos.filter((p) => p.wedding_id === w.id && p.picked);
      return `<li class="pk"><div class="pk-head"><span class="grow"><b>${esc(w.couple)}</b><small>${pickState(w)}</small></span>
          ${w.picks_submitted_at ? '<span class="badge done">Ready to edit</span>' : w.pick_count ? '<span class="badge doing">Choosing</span>' : ''}
          <a class="btn sm ghost" href="/studio/weddings/${w.id}/photos" data-link>Open photos</a></div>
        ${picked.length ? `<div class="pk-strip">${picked.slice(0, 10).map((p) => `<img src="${photoSrc(p, 'thumb')}" alt="" loading="lazy" />`).join('')}${picked.length > 10 ? `<span>+${picked.length - 10}</span>` : ''}</div>` : ''}</li>`;
    }).join('')}</ul>` : '<p class="muted">No projects yet.</p>';
  }

  if (wTab === 'editing') {
    const active = o.weddings.filter((w) => w.status !== 'delivered' || o.tasks.some((x) => x.wedding_id === w.id && x.status !== 'done'));
    const cols = [['todo', 'To do'], ['doing', 'In progress'], ['done', 'Done']];
    const ts = o.tasks.filter((x) => !phW || String(x.wedding_id) === phW);
    body.innerHTML = `<div class="ed-prog">${active.map((w) => `<div class="ed-row"><a href="/studio/weddings/${w.id}/tasks" data-link><b>${esc(w.couple)}</b></a>${statusSel(w)}<span class="wt-prog">${pbar(progress(w))}</span></div>`).join('') || '<p class="muted">Nothing in progress.</p>'}</div>
      <div class="toolbar"><select data-ew aria-label="Wedding"><option value="">All projects</option>${o.weddings.map((w) => `<option value="${w.id}" ${String(w.id) === phW ? 'selected' : ''}>${esc(w.couple)}</option>`).join('')}</select>
        <button class="btn dark sm" data-addtask>+ Add task</button></div>
      <div class="board">${cols.map(([k, l]) => {
        const list = ts.filter((x) => x.status === k);
        return `<section class="bcol"><p class="label">${l} · ${list.length}</p>${list.map((x) => `<div class="tk">
          <b>${esc(x.title)}</b><small>${esc([wById[x.wedding_id]?.couple, crewById[x.crew_id]?.name, x.due_date && 'due ' + fmtDate(x.due_date)].filter(Boolean).join(' · '))}</small>
          <select data-ts="${x.id}" aria-label="Task status">${cols.map(([v, n]) => `<option value="${v}" ${v === x.status ? 'selected' : ''}>${n}</option>`).join('')}</select></div>`).join('') || '<p class="muted small">Nothing here.</p>'}</section>`;
      }).join('')}</div>`;
    wireStatus(body);
    body.querySelector('[data-ew]').onchange = (e) => { phW = e.target.value; weddingsView(view); };
    body.querySelectorAll('[data-ts]').forEach((s) => (s.onchange = async () => {
      await api('/tasks/' + s.dataset.ts, { method: 'PATCH', body: { status: s.value } }); toast('Task updated'); weddingsView(view);
    }));
    body.querySelector('[data-addtask]').onclick = () => {
      if (!o.weddings.length) return toast('Add a project first');
      modal({
        title: 'New editing task',
        html: `<label class="field"><span>Project</span><select name="wid">${o.weddings.map((w) => `<option value="${w.id}" ${String(w.id) === phW ? 'selected' : ''}>${esc(w.couple)}</option>`).join('')}</select></label>
          ${field('Task', 'title', { required: true, placeholder: 'e.g. Colour-correct the main day' })}
          <div class="grid2"><label class="field"><span>Who</span><select name="crew_id"><option value="">Nobody yet</option>${o.crew.filter((c) => c.active !== 0).map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></label>
          ${field('Due', 'due_date', { type: 'date' })}</div>`,
        onSubmit: async (d) => {
          if (!d.title?.trim()) throw new Error('Please describe the task');
          await api(`/weddings/${d.wid}/tasks`, { method: 'POST', body: d }); toast('Task added'); weddingsView(view);
        },
      });
    };
  }
}

// ---------- One project ----------
const TABS = [['overview', 'Overview'], ['photos', 'Photos'], ['videos', 'Videos'], ['live', 'Live'], ['gallery', 'Gallery'], ['tasks', 'Tasks'], ['guests', 'Guests']];
const liveTab = async (el, d) => (await import('./live-upload.js')).liveTab(el, d);

async function weddingView(view, id, tab) {
  const d = await api('/weddings/' + id);
  const w = d.wedding;
  view.innerHTML = `<div class="pad">
    <a href="/studio/weddings" data-link class="back">‹ All projects</a>
    <div class="head-row"><div><h1 class="display">${esc(w.couple)}</h1>
      <p class="muted">${esc(w.kind || 'Wedding')} · ${fmtRange(w.start_date, w.end_date)}${w.venue ? ' · ' + esc(w.venue) : ''}${w.city ? ', ' + esc(w.city) : ''}</p></div>
      <div class="btns"><select class="status-sel" aria-label="Project status">${Object.entries(statusLabel).map(([k, l]) => `<option value="${k}" ${w.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <button class="btn ghost sm" data-edit>Edit</button></div></div>
    <nav class="tabs">${TABS.map(([k, l]) => `<a href="/studio/weddings/${id}/${k}" data-link class="${tab === k ? 'on' : ''}">${l}${k === 'photos' ? ` <small>${d.photos.length}</small>` : ''}</a>`).join('')}</nav>
    <div id="tab"></div></div>`;
  view.querySelector('[data-edit]').onclick = () => editWedding(w);
  view.querySelector('.status-sel').onchange = async (e) => { await api('/weddings/' + id, { method: 'PATCH', body: { status: e.target.value } }); toast('Status updated'); };
  const el = view.querySelector('#tab');
  const fn = { overview: overviewTab, photos: photosTab, videos: videoTab, live: liveTab, gallery: galleryTab, tasks: tasksTab, guests: guestsTab }[tab] || overviewTab;
  await fn(el, d);
}

// The new key with its shareable link, to copy or send.
function showKey(w, host, key) {
  const link = `${location.origin}/p/${w.gallery_token}`, k = fmtKey(key);
  const msg = `${host ? 'Your photos' : 'Photos'} from ${w.couple}: ${link}\n${host ? 'Host' : 'Guest'} access key: ${k}`;
  modal({
    title: host ? 'Host key' : 'Guest key',
    html: `<p class="muted">${host ? 'For the client or host. They open the link, choose “Client or host” and enter this key.' : 'For guests. They open the link, choose “Guest” and enter this key.'} It works only as a ${host ? 'host' : 'guest'} key.</p>
      <p class="label">Access key</p><div class="linkbox"><input readonly value="${esc(k)}" aria-label="Access key" data-keyval /><button type="button" class="btn sm ghost" data-c="${esc(k)}">Copy key</button></div>
      <p class="label">Shareable link</p><div class="linkbox"><input readonly value="${esc(link)}" aria-label="Shareable link" /><button type="button" class="btn sm ghost" data-c="${esc(link)}">Copy link</button></div>
      <div class="btns"><button type="button" class="btn sm dark" data-c="${esc(msg)}">Copy link + key</button>
      <a class="btn sm wa" target="_blank" rel="noopener" href="${esc(host ? waLink(w.client_phone, msg) : 'https://wa.me/?text=' + encodeURIComponent(msg))}">WhatsApp</a></div>`,
    onOpen: (d) => d.querySelectorAll('[data-c]').forEach((b) => (b.onclick = () => copyText(b.dataset.c))),
  });
}

// Access keys are shown in groups of four (7KQ2-M9XA-4HPD); typing them with or without dashes works.
const fmtKey = (k) => (k || '').match(/.{1,4}/g)?.join('-') || '';

async function overviewTab(el, d) {
  const w = d.wedding;
  // One shared link; who gets in depends on the key: host key for the client/host, guest key for guests.
  const gallery = `${location.origin}/p/${w.gallery_token}`;
  const guestUrl = gallery;
  const hostMsg = `${gallery}\nHost access key: ${fmtKey(w.client_key)}`, guestMsg = `${gallery}\nGuest access key: ${fmtKey(w.guest_key)}`;
  const picks = d.photos.filter((p) => p.picked).length;
  const qr = await QRCode.toDataURL(guestUrl, { margin: 1, width: 360, color: { dark: '#141414', light: '#ffffff' } });
  el.innerHTML = `
  <div class="stats">
    <div><b>${d.photos.length}</b><span>Photos</span></div>
    <div><b>${picks}</b><span>Client's favourites${w.picks_submitted_at ? ' (sent)' : ''}</span></div>
    <div><b>${d.guests.guests}</b><span>Guests found photos</span></div>
  </div>
  <div class="cards2">
    <section class="card">
      <h3>Client gallery</h3>
      ${w.gallery_on ? `<p class="muted">Send this link to ${esc(w.client_name || 'your client')}. They open it, choose Client or host and enter the host key. They see only the photo gallery. Manage keys in the Gallery tab.</p>
          <div class="linkbox"><input readonly value="${esc(gallery)}" aria-label="Gallery link" /><button class="btn sm ghost" data-copy="${esc(gallery)}">Copy</button></div>
          <p class="code">Host key <b>${esc(fmtKey(w.client_key))}</b> <button class="link" data-copy="${esc(fmtKey(w.client_key))}">Copy</button></p>
          <div class="btns"><a class="btn sm wa" target="_blank" rel="noopener" href="${esc(waLink(w.client_phone, `Your photos from ${session.studio?.name || 'us'} are ready: ${hostMsg}`))}">Send on WhatsApp</a>
          <a class="btn sm ghost" href="/p/${w.gallery_token}" target="_blank" rel="noopener">Open gallery</a></div>`
        : `<p class="muted">The gallery is not shared yet. Choose the banner and name, then turn on sharing.</p>
          <a class="btn sm dark" href="/studio/weddings/${w.id}/gallery" data-link>Set up the gallery</a>`}
      ${w.picks_submitted_at ? `<p class="note">The client sent ${picks} favourites on ${fmtDate(w.picks_submitted_at.slice(0, 10))}. <a class="link" href="/studio/weddings/${w.id}/photos" data-link>See them</a> · <button class="link" data-reopen>Let them change</button></p>` : ''}
    </section>
    <section class="card qr-card">
      <h3>Guest photo finder</h3>
      <p class="muted">Print this QR code for the venue, or share the link. Guests open it, choose Guest and enter the guest key${w.cloud_pack && w.guest_uploads ? ', then find their photos with a selfie or add their own' : ''}.</p>
      <div class="qr-row"><img src="${qr}" alt="QR code for guests" width="150" height="150" />
        <div><p class="code">Guest key <b>${esc(fmtKey(w.guest_key))}</b></p>
          <div class="btns col"><button class="btn sm ghost" data-copy="${esc(guestMsg)}">Copy link + key</button>
          <a class="btn sm ghost" href="${qr}" download="guest-qr-${esc(w.gallery_token.slice(0, 6))}.png">Download QR</a>
          <a class="btn sm wa" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(`Photos from ${w.couple}: ${guestMsg}`)}">Share on WhatsApp</a></div></div></div>
    </section>
  </div>
  <div data-event-package></div>
  <p class="small"><button class="link danger-link" data-del>Delete this project</button></p>`;
  if (w.cloud_pack) await cloudPanel(el.querySelector('[data-event-package]'), w.id);
  else await photographerPackage(el.querySelector('[data-event-package]'), w.id);
  el.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () => copyText(b.dataset.copy)));
  el.querySelector('[data-reopen]')?.addEventListener('click', async () => { await api(`/weddings/${w.id}/reopen-picks`, { method: 'POST' }); toast('The client can change their favourites again'); refresh(); });
  el.querySelector('[data-del]').addEventListener('click', async () => {
    if (!(await confirmBox(`Delete ${w.couple} with all its photos and guests? Its photos can be restored by piksnic support for 30 days.`, 'Delete project'))) return;
    await api('/weddings/' + w.id, { method: 'DELETE' }); toast('Wedding deleted'); go('/studio/weddings');
  });
}

const SAMPLE_PHOTOS = ['couple', 'bride-portrait', 'bride-sisters', 'haldi-face', 'haldi-family', 'haldi-joy', 'haldi-dance', 'mehndi-pair', 'mehndi-hand', 'bride-veil', 'bride-red', 'pheras', 'couple-hands', 'bride-flowers', 'ritual', 'decor'];

async function photosTab(el, d) {
  const w = d.wedding;
  const evName = Object.fromEntries(d.events.map((e) => [e.id, e.name]));
  let filter = 'all', selecting = false;
  const sel = new Set();
  el.innerHTML = `
  <div class="upload-box">
    <div><b>Upload photos</b><p class="small muted">Drop photos or a whole folder here: JPG, PNG, WebP or HEIC/HEIF. Photos are compressed to sharp 4K copies on your computer and uploaded many at a time; originals are kept for downloads. Photos already in this project are skipped. Faces are found in the background so guests can search with a selfie.${d.uploads ? ` <span class="upl-left">${uploadsLeftText(d.uploads)}</span>` : ''}</p></div>
    <select class="upl-ev" aria-label="Section" ${d.events.length ? '' : 'hidden'}>${d.events.length ? '' : '<option value="">No section</option>'}${d.events.map((e) => `<option value="${e.id}">${esc(e.name)}</option>`).join('')}</select>
    <label class="btn ghost" tabindex="0" role="button">Choose folder<input type="file" webkitdirectory multiple hidden class="upl upl-dir" /></label>
    <label class="btn dark" tabindex="0" role="button">Choose photos<input type="file" accept=".jpg,.jpeg,.png,.webp,.heic,.heif,image/jpeg,image/png,image/webp,image/heic,image/heif" multiple hidden class="upl" /></label>
    ${!d.photos.length && location.search.includes('samples') ? '<button class="btn ghost" data-sample>Add sample photos</button>' : ''}
  </div>
  <p class="note upl-resume" hidden></p>
  <div class="progress" hidden><div class="bar"><i></i></div><p role="status" aria-live="polite"></p><p class="upl-detail"></p><div class="row-btns upl-actions"></div></div>
  ${d.photos.length ? '<p class="small muted">Missing selfie search results? <button class="btn sm ghost" data-scan-faces>Re-scan faces</button> Scans this project’s photos again without using upload credits.</p>' : ''}
  <div class="toolbar">
    <div class="chips"><button class="chip-btn on" data-f="all">All ${d.photos.length}</button>
      <button class="chip-btn" data-f="picked">Client's favourites ${d.photos.filter((p) => p.picked).length}</button>
      ${d.events.map((e) => `<button class="chip-btn" data-f="${e.id}">${esc(e.name)} ${d.photos.filter((p) => p.event_id === e.id).length}</button>`).join('')}</div>
    <div class="row-btns">${d.photos.some((p) => p.picked) ? '<button class="btn sm dark" data-dlpicks>Download favourites</button><button class="btn sm ghost" data-picklist>Download picks list</button>' : ''}
    ${d.photos.length ? '<span class="small muted sel-tip">Drag across photos to select</span><button class="btn sm ghost" data-select>Select</button>' : ''}
    <button class="btn sm ghost" data-trash>Recently deleted</button></div>
  </div>
  <div class="selbar" hidden role="region" aria-label="Selected photos">
    <b data-selcount>0 selected</b>
    <button class="btn sm ghost" data-selall>Select all</button>
    <button class="btn sm ghost" data-selnone>Clear</button>
    <button class="btn sm ghost" data-seldl disabled>Download</button>
    <button class="btn sm danger" data-seldel disabled>Delete</button>
    <button class="btn sm ghost" data-seldone>Done</button>
  </div>
  <div id="grid"></div>`;
  const grid = el.querySelector('#grid'), selbar = el.querySelector('.selbar');
  const syncSel = () => {
    grid.classList.toggle('selecting', selecting);
    grid.querySelectorAll('.ph').forEach((f) => {
      const on = sel.has(+f.dataset.id); f.classList.toggle('sel', on);
      f.querySelector('.ph-check')?.setAttribute('aria-pressed', on);
    });
    selbar.hidden = !selecting;
    el.querySelector('[data-selcount]').textContent = `${sel.size} selected`;
    el.querySelector('[data-seldel]').disabled = !sel.size;
    const dlb = el.querySelector('[data-seldl]'); if (!dlb.dataset.busy) { dlb.disabled = !sel.size; dlb.textContent = sel.size ? `Download ${sel.size}` : 'Download'; }
    el.querySelector('[data-seldel]').textContent = sel.size ? `Delete ${sel.size}` : 'Delete';
    const sb = el.querySelector('[data-select]'); if (sb) sb.hidden = selecting;
  };
  const toggle = (id) => { sel.has(id) ? sel.delete(id) : sel.add(id); selecting = true; syncSel(); };
  // Drag to select (mouse or pen): a box drawn from where the press started; every photo it touches is added.
  // A press that moves less than 6 px stays a normal click (open the photo, or toggle it while selecting).
  let drag = null;
  const dragTo = (x, y) => {
    const sx = drag.x - scrollX, sy = drag.y - scrollY;
    const l = Math.min(sx, x), t = Math.min(sy, y), r = Math.max(sx, x), b = Math.max(sy, y);
    Object.assign(drag.box.style, { left: l + 'px', top: t + 'px', width: r - l + 'px', height: b - t + 'px' });
    sel.clear(); drag.base.forEach((id) => sel.add(id));
    grid.querySelectorAll('.ph').forEach((f) => {
      const q = f.getBoundingClientRect();
      if (q.right > l && q.left < r && q.bottom > t && q.top < b) sel.add(+f.dataset.id);
    });
    syncSel();
  };
  const scrollLoop = () => {
    if (!drag?.box) return;
    const edge = 48, y = drag.cy, v = y < edge ? -(edge - y) / 2 : y > innerHeight - edge ? (y - innerHeight + edge) / 2 : 0;
    if (v) { scrollBy(0, v); dragTo(drag.cx, drag.cy); }
    drag.raf = requestAnimationFrame(scrollLoop);
  };
  grid.addEventListener('dragstart', (e) => e.preventDefault());
  grid.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch' || e.button !== 0 || e.target.closest('.ph-check') || !grid.querySelector('.ph')) return;
    drag = { x: e.clientX + scrollX, y: e.clientY + scrollY, cx: e.clientX, cy: e.clientY, base: new Set(sel), box: null, id: e.pointerId };
    addEventListener('pointermove', moveDrag); addEventListener('pointerup', endDrag); addEventListener('pointercancel', endDrag);
  });
  const eatClick = (c) => { c.stopPropagation(); c.preventDefault(); };
  function moveDrag(e) {
    if (!drag || e.pointerId !== drag.id) return;
    drag.cx = e.clientX; drag.cy = e.clientY;
    if (!drag.box) {
      if (Math.hypot(e.clientX + scrollX - drag.x, e.clientY + scrollY - drag.y) < 6) return;
      if (!grid.isConnected) { drag = null; return; }
      drag.box = document.documentElement.appendChild(Object.assign(document.createElement('div'), { className: 'selbox' }));
      selecting = true; document.body.classList.add('drag-selecting'); getSelection()?.removeAllRanges();
      drag.raf = requestAnimationFrame(scrollLoop);
    }
    e.preventDefault(); dragTo(e.clientX, e.clientY);
  }
  function endDrag() {
    removeEventListener('pointermove', moveDrag); removeEventListener('pointerup', endDrag); removeEventListener('pointercancel', endDrag);
    if (!drag) return;
    if (drag.box) {
      drag.box.remove(); cancelAnimationFrame(drag.raf); document.body.classList.remove('drag-selecting');
      // The click that follows a drag must not open or toggle a photo.
      addEventListener('click', eatClick, true);
      setTimeout(() => removeEventListener('click', eatClick, true), 0);
    }
    drag = null;
  }
  const shown = () => d.photos.filter((p) => filter === 'all' || (filter === 'picked' ? p.picked : p.event_id === +filter));
  const draw = () => {
    const ps = shown();
    grid.innerHTML = ps.length ? gridHtml(ps, photoSrc, (p) => `
      ${p.picked ? '<span class="heart on" title="Couple picked this">♥</span>' : ''}
      ${p.id === w.cover_photo_id ? '<span class="ph-tag">Cover</span>' : ''}
      <span class="ph-info">${p.face_count} face${p.face_count === 1 ? '' : 's'}${p.event_id ? ' · ' + esc(evName[p.event_id] || '') : ''}</span>
      <button type="button" class="ph-check" data-check="${p.id}" aria-label="Select photo ${esc(p.filename || p.id)}" aria-pressed="false"></button>`)
      : `<p class="muted">${d.photos.length ? 'No photos here.' : 'No photos yet. Upload the first ones above.'}</p>`;
    grid.querySelectorAll('[data-check]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); toggle(+b.dataset.check); }));
    syncSel();
    grid.querySelectorAll('[data-open]').forEach((img) => img.addEventListener('click', () => {
      if (selecting) return toggle(+img.closest('.ph').dataset.id);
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
  el.querySelector('[data-select]')?.addEventListener('click', () => { selecting = true; syncSel(); });
  el.querySelector('[data-selall]').addEventListener('click', () => { shown().forEach((p) => sel.add(p.id)); syncSel(); });
  el.querySelector('[data-selnone]').addEventListener('click', () => { sel.clear(); syncSel(); });
  el.querySelector('[data-seldone]').addEventListener('click', () => { sel.clear(); selecting = false; syncSel(); });
  el.querySelector('[data-seldel]').addEventListener('click', async (e) => {
    const b = e.currentTarget, ids = [...sel], n = ids.length; if (!n) return;
    if (!(await confirmBox(`Delete ${n} photo${n === 1 ? '' : 's'}? ${n === 1 ? 'It is' : 'They are'} removed from this project, its gallery and your storage. You can restore ${n === 1 ? 'it' : 'them'} from “Recently deleted” for 30 days.`, `Delete ${n}`))) return;
    const release = holdUpdates(); b.disabled = true; b.textContent = 'Deleting…';
    let done = 0;
    try {
      for (let i = 0; i < ids.length; i += 500) done += (await api(`/weddings/${w.id}/photos/delete`, { method: 'POST', body: { ids: ids.slice(i, i + 500) } })).deleted;
      toast(`${done} photo${done === 1 ? '' : 's'} deleted`);
    } catch (ex) { toast(done ? `${done} deleted. ${ex.message}` : ex.message, 'bad'); }
    finally { release(); refresh(); }
  });
  // Deleted photos stay restorable for 30 days.
  el.querySelector('[data-trash]')?.addEventListener('click', async () => {
    let items;
    try { items = await api(`/weddings/${w.id}/trash`); } catch (ex) { return toast(ex.message, 'bad'); }
    modal({
      title: 'Recently deleted', wide: true, submitLabel: 'Restore selected',
      html: items.length
        ? `<p class="small muted">Photos deleted in the last 30 days. Choose the ones to put back into this project.</p>
           <label class="trash-all"><input type="checkbox" data-trash-all /> Select all ${items.length}</label>
           <ul class="trash-list">${items.map((t) => `<li><label><input type="checkbox" name="t${t.id}" value="${t.id}" /> <span>${esc(t.filename || 'Photo ' + t.photo_id)}</span><span class="small muted">removed for good on ${esc(t.purge_on)}</span></label></li>`).join('')}</ul>`
        : '<p class="lead">Nothing here. Photos you delete can be restored here for 30 days.</p>',
      onSubmit: items.length ? async (data) => {
        const ids = Object.values(data).map(Number).filter(Boolean);
        if (!ids.length) throw new Error('Choose at least one photo.');
        let restored = 0;
        for (let i = 0; i < ids.length; i += 90) restored += (await api(`/weddings/${w.id}/trash/restore`, { method: 'POST', body: { ids: ids.slice(i, i + 90) } })).restored;
        toast(`${restored} photo${restored === 1 ? '' : 's'} restored`);
        refresh();
      } : null,
      onOpen: (dlg) => dlg.querySelector('[data-trash-all]')?.addEventListener('change', (e) => dlg.querySelectorAll('.trash-list input').forEach((c) => { c.checked = e.target.checked; })),
    });
  });
  // Original files, named as uploaded, in ZIPs of up to 50 photos (keeps each ZIP under 2 GB and browser memory in check).
  const downloadPhotos = async (ps, label, b) => {
    if (!ps.length || b.dataset.busy) return;
    const per = 50, parts = Math.ceil(ps.length / per), idle = b.textContent;
    const base = `${(w.couple || 'project').replace(/\W+/g, '-').replace(/^-|-$/g, '') || 'project'}-${label}`;
    b.dataset.busy = '1'; b.disabled = true;
    try {
      for (let k = 0; k < parts; k++) {
        const chunk = ps.slice(k * per, (k + 1) * per), before = k * per;
        await downloadAll(chunk.map((p) => `/api/photos/${p.id}/full?download=1`),
          (n) => { b.textContent = `Downloading ${before + n}/${ps.length}`; },
          parts > 1 ? `${base}-part-${k + 1}-of-${parts}` : base, null, chunk.map((p) => p.filename));
      }
      toast(`${ps.length} photo${ps.length === 1 ? '' : 's'} downloaded${parts > 1 ? ` in ${parts} ZIP files` : ''}`);
    } catch (ex) { toast(ex.message, 'bad'); }
    finally { delete b.dataset.busy; b.textContent = idle; syncSel(); b.disabled = b.dataset.seldl !== undefined ? !sel.size : false; }
  };
  el.querySelector('[data-dlpicks]')?.addEventListener('click', (e) => downloadPhotos(d.photos.filter((p) => p.picked), 'favourites', e.currentTarget));
  el.querySelector('[data-seldl]').addEventListener('click', (e) => downloadPhotos(d.photos.filter((p) => sel.has(p.id)), 'selected', e.currentTarget));
  el.querySelector('[data-picklist]')?.addEventListener('click', () => {
    const rows = [['photo_id', 'file_name', 'function'], ...d.photos.filter((p) => p.picked).map((p) => [p.id, p.filename, evName[p.event_id] || ''])];
    const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `${w.couple.replace(/\W+/g, '-')}-picks.csv`; a.click();
  });

  // High-speed upload (src/app/uploader.js): keeps running while you switch tabs; this panel re-attaches to it.
  const upl = await import('../uploader.js');
  const prog = el.querySelector('.progress');
  const n = (x) => x.toLocaleString('en-IN');
  const dur = (s) => (s >= 60 ? `${Math.floor(s / 60)} min ${Math.round(s % 60)} s` : `${Math.max(1, Math.round(s))} s`);
  const drawUpload = (up) => {
    if (!el.isConnected) return;
    const t = up.stats(), f = upl.faceStatus(), handled = t.done + t.duplicates + t.failed;
    prog.hidden = false;
    prog.querySelector('i').style.width = `${t.total ? (handled / t.total) * 100 : 0}%`;
    const parts = [];
    if (t.remaining) parts.push(up.stopped ? up.stopped : up.paused ? `Paused · ${n(handled)} of ${n(t.total)} done` : `Uploading ${n(handled)} of ${n(t.total)}`);
    else parts.push(t.done || !t.duplicates ? `${n(t.done)} photo${t.done === 1 ? '' : 's'} uploaded in ${dur(t.seconds)}` : 'Nothing new to upload');
    if (t.duplicates) parts.push(`${n(t.duplicates)} already here, skipped`);
    if (t.failed) parts.push(`${n(t.failed)} failed`);
    if (t.retrying && t.remaining) parts.push(`${n(t.retrying)} retrying`);
    if (navigator.onLine === false) parts.push('waiting for internet');
    if (t.remaining && t.mbps > 0.05) parts.push(`${t.mbps.toFixed(1)} MB/s`);
    if (t.eta) parts.push(`about ${dur(t.eta)} left`);
    prog.querySelector('p').textContent = parts.join(' · ');
    const more = [];
    if (t.originalsLeft) more.push(`Saving originals for downloads: ${n(t.originalsDone)} done, ${n(t.originalsLeft)} to go`);
    else if (t.originalsDone) more.push(`${n(t.originalsDone)} originals saved`);
    if (f.waiting) more.push(`Finding faces in the background: ${n(f.waiting)} to go`);
    else if (t.facesDone) more.push('Faces found');
    prog.querySelector('.upl-detail').textContent = more.join(' · ');
    const busy = up.busy();
    prog.querySelector('.upl-actions').innerHTML = (busy ? `<button class="btn sm ghost" data-up="${up.paused ? 'resume' : 'pause'}">${up.paused ? 'Resume' : 'Pause'}</button><button class="btn sm ghost" data-up="cancel">Cancel</button>` : '')
      + (t.failed ? `<button class="btn sm ghost" data-up="retry">Retry ${n(t.failed)} failed</button>` : '');
    // The grid shows the new photos once the display copies are in (originals and faces keep going).
    if (!t.remaining && up.shown !== t.done + t.duplicates) { up.shown = t.done + t.duplicates; if (!up.refreshed && t.done) { up.refreshed = true; setTimeout(refresh, 400); } }
    if (busy && !up.release) up.release = holdUpdates();
    if (!busy && !f.waiting && up.release) { up.release(); up.release = null; }
  };
  let live = upl.currentUploader(w.id);
  const attach = (up) => { live = up; up.listener = () => drawUpload(up); drawUpload(up); };
  if (live) attach(live);
  const offFaces = upl.onFaces(() => { if (!el.isConnected) return offFaces(); if (live) drawUpload(live); });
  prog.querySelector('.upl-actions').addEventListener('click', (e) => {
    const a = e.target.closest('[data-up]')?.dataset.up; if (!a || !live) return;
    if (a === 'pause') live.pause(); else if (a === 'resume') live.resume(); else if (a === 'retry') live.retryFailed();
    else if (a === 'cancel') { live.cancel(); toast('Upload cancelled. Photos already uploaded stay in the project.'); }
  });
  const upload = (files) => {
    files = files.filter((f) => /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name || '') || /^image\//.test((f.file || f).type || ''));
    if (!files.length) return toast('No photos found there. Choose JPG, PNG, WebP or HEIC photos.', 'bad');
    upl.forgetInterrupted(w.id);
    el.querySelector('.upl-resume').hidden = true;
    const up = upl.uploaderFor(w.id, { onChange: (s) => s.listener?.() });
    up.refreshed = false;
    up.add(files, { eventId: el.querySelector('.upl-ev').value });
    attach(up);
  };
  const was = upl.interruptedUpload(w.id);
  if (was) {
    const box = el.querySelector('.upl-resume');
    box.hidden = false;
    box.innerHTML = `An upload here stopped before it finished (${n(was.done)} of ${n(was.total)} photos done). Choose the same photos again to finish it: photos already uploaded are skipped and only the rest are sent. <button class="btn sm ghost" data-forget>Dismiss</button>`;
    box.querySelector('[data-forget]').onclick = () => { upl.forgetInterrupted(w.id); box.hidden = true; };
  }
  // Photos whose faces were not found yet (closed tab, camera uploads) are scanned quietly while this tab is open.
  const pendingFaces = d.photos.filter((p) => p.faces_pending).map((p) => ({ id: p.id, source: null }));
  if (pendingFaces.length && !live?.busy()) upl.queueFaces(pendingFaces);
  const box = el.querySelector('.upload-box');
  box.addEventListener('dragover', (e) => { e.preventDefault(); box.classList.add('drag'); });
  box.addEventListener('dragleave', () => box.classList.remove('drag'));
  box.addEventListener('drop', async (e) => {
    e.preventDefault(); box.classList.remove('drag');
    const files = [], entries = [...e.dataTransfer.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
    const walk = async (en, depth = 0) => {
      if (en.isFile) files.push(await new Promise((res, rej) => en.file(res, rej)));
      else if (en.isDirectory && depth < 5) {
        const r = en.createReader();
        for (let batch; (batch = await new Promise((res, rej) => r.readEntries(res, rej))).length;) for (const x of batch) await walk(x, depth + 1);
      }
    };
    if (entries.length) for (const en of entries) await walk(en); else files.push(...e.dataTransfer.files);
    upload(files);
  });
  el.querySelector('[data-scan-faces]')?.addEventListener('click', async (e) => {
    const button = e.currentTarget, release = holdUpdates(); button.disabled = true;
    const prog = el.querySelector('.progress'), text = prog.querySelector('p'), bar = prog.querySelector('i'); prog.hidden = false;
    let scanned = 0, faces = 0, failed = 0;
    try {
      const { loadFaces, photoDescriptors } = await import('../faces.js');
      text.textContent = 'Loading face recognition…'; await loadFaces();
      for (const p of d.photos) {
        text.textContent = `Scanning ${scanned + failed + 1} of ${d.photos.length} · ${p.filename}`;
        try {
          const r = await fetch(`/api/photos/${p.id}/full`); if (!r.ok) throw new Error('Photo could not be loaded');
          const codes = await photoDescriptors(await r.blob());
          await api(`/photos/${p.id}/faces`, { method: 'POST', body: { faces: codes } }); scanned++; faces += codes.length;
        } catch { failed++; }
        bar.style.width = `${(scanned + failed) / d.photos.length * 100}%`;
      }
      toast(`${scanned} photos scanned · ${faces} faces found${failed ? ` · ${failed} failed; try again` : ''}`, failed ? 'bad' : undefined);
      refresh();
    } catch (ex) { text.textContent = ex.message; toast(ex.message, 'bad'); }
    finally { button.disabled = false; release(); }
  });
  el.querySelectorAll('.upload-box label').forEach((l) => l.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); l.querySelector('input').click(); }
  }));
  el.querySelectorAll('.upl').forEach((i) => i.addEventListener('change', (e) => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) upload(fs); }));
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

// ---------- Gallery: what the couple, guests and anyone with the link see ----------
const GOPTS = [
  ['gallery_layout', 'Layout', LAYOUTS],
  ['gallery_cover', 'Cover', [['inset', 'Inset'], ['full', 'Full screen'], ['split', 'Split'], ['none', 'No cover']]],
  ['gallery_font', 'Typography', [['modern', 'Modern'], ['classic', 'Classic']]],
  ['gallery_style', 'Colour', [['ivory', 'Light'], ['sand', 'Sand'], ['noir', 'Dark']]],
  ['gallery_size', 'Photo size', [['regular', 'Regular'], ['large', 'Large']]],
  ['gallery_gap', 'Spacing', [['airy', 'Airy'], ['tight', 'Tight']]],
  ['gallery_corner', 'Corners', [['square', 'Square'], ['soft', 'Rounded']]],
];
const GSWATCH = { ivory: '#fbfaf8', sand: '#f1ece4', noir: '#151514' };
const LAYOUT_NOTE = {
  masonry: 'Photos in their own shape, flowing in columns',
  feature: 'One big photo with two beside it',
  duo: 'Two wide photos over three',
  pair: 'Two tall photos side by side',
  offset: 'One small, one wide, then three',
  grid: 'Even squares, calm and tidy',
  portrait: 'Even tall frames, great for people',
  mosaic: 'Big and small photos mixed together',
  rows: 'Full shapes, every row lined up',
  editorial: 'Magazine rhythm of large and small',
  story: 'One photo at a time, lots of space',
};
// Layout choice as big cards, each drawn small with this project's photos (grey shapes when there are none yet).
function layoutCards(photos, current) {
  const sample = photos.length ? photos.slice(0, 9)
    : [[2, 3], [3, 2], [2, 3], [1, 1], [3, 2], [2, 3], [3, 2], [2, 3], [1, 1]].map(([width, height], id) => ({ id, width, height, fake: 1 }));
  return `<div class="gs-cards">${LAYOUTS.map(([v, name]) => `<button type="button" data-k="gallery_layout" data-v="${v}" class="gs-card ${current === v ? 'on' : ''}" aria-label="${name} layout">
    <span class="gs-card-pic">${layoutHtml(v, sample, { width: 168, cols: 3, gap: 3, phone: false, large: false,
      fig: (p, i, style, cls) => `<figure class="gq-ph ${cls}" style="${style}">${p.fake ? '' : `<img src="${photoSrc(p, 'thumb')}" alt="" loading="lazy" />`}</figure>` })}</span>
    <b>${name}</b><small>${LAYOUT_NOTE[v]}</small></button>`).join('')}</div>`;
}

async function galleryTab(el, d) {
  const w = d.wedding;
  const link = `${location.origin}/p/${w.gallery_token}`; // shared link: opens "Who are you?" until a key is entered
  let cover = w.cover_photo_id || d.photos[0]?.id || null;
  const design = Object.fromEntries(GOPTS.map(([k, , opts]) => [k, w[k] || opts[0][0]]));
  el.innerHTML = `
  <div class="gs">
    <form class="gs-form" novalidate>
      <label class="switch"><input type="checkbox" name="gallery_on" ${w.gallery_on ? 'checked' : ''} /><i></i><span><b>Share this gallery</b><small>Only people with a key below can open it. Turn off to hide it from everyone.</small></span></label>
      <div class="gs-link ${w.gallery_on ? '' : 'off'}"><input readonly value="${esc(link)}" aria-label="Gallery link" />
        <button type="button" class="btn sm ghost" data-copy>Copy</button>
        <a class="btn sm wa" target="_blank" rel="noopener" href="${esc(waLink(w.client_phone, `Your photos from ${session.studio?.name || 'us'} are ready: ${link}`))}">WhatsApp</a></div>
      ${field('Gallery name', 'gallery_title', { value: w.gallery_title || '', placeholder: w.couple })}
      ${field('Line under the name', 'gallery_subtitle', { value: w.gallery_subtitle || '', placeholder: w.start_date ? fmtRange(w.start_date, w.end_date) : 'Optional subtitle' })}
      <div class="gs-coverpick ${design.gallery_cover === 'none' ? 'off' : ''}"><p class="label">Cover photo</p>
      ${d.photos.length ? `<div class="gs-covers">${d.photos.map((p) => `<button type="button" data-cover="${p.id}" class="${p.id === cover ? 'on' : ''}" aria-label="Use photo ${p.id} as cover"><img src="${photoSrc(p, 'thumb')}" alt="" loading="lazy" /></button>`).join('')}</div>
        <label class="field"><span>Move the cover photo up or down</span><input type="range" name="gallery_focus" min="0" max="100" value="${w.gallery_focus ?? 50}" /></label>`
        : '<p class="muted small">Upload photos in the Photos tab first, then choose the cover here.</p>'}</div>
      <div class="gs-opts">${GOPTS.map(([k, l, opts]) => k === 'gallery_layout' ? `<div class="gs-opt wide"><p class="label">${l}</p>${layoutCards(d.photos, design[k])}</div>` : `<div class="gs-opt"><p class="label">${l}</p><div class="gs-seg">${opts.map(([v, n]) =>
        `<button type="button" data-k="${k}" data-v="${v}" class="${design[k] === v ? 'on' : ''}">${k === 'gallery_style' ? `<i style="background:${GSWATCH[v]}"></i>` : ''}${n}</button>`).join('')}</div></div>`).join('')}</div>
      <div class="wm-set">
        <label class="switch"><input type="checkbox" name="wm_on" ${w.wm_on ? 'checked' : ''} /><i></i><span><b>Watermark</b><small>Your logo on every photo clients and guests see and download. Your originals stay clean.</small></span></label>
        <div class="wm-body ${w.wm_on ? '' : 'off'}">
          <div class="wm-logo"><span class="wm-chip"></span>
            <div><div class="btns"><label class="btn sm ghost">Upload logo<input type="file" accept="image/png" data-wm-file hidden /></label><button type="button" class="btn sm ghost" data-wm-del>Remove</button></div>
            <small class="muted">Transparent PNG. Used for all your projects.</small><small class="wm-warn"></small></div></div>
          <div class="wm-grid">
            <div class="wm-ctrls">
              <label class="field"><span>Size <em data-wm-out="size"></em></span><input type="range" name="wm_size" min="4" max="60" value="${w.wm_size ?? 18}" /></label>
              <label class="field"><span>Opacity <em data-wm-out="opacity"></em></span><input type="range" name="wm_opacity" min="5" max="100" value="${w.wm_opacity ?? 70}" /></label>
              <p class="label">Position</p><div class="wm-pos" role="radiogroup" aria-label="Watermark position">${WM_POS.map((v) => `<button type="button" data-wm-pos="${v}" class="${(w.wm_pos || 'br') === v ? 'on' : ''}" aria-label="${v}"><i></i></button>`).join('')}</div>
              <p class="label">Colour</p><div class="wm-colors">${[['', 'Original'], ['#ffffff', 'White'], ['#000000', 'Black']].map(([c, n]) => `<button type="button" data-wm-color="${c}" title="${n}" aria-label="${n}" class="${c ? '' : 'orig'}"${c ? ` style="background:${c}"` : ''}>${c ? '' : 'Aa'}</button>`).join('')}<label class="wm-custom" title="Any colour" aria-label="Any colour"><input type="color" data-wm-pick value="${/^#[0-9a-f]{6}$/i.test(w.wm_color || '') ? w.wm_color : '#c8a96a'}" /></label></div>
              <label class="wm-inv"><input type="checkbox" name="wm_invert" ${+w.wm_invert ? 'checked' : ''} /> Invert colours <small class="muted">(dark ↔ light)</small></label>
            </div>
            <div class="wm-prev"><figure class="wm-box"></figure><small class="muted">Drag the logo to place it anywhere</small></div>
          </div>
        </div>
      </div>
      <label class="switch"><input type="checkbox" name="gallery_download" ${w.gallery_download ? 'checked' : ''} /><i></i><span><b>Allow downloads</b><small>Visitors can save single photos or the whole gallery.</small></span></label>
      <div class="ax"><p class="label">Access keys</p><div class="ax-list"><p class="muted small">Loading…</p></div>
        <div class="btns"><button type="button" class="btn sm ghost" data-ax-new="client">Get host key</button><button type="button" class="btn sm ghost" data-ax-new="guest">Get guest key</button></div></div>
      <p class="form-error" role="alert"></p>
      <div class="btns"><button class="btn dark" type="submit">Save gallery</button><a class="btn ghost" data-open href="/p/${w.gallery_token}" target="_blank" rel="noopener">${w.gallery_on ? 'Open gallery' : 'Preview'}</a></div>
    </form>
    <div class="gs-prev-wrap"><p class="label">Live preview</p>
      <div class="gs-prev" aria-hidden="true"><div class="gq">
        <div class="gq-hero"><div class="gq-cover"></div><div class="gq-text"><small>${esc(session.studio?.name || '')}</small><b></b><em></em><span>View gallery</span></div></div>
        <div class="gq-bar"><b></b><i>♡ ↓ ↗ ▷</i></div>
        <div class="gq-grid"></div></div></div>
      <p class="small muted">How your client will see it. <a class="link" data-full target="_blank" rel="noopener">Open full preview</a></p></div>
  </div>`;
  const f = el.querySelector('form'), q = el.querySelector('.gq');
  const option = (key) => f.querySelector(`[data-k="${key}"]`).closest('.gs-opt');
  const group = (title, nodes, open = false) => {
    const section = document.createElement('details');
    section.className = 'gs-section'; section.name = `gallery-settings-${w.id}`; section.open = open;
    const heading = document.createElement('summary'); heading.textContent = title;
    const content = document.createElement('div'); content.className = 'gs-section-body';
    nodes.forEach((node) => content.append(node)); section.append(heading, content);
    f.insertBefore(section, f.querySelector('.form-error'));
  };
  group('Sharing', [f.gallery_on.closest('label'), f.querySelector('.gs-link')], true);
  group('Gallery name', [f.gallery_title.closest('label'), f.gallery_subtitle.closest('label')]);
  group('Cover', [option('gallery_cover'), f.querySelector('.gs-coverpick')]);
  group('Layout', [option('gallery_layout')]);
  group('Style', ['gallery_font', 'gallery_style', 'gallery_size', 'gallery_gap', 'gallery_corner'].map(option));
  group('Watermark', [f.querySelector('.wm-set')]);
  group('Access & downloads', [f.gallery_download.closest('label'), f.querySelector('.ax')]);
  f.querySelector('.gs-opts').remove();
  const previewUrl = () => {
    const q = new URLSearchParams({ embed: '1', d_title: f.gallery_title.value.trim(), d_subtitle: f.gallery_subtitle.value.trim(), d_focus: f.gallery_focus?.value ?? 50 });
    GOPTS.forEach(([k]) => q.set('d_' + k.replace('gallery_', ''), design[k]));
    if (cover) q.set('d_cover_id', cover);
    q.set('d_wm_on', f.wm_on.checked ? 1 : 0); q.set('d_wm_size', f.wm_size.value); q.set('d_wm_opacity', f.wm_opacity.value); q.set('d_wm_pos', wmPos); q.set('d_wm_x', Math.round(wmX * 100)); q.set('d_wm_y', Math.round(wmY * 100)); q.set('d_wm_color', wmColor); q.set('d_wm_invert', f.wm_invert.checked ? 1 : 0);
    return `/p/${w.gallery_token}?${q}`;
  };
  const thumbs = d.photos.slice(0, 12);
  // Watermark: the studio's logo (one for all projects) with this project's size, position and opacity.
  let wmPos = w.wm_pos || 'br';
  let { x: wmX, y: wmY } = posXY(wmPos);
  if (+w.wm_x >= 0) wmX = w.wm_x / 100;
  if (+w.wm_y >= 0) wmY = w.wm_y / 100;
  let wmColor = /^#[0-9a-f]{6}$/i.test(w.wm_color || '') ? w.wm_color : '';
  const wmSrc = () => (session.studio?.watermark_v ? `/api/watermark/${session.studio.id}?v=${session.studio.watermark_v}` : '');
  const wmNow = () => wmFrom({ wm_on: f.wm_on.checked ? 1 : 0, wm_src: wmSrc(), wm_size: f.wm_size.value, wm_pos: wmPos, wm_x: wmX * 100, wm_y: wmY * 100, wm_color: wmColor, wm_invert: f.wm_invert.checked ? 1 : 0, wm_opacity: f.wm_opacity.value });
  const syncWm = () => {
    const s = wmSrc(), wm = wmNow(), sample = d.photos.find((p) => p.id === cover) || d.photos[0];
    el.querySelector('.wm-body').classList.toggle('off', !f.wm_on.checked);
    el.querySelector('.wm-chip').innerHTML = s ? `<img src="${s}" alt="Your logo" />` : '<span>No logo yet</span>';
    el.querySelector('[data-wm-del]').hidden = !s;
    el.querySelector('[data-wm-out=size]').textContent = f.wm_size.value + '%';
    el.querySelector('[data-wm-out=opacity]').textContent = f.wm_opacity.value + '%';
    el.querySelectorAll('[data-wm-pos]').forEach((b) => { const p = posXY(b.dataset.wmPos); b.classList.toggle('on', Math.abs(p.x - wmX) < 0.01 && Math.abs(p.y - wmY) < 0.01); });
    const preset = el.querySelector(`[data-wm-color="${wmColor}"]`);
    el.querySelectorAll('[data-wm-color]').forEach((b) => b.classList.toggle('on', b === preset));
    el.querySelector('.wm-custom').classList.toggle('on', !!wmColor && !preset);
    el.querySelector('.wm-box').innerHTML = (sample ? `<img src="${photoSrc(sample, 'thumb')}" alt="" />` : '<i></i>')
      + (wm ? wmTag(wm) : s ? '' : '<span class="wm-hint">Upload your logo to see it here</span>');
    return wm;
  };
  const sync = () => {
    el.querySelector('.gs-link').classList.toggle('off', !f.gallery_on.checked);
    const wmLive = syncWm();
    q.className = `gq gal-${design.gallery_style} gq-c-${design.gallery_cover} gq-f-${design.gallery_font} gq-s-${design.gallery_size} gq-g-${design.gallery_gap} gq-r-${design.gallery_corner}`;
    const title = f.gallery_title.value.trim() || w.couple;
    q.querySelector('.gq-text b').textContent = title; q.querySelector('.gq-bar b').textContent = title;
    q.querySelector('.gq-text em').textContent = f.gallery_subtitle.value.trim() || (w.start_date ? fmtRange(w.start_date, w.end_date) : '');
    q.querySelector('.gq-cover').innerHTML = cover ? `<img src="${photoSrc({ id: cover }, 'thumb')}" alt="" style="object-position:50% ${f.gallery_focus?.value ?? 50}%" />` : '';
    const cols = design.gallery_size === 'large' ? 2 : 3, gq = q.querySelector('.gq-grid');
    // The chosen layout drawn small, with this project's photos.
    gq.innerHTML = thumbs.length ? layoutHtml(design.gallery_layout, thumbs, {
      width: gq.clientWidth - 2 * (parseFloat(getComputedStyle(q).getPropertyValue('--gg')) || 0), cols, gap: parseFloat(getComputedStyle(q).getPropertyValue('--gg')) || 0, phone: false, large: design.gallery_size === 'large',
      fig: (p, i, style, cls) => `<figure class="gq-ph ${cls}" style="${style}"><img src="${photoSrc(p, 'thumb')}" alt="" />${wmTag(wmLive)}</figure>`,
    }) : [...Array(cols)].map(() => '<div><i></i><i></i></div>').join('');
    el.querySelector('.gs-coverpick').classList.toggle('off', design.gallery_cover === 'none');
    el.querySelector('[data-full]').href = previewUrl();
  };
  f.addEventListener('input', sync);
  f.querySelectorAll('.gs-section').forEach((section) => section.addEventListener('toggle', () => { if (section.open) requestAnimationFrame(sync); }));
  el.querySelectorAll('[data-k]').forEach((b) => (b.onclick = () => {
    design[b.dataset.k] = b.dataset.v;
    el.querySelectorAll(`[data-k="${b.dataset.k}"]`).forEach((x) => x.classList.toggle('on', x === b));
    sync();
  }));
  el.querySelectorAll('[data-cover]').forEach((b) => (b.onclick = () => { cover = +b.dataset.cover; el.querySelectorAll('[data-cover]').forEach((x) => x.classList.toggle('on', x === b)); sync(); }));
  el.querySelector('[data-copy]').onclick = () => copyText(link);
  el.querySelectorAll('[data-wm-pos]').forEach((b) => (b.onclick = () => { wmPos = b.dataset.wmPos; ({ x: wmX, y: wmY } = posXY(wmPos)); sync(); }));
  el.querySelectorAll('[data-wm-color]').forEach((b) => (b.onclick = () => { wmColor = b.dataset.wmColor; sync(); }));
  el.querySelector('[data-wm-pick]').addEventListener('input', (e) => { wmColor = e.target.value; sync(); });
  // Drag the logo on the preview photo; it always stays inside the photo.
  const box = el.querySelector('.wm-box');
  let drag = null;
  box.addEventListener('pointerdown', (e) => {
    const mark = box.querySelector('.wm-mark');
    if (!mark) return;
    e.preventDefault();
    const r = mark.getBoundingClientRect(), on = e.target.closest('.wm-mark');
    drag = { dx: on ? e.clientX - r.left : r.width / 2, dy: on ? e.clientY - r.top : r.height / 2, w: r.width, h: r.height };
    box.setPointerCapture(e.pointerId); box.classList.add('dragging');
    moveTo(e);
  });
  const moveTo = (e) => {
    if (!drag) return;
    const b = box.getBoundingClientRect(), m = b.width * 0.03;
    const free = (n, l) => (n > 1 ? Math.max(0, Math.min(1, (l - m) / n)) : 0.5);
    wmX = free(b.width - 2 * m - drag.w, e.clientX - b.left - drag.dx);
    wmY = free(b.height - 2 * m - drag.h, e.clientY - b.top - drag.dy);
    const mk = box.querySelector('.wm-mark');
    if (mk) { mk.style.left = `calc(3% + ${wmX} * 94%)`; mk.style.top = `calc(3cqw + ${wmY} * (100% - 6cqw))`; mk.style.transform = `translate(${-wmX * 100}%,${-wmY * 100}%)`; }
  };
  box.addEventListener('pointermove', moveTo);
  const endDrag = () => { if (!drag) return; drag = null; box.classList.remove('dragging'); sync(); };
  box.addEventListener('pointerup', endDrag); box.addEventListener('pointercancel', endDrag);
  const wmWarn = el.querySelector('.wm-warn');
  el.querySelector('[data-wm-file]').onchange = async (e) => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    wmWarn.textContent = '';
    if (file.type !== 'image/png') { wmWarn.textContent = 'Please choose a PNG file.'; return; }
    if (file.size > 8 * 1024 * 1024) { wmWarn.textContent = 'The logo must be 8 MB or smaller.'; return; }
    try {
      // Keep transparency, take out a plain background, trim empty space.
      const logo = await cleanLogo(file);
      if (logo.blob.size > 2 * 1024 * 1024) throw new Error('The logo is too large. Please use a smaller PNG.');
      const r = await fetch('/api/studio/watermark', { method: 'POST', headers: { 'content-type': 'image/png' }, body: logo.blob, credentials: 'same-origin' });
      const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Upload failed');
      session.studio.watermark_v = j.watermark_v;
      if (!f.wm_on.checked) f.wm_on.checked = true;
      if (logo.plain) wmWarn.textContent = 'This logo has no see-through background, so it may show as a box. A transparent PNG looks best.';
      toast(logo.removed ? 'Logo uploaded, background removed. Save the gallery to apply it.' : 'Logo uploaded. Save the gallery to apply it.');
      sync();
    } catch (ex) { wmWarn.textContent = ex.message; }
  };
  el.querySelector('[data-wm-del]').onclick = async () => {
    await api('/studio/watermark', { method: 'DELETE' });
    session.studio.watermark_v = 0; f.wm_on.checked = false; wmWarn.textContent = ''; toast('Logo removed'); sync();
  };
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = f.querySelector('.form-error'), btn = f.querySelector('[type=submit]');
    err.textContent = ''; btn.disabled = true;
    try {
      await api('/weddings/' + w.id, { method: 'PATCH', body: {
        gallery_on: f.gallery_on.checked, gallery_download: f.gallery_download.checked, gallery_title: f.gallery_title.value,
        gallery_subtitle: f.gallery_subtitle.value, gallery_focus: f.gallery_focus ? +f.gallery_focus.value : 50, ...design,
        wm_on: f.wm_on.checked, wm_size: +f.wm_size.value, wm_opacity: +f.wm_opacity.value, wm_pos: wmPos,
        wm_x: Math.round(wmX * 100), wm_y: Math.round(wmY * 100), wm_color: wmColor, wm_invert: f.wm_invert.checked,
        ...(cover ? { cover_photo_id: cover } : {}),
      } });
      Object.assign(w, design, { wm_on: f.wm_on.checked ? 1 : 0, wm_size: +f.wm_size.value, wm_opacity: +f.wm_opacity.value, wm_pos: wmPos, wm_x: Math.round(wmX * 100), wm_y: Math.round(wmY * 100), wm_color: wmColor, wm_invert: f.wm_invert.checked ? 1 : 0, gallery_on: f.gallery_on.checked ? 1 : 0, gallery_download: f.gallery_download.checked ? 1 : 0, cover_photo_id: cover });
      toast(f.gallery_on.checked ? 'Gallery saved and shared' : 'Gallery saved');
      el.querySelector('[data-open]').textContent = f.gallery_on.checked ? 'Open gallery' : 'Preview';
    } catch (ex) { err.textContent = ex.message; } finally { btn.disabled = false; }
  });
  sync();
  accessManager(el.querySelector('.ax'), d);
}

// Access links for this project: who can view, download, pick favourites or use selfie search,
// with a people limit, an expiry date, and turn off / remove anyone at any time.
const AX_FLAGS = [['can_view', 'See the gallery'], ['can_download', 'Download'], ['can_select', 'Pick favourites'], ['can_search', 'Selfie search']];
async function accessManager(box, d) {
  const w = d.wedding, list = box.querySelector('.ax-list');
  const sections = d.events;
  let links = [];
  const draw = async () => {
    try { links = (await api(`/weddings/${w.id}/access`)).links; } catch (ex) { list.innerHTML = `<p class="form-error">${esc(ex.message)}</p>`; return; }
    const main = ['client', 'guest'].map((role) => links.filter((l) => l.role === role).sort((a, b) => (a.status !== 'ok') - (b.status !== 'ok') || a.id - b.id)[0]).filter(Boolean);
    const older = links.filter((l) => !main.includes(l));
    const row = (l) => {
      const perms = AX_FLAGS.filter(([k]) => l[k]).map(([, n]) => n).join(' · ') || 'No permissions';
      const evs = l.event_ids ? l.event_ids.split(',').map((id) => d.events.find((e) => e.id === +id)?.name).filter(Boolean).join(', ') : '';
      const state = { revoked: 'Turned off', expired: 'Expired', full: 'Limit reached' }[l.status] || '';
      const people = l.people.filter((x) => !x.revoked_at).length;
      const active = l.people.filter((x) => !x.revoked_at);
      return `<div class="ax-row ${l.status === 'ok' || l.status === 'full' ? '' : 'off'}">
        <div class="ax-main"><b>${l.role === 'client' ? 'Client / host' : 'Guests'}</b>${state ? ` <em class="ax-st">${state}</em>` : ''}
          <small class="ax-key">${l.role === 'client' ? 'Host' : 'Guest'} key <b>${esc(fmtKey(l.key))}</b></small>
          <small>${perms}${evs ? ' · only ' + esc(evs) : ''}</small>
          <small>${people}${l.max_uses ? ' of ' + l.max_uses : ''} ${people === 1 && !l.max_uses ? 'person' : 'people'}${l.expires_on ? ' · until ' + fmtDate(l.expires_on) : ' · no expiry'}</small></div>
        <div class="btns"><button type="button" class="btn sm" data-ax-share="${l.id}">Copy link + key</button>
          <details class="ax-more"><summary>More</summary><div><button type="button" class="link" data-ax-copy="${l.id}">Copy key only</button><button type="button" class="link" data-ax-edit="${l.id}">Edit access</button><button type="button" class="link" data-ax-off="${l.id}">${l.revoked_at ? 'Turn on' : 'Turn off'}</button><button type="button" class="link" data-ax-new-key="${l.id}">Replace key</button></div></details></div>
        ${active.length ? `<ul class="ax-people">${active.map((x) => `<li class="${x.revoked_at ? 'off' : ''}"><span>${esc(x.name)}${x.email ? ` <small>${esc(x.email)}</small>` : ''}</span><button type="button" class="link" data-ax-person="${x.id}" data-kind="${x.kind}" data-rev="${x.revoked_at ? 0 : 1}">${x.revoked_at ? 'Give access again' : 'Remove'}</button></li>`).join('')}</ul>` : ''}
      </div>`;
    };
    list.innerHTML = (main.map(row).join('') || '<p class="muted small">No access keys yet.</p>')
      + (older.length ? `<details class="ax-older"><summary>Older keys (${older.length})</summary>${older.map(row).join('')}</details>` : '');
    box.querySelectorAll('[data-ax-new]').forEach((b) => { b.hidden = links.some((l) => l.role === b.dataset.axNew); });
    list.querySelectorAll('[data-ax-share]').forEach((b) => (b.onclick = () => {
      const l = links.find((x) => x.id === +b.dataset.axShare);
      copyText(`${location.origin}/p/${w.gallery_token}\n${l.role === 'client' ? 'Host' : 'Guest'} key: ${fmtKey(l.key)}`, 'Link and key copied');
    }));
    list.querySelectorAll('[data-ax-copy]').forEach((b) => (b.onclick = () => copyText(fmtKey(links.find((l) => l.id === +b.dataset.axCopy).key))));
    list.querySelectorAll('[data-ax-new-key]').forEach((b) => (b.onclick = async () => {
      const l = links.find((x) => x.id === +b.dataset.axNewKey);
      if (!(await confirmBox(`Make a new key for “${l.label}”? The old key stops working, and everyone who used it must enter the new one.`, 'New key'))) return;
      const r = await api('/access-links/' + l.id, { method: 'PATCH', body: { regenerate: true } }); copyText(fmtKey(r.key)); toast('New key made and copied'); draw();
    }));
    list.querySelectorAll('[data-ax-edit]').forEach((b) => (b.onclick = () => edit(links.find((l) => l.id === +b.dataset.axEdit))));
    list.querySelectorAll('[data-ax-off]').forEach((b) => (b.onclick = async () => {
      const l = links.find((x) => x.id === +b.dataset.axOff);
      if (!l.revoked_at && !(await confirmBox(`Turn off the key for “${l.label}”? Everyone who used it loses access right away.`, 'Turn off'))) return;
      await api('/access-links/' + l.id, { method: 'PATCH', body: { revoked: !l.revoked_at } }); toast(l.revoked_at ? 'Link turned on' : 'Link turned off. Access removed'); draw();
    }));
    list.querySelectorAll('[data-ax-person]').forEach((b) => (b.onclick = async () => {
      await api((b.dataset.kind === 'v' ? '/access-visitors/' : '/access-grants/') + b.dataset.axPerson, { method: 'PATCH', body: { revoked: b.dataset.rev === '1' } }); toast(b.dataset.rev === '1' ? 'Access removed' : 'Access given again'); draw();
    }));
  };
  const edit = (l) => {
    const role = l?.role || l, isNew = typeof l === 'string';
    const v = isNew ? { label: role === 'client' ? 'Client / host' : 'Guests', can_view: 1, can_download: 1, can_select: role === 'client' ? 1 : 0, can_search: 1, max_uses: 0, expires_on: '', event_ids: '' } : l;
    const evSel = new Set((v.event_ids || '').split(',').filter(Boolean).map(Number));
    modal({
      title: isNew ? (role === 'client' ? 'New host key' : 'New guest key') : 'Edit access key',
      submitLabel: isNew ? 'Create key' : 'Save',
      html: `${field('Name', 'label', { value: v.label, placeholder: role === 'client' ? 'Client / host' : 'Guests' })}
        <p class="label">They can</p><div class="chips">${AX_FLAGS.map(([k, n]) => `<label class="chip"><input type="checkbox" name="${k}" ${v[k] ? 'checked' : ''} /><span>${n}</span></label>`).join('')}</div>
        ${sections.length ? `<p class="label">Sections they can see</p><div class="chips">${sections.map((e) => `<label class="chip"><input type="checkbox" name="ev_${e.id}" ${!evSel.size || evSel.has(e.id) ? 'checked' : ''} /><span>${esc(e.name)}</span></label>`).join('')}</div>` : ''}
        ${field('Most people who can join (0 = no limit)', 'max_uses', { type: 'number', value: v.max_uses || 0, attrs: 'min="0" inputmode="numeric"' })}
        ${field('Works until (leave empty for no expiry)', 'expires_on', { type: 'date', value: v.expires_on || '' })}`,
      onSubmit: async (f) => {
        const evs = sections.filter((e) => f['ev_' + e.id]).map((e) => e.id);
        if (sections.length && !evs.length) throw new Error('Choose at least one section');
        const body = { label: f.label, max_uses: f.max_uses, expires_on: f.expires_on, event_ids: evs.length === sections.length ? '' : evs.join(',') };
        AX_FLAGS.forEach(([k]) => (body[k] = !!f[k]));
        if (!AX_FLAGS.some(([k]) => body[k])) throw new Error('Choose at least one thing they can do');
        if (isNew) { const r = await api(`/weddings/${w.id}/access`, { method: 'POST', body: { ...body, role } }); copyText(fmtKey(r.key)); toast('Key created and copied'); }
        else { await api('/access-links/' + l.id, { method: 'PATCH', body }); toast('Access updated'); }
        draw();
      },
    });
  };
  box.querySelectorAll('[data-ax-new]').forEach((b) => (b.onclick = async () => {
    b.disabled = true;
    try {
      const r = await api(`/weddings/${w.id}/keys`, { method: 'POST', body: { role: b.dataset.axNew } });
      await copyText(`${location.origin}/p/${w.gallery_token}\n${b.dataset.axNew === 'client' ? 'Host' : 'Guest'} key: ${fmtKey(r.key)}`, 'Link and key copied');
      await draw();
    } catch (ex) { toast(ex.message, 'bad'); } finally { b.disabled = false; }
  }));
  draw();
}

async function tasksTab(el, d) {
  const w = d.wedding;
  const crewById = Object.fromEntries(d.crew.map((c) => [c.id, c]));
  const crewOptions = (sel) => `<option value="">Nobody yet</option>${d.crew.map((c) => `<option value="${c.id}" ${sel === c.id ? 'selected' : ''}>${esc(c.name)} (${esc(c.role)})</option>`).join('')}`;
  el.innerHTML = `
  <div class="head-row"><p class="muted">Editing work for this project. Assign each task to someone in your team.</p><button class="btn dark sm" data-add>+ Add task</button></div>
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
    html: `${field('Task', 'title', { required: true, placeholder: 'Edit the main day photos' })}
      <label class="field"><span>Assign to</span><select name="crew_id">${crewOptions(d.crew.find((c) => /edit/i.test(c.role))?.id)}</select></label>
      ${field('Due date', 'due_date', { type: 'date' })}`,
    onSubmit: async (f) => { if (!f.title?.trim()) throw new Error('Please describe the task'); await api(`/weddings/${w.id}/tasks`, { method: 'POST', body: f }); toast('Task added'); refresh(); },
  });
  el.querySelectorAll('[data-status], [data-assign]').forEach((s) => {
    let saved = s.value;
    s.addEventListener('change', async () => {
      s.disabled = true;
      try {
        const status = !!s.dataset.status;
        await api('/tasks/' + (s.dataset.status || s.dataset.assign), { method: 'PATCH', body: status ? { status: s.value } : { crew_id: s.value } });
        saved = s.value; toast(status ? 'Updated' : 'Assigned'); refresh();
      } catch (ex) { s.value = saved; toast(ex.message, 'bad'); }
      finally { s.disabled = false; }
    });
  });
  el.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    try { await api('/tasks/' + b.dataset.del, { method: 'DELETE' }); toast('Task deleted'); refresh(); }
    catch (ex) { toast(ex.message, 'bad'); }
    finally { b.disabled = false; }
  }));
}

async function guestsTab(el, d) {
  const w = d.wedding;
  el.innerHTML = `
  <div class="stats"><div><b>${d.guests.guests}</b><span>Guests searched</span></div><div><b>${d.guests.matches}</b><span>Photos found</span></div><div><b>${d.guests.downloads}</b><span>Downloads</span></div><div><b>${d.photos.reduce((s, p) => s + p.face_count, 0)}</b><span>Faces indexed</span></div></div>
  <p class="muted">Share the QR code from the Overview tab. Guest code: <b>${esc(w.guest_key)}</b> · <a href="/g/${esc(w.guest_code)}" target="_blank" rel="noopener">Open guest page</a></p>
  ${d.guestList.length ? `<table class="table"><thead><tr><th>Guest</th><th>Mobile</th><th>Photos found</th><th>Downloads</th><th>When</th></tr></thead><tbody>
    ${d.guestList.map((g) => `<tr><td>${esc(g.name || 'Guest')}</td><td>${esc(g.phone || '—')}</td><td>${g.found}</td><td>${g.downloads}</td><td>${fmtDate(g.created_at.slice(0, 10))}</td></tr>`).join('')}</tbody></table>`
    : '<p class="muted">No guests yet.</p>'}`;
}

// ---------- Storage ----------
// Plan usage for the upload box and Storage page: photos stored and uploads left, with a warning near either limit.
const uploadsLeftText = (u) => {
  const n = (x) => x.toLocaleString('en-IN'), left = Math.max(0, u.upload_limit - u.uploads_used), room = Math.max(0, u.stored_limit - u.stored);
  const kind = u.lifetime ? 'free uploads' : 'uploads this period';
  let t = `${n(u.stored)} of ${n(u.stored_limit)} photo slots used (videos use one per 2 MB) · ${n(left)} of ${n(u.upload_limit)} ${kind} left.`;
  if (!left) t += u.lifetime ? ' Upgrade to upload more.' : ` Uploads renew on ${new Date(Date.parse(u.period_end + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10)}.`;
  else if (!room) t += u.lifetime ? ' Storage full. Upgrade to upload more.' : ' Storage full. Delete photos or upgrade to upload more.';
  else if (left <= u.upload_limit * 0.1 || room <= u.stored_limit * 0.1) t += ' Almost at your limit.';
  return t;
};
const fmtBytes = (b) => (b >= 1024 ** 3 ? (b / 1024 ** 3).toFixed(2) + ' GB' : b >= 1024 ** 2 ? (b / 1024 ** 2).toFixed(1) + ' MB' : Math.round(b / 1024) + ' KB');
async function storageView(view) {
  const s = await api('/storage');
  const pct = (s.used_bytes * 100) / s.quota_bytes;
  const photos = s.weddings.reduce((t, w) => t + w.photos, 0);
  const videos = s.weddings.reduce((t, w) => t + w.videos, 0);
  const withPhotos = s.weddings.filter((w) => w.photos || w.videos);
  const max = Math.max(1, ...withPhotos.map((w) => w.bytes));
  view.innerHTML = `<div class="pad">
    <div class="head-row"><h1 class="display">Storage</h1><button class="btn ghost" data-upload>Upload photos</button></div>
    <div class="st-big"><b>${fmtBytes(s.used_bytes)}</b><span>used of ${fmtBytes(s.quota_bytes)}</span></div>
    <div class="meter ${pct > 90 ? 'full' : ''}" role="meter" aria-valuenow="${pct.toFixed(1)}" aria-valuemin="0" aria-valuemax="100" aria-label="Storage used"><i style="width:${Math.max(pct, 0.5)}%"></i></div>
    <p class="small muted">${pct < 1 ? pct.toFixed(2) : pct.toFixed(1)}% used · ${fmtBytes(Math.max(0, s.quota_bytes - s.used_bytes))} free · ${uploadsLeftText(s)}${pct > 90 ? ' · <span class="warn">Almost full. Delete photos or videos to make room.</span>' : ''}</p>
    <div class="stats">
      <div><b>${photos.toLocaleString('en-IN')}</b><span>Photos stored</span></div>
      <div><b>${videos.toLocaleString('en-IN')}</b><span>Videos stored</span></div>
      <div><b>${withPhotos.length}</b><span>Projects with media</span></div>
      <div><b>${Math.max(0, Math.min(s.upload_limit - s.uploads_used, s.stored_limit - s.stored)).toLocaleString('en-IN')}</b><span>Item slots left</span></div>
    </div>
    <h2 class="h2">By project</h2>
    ${withPhotos.length ? `<div class="wtable st-table"><div class="wt-h"><span>Project</span><span>Items</span><span>Space</span><span></span></div>
      ${withPhotos.map((w) => `<div class="wt-r"><span><b>${esc(w.couple)}</b><small>${fmtRange(w.start_date, w.end_date)} · ${statusLabel[w.status] || w.status}</small></span>
        <span class="wt-num">${(w.photos + w.videos).toLocaleString('en-IN')}</span>
        <span class="wt-prog"><span class="pbar"><i style="width:${(w.bytes * 100) / max}%"></i></span><small>${fmtBytes(w.bytes)}</small></span>
        <a class="btn sm ghost" href="/studio/weddings/${w.id}/${w.videos ? 'videos' : 'photos'}" data-link>Manage media</a></div>`).join('')}</div>`
      : '<p class="muted">No photos or videos yet.</p>'}
    <p class="small muted">Photos and videos share your storage and upload limits. Deleting media frees space but doesn’t return upload credits.</p>
  </div>`;
  view.querySelector('[data-upload]').onclick = async () => uploadPhotos((await api('/overview')).weddings);
}

// ---------- Team ----------
const ROLES = ['Photographer', 'Cinematographer', 'Editor', 'Assistant', 'Drone operator'];
let teamQ = '', teamRole = 'all';
function memberForm(c = {}) {
  const editing = !!c.id;
  const roles = c.role && !ROLES.includes(c.role) ? [...ROLES, c.role] : ROLES;
  modal({
    title: editing ? 'Edit team member' : 'Add team member', submitLabel: editing ? 'Save' : 'Add member',
    html: `${field('Name', 'name', { required: true, value: c.name || '' })}
      <label class="field"><span>Role</span><select name="role">${roles.map((r) => `<option ${r === (c.role || 'Photographer') ? 'selected' : ''}>${r}</option>`).join('')}</select></label>
      <div class="grid2">${field('Mobile (for WhatsApp)', 'phone', { type: 'tel', value: c.phone || '' })}${field('Email', 'email', { type: 'email', value: c.email || '' })}</div>
      <label class="field"><span>Notes (optional)</span><textarea name="notes" rows="2" placeholder="Day rate, gear, languages…">${esc(c.notes || '')}</textarea></label>`,
    onSubmit: async (f) => {
      if (!f.name?.trim()) throw new Error('Please enter a name');
      await api(editing ? '/crew/' + c.id : '/crew', { method: editing ? 'PATCH' : 'POST', body: f });
      toast(editing ? 'Saved' : 'Team member added'); refresh();
    },
  });
}
async function teamView(view) {
  const o = await api('/overview');
  const t = localToday();
  const work = (c) => ({ tasks: o.tasks.filter((x) => x.crew_id === c.id && x.status !== 'done').length });
  const roles = [...new Set(o.crew.map((c) => c.role))];
  view.innerHTML = `<div class="pad">
    <div class="head-row"><div><h1 class="display">Team</h1><p class="muted small">Your photographers, editors and assistants. Give them editing tasks from any project.</p></div><button class="btn dark" data-add>+ Add member</button></div>
    <div class="stats">
      <div><b>${o.crew.length}</b><span>Members</span></div>
      <div><b>${o.crew.filter((c) => c.active).length}</b><span>Active</span></div>
      <div><b>${o.tasks.filter((x) => x.status !== 'done' && x.crew_id).length}</b><span>Tasks assigned</span></div>
      <div><b>${o.tasks.filter((x) => x.status !== 'done' && !x.crew_id).length}</b><span>Tasks not assigned</span></div>
    </div>
    ${o.crew.length ? `<div class="toolbar"><input type="search" class="search" placeholder="Search name, phone or email" aria-label="Search team" value="${esc(teamQ)}" />
      <div class="chips"><button class="chip-btn ${teamRole === 'all' ? 'on' : ''}" data-r="all">All</button>${roles.map((r) => `<button class="chip-btn ${teamRole === r ? 'on' : ''}" data-r="${esc(r)}">${esc(r)}</button>`).join('')}</div></div>` : ''}
    <div id="tlist"></div></div>`;
  const list = view.querySelector('#tlist');
  const draw = () => {
    const rows = o.crew.filter((c) => (teamRole === 'all' || c.role === teamRole) && `${c.name} ${c.phone} ${c.email}`.toLowerCase().includes(teamQ))
      .sort((a, b) => b.active - a.active);
    list.innerHTML = rows.length ? `<ul class="rows">${rows.map((c) => {
      const w = work(c);
      const roleList = c.role && !ROLES.includes(c.role) ? [...ROLES, c.role] : ROLES;
      return `<li class="row tm ${c.active ? '' : 'inactive'}"><span class="av">${esc(initials(c.name))}</span>
        <span class="grow"><b>${esc(c.name)}</b>${c.active ? '' : ' <span class="badge">Inactive</span>'}
          <small>${esc([c.phone, c.email, `${w.tasks} open task${w.tasks === 1 ? '' : 's'}`].filter(Boolean).join(' · '))}</small>
          ${c.notes ? `<small class="tm-note">${esc(c.notes)}</small>` : ''}</span>
        <select data-role="${c.id}" aria-label="Role of ${esc(c.name)}">${roleList.map((r) => `<option ${r === c.role ? 'selected' : ''}>${esc(r)}</option>`).join('')}</select>
        <span class="tm-act">
          ${c.phone ? `<a class="btn sm wa" target="_blank" rel="noopener" href="${esc(waLink(c.phone, `Hi ${c.name}, `))}">WhatsApp</a><a class="btn sm ghost" href="tel:${esc(c.phone)}">Call</a>` : ''}
          <button class="btn sm ghost" data-edit="${c.id}">Edit</button>
          <button class="btn sm ghost" data-active="${c.id}">${c.active ? 'Set inactive' : 'Set active'}</button>
          <button class="btn sm danger" data-del="${c.id}">Remove</button></span></li>`;
    }).join('')}</ul>` : `<p class="muted">${o.crew.length ? 'Nobody matches.' : 'No team members yet. Add your photographers, cinematographers and editors.'}</p>`;
    list.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => memberForm(o.crew.find((c) => c.id === +b.dataset.edit))));
    list.querySelectorAll('[data-role]').forEach((s) => (s.onchange = async () => {
      try { await api('/crew/' + s.dataset.role, { method: 'PATCH', body: { role: s.value } }); toast('Role updated'); refresh(); }
      catch (ex) { s.value = o.crew.find((c) => c.id === +s.dataset.role).role; toast(ex.message, 'bad'); }
    }));
    list.querySelectorAll('[data-active]').forEach((b) => (b.onclick = async () => {
      const c = o.crew.find((x) => x.id === +b.dataset.active);
      b.disabled = true;
      try { await api('/crew/' + c.id, { method: 'PATCH', body: { active: !c.active } }); toast(c.active ? `${c.name} set inactive` : `${c.name} is active again`); refresh(); }
      catch (ex) { toast(ex.message, 'bad'); }
      finally { b.disabled = false; }
    }));
    list.querySelectorAll('[data-del]').forEach((b) => (b.onclick = async () => {
      if (!(await confirmBox('Remove this person from your team? They will be taken off their shoots and tasks.', 'Remove'))) return;
      try { await api('/crew/' + b.dataset.del, { method: 'DELETE' }); toast('Removed'); refresh(); }
      catch (ex) { toast(ex.message, 'bad'); }
    }));
  };
  view.querySelector('[data-add]').onclick = () => memberForm();
  view.querySelector('.search')?.addEventListener('input', (e) => { teamQ = e.target.value.toLowerCase().trim(); draw(); });
  view.querySelectorAll('[data-r]').forEach((b) => (b.onclick = () => { teamRole = b.dataset.r; view.querySelectorAll('[data-r]').forEach((x) => x.classList.toggle('on', x === b)); draw(); }));
  draw();
}

// ---------- Settings ----------
const DEFAULT_INVITE = 'Hi {client}! Your photos from {studio} are ready: {link}';
function inviteText(w, link) {
  const tpl = session.studio?.invite_message || DEFAULT_INVITE;
  const txt = tpl.replaceAll('{client}', w.client_name || '').replaceAll('{studio}', session.studio?.name || 'us').replaceAll('{couple}', w.couple).replaceAll('{link}', link);
  return tpl.includes('{link}') ? txt : `${txt} ${link}`;
}
async function settingsView(view) {
  await loadSession();
  if (!view.isConnected) return;
  if (!session.user) return go('/login', { replace: true });
  const s = session.studio || {}, u = session.user;
  const store = await api('/storage').catch(() => null);
  const sw = (name, label, help, on) => `<label class="switch"><input type="checkbox" name="${name}" ${on ? 'checked' : ''} /><i></i><span><b>${label}</b><small>${help}</small></span></label>`;
  const sections = [['studio', 'Studio'], ['guests', 'Guests'], ['msg', 'Messages'], ['account', 'Account'], ['password', 'Password'], ['storage', 'Storage']];
  view.innerHTML = `<div class="pad narrow settings">
    <h1 class="display">Settings</h1>
    <nav class="set-nav">${sections.map(([k, l]) => `<button data-jump="${k}">${l}</button>`).join('')}</nav>
    <form class="card" data-f="studio" id="set-studio" novalidate><h3>Studio profile</h3><p class="small muted">Shown to clients and guests.</p>
      <div class="grid2">${field('Studio name', 'name', { value: s.name, required: true })}${field('Studio mobile', 'phone', { type: 'tel', value: s.phone })}
      ${field('Studio email', 'email', { type: 'email', value: s.email })}${field('City', 'city', { value: s.city })}
      ${field('Website or Instagram', 'website', { value: s.website, placeholder: 'instagram.com/yourstudio' })}${field('GSTIN (optional)', 'gstin', { value: s.gstin })}</div>
      <label class="field"><span>Address</span><textarea name="address" rows="2">${esc(s.address || '')}</textarea></label>
      <p class="form-error" role="alert"></p><button class="btn dark" type="submit">Save</button></form>
    <form class="card" data-f="guests" id="set-guests" novalidate><h3>Guest photo search</h3>
      ${sw('guest_search', 'Guests can find their photos with a selfie', 'Turn off to pause the guest page for all projects.', s.guest_search)}
      ${sw('guest_download', 'Guests can download their photos', 'When off, guests can still see their photos but not save them.', s.guest_download)}
      <p class="form-error" role="alert"></p><button class="btn dark" type="submit">Save</button></form>
    <form class="card" data-f="msg" id="set-msg" novalidate><h3>WhatsApp invite message</h3><p class="small muted">Save a message template for sharing gallery links. Variables: {client}, {couple}, {studio} and {link}.</p>
      <label class="field"><span>Message</span><textarea name="invite_message" rows="3" placeholder="${esc(DEFAULT_INVITE)}">${esc(s.invite_message || '')}</textarea></label>
      <p class="form-error" role="alert"></p><div class="btns"><button class="btn dark" type="submit">Save</button><button class="btn ghost" type="button" data-reset-msg>Use default</button></div></form>
    <form class="card" data-f="account" id="set-account" novalidate><h3>Your account</h3>
      <div class="grid2">${field('Your name', 'name', { value: u.name, required: true })}${field('Your mobile', 'phone', { type: 'tel', value: u.phone })}</div>
      ${field('Email (you log in with this)', 'email', { type: 'email', value: u.email, required: true })}
      <p class="form-error" role="alert"></p><button class="btn dark" type="submit">Save</button></form>
    <form class="card" data-f="password" id="set-password" novalidate><h3>Change password</h3>
      ${field('Current password', 'current', { type: 'password', attrs: 'autocomplete="current-password"' })}
      <div class="grid2">${field('New password', 'password', { type: 'password', attrs: 'autocomplete="new-password" minlength="8"' })}${field('Repeat new password', 'password2', { type: 'password', attrs: 'autocomplete="new-password"' })}</div>
      <p class="form-error" role="alert"></p><button class="btn dark" type="submit">Change password</button></form>
    <section class="card" id="set-storage"><h3>Storage</h3>
      ${store ? `<p>${fmtBytes(store.used_bytes)} used of ${fmtBytes(store.quota_bytes)}</p><div class="meter"><i style="width:${Math.max(0.5, (store.used_bytes * 100) / store.quota_bytes)}%"></i></div>` : ''}
      <p class="btns"><a class="btn ghost" href="/studio/storage" data-link>See storage by project</a></p></section>
    <section class="card"><h3>Log out</h3><p class="small muted">Logged in as ${esc(u.email)}.</p><button class="btn ghost" data-out>Log out</button></section>
  </div>`;

  view.querySelectorAll('[data-jump]').forEach((b) => (b.onclick = () => view.querySelector('#set-' + b.dataset.jump).scrollIntoView({ behavior: 'smooth', block: 'start' })));
  view.querySelector('[data-reset-msg]').onclick = () => { view.querySelector('[name=invite_message]').value = ''; };
  view.querySelectorAll('form[data-f]').forEach((f) => f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = f.querySelector('.form-error'), btn = f.querySelector('[type=submit]');
    err.textContent = ''; btn.disabled = true;
    const d = Object.fromEntries(new FormData(f));
    try {
      const k = f.dataset.f;
      if (k === 'guests') await api('/studio', { method: 'PATCH', body: { guest_search: f.guest_search.checked, guest_download: f.guest_download.checked } });
      else if (k === 'account') { await api('/account', { method: 'PATCH', body: d }); }
      else if (k === 'password') {
        if (d.password !== d.password2) throw new Error('The two new passwords are different');
        await api('/account/password', { method: 'POST', body: d }); f.reset();
      } else await api('/studio', { method: 'PATCH', body: d });
      await loadSession();
      toast(k === 'password' ? 'Password changed' : k === 'account' ? 'Account saved' : 'Settings saved');
      if (k === 'studio' || k === 'account') { app.querySelector('.dash')?.remove(); refresh(); }
    } catch (ex) { err.textContent = ex.message; } finally { btn.disabled = false; }
  }));
  view.querySelector('[data-out]').onclick = logout;
}
