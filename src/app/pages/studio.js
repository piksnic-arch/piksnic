// Photographer pages: Dashboard, Calendar (shoots, bookings, events, reminders), Weddings (all weddings, photos,
// client picks and editing; each wedding has functions, photos, tasks, payments, guests), Storage, Team and Settings.
import QRCode from 'qrcode';
import {
  api, esc, rupees, fmtDate, fmtRange, fmtTime, today, daysFromToday, initials, toast, modal, confirmBox,
  copyText, waLink, field, statusLabel, parseDate,
} from '../ui.js';
import { go, logout, session, loadSession } from '../main.js';
import { gridHtml, lightbox } from '../gallery.js';
import { frameHtml, wireFrame, setActive } from '../frame.js';

const NAV = [
  ['', 'Dashboard'], ['calendar', 'Calendar'], ['weddings', 'Weddings'], ['storage', 'Storage'], ['team', 'Team'], ['settings', 'Settings'],
];
const FUNCTIONS = ['Roka', 'Engagement', 'Haldi', 'Mehndi', 'Sangeet', 'Wedding', 'Reception'];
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
      left: 'Weddings, shoots, picks<br>and photos, in one<br>calm place.',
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
  setActive(app, section);
  const view = app.querySelector('#view');
  const key = parts.join('/');
  if (view.dataset.key !== key) {
    view.dataset.key = key; view.innerHTML = '<p class="muted pad">Loading…</p>';
    // fade the card in only when you move to another page, not on every redraw inside it
    view.classList.add('enter'); clearTimeout(view._t); view._t = setTimeout(() => view.classList.remove('enter'), 700);
  }
  try {
    if (section === '') await todayView(view);
    else if (section === 'calendar') await calendarView(view);
    else if (section === 'weddings' && parts[1]) await weddingView(view, +parts[1], parts[2] || 'overview');
    else if (section === 'weddings') await weddingsView(view);
    else if (section === 'storage') await storageView(view);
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
      ${field("Client's name", 'client_name', { required: true, placeholder: 'Ananya Sharma' })}
      ${field('City', 'city', { placeholder: 'Udaipur' })}
      ${field('First day', 'start_date', { type: 'date' })}
      ${field('Last day', 'end_date', { type: 'date' })}
    </div>
    <p class="label">Functions to shoot</p>
    <div class="chips">${FUNCTIONS.map((f) => `<label class="chip"><input type="checkbox" name="fn_${f}" ${['Haldi', 'Mehndi', 'Wedding'].includes(f) ? 'checked' : ''} /><span>${f}</span></label>`).join('')}</div>
    <p class="small muted">You can set times, venues and crew for each function next.</p>`,
    onSubmit: async (d) => {
      if (!d.client_name?.trim()) throw new Error("Please enter the client's name");
      d.couple = d.client_name.trim();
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

// ---------- Dashboard ----------
async function todayView(view) {
  const o = await api('/overview');
  const name = session.user.name.split(' ')[0];
  const h = new Date().getHours();
  const hello = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  const wById = Object.fromEntries(o.weddings.map((w) => [w.id, w]));
  const crewById = Object.fromEntries(o.crew.map((c) => [c.id, c]));
  const t = localToday();
  const upcoming = o.events.filter((e) => e.date && e.date >= t && daysFromToday(e.date) <= 14);
  const openTasks = o.tasks.filter((x) => x.status !== 'done').slice(0, 6);
  const soon = calEntries(o).filter((x) => x.kind !== 'shoot' && !x.done && x.date >= t && daysFromToday(x.date) <= 14);
  const picksWaiting = o.weddings.filter((w) => w.picks_submitted_at && w.status === 'editing');
  const toldPaid = o.payments.filter((p) => !p.paid_at && p.client_marked_paid_at);
  const guests = o.weddings.reduce((s, w) => s + w.guest_count, 0);

  if (!o.weddings.length) {
    view.innerHTML = `<div class="pad empty-hero">
      <div class="btns"><button class="btn clear" data-upload>Upload photos</button></div>
    </div>`;
    view.querySelector('[data-upload]').onclick = () => uploadPhotos(o.weddings);
    return;
  }

  view.innerHTML = `<div class="pad">
    <div class="head-row"><h1 class="display">${hello}, <em>${esc(name)}.</em></h1>
      <div class="btns"><button class="btn ghost" data-upload>Upload photos</button></div></div>
    <p class="lead muted">${upcoming.length ? `${upcoming.length} shoot${upcoming.length > 1 ? 's' : ''} in the next two weeks.` : 'No shoots in the next two weeks.'}</p>

    <div class="stats">
      <div><b>${o.weddings.filter((w) => w.end_date >= t).length}</b><span>Upcoming weddings</span></div>
      <div><b>${o.weekPhotos.toLocaleString('en-IN')}</b><span>Photos uploaded this week</span></div>
      <div><b>${o.tasks.filter((x) => x.status !== 'done').length}</b><span>Editing tasks open</span></div>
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
        <h2 class="h2">Bookings, events &amp; reminders</h2>
        ${soon.length ? `<ul class="ag-list">${soon.map((x) => `<li class="ag k-${x.kind}"><b class="bar"></b>
          <a class="grow" href="/studio/calendar" data-link data-cal="${x.date}"><strong>${esc(x.title)}</strong><small>${esc([fmtDate(x.date), fmtTime(x.time), KIND[x.kind]].filter(Boolean).join(' · '))}</small></a></li>`).join('')}</ul>`
          : '<p class="muted">Nothing in the next two weeks. <a href="/studio/calendar" data-link class="link">Open calendar</a></p>'}

        ${toldPaid.length ? `<h2 class="h2">Check these payments</h2><ul class="rows">${toldPaid.map((p) => `
          <li class="row"><span class="grow"><b>${rupees(p.amount)} · ${esc(wById[p.wedding_id]?.couple)}</b><small>${esc(p.label)} · couple says paid on ${fmtDate(p.client_marked_paid_at.slice(0, 10))}</small></span>
            <button class="btn sm ghost" data-paid="${p.id}">Confirm received</button></li>`).join('')}</ul>` : ''}

        ${picksWaiting.length ? `<h2 class="h2">Couples' picks to edit</h2><ul class="rows">${picksWaiting.map((w) => `
          <li><a class="row" href="/studio/weddings/${w.id}/photos" data-link><span class="grow"><b>${esc(w.couple)}</b><small>${w.pick_count} photos picked</small></span><span>›</span></a></li>`).join('')}</ul>` : ''}

        <h2 class="h2">Weddings</h2>
        <ul class="rows">${o.weddings.slice(0, 5).map((w) => `
          <li><a class="row" href="/studio/weddings/${w.id}" data-link><span class="grow"><b>${esc(w.couple)}</b><small>${fmtRange(w.start_date, w.end_date)}${w.city ? ' · ' + esc(w.city) : ''}</small></span><span class="badge">${statusLabel[w.status] || w.status}</span></a></li>`).join('')}</ul>
      </section>
    </div>
  </div>`;

  view.querySelector('[data-upload]').onclick = () => uploadPhotos(o.weddings);
  view.querySelectorAll('[data-cal]').forEach((a) => a.addEventListener('click', () => calJump(a.dataset.cal)));
  view.querySelectorAll('[data-paid]').forEach((b) => b.addEventListener('click', async () => {
    await api('/payments/' + b.dataset.paid, { method: 'PATCH', body: { paid: true } }); toast('Marked as paid'); refresh();
  }));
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

// Wedding functions (shoots) plus the bookings, events and reminders added by hand, sorted by date and time.
function calEntries(o) {
  const wById = Object.fromEntries(o.weddings.map((w) => [w.id, w]));
  const list = o.events.filter((e) => e.date).map((e) => ({
    kind: 'shoot', date: e.date, time: e.time, title: `${e.name} · ${wById[e.wedding_id]?.couple || ''}`, sub: e.venue,
    href: `/studio/weddings/${e.wedding_id}/functions`,
  }));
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

async function calendarView(view) {
  const o = await api('/overview');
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

// ---------- Weddings: weddings, all photos, client picks and editing in one place ----------
let wTab = 'all', wQ = '', wSt = 'all', phW = '', phPicks = false;
async function weddingsView(view) {
  const [o, photos] = await Promise.all([api('/overview'), api('/photos')]);
  const wById = Object.fromEntries(o.weddings.map((w) => [w.id, w]));
  const crewById = Object.fromEntries(o.crew.map((c) => [c.id, c]));
  const progress = (w) => {
    const ts = o.tasks.filter((x) => x.wedding_id === w.id), done = ts.filter((x) => x.status === 'done').length;
    return { n: ts.length, done, pct: ts.length ? Math.round((done * 100) / ts.length) : w.status === 'delivered' ? 100 : 0 };
  };
  const pickState = (w) => (w.picks_submitted_at ? `${w.pick_count} picked · sent ${fmtDate(w.picks_submitted_at.slice(0, 10))}`
    : w.pick_count ? `${w.pick_count} picked · still choosing` : w.client_user_id ? 'Not started' : 'Couple not invited yet');
  const pbar = (p) => `<span class="pbar" title="${p.pct}% done"><i style="width:${p.pct}%"></i></span><small>${p.n ? `${p.done}/${p.n} tasks` : 'No tasks'}</small>`;
  const tabs = [['all', 'Weddings', o.weddings.length], ['photos', 'All photos', photos.length], ['picks', 'Client picks', o.weddings.filter((w) => w.pick_count).length], ['editing', 'Editing', o.tasks.filter((x) => x.status !== 'done').length]];

  view.innerHTML = `<div class="pad">
    <div class="head-row"><h1 class="display">Weddings</h1>
      <div class="btns"><button class="btn ghost" data-upload>Upload photos</button><button class="btn dark" data-new>+ New wedding</button></div></div>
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
    body.innerHTML = `<div class="toolbar"><input type="search" placeholder="Search couple, city or client" class="search" aria-label="Search weddings" value="${esc(wQ)}" />
      <div class="chips">${['all', 'booked', 'shot', 'editing', 'delivered'].map((s) => `<button class="chip-btn ${s === wSt ? 'on' : ''}" data-st="${s}">${s === 'all' ? 'All' : statusLabel[s]}</button>`).join('')}</div></div>
      <div id="wlist"></div>`;
    const list = body.querySelector('#wlist');
    const draw = () => {
      const rows = o.weddings.filter((w) => (wSt === 'all' || w.status === wSt) && `${w.couple} ${w.city} ${w.client_name}`.toLowerCase().includes(wQ));
      list.innerHTML = rows.length ? `<div class="wtable">
        <div class="wt-h"><span>Wedding</span><span>Status</span><span>Photos</span><span>Client picks</span><span>Editing</span></div>
        ${rows.map((w) => `<div class="wt-r">
          <a class="wt-name wcard" href="/studio/weddings/${w.id}" data-link><span class="wt-img">${w.cover_photo_id ? `<img src="/api/photos/${w.cover_photo_id}/thumb" alt="" loading="lazy" />` : esc(initials(w.couple))}</span>
            <span><b>${esc(w.couple)}</b><small>${fmtRange(w.start_date, w.end_date)}${w.city ? ' · ' + esc(w.city) : ''}</small></span></a>
          ${statusSel(w)}
          <a class="wt-num" href="/studio/weddings/${w.id}/photos" data-link>${w.photo_count.toLocaleString('en-IN')}</a>
          <span class="small">${pickState(w)}</span>
          <span class="wt-prog">${pbar(progress(w))}</span>
        </div>`).join('')}</div>` : `<p class="muted">${o.weddings.length ? 'No weddings match.' : 'No weddings yet. Add your first one.'}</p>`;
      wireStatus(list);
    };
    body.querySelector('.search').addEventListener('input', (e) => { wQ = e.target.value.toLowerCase().trim(); draw(); });
    body.querySelectorAll('[data-st]').forEach((b) => b.addEventListener('click', () => {
      wSt = b.dataset.st; body.querySelectorAll('[data-st]').forEach((x) => x.classList.toggle('on', x === b)); draw();
    }));
    draw();
  }

  if (wTab === 'photos') {
    let limit = 120;
    body.innerHTML = `<div class="toolbar"><select data-pw aria-label="Wedding"><option value="">All weddings</option>${o.weddings.filter((w) => w.photo_count).map((w) => `<option value="${w.id}" ${String(w.id) === phW ? 'selected' : ''}>${esc(w.couple)} (${w.photo_count})</option>`).join('')}</select>
      <div class="chips"><button class="chip-btn ${phPicks ? '' : 'on'}" data-pp="0">All photos</button><button class="chip-btn ${phPicks ? 'on' : ''}" data-pp="1">Couple's picks only</button></div></div>
      <div id="pgrid"></div>`;
    const box = body.querySelector('#pgrid');
    const draw = () => {
      const rows = photos.filter((p) => (!phW || String(p.wedding_id) === phW) && (!phPicks || p.picked));
      const shown = rows.slice(0, limit);
      box.innerHTML = rows.length ? `<p class="small muted">${rows.length.toLocaleString('en-IN')} photo${rows.length === 1 ? '' : 's'}${phPicks ? ' picked by couples' : ''}</p>
        ${gridHtml(shown, photoSrc, (p) => `${p.picked ? '<span class="ph-heart" title="Picked by the couple">♥</span>' : ''}<span class="ph-info">${esc(wById[p.wedding_id]?.couple || '')}${p.event_name ? ' · ' + esc(p.event_name) : ''}</span>`)}
        ${rows.length > limit ? '<p class="center"><button class="btn ghost" data-more>Show more</button></p>' : ''}`
        : `<p class="muted">${photos.length ? 'No photos here.' : 'No photos uploaded yet.'}</p>`;
      box.querySelectorAll('[data-open]').forEach((img) => img.addEventListener('click', () => lightbox(shown, +img.dataset.open, photoSrc,
        (p) => `<a class="btn sm ghost light" href="/studio/weddings/${p.wedding_id}/photos">Open wedding</a>`)));
      box.querySelector('[data-more]')?.addEventListener('click', () => { limit += 120; draw(); });
    };
    body.querySelector('[data-pw]').onchange = (e) => { phW = e.target.value; draw(); };
    body.querySelectorAll('[data-pp]').forEach((b) => (b.onclick = () => { phPicks = b.dataset.pp === '1'; body.querySelectorAll('[data-pp]').forEach((x) => x.classList.toggle('on', x === b)); draw(); }));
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
    }).join('')}</ul>` : '<p class="muted">No weddings yet.</p>';
  }

  if (wTab === 'editing') {
    const active = o.weddings.filter((w) => w.status !== 'delivered' || o.tasks.some((x) => x.wedding_id === w.id && x.status !== 'done'));
    const cols = [['todo', 'To do'], ['doing', 'In progress'], ['done', 'Done']];
    const ts = o.tasks.filter((x) => !phW || String(x.wedding_id) === phW);
    body.innerHTML = `<div class="ed-prog">${active.map((w) => `<div class="ed-row"><a href="/studio/weddings/${w.id}/tasks" data-link><b>${esc(w.couple)}</b></a>${statusSel(w)}<span class="wt-prog">${pbar(progress(w))}</span></div>`).join('') || '<p class="muted">No weddings in progress.</p>'}</div>
      <div class="toolbar"><select data-ew aria-label="Wedding"><option value="">All weddings</option>${o.weddings.map((w) => `<option value="${w.id}" ${String(w.id) === phW ? 'selected' : ''}>${esc(w.couple)}</option>`).join('')}</select>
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
      if (!o.weddings.length) return toast('Add a wedding first');
      modal({
        title: 'New editing task',
        html: `<label class="field"><span>Wedding</span><select name="wid">${o.weddings.map((w) => `<option value="${w.id}" ${String(w.id) === phW ? 'selected' : ''}>${esc(w.couple)}</option>`).join('')}</select></label>
          ${field('Task', 'title', { required: true, placeholder: 'e.g. Colour-correct wedding day' })}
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

// ---------- One wedding ----------
const TABS = [['overview', 'Overview'], ['functions', 'Functions & crew'], ['photos', 'Photos'], ['gallery', 'Gallery'], ['tasks', 'Tasks'], ['payments', 'Payments'], ['guests', 'Guests']];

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
  const fn = { overview: overviewTab, functions: functionsTab, photos: photosTab, gallery: galleryTab, tasks: tasksTab, payments: paymentsTab, guests: guestsTab }[tab] || overviewTab;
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
          <a class="btn sm wa" target="_blank" rel="noopener" href="${esc(waLink(w.client_phone, inviteText(w, invite)))}">Send on WhatsApp</a>`}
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

// ---------- Gallery: what the couple, guests and anyone with the link see ----------
const GSTYLES = [['ivory', 'Ivory', '#f8f6f1', '#24211d'], ['sand', 'Sand', '#ece4d6', '#2e2922'], ['noir', 'Noir', '#121110', '#f1ede6']];
async function galleryTab(el, d) {
  const w = d.wedding;
  const link = `${location.origin}/p/${w.gallery_token}`;
  let cover = w.cover_photo_id || d.photos[0]?.id || null, style = w.gallery_style || 'ivory', focus = w.gallery_focus ?? 50;
  el.innerHTML = `
  <div class="gs">
    <form class="gs-form" novalidate>
      <label class="switch"><input type="checkbox" name="gallery_on" ${w.gallery_on ? 'checked' : ''} /><i></i><span><b>Share this gallery</b><small>Anyone with the link can see all photos. Turn off to hide it again.</small></span></label>
      <div class="gs-link ${w.gallery_on ? '' : 'off'}"><input readonly value="${esc(link)}" aria-label="Gallery link" />
        <button type="button" class="btn sm ghost" data-copy>Copy</button>
        <a class="btn sm wa" target="_blank" rel="noopener" href="${esc(waLink(w.client_phone, `Your wedding photos from ${session.studio?.name || 'us'} are ready: ${link}`))}">WhatsApp</a></div>
      ${field('Gallery name', 'gallery_title', { value: w.gallery_title || '', placeholder: w.couple })}
      ${field('Line under the name', 'gallery_subtitle', { value: w.gallery_subtitle || '', placeholder: fmtRange(w.start_date, w.end_date) || 'December 3rd, 2026' })}
      <p class="label">Look</p>
      <div class="gs-styles">${GSTYLES.map(([k, l, bg, ink]) => `<button type="button" data-style="${k}" class="${k === style ? 'on' : ''}" style="--bg:${bg};--ink:${ink}"><i>Aa</i>${l}</button>`).join('')}</div>
      <p class="label">Banner photo</p>
      ${d.photos.length ? `<div class="gs-covers">${d.photos.map((p) => `<button type="button" data-cover="${p.id}" class="${p.id === cover ? 'on' : ''}" aria-label="Use photo ${p.id} as banner"><img src="${photoSrc(p, 'thumb')}" alt="" loading="lazy" /></button>`).join('')}</div>
        <label class="field"><span>Banner position (move the photo up or down)</span><input type="range" name="gallery_focus" min="0" max="100" value="${focus}" /></label>`
        : '<p class="muted small">Upload photos in the Photos tab first, then choose the banner here.</p>'}
      <label class="switch"><input type="checkbox" name="gallery_download" ${w.gallery_download ? 'checked' : ''} /><i></i><span><b>Allow downloads</b><small>Visitors can save single photos or the whole gallery.</small></span></label>
      <p class="form-error" role="alert"></p>
      <div class="btns"><button class="btn dark" type="submit">Save gallery</button><a class="btn ghost" href="/p/${w.gallery_token}" target="_blank" rel="noopener">${w.gallery_on ? 'Open gallery' : 'Preview'}</a></div>
    </form>
    <div class="gs-prev-wrap"><p class="label">Preview</p>
      <div class="gs-prev" aria-hidden="true">
        <div class="gp-hero">${cover ? `<img src="${photoSrc({ id: cover }, 'thumb')}" alt="" />` : ''}<div class="gp-frame"></div>
          <div class="gp-text"><b></b><small></small><span>View gallery</span></div></div>
        <div class="gp-bar"><b></b><span>Favourites · Download · Share · Slideshow</span></div>
        <div class="gp-grid">${d.photos.slice(0, 8).map((p) => `<img src="${photoSrc(p, 'thumb')}" alt="" loading="lazy" />`).join('') || '<i></i><i></i><i></i><i></i>'}</div>
      </div></div>
  </div>`;
  const f = el.querySelector('form'), prev = el.querySelector('.gs-prev');
  const sync = () => {
    const [, , bg, ink] = GSTYLES.find(([k]) => k === style);
    prev.style.setProperty('--bg', bg); prev.style.setProperty('--ink', ink);
    const t = f.gallery_title.value.trim() || w.couple;
    prev.querySelector('.gp-text b').textContent = t; prev.querySelector('.gp-bar b').textContent = t;
    prev.querySelector('.gp-text small').textContent = f.gallery_subtitle.value.trim() || fmtRange(w.start_date, w.end_date);
    const im = prev.querySelector('.gp-hero img');
    if (im) { im.src = photoSrc({ id: cover }, 'thumb'); im.style.objectPosition = `50% ${f.gallery_focus?.value ?? 50}%`; }
    el.querySelector('.gs-link').classList.toggle('off', !f.gallery_on.checked);
  };
  f.addEventListener('input', sync);
  el.querySelectorAll('[data-style]').forEach((b) => (b.onclick = () => { style = b.dataset.style; el.querySelectorAll('[data-style]').forEach((x) => x.classList.toggle('on', x === b)); sync(); }));
  el.querySelectorAll('[data-cover]').forEach((b) => (b.onclick = () => { cover = +b.dataset.cover; el.querySelectorAll('[data-cover]').forEach((x) => x.classList.toggle('on', x === b)); sync(); }));
  el.querySelector('[data-copy]').onclick = () => copyText(link);
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = f.querySelector('.form-error'), btn = f.querySelector('[type=submit]');
    err.textContent = ''; btn.disabled = true;
    try {
      await api('/weddings/' + w.id, { method: 'PATCH', body: {
        gallery_on: f.gallery_on.checked, gallery_download: f.gallery_download.checked, gallery_title: f.gallery_title.value,
        gallery_subtitle: f.gallery_subtitle.value, gallery_style: style, gallery_focus: f.gallery_focus ? +f.gallery_focus.value : 50,
        ...(cover ? { cover_photo_id: cover } : {}),
      } });
      Object.assign(w, { gallery_on: f.gallery_on.checked ? 1 : 0, gallery_download: f.gallery_download.checked ? 1 : 0, gallery_style: style, cover_photo_id: cover });
      toast(f.gallery_on.checked ? 'Gallery saved and shared' : 'Gallery saved');
      el.querySelector('.btns a').textContent = f.gallery_on.checked ? 'Open gallery' : 'Preview';
    } catch (ex) { err.textContent = ex.message; } finally { btn.disabled = false; }
  });
  sync();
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

