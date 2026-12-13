import { createServer } from 'node:http';
import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CREDENTIAL_DIR, CREDENTIAL_FILE, readSavedCredentials, savedRevision,
  saveAccessToken, tokenMetadata, writePrivateJson } from './credential-store.js';
import { createSchoolLoginStore } from './school-login-store.js';
import { IAM_SESSION_FILE, createCookieJar, createIamSessionStore } from './iam-session-store.js';
import { createIamClient } from './iam-client.js';

const DEFAULT_CONFIG = join(CREDENTIAL_DIR, 'browser-bridge.json');
const EXTENSION_PATH = fileURLToPath(new URL('../browser-extension/', import.meta.url));
const DEFAULT_VERIFICATION_RETRY_SCHEDULE_MS = [5 * 60000, 15 * 60000, 30 * 60000, 60 * 60000, 2 * 60 * 60000, 4 * 60 * 60000];
const allowedStates = new Set(['opening', 'waiting_for_login']);
const CAPTCHA_TTL_MS = 3 * 60000;
const SMS_TTL_MS = 3 * 60000;
const SMS_RESEND_COOLDOWN_MS = 60 * 1000;
const DIRECT_TIMEOUT_MS = 45000;
const errors = {
  NOT_PAIRED: '请先保存学号密码，或连接浏览器助手（Edge / Chrome）。',
  INVALID_PAIR_CODE: '连接码不正确或已过期，请在浮窗重新生成。',
  UNAUTHORIZED: '浏览器助手尚未连接或连接已失效。',
  INVALID_REQUEST: '请求格式无效。',
  INVALID_TOKEN: '网站没有返回有效的新登录凭据。',
  TOKEN_EXPIRED: '网站返回的登录凭据已过期。',
  ACCOUNT_MISMATCH: '浏览器登录的账号与插件原账号不同，未替换凭据。',
  CREDENTIAL_CHANGED: '本机登录凭据已被其他操作更新，本次结果已丢弃。',
  JOB_EXPIRED: '此次更新已结束，请重新点击更新登录。',
  TOKEN_REJECTED: '平台未接受新登录凭据，请重新登录。',
  NETWORK: '验证新登录凭据或连接同济认证时网络异常，原凭据已保留。',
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
  CAPTCHA_REQUIRED: '同济统一认证需要输入图形验证码。',
  CAPTCHA_EXPIRED: '图形验证码已过期，请点击“立即更新登录”重新获取。',
  CAPTCHA_INVALID: '请输入有效的图形验证码。',
  SMS_REQUIRED: '同济统一认证需要短信或邮箱二次验证。',
  SMS_EXPIRED: '二次验证会话已过期，请点击“立即更新登录”重新开始。',
  SMS_INVALID_METHOD: '请选择有效的验证方式。',
  SMS_TOO_FAST: '发送验证码过于频繁，请稍后再试。',
  SMS_SEND_FAILED: '发送验证码失败，请稍后重试。',
  SMS_CODE_INVALID: '验证码无效或不正确，请重新输入。',
  SSO_FAILED: '同济统一认证暂时不可用，请稍后重试。',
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

/** Loopback-only bridge plus headless Direct HTTP Tongji IAM renewal. */
export function createAutoLoginManager({
  port = 17945,
  configFile = DEFAULT_CONFIG,
  credentialFile = CREDENTIAL_FILE,
  fetchImpl = globalThis.fetch,
  now = Date.now,
  environment = process.env,
  intervalMs = 30000,
  autoRetryMs = 30 * 60000,
  verificationRetryScheduleMs = DEFAULT_VERIFICATION_RETRY_SCHEDULE_MS,
  schoolLoginStore = createSchoolLoginStore(),
  directLogin = true,
  directLeadMs = 2 * 60000,
  iamSessionFile = configFile === DEFAULT_CONFIG ? IAM_SESSION_FILE : join(dirname(configFile), 'iam-session.json'),
  iamSessionStore = createIamSessionStore({ file: iamSessionFile }),
  iamClient = createIamClient({ fetchImpl, now }),
} = {}) {
  let config = { version: 1, enabled: true, bridgeKey: '', extensionId: '', browser: null, lastRenewedAt: null,
    lastRenewMethod: null, principal: null, lastBrowserSessionId: null, startupRenewPending: false,
    passwordLoginPaused: null, passwordLoginRetryAt: null, verificationRetryCount: 0 };
  let server, startup, disposed = false, currentPort = port, startupError = false;
  let timer, checking, renewing, resumingPause = null, heartbeat = 0, pairing = null, job = null;
  let directRunning = false, directAbort = null, pendingChallenge = null, activeCommitPromise = null;
  let lastFailure = null, lastAttempt = -Infinity, lastSuccess = 0;
  let operationEpoch = 0, changing = 0;
  let configWrites = Promise.resolve(), browserNotifications = Promise.resolve();
  const validSession = value => typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value);
  const isPaired = () => !!config.bridgeKey && !!config.extensionId;
  const isConnected = () => isPaired() && heartbeat > 0 && now() - heartbeat < 90000;
  const nextRenewal = (info, directAvailable = false) => {
    if (!info) return null;
    if (directAvailable && directLeadMs > 0 && (info.expiresAt - info.issuedAt) * 1000 > directLeadMs * 2) {
      return Math.max(info.issuedAt * 1000 + 60000, info.expiresAt * 1000 - directLeadMs);
    }
    return info.expiresAt * 1000;
  };
  const environmentAuth = () => !!(environment.TONGJI_AI_ACCESS_TOKEN || environment.TONGJI_AI_COOKIE);
  const schedule = Array.isArray(verificationRetryScheduleMs) && verificationRetryScheduleMs.length > 0
    && verificationRetryScheduleMs.every(ms => typeof ms === 'number' && Number.isFinite(ms) && ms > 0)
    ? verificationRetryScheduleMs
    : DEFAULT_VERIFICATION_RETRY_SCHEDULE_MS;
  const verificationRetryDelay = count => schedule[Math.min(Math.max(0, count - 1), schedule.length - 1)];
  const retryTimestamp = value => {
    if (typeof value !== 'string' || !value) return null;
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : null;
  };
  const isVerificationRetryDue = () => {
    if (job || pendingChallenge || directRunning || config.passwordLoginPaused !== 'verification_required') return false;
    const retryAt = retryTimestamp(config.passwordLoginRetryAt);
    return retryAt === null || now() >= retryAt;
  };
  async function maybeResumeVerificationPause() {
    if (resumingPause) return resumingPause;
    if (!isVerificationRetryDue()) return;
    const epoch = operationEpoch;
    config = { ...config, passwordLoginPaused: null, passwordLoginRetryAt: null };
    lastFailure = null;
    lastAttempt = -Infinity;
    const task = (async () => {
      try {
        await persist(current => (!job && !pendingChallenge && operationEpoch === epoch && current.passwordLoginPaused === 'verification_required'
          ? { ...current, passwordLoginPaused: null, passwordLoginRetryAt: null }
          : current));
      } catch { /* in-memory resume still allows scheduled retries */ }
    })().finally(() => { if (resumingPause === task) resumingPause = null; });
    resumingPause = task;
    return task;
  }
  async function schoolLoginStatus() {
    const retryAt = config.passwordLoginPaused === 'verification_required' ? config.passwordLoginRetryAt : null;
    let metadata;
    try { metadata = await schoolLoginStore.status(); }
    catch (error) {
      // A damaged optional password store must not break quota queries or prevent deleting it.
      return { supported: process.platform === 'win32', configured: false, usernameHint: null,
        paused: !!config.passwordLoginPaused, pauseReason: config.passwordLoginPaused, retryAt,
        errorCode: Object.hasOwn(errors, error?.code) ? error.code : 'SCHOOL_LOGIN_INVALID_STORE' };
    }
    return { supported: metadata.supported === true, configured: metadata.configured === true,
      usernameHint: typeof metadata.usernameHint === 'string' ? metadata.usernameHint : null,
      paused: !!config.passwordLoginPaused, pauseReason: config.passwordLoginPaused, retryAt };
  }
  async function iamSessionStatus() {
    if (!directLogin) {
      return { supported: false, configured: false, cookieCount: 0, hasIamCookies: false, updatedAt: null };
    }
    try {
      const metadata = await iamSessionStore.status();
      return metadata || { supported: true, configured: false, cookieCount: 0, hasIamCookies: false, updatedAt: null };
    } catch {
      return { supported: true, configured: false, cookieCount: 0, hasIamCookies: false, updatedAt: null };
    }
  }
  async function directAvailability() {
    if (!directLogin) {
      return {
        enabled: false,
        available: false,
        hasSessionCookies: false,
        schoolConfigured: false,
        school: await schoolLoginStatus(),
        iam: await iamSessionStatus(),
      };
    }
    const [school, iam] = await Promise.all([schoolLoginStatus(), iamSessionStatus()]);
    const hasSessionCookies = Boolean(iam?.hasIamCookies);
    const schoolConfigured = Boolean(school?.configured && !school?.errorCode);
    return {
      enabled: true,
      available: hasSessionCookies || schoolConfigured,
      hasSessionCookies,
      schoolConfigured,
      school,
      iam,
    };
  }
  async function credentialInfo() {
    try {
      const saved = await readSavedCredentials({ file: credentialFile });
      if (!saved?.accessToken) return null;
      return tokenMetadata(saved.accessToken);
    } catch { return null; }
  }
  function expireJob() {
    if (!job) return;
    const retryAt = config.passwordLoginPaused === 'verification_required' ? retryTimestamp(config.passwordLoginRetryAt) : null;
    const expiredByRetry = job.state !== 'validating' && retryAt !== null && now() >= retryAt;
    if (now() > job.deadline || expiredByRetry) {
      job.abort?.abort(); job = null;
      if (config.passwordLoginPaused !== 'verification_required') {
        lastFailure = '登录等待已超时，请点击“更新登录”重试。';
        lastAttempt = now();
      }
    }
  }
  function applyPause({ code, currentJob = null, epoch = operationEpoch }) {
    const reason = config.passwordLoginPaused === 'password_rejected' || code === 'PASSWORD_REJECTED' ? 'password_rejected' : 'verification_required';
    let retryAt = null;
    let nextCount = config.verificationRetryCount || 0;
    if (reason === 'verification_required') {
      if (currentJob) {
        if (!currentJob.pauseCounted) {
          currentJob.pauseCounted = true;
          nextCount += 1;
          currentJob.retryAt = new Date(now() + verificationRetryDelay(nextCount)).toISOString();
        }
        retryAt = currentJob.retryAt;
      } else {
        nextCount += 1;
        retryAt = new Date(now() + verificationRetryDelay(nextCount)).toISOString();
      }
    } else {
      nextCount = 0;
    }
    // Pause in memory immediately, even if the settings file cannot be written.
    config = { ...config, passwordLoginPaused: reason, passwordLoginRetryAt: retryAt, verificationRetryCount: nextCount };
    return persist(value => (!currentJob || job === currentJob) && operationEpoch === epoch
      ? { ...value, passwordLoginPaused: reason, passwordLoginRetryAt: retryAt, verificationRetryCount: nextCount }
      : value);
  }
  function expireChallenge() {
    if (!pendingChallenge || now() <= pendingChallenge.expiresAt) return;
    const challengeEpoch = pendingChallenge.epoch;
    pendingChallenge = null;
    if (!config.passwordLoginPaused && challengeEpoch === operationEpoch) {
      void applyPause({ code: 'MFA_REQUIRED', epoch: challengeEpoch }).catch(() => {});
    }
  }
  async function status() {
    expireJob();
    expireChallenge();
    await maybeResumeVerificationPause();
    const [info, direct] = await Promise.all([credentialInfo(), directAvailability()]);
    const paired = isPaired();
    const browser = config.browser === 'edge' ? 'Edge' : config.browser === 'chrome' ? 'Chrome' : '已配对的浏览器';
    const connected = isConnected();
    let state = 'idle', message = '已连接，令牌有效时复用，失效后自动登录；浏览器启动时检查。';
    if (startupError) { state = 'error'; message = '本机连接端口不可用，请关闭重复的监控实例后重开 DSH。'; }
    else if (environmentAuth()) { state = 'disabled'; message = errors.ENV_AUTH; }
    else if (job) {
      state = job.state;
      message = ({ queued: connected ? `正在等待 ${browser} 助手更新登录…` : `已排队，请打开 ${browser}。`,
        opening: `正在通过 ${browser} 借用学校登录状态重新登录…`, waiting_for_login: `请在 ${browser} 助手中点“继续登录”，完成学校验证。`,
        validating: '正在验证并安全保存新登录凭据…' })[state];
      if (job.errorMessage) message = `${job.errorMessage} 请在 ${browser} 助手中点“继续登录”。`;
    } else if (directRunning) {
      state = 'direct_renewing';
      message = '正在通过同济 IAM 直连静默续期…';
    } else if (pendingChallenge) {
      state = pendingChallenge.kind === 'sms' ? 'waiting_for_sms' : 'waiting_for_captcha';
      message = pendingChallenge.prompt;
    } else if (!config.enabled) { state = 'disabled'; message = '自动更新登录已关闭。'; }
    else if (!paired && !direct.available) { state = 'unpaired'; message = '连接浏览器助手（Edge / Chrome）或保存学校账号后，可自动更新登录。'; }
    else if (config.passwordLoginPaused) { state = 'waiting_for_login'; message = config.passwordLoginPaused === 'password_rejected' ? errors.PASSWORD_REJECTED : errors.MFA_REQUIRED; }
    else if (!direct.available && !connected) { state = 'offline'; message = `${browser} 助手离线，打开 ${browser} 后会继续自动更新。`; }
    else if (lastFailure) { state = 'error'; message = lastFailure; }
    else if (lastSuccess && now() - lastSuccess < 60000) {
      state = 'success';
      message = config.lastRenewMethod === 'iam_cookie'
        ? '已通过同济 IAM 会话静默续期，积分即将刷新。'
        : config.lastRenewMethod === 'iam_password'
          ? '已通过同济 IAM 直连更新登录，积分即将刷新。'
          : '登录已自动更新，积分即将刷新。';
    } else if (!info) {
      message = '尚未绑定登录，点击“更新登录”即可获取。';
    } else if (direct.available) {
      message = paired
        ? `直连续期已就绪，令牌到期前将自动静默续期（已配对 ${browser} 兜底）。`
        : '直连续期已就绪，令牌到期前将自动静默续期（无需打开浏览器）。';
    }
    return { state, message, enabled: config.enabled, paired, connected, browser: paired ? config.browser : null, port: currentPort,
      activeJob: Boolean(job),
      expiresAt: info ? new Date(info.expiresAt * 1000).toISOString() : null,
      renewOnExpiry: true, schoolLogin: direct.school,
      directLogin: {
        enabled: direct.enabled,
        available: direct.available,
        hasSessionCookies: direct.hasSessionCookies,
        lastMethod: config.lastRenewMethod || null,
      },
      challenge: pendingChallenge ? (pendingChallenge.kind === 'sms' ? {
        id: pendingChallenge.id,
        kind: 'sms',
        prompt: pendingChallenge.prompt,
        methods: pendingChallenge.methods.map(item => ({
          type: item.type,
          label: item.label,
          target: item.target,
        })),
        selectedMethod: pendingChallenge.selectedMethod,
        sentMethod: pendingChallenge.sentMethod,
        sentAt: pendingChallenge.sentAt ? new Date(pendingChallenge.sentAt).toISOString() : null,
        resendAvailableAt: pendingChallenge.resendAvailableAt
          ? new Date(pendingChallenge.resendAvailableAt).toISOString()
          : null,
        validMinutes: pendingChallenge.validMinutes ?? null,
        statusMessage: pendingChallenge.smsStatus || '',
        expiresAt: new Date(pendingChallenge.expiresAt).toISOString(),
      } : {
        id: pendingChallenge.id,
        kind: 'image',
        image: pendingChallenge.image,
        prompt: pendingChallenge.prompt,
        expiresAt: new Date(pendingChallenge.expiresAt).toISOString(),
      }) : null,
      nextRenewAt: info ? new Date(nextRenewal(info, direct.available)).toISOString() : null,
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
  async function commitValidatedToken({ token, requestedAt, revision, principal, epoch, signal, method, jar = null, ownerJob = null, issueToleranceMs = 5000 }) {
    const meta = tokenMetadata(token);
    if (meta.expiresAt * 1000 <= now() + 60000) throw problem('TOKEN_EXPIRED');
    if (meta.issuedAt * 1000 < requestedAt - issueToleranceMs || meta.issuedAt * 1000 > now() + 60000) throw problem('INVALID_TOKEN');
    if (principal && principal !== meta.principal) throw problem('ACCOUNT_MISMATCH');
    await validateOnPlatform(token, meta, signal);
    if (disposed || epoch !== operationEpoch || (ownerJob && job !== ownerJob)) throw problem('JOB_EXPIRED');
    const commitPromise = saveAccessToken(token, {
      file: credentialFile,
      expectedRevision: revision,
      beforeCommit: () => !disposed && epoch === operationEpoch && (!ownerJob || job === ownerJob),
    });
    activeCommitPromise = commitPromise;
    if (ownerJob) ownerJob.commitPromise = commitPromise;
    try {
      await commitPromise;
    } finally {
      if (activeCommitPromise === commitPromise) activeCommitPromise = null;
    }
    if (disposed || epoch !== operationEpoch || (ownerJob && job !== ownerJob)) throw problem('JOB_EXPIRED');
    if (jar && directLogin) {
      try { await iamSessionStore.save(jar.snapshot(now())); } catch { /* token is already saved */ }
    }
    lastSuccess = now();
    lastFailure = null;
    if (ownerJob) job = null;
    const update = current => ({
      ...current,
      principal: meta.principal,
      lastRenewedAt: new Date(now()).toISOString(),
      lastRenewMethod: method,
      startupRenewPending: false,
      passwordLoginPaused: null,
      passwordLoginRetryAt: null,
      verificationRetryCount: 0,
    });
    // The credential itself was committed; a settings-write error must not report login failure.
    try { await persist(update); } catch { config = update(config); }
    return meta;
  }
  function createDirectSignal(controller) {
    const timeoutController = new AbortController();
    const timerHandle = setTimeout(() => timeoutController.abort(), DIRECT_TIMEOUT_MS);
    timerHandle.unref?.();
    const signal = AbortSignal.any
      ? AbortSignal.any([controller.signal, timeoutController.signal])
      : controller.signal;
    return { signal, cleanup: () => clearTimeout(timerHandle) };
  }
  async function handleDirectFailure({ code, jar, epoch, canPasswordFallback }) {
    if (code === 'CAPTCHA_REQUIRED') {
      return { outcome: 'captcha' };
    }
    if (code === 'PASSWORD_REJECTED') {
      await applyPause({ code: 'PASSWORD_REJECTED', epoch });
      return { outcome: 'paused' };
    }
    if (code === 'MFA_REQUIRED') {
      if (isPaired() && isConnected()) return { outcome: 'fallback_browser' };
      await applyPause({ code: 'MFA_REQUIRED', epoch });
      return { outcome: 'paused' };
    }
    if (code === 'NETWORK') {
      lastFailure = errors.NETWORK;
      return { outcome: 'error' };
    }
    if (!canPasswordFallback && code === 'SSO_EXPIRED') {
      try { await iamSessionStore.clear(); } catch { /* ignore */ }
    }
    if (isPaired() && (isConnected() || !canPasswordFallback)) {
      return { outcome: 'fallback_browser' };
    }
    lastFailure = errors[code] || errors.SSO_FAILED;
    return { outcome: 'error' };
  }
  function buildSmsChallenge({ loginRes, jar, revision, principal, epoch, requestedAt }) {
    return {
      id: randomBytes(16).toString('hex'),
      kind: 'sms',
      prompt: '同济统一认证需要短信或邮箱二次验证，请先发送并填写验证码。',
      methods: loginRes.methods,
      selectedMethod: loginRes.methods[0]?.type || 'sms',
      sentMethod: null,
      sentAt: null,
      resendAvailableAt: null,
      validMinutes: null,
      smsStatus: '',
      sending: false,
      createdAt: now(),
      expiresAt: now() + SMS_TTL_MS,
      jar,
      form4: loginRes.form4,
      pageUrl: loginRes.pageUrl,
      smsUsername: loginRes.smsUsername,
      revision,
      principal,
      epoch,
      requestedAt,
    };
  }

  async function runDirectRenew({ manual, epoch, revision, principal, requestedAt, direct }) {
    directRunning = true;
    lastAttempt = now();
    lastFailure = null;
    const controller = new AbortController();
    directAbort = controller;
    const { signal, cleanup } = createDirectSignal(controller);
    try {
      let entries = [];
      try { entries = await iamSessionStore.load(); } catch { entries = []; }
      if (disposed || changing || epoch !== operationEpoch) return { outcome: 'aborted' };

      const jar = createCookieJar(entries, { now });
      let formResult = null;
      if (jar.hasHostCookies('iam.tongji.edu.cn', now())) {
        const silent = await iamClient.silentRenew({ jar, signal });
        if (disposed || changing || epoch !== operationEpoch) return { outcome: 'aborted' };
        if (silent.ok) {
          try {
            await commitValidatedToken({
              token: silent.accessToken,
              requestedAt,
              revision,
              principal,
              epoch,
              signal,
              method: 'iam_cookie',
              jar,
              issueToleranceMs: 30000,
            });
            return { outcome: 'success' };
          } catch (error) {
            if (disposed || changing || epoch !== operationEpoch) return { outcome: 'aborted' };
            const code = Object.hasOwn(errors, error?.code) ? error.code : 'PRIVATE_WRITE_FAILED';
            lastFailure = errors[code];
            return { outcome: 'error' };
          }
        }
        if (silent.code === 'SSO_EXPIRED') {
          formResult = silent;
        } else if (silent.code === 'NETWORK') {
          lastFailure = errors.NETWORK;
          return { outcome: 'error' };
        }
      }

      const canPassword = Boolean(
        direct.schoolConfigured
        && config.passwordLoginPaused !== 'password_rejected'
        && (!config.passwordLoginPaused || manual),
      );
      if (!canPassword) {
        return handleDirectFailure({ code: formResult?.code || 'SSO_EXPIRED', jar, epoch, canPasswordFallback: false });
      }

      let creds = null;
      let loginRes;
      try {
        creds = await schoolLoginStore.read();
        if (disposed || changing || epoch !== operationEpoch) return { outcome: 'aborted' };
        if (config.passwordLoginPaused) return { outcome: 'paused' };
        if (!creds) {
          return handleDirectFailure({ code: 'CREDENTIALS_MISSING', jar, epoch, canPasswordFallback: false });
        }
        loginRes = await iamClient.passwordLogin({
          jar,
          username: creds.username,
          password: creds.password,
          existingForm: formResult,
          signal,
        });
      } finally {
        creds = null;
      }

      if (disposed || changing || epoch !== operationEpoch) return { outcome: 'aborted' };

      if (loginRes.ok) {
        try {
          await commitValidatedToken({
            token: loginRes.accessToken,
            requestedAt,
            revision,
            principal,
            epoch,
            signal,
            method: 'iam_password',
            jar,
            issueToleranceMs: 30000,
          });
          return { outcome: 'success' };
        } catch (error) {
          if (disposed || changing || epoch !== operationEpoch) return { outcome: 'aborted' };
          const code = Object.hasOwn(errors, error?.code) ? error.code : 'PRIVATE_WRITE_FAILED';
          lastFailure = errors[code];
          return { outcome: 'error' };
        }
      }

      if (loginRes.code === 'CAPTCHA_REQUIRED') {
        pendingChallenge = {
          id: randomBytes(16).toString('hex'),
          kind: 'image',
          image: loginRes.captchaImage,
          prompt: loginRes.retry ? '验证码不正确，请重新输入图中验证码。' : '同济统一认证需要图形验证码，请输入后提交。',
          createdAt: now(),
          expiresAt: now() + CAPTCHA_TTL_MS,
          jar,
          form: loginRes.form,
          pageUrl: loginRes.pageUrl,
          html: loginRes.html,
          revision,
          principal,
          epoch,
          requestedAt,
        };
        return { outcome: 'captcha' };
      }

      if (loginRes.code === 'SMS_REQUIRED') {
        pendingChallenge = buildSmsChallenge({
          loginRes,
          jar,
          revision,
          principal,
          epoch,
          requestedAt,
        });
        return { outcome: 'sms' };
      }

      return handleDirectFailure({ code: loginRes.code, jar, epoch, canPasswordFallback: true });
    } catch {
      if (!disposed && epoch === operationEpoch) lastFailure = errors.NETWORK;
      return { outcome: 'error' };
    } finally {
      cleanup();
      if (directAbort === controller) directAbort = null;
      directRunning = false;
    }
  }
  async function requestRenew({ manual = false } = {}) {
    await start();
    if (changing) return status();
    if (renewing) return renewing;
    const epoch = operationEpoch;
    renewing = (async () => {
      expireJob();
      expireChallenge();
      if (!manual) await maybeResumeVerificationPause();
      if (disposed) throw problem('DISABLED');
      if (environmentAuth()) throw problem('ENV_AUTH');
      const direct = await directAvailability();
      const paired = isPaired();
      if (!paired && !direct.available) throw problem('NOT_PAIRED');
      if (!config.enabled && !manual) return status();
      if (job) return status();
      if (pendingChallenge) {
        if (!manual) return status();
        pendingChallenge = null;
      }
      if (config.passwordLoginPaused && !manual) return status();
      if (now() - lastAttempt < (manual ? 3000 : autoRetryMs)) return status();
      // Manual retries can resume verification; rejected passwords need an explicit credential change.
      if (manual && (config.passwordLoginPaused === 'verification_required' || config.verificationRetryCount > 0)) {
        const clearPause = config.passwordLoginPaused === 'verification_required';
        config = {
          ...config,
          ...(clearPause ? { passwordLoginPaused: null, passwordLoginRetryAt: null } : {}),
          verificationRetryCount: 0,
        };
        try {
          await persist(current => ({
            ...current,
            ...(current.passwordLoginPaused === 'verification_required'
              ? { passwordLoginPaused: null, passwordLoginRetryAt: null }
              : {}),
            verificationRetryCount: 0,
          }));
        } catch { /* in-memory reset still applies */ }
      }
      const revision = await savedRevision({ file: credentialFile });
      const info = await credentialInfo();
      if (disposed || changing || epoch !== operationEpoch) throw problem('JOB_EXPIRED');
      if (job) return status();
      // Explicitly clearing credentials must not be undone by a timer.
      if (!manual && !info) return status();
      const principal = info?.principal || config.principal || null;
      const requestedAt = now();

      if (direct.available) {
        const result = await runDirectRenew({ manual, epoch, revision, principal, requestedAt, direct });
        if (result.outcome !== 'fallback_browser' || !paired) {
          return status();
        }
        if (disposed || changing || epoch !== operationEpoch) throw problem('JOB_EXPIRED');
      }

      if (!paired) throw problem('NOT_PAIRED');
      job = { id: randomBytes(16).toString('hex'), requestedAt, deadline: requestedAt + 15 * 60000,
        state: 'queued', revision, principal, epoch: operationEpoch };
      lastAttempt = now(); lastFailure = null;
      return status();
    })().finally(() => { renewing = null; });
    return renewing;
  }
  async function submitCaptcha({ challengeId, code } = {}) {
    await start();
    expireChallenge();
    const challenge = pendingChallenge;
    if (disposed || changing || !challenge || challenge.kind !== 'image' || challengeId !== challenge.id || challenge.epoch !== operationEpoch) {
      throw problem('CAPTCHA_EXPIRED');
    }
    const trimmed = typeof code === 'string' ? code.trim() : '';
    if (!/^[A-Za-z0-9]{1,16}$/.test(trimmed)) {
      throw problem('CAPTCHA_INVALID');
    }
    let creds = null;
    const controller = new AbortController();
    directAbort = controller;
    directRunning = true;
    const { signal, cleanup } = createDirectSignal(controller);
    let outcome;
    try {
      creds = await schoolLoginStore.read();
      if (disposed || changing || challenge.epoch !== operationEpoch) throw problem('CAPTCHA_EXPIRED');
      if (!creds) {
        pendingChallenge = null;
        throw problem('CREDENTIALS_MISSING');
      }
      const loginRes = await iamClient.passwordLogin({
        jar: challenge.jar,
        username: creds.username,
        password: creds.password,
        captcha: trimmed,
        existingForm: challenge,
        signal,
      });
      if (disposed || changing || challenge.epoch !== operationEpoch) throw problem('CAPTCHA_EXPIRED');
      if (loginRes.ok) {
        pendingChallenge = null;
        await commitValidatedToken({
          token: loginRes.accessToken,
          requestedAt: challenge.requestedAt,
          revision: challenge.revision,
          principal: challenge.principal,
          epoch: challenge.epoch,
          signal,
          method: 'iam_password',
          jar: challenge.jar,
          issueToleranceMs: 30000,
        });
        outcome = { ok: true };
      } else if (loginRes.code === 'CAPTCHA_REQUIRED') {
        pendingChallenge = {
          ...challenge,
          id: randomBytes(16).toString('hex'),
          image: loginRes.captchaImage,
          prompt: '验证码不正确，请重新输入图中验证码。',
          expiresAt: now() + CAPTCHA_TTL_MS,
          form: loginRes.form || challenge.form,
          pageUrl: loginRes.pageUrl || challenge.pageUrl,
          html: loginRes.html || challenge.html,
        };
        outcome = { ok: false, error: { code: 'CAPTCHA_REQUIRED', message: pendingChallenge.prompt } };
      } else if (loginRes.code === 'SMS_REQUIRED') {
        pendingChallenge = buildSmsChallenge({
          loginRes,
          jar: challenge.jar,
          revision: challenge.revision,
          principal: challenge.principal,
          epoch: challenge.epoch,
          requestedAt: challenge.requestedAt,
        });
        outcome = { ok: false, error: { code: 'SMS_REQUIRED', message: pendingChallenge.prompt } };
      } else {
        pendingChallenge = null;
        const failure = await handleDirectFailure({
          code: loginRes.code,
          jar: challenge.jar,
          epoch: challenge.epoch,
          canPasswordFallback: true,
        });
        if (failure.outcome === 'fallback_browser' && isPaired()) {
          job = {
            id: randomBytes(16).toString('hex'),
            requestedAt: now(),
            deadline: now() + 15 * 60000,
            state: 'queued',
            revision: challenge.revision,
            principal: challenge.principal,
            epoch: challenge.epoch,
          };
        }
        const safeCode = Object.hasOwn(errors, loginRes.code) ? loginRes.code : 'SSO_FAILED';
        outcome = { ok: false, error: { code: safeCode, message: errors[safeCode] } };
      }
    } catch (error) {
      if (Object.hasOwn(errors, error?.code) && ['CAPTCHA_EXPIRED', 'CAPTCHA_INVALID', 'CREDENTIALS_MISSING', 'ACCOUNT_MISMATCH', 'TOKEN_REJECTED', 'CREDENTIAL_CHANGED'].includes(error.code)) {
        if (!['CAPTCHA_EXPIRED', 'CAPTCHA_INVALID'].includes(error.code)) pendingChallenge = null;
        throw error;
      }
      pendingChallenge = null;
      lastFailure = errors.NETWORK;
      outcome = { ok: false, error: { code: 'NETWORK', message: errors.NETWORK } };
    } finally {
      creds = null;
      cleanup();
      if (directAbort === controller) directAbort = null;
      directRunning = false;
    }
    return { ...outcome, autoLogin: await status() };
  }
  async function refreshCaptcha({ challengeId } = {}) {
    await start();
    expireChallenge();
    const challenge = pendingChallenge;
    if (disposed || changing || !challenge || challenge.kind !== 'image' || challengeId !== challenge.id || challenge.epoch !== operationEpoch) {
      throw problem('CAPTCHA_EXPIRED');
    }
    const controller = new AbortController();
    const { signal, cleanup } = createDirectSignal(controller);
    try {
      const image = await iamClient.fetchCaptchaImage({ jar: challenge.jar, signal });
      if (disposed || changing || challenge.epoch !== operationEpoch || pendingChallenge?.id !== challenge.id) {
        throw problem('CAPTCHA_EXPIRED');
      }
      pendingChallenge = {
        ...challenge,
        image,
        expiresAt: now() + CAPTCHA_TTL_MS,
      };
      return { ok: true, autoLogin: await status() };
    } catch (error) {
      if (error?.code === 'CAPTCHA_EXPIRED') throw error;
      throw problem('NETWORK');
    } finally {
      cleanup();
    }
  }
  async function sendSms({ challengeId, method } = {}) {
    await start();
    expireChallenge();
    const challenge = pendingChallenge;
    if (disposed || changing || !challenge || challenge.kind !== 'sms' || challengeId !== challenge.id || challenge.epoch !== operationEpoch) {
      throw problem('SMS_EXPIRED');
    }
    const chosen = typeof method === 'string' && method.trim() ? method.trim() : challenge.selectedMethod;
    const methodEntry = challenge.methods.find(item => item.type === chosen);
    if (!methodEntry) {
      throw problem('SMS_INVALID_METHOD');
    }
    if (challenge.sending) {
      throw problem('SMS_TOO_FAST');
    }
    if (challenge.resendAvailableAt && now() < challenge.resendAvailableAt && challenge.sentMethod === chosen) {
      throw problem('SMS_TOO_FAST');
    }

    challenge.sending = true;
    const controller = new AbortController();
    const { signal, cleanup } = createDirectSignal(controller);
    try {
      const res = await iamClient.sendSmsCode({
        jar: challenge.jar,
        smsUsername: challenge.smsUsername,
        method: chosen,
        pageUrl: challenge.pageUrl,
        signal,
      });
      if (disposed || changing || challenge.epoch !== operationEpoch || pendingChallenge?.id !== challenge.id) {
        throw problem('SMS_EXPIRED');
      }
      if (res.ok) {
        const sentAt = now();
        const targetSuffix = methodEntry.target ? `（${methodEntry.target}）` : '';
        const validText = res.validMinutes ? `，${res.validMinutes} 分钟内有效` : '';
        pendingChallenge = {
          ...challenge,
          sending: false,
          selectedMethod: chosen,
          sentMethod: chosen,
          sentAt,
          resendAvailableAt: sentAt + SMS_RESEND_COOLDOWN_MS,
          validMinutes: res.validMinutes ?? null,
          smsStatus: `验证码已发送至${methodEntry.label}${targetSuffix}${validText}。`,
          expiresAt: Math.max(challenge.expiresAt, sentAt + SMS_TTL_MS),
        };
        return { ok: true, autoLogin: await status() };
      }
      if (res.code === 'SMS_TOO_FAST') {
        pendingChallenge = {
          ...challenge,
          sending: false,
          selectedMethod: chosen,
          sentMethod: chosen,
          resendAvailableAt: now() + SMS_RESEND_COOLDOWN_MS,
          smsStatus: errors.SMS_TOO_FAST,
        };
        throw problem('SMS_TOO_FAST');
      }
      pendingChallenge = {
        ...challenge,
        sending: false,
        selectedMethod: chosen,
      };
      const code = Object.hasOwn(errors, res.code) ? res.code : 'SMS_SEND_FAILED';
      throw problem(code);
    } catch (error) {
      if (pendingChallenge?.id === challenge.id) pendingChallenge.sending = false;
      if (error?.code && Object.hasOwn(errors, error.code)) throw error;
      throw problem('NETWORK');
    } finally {
      challenge.sending = false;
      cleanup();
    }
  }
  async function submitSms({ challengeId, method, code } = {}) {
    await start();
    expireChallenge();
    const challenge = pendingChallenge;
    if (disposed || changing || !challenge || challenge.kind !== 'sms' || challengeId !== challenge.id || challenge.epoch !== operationEpoch) {
      throw problem('SMS_EXPIRED');
    }
    const chosen = typeof method === 'string' && method.trim()
      ? method.trim()
      : (challenge.sentMethod || challenge.selectedMethod);
    if (!challenge.methods.some(item => item.type === chosen)) {
      throw problem('SMS_INVALID_METHOD');
    }
    const trimmed = typeof code === 'string' ? code.trim() : '';
    if (!/^[0-9]{1,8}$/.test(trimmed)) {
      throw problem('SMS_CODE_INVALID');
    }
    if (directRunning) {
      throw problem('INVALID_REQUEST');
    }
    const controller = new AbortController();
    directAbort = controller;
    directRunning = true;
    const { signal, cleanup } = createDirectSignal(controller);
    let outcome;
    try {
      const res = await iamClient.submitSmsCode({
        jar: challenge.jar,
        form4: challenge.form4,
        pageUrl: challenge.pageUrl,
        smsUsername: challenge.smsUsername,
        method: chosen,
        code: trimmed,
        signal,
      });
      if (disposed || changing || challenge.epoch !== operationEpoch) throw problem('SMS_EXPIRED');
      if (res.ok) {
        pendingChallenge = null;
        await commitValidatedToken({
          token: res.accessToken,
          requestedAt: challenge.requestedAt,
          revision: challenge.revision,
          principal: challenge.principal,
          epoch: challenge.epoch,
          signal,
          method: 'iam_password',
          jar: challenge.jar,
          issueToleranceMs: 30000,
        });
        outcome = { ok: true };
      } else if (res.code === 'SMS_CODE_INVALID') {
        const cleanedTip = typeof res.tip === 'string'
          ? res.tip.replace(/[\r\n\t\x00-\x1f]/g, ' ').trim().slice(0, 80)
          : '';
        const tip = cleanedTip || errors.SMS_CODE_INVALID;
        pendingChallenge = {
          ...challenge,
          selectedMethod: chosen,
          prompt: tip,
          smsStatus: tip,
          expiresAt: now() + SMS_TTL_MS,
        };
        outcome = { ok: false, error: { code: 'SMS_CODE_INVALID', message: tip } };
      } else {
        pendingChallenge = null;
        const failure = await handleDirectFailure({
          code: res.code,
          jar: challenge.jar,
          epoch: challenge.epoch,
          canPasswordFallback: true,
        });
        if (failure.outcome === 'fallback_browser' && isPaired()) {
          job = {
            id: randomBytes(16).toString('hex'),
            requestedAt: now(),
            deadline: now() + 15 * 60000,
            state: 'queued',
            revision: challenge.revision,
            principal: challenge.principal,
            epoch: challenge.epoch,
          };
        }
        const safeCode = Object.hasOwn(errors, res.code) ? res.code : 'SSO_FAILED';
        outcome = { ok: false, error: { code: safeCode, message: errors[safeCode] } };
      }
    } catch (error) {
      if (Object.hasOwn(errors, error?.code) && ['SMS_EXPIRED', 'SMS_INVALID_METHOD', 'SMS_CODE_INVALID', 'ACCOUNT_MISMATCH', 'TOKEN_REJECTED', 'CREDENTIAL_CHANGED'].includes(error.code)) {
        if (!['SMS_EXPIRED', 'SMS_INVALID_METHOD', 'SMS_CODE_INVALID'].includes(error.code)) pendingChallenge = null;
        throw error;
      }
      pendingChallenge = null;
      lastFailure = errors.NETWORK;
      outcome = { ok: false, error: { code: 'NETWORK', message: errors.NETWORK } };
    } finally {
      cleanup();
      if (directAbort === controller) directAbort = null;
      directRunning = false;
    }
    return { ...outcome, autoLogin: await status() };
  }
  async function cancelChallenge() {
    await start();
    pendingChallenge = null;
    return { ok: true, autoLogin: await status() };
  }
  async function cancelJob() {
    operationEpoch++;
    const current = job;
    job = null;
    current?.abort?.abort();
    pendingChallenge = null;
    directAbort?.abort();
    directAbort = null;
    // A commit already handed to the filesystem must finish before cancellation returns.
    try { await current?.commitPromise; } catch { /* canceled before commit */ }
    try { await activeCommitPromise; } catch { /* canceled before commit */ }
  }
  async function changeSchoolLogin(body, clear = false) {
    if (!clear && environmentAuth()) throw problem('ENV_AUTH');
    changing++;
    try {
      await cancelJob();
      if (disposed) throw problem('DISABLED');
      if (clear) await schoolLoginStore.clear();
      else await schoolLoginStore.save({ username: body.username, password: body.password });
      try { await iamSessionStore.clear(); } catch { /* ignore stale session cleanup failure */ }
      await persist(current => ({ ...current, passwordLoginPaused: null, passwordLoginRetryAt: null, verificationRetryCount: 0 }));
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
    await applyPause({ code, currentJob: current, epoch: current.epoch });
  }
  async function check() {
    if (checking) return checking;
    checking = (async () => {
      expireJob();
      expireChallenge();
      await maybeResumeVerificationPause();
      if (disposed || changing || !config.enabled || config.passwordLoginPaused || environmentAuth()) return;
      if (job || pendingChallenge || directRunning) return;
      const direct = await directAvailability();
      if (!isPaired() && !direct.available) return;
      const info = await credentialInfo();
      if (!info || disposed) return;
      if (nextRenewal(info, direct.available) <= now()) await requestRenew();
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
      await commitValidatedToken({
        token,
        requestedAt: current.requestedAt,
        revision: current.revision,
        principal: current.principal,
        epoch: current.epoch,
        signal,
        method: 'browser',
        ownerJob: current,
        issueToleranceMs: 5000,
      });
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
      heartbeat = now(); expireJob(); expireChallenge();
      if (req.method === 'GET' && path === '/v1/status') return json(200, { autoLogin: await status() });
      if (req.method === 'GET' && path === '/v1/school-login') {
        await maybeResumeVerificationPause();
        return json(200, { schoolLogin: await schoolLoginStatus() });
      }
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
        if (saved?.version === 1 && ['iam_cookie', 'iam_password', 'browser'].includes(saved.lastRenewMethod)) {
          config.lastRenewMethod = saved.lastRenewMethod;
        }
        if (saved?.version === 1 && typeof saved.lastRenewedAt === 'string') {
          config.lastRenewedAt = saved.lastRenewedAt;
        }
        if (saved?.version === 1 && typeof saved.principal === 'string') {
          config.principal = saved.principal;
        }
        if (saved?.version === 1) {
          const paused = ['password_rejected', 'verification_required'].includes(saved.passwordLoginPaused) ? saved.passwordLoginPaused : null;
          const retryMs = retryTimestamp(saved.passwordLoginRetryAt);
          const retryAt = paused === 'verification_required' && retryMs !== null ? new Date(retryMs).toISOString() : null;
          const retryCount = Number.isSafeInteger(saved.verificationRetryCount) && saved.verificationRetryCount >= 0
            ? saved.verificationRetryCount
            : 0;
          config = {
            ...config,
            passwordLoginPaused: paused === 'verification_required' && !retryAt ? null : paused,
            passwordLoginRetryAt: retryAt,
            verificationRetryCount: paused === 'password_rejected' ? 0 : retryCount,
          };
        }
        if (/^[a-f0-9]{64}$/.test(saved?.bridgeKey || '') && /^[a-p]{32}$/.test(saved?.extensionId || '')) {
          config = { ...config, bridgeKey: saved.bridgeKey, extensionId: saved.extensionId,
            browser: saved.browser === 'edge' ? 'edge' : 'chrome',
            lastBrowserSessionId: validSession(saved.lastBrowserSessionId) ? saved.lastBrowserSessionId : null,
            startupRenewPending: false };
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
  async function action(name, payload = {}) {
    await start();
    if (name === 'pair') return beginPairing();
    if (name === 'renew') return { autoLogin: await requestRenew({ manual: true }) };
    if (name === 'submit-captcha') return submitCaptcha(payload);
    if (name === 'refresh-captcha') return refreshCaptcha(payload);
    if (name === 'cancel-captcha') return cancelChallenge();
    if (name === 'send-sms') return sendSms(payload);
    if (name === 'submit-sms') return submitSms(payload);
    if (name === 'cancel-sms') return cancelChallenge();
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
