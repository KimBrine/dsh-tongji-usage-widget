import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCookieJar, createIamSessionStore } from '../lib/iam-session-store.js';

async function fixture(action) {
  const folder = await mkdtemp(join(tmpdir(), 'tongji-iam-session-'));
  try { await action(join(folder, 'private', 'iam-session.json'), folder); }
  finally { await rm(folder, { recursive: true, force: true }); }
}

function fakeCrypto() {
  const data = new Map();
  let n = 0;
  return {
    protect: async (plaintext) => {
      const cipher = Buffer.from(`synthetic-iam-cipher-${++n}`).toString('base64');
      data.set(cipher, plaintext);
      return cipher;
    },
    unprotect: async (ciphertext) => {
      if (!data.has(ciphertext)) throw new Error('synthetic decrypt failure');
      return data.get(ciphertext);
    },
  };
}

function mockResponse(cookies) {
  return {
    headers: {
      getSetCookie: () => cookies,
    },
  };
}

test('cookie jar enforces host allowlist, path matching, Secure flag, Max-Age precedence, and deletion', () => {
  let clock = 1_700_000_000_000;
  const jar = createCookieJar([], { now: () => clock });

  // Disallowed origin is ignored
  jar.applyResponse('https://evil.example/login', mockResponse(['evil=1; Path=/']));
  assert.equal(jar.cookieHeader('https://evil.example/login'), '');

  // Disallowed domain attribute is ignored
  jar.applyResponse('https://iam.tongji.edu.cn/idp/login', mockResponse([
    'bad_domain=1; Domain=evil.example; Path=/',
    'other_sub=1; Domain=other.tongji.edu.cn; Path=/',
    'sso=iam-secret; Path=/idp; HttpOnly; Secure',
    'root_sso=shared-sso; Domain=.tongji.edu.cn; Path=/; Max-Age=120; Expires=Thu, 01 Jan 1970 00:00:00 GMT',
  ]));
  jar.applyResponse('https://agi.tongji.edu.cn/callback', mockResponse(['agi_tok=old; Path=/', 'agi_only=temp; Path=/']));

  // Longest path first, boundary checked
  assert.equal(jar.cookieHeader('https://iam.tongji.edu.cn/idp/AuthnEngine'), 'sso=iam-secret; root_sso=shared-sso');
  assert.equal(jar.cookieHeader('https://iam.tongji.edu.cn/idpx/other'), 'root_sso=shared-sso');
  assert.equal(jar.cookieHeader('http://iam.tongji.edu.cn/idp/AuthnEngine'), 'root_sso=shared-sso', 'Secure cookie omitted over HTTP');
  assert.equal(jar.hasHostCookies('iam.tongji.edu.cn'), true);
  assert.equal(jar.hasHostCookies('agi.tongji.edu.cn'), true);

  // clearHost clears agi host-only cookies while preserving IAM and .tongji.edu.cn cookies
  jar.clearHost('agi.tongji.edu.cn');
  assert.equal(jar.cookieHeader('https://agi.tongji.edu.cn/'), 'root_sso=shared-sso');
  assert.equal(jar.cookieHeader('https://iam.tongji.edu.cn/idp/'), 'sso=iam-secret; root_sso=shared-sso');

  // Snapshot and restore keep session cookies (expiresAt: null) and unexpired Max-Age cookies
  const snap = jar.snapshot();
  const restored = createCookieJar(snap, { now: () => clock });
  assert.equal(restored.cookieHeader('https://iam.tongji.edu.cn/idp/'), 'sso=iam-secret; root_sso=shared-sso');

  // Expiry removes Max-Age cookie while keeping session cookie
  clock += 120_000;
  assert.equal(restored.cookieHeader('https://iam.tongji.edu.cn/idp/'), 'sso=iam-secret');

  // Max-Age=0 deletes session cookie
  restored.applyResponse('https://iam.tongji.edu.cn/idp/logout', mockResponse(['sso=; Path=/idp; Max-Age=0']));
  assert.equal(restored.cookieHeader('https://iam.tongji.edu.cn/idp/'), '');
  assert.equal(restored.hasHostCookies('iam.tongji.edu.cn'), false);
});

