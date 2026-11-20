// Prototype data: sample weddings, shoots and photos. Face matching is simulated.
const P = (n) => `/photos/${n}.jpg`;
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const crew = {
  AK: { name: 'Arjun Kapoor', role: 'Lead photographer', color: '#7A2A22' },
  NM: { name: 'Neha Mehta', role: 'Photographer', color: '#2F6B4F' },
  RS: { name: 'Rahul Singh', role: 'Cinematographer', color: '#2E4F7A' },
  PS: { name: 'Pooja Shah', role: 'Editor', color: '#9A7432' },
  KV: { name: 'Karan Verma', role: 'Album designer', color: '#5E4B8B' },
};

// ---------- toast ----------
let toastT;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('show'), 2600);
}

// ---------- 1 HOME: mosaic (reference 1) ----------
const mosaic = [
  { c: '1', r: '1 / 3', img: 'bride-portrait', tag: 'Reception', tagL: true },
  { c: '1', r: '3', img: 'hands-mehndi' },
  { c: '2', r: '1', img: 'haldi-face' },
  { c: '2', r: '2 / 4', img: 'bride-flowers', hideM: true },
  { c: '3', r: '1', img: 'turmeric', hideM: true },
  { c: '3', r: '2', html: `<div class="tile txt" style="grid-column:3;grid-row:2"><h4>Payments due</h4><p>₹1,85,000 from 3 couples. Next one on 10 Dec.</p><a class="go" href="#weddings" data-view="clients">View <span>›</span></a></div>` },
  { c: '3', r: '3', img: 'mehndi-green' },
  { c: '4 / 6', r: '1 / 3', img: 'couple', tag: 'Ananya & Rohan' },
  { c: '4', r: '3', img: 'couple-hands' },
  { c: '5', r: '3', img: 'mehndi-pair', tag: 'Mehndi' },
  { c: '6', r: '1 / 3', img: 'bride-sisters', tag: 'Haldi · 3 Dec' },
  { c: '6', r: '3', img: 'ritual' },
  { c: '7', r: '1', img: 'haldi-family', hideM: true },
  { c: '7', r: '2', html: `<div class="tile txt dark" style="grid-column:7;grid-row:2"><h4 class="big">2,140 photos</h4><p>uploaded this week by your team.</p><a class="go" href="#albums">View uploads <span>›</span></a></div>` },
  { c: '7', r: '3', html: `<div class="tile txt black" style="grid-column:7;grid-row:3"><p>Next shoot</p><h4>Haldi · Thu 10:00</h4></div>` },
  { c: '8', r: '1', img: 'bride-blue' },
  { c: '8', r: '2', img: 'pheras' },
  { c: '8', r: '3', img: 'decor', hideM: true },
  { c: '9', r: '1', img: 'bride-veil' },
  { c: '9', r: '2', img: 'lehenga', hideM: true },
  { c: '9', r: '3', html: `<button class="tile txt brand" data-action="new-wedding" style="grid-column:9;grid-row:3;text-align:left"><p>Booked a couple?</p><h4>+ New wedding</h4></button>` },
];
$('#mosaic').innerHTML = mosaic
  .map((m) =>
    m.html ||
    `<a href="#albums" class="tile${m.hideM ? ' hide-m' : ''}" style="grid-column:${m.c};grid-row:${m.r}"><img src="${P(m.img)}" alt="" loading="lazy" />${m.tag ? `<span class="tag${m.tagL ? ' l' : ''}">${esc(m.tag)}</span>` : ''}</a>`
  )
  .join('');

