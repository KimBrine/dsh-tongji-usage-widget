import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createServer } from 'node:http';
import plugin, { registerRoutes, browserScript, BASE_PATH } from '../lib/index.js';

test('real HTTP route enforces host authentication and never exposes credentials', async () => {
  const routes = new Map();
  let rejection, calls = 0, disposed = false;
  const ctx = {
    webServer: { register(route) { routes.set(route.path, route); return () => routes.delete(route.path); } },
    connection: { requestRejection() { return rejection; } },
  };
  const cleanup = registerRoutes(ctx, { status: async () => { calls++; return { report: { points: { planRemaining: 12 } } }; }, dispose() { disposed = true; } });
  const server = createServer((req, res) => routes.get(new URL(req.url, 'http://local').pathname)?.handler(req, res));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}${BASE_PATH}`;
  try {
    assert.equal((await fetch(`${base}/status.json`)).status, 403);
    assert.equal((await fetch(`${base}/status.json`, { headers: { 'X-Tongji-Widget': '1', 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
    rejection = 401;
    assert.equal((await fetch(`${base}/status.json`, { headers: { 'X-Tongji-Widget': '1' } })).status, 401);
    rejection = undefined;
    const response = await fetch(`${base}/status.json`, { headers: { 'X-Tongji-Widget': '1' } });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal((await response.json()).report.points.planRemaining, 12);
    assert.equal(calls, 1);
    assert.equal((await fetch(`${base}/status.json`, { method: 'POST' })).status, 405);
    const script = await (await fetch(`${base}/widget.js`)).text();
    new vm.Script(script);
    assert.ok(!script.includes('credentials.json'));
    assert.ok(!script.includes('Authorization'));
  } finally { cleanup(); await new Promise(resolve => server.close(resolve)); }
  assert.equal(disposed, true);
  assert.equal(routes.size, 0);
});

test('desktop injection registers synchronously and loader failure is harmless', () => {
  const listeners = new Map();
  let requested;
  plugin.apply({ on(event, handler) { listeners.set(event, handler); }, inject(names) { requested = names; } });
  assert.deepEqual(requested, ['webServer', 'connection']);
  const rows = [];
  listeners.get('webserver/index-inject')(rows);
  listeners.get('webserver/index-inject')(rows);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].kind, 'script');
  const added = [];
  vm.runInNewContext(rows[0].text, { document: { createElement: () => ({}), body: { appendChild: script => added.push(script) } } });
  assert.equal(added[0].src, `${BASE_PATH}/widget.js`);
  assert.doesNotThrow(() => added[0].onerror());
  assert.doesNotThrow(() => new vm.Script(browserScript()));
});
test('automatic-login actions require the DSH operator guard and a bounded valid POST', async () => {
  const routes = new Map(); let calls = 0, deny = true;
  const ctx = { webServer: { register(route) { routes.set(route.path, route); return () => routes.delete(route.path); } },
    connection: { requestRejection() { return deny ? 401 : undefined; } } };
  const cleanup = registerRoutes(ctx, { status: async () => ({}), dispose() {} }, { action: async action => { calls++; return { action, pairCode: '12345678' }; } });
  const server = createServer((req, res) => { const route = routes.get(new URL(req.url, 'http://local').pathname); if (route) route.handler(req, res); else { res.writeHead(404); res.end(); } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}${BASE_PATH}/auto-login`;
  const post = body => fetch(url, { method: 'POST', headers: { 'X-Tongji-Widget': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  try {
    assert.equal((await post({ action: 'pair' })).status, 403); assert.equal(calls, 0);
    deny = false;
    assert.equal((await post({ action: 'unsupported' })).status, 400);
    assert.equal((await post({ action: 'pair', extra: 'x'.repeat(3000) })).status, 400);
    const response = await post({ action: 'pair' }); assert.equal(response.status, 200);
    assert.equal((await response.json()).pairCode, '12345678'); assert.equal(calls, 1);
  } finally { cleanup(); await new Promise(resolve => server.close(resolve)); }
});

test('manual update checks require operator access and return version data without querying usage', async () => {
  const routes = new Map(); let deny = true, checks = 0;
  const ctx = { webServer: { register(route) { routes.set(route.path, route); return () => routes.delete(route.path); } },
    connection: { requestRejection() { return deny ? 401 : undefined; } } };
  const cleanup = registerRoutes(ctx, { status: async () => { throw new Error('usage must not be queried'); }, dispose() {},
    checkUpdate: async () => { checks++; return { updates: { state: 'available', currentVersion: '0.2.1', latestVersion: '0.3.0' } }; } });
  const server = createServer((req, res) => routes.get(new URL(req.url, 'http://local').pathname)?.handler(req, res));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}${BASE_PATH}/updates.json`;
  const headers = { 'X-Tongji-Widget': '1' };
  try {
    assert.equal((await fetch(url)).status, 403);
    assert.equal((await fetch(url, { headers })).status, 401);
    deny = false;
    assert.equal((await fetch(url, { headers: { ...headers, 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
    assert.equal((await fetch(url, { method: 'POST', headers })).status, 405);
    assert.equal(checks, 0);
    const response = await fetch(url, { headers });
    assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal((await response.json()).updates.latestVersion, '0.3.0'); assert.equal(checks, 1);
  } finally { cleanup(); await new Promise(resolve => server.close(resolve)); }
  assert.equal(routes.size, 0);
});

test('plugin installation requires explicit guarded empty POST and never accepts arbitrary targets', async () => {
  const routes = new Map(); let deny = true, installs = 0;
  const ctx = { webServer: { register(route) { routes.set(route.path, route); return () => routes.delete(route.path); } },
    connection: { requestRejection() { return deny ? 401 : undefined; } } };
  const cleanup = registerRoutes(ctx, { dispose() {}, installUpdate: async () => { installs++; return { updates: { installer: { state: 'installed', restartRequired: true } } }; } });
  const server = createServer((req, res) => routes.get(new URL(req.url, 'http://local').pathname)?.handler(req, res));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}${BASE_PATH}/install-update`;
  const headers = { 'X-Tongji-Widget': '1', 'Content-Type': 'application/json' };
  const post = (body = '{}', extra = {}) => fetch(url, { method: 'POST', headers: { ...headers, ...extra }, body });
  try {
    assert.equal((await post()).status, 403); assert.equal(installs, 0);
    deny = false;
    assert.equal((await fetch(url, { headers })).status, 405);
    assert.equal((await post('{}', { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    for (const body of ['null', '[]', '{"url":"https://untrusted.example"}', '{"path":"C:/"}', 'x'.repeat(129)]) {
      assert.equal((await post(body)).status, 400);
    }
    assert.equal((await post('{}', { 'Content-Type': 'text/plain' })).status, 400);
    assert.equal(installs, 0);
    const response = await post(); assert.equal(response.status, 200);
    assert.equal((await response.json()).updates.installer.state, 'installed'); assert.equal(installs, 1);
  } finally { cleanup(); await new Promise(resolve => server.close(resolve)); }
});

test('serialized browserScript executes in an isolated browser VM and mounts widget assets cleanly', async () => {
  let mountedAssets = null;
  const appendedHosts = [];
  const makeEl = () => ({
    id: '', style: {}, hidden: false, textContent: '', value: '',
    classList: { add() {}, remove() {}, toggle() {} },
    setAttribute() {}, removeAttribute() {}, append() {}, replaceChildren() {}, focus() {}, remove() {}, closest() { return null; },
    addEventListener() {}, removeEventListener() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 312, bottom: 320, width: 312, height: 320 }),
    attachShadow() {
      const ids = new Map();
      const card = makeEl();
      return {
        set innerHTML(html) {
          mountedAssets = html;
          for (const m of html.matchAll(/\bid="([^"]+)"/g)) ids.set(m[1], makeEl());
        },
        getElementById: (id) => ids.get(id) || makeEl(),
        querySelector: () => card,
        querySelectorAll: () => [],
      };
    },
  });
  const doc = {
    hidden: false,
    documentElement: { getAttribute: () => 'dark', classList: { contains: () => false } },
    body: { append: (el) => appendedHosts.push(el) },
    querySelector: () => ({}),
    getElementById: () => null,
    createElement: () => makeEl(),
    addEventListener() {},
    removeEventListener() {},
  };
  const win = {
    document: doc,
    innerWidth: 1280,
    innerHeight: 800,
    setTimeout: () => 1,
    clearTimeout() {},
    addEventListener() {},
    removeEventListener() {},
    MutationObserver: class { observe() {} disconnect() {} },
    AbortSignal,
    URLSearchParams,
    fetch: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ report: { plan: { name: 'Pro' }, points: { source: 'plan', planRemaining: 500, planIncluded: 1000, remainingPercentage: 50 }, usage: { range: 'today', pointsCost: 5 } }, error: null }),
    }),
  };
  doc.defaultView = win;
  win.window = win;
  win.globalThis = win;

  vm.runInNewContext(browserScript(), win);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(appendedHosts.length, 1);
  assert.equal(appendedHosts[0].id, 'tongji-ai-usage-widget');
  assert.ok(mountedAssets.includes('backdrop-filter'), 'glassmorphic styles are bundled into browserScript');
  assert.equal(typeof win.__tongjiUsageDestroy, 'function');
  win.__tongjiUsageDestroy();
});

