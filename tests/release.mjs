// Disposable release checks. No production URLs, credentials, databases or buckets.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';

const root = resolve(new URL('../', import.meta.url).pathname);
process.chdir(root);
const temp = await mkdtemp(join(tmpdir(), 'piksnic-release-'));
const env = { ...process.env };
for (const key of Object.keys(env)) if (/^(S3_|CLOUDFLARE_|CF_|GOOGLE_CLIENT|DEV_PLAN_TOOLS)/.test(key)) delete env[key];
Object.assign(env, { HOME: join(temp, 'home'), CI: 'true', WRANGLER_SEND_METRICS: 'false', PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH || join(homedir(), '.cache/ms-playwright'), WORKER_OUTPUT: '.release-dist', DRAFT_OUTPUT: '.release-dist' });
await mkdir(env.HOME, { recursive: true, mode: 0o700 });
const wrangler = resolve('node_modules/wrangler/bin/wrangler.js');
const config = join(temp, 'wrangler.json');
const state = join(temp, 'state');
let server, serverOutput = '';
function run(command, args, timeout = 180000) {
  return new Promise((accept, reject) => {
    const child = spawn(command, args, { cwd: root, env, stdio: 'inherit', timeout });
    child.on('error', reject);
    child.on('exit', (code, signal) => code === 0 ? accept() : reject(new Error(`${command} ${args.join(' ')} failed (${code ?? signal})`)));
  });
}
async function freePort() {
  const probe = createServer();
  await new Promise((accept, reject) => { probe.once('error', reject); probe.listen(0, '127.0.0.1', accept); });
  const port = probe.address().port;
  await new Promise((accept, reject) => probe.close(error => error ? reject(error) : accept()));
  return port;
}
try {
  await run('npm', ['run', 'check:release']);
  await run('npm', ['test']);
  // The synthetic local bucket (SeaweedFS on 127.0.0.1:9100) is used automatically when it is running.
  var localS3 = !!process.env.RELEASE_TEST_S3 || await fetch('http://127.0.0.1:9100/', { signal: AbortSignal.timeout(1000) }).then(() => true, () => false);
  console.log(localS3 ? 'Local synthetic bucket: on (videos and storage workflows run)' : 'Local synthetic bucket: off (videos workflow skipped)');
  await run(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', '.release-dist']);
  await run(process.execPath, ['tests/worker-bundle.mjs']);
  await writeFile(config, JSON.stringify({
    name: 'piksnic-isolated-release-check', main: resolve('.release-dist/_worker.js'),
    compatibility_date: '2026-09-01', compatibility_flags: ['nodejs_compat'],
    // Videos need a bucket: RELEASE_TEST_S3=1 uses the local synthetic SeaweedFS bucket (never real credentials).
    vars: { GOOGLE_CLIENT_ID: '', ...(localS3 ? { S3_ENDPOINT: 'http://127.0.0.1:9100', S3_BUCKET: 'piksnic-video-test', S3_ACCESS_KEY_ID: 'synthetic', S3_SECRET_ACCESS_KEY: 'syntheticvideo' } : {}) },
    assets: { directory: resolve('.release-dist'), binding: 'ASSETS', run_worker_first: true },
    d1_databases: [{ binding: 'DB', database_name: 'release-check-only', database_id: 'release-check-only', migrations_dir: resolve('migrations') }]
  }), { mode: 0o600 });
  await run(process.execPath, [wrangler, 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', state, '--config', config]);
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  env.TEST_BASE = base; env.B = base;
  server = spawn(process.execPath, [wrangler, 'dev', '--local', '--ip', '127.0.0.1', '--port', String(port), '--persist-to', state, '--config', config], { cwd: temp, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let serverError;
  server.on('error', error => { serverError = error; });
  for (const stream of [server.stdout, server.stderr]) stream.on('data', chunk => { serverOutput = (serverOutput + chunk).slice(-12000); });
  let ready = false;
  for (let i = 0; i < 150; i++) {
    if (serverError) throw serverError;
    if (server.exitCode !== null) throw new Error(`Isolated server exited: ${serverOutput}`);
    try { const response = await fetch(base + '/api/me', { signal: AbortSignal.timeout(1000) }); if (response.ok && (await response.json()).user === null) { ready = true; break; } } catch {}
    await new Promise(accept => setTimeout(accept, 200));
  }
  assert(ready, `Isolated server must start: ${serverOutput}`);
  const failures = [];
  for (const file of ['navigation-performance.mjs', 'my-studio.mjs', 'studio-tools.mjs', 'google-auth-ui.mjs', 'draft-refresh.mjs', 'quote-canvas.mjs', 'quote-references.mjs', 'quote-scrolling.mjs', 'existing-updates.mjs', 'portfolio-ui.mjs', 'packages-ui.mjs', 'videos-ui.mjs', 'smooth-navigation.mjs', 'motion.mjs']) {
    if (process.env.RELEASE_WORKFLOWS && !process.env.RELEASE_WORKFLOWS.split(',').includes(file)) continue;
    if (file === 'videos-ui.mjs' && !localS3) { console.log('SKIP videos-ui.mjs: needs the local synthetic bucket'); continue; }
    try { await run(process.execPath, ['tests/' + file]); }
    catch (error) { failures.push(file); console.error('FAILED workflow:', file, error.message); }
  }
  assert.equal(failures.length, 0, 'Failed workflows: ' + failures.join(', '));
  console.log('PASS release checks: frozen migrations, upgrade/restore, security/login, built Worker, synthetic customer workflows and refresh across a production build');
  console.log('LIMIT: hosted staging, real Google callback, payments, external photo-bucket restore and production rollout are not covered by local checks.');
} catch (error) {
  console.error(serverOutput);
  throw error;
} finally {
  if (server?.pid) {
    const exited = new Promise(accept => server.once('exit', accept));
    try { process.kill(-server.pid, 'SIGTERM'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
    await Promise.race([exited, new Promise(accept => setTimeout(accept, 3000))]);
    // Kill only this disposable server's process group if a descendant is still alive.
    try { process.kill(-server.pid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
  }
  await rm(temp, { recursive: true, force: true });
}
