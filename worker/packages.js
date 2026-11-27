// One-time manual payments only. No mandate, subscription, recurring charge or deletion.
export function addMonths(iso, months) {
  const d = new Date(iso), day = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString();
}
export async function packageInfo(env, wid) {
  const p = await env.DB.prepare('SELECT * FROM event_packages WHERE wedding_id = ?').bind(wid).first();
  if (!p) return null;
  const pending = await env.DB.prepare('SELECT * FROM package_payments WHERE wedding_id = ? AND paid_at IS NULL').bind(wid).first();
  return { ...p, active: p.expires_at > new Date().toISOString(), pending };
}
export async function packageRoute(req, env, user, path, { need, json, ownWedding, accessFor, body }) {
  let match = path.match(/^\/weddings\/(\d+)\/package(?:\/(request|confirm))?$/);
  if (!match) return null;
  const wid = +match[1], action = match[2];
  need(user, 401, 'Please log in');
  const w = await env.DB.prepare('SELECT * FROM weddings WHERE id = ?').bind(wid).first();
  need(w, 404, 'Project not found');
  const a = await accessFor(env, user, w);
  need(a && (a.owner || a.client), 403, 'Only the photographer or host can manage this package');
  if (req.method === 'GET' && !action) return json(await packageInfo(env, wid));
  const b = await body(req);
  if (req.method === 'PUT' && !action) {
    await ownWedding(env, user, wid);
    const name = String(b.name || '').trim().slice(0, 100);
    need(name && Number.isSafeInteger(b.photo_limit) && b.photo_limit > 0 && b.photo_limit <= 1000000, 400, 'Enter a package name and 1–1,000,000 photos');
    need(Number.isSafeInteger(b.months) && b.months >= 1 && b.months <= 120, 400, 'Choose 1–120 months');
    need(Number.isSafeInteger(b.amount) && b.amount > 0 && b.amount <= 100000000, 400, 'Enter a positive whole-rupee one-time price');
    const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM photos WHERE wedding_id = ?').bind(wid).first();
    need(b.photo_limit >= count.n, 400, 'The allowance cannot be smaller than the photos already stored');
    // Offers become immutable once created: paid entitlements cannot be silently changed.
    await env.DB.prepare('INSERT OR IGNORE INTO event_packages (wedding_id, name, photo_limit, months, amount) VALUES (?, ?, ?, ?, ?)').bind(wid, name, b.photo_limit, b.months, b.amount).run();
    return json(await packageInfo(env, wid));
  }
  const p = await packageInfo(env, wid);
  need(p, 404, 'No package offered yet');
  if (req.method === 'POST' && action === 'request') {
    need(a.client && !a.owner, 403, 'Only the client or host can report a payment');
    const reference = String(b.reference || '').trim().slice(0, 160);
    need(reference, 400, 'Enter the UPI transaction reference or payment details');
    await env.DB.prepare('INSERT OR IGNORE INTO package_payments (wedding_id, amount, months, reference) VALUES (?, ?, ?, ?)').bind(wid, p.amount, p.months, reference).run();
    return json(await packageInfo(env, wid));
  }
  if (req.method === 'POST' && action === 'confirm') {
    await ownWedding(env, user, wid);
    const payment = await env.DB.prepare('SELECT * FROM package_payments WHERE id = ? AND wedding_id = ?').bind(Number(b.payment_id) || 0, wid).first();
    need(payment, 404, 'Payment not found');
    if (payment.paid_at) return json(p); // Retrying a confirmation never grants a second extension.
    const expires = addMonths(p.active ? p.expires_at : new Date().toISOString(), payment.months);
    const results = await env.DB.batch([
      env.DB.prepare('UPDATE event_packages SET expires_at = ? WHERE wedding_id = ? AND expires_at = ? AND EXISTS (SELECT 1 FROM package_payments WHERE id = ? AND paid_at IS NULL)').bind(expires, wid, p.expires_at, payment.id),
      env.DB.prepare("UPDATE package_payments SET paid_at = datetime('now') WHERE id = ? AND paid_at IS NULL AND changes() = 1").bind(payment.id),
    ]);
    need(results[0].meta.changes, 409, 'Package changed during confirmation. Refresh and try again.');
    return json(await packageInfo(env, wid));
  }
  need(false, 405, 'Method not allowed');
}
