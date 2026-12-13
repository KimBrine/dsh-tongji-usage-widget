import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request as httpRequest } from 'node:http';
import { createAutoLoginManager } from '../lib/auto-login.js';
import { writePrivateJson, saveAccessToken } from '../lib/credential-store.js';

const id = 'a'.repeat(32), otherId = 'b'.repeat(32);
const jwt = ({ userId = 1, issued = Math.floor(Date.now() / 1000), expires = issued + 86400 } = {}) =>
  [Buffer.from(JSON.stringify({ alg: 'HS256' })).toString('base64url'),
    Buffer.from(JSON.stringify({ user_id: userId, iss: 'test-platform', iat: issued, exp: expires })).toString('base64url'),
    Buffer.from('synthetic-signature').toString('base64url')].join('.');

async function fixture({ fetchImpl, environment = {}, oldToken, now = Date.now, schoolLoginStore: injectedStore } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'tongji-auto-login-'));
  const credentialFile = join(directory, 'credentials.json'), configFile = join(directory, 'bridge.json');
  const original = oldToken || jwt({ issued: Math.floor(Date.now() / 1000) - 1800 });
  await writePrivateJson(credentialFile, { version: 1, accessToken: original });
  let validations = 0;
  let schoolCredentials = null;
  const schoolLoginStore = injectedStore || {
    status: async () => ({ supported: true, configured: !!schoolCredentials, usernameHint: schoolCredentials ? '20***65' : null }),
    save: async value => { schoolCredentials = { ...value }; },
    read: async () => schoolCredentials && { ...schoolCredentials },
    clear: async () => { schoolCredentials = null; },
  };
  const options = { port: 0, configFile, credentialFile, environment, now, schoolLoginStore, directLogin: false, intervalMs: 1000000,
    fetchImpl: fetchImpl || (async (url, options) => {
      validations++;
      assert.equal(url, 'https://agi.tongji.edu.cn/api/v1/auth/me');
      assert.equal(options.method, 'GET'); assert.equal(options.redirect, 'error');
      return new Response(JSON.stringify({ code: 200, data: { id: 1 } }), { status: 200 });
    }) };
  let manager = createAutoLoginManager(options);
  await manager.start();
  let port = (await manager.status()).port;
  let key = '';
  const request = async (path, body, extra = {}) => {
    const headers = { Origin: `chrome-extension://${id}`, 'X-Tongji-Extension': id,
      ...(key ? { Authorization: `Bearer ${key}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...extra };
    for (const name of Object.keys(headers)) if (headers[name] === null) delete headers[name];
    // OS-assigned loopback ports may be in fetch's browser blocked-port list.
    return new Promise((resolve, reject) => {
      const req = httpRequest({ hostname: '127.0.0.1', port, path, method: body === undefined ? 'GET' : 'POST', headers }, response => {
        const chunks = [];
        response.on('data', chunk => chunks.push(chunk));
        response.on('end', () => { try { resolve({ status: response.statusCode, data: JSON.parse(Buffer.concat(chunks).toString('utf8')) }); } catch (error) { reject(error); } });
        response.on('error', reject);
      });
      req.on('error', reject); req.end(body === undefined ? undefined : JSON.stringify(body));
    });
  };
  const pair = async (browser, { renew = true } = {}) => {
    const setup = await manager.action('pair');
    assert.match(setup.pairCode, /^\d{8}$/);
    const result = await request('/v1/pair', { code: setup.pairCode, ...(browser === undefined ? {} : { browser }) });
    assert.equal(result.status, 200);
    key = result.data.bridgeKey;
    assert.match(key, /^[a-f0-9]{64}$/);
    if (renew) await manager.requestRenew({ manual: true });
    return setup;
  };
  const cleanup = async () => { await manager.dispose(); await rm(directory, { recursive: true, force: true }); };
  const restart = async () => {
    await manager.dispose(); manager = createAutoLoginManager(options); await manager.start();
    await manager.check(); port = (await manager.status()).port;
  };
  return { get manager() { return manager; }, restart, request, pair, cleanup, original, credentialFile, configFile,
    validations: () => validations, key: () => key };
}

test('pairing and real loopback completion validate before saving; status never exposes token or bridge key', async () => {
  const f = await fixture();
  try {
    assert.equal((await f.manager.status()).state, 'unpaired');
    const setup = await f.pair();
    assert.equal((await f.request('/v1/pair', { code: setup.pairCode })).status, 400, 'one-time pairing code cannot be reused');
    const command = (await f.request('/v1/command')).data.job;
    assert.equal(command.kind, 'renew');
    const fresh = jwt();
    const done = await f.request('/v1/complete', { jobId: command.id, accessToken: fresh });
    assert.equal(done.status, 200);
    assert.equal(done.data.ok, true);
    assert.equal(JSON.parse(await readFile(f.credentialFile, 'utf8')).accessToken, fresh);
    assert.equal(f.validations(), 1);
    const state = await f.manager.status();
    assert.equal(state.state, 'success');
    assert.ok(!JSON.stringify(state).includes(fresh));
    assert.ok(!JSON.stringify(state).includes(f.key()));
    assert.equal((await f.request('/v1/complete', { jobId: command.id, accessToken: fresh })).status, 409);
  } finally { await f.cleanup(); }
});

test('Edge uses Chromium extension authentication, persists its browser and revokes the previous pairing', async () => {
  const f = await fixture(); let restarted;
  try {
    await f.pair(); const oldKey = f.key();
    assert.equal((await f.manager.status()).browser, 'chrome', 'old helper requests remain compatible');
    const setup = await f.manager.action('pair');
    const invalid = await f.request('/v1/pair', { code: setup.pairCode, browser: 'edge://forged' });
    assert.equal(invalid.status, 400);
    await f.pair('edge');
    assert.equal((await f.manager.status()).browser, 'edge');
    assert.equal((await f.request('/v1/status', undefined, { Authorization: `Bearer ${oldKey}` })).status, 403);
    assert.equal((await f.request('/v1/status', undefined, { Origin: `edge-extension://${id}` })).status, 403, 'Edge still uses chrome-extension, not a new trusted scheme');
    const command = (await f.request('/v1/command')).data.job;
    assert.equal(command.kind, 'renew', 'an explicitly requested trial uses the newly paired browser');
    const fresh = jwt();
    assert.equal((await f.request('/v1/complete', { jobId: command.id, accessToken: fresh })).status, 200);
    assert.equal(JSON.parse(await readFile(f.configFile, 'utf8')).browser, 'edge');
    await f.manager.dispose();
    restarted = createAutoLoginManager({ port: 0, configFile: f.configFile, credentialFile: f.credentialFile, environment: {}, directLogin: false });
    await restarted.start();
    assert.equal((await restarted.status()).browser, 'edge');
    assert.match((await restarted.status()).message, /Edge/);
  } finally { await restarted?.dispose(); await f.cleanup(); }
});

test('existing Chrome bridge settings without a browser field retain their pairing', async () => {
  const f = await fixture(); let restarted;
  try {
    await f.pair();
    await f.manager.dispose();
    const saved = JSON.parse(await readFile(f.configFile, 'utf8')); delete saved.browser;
    await writePrivateJson(f.configFile, saved);
    restarted = createAutoLoginManager({ port: 0, configFile: f.configFile, credentialFile: f.credentialFile, environment: {}, directLogin: false });
    await restarted.start();
    const status = await restarted.status();
    assert.equal(status.paired, true); assert.equal(status.browser, 'chrome');
  } finally { await restarted?.dispose(); await f.cleanup(); }
});

test('disabling during concurrent renewal preparation leaves no executable login job', async () => {
  const f = await fixture();
  try {
    await f.pair();
    await Promise.all([f.manager.requestRenew({ manual: true }), f.manager.action('disable'),
      ...Array.from({ length: 12 }, () => f.manager.check())]);
    const state = await f.manager.status();
    assert.equal(state.enabled, false);
    assert.equal(state.state, 'disabled');
    assert.equal((await f.request('/v1/command')).data.job, null);
    assert.equal(JSON.parse(await readFile(f.credentialFile, 'utf8')).accessToken, f.original);
  } finally { await f.cleanup(); }
});

test('browser origins, paired extension identity and bearer key are all enforced', async () => {
  const f = await fixture();
  try {
    assert.equal((await f.request('/v1/command')).status, 403);
    await f.pair();
    assert.equal((await f.request('/v1/status', undefined, { Origin: 'https://evil.example' })).status, 403);
    assert.equal((await f.request('/v1/status', undefined, { Origin: `chrome-extension://${otherId}`, 'X-Tongji-Extension': otherId })).status, 403);
    assert.equal((await f.request('/v1/status', undefined, { Authorization: 'Bearer wrong' })).status, 403);
    const hostTestPort = (await f.manager.status()).port;
    const forgedHostStatus = await new Promise((resolve, reject) => {
        const raw = httpRequest({ hostname: '127.0.0.1', port: hostTestPort, path: '/v1/status',
          headers: { Host: 'evil.example', Origin: `chrome-extension://${id}`, 'X-Tongji-Extension': id, Authorization: `Bearer ${f.key()}` } }, response => {
          response.resume(); response.on('end', () => resolve(response.statusCode));
        }); raw.on('error', reject); raw.end();
    });
    assert.equal(forgedHostStatus, 403);
    const noOrigin = await f.request('/v1/status', undefined, { Origin: null });
    assert.equal(noOrigin.status, 200, 'privileged extension requests may omit Origin');
  } finally { await f.cleanup(); }
});

test('wrong account and old or rejected tokens preserve the existing credential', async () => {
  const f = await fixture();
  try {
    await f.pair(); const job = (await f.request('/v1/command')).data.job;
    const account = await f.request('/v1/complete', { jobId: job.id, accessToken: jwt({ userId: 2 }) });
    assert.equal(account.data.error.code, 'ACCOUNT_MISMATCH');
    const stale = await f.request('/v1/complete', { jobId: job.id, accessToken: f.original });
    assert.equal(stale.data.error.code, 'INVALID_TOKEN');
    assert.equal(JSON.parse(await readFile(f.credentialFile, 'utf8')).accessToken, f.original);
    assert.equal(f.validations(), 0);
  } finally { await f.cleanup(); }
  const denied = await fixture({ fetchImpl: async () => new Response('secret server details', { status: 401 }) });
  try {
    await denied.pair(); const job = (await denied.request('/v1/command')).data.job;
    const result = await denied.request('/v1/complete', { jobId: job.id, accessToken: jwt() });
    assert.equal(result.data.error.code, 'TOKEN_REJECTED');
    assert.ok(!JSON.stringify(result).includes('secret server details'));
    assert.equal(JSON.parse(await readFile(denied.credentialFile, 'utf8')).accessToken, denied.original);
  } finally { await denied.cleanup(); }
});

test('manual credential changes cannot be overwritten by a delayed login response', async () => {
  const f = await fixture();
  try {
    await f.pair(); const job = (await f.request('/v1/command')).data.job;
    const manual = jwt({ issued: Math.floor(Date.now() / 1000) - 30 });
    await saveAccessToken(manual, { file: f.credentialFile });
    const result = await f.request('/v1/complete', { jobId: job.id, accessToken: jwt() });
    assert.equal(result.data.error.code, 'CREDENTIAL_CHANGED');
    assert.equal(JSON.parse(await readFile(f.credentialFile, 'utf8')).accessToken, manual);
  } finally { await f.cleanup(); }
});

test('disable cancels a pending validation and cannot write its late result', async () => {
  let release;
  const f = await fixture({ fetchImpl: async () => {
    await new Promise(resolve => { release = resolve; });
    return new Response(JSON.stringify({ code: 200, data: { id: 1 } }));
  } });
  try {
    await f.pair(); const job = (await f.request('/v1/command')).data.job;
    const completion = f.request('/v1/complete', { jobId: job.id, accessToken: jwt() });
    while (!release) await new Promise(resolve => setImmediate(resolve));
    await f.manager.action('disable'); release();
    assert.equal((await completion).data.error.code, 'JOB_EXPIRED');
    assert.equal(JSON.parse(await readFile(f.credentialFile, 'utf8')).accessToken, f.original);
    assert.equal((await f.manager.status()).state, 'disabled');
  } finally { await f.cleanup(); }
});

test('an explicitly requested renewal is coalesced, and waiting for login preserves its job', async () => {
  const f = await fixture({ oldToken: jwt({ issued: Math.floor(Date.now() / 1000) - 100, expires: Math.floor(Date.now() / 1000) + 60 }) });
  try {
    await f.pair();
    const a = (await f.request('/v1/command')).data.job;
    await f.manager.check(); await f.manager.check();
    assert.equal((await f.request('/v1/command')).data.job.id, a.id);
    await f.request('/v1/failure', { jobId: a.id, code: 'LOGIN_REQUIRED' });
    assert.equal((await f.manager.status()).state, 'waiting_for_login');
    assert.equal((await f.request('/v1/command')).data.job.id, a.id, 'a restarted browser can resume the pending job');
  } finally { await f.cleanup(); }
});

test('clearing credentials does not silently start another login', async () => {
  const f = await fixture();
  try {
    await f.pair(); await f.manager.action('disable');
    await unlink(f.credentialFile);
    await f.manager.action('enable'); await f.manager.check();
    assert.equal((await f.request('/v1/command')).data.job, null);
    assert.equal((await f.manager.status()).expiresAt, null);
  } finally { await f.cleanup(); }
});

const browserSession = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

test('normal scheduling reuses valid tokens and renews at the actual expiration', async () => {
  const issued = Math.floor(Date.now() / 1000); let clock = issued * 1000;
  const f = await fixture({ now: () => clock });
  try {
    await f.pair(); const initial = (await f.request('/v1/command')).data.job;
    assert.equal((await f.request('/v1/complete', { jobId: initial.id, accessToken: jwt({ issued }) })).status, 200);
    assert.equal((await f.manager.status()).renewOnExpiry, true);
    assert.equal((await f.manager.status()).nextRenewAt, new Date(clock + 24 * 3600000).toISOString());
    clock += 24 * 3600000 - 1; await f.manager.check();
    assert.equal((await f.request('/v1/command')).data.job, null);
    clock++; await f.manager.check();
    const renewal = (await f.request('/v1/command')).data.job;
    assert.equal(renewal.kind, 'renew');
    assert.notEqual(renewal.id, initial.id);
    assert.equal((await f.manager.status()).expiresAt, new Date(issued * 1000 + 24 * 3600000).toISOString());
    await f.manager.check(); assert.equal((await f.request('/v1/command')).data.job.id, renewal.id);
  } finally { await f.cleanup(); }
});

test('pairing and browser startup reuse an unexpired token, including after a DSH restart', async () => {
  let clock = Date.now();
  const f = await fixture({ now: () => clock });
  try {
    await f.pair(undefined, { renew: false });
    assert.equal((await f.request('/v1/command')).data.job, null);
    clock += 5 * 60000;
    const start = () => f.request('/v1/browser-start', { sessionId: browserSession(1) });
    const responses = await Promise.all([start(), start(), start()]);
    assert.ok(responses.every(response => response.status === 200));
    assert.equal((await f.request('/v1/command')).data.job, null);
    assert.equal(JSON.parse(await readFile(f.configFile, 'utf8')).startupRenewPending, false);
    await f.restart();
    assert.equal((await f.request('/v1/command')).data.job, null);
    assert.equal((await start()).status, 200);
    assert.equal((await f.request('/v1/command')).data.job, null);
    assert.equal(JSON.parse(await readFile(f.credentialFile, 'utf8')).accessToken, f.original);
  } finally { await f.cleanup(); }
});

test('every browser session checks expiration without forcing a new login for valid tokens', async () => {
  const issued = Math.floor(Date.now() / 1000); let clock = issued * 1000;
  const f = await fixture({ now: () => clock });
  try {
    await f.pair(); const initial = (await f.request('/v1/command')).data.job;
    assert.equal((await f.request('/v1/complete', { jobId: initial.id, accessToken: jwt({ issued }) })).status, 200);
    clock += 5 * 60000 - 1;
    assert.equal((await f.request('/v1/browser-start', { sessionId: browserSession(2) })).status, 200);
    assert.equal((await f.request('/v1/command')).data.job, null);
    assert.equal(JSON.parse(await readFile(f.configFile, 'utf8')).startupRenewPending, false);
    clock += 2;
    await f.request('/v1/browser-start', { sessionId: browserSession(2) });
    assert.equal((await f.request('/v1/command')).data.job, null, 'the same session is not retried when the cooldown ends');
    await f.request('/v1/browser-start', { sessionId: browserSession(3) });
    assert.equal((await f.request('/v1/command')).data.job, null);
    clock = (issued + 86400) * 1000;
    await f.request('/v1/browser-start', { sessionId: browserSession(7) });
    assert.equal((await f.request('/v1/command')).data.job.kind, 'renew');
  } finally { await f.cleanup(); }
});

test('browser startup respects disabled login and credential removal; invalid notifications are rejected', async () => {
  const f = await fixture();
  try {
    assert.equal((await f.request('/v1/browser-start', { sessionId: browserSession(4) })).status, 403);
    await f.pair(); await f.manager.action('disable');
    assert.equal((await f.request('/v1/browser-start', { sessionId: 'invalid' })).status, 400);
    await f.request('/v1/browser-start', { sessionId: browserSession(5) });
    assert.equal((await f.request('/v1/command')).data.job, null);
    await unlink(f.credentialFile); await f.manager.action('enable');
    await f.request('/v1/browser-start', { sessionId: browserSession(6) });
    assert.equal((await f.request('/v1/command')).data.job, null);
    assert.equal(JSON.parse(await readFile(f.configFile, 'utf8')).startupRenewPending, false);
  } finally { await f.cleanup(); }
});

test('a failed scheduled login waits 30 minutes before another automatic attempt', async () => {
  let clock = Date.now(); const issued = Math.floor(clock / 1000) - 25 * 3600;
  const f = await fixture({ now: () => clock, oldToken: jwt({ issued }) });
  try {
    await f.pair(); const initial = (await f.request('/v1/command')).data.job;
    await f.request('/v1/failure', { jobId: initial.id, code: 'BROWSER_ERROR' });
    clock += 30 * 60000 - 1; await f.manager.check();
    assert.equal((await f.request('/v1/command')).data.job, null);
    clock++; await f.manager.check();
    assert.equal((await f.request('/v1/command')).data.job.kind, 'renew');
  } finally { await f.cleanup(); }
});

test('paired helper saves school credentials without logging in, and exposes metadata only', async () => {
  const f = await fixture();
  const input = { username: '2098765', password: 'Synthetic-Password-Only' };
  try {
    assert.equal((await f.request('/v1/school-login', input)).status, 403);
    await f.pair(undefined, { renew: false });
    assert.equal((await f.request('/v1/school-login', input, { Origin: 'https://iam.tongji.edu.cn' })).status, 403);
    const saved = await f.request('/v1/school-login', input);
    assert.equal(saved.status, 200); assert.equal(saved.data.schoolLogin.configured, true);
    assert.equal((await f.request('/v1/command')).data.job, null, 'saving credentials does not submit a login');
    const visible = JSON.stringify([saved, (await f.request('/v1/status')).data, (await f.request('/v1/school-login')).data,
      JSON.parse(await readFile(f.configFile, 'utf8'))]);
    assert.ok(!visible.includes(input.username)); assert.ok(!visible.includes(input.password));
    assert.equal((await f.request('/v1/school-login/claim', { jobId: 'forged' })).data.error.code, 'JOB_EXPIRED');
    const clear = await f.request('/v1/school-login/clear', {});
    assert.equal(clear.data.schoolLogin.configured, false);
    assert.equal(JSON.parse(await readFile(f.credentialFile, 'utf8')).accessToken, f.original);
  } finally { await f.cleanup(); }
});

test('each expiration starts a new password login; successful logins keep saved credentials for the next expiration', async t => {
  let clock = Math.floor(Date.now() / 1000) * 1000;
  t.mock.method(Date, 'now', () => clock);
  const f = await fixture({ now: () => clock, oldToken: jwt({ issued: clock / 1000 - 3600, expires: clock / 1000 + 60 }) });
  const input = { username: '2098765', password: 'Synthetic-Password-Only' };
  try {
    await f.pair(undefined, { renew: false });
    await f.request('/v1/school-login', input);
    assert.equal((await f.request('/v1/command')).data.job, null);
    let previous;
    for (let cycle = 0; cycle < 3; cycle++) {
      clock += cycle === 0 ? 60 * 1000 : 7200 * 1000;
      await Promise.all([f.manager.check(), f.manager.check()]);
      const job = (await f.request('/v1/command')).data.job;
      assert.equal(job.kind, 'renew'); assert.notEqual(job.id, previous); previous = job.id;
      const claims = await Promise.all([f.request('/v1/school-login/claim', { jobId: job.id }),
        f.request('/v1/school-login/claim', { jobId: job.id })]);
      assert.equal(claims.filter(value => value.status === 200).length, 1);
      assert.deepEqual(claims.find(value => value.status === 200).data.credentials, input);
      assert.equal(claims.find(value => value.status !== 200).data.error.code, 'PASSWORD_ALREADY_ATTEMPTED');
      assert.equal((await f.request('/v1/school-login/authorize', { jobId: job.id })).status, 200);
      const token = jwt({ issued: clock / 1000, expires: clock / 1000 + 7200 });
      assert.equal((await f.request('/v1/complete', { jobId: job.id, accessToken: token })).status, 200);
      const status = await f.manager.status();
      assert.equal(status.schoolLogin.configured, true); assert.equal(status.schoolLogin.paused, false);
      assert.equal((await f.request('/v1/command')).data.job, null);
      assert.equal((await f.request('/v1/school-login/authorize', { jobId: job.id })).status, 409);
    }
    assert.equal(f.validations(), 3);
  } finally { await f.cleanup(); }
});

test('a rejected password stays paused across time and DSH restart until explicitly saved again', async () => {
  let clock = Date.now();
  const f = await fixture({ now: () => clock, oldToken: jwt({ issued: Math.floor(clock / 1000) - 90000 }) });
  try {
    await f.pair(undefined, { renew: false });
    await f.request('/v1/school-login', { username: '2098765', password: 'synthetic-wrong' });
    await f.manager.check();
    const job = (await f.request('/v1/command')).data.job;
    await f.request('/v1/school-login/claim', { jobId: job.id });
    assert.equal((await f.request('/v1/failure', { jobId: job.id, code: 'PASSWORD_REJECTED' })).status, 200);
    await f.request('/v1/failure', { jobId: job.id, code: 'LOGIN_REQUIRED' });
    assert.equal((await f.manager.status()).schoolLogin.pauseReason, 'password_rejected');
    clock += 3600 * 1000; await f.manager.check();
    assert.equal((await f.request('/v1/command')).data.job, null, 'expired waiting job does not cause another password attempt');
    await f.restart(); await f.manager.check();
    assert.equal((await f.manager.status()).schoolLogin.pauseReason, 'password_rejected');
    assert.equal((await f.request('/v1/command')).data.job, null);
    await f.request('/v1/renew', {});
    const manual = (await f.request('/v1/command')).data.job;
    assert.equal((await f.request('/v1/school-login/claim', { jobId: manual.id })).data.error.code, 'SCHOOL_LOGIN_PAUSED');
    await f.request('/v1/school-login', { username: '2098765', password: 'synthetic-corrected' });
    assert.equal((await f.manager.status()).schoolLogin.paused, false);
    await f.manager.check();
    const next = (await f.request('/v1/command')).data.job;
    assert.equal((await f.request('/v1/school-login/claim', { jobId: next.id })).status, 200);
  } finally { await f.cleanup(); }
});

test('MFA pauses scheduled retries; completing the owned page clears the pause and future expirations resume', async t => {
  let clock = Math.floor(Date.now() / 1000) * 1000;
  t.mock.method(Date, 'now', () => clock);
  const f = await fixture({ now: () => clock });
  try {
    await f.pair(); const job = (await f.request('/v1/command')).data.job;
    await f.request('/v1/failure', { jobId: job.id, code: 'MFA_REQUIRED' });
    assert.equal((await f.manager.status()).schoolLogin.pauseReason, 'verification_required');
    assert.equal((await f.request('/v1/school-login/authorize', { jobId: job.id })).data.error.code, 'SCHOOL_LOGIN_PAUSED');
    clock += 120000; await f.manager.check();
    assert.equal((await f.request('/v1/command')).data.job.id, job.id);
    const fresh = jwt({ issued: clock / 1000, expires: clock / 1000 + 7200 });
    assert.equal((await f.request('/v1/complete', { jobId: job.id, accessToken: fresh })).status, 200);
    assert.equal((await f.manager.status()).schoolLogin.paused, false);
    clock += 7200 * 1000; await f.manager.check();
    assert.equal((await f.request('/v1/command')).data.job.kind, 'renew');
  } finally { await f.cleanup(); }
});

test('expired MFA pause stays paused before cooldown, allows manual retry, and resumes automatically once cooldown elapses', async () => {
  let clock = Date.now();
  const f = await fixture({ now: () => clock, oldToken: jwt({ issued: Math.floor(clock / 1000) - 90000 }) });
  try {
    await f.pair(undefined, { renew: false });
    await f.request('/v1/school-login', { username: '2098765', password: 'Synthetic-Password-Only' });
    await f.manager.check();
    const job = (await f.request('/v1/command')).data.job;
    await f.request('/v1/failure', { jobId: job.id, code: 'MFA_REQUIRED' });
    const pausedStatus = await f.manager.status();
    assert.equal(pausedStatus.schoolLogin.paused, true);
    assert.equal(pausedStatus.schoolLogin.retryAt, new Date(clock + 5 * 60000).toISOString());

    // Before the 5-minute cooldown elapses, it stays paused even across restart.
    clock += 3 * 60000;
    await f.restart();
    await f.request('/v1/browser-start', { sessionId: browserSession(30) });
    assert.equal((await f.request('/v1/command')).data.job, null);
    assert.equal((await f.manager.status()).schoolLogin.paused, true);

    // Manual retry can override immediately during the cooldown window.
    await f.request('/v1/renew', {});
    const manualJob = (await f.request('/v1/command')).data.job;
    assert.equal(manualJob.kind, 'renew');
    assert.equal((await f.manager.status()).schoolLogin.paused, false);
    assert.equal((await f.manager.status()).schoolLogin.retryAt, null);

    // Re-trigger MFA pause, advance past the 5-minute cooldown across restart, and verify automatic recovery.
    await f.request('/v1/failure', { jobId: manualJob.id, code: 'MFA_REQUIRED' });
    clock += 5 * 60000;
    await f.restart();
    await f.request('/v1/browser-start', { sessionId: browserSession(31) });
    const resumed = (await f.request('/v1/command')).data.job;
    assert.equal(resumed.kind, 'renew');
    assert.notEqual(resumed.id, manualJob.id);
    assert.equal((await f.manager.status()).schoolLogin.paused, false);
    assert.equal((await f.request('/v1/school-login/claim', { jobId: resumed.id })).status, 200);
  } finally { await f.cleanup(); }
});

test('consecutive verification pauses back off progressively (5m -> 15m -> 30m -> 1h -> 2h -> 4h) and reset after a successful login', async t => {
  let clock = Math.floor(Date.now() / 1000) * 1000;
  t.mock.method(Date, 'now', () => clock);
  const f = await fixture({ now: () => clock, oldToken: jwt({ issued: clock / 1000 - 90000 }) });
  const input = { username: '2098765', password: 'Synthetic-Password-Only' };
  try {
    await f.pair(undefined, { renew: false });
    await f.request('/v1/school-login', input);
    await f.manager.check();

    const expectedDelays = [
      ['MFA_REQUIRED', 5 * 60000],
      ['LOGIN_REQUIRED', 15 * 60000],
      ['MFA_REQUIRED', 30 * 60000],
      ['MFA_REQUIRED', 60 * 60000],
      ['MFA_REQUIRED', 120 * 60000],
      ['MFA_REQUIRED', 240 * 60000],
      ['MFA_REQUIRED', 240 * 60000],
    ];
    let currentJob = (await f.request('/v1/command')).data.job;
    assert.equal(currentJob.kind, 'renew');

    for (const [code, delayMs] of expectedDelays) {
      assert.equal((await f.request('/v1/school-login/claim', { jobId: currentJob.id })).status, 200);
      await f.request('/v1/failure', { jobId: currentJob.id, code });
      const status = await f.manager.status();
      assert.equal(status.schoolLogin.pauseReason, 'verification_required');
      assert.equal(status.schoolLogin.retryAt, new Date(clock + delayMs).toISOString());

      // One millisecond before the scheduled retry, no new job may start and the pause stays active.
      clock += delayMs - 1;
      await f.manager.check();
      const pending = (await f.request('/v1/command')).data.job;
      assert.ok(pending === null || pending.id === currentJob.id);
      assert.equal((await f.manager.status()).schoolLogin.paused, true);

      // Exactly at retryAt, automatic check clears the pause and creates a new renewal job.
      clock += 1;
      await f.manager.check();
      const nextJob = (await f.request('/v1/command')).data.job;
      assert.equal(nextJob.kind, 'renew');
      assert.notEqual(nextJob.id, currentJob.id);
      assert.equal((await f.manager.status()).schoolLogin.paused, false);
      currentJob = nextJob;
    }

    // Completing login resets the backoff counter back to the initial 5-minute step.
    const fresh = jwt({ issued: clock / 1000, expires: clock / 1000 + 7200 });
    assert.equal((await f.request('/v1/complete', { jobId: currentJob.id, accessToken: fresh })).status, 200);
    clock += 7200 * 1000;
    await f.manager.check();
    const afterSuccess = (await f.request('/v1/command')).data.job;
    assert.equal(afterSuccess.kind, 'renew');
    await f.request('/v1/failure', { jobId: afterSuccess.id, code: 'MFA_REQUIRED' });
    assert.equal((await f.manager.status()).schoolLogin.retryAt, new Date(clock + 5 * 60000).toISOString());
  } finally { await f.cleanup(); }
});

test('clearing credentials or disabling login revokes password submission authorization', async () => {
  const f = await fixture();
  try {
    await f.pair(undefined, { renew: false });
    await f.request('/v1/school-login', { username: '2098765', password: 'synthetic-only' });
    await f.manager.requestRenew({ manual: true });
    const job = (await f.request('/v1/command')).data.job;
    await f.request('/v1/school-login/claim', { jobId: job.id });
    assert.equal((await f.request('/v1/school-login/authorize', { jobId: job.id })).status, 200);
    await f.request('/v1/school-login/clear', {});
    assert.equal((await f.request('/v1/school-login/authorize', { jobId: job.id })).data.error.code, 'JOB_EXPIRED');
    assert.equal((await f.request('/v1/school-login/claim', { jobId: job.id })).status, 409);
    await f.manager.action('disable');
    assert.equal((await f.request('/v1/school-login/authorize', { jobId: job.id })).status, 409);
  } finally { await f.cleanup(); }
});

test('a delayed vault read cannot deliver passwords after cancellation or job expiry', async () => {
  for (const mode of ['disable', 'clear', 'expire']) {
    let clock = Date.now(), release;
    const store = { status: async () => ({ supported: true, configured: true }), save: async () => {}, clear: async () => {},
      read: async () => { await new Promise(resolve => { release = resolve; }); return { username: '2098765', password: 'never-return-this' }; } };
    const f = await fixture({ now: () => clock, schoolLoginStore: store });
    try {
      await f.pair(); const job = (await f.request('/v1/command')).data.job;
      const claim = f.request('/v1/school-login/claim', { jobId: job.id });
      while (!release) await new Promise(resolve => setImmediate(resolve));
      if (mode === 'disable') await f.manager.action('disable');
      if (mode === 'clear') await f.request('/v1/school-login/clear', {});
      if (mode === 'expire') clock += 16 * 60000;
      release();
      const result = await claim;
      assert.equal(result.data.error.code, 'JOB_EXPIRED');
      assert.ok(!JSON.stringify(result).includes('never-return-this'));
    } finally { release?.(); await f.cleanup(); }
  }
});

test('a damaged optional password store preserves bridge status and can be cleared', async () => {
  let corrupt = true;
  const store = { status: async () => {
    if (corrupt) throw Object.assign(new Error('secret details'), { code: 'SCHOOL_LOGIN_INVALID_STORE' });
    return { supported: true, configured: false };
  }, clear: async () => { corrupt = false; } };
  const f = await fixture({ schoolLoginStore: store });
  try {
    await f.pair(undefined, { renew: false });
    const response = await f.request('/v1/status');
    assert.equal(response.status, 200); assert.equal(response.data.autoLogin.paired, true);
    assert.equal(response.data.autoLogin.schoolLogin.errorCode, 'SCHOOL_LOGIN_INVALID_STORE');
    assert.ok(!JSON.stringify(response).includes('secret details'));
    const clear = await f.request('/v1/school-login/clear', {});
    assert.equal(clear.status, 200); assert.equal(clear.data.schoolLogin.configured, false);
  } finally { await f.cleanup(); }
});
