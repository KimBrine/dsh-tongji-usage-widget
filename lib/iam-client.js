import { constants, createPublicKey, publicEncrypt } from 'node:crypto';

export const AGI_ORIGIN = 'https://agi.tongji.edu.cn';
export const IAM_ORIGIN = 'https://iam.tongji.edu.cn';
export const IAM_DISCOVER_URL = `${AGI_ORIGIN}/api/v1/auth/sso/discover?domain=tongji`;
export const SCHOOL_ENTITY = 'SYS20260057';
export const DEFAULT_IAM_RSA_PUBLIC_KEY = 'MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC9t16RqQWUE/J1IyOfoNHc4r/h6RPnXcWTJ4IbhQVUsEqMMm65F0hiytAgozXmVw68yPJywbpblDrx9zl1wdRcdHCoUvmPdr9/oCQtpQyVc7BXZIN6wJlD6MTeMeni+N0toNPxfXjiAawjNHGZZuT8wQpNEMwsVyJ/lonXaVdGZwIDAQAB';

const ALLOWED_ORIGINS = new Set([AGI_ORIGIN, IAM_ORIGIN]);
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const CHECKCODE_PLACEHOLDER = '请输入验证码';
const KEY_CACHE_TTL_MS = 60 * 60_000;
const MAX_REDIRECTS = 12;
const MAX_HTML_BYTES = 2 * 1024 * 1024;
const MAX_JSON_BYTES = 512 * 1024;
const MAX_IMAGE_BYTES = 512 * 1024;
const MAX_SCRIPT_BYTES = 64 * 1024;
const MFA_VIEWS = new Set([
  'biometrics',
  'frexcept',
  'faceexcept',
  'startFidoLogin',
  'modify_password',
  'bindCertUid',
  'bindFidoUid',
]);

function decodeEntities(text) {
  return String(text || '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function parseAttributes(tag) {
  const attrs = new Map();
  const attrRegex = /([A-Za-z_:][-A-Za-z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const match of tag.matchAll(attrRegex)) {
    const key = match[1].toLowerCase();
    const rawValue = match[2] ?? match[3] ?? match[4] ?? '';
    if (!attrs.has(key)) attrs.set(key, decodeEntities(rawValue));
  }
  return attrs;
}

function toPublicKeyPem(base64Key) {
  const cleaned = String(base64Key || '').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/=]{100,1024}$/.test(cleaned)) {
    throw Object.assign(new Error('Invalid RSA public key.'), { code: 'SSO_FAILED' });
  }
  const lines = cleaned.match(/.{1,64}/g)?.join('\n') || cleaned;
  return `-----BEGIN PUBLIC KEY-----\n${lines}\n-----END PUBLIC KEY-----`;
}

export function encryptIamPassword(password, publicKeyBase64 = DEFAULT_IAM_RSA_PUBLIC_KEY) {
  if (typeof password !== 'string' || !password) {
    throw Object.assign(new Error('Invalid password input.'), { code: 'INVALID_REQUEST' });
  }
  try {
    const pem = toPublicKeyPem(publicKeyBase64);
    const key = createPublicKey(pem);
    const encrypted = publicEncrypt(
      { key, padding: constants.RSA_PKCS1_PADDING },
      Buffer.from(password, 'utf8'),
    );
    return encrypted.toString('base64');
  } catch {
    throw Object.assign(new Error('Failed to encrypt credentials.'), { code: 'SSO_FAILED' });
  }
}

export function extractRsaPublicKeyFromCryptJs(jsText) {
  if (typeof jsText !== 'string' || !jsText) return null;
  const stripped = jsText
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\r\n]*/g, '');
  const match = stripped.match(/setPublicKey\s*\(\s*['"]([A-Za-z0-9+/=]{100,1024})['"]\s*\)/);
  if (!match) return null;
  try {
    createPublicKey(toPublicKeyPem(match[1]));
    return match[1];
  } catch {
    return null;
  }
}

export function toSbc(value) {
  const input = String(value ?? '');
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code >= 0xff01 && code <= 0xff5e) {
      out += String.fromCharCode(code - 65248);
    } else if (code === 0x3000) {
      out += ' ';
    } else {
      out += input.charAt(i);
    }
  }
  return out;
}

