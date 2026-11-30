import { createServer } from 'node:http';
import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CREDENTIAL_DIR, CREDENTIAL_FILE, readSavedCredentials, savedRevision,
  saveAccessToken, tokenMetadata, writePrivateJson } from './credential-store.js';
import { createSchoolLoginStore } from './school-login-store.js';

const DEFAULT_CONFIG = join(CREDENTIAL_DIR, 'browser-bridge.json');
const EXTENSION_PATH = fileURLToPath(new URL('../browser-extension/', import.meta.url));
const allowedStates = new Set(['opening', 'waiting_for_login']);
const errors = {
  NOT_PAIRED: '请先连接浏览器助手（Edge / Chrome）。',
  INVALID_PAIR_CODE: '连接码不正确或已过期，请在浮窗重新生成。',
  UNAUTHORIZED: '浏览器助手尚未连接或连接已失效。',
  INVALID_REQUEST: '请求格式无效。',
  INVALID_TOKEN: '网站没有返回有效的新登录凭据。',
  TOKEN_EXPIRED: '网站返回的登录凭据已过期。',
  ACCOUNT_MISMATCH: '浏览器登录的账号与插件原账号不同，未替换凭据。',
  CREDENTIAL_CHANGED: '本机登录凭据已被其他操作更新，本次结果已丢弃。',
  JOB_EXPIRED: '此次更新已结束，请重新点击更新登录。',
  TOKEN_REJECTED: '平台未接受新登录凭据，请在已配对的浏览器重新登录。',
  NETWORK: '验证新登录凭据时网络异常，原凭据已保留。',
  PRIVATE_WRITE_FAILED: '无法安全保存登录凭据，原文件已保留。',
  BROWSER_ERROR: '浏览器登录未完成，请打开助手继续登录。',
  DISABLED: '自动更新登录已关闭。',
  ENV_AUTH: '当前使用环境变量登录，请移除登录环境变量后再启用自动更新。',
  SCHOOL_LOGIN_UNSUPPORTED: '当前系统无法安全保存学校密码，此功能仅支持 Windows 当前用户加密。',
  SCHOOL_LOGIN_INVALID_INPUT: '请填写有效的学号和密码。',
  SCHOOL_LOGIN_INVALID_STORE: '学校账号保存文件无法读取，请删除后重新保存。',
  SCHOOL_LOGIN_PROTECTION_FAILED: '无法使用 Windows 当前用户加密处理学校账号，请重新保存。',
  SCHOOL_LOGIN_WRITE_FAILED: '无法安全保存学校账号，原有文件已保留。',
  CREDENTIALS_MISSING: '尚未保存学校账号，请在学校页面手动登录。',
  PASSWORD_ALREADY_ATTEMPTED: '本次续期已尝试密码登录，请在学校页面继续。',
  SCHOOL_LOGIN_PAUSED: '自动密码登录已暂停，请完成学校验证或重新保存账号密码。',
  PASSWORD_REJECTED: '学校未接受账号密码，自动密码登录已暂停；请检查后重新保存。',
  MFA_REQUIRED: '学校要求额外验证，请在学校页面手动发送并填写验证码。',
  LOGIN_REQUIRED: '需要手动完成学校登录，请打开助手继续。',
};
const problem = code => Object.assign(new Error(errors[code] || errors.INVALID_REQUEST), { code });
function equal(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
function extensionId(origin) {
  return /^chrome-extension:\/\/[a-p]{32}$/.test(origin || '') ? origin.slice('chrome-extension://'.length) : null;
}
function requestExtension(req) {
  const declared = req.headers['x-tongji-extension'];
  const originId = extensionId(req.headers.origin);
  if (req.headers.origin && !originId) return null;
  if (declared && (!/^[a-p]{32}$/.test(declared) || (originId && originId !== declared))) return null;
  return declared || originId;
}

/** Loopback-only bridge. The paired helper can claim credentials once for its owned login job. */
export function createAutoLoginManager({ port = 17945, configFile = DEFAULT_CONFIG,
  credentialFile = CREDENTIAL_FILE, fetchImpl = globalThis.fetch, now = Date.now,
  environment = process.env, intervalMs = 30000, autoRetryMs = 30 * 60000,
  schoolLoginStore = createSchoolLoginStore() } = {}) {
  let config = { version: 1, enabled: true, bridgeKey: '', extensionId: '', browser: null, lastRenewedAt: null, principal: null,
    lastBrowserSessionId: null, startupRenewPending: false, passwordLoginPaused: null };
  let server, startup, disposed = false, currentPort = port, startupError = false;
  let timer, checking, renewing, heartbeat = 0, pairing = null, job = null;
  let lastFailure = null, lastAttempt = -Infinity, lastSuccess = 0;
  let operationEpoch = 0, changing = 0;
  let configWrites = Promise.resolve(), browserNotifications = Promise.resolve();
  const validSession = value => typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value);
  const nextRenewal = info => info ? info.expiresAt * 1000 : null;
  const environmentAuth = () => !!(environment.TONGJI_AI_ACCESS_TOKEN || environment.TONGJI_AI_COOKIE);
  async function schoolLoginStatus() {
    let metadata;
    try { metadata = await schoolLoginStore.status(); }
    catch (error) {
      // A damaged optional password store must not break quota queries or prevent deleting it.
      return { supported: process.platform === 'win32', configured: false, usernameHint: null,
        paused: !!config.passwordLoginPaused, pauseReason: config.passwordLoginPaused,
        errorCode: Object.hasOwn(errors, error?.code) ? error.code : 'SCHOOL_LOGIN_INVALID_STORE' };
    }
    return { supported: metadata.supported === true, configured: metadata.configured === true,
      usernameHint: typeof metadata.usernameHint === 'string' ? metadata.usernameHint : null,
      paused: !!config.passwordLoginPaused, pauseReason: config.passwordLoginPaused };
  }
  async function credentialInfo() {
    try {
      const saved = await readSavedCredentials({ file: credentialFile });
      if (!saved?.accessToken) return null;
      return tokenMetadata(saved.accessToken);
    } catch { return null; }
  }
  function expireJob() {
    if (job && now() > job.deadline) {
      job.abort?.abort(); job = null;
      lastFailure = '登录等待已超时，请点击“更新登录”重试。';
      lastAttempt = now();
    }
  }
  async function status() {
    expireJob();
    const info = await credentialInfo();
    const paired = !!config.bridgeKey && !!config.extensionId;
    const browser = config.browser === 'edge' ? 'Edge' : config.browser === 'chrome' ? 'Chrome' : '已配对的浏览器';
    const connected = paired && heartbeat > 0 && now() - heartbeat < 90000;
    let state = 'idle', message = '已连接，令牌有效时复用，失效后自动登录；浏览器启动时检查。';
    if (startupError) { state = 'error'; message = '本机连接端口不可用，请关闭重复的监控实例后重开 DSH。'; }
    else if (environmentAuth()) { state = 'disabled'; message = errors.ENV_AUTH; }
    else if (job) {
      state = job.state;
      message = ({ queued: connected ? `正在等待 ${browser} 助手更新登录…` : `已排队，请打开 ${browser}。`,
        opening: `正在通过 ${browser} 借用学校登录状态重新登录…`, waiting_for_login: `请在 ${browser} 助手中点“继续登录”，完成学校验证。`,
        validating: '正在验证并安全保存新登录凭据…' })[state];
      if (job.errorMessage) message = `${job.errorMessage} 请在 ${browser} 助手中点“继续登录”。`;
    } else if (!config.enabled) { state = 'disabled'; message = '自动更新登录已关闭。'; }
    else if (!paired) { state = 'unpaired'; message = '连接浏览器助手（Edge / Chrome）后，可自动更新登录。'; }
    else if (config.passwordLoginPaused) { state = 'waiting_for_login'; message = config.passwordLoginPaused === 'password_rejected' ? errors.PASSWORD_REJECTED : errors.MFA_REQUIRED; }
    else if (!connected) { state = 'offline'; message = `${browser} 助手离线，打开 ${browser} 后会继续自动更新。`; }
    else if (lastFailure) { state = 'error'; message = lastFailure; }
    else if (lastSuccess && now() - lastSuccess < 60000) { state = 'success'; message = '登录已自动更新，积分即将刷新。'; }
    else if (!info) message = '尚未绑定登录，点击“更新登录”即可获取。';
    return { state, message, enabled: config.enabled, paired, connected, browser: paired ? config.browser : null, port: currentPort,
      expiresAt: info ? new Date(info.expiresAt * 1000).toISOString() : null,
      renewOnExpiry: true, schoolLogin: await schoolLoginStatus(),
      nextRenewAt: info ? new Date(nextRenewal(info)).toISOString() : null,
      lastRenewedAt: config.lastRenewedAt, extensionPath: EXTENSION_PATH };
  }
  function persist(update) {
    const task = configWrites.then(async () => {
      const next = typeof update === 'function' ? update(config) : update;
      await writePrivateJson(configFile, next); config = next;
      return next;
    });
    configWrites = task.catch(() => {});
    return task;
  }
  async function requestRenew({ manual = false } = {}) {
    await start();
    if (changing) return status();
    if (renewing) return renewing;
    const epoch = operationEpoch;
    renewing = (async () => {
    expireJob();
    if (disposed) throw problem('DISABLED');
    if (!config.bridgeKey || !config.extensionId) throw problem('NOT_PAIRED');
    if (environmentAuth()) throw problem('ENV_AUTH');
    if (!config.enabled && !manual) return status();
    if (job) return status();
    if (config.passwordLoginPaused && !manual) return status();
    if (now() - lastAttempt < (manual ? 3000 : autoRetryMs)) return status();
    // Manual retries can resume verification; rejected passwords need an explicit credential change.
    if (manual && config.passwordLoginPaused === 'verification_required') {
      await persist(current => ({ ...current, passwordLoginPaused: null }));
    }
    const revision = await savedRevision({ file: credentialFile });
    const info = await credentialInfo();
    if (disposed || changing || epoch !== operationEpoch) throw problem('JOB_EXPIRED');
    if (job) return status();
    // Explicitly clearing credentials must not be undone by a timer.
    if (!manual && !info) return status();
    const principal = info?.principal || config.principal || null;
    job = { id: randomBytes(16).toString('hex'), requestedAt: now(), deadline: now() + 15 * 60000,
      state: 'queued', revision, principal, epoch: operationEpoch };
    lastAttempt = now(); lastFailure = null;
    return status();
    })().finally(() => { renewing = null; });
    return renewing;
  }
  async function cancelJob() {
    operationEpoch++;
    const current = job;
    job = null; current?.abort?.abort();
    // A commit already handed to the filesystem must finish before cancellation returns.
    try { await current?.commitPromise; } catch { /* canceled before commit */ }
  }
  async function changeSchoolLogin(body, clear = false) {
    if (!clear && environmentAuth()) throw problem('ENV_AUTH');
    changing++;
    try {
      await cancelJob();
      if (disposed) throw problem('DISABLED');
      if (clear) await schoolLoginStore.clear();
      else await schoolLoginStore.save({ username: body.username, password: body.password });
      await persist(current => ({ ...current, passwordLoginPaused: null }));
      lastFailure = null; lastAttempt = -Infinity;
      return { ok: true, schoolLogin: await schoolLoginStatus(), autoLogin: await status() };
    } finally { changing--; }
  }
  async function claimSchoolLogin(body) {
    expireJob();
    const current = job;
    if (disposed || changing || !current || body.jobId !== current.id || current.epoch !== operationEpoch) throw problem('JOB_EXPIRED');
    if (!config.enabled || environmentAuth()) throw problem('DISABLED');
    if (config.passwordLoginPaused) throw problem('SCHOOL_LOGIN_PAUSED');
    if (current.passwordClaimed || current.state === 'validating') throw problem('PASSWORD_ALREADY_ATTEMPTED');
    // Claim before awaiting the vault to make concurrent requests and lost responses fail closed.
    current.passwordClaimed = true;
    const credentials = await schoolLoginStore.read();
    expireJob();
    if (disposed || changing || job !== current || current.epoch !== operationEpoch) throw problem('JOB_EXPIRED');
    if (config.passwordLoginPaused) throw problem('SCHOOL_LOGIN_PAUSED');
    if (!credentials) throw problem('CREDENTIALS_MISSING');
    return { ok: true, credentials: { username: credentials.username, password: credentials.password } };
  }
  function authorizeSchoolLogin(body) {
    expireJob();
    if (disposed || changing || !job || body.jobId !== job.id || job.epoch !== operationEpoch) throw problem('JOB_EXPIRED');
    if (!config.enabled || environmentAuth()) throw problem('DISABLED');
    if (config.passwordLoginPaused) throw problem('SCHOOL_LOGIN_PAUSED');
    if (!job.passwordClaimed || job.state === 'validating') throw problem('INVALID_REQUEST');
    return { ok: true };
  }
  async function pauseSchoolLogin(code) {
    const current = job;
    if (!current) throw problem('JOB_EXPIRED');
    current.state = 'waiting_for_login'; current.errorMessage = errors[code];
    const epoch = current.epoch;
    const reason = config.passwordLoginPaused === 'password_rejected' || code === 'PASSWORD_REJECTED' ? 'password_rejected' : 'verification_required';
    // Pause in memory immediately, even if the settings file cannot be written.
    config = { ...config, passwordLoginPaused: reason };
    await persist(value => job === current && operationEpoch === epoch ? { ...value, passwordLoginPaused: reason } : value);
  }
  async function check() {
    if (checking) return checking;
    checking = (async () => {
      if (disposed || changing || !config.enabled || !config.bridgeKey || config.passwordLoginPaused || environmentAuth()) return;
      expireJob();
      if (job) return;
      const info = await credentialInfo();
      if (!info || disposed) return;
      if (nextRenewal(info) <= now()) await requestRenew();
    })().catch(() => { /* next visible status explains missing connection */ }).finally(() => { checking = null; });
    return checking;
  }
  function browserStarted(sessionId) {
    if (!validSession(sessionId)) return Promise.reject(problem('INVALID_REQUEST'));
    const task = browserNotifications.then(async () => {
      if (disposed) throw problem('DISABLED');
      if (config.lastBrowserSessionId === sessionId) return { autoLogin: await status() };
      await persist(current => {
        if (disposed) throw problem('DISABLED');
        return { ...current, lastBrowserSessionId: sessionId, startupRenewPending: false };
      });
      // Opening a browser checks expiry instead of replacing an otherwise valid token.
      await check();
      return { autoLogin: await status() };
    });
    browserNotifications = task.catch(() => {});
    return task;
  }
  async function beginPairing() {
    await start();
    if (disposed || startupError) throw problem('BROWSER_ERROR');
    if (environmentAuth()) throw problem('ENV_AUTH');
    pairing = { code: String(randomInt(10000000, 100000000)), expires: now() + 5 * 60000, attempts: 0, consumed: false };
    return { autoLogin: await status(), pairCode: pairing.code, pairExpiresAt: new Date(pairing.expires).toISOString() };
  }
  async function pair(code, id, browser = 'chrome') {
    if (!['edge', 'chrome'].includes(browser)) throw problem('INVALID_REQUEST');
    const current = pairing;
    if (!id || !current || current.consumed || now() > current.expires || current.attempts >= 10) throw problem('INVALID_PAIR_CODE');
    current.attempts++;
    if (!equal(String(code || ''), current.code)) throw problem('INVALID_PAIR_CODE');
    current.consumed = true;
    await cancelJob();
    const bridgeKey = randomBytes(32).toString('hex');
    await persist(current => ({ ...current, enabled: true, bridgeKey, extensionId: id, browser,
      lastBrowserSessionId: null, startupRenewPending: false }));
    heartbeat = now(); lastAttempt = -Infinity;
    const info = await credentialInfo();
    if (!info) await requestRenew({ manual: true });
    else await check();
    return { bridgeKey: config.bridgeKey, autoLogin: await status() };
  }
  async function validateOnPlatform(token, meta, signal) {
    let response, data;
    try {
      response = await fetchImpl('https://agi.tongji.edu.cn/api/v1/auth/me', { method: 'GET',
        headers: { Accept: 'application/json', Authorization: `Bearer ${token}` }, redirect: 'error', signal });
      if (!response.ok) throw problem([401, 403].includes(response.status) ? 'TOKEN_REJECTED' : 'NETWORK');
      const text = await response.text();
      if (text.length > 256000) throw problem('TOKEN_REJECTED');
      data = JSON.parse(text);
    } catch (error) { throw problem(error?.code === 'TOKEN_REJECTED' ? 'TOKEN_REJECTED' : 'NETWORK'); }
    for (let depth = 0; depth < 3 && data && typeof data === 'object'; depth++) {
      if (Object.hasOwn(data, 'code') && ![0, 200, '0', '200'].includes(data.code)) throw problem('TOKEN_REJECTED');
      if (!Object.hasOwn(data, 'data')) break;
      data = data.data;
    }
    if (!data || typeof data !== 'object' || !['string', 'number'].includes(typeof data.id) || String(data.id) !== meta.userId) throw problem('ACCOUNT_MISMATCH');
  }
  async function complete(body) {
    expireJob();
    const current = job;
    if (!current || body.jobId !== current.id || current.epoch !== operationEpoch) throw problem('JOB_EXPIRED');
    if (current.state === 'validating') throw problem('INVALID_REQUEST');
    const token = body.accessToken;
    const meta = tokenMetadata(token);
    if (meta.expiresAt * 1000 <= now() + 60000) throw problem('TOKEN_EXPIRED');
    if (meta.issuedAt * 1000 < current.requestedAt - 5000 || meta.issuedAt * 1000 > now() + 60000) throw problem('INVALID_TOKEN');
    if (current.principal && current.principal !== meta.principal) throw problem('ACCOUNT_MISMATCH');
    current.state = 'validating'; current.abort = new AbortController();
    const signal = AbortSignal.any ? AbortSignal.any([current.abort.signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000);
    try {
      await validateOnPlatform(token, meta, signal);
      if (disposed || job !== current || current.epoch !== operationEpoch) throw problem('JOB_EXPIRED');
      current.commitPromise = saveAccessToken(token, { file: credentialFile, expectedRevision: current.revision,
        beforeCommit: () => !disposed && job === current && current.epoch === operationEpoch });
      await current.commitPromise;
      if (disposed || job !== current || current.epoch !== operationEpoch) throw problem('JOB_EXPIRED');
      lastSuccess = now(); lastFailure = null; job = null;
      const update = current => ({ ...current, principal: meta.principal, lastRenewedAt: new Date(now()).toISOString(), startupRenewPending: false, passwordLoginPaused: null });
      // The credential itself was committed; a settings-write error must not report login failure.
      try { await persist(update); } catch { config = update(config); }
      return { ok: true, autoLogin: await status() };
    } catch (error) {
      const code = Object.hasOwn(errors, error?.code) ? error.code : 'PRIVATE_WRITE_FAILED';
      if (job === current) {
        if (code === 'CREDENTIAL_CHANGED') { job = null; lastFailure = errors[code]; }
        else { current.state = 'waiting_for_login'; current.errorMessage = errors[code]; lastFailure = null; }
      }
      throw problem(code);
    }
  }
  function authorize(req) {
    const id = requestExtension(req);
    return id && id === config.extensionId && equal(req.headers.authorization || '', `Bearer ${config.bridgeKey}`);
  }
  async function readBody(req) {
    const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (contentType !== 'application/json') throw problem('INVALID_REQUEST');
    let size = 0; const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 32768) throw problem('INVALID_REQUEST');
      chunks.push(chunk);
    }
    try {
      const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw problem('INVALID_REQUEST');
      return data;
    } catch { throw problem('INVALID_REQUEST'); }
  }
  async function handle(req, res) {
    const origin = req.headers.origin;
    const json = (statusCode, data) => {
      if (res.destroyed || res.writableEnded) return;
      res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', ...(extensionId(origin) ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}) });
      res.end(JSON.stringify(data));
    };
    const host = `127.0.0.1:${currentPort}`;
    const requestId = requestExtension(req);
    if (req.headers.host !== host || !requestId || !['127.0.0.1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) return json(403, { error: { code: 'UNAUTHORIZED', message: errors.UNAUTHORIZED } });
    const path = new URL(req.url, 'http://local').pathname;
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Tongji-Extension', 'Access-Control-Max-Age': '300', Vary: 'Origin' }); res.end(); return;
    }
    try {
      if (path === '/v1/pair' && req.method === 'POST') {
        const body = await readBody(req);
        return json(200, await pair(body.code, requestId, body.browser));
      }
      if (!authorize(req)) throw problem('UNAUTHORIZED');
      heartbeat = now(); expireJob();
      if (req.method === 'GET' && path === '/v1/status') return json(200, { autoLogin: await status() });
      if (req.method === 'GET' && path === '/v1/school-login') return json(200, { schoolLogin: await schoolLoginStatus() });
      if (req.method === 'GET' && path === '/v1/command') {
        if (job && job.state !== 'validating') return json(200, { job: { id: job.id, kind: 'renew', requestedAt: job.requestedAt } });
        return json(200, { job: null });
      }
      if (req.method !== 'POST') return json(405, { error: { code: 'INVALID_REQUEST', message: errors.INVALID_REQUEST } });
      const body = await readBody(req);
      if (path === '/v1/browser-start') return json(200, await browserStarted(body.sessionId));
      if (path === '/v1/renew') return json(200, { autoLogin: await requestRenew({ manual: true }) });
      if (path === '/v1/school-login') return json(200, await changeSchoolLogin(body));
      if (path === '/v1/school-login/clear') return json(200, await changeSchoolLogin(body, true));
      if (path === '/v1/school-login/claim') return json(200, await claimSchoolLogin(body));
      if (path === '/v1/school-login/authorize') return json(200, authorizeSchoolLogin(body));
      if (!job || body.jobId !== job.id) throw problem('JOB_EXPIRED');
      if (path === '/v1/progress' && allowedStates.has(body.state)) {
        if (job.state !== 'validating') job.state = body.state;
        return json(200, { ok: true });
      }
      if (path === '/v1/complete') return json(200, await complete(body));
      if (path === '/v1/failure') {
        if (['LOGIN_REQUIRED', 'MFA_REQUIRED', 'PASSWORD_REJECTED'].includes(body.code)) await pauseSchoolLogin(body.code);
        else { job.abort?.abort(); job = null; lastFailure = errors.BROWSER_ERROR; lastAttempt = now(); }
        return json(200, { autoLogin: await status() });
      }
      throw problem('INVALID_REQUEST');
    } catch (error) {
      const code = Object.hasOwn(errors, error?.code) ? error.code : 'INVALID_REQUEST';
      json(code === 'UNAUTHORIZED' ? 403 : code === 'JOB_EXPIRED' ? 409 : 400, { error: { code, message: errors[code] } });
    }
  }
  async function start() {
    if (startup) return startup;
    startup = (async () => {
      try {
        const saved = JSON.parse(await readFile(configFile, 'utf8'));
        if (saved?.version === 1 && typeof saved.enabled === 'boolean') config.enabled = saved.enabled;
        if (/^[a-f0-9]{64}$/.test(saved?.bridgeKey || '') && /^[a-p]{32}$/.test(saved?.extensionId || '')) {
          config = { ...config, bridgeKey: saved.bridgeKey, extensionId: saved.extensionId,
            browser: saved.browser === 'edge' ? 'edge' : 'chrome',
            lastBrowserSessionId: validSession(saved.lastBrowserSessionId) ? saved.lastBrowserSessionId : null,
            startupRenewPending: false,
            passwordLoginPaused: ['password_rejected', 'verification_required'].includes(saved.passwordLoginPaused) ? saved.passwordLoginPaused : null,
            lastRenewedAt: typeof saved.lastRenewedAt === 'string' ? saved.lastRenewedAt : null,
            principal: typeof saved.principal === 'string' ? saved.principal : null };
        }
      } catch { /* no pairing yet; no private information leaves this process */ }
      if (disposed) return;
      server = createServer((req, res) => { handle(req, res).catch(() => { if (!res.writableEnded) { res.writeHead(500); res.end(); } }); });
      server.requestTimeout = 15000; server.headersTimeout = 10000;
      try {
        await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
        currentPort = server.address().port;
      } catch { startupError = true; return; }
      if (disposed) { await new Promise(resolve => server.close(resolve)); return; }
      timer = setInterval(() => check(), intervalMs); timer.unref?.();
      void check();
    })();
    return startup;
  }
  async function action(name) {
    await start();
    if (name === 'pair') return beginPairing();
    if (name === 'renew') return { autoLogin: await requestRenew({ manual: true }) };
    if (name === 'enable' || name === 'disable') {
      changing++;
      config = { ...config, enabled: name === 'enable', ...(name === 'disable' ? { startupRenewPending: false } : {}) };
      try {
        await cancelJob();
        await persist(current => ({ ...current, enabled: name === 'enable', ...(name === 'disable' ? { startupRenewPending: false } : {}) }));
      } finally { changing--; }
      if (name === 'enable') await check();
      return { autoLogin: await status() };
    }
    throw problem('INVALID_REQUEST');
  }
  return { start, status, check, action, requestRenew,
    async dispose() {
      disposed = true; clearInterval(timer); await cancelJob();
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      server?.closeAllConnections?.();
    },
  };
}