// ---------- 2 CALENDAR (reference 2) ----------
const shoots = [
  { id: 1, fn: 'Haldi', couple: 'Ananya & Rohan', day: 3, time: '10:00 am', venue: 'Udaipur', place: 'The Leela Palace, Udaipur', img: 'haldi-joy', oval: 'turmeric', crew: ['AK', 'RS'] },
  { id: 2, fn: 'Mehndi', couple: 'Ananya & Rohan', day: 4, time: '12:00 pm', venue: 'Udaipur', place: 'Lakeside lawns, Udaipur', img: 'mehndi-green', oval: 'mehndi-hand', crew: ['AK', 'NM'] },
  { id: 3, fn: 'Sangeet', couple: 'Ananya & Rohan', day: 4, time: '7:00 pm', venue: 'Udaipur', place: 'Durbar Hall, Udaipur', img: 'bride-blue', oval: 'decor', crew: ['AK', 'NM', 'RS'] },
  { id: 4, fn: 'Wedding', couple: 'Ananya & Rohan', day: 5, time: '6:30 pm', venue: 'Udaipur', place: 'The Leela Palace, Udaipur', img: 'couple', oval: 'pheras', crew: ['AK', 'NM', 'RS'] },
  { id: 5, fn: 'Haldi', couple: 'Isha & Varun', day: 6, time: '9:00 am', venue: 'Delhi', place: 'Family home, Vasant Vihar', img: 'haldi-family', oval: 'haldi-puja', crew: ['NM', 'RS'] },
  { id: 6, fn: 'Reception', couple: 'Ananya & Rohan', day: 6, time: '8:00 pm', venue: 'Udaipur', place: 'Jagmandir Island, Udaipur', img: 'bride-red', oval: 'couple-hands', crew: ['AK', 'RS'] },
  { id: 7, fn: 'Wedding', couple: 'Isha & Varun', day: 7, time: '7:00 pm', venue: 'Delhi', place: 'The Oberoi, New Delhi', img: 'bride-veil', oval: 'ritual', crew: ['AK', 'NM', 'RS'] },
];
const calState = { couple: 'All shoots', day: null, fns: new Set(), q: '', notified: new Set() };
const couples = ['All shoots', 'Ananya & Rohan', 'Isha & Varun', 'Meera & Arjun'];
const fnNames = ['Haldi', 'Mehndi', 'Sangeet', 'Wedding', 'Reception'];
const days = [3, 4, 5, 6, 7];

function renderCalendar() {
  $('#cal-couples').innerHTML = couples.map((c) => `<button class="${calState.couple === c ? 'on' : ''}" data-couple="${esc(c)}">${esc(c)}</button>`).join('');
  $('#cal-dates').innerHTML = days.map((d, i) => `${i ? '<i></i>' : ''}<button class="${calState.day === d || calState.day === null ? 'on' : ''}" data-day="${d}">${d} Dec</button>`).join('');
  $('#cal-tags').innerHTML = fnNames.map((f) => `<button class="${calState.fns.has(f) ? 'on' : ''}" data-fn="${f}">${f}</button>`).join('');
  const q = calState.q.toLowerCase();
  const list = shoots.filter((s) =>
    (calState.couple === 'All shoots' || s.couple === calState.couple) &&
    (calState.day === null || s.day === calState.day) &&
    (!calState.fns.size || calState.fns.has(s.fn)) &&
    (!q || [s.couple, s.fn, s.place, ...s.crew.map((c) => crew[c].name)].join(' ').toLowerCase().includes(q))
  );
  $('#cal-list').innerHTML = list.length
    ? list.map((s) => `
      <article class="card">
        <img src="${P(s.img)}" alt="" loading="lazy" />
        <h3>${esc(s.fn)}</h3>
        <p class="role">${esc(s.couple)}<br />${s.day} Dec · ${s.time}</p>
        <span class="badge">${esc(s.venue)}</span>
        <div class="oval"><img src="${P(s.oval)}" alt="" loading="lazy" /></div>
        <div class="more"><button data-shoot="${s.id}">More info</button><button class="plus${calState.notified.has(s.id) ? ' done' : ''}" data-notify="${s.id}" title="Remind crew on WhatsApp">${calState.notified.has(s.id) ? '✓' : '+'}</button></div>
      </article>`).join('')
    : `<p class="cal-empty">No shoots match. Try another date or function.</p>`;
  $('#cal-count').textContent = `${list.length} of ${shoots.length} shoots this month`;
}
renderCalendar();

