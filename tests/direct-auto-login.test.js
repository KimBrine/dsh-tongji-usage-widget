import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request as httpRequest } from 'node:http';
import { createAutoLoginManager } from '../lib/auto-login.js';
import { writePrivateJson } from '../lib/credential-store.js';
import { createCookieJar, createIamSessionStore } from '../lib/iam-session-store.js';
import { createUsageService } from '../lib/service.js';
import { AGI_ORIGIN, IAM_DISCOVER_URL, IAM_ORIGIN, SCHOOL_ENTITY } from '../lib/iam-client.js';

const jwt = ({ userId = 1, issued = Math.floor(Date.now() / 1000), expires = issued + 7200 } = {}) =>
  [
    Buffer.from(JSON.stringify({ alg: 'HS256' })).toString('base64url'),
    Buffer.from(JSON.stringify({ user_id: userId, iss: 'test-platform', iat: issued, exp: expires })).toString('base64url'),
    Buffer.from('synthetic-signature').toString('base64url'),
  ].join('.');

function redirectResponse(location, cookies = []) {
  const headers = new Headers({ Location: location });
  for (const cookie of cookies) headers.append('Set-Cookie', cookie);
  return new Response(null, { status: 302, headers });
}

function iamHtml(lcKey = 'lc-direct') {
  return `<!doctype html><html><body>
    <form method="post" id="authen1Form" action="/idp/AuthnEngine?currentAuth=urn_oasis_names_tc_SAML_2.0_ac_classes_BAMUsernamePassword&amp;authnLcKey=${lcKey}&amp;entityId=${SCHOOL_ENTITY}">
      <input type="text" name="j_username" value="">
      <input type="password" name="j_password" value="">
      <input type="text" name="j_checkcode" value="请输入验证码">
      <input type="hidden" name="spAuthChainCode" id="spAuthChainCode1" value="">
      <input type="hidden" name="authnLcKey" value="${lcKey}">
      <script>$("#spAuthChainCode1").val('chain123');</script>
    </form>
  </body></html>`;
}

async function directFixture({ now = Date.now, oldToken, schoolCredentials = { username: '2098765', password: 'Synthetic-Password-Only' }, fetchImpl, iamClient } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'tongji-direct-auto-'));
  const credentialFile = join(directory, 'credentials.json');
  const configFile = join(directory, 'bridge.json');
  const iamSessionFile = join(directory, 'iam-session.json');
  const original = oldToken || jwt({ issued: Math.floor(now() / 1000) - 1800 });
  await writePrivateJson(credentialFile, { version: 1, accessToken: original });

  let creds = schoolCredentials ? { ...schoolCredentials } : null;
  let schoolReads = 0;
  const schoolLoginStore = {
    status: async () => ({ supported: true, configured: !!creds, usernameHint: creds ? '20***65' : null }),
    save: async (value) => { creds = { ...value }; },
    read: async () => { schoolReads++; return creds && { ...creds }; },
    clear: async () => { creds = null; },
  };
  const iamSessionStore = createIamSessionStore({ file: iamSessionFile, platform: 'linux', now });

  const manager = createAutoLoginManager({
    port: 0,
    configFile,
    credentialFile,
    iamSessionFile,
    iamSessionStore,
    schoolLoginStore,
    ...(iamClient ? { iamClient } : {}),
    fetchImpl,
    now,
    intervalMs: 1_000_000,
  });
  await manager.start();

  const pairExtension = async () => {
    const extId = 'a'.repeat(32);
    const port = (await manager.status()).port;
    const setup = await manager.action('pair');
    const res = await new Promise((resolve, reject) => {
      const req = httpRequest({
        hostname: '127.0.0.1',
        port,
        path: '/v1/pair',
        method: 'POST',
        headers: { Origin: `chrome-extension://${extId}`, 'X-Tongji-Extension': extId, 'Content-Type': 'application/json' },
      }, (r) => {
        const chunks = [];
        r.on('data', (c) => chunks.push(c));
        r.on('end', () => resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))));
        r.on('error', reject);
      });
      req.on('error', reject);
      req.end(JSON.stringify({ code: setup.pairCode, browser: 'chrome' }));
    });
    const reqJson = (path, body) => new Promise((resolve, reject) => {
      const req = httpRequest({
        hostname: '127.0.0.1',
        port,
        path,
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          Origin: `chrome-extension://${extId}`,
          'X-Tongji-Extension': extId,
          Authorization: `Bearer ${res.bridgeKey}`,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
      }, (r) => {
        const chunks = [];
        r.on('data', (c) => chunks.push(c));
        r.on('end', () => resolve({ status: r.statusCode, data: JSON.parse(Buffer.concat(chunks).toString('utf8')) }));
        r.on('error', reject);
      });
      req.on('error', reject);
      req.end(body === undefined ? undefined : JSON.stringify(body));
    });
    return { reqJson };
  };

  return {
    manager,
    credentialFile,
    iamSessionStore,
    original,
    schoolReads: () => schoolReads,
    pairExtension,
    cleanup: async () => {
      await manager.dispose();
      await rm(directory, { recursive: true, force: true });
    },
  };
}