function sanitizeDisplayTarget(method, rawTarget) {
  if (typeof rawTarget !== 'string') return '';
  const cleaned = rawTarget.replace(/[\r\n\t\x00-\x1f]/g, '').trim().slice(0, 64);
  if (!cleaned) return '';
  if (cleaned.includes('*')) return cleaned;
  if (method === 'email' || cleaned.includes('@')) {
    const at = cleaned.indexOf('@');
    if (at <= 1) return `***${cleaned.slice(Math.max(0, at))}`;
    return `${cleaned[0]}***${cleaned.slice(at)}`;
  }
  const digits = cleaned.replace(/\D/g, '');
  if (digits.length >= 7) {
    return `${digits.slice(0, 3)}****${digits.slice(-4)}`;
  }
  return cleaned.length > 2 ? `${cleaned[0]}***${cleaned.slice(-1)}` : '***';
}

function parseNamedForm(html, pageUrl, { id, expectedCurrentAuth, requiredInputs, chainFieldId }) {
  if (typeof html !== 'string' || !html) return null;
  let resolvedPage;
  try { resolvedPage = new URL(pageUrl); } catch { return null; }

  let baseUrl = resolvedPage;
  const baseMatch = html.match(/<base\b[^>]*>/i);
  if (baseMatch) {
    const baseHref = parseAttributes(baseMatch[0]).get('href');
    if (baseHref) {
      try {
        const candidate = new URL(baseHref, resolvedPage);
        if (candidate.origin === IAM_ORIGIN) baseUrl = candidate;
      } catch { /* ignore invalid base href */ }
    }
  }

  const formRegex = new RegExp(`<form\\b([^>]*)id\\s*=\\s*(?:"${id}"|'${id}'|${id}(?=\\s|>))([^>]*)>([\\s\\S]*?)<\\/form>`, 'i');
  const formMatch = html.match(formRegex);
  if (!formMatch) return null;

  const formAttrs = parseAttributes(`<form ${formMatch[1]} id="${id}" ${formMatch[2]}>`);
  if (String(formAttrs.get('method') || '').toLowerCase() !== 'post') return null;

  const rawAction = formAttrs.get('action');
  if (!rawAction) return null;
  let actionUrl;
  try { actionUrl = new URL(rawAction, baseUrl); } catch { return null; }
  if (actionUrl.origin !== IAM_ORIGIN
    || actionUrl.pathname !== '/idp/AuthnEngine'
    || actionUrl.searchParams.get('entityId') !== SCHOOL_ENTITY
    || actionUrl.searchParams.get('currentAuth') !== expectedCurrentAuth) {
    return null;
  }

  const fields = new Map();
  const order = [];
  for (const inputMatch of formMatch[3].matchAll(/<input\b[^>]*>/gi)) {
    const attrs = parseAttributes(inputMatch[0]);
    const type = String(attrs.get('type') || '').trim().toLowerCase();
    if (['button', 'submit', 'reset', 'image'].includes(type)) continue;
    const name = attrs.get('name');
    if (!name || fields.has(name)) continue;
    order.push(name);
    fields.set(name, attrs.get('value') ?? '');
  }

  for (const reqField of requiredInputs) {
    if (!fields.has(reqField)) return null;
  }

  if (chainFieldId) {
    const chainMatch = html.match(new RegExp(`#${chainFieldId}['"]\\)\\.val\\(['"]([0-9a-fA-F]+)['"]\\)`));
    if (chainMatch) {
      if (!fields.has('spAuthChainCode')) order.push('spAuthChainCode');
      fields.set('spAuthChainCode', chainMatch[1]);
    }
  }

  const lcKey = fields.get('authnLcKey')
    || resolvedPage.searchParams.get('authnLcKey')
    || actionUrl.searchParams.get('authnLcKey')
    || '';

  return {
    action: actionUrl.href,
    baseUrl: baseUrl.href,
    fields,
    order,
    lcKey,
  };
}

export function parseAuthen1Form(html, pageUrl) {
  return parseNamedForm(html, pageUrl, {
    id: 'authen1Form',
    expectedCurrentAuth: 'urn_oasis_names_tc_SAML_2.0_ac_classes_BAMUsernamePassword',
    requiredInputs: ['j_username', 'j_password'],
    chainFieldId: 'spAuthChainCode1',
  });
}