$('#cal-couples').addEventListener('click', (e) => { const b = e.target.closest('[data-couple]'); if (!b) return; calState.couple = b.dataset.couple; renderCalendar(); });
$('#cal-dates').addEventListener('click', (e) => { const b = e.target.closest('[data-day]'); if (!b) return; const d = +b.dataset.day; calState.day = calState.day === d ? null : d; renderCalendar(); });
$('#cal-tags').addEventListener('click', (e) => { const b = e.target.closest('[data-fn]'); if (!b) return; const f = b.dataset.fn; calState.fns.has(f) ? calState.fns.delete(f) : calState.fns.add(f); renderCalendar(); });
$('#cal-q').addEventListener('input', (e) => { calState.q = e.target.value; renderCalendar(); });
$('#cal-list').addEventListener('click', (e) => {
  const n = e.target.closest('[data-notify]');
  if (n) {
    const id = +n.dataset.notify; const s = shoots.find((x) => x.id === id);
    if (calState.notified.has(id)) { calState.notified.delete(id); toast('Reminder cancelled'); }
    else { calState.notified.add(id); toast(`WhatsApp reminder set for ${s.crew.length} crew · ${s.fn}, ${s.day} Dec`); }
    renderCalendar(); return;
  }
  const m = e.target.closest('[data-shoot]');
  if (m) openShoot(+m.dataset.shoot);
});
function openShoot(id) {
  const s = shoots.find((x) => x.id === id);
  $('#shoot-in').innerHTML = `
    <button class="x" value="cancel" aria-label="Close">×</button>
    <p class="eyebrow">${esc(s.couple)}</p>
    <h3 class="display sm">${esc(s.fn)}</h3>
    <img class="shoot-img" src="${P(s.img)}" alt="" />
    <div class="kv">
      <div><span>When</span><b>${s.day} Dec · ${s.time}</b></div>
      <div><span>Where</span><b>${esc(s.place)}</b></div>
      ${s.crew.map((c) => `<div><span>${crew[c].role}</span><b>${crew[c].name}</b></div>`).join('')}
    </div>
    <button type="button" class="pill-btn dark wide" data-notify-dialog="${s.id}">Remind crew on WhatsApp</button>`;
  $('#shoot').showModal();
}
$('#shoot').addEventListener('click', (e) => {
  const b = e.target.closest('[data-notify-dialog]');
  if (!b) return;
  calState.notified.add(+b.dataset.notifyDialog);
  renderCalendar(); $('#shoot').close(); toast('Crew will get a WhatsApp reminder the evening before');
});

// starburst (reference 2 footer mark)
$('.burst').innerHTML = Array.from({ length: 24 }, (_, i) => {
  const a = (i / 24) * Math.PI * 2, r1 = i % 2 ? 10 : 4, r2 = 28;
  return `<line x1="${30 + Math.cos(a) * r1}" y1="${30 + Math.sin(a) * r1}" x2="${30 + Math.cos(a) * r2}" y2="${30 + Math.sin(a) * r2}"/>`;
}).join('');

