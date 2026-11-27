import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync, backup } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { readFile, readdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkReleasePolicy, validateMigrations } from '../scripts/release-policy.mjs';
import worker from '../worker/index.js';

const sha = data => createHash('sha256').update(data).digest('hex');
const baseline = { '0001_initial.sql': sha('CREATE TABLE example (id INTEGER);') };
const example = () => new Map([['0001_initial.sql', 'CREATE TABLE example (id INTEGER);']]);
test('release policy freezes published migrations', async () => {
  await checkReleasePolicy();
  const changed = example(); changed.set('0001_initial.sql', '-- changed');
  assert.throws(() => validateMigrations(changed, baseline), /was changed/);
  assert.throws(() => validateMigrations(new Map(), baseline), /was deleted/);
});
test('release policy rejects destructive, reordered and unsafe required-column migrations', () => {
  for (const sql of ['DROP TABLE users;', 'DELETE FROM users;', 'ALTER TABLE users DROP COLUMN email;', 'UPDATE users SET email = NULL;', 'ALTER TABLE users ADD COLUMN label TEXT NOT NULL;', 'ALTER TABLE users ADD COLUMN label TEXT NOT NULL DEFAULT NULL;', 'CREATE TRIGGER erase AFTER INSERT ON users BEGIN DELETE FROM users; END;']) {
    const files = example(); files.set('0002_unsafe.sql', sql);
    assert.throws(() => validateMigrations(files, baseline), undefined, sql);
  }
  const files = example(); files.set('0002_safe.sql', "ALTER TABLE users ADD COLUMN label TEXT NOT NULL DEFAULT ''; CREATE INDEX users_label ON users(label);");
  assert.doesNotThrow(() => validateMigrations(files, baseline));
  files.set('0002_duplicate.sql', 'CREATE TABLE notes (id INTEGER);');
  assert.throws(() => validateMigrations(files, baseline), /Duplicate/);
});

function binding(raw) {
  return { prepare(sql) {
    const stmt = raw.prepare(sql); let args = [];
    return { bind(...values) { args = values; return this; },
      async first(column) { const row = stmt.get(...args); return row ? (column ? row[column] : row) : null; },
      async all() { return { results: stmt.all(...args), success: true }; },
      async run() { const result = stmt.run(...args); return { success: true, meta: { changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid) } }; }
    };
  }, async batch(statements) { return Promise.all(statements.map(s => s.run())); } };
}

test('schema upgrades and a restored backup preserve login, original photos and recorded payments', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'piksnic-restore-'));
  const db = new DatabaseSync(':memory:');
  t.after(async () => { db.close(); await rm(dir, { recursive: true, force: true }); });
  const migrations = (await readdir(new URL('../migrations/', import.meta.url))).filter(n => n.endsWith('.sql')).sort();
  // Seed the earlier schema before the Google/access-key/quotation migrations.
  for (const name of migrations.filter(n => Number(n.slice(0, 4)) <= 17)) db.exec(await readFile(new URL('../migrations/' + name, import.meta.url), 'utf8'));
  db.exec(`INSERT INTO studios (id, name) VALUES (1, 'Synthetic restore studio');
    INSERT INTO users (id, email, name, role, studio_id, password_hash, salt) VALUES (1, 'restore@example.test', 'Synthetic owner', 'photographer', 1, 'unchanged-password-hash', 'unchanged-salt');
    INSERT INTO weddings (id, studio_id, couple, invite_token, guest_code) VALUES (1, 1, 'Synthetic project', 'restore-invite', 'RESTORE1');
    INSERT INTO photos (id, wedding_id, filename) VALUES (1, 1, 'original.jpg');
    INSERT INTO payments (id, wedding_id, label, amount, paid_at) VALUES (1, 1, 'Recorded deposit', 25000, '2026-11-25');`);
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, 1, ?)').run(sha('synthetic-session'), '2099-01-01');
  const original = Buffer.from('synthetic-original-photo-bytes');
  db.prepare("INSERT INTO photo_blobs (photo_id, kind, data) VALUES (1, 'full', ?)").run(original);
  const userBefore = db.prepare('SELECT email, password_hash, salt FROM users WHERE id = 1').get();
  for (const name of migrations.filter(n => Number(n.slice(0, 4)) > 17)) db.exec(await readFile(new URL('../migrations/' + name, import.meta.url), 'utf8'));
  assert.deepEqual(db.prepare('SELECT email, password_hash, salt FROM users WHERE id = 1').get(), userBefore);
  assert.equal(db.prepare('SELECT folder_path FROM photos WHERE id = 1').get().folder_path, '');
  db.prepare('INSERT INTO quotations (studio_id, document) VALUES (1, ?)').run(JSON.stringify({ client: 'Synthetic client' }));
  const file = join(dir, 'synthetic-backup.sqlite');
  await backup(db, file);
  // Test restoring into a different database, never over the source.
  const restored = new DatabaseSync(file);
  t.after(() => restored.close());
  assert.equal(restored.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.deepEqual(restored.prepare('SELECT email, password_hash, salt FROM users WHERE id = 1').get(), userBefore);
  assert.equal(restored.prepare('SELECT amount FROM payments WHERE id = 1').get().amount, 25000);
  assert.equal(restored.prepare('SELECT COUNT(*) n FROM quotations').get().n, 1);
  assert.equal(sha(restored.prepare("SELECT data FROM photo_blobs WHERE photo_id = 1 AND kind = 'full'").get().data), sha(original));
  const env = { DB: binding(restored) };
  const request = path => worker.fetch(new Request('https://piksnic.test/api' + path, { headers: { cookie: 'sid=synthetic-session' } }), env);
  const me = await request('/me'); assert.equal(me.status, 200);
  assert.equal((await me.json()).user.email, 'restore@example.test');
  const photo = await request('/photos/1/full'); assert.equal(photo.status, 200);
  assert.equal(sha(Buffer.from(await photo.arrayBuffer())), sha(original));
  const payment = restored.prepare('SELECT * FROM payments WHERE id = 1').get();
  assert.equal(payment.paid_at, '2026-11-25');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM users').get().n, 1, 'Source database must not be overwritten');
});