test('Tier 1 proactive silent renewal refreshes JWT 2 minutes before expiry using IAM cookies without reading password', async t => {
  const issuedSec = Math.floor(Date.now() / 1000);
  let clock = issuedSec * 1000;
  t.mock.method(Date, 'now', () => clock);
  let renewedToken;
  const f = await directFixture({
    now: () => clock,
    oldToken: jwt({ issued: issuedSec, expires: issuedSec + 7200 }),
    fetchImpl: async (url, init) => {
      if (url === IAM_DISCOVER_URL) {
        return Response.json({ code: 200, data: { redirect_url: `${IAM_ORIGIN}/idp/oauth2/authorize?client_id=${SCHOOL_ENTITY}` } });
      }
      if (url.startsWith(`${IAM_ORIGIN}/idp/oauth2/authorize`)) {
        assert.match(init.headers.Cookie, /TGC=seed-cookie/);
        return redirectResponse(`${AGI_ORIGIN}/callback?code=c1`);
      }
      if (url.startsWith(`${AGI_ORIGIN}/callback`)) {
        renewedToken = jwt({ issued: clock / 1000, expires: clock / 1000 + 7200 });
        return redirectResponse(`${AGI_ORIGIN}/sso/callback?token=${renewedToken}`);
      }
      if (url === `${AGI_ORIGIN}/api/v1/auth/me`) {
        assert.equal(init.headers.Authorization, `Bearer ${renewedToken}`);
        return Response.json({ code: 200, data: { id: 1 } });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    },
  });

  try {
    const jar = createCookieJar([], { now: () => clock });
    jar.applyResponse(IAM_ORIGIN, new Response(null, { headers: { 'Set-Cookie': 'TGC=seed-cookie; Path=/idp; Secure' } }));
    await f.iamSessionStore.save(jar.snapshot(clock));

    const initialStatus = await f.manager.status();
    assert.equal(initialStatus.paired, false);
    assert.equal(initialStatus.directLogin.available, true);
    assert.equal(initialStatus.directLogin.hasSessionCookies, true);
    assert.equal(initialStatus.state, 'idle');
    assert.equal(initialStatus.nextRenewAt, new Date((issuedSec + 7200 - 120) * 1000).toISOString());

    // 1 ms before lead boundary -> no renewal yet
    clock = (issuedSec + 7200 - 120) * 1000 - 1;
    await f.manager.check();
    assert.equal(JSON.parse(await readFile(f.credentialFile, 'utf8')).accessToken, f.original);

    // At lead boundary -> silent renewal succeeds without touching password
    clock += 1;
    await f.manager.check();
    assert.equal(JSON.parse(await readFile(f.credentialFile, 'utf8')).accessToken, renewedToken);
    assert.equal(f.schoolReads(), 0);
    const after = await f.manager.status();
    assert.equal(after.state, 'success');
    assert.equal(after.directLogin.lastMethod, 'iam_cookie');
  } finally {
    await f.cleanup();
  }
});

test('Tier 2 falls back from SSO_EXPIRED to passwordLogin and persists IAM cookies for the next silent renewal', async t => {
  const issuedSec = Math.floor(Date.now() / 1000);
  let clock = issuedSec * 1000;
  t.mock.method(Date, 'now', () => clock);
  let phase = 'password';
  let token1, token2;

  const f = await directFixture({
    now: () => clock,
    oldToken: jwt({ issued: issuedSec - 7200, expires: issuedSec }),
    fetchImpl: async (url, init) => {
      if (url === `${AGI_ORIGIN}/api/v1/auth/me`) {
        return Response.json({ code: 200, data: { id: 1 } });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    },
    iamClient: {
      silentRenew: async ({ jar }) => {
        if (phase === 'silent') {
          assert.match(jar.cookieHeader(`${IAM_ORIGIN}/idp/`), /TGC=fresh-sso/);
          token2 = jwt({ issued: clock / 1000, expires: clock / 1000 + 7200 });
          return { ok: true, accessToken: token2 };
        }
        return { ok: false, code: 'SSO_EXPIRED' };
      },
      passwordLogin: async ({ jar, username, password }) => {
        assert.equal(username, '2098765');
        assert.equal(password, 'Synthetic-Password-Only');
        jar.applyResponse(IAM_ORIGIN, new Response(null, { headers: { 'Set-Cookie': 'TGC=fresh-sso; Path=/idp; Secure' } }));
        token1 = jwt({ issued: clock / 1000, expires: clock / 1000 + 7200 });
        return { ok: true, accessToken: token1 };
      },
      fetchCaptchaImage: async () => { throw new Error('unused'); },
    },
  });

  try {
    await f.manager.check();
    assert.equal(JSON.parse(await readFile(f.credentialFile, 'utf8')).accessToken, token1);
    assert.equal(f.schoolReads(), 1);
    const s1 = await f.manager.status();
    assert.equal(s1.directLogin.lastMethod, 'iam_password');
    assert.equal(s1.directLogin.hasSessionCookies, true);

    phase = 'silent';
    clock += (7200 - 120) * 1000;
    await f.manager.check();
    assert.equal(JSON.parse(await readFile(f.credentialFile, 'utf8')).accessToken, token2);
    assert.equal(f.schoolReads(), 1, 'second cycle reused saved IAM cookies without reading school password');
    const s2 = await f.manager.status();
    assert.equal(s2.directLogin.lastMethod, 'iam_cookie');
  } finally {
    await f.cleanup();
  }
});

test('inline CAPTCHA flow supports refresh, retry, completion, cancellation, and expiry backoff', async () => {
  let clock = Math.floor(Date.now() / 1000) * 1000;
  let token;
  let imgCounter = 0;

  const f = await directFixture({
    now: () => clock,
    oldToken: jwt({ issued: clock / 1000 - 7200, expires: clock / 1000 }),
    fetchImpl: async (url) => {
      if (url === `${AGI_ORIGIN}/api/v1/auth/me`) {
        return Response.json({ code: 200, data: { id: 1 } });
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
    iamClient: {
      silentRenew: async () => ({ ok: false, code: 'SSO_EXPIRED' }),
      passwordLogin: async ({ jar, captcha }) => {
        if (!captcha) {
          return {
            ok: false,
            code: 'CAPTCHA_REQUIRED',
            captchaImage: `data:image/jpeg;base64,${Buffer.from('cap-1').toString('base64')}`,
            retry: false,
            form: { lcKey: 'lc1' },
            pageUrl: `${IAM_ORIGIN}/idp/authcenter/ActionAuthChain`,
            html: iamHtml(),
          };
        }
        if (captcha !== 'GOOD') {
          return {
            ok: false,
            code: 'CAPTCHA_REQUIRED',
            captchaImage: `data:image/jpeg;base64,${Buffer.from('cap-retry').toString('base64')}`,
            retry: true,
            form: { lcKey: 'lc1' },
            pageUrl: `${IAM_ORIGIN}/idp/authcenter/ActionAuthChain`,
            html: iamHtml(),
          };
        }
        jar.applyResponse(IAM_ORIGIN, new Response(null, { headers: { 'Set-Cookie': 'TGC=cap-cookie; Path=/idp' } }));
        token = jwt({ issued: clock / 1000, expires: clock / 1000 + 7200 });
        return { ok: true, accessToken: token };
      },
      fetchCaptchaImage: async () => `data:image/jpeg;base64,${Buffer.from(`cap-refresh-${++imgCounter}`).toString('base64')}`,
    },
  });

  try {
    const first = (await f.manager.action('renew')).autoLogin;
    assert.equal(first.state, 'waiting_for_captcha');
    assert.equal(first.challenge.kind, 'image');
    assert.ok(!JSON.stringify(first).includes('Synthetic-Password-Only'));

    const refreshed = await f.manager.action('refresh-captcha', { challengeId: first.challenge.id });
    assert.match(refreshed.autoLogin.challenge.image, /Y2FwLXJlZnJlc2gtMQ==/);

    const bad = await f.manager.action('submit-captcha', { challengeId: refreshed.autoLogin.challenge.id, code: 'BAD' });
    assert.equal(bad.ok, false);
    assert.equal(bad.error.code, 'CAPTCHA_REQUIRED');
    assert.notEqual(bad.autoLogin.challenge.id, refreshed.autoLogin.challenge.id);

    const good = await f.manager.action('submit-captcha', { challengeId: bad.autoLogin.challenge.id, code: 'GOOD' });
    assert.equal(good.ok, true);
    assert.equal(good.autoLogin.state, 'success');
    assert.equal(good.autoLogin.challenge, null);
    assert.equal(JSON.parse(await readFile(f.credentialFile, 'utf8')).accessToken, token);

    // Trigger another captcha, cancel it, then trigger and let 3-minute TTL expire into verification backoff
    clock += 4000;
    const cap2 = (await f.manager.action('renew')).autoLogin;
    assert.equal(cap2.state, 'waiting_for_captcha');
    const cancelled = await f.manager.action('cancel-captcha');
    assert.equal(cancelled.autoLogin.challenge, null);

    clock += 4000;
    const cap3 = (await f.manager.action('renew')).autoLogin;
    assert.equal(cap3.state, 'waiting_for_captcha');
    clock += 3 * 60000 + 1;
    const expiredStatus = await f.manager.status();
    assert.equal(expiredStatus.challenge, null);
    assert.equal(expiredStatus.schoolLogin.paused, true);
    assert.equal(expiredStatus.schoolLogin.pauseReason, 'verification_required');
  } finally {
    await f.cleanup();
  }
});

test('PASSWORD_REJECTED pauses permanently and MFA_REQUIRED falls back to paired browser or progressive backoff', async () => {
  let clock = Math.floor(Date.now() / 1000) * 1000;
  let mode = 'bad_password';

  const f = await directFixture({
    now: () => clock,
    oldToken: jwt({ issued: clock / 1000 - 7200, expires: clock / 1000 }),
    fetchImpl: async () => Response.json({ code: 200, data: { id: 1 } }),
    iamClient: {
      silentRenew: async () => ({ ok: false, code: 'SSO_EXPIRED' }),
      passwordLogin: async () => ({ ok: false, code: mode === 'bad_password' ? 'PASSWORD_REJECTED' : 'MFA_REQUIRED' }),
      fetchCaptchaImage: async () => { throw new Error('unused'); },
    },
  });

  try {
    const rejected = (await f.manager.action('renew')).autoLogin;
    assert.equal(rejected.state, 'waiting_for_login');
    assert.equal(rejected.schoolLogin.pauseReason, 'password_rejected');

    // Manual renew and time progression do not re-try a rejected password
    clock += 3600_000;
    await f.manager.action('renew');
    assert.equal(f.schoolReads(), 1);

    // Pair a browser and re-save school credentials -> MFA_REQUIRED falls back to browser extension command
    mode = 'mfa';
    const { reqJson } = await f.pairExtension();
    await reqJson('/v1/school-login', { username: '2098765', password: 'Corrected-Password' });
    clock += 4000;
    await f.manager.action('renew');
    const cmd = (await reqJson('/v1/command')).data.job;
    assert.equal(cmd.kind, 'renew');
  } finally {
    await f.cleanup();
  }
});

test('MFA_REQUIRED without paired browser enters progressive verification backoff', async () => {
  let clock = Math.floor(Date.now() / 1000) * 1000;
  const f = await directFixture({
    now: () => clock,
    oldToken: jwt({ issued: clock / 1000 - 7200, expires: clock / 1000 }),
    fetchImpl: async () => Response.json({ code: 200, data: { id: 1 } }),
    iamClient: {
      silentRenew: async () => ({ ok: false, code: 'SSO_EXPIRED' }),
      passwordLogin: async () => ({ ok: false, code: 'MFA_REQUIRED' }),
      fetchCaptchaImage: async () => { throw new Error('unused'); },
    },
  });

  try {
    await f.manager.check();
    const s1 = await f.manager.status();
    assert.equal(s1.schoolLogin.pauseReason, 'verification_required');
    assert.equal(s1.schoolLogin.retryAt, new Date(clock + 5 * 60000).toISOString());

    clock += 5 * 60000;
    await f.manager.check();
    const s2 = await f.manager.status();
    assert.equal(s2.schoolLogin.pauseReason, 'verification_required');
    assert.equal(s2.schoolLogin.retryAt, new Date(clock + 15 * 60000).toISOString());
  } finally {
    await f.cleanup();
  }
});

test('disabling during in-flight Direct HTTP login aborts commit without overwriting credentials', async () => {
  let clock = Math.floor(Date.now() / 1000) * 1000;
  let release;
  const f = await directFixture({
    now: () => clock,
    oldToken: jwt({ issued: clock / 1000 - 7200, expires: clock / 1000 }),
    fetchImpl: async () => Response.json({ code: 200, data: { id: 1 } }),
    iamClient: {
      silentRenew: async () => ({ ok: false, code: 'SSO_EXPIRED' }),
      passwordLogin: async () => {
        await new Promise((resolve) => { release = resolve; });
        return { ok: true, accessToken: jwt({ issued: clock / 1000, expires: clock / 1000 + 7200 }) };
      },
      fetchCaptchaImage: async () => { throw new Error('unused'); },
    },
  });

  try {
    const renewing = f.manager.action('renew');
    while (!release) await new Promise((resolve) => setImmediate(resolve));
    await f.manager.action('disable');
    release();
    const result = await renewing;
    assert.equal(result.autoLogin.enabled, false);
    assert.equal(JSON.parse(await readFile(f.credentialFile, 'utf8')).accessToken, f.original);
  } finally {
    await f.cleanup();
  }
});

test('createUsageService immediately retries quota query in the same status() call after Direct HTTP renewal', async () => {
  const clock = Math.floor(Date.now() / 1000) * 1000;
  const freshToken = jwt({ issued: clock / 1000, expires: clock / 1000 + 7200 });
  const f = await directFixture({
    now: () => clock,
    oldToken: jwt({ issued: clock / 1000 - 7200, expires: clock / 1000 }),
    fetchImpl: async () => Response.json({ code: 200, data: { id: 1 } }),
    iamClient: {
      silentRenew: async () => ({ ok: false, code: 'SSO_EXPIRED' }),
      passwordLogin: async ({ jar }) => {
        jar.applyResponse(IAM_ORIGIN, new Response(null, { headers: { 'Set-Cookie': 'TGC=auto-recovered; Path=/idp' } }));
        return { ok: true, accessToken: freshToken };
      },
      fetchCaptchaImage: async () => { throw new Error('unused'); },
    },
  });

  try {
    let queryCalls = 0;
    const service = createUsageService({
      autoLogin: f.manager,
      now: () => clock,
      credentialStatus: async () => ({ configured: true, type: 'token' }),
      credentialRevision: async () => JSON.parse(await readFile(f.credentialFile, 'utf8')).accessToken,
      query: async () => {
        queryCalls++;
        const current = JSON.parse(await readFile(f.credentialFile, 'utf8')).accessToken;
        if (current === f.original) {
          throw Object.assign(new Error('expired'), { code: 'AUTH_EXPIRED' });
        }
        return { points: { source: 'account', planRemaining: 888, totalAvailable: 888 }, usage: { range: 'today', pointsCost: 1 } };
      },
    });

    const result = await service.status();
    assert.equal(queryCalls, 2);
    assert.equal(result.error, null);
    assert.equal(result.report.points.planRemaining, 888);
    assert.equal(result.autoLogin.state, 'success');
    assert.equal(result.autoLogin.directLogin.lastMethod, 'iam_password');
    service.dispose();
  } finally {
    await f.cleanup();
  }
});

test('inline SMS/email verification pauses without auto-sending, handles resend cooldown and invalid codes, and succeeds on valid code', async (t) => {
  let clock = Math.floor(Date.now() / 1000) * 1000;
  t.mock.method(Date, 'now', () => clock);
  const sentMethods = [];
  const freshToken = jwt({ issued: clock / 1000 + 60, expires: clock / 1000 + 7200 });

  const f = await directFixture({
    now: () => clock,
    oldToken: jwt({ issued: clock / 1000 - 7200, expires: clock / 1000 }),
    fetchImpl: async () => Response.json({ code: 200, data: { id: 1 } }),
    iamClient: {
      silentRenew: async () => ({ ok: false, code: 'SSO_EXPIRED' }),
      passwordLogin: async () => ({
        ok: false,
        code: 'SMS_REQUIRED',
        smsUsername: 'SECRET_SMS_USERNAME_DO_NOT_LEAK',
        methods: [
          { type: 'sms', label: '手机短信', target: '138****5678' },
          { type: 'email', label: '邮箱验证码', target: 'a***@tongji.edu.cn' },
        ],
        form4: { action: `${IAM_ORIGIN}/idp/AuthnEngine`, lcKey: 'lc-sms', fields: new Map(), order: [] },
        pageUrl: `${IAM_ORIGIN}/idp/authcenter/ActionAuthChain`,
      }),
      fetchCaptchaImage: async () => { throw new Error('unused'); },
      sendSmsCode: async ({ method, smsUsername }) => {
        assert.equal(smsUsername, 'SECRET_SMS_USERNAME_DO_NOT_LEAK');
        sentMethods.push(method);
        return { ok: true, validMinutes: 5 };
      },
      submitSmsCode: async ({ jar, method, code, smsUsername }) => {
        assert.equal(smsUsername, 'SECRET_SMS_USERNAME_DO_NOT_LEAK');
        if (code !== '123456' || method !== 'sms') {
          return { ok: false, code: 'SMS_CODE_INVALID', tip: '短信验证码不正确' };
        }
        jar.applyResponse(IAM_ORIGIN, new Response(null, { headers: { 'Set-Cookie': 'TGC=sms-recovered; Path=/idp' } }));
        return { ok: true, accessToken: freshToken };
      },
    },
  });

  try {
    const start = await f.manager.action('renew');
    assert.equal(start.autoLogin.state, 'waiting_for_sms');
    assert.equal(start.autoLogin.challenge.kind, 'sms');
    assert.equal(start.autoLogin.challenge.methods.length, 2);
    assert.equal(sentMethods.length, 0, 'never auto-sends verification codes');
    assert.equal(JSON.stringify(start.autoLogin).includes('SECRET_SMS_USERNAME_DO_NOT_LEAK'), false);

    const emailSent = await f.manager.action('send-sms', {
      challengeId: start.autoLogin.challenge.id,
      method: 'email',
    });
    assert.equal(emailSent.ok, true);
    assert.deepEqual(sentMethods, ['email']);
    assert.equal(emailSent.autoLogin.challenge.sentMethod, 'email');
    assert.match(emailSent.autoLogin.challenge.statusMessage, /5 分钟内有效/);

    await assert.rejects(
      () => f.manager.action('send-sms', { challengeId: start.autoLogin.challenge.id, method: 'email' }),
      (err) => err.code === 'SMS_TOO_FAST',
    );

    const smsSent = await f.manager.action('send-sms', {
      challengeId: start.autoLogin.challenge.id,
      method: 'sms',
    });
    assert.equal(smsSent.ok, true);
    assert.deepEqual(sentMethods, ['email', 'sms']);

    const bad = await f.manager.action('submit-sms', {
      challengeId: start.autoLogin.challenge.id,
      method: 'sms',
      code: '000000',
    });
    assert.equal(bad.ok, false);
    assert.equal(bad.error.code, 'SMS_CODE_INVALID');
    assert.equal(bad.autoLogin.state, 'waiting_for_sms', 'directRunning cleared and challenge preserved');

    clock += 60000;
    const ok = await f.manager.action('submit-sms', {
      challengeId: start.autoLogin.challenge.id,
      method: 'sms',
      code: '123456',
    });
    assert.equal(ok.ok, true);
    assert.equal(ok.autoLogin.state, 'success');
    assert.equal(ok.autoLogin.challenge, null);
    assert.equal(ok.autoLogin.directLogin.lastMethod, 'iam_password');
    assert.equal(JSON.parse(await readFile(f.credentialFile, 'utf8')).accessToken, freshToken);
  } finally {
    await f.cleanup();
  }
});

test('inline SMS challenge supports cancel-sms and applies backoff when TTL expires', async () => {
  let clock = Math.floor(Date.now() / 1000) * 1000;
  const f = await directFixture({
    now: () => clock,
    oldToken: jwt({ issued: clock / 1000 - 7200, expires: clock / 1000 }),
    fetchImpl: async () => Response.json({ code: 200, data: { id: 1 } }),
    iamClient: {
      silentRenew: async () => ({ ok: false, code: 'SSO_EXPIRED' }),
      passwordLogin: async () => ({
        ok: false,
        code: 'SMS_REQUIRED',
        smsUsername: '2098765',
        methods: [{ type: 'sms', label: '手机短信', target: '138****5678' }],
        form4: { action: `${IAM_ORIGIN}/idp/AuthnEngine`, lcKey: 'lc-exp', fields: new Map(), order: [] },
        pageUrl: `${IAM_ORIGIN}/idp/authcenter/ActionAuthChain`,
      }),
      fetchCaptchaImage: async () => { throw new Error('unused'); },
      sendSmsCode: async () => ({ ok: true, validMinutes: 5 }),
      submitSmsCode: async () => ({ ok: false, code: 'SMS_CODE_INVALID' }),
    },
  });

  try {
    const s1 = await f.manager.action('renew');
    assert.equal(s1.autoLogin.state, 'waiting_for_sms');
    const canceled = await f.manager.action('cancel-sms');
    assert.equal(canceled.ok, true);
    assert.equal(canceled.autoLogin.challenge, null);

    clock += 5000;
    const s2 = await f.manager.action('renew');
    assert.equal(s2.autoLogin.state, 'waiting_for_sms');

    clock += 3 * 60000 + 1;
    const expired = await f.manager.status();
    assert.equal(expired.challenge, null);
    assert.equal(expired.state, 'waiting_for_login');
    assert.equal(expired.activeJob, false);
    assert.equal(expired.schoolLogin.paused, true);
    assert.equal(expired.schoolLogin.pauseReason, 'verification_required');
  } finally {
    await f.cleanup();
  }
});