// ---------- 3 WEDDINGS & CLIENTS (reference 3) ----------
const weddings = [
  { couple: 'Ananya & Rohan', city: 'Udaipur', dates: '3–6 Dec', status: 'Shooting · 2 of 5 functions', crew: ['AK', 'NM', 'RS'], n: 5, active: true, due: '₹1,20,000', dueOn: 'due 10 Dec', phone: '+91 98xxx 10234' },
  { couple: 'Meera & Arjun', city: 'Jaipur', dates: '14–16 Nov', status: 'Editing · 186 picks', crew: ['PS', 'KV'], n: 186, active: true, glass: true, due: '₹40,000', dueOn: 'due on delivery', phone: '+91 99xxx 55120' },
  { couple: 'Priya & Kabir', city: 'Mumbai', dates: '1–2 Nov', status: 'Couple picking · 92 of 300', crew: ['AK'], n: 92, active: true, due: '₹25,000', dueOn: 'due 30 Nov', phone: '+91 97xxx 88211' },
  { couple: 'Isha & Varun', city: 'Delhi', dates: '6–7 Dec', status: 'Booked · advance paid', crew: ['NM', 'RS'], n: 2, active: true, glass: true, due: '₹0', dueOn: 'next due 1 Dec', phone: '+91 98xxx 30777' },
  { couple: 'Sara & Dev', city: 'Goa', dates: '18–19 Oct', status: 'Delivered · 412 guests found photos', crew: ['AK', 'PS'], n: 412, active: false, due: 'Paid', dueOn: 'in full', phone: '+91 90xxx 61200' },
];
const wState = { view: 'weddings', activeOnly: true, q: '' };
const av = (codes) => `<div class="avs">${codes.map((c) => `<span style="background:${crew[c].color}" title="${crew[c].name}">${c}</span>`).join('')}</div>`;

function renderTiles() {
  const q = wState.q.toLowerCase();
  const list = weddings.filter((w) => (!wState.activeOnly || w.active) && (!q || (w.couple + w.city).toLowerCase().includes(q)));
  $('#n-weddings').textContent = weddings.length;
  $('#n-clients').textContent = weddings.length;
  let html = '';
  if (wState.view === 'weddings') {
    html += `<button class="wt glass add" data-action="new-wedding"><b>+</b>New wedding</button>`;
    list.forEach((w, i) => {
      html += `<a class="wt${w.glass ? ' glass' : ''}" href="#albums" data-album="${esc(w.couple)}"><span class="ico">${i % 2 ? '··' : '|||'}</span><h4>${esc(w.couple)}</h4><p>${esc(w.status)}<br />${esc(w.dates)} · ${esc(w.city)}</p><div class="foot">${av(w.crew)}<span class="count">${w.n}</span></div></a>`;
      if (i === 1) html += `<div class="wt"><span class="ico">··</span><h4>Weekly uploads</h4><p>2,140 photos this week</p><div class="bars">${[14,22,30,18,40,52,36,60,44,28,70,90,64,48,30,26,58,80,100,72,50,38,46,62].map((h, k) => `<i class="${h > 75 ? 'hi' : ''}" style="height:${h}%"></i>`).join('')}</div><div class="foot" style="margin-top:12px">${av(['AK', 'NM'])}<a class="play" href="#albums" aria-label="Open uploads">▶</a></div></div>`;
    });
    html += `<a class="wt preview" href="#albums"><div class="row">Live gallery <em>Ananya &amp; Rohan</em></div><div class="shots"><img src="${P('haldi-joy')}" alt="" /><img src="${P('mehndi-pair')}" alt="" /></div><div class="foot" style="margin-top:12px">${av(['AK', 'RS'])}<span class="count">214</span></div></a>`;
  } else {
    html += `<button class="wt glass add" data-action="new-wedding"><b>+</b>Add client</button>`;
    list.forEach((w) => {
      html += `<div class="wt${w.glass ? ' glass' : ''}"><span class="ico">··</span><h4>${esc(w.couple)}</h4><p>${esc(w.phone)}</p><div class="due">${esc(w.due)}</div><p style="margin-top:0">${esc(w.dueOn)}</p><div class="foot">${w.due === 'Paid' || w.due === '₹0' ? `<span class="mini">Up to date</span>` : `<button class="mini" data-remind="${esc(w.couple)}">Remind on WhatsApp</button>`}<span class="count">₹</span></div></div>`;
    });
  }
  $('#tiles').innerHTML = html;
  $$('#w-seg button').forEach((b) => b.classList.toggle('on', b.dataset.view === wState.view));
}
renderTiles();