// ---------- Storage ----------
const fmtBytes = (b) => (b >= 1024 ** 3 ? (b / 1024 ** 3).toFixed(2) + ' GB' : b >= 1024 ** 2 ? (b / 1024 ** 2).toFixed(1) + ' MB' : Math.round(b / 1024) + ' KB');
async function storageView(view) {
  const s = await api('/storage');
  const pct = (s.used_bytes * 100) / s.quota_bytes;
  const photos = s.weddings.reduce((t, w) => t + w.photos, 0);
  const withPhotos = s.weddings.filter((w) => w.photos);
  const max = Math.max(1, ...withPhotos.map((w) => w.bytes));
  view.innerHTML = `<div class="pad">
    <div class="head-row"><h1 class="display">Storage</h1><button class="btn ghost" data-upload>Upload photos</button></div>
    <div class="st-big"><b>${fmtBytes(s.used_bytes)}</b><span>used of ${fmtBytes(s.quota_bytes)}</span></div>
    <div class="meter ${pct > 90 ? 'full' : ''}" role="meter" aria-valuenow="${pct.toFixed(1)}" aria-valuemin="0" aria-valuemax="100" aria-label="Storage used"><i style="width:${Math.max(pct, 0.5)}%"></i></div>
    <p class="small muted">${pct < 1 ? pct.toFixed(2) : pct.toFixed(1)}% used · ${fmtBytes(Math.max(0, s.quota_bytes - s.used_bytes))} free${pct > 90 ? ' · <span class="warn">Almost full. Delete old photos to make room.</span>' : ''}</p>
    <div class="stats">
      <div><b>${photos.toLocaleString('en-IN')}</b><span>Photos stored</span></div>
      <div><b>${withPhotos.length}</b><span>Weddings with photos</span></div>
      <div><b>${photos ? fmtBytes(s.used_bytes / photos) : '—'}</b><span>Average per photo</span></div>
      <div><b>${photos ? Math.floor((s.quota_bytes - s.used_bytes) / (s.used_bytes / photos)).toLocaleString('en-IN') : '—'}</b><span>More photos you can add</span></div>
    </div>
    <h2 class="h2">By wedding</h2>
    ${withPhotos.length ? `<div class="wtable st-table"><div class="wt-h"><span>Wedding</span><span>Photos</span><span>Space</span><span></span></div>
      ${withPhotos.map((w) => `<div class="wt-r"><span><b>${esc(w.couple)}</b><small>${fmtRange(w.start_date, w.end_date)} · ${statusLabel[w.status] || w.status}</small></span>
        <span class="wt-num">${w.photos.toLocaleString('en-IN')}</span>
        <span class="wt-prog"><span class="pbar"><i style="width:${(w.bytes * 100) / max}%"></i></span><small>${fmtBytes(w.bytes)}</small></span>
        <a class="btn sm ghost" href="/studio/weddings/${w.id}/photos" data-link>Manage photos</a></div>`).join('')}</div>`
      : '<p class="muted">No photos yet. Space is used when you upload photos to a wedding.</p>'}
    <p class="small muted">Each photo is kept as a full-size copy plus a small preview. To free up space, open a wedding and delete photos you no longer need.</p>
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
  const work = (c) => ({ shoots: o.events.filter((e) => e.crew.includes(c.id) && e.date >= t).length, tasks: o.tasks.filter((x) => x.crew_id === c.id && x.status !== 'done').length });
  const roles = [...new Set(o.crew.map((c) => c.role))];
  view.innerHTML = `<div class="pad">
    <div class="head-row"><div><h1 class="display">Team</h1><p class="muted small">Assign people to shoots in a wedding's Functions tab, and to editing tasks.</p></div><button class="btn dark" data-add>+ Add member</button></div>
    <div class="stats">
      <div><b>${o.crew.length}</b><span>Members</span></div>
      <div><b>${o.crew.filter((c) => c.active).length}</b><span>Active</span></div>
      <div><b>${o.events.filter((e) => e.date >= t && e.crew.length).length}</b><span>Upcoming shoots staffed</span></div>
      <div><b class="${o.events.some((e) => e.date >= t && !e.crew.length) ? 'warn' : ''}">${o.events.filter((e) => e.date >= t && !e.crew.length).length}</b><span>Shoots with no crew</span></div>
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
          <small>${esc([c.phone, c.email].filter(Boolean).join(' · ') || 'No contact yet')} · ${w.shoots} upcoming shoot${w.shoots === 1 ? '' : 's'} · ${w.tasks} open task${w.tasks === 1 ? '' : 's'}</small>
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
      await api('/crew/' + s.dataset.role, { method: 'PATCH', body: { role: s.value } }); toast('Role updated'); refresh();
    }));
    list.querySelectorAll('[data-active]').forEach((b) => (b.onclick = async () => {
      const c = o.crew.find((x) => x.id === +b.dataset.active);
      await api('/crew/' + c.id, { method: 'PATCH', body: { active: !c.active } }); toast(c.active ? `${c.name} set inactive` : `${c.name} is active again`); refresh();
    }));
    list.querySelectorAll('[data-del]').forEach((b) => (b.onclick = async () => {
      if (!(await confirmBox('Remove this person from your team? They will be taken off their shoots and tasks.', 'Remove'))) return;
      await api('/crew/' + b.dataset.del, { method: 'DELETE' }); toast('Removed'); refresh();
    }));
  };
  view.querySelector('[data-add]').onclick = () => memberForm();
  view.querySelector('.search')?.addEventListener('input', (e) => { teamQ = e.target.value.toLowerCase().trim(); draw(); });
  view.querySelectorAll('[data-r]').forEach((b) => (b.onclick = () => { teamRole = b.dataset.r; view.querySelectorAll('[data-r]').forEach((x) => x.classList.toggle('on', x === b)); draw(); }));
  draw();
}

