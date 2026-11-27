// Conservative release checks, not a substitute for protected GitHub branches or SQL review.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export function validateMigrations(files, baseline) {
  for (const [name, expected] of Object.entries(baseline)) {
    assert(files.has(name), `Published migration was deleted: ${name}`);
    const hash = createHash('sha256').update(files.get(name)).digest('hex');
    assert.equal(hash, expected, `Published migration was changed: ${name}`);
  }
  const last = Math.max(...Object.keys(baseline).map(name => Number(name.slice(0, 4))));
  const seen = new Set();
  for (const [name, source] of files) {
    assert(/^\d{4}_[a-z0-9_]+\.sql$/.test(name), `Invalid migration name: ${name}`);
    const number = Number(name.slice(0, 4));
    assert(!seen.has(number), `Duplicate migration number: ${number}`);
    seen.add(number);
    if (baseline[name]) continue;
    assert(number > last, `New migration must follow ${last}: ${name}`);
    const sql = source.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
    const statements = sql.split(';').map(s => s.trim()).filter(Boolean);
    assert(statements.length, `Empty migration: ${name}`);
    for (const statement of statements) {
      // Fail closed. Data backfills, renames, constraints and deletes need a separately reviewed plan.
      assert(/^(CREATE\s+(?:UNIQUE\s+)?(?:TABLE|INDEX)\s|ALTER\s+TABLE\s+\w+\s+ADD\s+(?:COLUMN\s+)?\w+\s)/i.test(statement), `Not an additive migration: ${name}`);
      assert(!/\b(?:DROP|RENAME|DELETE|REPLACE|UPDATE|TRIGGER|REFERENCES|CHECK)\b/i.test(statement), `Migration needs explicit compatibility review: ${name}`);
      if (/^ALTER/i.test(statement)) {
        assert(!/\b(?:UNIQUE|PRIMARY\s+KEY)\b/i.test(statement), `New constrained column needs review: ${name}`);
        assert(!/\bNOT\s+NULL\b/i.test(statement) || /\bDEFAULT\s+(?!NULL\b)\S+/i.test(statement), `New required column needs a non-null default: ${name}`);
      }
    }
  }
}

export async function checkReleasePolicy(root = new URL('../', import.meta.url)) {
  const baseline = JSON.parse(await readFile(new URL('release/migrations.json', root), 'utf8'));
  const names = (await readdir(new URL('migrations/', root))).filter(n => n.endsWith('.sql'));
  const files = new Map(await Promise.all(names.map(async n => [n, await readFile(new URL('migrations/' + n, root), 'utf8')])));
  validateMigrations(files, baseline);
  console.log(`PASS ${Object.keys(baseline).length} frozen migrations unchanged; new migrations are additive-only`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await checkReleasePolicy();