export function parseAuthen4Form(html, pageUrl) {
  return parseNamedForm(html, pageUrl, {
    id: 'authen4Form',
    expectedCurrentAuth: 'urn_oasis_names_tc_SAML_2.0_ac_classes_SMSUsernamePassword',
    requiredInputs: ['j_username', 'sms_checkcode'],
    chainFieldId: 'spAuthChainCode24',
  });
}

function extractSmsChallenge(chainResp, html, pageUrl) {
  const view = chainResp?.view !== undefined && chainResp?.view !== null ? String(chainResp.view).trim() : '';
  const authList = chainResp?.authList !== undefined && chainResp?.authList !== null ? String(chainResp.authList).trim() : '';

  let rawUsername = '';
  let isView4 = false;
  if (view === 'biometrics' && authList === 'sms') {
    rawUsername = chainResp.show_username;
  } else if (view === '4') {
    rawUsername = chainResp.showViewExcepUsername;
    isView4 = true;
  } else {
    return null;
  }

  const smsUsername = toSbc(rawUsername).trim();
  if (!smsUsername) return null;

  const form4 = parseAuthen4Form(html, pageUrl);
  if (!form4) return null;

  if (typeof chainResp?.currentAuChainCodeEx === 'string' && chainResp.currentAuChainCodeEx.trim()) {
    if (!form4.fields.has('spAuthChainCode')) form4.order.push('spAuthChainCode');
    form4.fields.set('spAuthChainCode', chainResp.currentAuChainCodeEx.trim());
  }

  const methods = [];
  if (typeof chainResp?.mobile === 'string' && chainResp.mobile.trim()) {
    methods.push({
      type: 'sms',
      label: '手机短信',
      target: sanitizeDisplayTarget('sms', chainResp.mobile),
    });
  }
  if (typeof chainResp?.email === 'string' && chainResp.email.trim()) {
    methods.push({
      type: 'email',
      label: '邮箱验证码',
      target: sanitizeDisplayTarget('email', chainResp.email),
    });
  }

  if (methods.length === 0) {
    if (!isView4) return null;
    methods.push({
      type: 'sms',
      label: '手机短信',
      target: '',
    });
  }

  return {
    smsUsername,
    methods,
    form4,
    pageUrl,
  };
}

async function readBoundedBytes(response, maxBytes) {
  const declared = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel?.().catch(() => {});
    throw Object.assign(new Error('Response exceeds size limit.'), { code: 'SSO_FAILED' });
  }
  if (!response.body || typeof response.body.getReader !== 'function') {
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > maxBytes) {
      throw Object.assign(new Error('Response exceeds size limit.'), { code: 'SSO_FAILED' });
    }
    return buffer;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw Object.assign(new Error('Response exceeds size limit.'), { code: 'SSO_FAILED' });
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}

async function readBoundedText(response, maxBytes) {
  return (await readBoundedBytes(response, maxBytes)).toString('utf8');
}

function encodeFormBody(form, overrides) {
  const params = new URLSearchParams();
  const seen = new Set();
  for (const name of form.order) {
    seen.add(name);
    const value = Object.hasOwn(overrides, name) ? overrides[name] : (form.fields.get(name) ?? '');
    params.append(name, value);
  }
  for (const [name, value] of Object.entries(overrides)) {
    if (!seen.has(name)) params.append(name, value);
  }
  return params.toString();
}

function isChainFailure(chainData) {
  if (!chainData || typeof chainData !== 'object') return false;
  const flag = chainData.loginFailed;
  return Boolean(flag) && String(flag).trim().toLowerCase() !== 'false';
}

function classifyChainFailure(chainResp, captchaSupplied) {
  const view = chainResp?.view !== undefined && chainResp?.view !== null ? String(chainResp.view).trim() : '';
  const tip = typeof chainResp?.authnErrorTip === 'string' ? chainResp.authnErrorTip.trim() : '';

  if (/验证码|校验码|checkcode|captcha/i.test(tip)) {
    return { code: 'CAPTCHA_REQUIRED', retry: Boolean(captchaSupplied) };
  }
  if (view) {
    if (MFA_VIEWS.has(view) || (/^\d+$/.test(view) && view !== '1')) {
      return { code: 'MFA_REQUIRED', view };
    }
    if (view === '1' && !tip) {
      return { code: 'MFA_REQUIRED', view };
    }
  }
  if (/密码|口令|用户名|账号|帐号|锁定|冻结|不存在|错误|失败/i.test(tip)) {
    return { code: 'PASSWORD_REJECTED' };
  }
  if (view === 'remind_password') {
    return { code: 'LOGIN_REQUIRED' };
  }
  return { code: 'LOGIN_REQUIRED' };
}

