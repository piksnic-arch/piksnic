import assert from 'node:assert/strict';
import { chromium } from '/opt/mind-playwright/node_modules/playwright/index.mjs';

const base = process.env.TEST_BASE;
assert(base, 'Set TEST_BASE to a local draft');
const browser = await chromium.launch({ headless: true });
try {
  // The site owner (allowed to change the layout: LAYOUT_EDITORS on the test server) and an ordinary customer.
  const OWNER = { email: 'layout-owner@test.local', password: 'Local-calendar-check-42!' };
  const context = await browser.newContext();
  let response = await context.request.post(base + '/api/signup', { headers: { Origin: base }, data: { role: 'photographer', name: 'Layout Owner', studio: 'Layout Owner', ...OWNER } });
  if (!response.ok()) response = await context.request.post(base + '/api/login', { headers: { Origin: base }, data: OWNER });
  assert(response.ok(), await response.text());
  const meta = await (await context.request.get(base + '/api/layout/calendar-reminders')).json();
  assert.equal(meta.can_edit, true, 'owner may edit the layout (start the test server with --var LAYOUT_EDITORS:layout-owner@test.local)');
  assert((await context.request.delete(base + '/api/layout/calendar-reminders', { headers: { Origin: base } })).ok(), 'clear earlier layout');
  const custCtx = await browser.newContext();
  assert((await custCtx.request.post(base + '/api/signup', { headers: { Origin: base }, data: { role: 'photographer', name: 'Customer', studio: 'Customer', email: `calendar-${Date.now()}@test.local`, password: 'Local-calendar-check-42!' } })).ok());
  assert.equal((await (await custCtx.request.get(base + '/api/layout/calendar-reminders')).json()).can_edit, false, 'customers may not edit');
  assert.equal((await custCtx.request.put(base + '/api/layout/calendar-reminders', { headers: { Origin: base }, data: { x: 0, y: 0, pw: 900 } })).status(), 403, 'customer cannot save a layout');
  const cust = await custCtx.newPage();
  await cust.setViewportSize({ width: 1280, height: 1000 });
  // With nothing saved, customers get the built-in starting layout (the owner's draft layout).
  await cust.goto(base + '/studio/calendar'); await cust.locator('.reminder-card').waitFor();
  assert.equal((await cust.locator('.reminder-card h3').textContent()).trim(), 'Your personal assistant, right on WhatsApp.', 'starting title');
  assert.equal(await cust.locator('.reminder-card').evaluate((el) => el.classList.contains('floating')), true, 'starting spot');
  // The rest of this test starts from the plain original box.
  assert((await context.request.put(base + '/api/layout/calendar-reminders', { headers: { Origin: base }, data: { pw: 900 } })).ok(), 'plain original box');
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const card = page.locator('.reminder-card');
  const pad = page.locator('#view > .pad');
  const rel = async () => {
    const [c, p] = [await card.boundingBox(), await pad.boundingBox()];
    return { x: c.x - p.x, y: c.y - p.y, w: c.width, h: c.height, pw: p.width, ph: p.height };
  };
  const settle = () => page.waitForFunction(() => !document.documentElement.dataset.layoutSaving);
  const inside = (r) => r.x >= -1 && r.y >= -1 && r.x + r.w <= r.pw + 1 && r.y + r.h <= r.ph + 1;

  await page.setViewportSize({ width: 1280, height: 1000 });
  // Customer view: clean box, no controls, cannot be moved or resized, even with ?edit.
  for (const route of ['/studio/calendar', '/studio/calendar?edit']) {
    await cust.goto(base + route);
    const cc = cust.locator('.reminder-card');
    await cc.waitFor();
    assert.equal(await cust.locator('.reminder-edit-bar, [data-rz], .reminder-handle').count(), 0, 'no edit controls for customers ' + route);
    for (const t of ['Drag to move', 'Reset position', 'Reset size', 'Move', 'Done']) assert.equal(await cc.getByText(t, { exact: true }).count(), 0, `no "${t}" label`);
    assert.equal(await cc.evaluate((el) => getComputedStyle(el).touchAction), 'auto', 'phones can scroll past the box');
    const b0 = await cc.boundingBox(); await cust.mouse.move(b0.x + 200, b0.y + 60); await cust.mouse.down(); await cust.mouse.move(b0.x + 400, b0.y + 300, { steps: 8 }); await cust.mouse.up();
    const b1 = await cc.boundingBox(); assert(Math.abs(b1.x - b0.x) < 1 && Math.abs(b1.y - b0.y) < 1, 'customers cannot drag');
    await cc.screenshot({ path: '/tmp/card-customer.png' });
  }
  console.log('PASS customer view: no buttons or labels, not draggable, page scrolls on phones');
  await page.goto(base + '/studio/calendar?edit');
  await card.waitFor();
  assert.equal(await page.locator('.reminder-edit-bar').count(), 1, 'edit controls with ?edit');
  assert.equal(await card.evaluate((el) => el.classList.contains('floating')), false, 'starts in its normal place');
  // Text editing: title, badge and lines can be changed, added and removed; customers see the result.
  {
    const title = card.locator('[data-edit-text="title"]');
    await title.click(); await page.keyboard.press('Control+A'); await page.keyboard.type('Reminders on WhatsApp'); await page.keyboard.press('Enter');
    await page.getByRole('button', { name: '+ Add line', exact: true }).click();
    await page.keyboard.type('Second line here'); await page.keyboard.press('Enter');
    await settle();
    assert.equal(await card.locator('[data-edit-line]').count(), 2, 'line added');
    await card.locator('[data-line-del="0"]').click(); await settle();
    assert.deepEqual(await card.locator('[data-edit-line]').allTextContents(), ['Second line here'], 'first line removed');
    await cust.goto(base + '/studio/calendar'); const cc = cust.locator('.reminder-card'); await cc.waitFor();
    assert.equal((await cc.locator('h3').textContent()).trim(), 'Reminders on WhatsApp', 'customer sees new title');
    assert.deepEqual((await cc.locator('.reminder-line').allTextContents()).map((t) => t.trim()), ['Second line here'], 'customer sees edited lines');
    assert.equal(await cc.locator('[contenteditable], [data-line-del]').count(), 0, 'customer cannot edit text');
    await page.getByRole('button', { name: 'Reset text', exact: true }).click(); await settle();
    assert.equal((await card.locator('[data-edit-text="title"]').textContent()).trim(), 'WhatsApp Reminders', 'reset text');
    console.log('PASS text editing: change title, add and remove lines, customers see it, reset text');
  }
  const start = await rel();

  // Mouse: drag diagonally (right and down) by the handle.
  const handle = page.locator('.reminder-handle');
  let h = await handle.boundingBox();
  await page.mouse.move(h.x + 20, h.y + h.height / 2);
  await page.mouse.down();
  await page.mouse.move(h.x + 20 + 150, h.y + h.height / 2 + 220, { steps: 12 });
  await page.mouse.up();
  const moved = await rel();
  const maxX = moved.pw - moved.w;
  assert(Math.abs(moved.x - Math.min(start.x + 150, maxX)) < 3 && Math.abs(moved.y - start.y - 220) < 3, `moved right+down: ${JSON.stringify([start, moved])}`);
  assert(inside(moved), 'stays inside the page panel');

  // Mouse: drag by an empty part of the card body to the left and up (text itself is for typing in edit mode).
  const lineBox = await page.getByText('Your personal assistant, right on WhatsApp.').boundingBox(), cb0 = await card.boundingBox();
  const b = { x: cb0.x + cb0.width - 90, y: lineBox.y };
  await page.mouse.move(b.x + 10, b.y + 5);
  await page.mouse.down();
  await page.mouse.move(b.x + 10 - 100, b.y + 5 - 80, { steps: 10 });
  await page.mouse.up();
  const moved2 = await rel();
  assert(Math.abs(moved2.x - Math.max(0, moved.x - 100)) < 3 && Math.abs(moved2.y - (moved.y - 80)) < 3, `moved left+up: ${JSON.stringify([moved, moved2])}`);
  // With a narrower card it moves freely sideways too.
  await page.evaluate(() => { document.querySelector('.reminder-card').style.width = '320px'; });
  h = await handle.boundingBox();
  const n0 = await rel();
  await page.mouse.move(h.x + 20, h.y + 10); await page.mouse.down();
  await page.mouse.move(h.x + 20 + 300, h.y + 10 + 40, { steps: 10 }); await page.mouse.up();
  const n1 = await rel();
  assert(Math.abs(n1.x - n0.x - 300) < 3 && Math.abs(n1.y - n0.y - 40) < 3, `moved sideways: ${JSON.stringify([n0, n1])}`);
  await page.evaluate((w) => { document.querySelector('.reminder-card').style.width = w + 'px'; }, start.w);

  // Dragging far outside is clamped inside the panel.
  h = await handle.boundingBox();
  await page.mouse.move(h.x + 20, h.y + 10);
  await page.mouse.down();
  await page.mouse.move(h.x + 3000, h.y + 3000, { steps: 8 });
  await page.mouse.up();
  const edge = await rel();
  assert(inside(edge), `clamped inside: ${JSON.stringify(edge)}`);

  // Saved after reload and after month change.
  await settle(); await page.reload(); await card.waitFor();
  const reloaded = await rel();
  assert(Math.abs(reloaded.x - edge.x) < 3 && Math.abs(reloaded.y - edge.y) < 3, 'position saved after reload');
  await page.getByRole('button', { name: 'Next month', exact: true }).click();
  const nextMonth = await rel();
  assert(Math.abs(nextMonth.x - edge.x) < 3 && Math.abs(nextMonth.y - edge.y) < 3, 'position kept after month change');

  // Keyboard: arrow keys on the handle move it.
  await page.getByRole('button', { name: 'Reset position', exact: true }).click();
  assert.equal(await card.evaluate((el) => el.classList.contains('floating')), false, 'reset returns to normal place');
  const home = await rel();
  assert(Math.abs(home.x - start.x) < 3 && Math.abs(home.y - start.y) < 3, 'reset restores original spot');
  await handle.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  const keyed = await rel();
  assert(Math.abs(keyed.x - home.x - 10) < 3 && Math.abs(keyed.y - home.y - 10) < 3, 'arrow keys move it');
  await page.screenshot({ path: '/tmp/calendar-free-1280.png', fullPage: true });
  console.log('PASS mouse: drag anywhere (handle and body), clamped to panel, saved after reload and month change, reset, arrow keys');

  // Resize still works while floating, and is saved.
  const before = await rel();
  const grip = await page.locator('[data-reminder-resize]').boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x - 250, grip.y + 120, { steps: 10 });
  await page.mouse.up();
  const after = await rel();
  assert(after.w < before.w - 200 && after.h > before.h + 100, `resized: ${JSON.stringify([before, after])}`);
  assert(Math.abs(after.x - before.x) < 3 && Math.abs(after.y - before.y) < 3, 'resizing does not move the card');
  await settle(); await page.reload(); await card.waitFor();
  const afterReload = await rel();
  assert(Math.abs(afterReload.w - after.w) < 2 && Math.abs(afterReload.h - after.h) < 2, 'size saved');
  await page.getByRole('button', { name: 'Reset size', exact: true }).click();
  assert(await page.evaluate(() => { const c = document.querySelector('.reminder-card').getBoundingClientRect(), i = document.querySelector('.reminder-inner').getBoundingClientRect(); return i.top >= c.top - 1 && i.bottom <= c.bottom + 1 && i.left >= c.left - 1 && i.right <= c.right + 1; }), 'content inside card after reset');
  console.log('PASS resize: works while floating, saved, reset size');

  // Every side and corner. Left/top keep the opposite edge fixed.
  await page.getByRole('button', { name: 'Reset position', exact: true }).click();
  h = await handle.boundingBox();
  await page.mouse.move(h.x + 20, h.y + 10); await page.mouse.down();
  await page.mouse.move(h.x + 20, h.y + 10 + 200, { steps: 8 }); await page.mouse.up();
  await page.evaluate(() => { const c = document.querySelector('.reminder-card'); c.style.width = '420px'; });
  h = await handle.boundingBox();
  await page.mouse.move(h.x + 20, h.y + 10); await page.mouse.down();
  await page.mouse.move(h.x + 20 + 150, h.y + 10, { steps: 8 }); await page.mouse.up();
  const dragEdge = async (dir, dx, dy) => {
    const box = await page.locator(`.reminder-card [data-rz="${dir}"]`).boundingBox();
    assert(box, `${dir} handle present`);
    const sx = box.x + box.width / 2, sy = box.y + box.height / 2;
    await page.mouse.move(sx, sy); await page.mouse.down();
    await page.mouse.move(sx + dx, sy + dy, { steps: 8 }); await page.mouse.up();
    return rel();
  };
  const near = (a, b, m) => assert(Math.abs(a - b) < 3, `${m}: ${a} vs ${b}`);
  let r0 = await rel(), r1;
  r1 = await dragEdge('e', 60, 0); near(r1.w, r0.w + 60, 'right edge widens'); near(r1.x, r0.x, 'right edge keeps left'); r0 = r1;
  r1 = await dragEdge('w', -50, 0); near(r1.w, r0.w + 50, 'left edge widens'); near(r1.x + r1.w, r0.x + r0.w, 'left edge keeps right side'); r0 = r1;
  r1 = await dragEdge('s', 0, 70); near(r1.h, r0.h + 70, 'bottom edge taller'); near(r1.y, r0.y, 'bottom keeps top'); r0 = r1;
  r1 = await dragEdge('n', 0, -40); near(r1.h, r0.h + 40, 'top edge taller'); near(r1.y + r1.h, r0.y + r0.h, 'top keeps bottom'); r0 = r1;
  r1 = await dragEdge('n', 0, 30); near(r1.h, r0.h - 30, 'top edge shorter'); r0 = r1;
  r1 = await dragEdge('ne', 20, -20); near(r1.w, r0.w + 20, 'ne wider'); near(r1.h, r0.h + 20, 'ne taller'); r0 = r1;
  r1 = await dragEdge('nw', -20, -20); near(r1.w, r0.w + 20, 'nw wider'); near(r1.h, r0.h + 20, 'nw taller'); near(r1.x + r1.w, r0.x + r0.w, 'nw keeps right'); r0 = r1;
  r1 = await dragEdge('sw', 30, 30); near(r1.w, r0.w - 30, 'sw narrower'); near(r1.h, r0.h + 30, 'sw taller'); r0 = r1;
  r1 = await dragEdge('se', -20, -10); near(r1.w, r0.w - 20, 'se narrower'); r0 = r1;
  r1 = await dragEdge('w', 2000, 0); assert(r1.w >= 159, 'minimum width from left'); r0 = r1;
  r1 = await dragEdge('n', 0, 2000); assert(r1.h >= 59, 'minimum height from top');
  // Content is scaled to fit inside the card, never clipped.
  const contentFits = () => page.evaluate(() => { const c = document.querySelector('.reminder-card').getBoundingClientRect(), i = document.querySelector('.reminder-inner').getBoundingClientRect(); return i.left >= c.left - 1 && i.top >= c.top - 1 && i.right <= c.right + 1 && i.bottom <= c.bottom + 1; });
  assert(await contentFits(), 'all content inside the card at the smallest size');
  assert(inside(r1), 'still inside after resizing');
  const final = await rel();
  await settle(); await page.reload(); await card.waitFor();
  const kept = await rel();
  near(kept.w, final.w, 'size saved'); near(kept.x, final.x, 'x saved'); near(kept.y, final.y, 'y saved');
  const logo = page.locator('.reminder-card img.wa-logo');
  assert(await logo.evaluate((img) => img.complete && img.naturalWidth > 0), 'logo loads');
  const lb = await logo.boundingBox(), tb = await page.locator('#whatsapp-reminders-title').boundingBox();
  assert(lb.x + lb.width <= tb.x + 1 && Math.abs((lb.y + lb.height / 2) - (tb.y + tb.height / 2)) < 10 * Math.max(1, lb.width / 36), 'logo sits left of the title');
  await page.locator('.reminder-card').screenshot({ path: '/tmp/calendar-card.png' });
  console.log('PASS resize from all 4 sides and 4 corners, opposite edge fixed, minimums, saved; logo shown');
  await page.getByRole('button', { name: 'Reset size', exact: true }).click();

  // Proportional scaling: everything grows and shrinks together.
  { const r = await rel(); assert(inside(r), 'reset size keeps the card inside the page ' + JSON.stringify(r)); }
  assert.equal(await page.getByText("we'll make sure you never miss a thing").count(), 0, 'second sentence removed');
  const measure = () => page.evaluate(() => {
    const g = (s) => document.querySelector(s).getBoundingClientRect();
    return { card: g('.reminder-card').width, title: g('#whatsapp-reminders-title').height, logo: g('.wa-logo').width, badge: g('.reminder-card .badge').width, text: g('.reminder-inner > p').height };
  });
  const m0 = await measure();
  assert(await contentFits(), 'default fits');
  let se = await page.locator('.reminder-card [data-rz="se"]').boundingBox();
  const cb = await card.boundingBox();
  // Shrink to about 60% keeping the shape.
  await page.mouse.move(se.x + se.width / 2, se.y + se.height / 2); await page.mouse.down();
  await page.mouse.move(se.x + se.width / 2 - cb.width * 0.4, se.y + se.height / 2 - cb.height * 0.4, { steps: 10 }); await page.mouse.up();
  const m1 = await measure();
  const ratio = m1.logo / m0.logo;
  assert(ratio > 0.5 && ratio < 0.7, `logo scaled down: ${ratio}`);
  for (const k of ['title', 'badge', 'text']) assert(Math.abs(m1[k] / m0[k] - ratio) < 0.04, `${k} scaled with logo: ${m1[k] / m0[k]} vs ${ratio}`);
  assert(await contentFits(), 'small fits');
  await page.locator('.reminder-card').screenshot({ path: '/tmp/card-small.png' });
  // Grow larger than default.
  await page.getByRole('button', { name: 'Reset position', exact: true }).click();
  se = await page.locator('.reminder-card [data-rz="se"]').boundingBox();
  const cb1 = await card.boundingBox();
  await page.mouse.move(se.x + se.width / 2, se.y + se.height / 2); await page.mouse.down();
  await page.mouse.move(se.x + se.width / 2 + (760 - cb1.width), se.y + se.height / 2 + (230 - cb1.height), { steps: 10 }); await page.mouse.up();
  const m2 = await measure();
  assert(m2.logo > m0.logo * 1.05, `logo bigger: ${m2.logo} vs ${m0.logo}`);
  for (const k of ['title', 'badge', 'text']) assert(Math.abs(m2[k] / m0[k] - m2.logo / m0.logo) < 0.04, `${k} grew with logo`);
  assert(await contentFits(), 'large fits');
  await settle(); await page.reload(); await card.waitFor();
  const m3 = await measure();
  assert(Math.abs(m3.logo - m2.logo) < 1, 'scaled size kept after reload');
  await page.locator('.reminder-card').screenshot({ path: '/tmp/card-large.png' });
  await page.getByRole('button', { name: 'Reset size', exact: true }).click();
  const m4 = await measure();
  assert(Math.abs(m4.logo - m0.logo) < 1, 'reset size restores normal scale');
  // Bigger, easy-to-see Coming soon badge.
  const badge = await page.locator('.reminder-card .badge').evaluate((el) => { const cs = getComputedStyle(el); const r = el.getBoundingClientRect(); return { size: parseFloat(cs.fontSize), bg: cs.backgroundColor, h: r.height, text: el.textContent }; });
  assert.equal(badge.text, 'Coming soon');
  assert(badge.size >= 15 && badge.h >= 30, `badge big: ${JSON.stringify(badge)}`);
  assert.equal(badge.bg, 'rgb(37, 211, 102)', 'badge is WhatsApp green');
  // The owner's layout is what every customer sees.
  {
    const hb = await handle.boundingBox();
    await page.mouse.move(hb.x + 10, hb.y + hb.height / 2); await page.mouse.down(); await page.mouse.move(hb.x + 260, hb.y + 140, { steps: 8 }); await page.mouse.up();
    const g = await page.locator('.reminder-card [data-rz="e"]').boundingBox();
    await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2); await page.mouse.down(); await page.mouse.move(g.x - 120, g.y + g.height / 2, { steps: 6 }); await page.mouse.up();
    await settle();
    const own = await rel();
    await cust.goto(base + '/studio/calendar');
    const cc = cust.locator('.reminder-card'); await cc.waitFor();
    const [c, p] = [await cc.boundingBox(), await cust.locator('#view > .pad').boundingBox()];
    assert(Math.abs(c.x - p.x - own.x) < 3 && Math.abs(c.y - p.y - own.y) < 3 && Math.abs(c.width - own.w) < 3 && Math.abs(c.height - own.h) < 3, `customer sees owner layout ${JSON.stringify([own, c, p])}`);
    await cust.setViewportSize({ width: 390, height: 900 }); await cust.reload(); await cc.waitFor();
    const [c2, p2] = [await cc.boundingBox(), await cust.locator('#view > .pad').boundingBox()];
    assert(c2.x >= p2.x - 1 && c2.x + c2.width <= p2.x + p2.width + 1, 'owner layout fits a phone');
    assert.equal(await cc.evaluate((el) => el.classList.contains('floating')), false, 'on a phone the box sits in its normal place');
    assert(parseFloat(await cc.evaluate((el) => getComputedStyle(el).getPropertyValue('--reminder-scale'))) > 0.45, 'text readable on a phone');
    { const calBox = await cust.locator('.cal2').first().boundingBox(); assert(c2.y + c2.height <= calBox.y + 1 || c2.y >= calBox.y + calBox.height - 1, 'box does not cover the calendar on a phone'); }
    assert(await cust.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scrolling for customer phone');
    await cc.screenshot({ path: '/tmp/card-old-saved.png' });
    console.log('PASS customers see the owner layout (same spot and size; scaled to fit phones)');
  }
  await page.locator('.reminder-card').screenshot({ path: '/tmp/card-old-saved.png' });
  await page.getByRole('button', { name: 'Reset size', exact: true }).click();
  await page.getByRole('button', { name: 'Reset position', exact: true }).click();
  await page.locator('.reminder-card').screenshot({ path: '/tmp/card-default.png' });
  {
    const before = await rel();
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    assert.equal(await page.locator('.reminder-edit-bar, [data-rz]').count(), 0, 'Done hides the controls');
    await settle(); await page.reload(); await card.waitFor();
    assert.equal(await page.locator('.reminder-edit-bar').count(), 0, 'stays out of edit mode after reload');
    const after = await rel();
    assert(Math.abs(after.x - before.x) < 3 && Math.abs(after.w - before.w) < 3, 'layout kept after leaving edit mode');
    await settle(); await page.goto(base + '/studio/calendar?edit'); await card.waitFor();
  }
  console.log('PASS proportional scaling: logo, title, badge, buttons and text scale together (smaller and larger), always fit, kept after reload, reset');

  // Touch on a phone-sized screen.
  await page.getByRole('button', { name: 'Reset position', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 900 });
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await settle(); await page.reload(); await card.waitFor();
  const phoneStart = await rel();
  h = await handle.boundingBox();
  const tx = h.x + 20, ty = h.y + h.height / 2;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: tx, y: ty }] });
  for (let i = 1; i <= 6; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: tx + i * 5, y: ty + i * 30 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const phoneMoved = await rel();
  assert(phoneMoved.y > phoneStart.y + 150, `touch moved down: ${JSON.stringify([phoneStart, phoneMoved])}`);
  assert(inside(phoneMoved), 'stays inside on phone');
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scrolling on phone');
  await page.screenshot({ path: '/tmp/calendar-free-390.png', fullPage: true });
  const sBox = await page.locator('.reminder-card [data-rz="s"]').boundingBox();
  const preTouch = await rel();
  const sx = sBox.x + sBox.width / 2, sy = sBox.y + sBox.height / 2;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: sx, y: sy }] });
  for (let i = 1; i <= 5; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: sx, y: sy + i * 12 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const postTouch = await rel();
  assert(postTouch.h > preTouch.h + 40, `touch resize taller: ${preTouch.h} -> ${postTouch.h}`);
  assert(Math.abs(postTouch.y - preTouch.y) < 3, 'touch resize did not move card');
  console.log('PASS touch on phone: drag moves card, stays inside, no sideways scroll, resize by bottom edge');
  assert.deepEqual(errors, [], 'no page errors');
} finally {
  await browser.close();
}