// ---------- Settings ----------
const DEFAULT_INVITE = 'Hi {client}! Your wedding page with {studio} is ready. Create your login here: {link}';
function inviteText(w, link) {
  const tpl = session.studio?.invite_message || DEFAULT_INVITE;
  const txt = tpl.replaceAll('{client}', w.client_name || '').replaceAll('{studio}', session.studio?.name || 'us').replaceAll('{couple}', w.couple).replaceAll('{link}', link);
  return tpl.includes('{link}') ? txt : `${txt} ${link}`;
}
async function settingsView(view) {
  await loadSession();
  const s = session.studio || {}, u = session.user;
  const store = await api('/storage').catch(() => null);
  const sw = (name, label, help, on) => `<label class="switch"><input type="checkbox" name="${name}" ${on ? 'checked' : ''} /><i></i><span><b>${label}</b><small>${help}</small></span></label>`;
  const sections = [['studio', 'Studio'], ['pay', 'Payments'], ['guests', 'Guests'], ['msg', 'Messages'], ['account', 'Account'], ['password', 'Password'], ['storage', 'Storage']];
  view.innerHTML = `<div class="pad narrow settings">
    <h1 class="display">Settings</h1>
    <nav class="set-nav">${sections.map(([k, l]) => `<button data-jump="${k}">${l}</button>`).join('')}</nav>
    <form class="card" data-f="studio" id="set-studio" novalidate><h3>Studio profile</h3><p class="small muted">Shown to couples and guests, and on invoices later.</p>
      <div class="grid2">${field('Studio name', 'name', { value: s.name, required: true })}${field('Studio mobile', 'phone', { type: 'tel', value: s.phone })}
      ${field('Studio email', 'email', { type: 'email', value: s.email })}${field('City', 'city', { value: s.city, placeholder: 'Mumbai' })}
      ${field('Website or Instagram', 'website', { value: s.website, placeholder: 'instagram.com/yourstudio' })}${field('GSTIN (optional)', 'gstin', { value: s.gstin })}</div>
      <label class="field"><span>Address</span><textarea name="address" rows="2">${esc(s.address || '')}</textarea></label>
      <p class="form-error" role="alert"></p><button class="btn dark" type="submit">Save</button></form>
    <form class="card" data-f="pay" id="set-pay" novalidate><h3>Payments</h3><p class="small muted">Couples see a "Pay by UPI" button for every payment you add to their wedding.</p>
      ${field('UPI ID', 'upi_id', { value: s.upi_id, placeholder: 'yourstudio@okhdfc' })}
      <p class="form-error" role="alert"></p><button class="btn dark" type="submit">Save</button></form>
    <form class="card" data-f="guests" id="set-guests" novalidate><h3>Guest photo search</h3>
      ${sw('guest_search', 'Guests can find their photos with a selfie', 'Turn off to pause the guest page for all weddings.', s.guest_search)}
      ${sw('guest_download', 'Guests can download their photos', 'When off, guests can still see their photos but not save them.', s.guest_download)}
      <p class="form-error" role="alert"></p><button class="btn dark" type="submit">Save</button></form>
    <form class="card" data-f="msg" id="set-msg" novalidate><h3>WhatsApp invite message</h3><p class="small muted">Sent when you press "Send on WhatsApp" for a couple. You can use {client}, {couple}, {studio} and {link}.</p>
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
      <p class="btns"><a class="btn ghost" href="/studio/storage" data-link>See storage by wedding</a></p></section>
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