function classifySmsChainFailure(chainResp) {
  const view = chainResp?.view !== undefined && chainResp?.view !== null ? String(chainResp.view).trim() : '';
  const authList = chainResp?.authList !== undefined && chainResp?.authList !== null ? String(chainResp.authList).trim() : '';
  const tip = typeof chainResp?.authnErrorTip === 'string' ? chainResp.authnErrorTip.trim() : '';

  if (/验证码|校验码|动态口令|短信|邮件|checkcode|错误|不正确|不一致/i.test(tip)) {
    return { code: 'SMS_CODE_INVALID', tip };
  }
  if (/过期|超时|失效|重新登录|expired/i.test(tip)) {
    return { code: 'LOGIN_REQUIRED' };
  }
  if (/锁定|冻结/i.test(tip)) {
    return { code: 'MFA_REQUIRED', view };
  }
  if (view === '4' || (view === 'biometrics' && authList === 'sms')) {
    return { code: 'SMS_CODE_INVALID', tip };
  }
  if (view && MFA_VIEWS.has(view)) {
    return { code: 'MFA_REQUIRED', view };
  }
  return tip ? { code: 'SMS_CODE_INVALID', tip } : { code: 'LOGIN_REQUIRED' };
}

function extractAuthnErrorText(html) {
  const errorMatch = html.match(/<[^>]*\bid\s*=\s*(?:"(?:errorDivMsg|passwordErrorDivMsg|usernameErrorDivMsg|smsErrorDivMsg)"|'(?:errorDivMsg|passwordErrorDivMsg|usernameErrorDivMsg|smsErrorDivMsg)')[^>]*>([\s\S]*?)<\/[^>]+>/i);
  return errorMatch ? errorMatch[1].replace(/<[^>]+>/g, '').trim() : '';
}