$('#dock').innerHTML =
  Object.entries(crew).map(([k, c], i) => `<span class="p" style="background:${c.color}" data-tip="${c.name} · ${c.role}${i === 3 ? ' · 186 photos to edit' : ''}">${k}${i === 3 ? '<span class="dot"></span>' : ''}</span>`).join('') +
  `<span class="more">+3</span>`;

$('#w-seg').addEventListener('click', (e) => { const b = e.target.closest('[data-view]'); if (!b) return; wState.view = b.dataset.view; renderTiles(); });
$('#w-switch').addEventListener('click', (e) => {
  wState.activeOnly = !wState.activeOnly;
  e.currentTarget.setAttribute('aria-pressed', wState.activeOnly);
  $('#w-switch-label').textContent = wState.activeOnly ? 'Active only' : 'All weddings';
  renderTiles();
});
$('#w-q').addEventListener('input', (e) => { wState.q = e.target.value; renderTiles(); });
$('#tiles').addEventListener('click', (e) => {
  const r = e.target.closest('[data-remind]');
  if (r) { toast(`Payment reminder sent to ${r.dataset.remind} on WhatsApp`); return; }
  const a = e.target.closest('[data-album]');
  if (a) setAlbumCouple(a.dataset.album);
});
// "Clients" links elsewhere switch the view
$$('[data-view="clients"]').forEach((l) => l.tagName === 'A' && l.addEventListener('click', () => { wState.view = 'clients'; renderTiles(); }));

// ---------- 4 ALBUMS (reference 4) ----------
const photos = [
  { img: 'bride-portrait', fn: 'Reception', me: true },
  { img: 'hands-mehndi', fn: 'Mehndi' },
  { img: 'haldi-joy', fn: 'Haldi', label: 'Haldi morning' },
  { img: 'couple', fn: 'Wedding', me: true },
  { img: 'bride-veil', fn: 'Wedding' },
  { img: 'bride-sisters', fn: 'Haldi', me: true },
  { img: 'mehndi-green', fn: 'Mehndi' },
  { img: 'decor', fn: 'Sangeet' },
  { img: 'pheras', fn: 'Wedding', me: true },
  { img: 'haldi-face', fn: 'Haldi' },
  { img: 'bride-blue', fn: 'Sangeet', me: true },
  { img: 'lehenga', fn: 'Wedding' },
  { img: 'mehndi-pair', fn: 'Mehndi' },
  { img: 'haldi-family', fn: 'Haldi', me: true },
  { img: 'bride-red', fn: 'Reception' },
  { img: 'ritual', fn: 'Wedding' },
  { img: 'turmeric', fn: 'Haldi' },
  { img: 'bride-flowers', fn: 'Wedding', me: true },
  { img: 'couple-hands', fn: 'Reception' },
  { img: 'mehndi-hand', fn: 'Mehndi' },
  { img: 'bride-dress', fn: 'Reception' },
  { img: 'haldi-dance', fn: 'Haldi' },
  { img: 'haldi-chair', fn: 'Haldi' },
  { img: 'bride-back', fn: 'Sangeet' },
  { img: 'haldi-puja', fn: 'Haldi' },
];
const aState = { fn: 'All', picks: new Set(['couple', 'bride-veil', 'pheras', 'bride-red', 'haldi-joy']), mine: false, face: null };
const albumFns = ['All', 'Haldi', 'Mehndi', 'Sangeet', 'Wedding', 'Reception'];
const heart = `<svg viewBox="0 0 24 24"><path d="M12 20.5s-7.5-4.6-7.5-10.4A4.3 4.3 0 0 1 12 7.4a4.3 4.3 0 0 1 7.5 2.7c0 5.8-7.5 10.4-7.5 10.4z"/></svg>`;