test('cookie jar supports fallback single Set-Cookie header splitting with Expires dates', () => {
  const clock = Date.parse('2026-11-01T00:00:00Z');
  const jar = createCookieJar([], { now: () => clock });
  jar.applyResponse('https://iam.tongji.edu.cn/idp/login', {
    headers: {
      get: (name) => name.toLowerCase() === 'set-cookie'
        ? 'JSESSIONID=abc123; Path=/idp; Expires=Wed, 01 Dec 2027 00:00:00 GMT, route=r1; Path=/'
        : null,
    },
  });
  assert.equal(jar.cookieHeader('https://iam.tongji.edu.cn/idp/AuthnEngine'), 'JSESSIONID=abc123; route=r1');
});

test('iam session store encrypts cookies with DPAPI on win32 and status never decrypts', async () => {
  await fixture(async (file) => {
    let clock = 1_700_000_000_000;
    const crypto = fakeCrypto();
    let decryptCalls = 0;
    const store = createIamSessionStore({
      file,
      platform: 'win32',
      now: () => clock,
      protect: crypto.protect,
      unprotect: async (cipher) => { decryptCalls++; return crypto.unprotect(cipher); },
    });

    assert.deepEqual(await store.status(), {
      supported: true,
      configured: false,
      cookieCount: 0,
      hasIamCookies: false,
      updatedAt: null,
    });
    assert.deepEqual(await store.load(), []);

    const jar = createCookieJar([], { now: () => clock });
    jar.applyResponse('https://iam.tongji.edu.cn/idp/login', mockResponse([
      'JSESSIONID=synthetic-iam-session; Path=/idp; HttpOnly; Secure',
      'expired=gone; Path=/; Max-Age=10',
    ]));
    clock += 20_000;

    const saved = await store.save(jar.snapshot(clock));
    assert.equal(saved.configured, true);
    assert.equal(saved.cookieCount, 1);
    assert.equal(saved.hasIamCookies, true);

    const disk = await readFile(file, 'utf8');
    assert.equal(disk.includes('synthetic-iam-session'), false);
    assert.equal(disk.includes('JSESSIONID'), false);

    assert.equal((await store.status()).hasIamCookies, true);
    assert.equal(decryptCalls, 0);

    const loaded = await store.load();
    assert.equal(decryptCalls, 1);
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].value, 'synthetic-iam-session');

    await store.clear();
    await store.clear();
    assert.equal((await store.status()).configured, false);
  });
});

test('iam session store writes private-file format on non-win32 and rejects corrupt files', async () => {
  await fixture(async (file, folder) => {
    const store = createIamSessionStore({ file, platform: 'linux', now: () => 1_700_000_000_000 });
    const jar = createCookieJar([], { now: () => 1_700_000_000_000 });
    jar.applyResponse('https://iam.tongji.edu.cn/idp/login', mockResponse(['TGC=synthetic; Path=/idp']));
    await store.save(jar.snapshot(1_700_000_000_000));
    const disk = JSON.parse(await readFile(file, 'utf8'));
    assert.equal(disk.protection, 'private-file');
    assert.equal(disk.cookies[0].value, 'synthetic');
    assert.equal((await store.load())[0].name, 'TGC');

    await mkdir(join(folder, 'private'), { recursive: true });
    await writeFile(file, '{"corrupt":true}');
    await assert.rejects(store.status(), { code: 'IAM_SESSION_INVALID' });
    await assert.rejects(store.load(), { code: 'IAM_SESSION_INVALID' });
    await store.clear();
    assert.equal((await store.status()).configured, false);
  });
});

test('iam session store enforces filename guard and partial crypto rejection', () => {
  assert.throws(() => createIamSessionStore({ file: join(tmpdir(), 'credentials.json') }), { code: 'IAM_SESSION_INVALID' });
  assert.throws(() => createIamSessionStore({ protect: () => '' }), { code: 'IAM_SESSION_PROTECTION_FAILED' });
});

test('Windows DPAPI CurrentUser roundtrip for IAM session store keeps cookies encrypted on disk', { skip: process.platform !== 'win32' }, async () => {
  await fixture(async (file) => {
    const nowMs = Date.now();
    const store = createIamSessionStore({ file, now: () => nowMs });
    const jar = createCookieJar([], { now: () => nowMs });
    jar.applyResponse('https://iam.tongji.edu.cn/idp/login', mockResponse(['TGC=synthetic-real-dpapi-token; Path=/idp; Secure']));
    const status = await store.save(jar.snapshot(nowMs));
    assert.equal(status.hasIamCookies, true);
    const disk = await readFile(file, 'utf8');
    assert.equal(disk.includes('synthetic-real-dpapi-token'), false);
    const another = createIamSessionStore({ file, now: () => nowMs });
    const loaded = await another.load();
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].value, 'synthetic-real-dpapi-token');
    await store.clear();
  });
});