function classifyAuthnEngineHtml(html) {
  const errorText = extractAuthnErrorText(html);
  if (errorText && /密码|口令|用户名|账号|帐号|锁定|冻结|错误|失败/.test(errorText)) {
    return 'PASSWORD_REJECTED';
  }
  if (/sms_checkcode|j_otpcode|sel_auth_method|wxQrCode|generateWeChatQr|generateEpassQr|doBiomAuth/i.test(html)
    && !/id\s*=\s*["']?authen1Form\b/i.test(html)) {
    return 'MFA_REQUIRED';
  }
  return 'LOGIN_REQUIRED';
}

export function createIamClient({ fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  let cachedPublicKey = null;

  async function doFetch(jar, url, { method = 'GET', headers = {}, body, signal } = {}) {
    const parsed = url instanceof URL ? url : new URL(url);
    if (!ALLOWED_ORIGINS.has(parsed.origin)) {
      throw Object.assign(new Error('Disallowed SSO origin.'), { code: 'SSO_FAILED' });
    }
    const requestHeaders = {
      'User-Agent': USER_AGENT,
      'Accept-Language': 'zh-CN,zh;q=0.9',
      ...headers,
    };
    const cookie = jar?.cookieHeader(parsed, now());
    if (cookie) requestHeaders.Cookie = cookie;

    const response = await fetchImpl(parsed.href, {
      method,
      headers: requestHeaders,
      ...(body !== undefined ? { body } : {}),
      redirect: 'manual',
      signal,
    });
    jar?.applyResponse(parsed.href, response, now());
    return { url: parsed, response };
  }

  async function followRedirects(jar, startUrl, { method = 'GET', headers = {}, body, signal } = {}) {
    let currentUrl = startUrl;
    let currentMethod = method;
    let currentHeaders = { ...headers };
    let currentBody = body;

    for (let hop = 0; hop < MAX_REDIRECTS; hop++) {
      const { url, response } = await doFetch(jar, currentUrl, {
        method: currentMethod,
        headers: currentHeaders,
        body: currentBody,
        signal,
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers?.get?.('location');
        await response.body?.cancel?.().catch(() => {});
        if (!location) {
          throw Object.assign(new Error('Missing redirect location.'), { code: 'SSO_FAILED' });
        }
        const nextUrl = new URL(location, url);
        if (!ALLOWED_ORIGINS.has(nextUrl.origin)) {
          throw Object.assign(new Error('Disallowed redirect origin.'), { code: 'SSO_FAILED' });
        }
        if (nextUrl.origin === AGI_ORIGIN && nextUrl.pathname === '/sso/callback') {
          const token = nextUrl.searchParams.get('token');
          if (token) return { kind: 'token', accessToken: token, url: nextUrl.href };
          return { kind: 'sso_error', url: nextUrl.href };
        }
        if (nextUrl.origin === AGI_ORIGIN && nextUrl.pathname === '/login' && nextUrl.searchParams.has('sso_error')) {
          return { kind: 'sso_error', url: nextUrl.href };
        }
        currentUrl = nextUrl.href;
        if ([301, 302, 303].includes(response.status) || currentMethod === 'GET') {
          currentMethod = 'GET';
          currentBody = undefined;
          delete currentHeaders['Content-Type'];
          delete currentHeaders['content-type'];
        }
        currentHeaders = {
          ...currentHeaders,
          Referer: url.href,
        };
        delete currentHeaders.Origin;
        continue;
      }

      if (!response.ok) {
        await response.body?.cancel?.().catch(() => {});
        throw Object.assign(new Error(`Unexpected HTTP status ${response.status}.`), { code: 'SSO_FAILED' });
      }

      const text = await readBoundedText(response, MAX_HTML_BYTES);
      return { kind: 'page', url: url.href, html: text };
    }

    throw Object.assign(new Error('Too many SSO redirects.'), { code: 'SSO_FAILED' });
  }

  async function resolvePublicKey(html, pageUrl, signal) {
    if (cachedPublicKey && now() - cachedPublicKey.fetchedAt < KEY_CACHE_TTL_MS) {
      return cachedPublicKey.key;
    }
    const baseHref = html?.match(/<base\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    let base = `${IAM_ORIGIN}/idp/`;
    if (baseHref) {
      try {
        const candidate = new URL(decodeEntities(baseHref[1] ?? baseHref[2] ?? ''), pageUrl);
        if (candidate.origin === IAM_ORIGIN) base = candidate.href;
      } catch { /* fallback */ }
    }
    const scriptMatch = html?.match(/<script\b[^>]*\bsrc\s*=\s*(?:"([^"]*crypt\.js[^"]*)"|'([^']*crypt\.js[^"]*)')/i);
    if (!scriptMatch) return DEFAULT_IAM_RSA_PUBLIC_KEY;
    try {
      const scriptUrl = new URL(decodeEntities(scriptMatch[1] ?? scriptMatch[2] ?? ''), base);
      if (scriptUrl.origin !== IAM_ORIGIN) return DEFAULT_IAM_RSA_PUBLIC_KEY;
      const response = await fetchImpl(scriptUrl.href, {
        method: 'GET',
        headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'zh-CN,zh;q=0.9' },
        redirect: 'error',
        signal,
      });
      if (!response.ok) return DEFAULT_IAM_RSA_PUBLIC_KEY;
      const jsText = await readBoundedText(response, MAX_SCRIPT_BYTES);
      const extracted = extractRsaPublicKeyFromCryptJs(jsText);
      if (extracted) {
        cachedPublicKey = { key: extracted, fetchedAt: now() };
        return extracted;
      }
    } catch { /* fall back to embedded verified public key */ }
    return DEFAULT_IAM_RSA_PUBLIC_KEY;
  }

  async function fetchCaptchaImage({ jar, signal } = {}) {
    const captchaUrl = `${IAM_ORIGIN}/idp/Kaptcha.jpg?date=${now()}`;
    const { response } = await doFetch(jar, captchaUrl, {
      method: 'GET',
      headers: {
        Accept: 'image/*,*/*;q=0.8',
        Referer: `${IAM_ORIGIN}/idp/authcenter/ActionAuthChain`,
      },
      signal,
    });
    if (!response.ok) {
      await response.body?.cancel?.().catch(() => {});
      throw Object.assign(new Error('Failed to fetch CAPTCHA image.'), { code: 'SSO_FAILED' });
    }
    const contentType = String(response.headers?.get?.('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!/^image\/(?:jpeg|jpg|png|gif|webp)$/.test(contentType)) {
      await response.body?.cancel?.().catch(() => {});
      throw Object.assign(new Error('Invalid CAPTCHA image type.'), { code: 'SSO_FAILED' });
    }
    const bytes = await readBoundedBytes(response, MAX_IMAGE_BYTES);
    if (!bytes.length) {
      throw Object.assign(new Error('Empty CAPTCHA image.'), { code: 'SSO_FAILED' });
    }
    return `data:${contentType};base64,${bytes.toString('base64')}`;
  }

  async function startSso({ jar, signal } = {}) {
    let discoverUrl;
    try {
      const discoverRes = await fetchImpl(IAM_DISCOVER_URL, {
        method: 'GET',
        headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
        redirect: 'error',
        signal,
      });
      if (!discoverRes.ok) {
        await discoverRes.body?.cancel?.().catch(() => {});
        return { ok: false, code: 'SSO_FAILED' };
      }
      const payload = JSON.parse(await readBoundedText(discoverRes, MAX_JSON_BYTES));
      const rawRedirect = payload?.data?.redirect_url;
      if (payload?.code !== 200 || typeof rawRedirect !== 'string') {
        return { ok: false, code: 'SSO_FAILED' };
      }
      const parsed = new URL(rawRedirect);
      if (parsed.origin !== IAM_ORIGIN || !parsed.pathname.startsWith('/idp/')) {
        return { ok: false, code: 'SSO_FAILED' };
      }
      discoverUrl = parsed.href;
    } catch {
      return { ok: false, code: 'NETWORK' };
    }

    try {
      const outcome = await followRedirects(jar, discoverUrl, {
        method: 'GET',
        headers: { Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' },
        signal,
      });
      if (outcome.kind === 'token') {
        return { ok: true, accessToken: outcome.accessToken };
      }
      if (outcome.kind === 'sso_error') {
        return { ok: false, code: 'SSO_FAILED' };
      }
      const landed = new URL(outcome.url);
      if (landed.origin === IAM_ORIGIN) {
        const form = parseAuthen1Form(outcome.html, outcome.url);
        if (form) {
          return { ok: false, code: 'SSO_EXPIRED', form, pageUrl: outcome.url, html: outcome.html };
        }
      }
      return { ok: false, code: 'SSO_FAILED' };
    } catch (error) {
      return { ok: false, code: error?.code === 'SSO_FAILED' ? 'SSO_FAILED' : 'NETWORK' };
    }
  }

  async function silentRenew({ jar, signal } = {}) {
    jar?.clearHost('agi.tongji.edu.cn');
    return startSso({ jar, signal });
  }

  async function captchaNeeded({ jar, username, spAuthChainCode, pageUrl, signal }) {
    const body = new URLSearchParams({
      j_username: username,
      j_authMethodID: '1',
      spAuthChainCode: spAuthChainCode || '',
    }).toString();
    const { response } = await doFetch(jar, `${IAM_ORIGIN}/idp/displayVerificationCode.do`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
        Origin: IAM_ORIGIN,
        Referer: pageUrl,
      },
      body,
      signal,
    });
    if (!response.ok) {
      await response.body?.cancel?.().catch(() => {});
      return false;
    }
    const text = await readBoundedText(response, 1024);
    return text.trim() === 'true';
  }

  async function passwordLogin({ jar, username, password, captcha = '', existingForm = null, signal } = {}) {
    if (typeof username !== 'string' || !username || typeof password !== 'string' || !password) {
      return { ok: false, code: 'CREDENTIALS_MISSING' };
    }
    let state = existingForm?.form ? existingForm : null;
    if (!state) {
      const sso = await startSso({ jar, signal });
      if (sso.ok) return sso;
      if (sso.code !== 'SSO_EXPIRED' || !sso.form) return sso;
      state = sso;
    }

    const { form, pageUrl, html } = state;
    try {
      if (!captcha) {
        const needed = await captchaNeeded({
          jar,
          username,
          spAuthChainCode: form.fields.get('spAuthChainCode') || '',
          pageUrl,
          signal,
        }).catch(() => false);
        if (needed) {
          const captchaImage = await fetchCaptchaImage({ jar, signal });
          return { ok: false, code: 'CAPTCHA_REQUIRED', form, pageUrl, html, captchaImage, retry: false };
        }
      }

      const publicKey = await resolvePublicKey(html, pageUrl, signal);
      const encryptedPassword = encryptIamPassword(password, publicKey);
      const body = encodeFormBody(form, {
        j_username: username,
        j_password: encryptedPassword,
        j_checkcode: captcha || CHECKCODE_PLACEHOLDER,
      });

      const chainUrl = `${IAM_ORIGIN}/idp/authcenter/ActionAuthChain?authnLcKey=${encodeURIComponent(form.lcKey)}`;
      const { response: chainRes } = await doFetch(jar, chainUrl, {
        method: 'POST',
        headers: {
          Accept: 'application/json, text/javascript, */*; q=0.01',
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'X-Requested-With': 'XMLHttpRequest',
          Origin: IAM_ORIGIN,
          Referer: pageUrl,
        },
        body,
        signal,
      });
      if (!chainRes.ok) {
        await chainRes.body?.cancel?.().catch(() => {});
        return { ok: false, code: 'LOGIN_REQUIRED' };
      }
      let chainData = null;
      const chainText = await readBoundedText(chainRes, MAX_JSON_BYTES);
      try { chainData = JSON.parse(chainText); } catch { chainData = null; }

      if (isChainFailure(chainData)) {
        const smsChallenge = extractSmsChallenge(chainData, html, pageUrl);
        if (smsChallenge) {
          return { ok: false, code: 'SMS_REQUIRED', ...smsChallenge };
        }
        const failure = classifyChainFailure(chainData, Boolean(captcha));
        if (failure.code === 'CAPTCHA_REQUIRED') {
          const captchaImage = await fetchCaptchaImage({ jar, signal });
          return { ok: false, code: 'CAPTCHA_REQUIRED', form, pageUrl, html, captchaImage, retry: failure.retry };
        }
        return { ok: false, ...failure };
      }

      const authnOutcome = await followRedirects(jar, form.action, {
        method: 'POST',
        headers: {
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Content-Type': 'application/x-www-form-urlencoded',
          Origin: IAM_ORIGIN,
          Referer: pageUrl,
        },
        body,
        signal,
      });

      if (authnOutcome.kind === 'token') {
        return { ok: true, accessToken: authnOutcome.accessToken };
      }
      if (authnOutcome.kind === 'page' && new URL(authnOutcome.url).origin === IAM_ORIGIN) {
        return { ok: false, code: classifyAuthnEngineHtml(authnOutcome.html) };
      }
      return { ok: false, code: 'LOGIN_REQUIRED' };
    } catch (error) {
      if (error?.code === 'SSO_FAILED') return { ok: false, code: 'SSO_FAILED' };
      return { ok: false, code: 'NETWORK' };
    }
  }

  async function sendSmsCode({ jar, smsUsername, method = 'sms', pageUrl = `${IAM_ORIGIN}/idp/AuthnEngine`, signal } = {}) {
    if ((method !== 'sms' && method !== 'email') || typeof smsUsername !== 'string' || !smsUsername.trim()) {
      return { ok: false, code: 'SMS_SEND_FAILED' };
    }
    try {
      const body = new URLSearchParams({
        j_username: toSbc(smsUsername.trim()),
        type: method,
      }).toString();
      const { response } = await doFetch(jar, `${IAM_ORIGIN}/idp/sendCheckCode.do`, {
        method: 'POST',
        headers: {
          Accept: 'application/json, text/javascript, */*; q=0.01',
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'X-Requested-With': 'XMLHttpRequest',
          Origin: IAM_ORIGIN,
          Referer: pageUrl || `${IAM_ORIGIN}/idp/AuthnEngine`,
        },
        body,
        signal,
      });
      if (!response.ok) {
        await response.body?.cancel?.().catch(() => {});
        return { ok: false, code: 'SMS_SEND_FAILED' };
      }
      const text = await readBoundedText(response, MAX_JSON_BYTES);
      let data = null;
      try { data = JSON.parse(text); } catch { data = null; }
      const message = typeof data?.message === 'string' ? data.message.trim() : '';
      if (message === 'I18NMessage.sendSMSCheckCodeSuccessmsg' || data?.success === true) {
        const parsedMinutes = Number(data?.validTime);
        return {
          ok: true,
          validMinutes: Number.isFinite(parsedMinutes) && parsedMinutes > 0 ? parsedMinutes : null,
        };
      }
      if (message === 'I18NMessage.sendSMSCheckCodeTooFast') {
        return { ok: false, code: 'SMS_TOO_FAST' };
      }
      return { ok: false, code: 'SMS_SEND_FAILED', messageCode: message };
    } catch (error) {
      if (error?.code === 'SSO_FAILED') return { ok: false, code: 'SSO_FAILED' };
      return { ok: false, code: 'NETWORK' };
    }
  }

  async function submitSmsCode({ jar, form4, pageUrl, smsUsername, method = 'sms', code = '', signal } = {}) {
    const trimmedCode = typeof code === 'string' ? code.trim() : '';
    if (!form4 || (method !== 'sms' && method !== 'email') || typeof smsUsername !== 'string' || !smsUsername.trim()) {
      return { ok: false, code: 'LOGIN_REQUIRED' };
    }
    if (!/^[0-9]{1,8}$/.test(trimmedCode)) {
      return { ok: false, code: 'SMS_CODE_INVALID' };
    }
    try {
      const body = encodeFormBody(form4, {
        j_username: toSbc(smsUsername.trim()),
        type: method,
        sms_checkcode: trimmedCode,
        j_checkcode: CHECKCODE_PLACEHOLDER,
      });

      const chainUrl = `${IAM_ORIGIN}/idp/authcenter/ActionAuthChain?authnLcKey=${encodeURIComponent(form4.lcKey || '')}`;
      const { response: chainRes } = await doFetch(jar, chainUrl, {
        method: 'POST',
        headers: {
          Accept: 'application/json, text/javascript, */*; q=0.01',
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'X-Requested-With': 'XMLHttpRequest',
          Origin: IAM_ORIGIN,
          Referer: pageUrl || `${IAM_ORIGIN}/idp/AuthnEngine`,
        },
        body,
        signal,
      });
      if (!chainRes.ok) {
        await chainRes.body?.cancel?.().catch(() => {});
        return { ok: false, code: 'LOGIN_REQUIRED' };
      }
      let chainData = null;
      const chainText = await readBoundedText(chainRes, MAX_JSON_BYTES);
      try { chainData = JSON.parse(chainText); } catch { chainData = null; }

      if (isChainFailure(chainData)) {
        return { ok: false, ...classifySmsChainFailure(chainData) };
      }

      const authnOutcome = await followRedirects(jar, form4.action, {
        method: 'POST',
        headers: {
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Content-Type': 'application/x-www-form-urlencoded',
          Origin: IAM_ORIGIN,
          Referer: pageUrl || `${IAM_ORIGIN}/idp/AuthnEngine`,
        },
        body,
        signal,
      });

      if (authnOutcome.kind === 'token') {
        return { ok: true, accessToken: authnOutcome.accessToken };
      }
      if (authnOutcome.kind === 'page' && new URL(authnOutcome.url).origin === IAM_ORIGIN) {
        const errorText = extractAuthnErrorText(authnOutcome.html);
        if (errorText && /验证码|校验码|动态口令|短信|邮件|错误|不正确|不一致/i.test(errorText)) {
          return { ok: false, code: 'SMS_CODE_INVALID' };
        }
        return { ok: false, code: classifyAuthnEngineHtml(authnOutcome.html) };
      }
      return { ok: false, code: 'LOGIN_REQUIRED' };
    } catch (error) {
      if (error?.code === 'SSO_FAILED') return { ok: false, code: 'SSO_FAILED' };
      return { ok: false, code: 'NETWORK' };
    }
  }

  return {
    startSso,
    silentRenew,
    passwordLogin,
    fetchCaptchaImage,
    sendSmsCode,
    submitSmsCode,
  };
}