function renderAlbum() {
  $('#alb-seg').innerHTML = albumFns.map((f) => `<button class="${aState.fn === f ? 'on' : ''}" data-afn="${f}">${f}</button>`).join('');
  const list = photos.filter((p) => (!aState.mine || p.me) && (aState.fn === 'All' || p.fn === aState.fn));
  $('#masonry').innerHTML = list.map((p) => `
    <figure class="ph">
      <img src="${P(p.img)}" alt="${p.fn}" loading="lazy" />
      <span class="fn">${p.fn}</span>
      ${p.label && !aState.mine ? `<span class="lbl">${p.label} <span>→</span></span>` : ''}
      <button class="heart${aState.picks.has(p.img) ? ' on' : ''}" data-pick="${p.img}" aria-label="Pick for album">${heart}</button>
    </figure>`).join('');
  $('#pick-n').textContent = aState.picks.size;
  $('#pickbar').classList.toggle('hide', aState.mine);
  $('#found').hidden = !aState.mine;
  if (aState.mine) {
    const n = photos.filter((p) => p.me).length;
    $('#found-title').textContent = `We found ${n} photos of you`;
    $('#found-face').src = aState.face || P('bride-sisters');
  }
}
renderAlbum();

function setAlbumCouple(name) {
  const w = weddings.find((x) => x.couple === name);
  if (w) $('#alb-sub').textContent = `${w.couple} · ${w.dates} · ${w.city}`;
}

$('#alb-seg').addEventListener('click', (e) => { const b = e.target.closest('[data-afn]'); if (!b) return; aState.fn = b.dataset.afn; renderAlbum(); });
$('#masonry').addEventListener('click', (e) => {
  const b = e.target.closest('[data-pick]');
  if (!b) return;
  const k = b.dataset.pick;
  aState.picks.has(k) ? aState.picks.delete(k) : aState.picks.add(k);
  b.classList.toggle('on');
  $('#pick-n').textContent = aState.picks.size;
});

// ---------- selfie flow (guest) ----------
const dlg = $('#selfie');
function openSelfie(family = false) {
  $('#selfie-title').textContent = family ? 'Add family' : 'Find your photos';
  $('#face-img').hidden = true; $('#face-icon').style.display = ''; $('#scan').hidden = true;
  $('#selfie-go').disabled = false;
  dlg.showModal();
}
function runMatch(src) {
  $('#face-img').src = src; $('#face-img').hidden = false; $('#face-icon').style.display = 'none';
  $('#scan').hidden = false; $('#selfie-go').disabled = true;
  setTimeout(() => {
    dlg.close();
    aState.mine = true; aState.fn = 'All'; aState.face = src;
    renderAlbum();
    document.getElementById('albums').scrollIntoView({ behavior: 'smooth' });
  }, 1600);
}
$('#selfie-go').addEventListener('click', () => $('#selfie-file').click());
$('#selfie-file').addEventListener('change', (e) => {
  const f = e.target.files[0]; if (!f) return;
  const r = new FileReader(); r.onload = () => runMatch(r.result); r.readAsDataURL(f);
  e.target.value = '';
});
$('#selfie-sample').addEventListener('click', () => runMatch(P('bride-sisters')));

// ---------- new wedding ----------
$('#newwed').addEventListener('close', () => {
  if ($('#newwed').returnValue !== 'ok') return;
  const f = new FormData($('#newwed-form'));
  weddings.unshift({ couple: f.get('couple'), city: f.get('city'), dates: f.get('dates'), status: 'Booked · just added', crew: ['AK'], n: 0, active: true, due: '₹0', dueOn: 'no payment set', phone: f.get('phone') || 'No number yet' });
  $('#newwed-form').reset();
  wState.view = 'weddings'; renderTiles();
  toast(`${weddings[0].couple} added`);
  document.getElementById('weddings').scrollIntoView({ behavior: 'smooth' });
});