test('automatic-login captcha actions forward bounded payloads through the DSH operator guard', async () => {
  const routes = new Map();
  let deny = true;
  const received = [];
  const ctx = {
    webServer: { register(route) { routes.set(route.path, route); return () => routes.delete(route.path); } },
    connection: { requestRejection() { return deny ? 401 : undefined; } },
  };
  const cleanup = registerRoutes(
    ctx,
    { status: async () => ({}), dispose() {} },
    { action: async (action, body) => { received.push({ action, body }); return { ok: true, autoLogin: { state: 'idle' } }; } },
  );
  const server = createServer((req, res) => {
    const route = routes.get(new URL(req.url, 'http://local').pathname);
    if (route) route.handler(req, res);
    else { res.writeHead(404); res.end(); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}${BASE_PATH}/auto-login`;
  const post = (body) => fetch(url, {
    method: 'POST',
    headers: { 'X-Tongji-Widget': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  try {
    assert.equal((await post({ action: 'submit-captcha', challengeId: 'c1', code: '1234' })).status, 403);
    assert.equal((await post({ action: 'send-sms', challengeId: 's1', method: 'sms' })).status, 403);
    deny = false;
    assert.equal((await post({ action: 'refresh-captcha', challengeId: 'c1' })).status, 200);
    assert.equal((await post({ action: 'submit-captcha', challengeId: 'c1', code: 'abcd' })).status, 200);
    assert.equal((await post({ action: 'cancel-captcha' })).status, 200);
    assert.equal((await post({ action: 'send-sms', challengeId: 's1', method: 'sms' })).status, 200);
    assert.equal((await post({ action: 'submit-sms', challengeId: 's1', method: 'sms', code: '654321' })).status, 200);
    assert.equal((await post({ action: 'cancel-sms' })).status, 200);
    assert.deepEqual(
      received.map((entry) => entry.action),
      ['refresh-captcha', 'submit-captcha', 'cancel-captcha', 'send-sms', 'submit-sms', 'cancel-sms'],
    );
    assert.equal(received[1].body.code, 'abcd');
    assert.equal(received[4].body.code, '654321');
    assert.equal(received[4].body.method, 'sms');
  } finally {
    cleanup();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('DSH 0.3+ WebServer peer authorization and connection.admit work without requestRejection', async () => {
  const routes = new Map();
  let currentPeer;
  let admitResult;
  const ctx = {
    webServer: { register(route) { routes.set(route.path, route); return () => routes.delete(route.path); } },
    connection: {
      admit() {
        return admitResult;
      },
    },
  };
  const cleanup = registerRoutes(
    ctx,
    {
      status: async () => ({ report: { points: { planRemaining: 99 } } }),
      checkUpdate: async () => ({ updates: { state: 'current' } }),
      dispose() {},
    },
    { action: async (action) => ({ ok: true, action }) },
  );

  for (const route of routes.values()) {
    assert.equal(route.auth, 'required');
  }

  const server = createServer((req, res) => {
    const route = routes.get(new URL(req.url, 'http://local').pathname);
    if (route) route.handler(req, res, currentPeer);
    else { res.writeHead(404); res.end(); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}${BASE_PATH}`;

  try {
    // 1. Owner peer accepted on GET/POST APIs and /widget.js
    currentPeer = { principal: { kind: 'owner' }, signal: { aborted: false } };
    assert.equal((await fetch(`${base}/status.json`, { headers: { 'X-Tongji-Widget': '1' } })).status, 200);
    assert.equal((await fetch(`${base}/updates.json`, { headers: { 'X-Tongji-Widget': '1' } })).status, 200);
    assert.equal((await fetch(`${base}/widget.js`)).status, 200);
    assert.equal((await fetch(`${base}/auto-login`, {
      method: 'POST',
      headers: { 'X-Tongji-Widget': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'renew' }),
    })).status, 200);
    assert.equal((await fetch(`${base}/status.json`)).status, 403, 'missing marker header still rejected');
    assert.equal((await fetch(`${base}/status.json`, { headers: { 'X-Tongji-Widget': '1', 'Sec-Fetch-Site': 'cross-site' } })).status, 403);

    // 2. Non-owner peer rejected everywhere
    currentPeer = { principal: { kind: 'guest' }, signal: { aborted: false } };
    assert.equal((await fetch(`${base}/status.json`, { headers: { 'X-Tongji-Widget': '1' } })).status, 403);
    assert.equal((await fetch(`${base}/widget.js`)).status, 403);

    // 3. Aborted owner peer rejected
    currentPeer = { principal: { kind: 'owner' }, signal: { aborted: true } };
    assert.equal((await fetch(`${base}/status.json`, { headers: { 'X-Tongji-Widget': '1' } })).status, 401);
    assert.equal((await fetch(`${base}/widget.js`)).status, 401);
    assert.equal((await fetch(`${base}/auto-login`, {
      method: 'POST',
      headers: { 'X-Tongji-Widget': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'renew' }),
    })).status, 403);

    // 4. connection.admit fallback when peer is undefined
    currentPeer = undefined;
    admitResult = { rejection: 401 };
    assert.equal((await fetch(`${base}/status.json`, { headers: { 'X-Tongji-Widget': '1' } })).status, 401);
    assert.equal((await fetch(`${base}/auto-login`, {
      method: 'POST',
      headers: { 'X-Tongji-Widget': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'renew' }),
    })).status, 403);
    admitResult = { peer: { principal: { kind: 'owner' }, signal: { aborted: false } } };
    assert.equal((await fetch(`${base}/status.json`, { headers: { 'X-Tongji-Widget': '1' } })).status, 200);

    // 5. No requestRejection, no admit, and no peer -> fails closed with 403
    delete ctx.connection.admit;
    assert.equal((await fetch(`${base}/status.json`, { headers: { 'X-Tongji-Widget': '1' } })).status, 403);

    // 6. webserver/index-inject only injects for owner (or undefined legacy) peers
    const listeners = new Map();
    plugin.apply({ on(event, handler) { listeners.set(event, handler); }, inject() {} });
    const injectFn = listeners.get('webserver/index-inject');
    const guestRows = [];
    injectFn(guestRows, { principal: { kind: 'guest' } });
    assert.equal(guestRows.length, 0);
    const ownerRows = [];
    injectFn(ownerRows, { principal: { kind: 'owner' } });
    assert.equal(ownerRows.length, 1);
  } finally {
    cleanup();
    await new Promise((resolve) => server.close(resolve));
  }
});