// ---------- credits ----------
const credits = {
  'bride-veil': 'Indian Bride with viel on wedding day.jpg', 'bride-red': 'Indian Bride on wedding day.jpg', 'bride-portrait': 'Indian Bride on wedding day 5.jpg', 'bride-blue': 'Indian Bride on wedding day 3.jpg', 'bride-flowers': 'Indian Bride on wedding day 1.jpg', 'bride-sisters': 'Indian Bride with sister on wedding day.jpg', 'bride-dress': 'Indian Bride dress on wedding day.jpg', 'bride-back': 'Indian Bride back.jpg', couple: 'Indian newly wed couple.jpg', 'couple-hands': 'Indian wedding couple.jpg', pheras: 'Bride and Groom During Pair Pujan Rasam.jpg', 'hands-mehndi': 'Bride And Groom After An Indian Wedding (156684579).jpeg', ritual: 'Indian Culture Wedding (5) 01.jpg', 'haldi-family': 'Haldi Ceremony - An Indian Wedding Ritual.jpg', 'haldi-face': 'Haldi ceremony.jpg', 'haldi-joy': 'Pithi ( Haldi Ceremony ).jpg', 'haldi-dance': 'Haldi Sparkle.jpg', 'haldi-chair': 'Haldi ceremony 7.jpg', 'haldi-puja': 'Haldi Ceremony In Garhwali Marriage 03.jpg', 'mehndi-hand': '202401 Mehndi done in Sri Lanka.jpg', 'mehndi-green': 'Mehndi hands.jpg', 'mehndi-pair': 'Mehndi front.JPG', lehenga: 'Indian Wedding Couple (Unsplash).jpg', decor: 'Tent as decoration at a Haldi ceremony in South India 02.jpg', turmeric: 'Raw turmeric paste for haldi ceremony in Indian wedding.jpg',
};
function openCredits() {
  $('#credits-in').innerHTML = `<button class="x" value="cancel" aria-label="Close">×</button><h3 class="display sm">Credits</h3><p class="muted">Photos by Wikimedia Commons contributors. Open each file for its author and licence.</p><div class="credits-list">${Object.values(credits).map((f) => `<a target="_blank" rel="noopener" href="https://commons.wikimedia.org/wiki/File:${encodeURIComponent(f.replace(/ /g, '_'))}">${esc(f)}</a>`).join('<br />')}</div>`;
  $('#credits').showModal();
}

// ---------- actions ----------
document.addEventListener('click', async (e) => {
  const a = e.target.closest('[data-action]');
  if (!a) return;
  const act = a.dataset.action;
  if (act !== 'credits' && a.tagName === 'A') e.preventDefault();
  switch (act) {
    case 'new-wedding': $('#newwed').showModal(); break;
    case 'upload': toast('Choose folders: Haldi, Mehndi, Sangeet… each goes to its function'); break;
    case 'close-notice': $('#notice').classList.add('gone'); break;
    case 'assign-picks': $('#notice').classList.add('gone'); toast('186 picks sent to Pooja Shah (editor) · due 26 Nov'); break;
    case 'selfie': openSelfie(); break;
    case 'family': openSelfie(true); break;
    case 'show-all': aState.mine = false; renderAlbum(); break;
    case 'send-picks': toast(`${aState.picks.size} picks sent to the studio`); break;
    case 'whatsapp': {
      const n = photos.filter((p) => p.me).length;
      window.open(`https://wa.me/?text=${encodeURIComponent(`My ${n} photos from Ananya & Rohan's wedding: ${location.origin}/#albums`)}`, '_blank', 'noopener');
      break;
    }
    case 'download': {
      const mine = photos.filter((p) => p.me);
      toast(`Downloading ${mine.length} photos`);
      for (const p of mine) {
        const l = document.createElement('a'); l.href = P(p.img); l.download = `${p.img}.jpg`; document.body.appendChild(l); l.click(); l.remove();
        await new Promise((r) => setTimeout(r, 250));
      }
      break;
    }
    case 'credits': e.preventDefault(); openCredits(); break;
  }
});

// ---------- right rail: active section ----------
const links = $$('.rail a');
const io = new IntersectionObserver((entries) => {
  entries.forEach((en) => { if (en.isIntersecting) links.forEach((l) => l.classList.toggle('on', l.dataset.sec === en.target.id)); });
}, { threshold: 0.45 });
$$('section').forEach((s) => io.observe(s));
