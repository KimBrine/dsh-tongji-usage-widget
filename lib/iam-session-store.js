import { lstat, readFile, unlink } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { CREDENTIAL_DIR, writePrivateJson } from './credential-store.js';
import { DPAPI_PROTECTION, protectCurrentUser as dpapiProtect, unprotectCurrentUser as dpapiUnprotect, validateBase64 } from './dpapi.js';

export const IAM_SESSION_FILE = join(CREDENTIAL_DIR, 'iam-session.json');
const ENTROPY = 'dsh-tongji-iam-session-v1';
const FILE_PROTECTION = 'private-file';
const MAX_PLAIN_BYTES = 32_768;
const MAX_CIPHER_BYTES = 65_536;
const MAX_DOCUMENT_BYTES = 98_304;
const MAX_COOKIES = 128;
const MAX_COOKIE_LENGTH = 8_192;
const ALLOWED_REQUEST_HOSTS = new Set(['iam.tongji.edu.cn', 'agi.tongji.edu.cn']);
const ALLOWED_COOKIE_DOMAINS = new Set(['iam.tongji.edu.cn', 'agi.tongji.edu.cn', 'tongji.edu.cn']);
const operations = new Map();

function problem(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalidStore() {
  return problem('IAM_SESSION_INVALID', '本机 IAM 会话缓存无法读取或格式无效，请清除后重试。');
}

function protectionFailed() {
  return problem('IAM_SESSION_PROTECTION_FAILED', '无法加密保存 IAM 会话缓存。');
}

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function serial(file, action) {
  const key = process.platform === 'win32' ? file.toLowerCase() : file;
  const before = operations.get(key) || Promise.resolve();
  const task = before.catch(() => {}).then(action);
  operations.set(key, task);
  return task.finally(() => {
    if (operations.get(key) === task) operations.delete(key);
  });
}

function domainMatches(host, cookieDomain, hostOnly) {
  if (hostOnly) return host === cookieDomain;
  return host === cookieDomain || host.endsWith(`.${cookieDomain}`);
}

function pathMatches(requestPath, cookiePath) {
  if (requestPath === cookiePath) return true;
  if (!requestPath.startsWith(cookiePath)) return false;
  return cookiePath.endsWith('/') || requestPath[cookiePath.length] === '/';
}

function defaultPath(pathname) {
  if (!pathname || !pathname.startsWith('/') || pathname === '/') return '/';
  const lastSlash = pathname.lastIndexOf('/');
  return lastSlash <= 0 ? '/' : pathname.slice(0, lastSlash);
}

function splitFallbackSetCookie(headerValue) {
  if (typeof headerValue !== 'string' || !headerValue.trim()) return [];
  // Split only at boundaries that start a new cookie name=value, avoiding comma in Expires dates.
  return headerValue.split(/,(?=\s*[!#$%&'*+\-.^_`|~0-9A-Za-z]+=)/).map((part) => part.trim()).filter(Boolean);
}

function extractSetCookies(response) {
  const headers = response?.headers;
  if (!headers) return [];
  if (typeof headers.getSetCookie === 'function') {
    const list = headers.getSetCookie();
    return Array.isArray(list) ? list : [];
  }
  if (typeof headers.get === 'function') {
    return splitFallbackSetCookie(headers.get('set-cookie'));
  }
  return [];
}

function normalizeEntry(raw, currentNow = Date.now()) {
  if (!object(raw)) return null;
  const { name, value, domain, hostOnly, path, secure, httpOnly, expiresAt, updatedAt } = raw;
  if (typeof name !== 'string' || !name || typeof value !== 'string'
    || /[\u0000-\u001f\u007f;=]/.test(name) || /[\r\n\0]/.test(value)
    || name.length + value.length + 1 > MAX_COOKIE_LENGTH) {
    return null;
  }
  if (typeof domain !== 'string' || !ALLOWED_COOKIE_DOMAINS.has(domain.toLowerCase())) return null;
  const normalizedDomain = domain.toLowerCase();
  const normalizedHostOnly = hostOnly === true;
  if (normalizedHostOnly && !ALLOWED_REQUEST_HOSTS.has(normalizedDomain)) return null;
  const normalizedPath = typeof path === 'string' && path.startsWith('/') && !/[\r\n\0]/.test(path) ? path : '/';
  let normalizedExpires = null;
  if (expiresAt !== null && expiresAt !== undefined) {
    if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) return null;
    if (expiresAt <= currentNow) return null;
    normalizedExpires = expiresAt;
  }
  return {
    name,
    value,
    domain: normalizedDomain,
    hostOnly: normalizedHostOnly,
    path: normalizedPath,
    secure: Boolean(secure),
    httpOnly: Boolean(httpOnly),
    expiresAt: normalizedExpires,
    updatedAt: typeof updatedAt === 'number' && Number.isFinite(updatedAt) ? updatedAt : currentNow,
  };
}

function parseSetCookie(header, requestUrl, currentNow) {
  if (typeof header !== 'string' || !header || header.length > MAX_COOKIE_LENGTH || /[\r\n\0]/.test(header)) {
    return null;
  }
  const parts = header.split(';');
  const pair = parts.shift() || '';
  const eq = pair.indexOf('=');
  if (eq <= 0) return null;
  const name = pair.slice(0, eq).trim();
  const value = pair.slice(eq + 1).trim();
  if (!name || /[\u0000-\u001f\u007f]/.test(name) || /[\u0000-\u001f\u007f]/.test(value)) return null;

  const reqHost = requestUrl.hostname.toLowerCase();
  let domain = reqHost;
  let hostOnly = true;
  let path = defaultPath(requestUrl.pathname);
  let secure = false;
  let httpOnly = false;
  let maxAgeMs = null;
  let expiresAt = null;

  for (const rawAttr of parts) {
    const trimmed = rawAttr.trim();
    if (!trimmed) continue;
    const attrEq = trimmed.indexOf('=');
    const attrName = (attrEq >= 0 ? trimmed.slice(0, attrEq) : trimmed).trim().toLowerCase();
    const attrValue = attrEq >= 0 ? trimmed.slice(attrEq + 1).trim() : '';

    if (attrName === 'domain') {
      const candidate = attrValue.replace(/^\.+/, '').toLowerCase();
      if (!candidate || !ALLOWED_COOKIE_DOMAINS.has(candidate) || !domainMatches(reqHost, candidate, false)) {
        return null;
      }
      domain = candidate;
      hostOnly = false;
    } else if (attrName === 'path') {
      if (attrValue.startsWith('/')) path = attrValue;
    } else if (attrName === 'secure') {
      secure = true;
    } else if (attrName === 'httponly') {
      httpOnly = true;
    } else if (attrName === 'max-age') {
      if (/^-?\d+$/.test(attrValue)) {
        const seconds = Number(attrValue);
        maxAgeMs = seconds <= 0 ? 0 : currentNow + seconds * 1000;
      }
    } else if (attrName === 'expires') {
      const parsed = Date.parse(attrValue);
      if (Number.isFinite(parsed)) expiresAt = parsed;
    }
  }

  const effectiveExpires = maxAgeMs !== null ? maxAgeMs : expiresAt;
  return {
    name,
    value,
    domain,
    hostOnly,
    path,
    secure,
    httpOnly,
    expiresAt: effectiveExpires,
    updatedAt: currentNow,
  };
}

export function createCookieJar(initialEntries = [], { now = Date.now } = {}) {
  const entries = new Map();
  const keyFor = (entry) => `${entry.domain}\0${entry.hostOnly ? '1' : '0'}\0${entry.path}\0${entry.name}`;

  const prune = (currentNow = now()) => {
    for (const [key, entry] of entries) {
      if (entry.expiresAt !== null && entry.expiresAt <= currentNow) {
        entries.delete(key);
      }
    }
  };

  const upsert = (entry, currentNow = now()) => {
    const key = keyFor(entry);
    if (entry.expiresAt !== null && entry.expiresAt <= currentNow) {
      entries.delete(key);
      return;
    }
    entries.delete(key);
    entries.set(key, entry);
    while (entries.size > MAX_COOKIES) {
      const oldestKey = entries.keys().next().value;
      if (oldestKey === undefined) break;
      entries.delete(oldestKey);
    }
  };

  const restore = (list, currentNow = now()) => {
    entries.clear();
    if (!Array.isArray(list)) return;
    for (const raw of list) {
      const normalized = normalizeEntry(raw, currentNow);
      if (normalized) upsert(normalized, currentNow);
    }
  };

  restore(initialEntries, now());

  return {
    applyResponse(requestUrl, response, currentNow = now()) {
      let url;
      try { url = requestUrl instanceof URL ? requestUrl : new URL(requestUrl); } catch { return; }
      const host = url.hostname.toLowerCase();
      if (!ALLOWED_REQUEST_HOSTS.has(host)) return;
      for (const header of extractSetCookies(response)) {
        const parsed = parseSetCookie(header, url, currentNow);
        if (parsed) upsert(parsed, currentNow);
      }
    },

    cookieHeader(requestUrl, currentNow = now()) {
      let url;
      try { url = requestUrl instanceof URL ? requestUrl : new URL(requestUrl); } catch { return ''; }
      const host = url.hostname.toLowerCase();
      if (!ALLOWED_REQUEST_HOSTS.has(host)) return '';
      prune(currentNow);
      const reqPath = url.pathname || '/';
      const isHttps = url.protocol === 'https:';
      const matched = [];
      for (const entry of entries.values()) {
        if (!domainMatches(host, entry.domain, entry.hostOnly)) continue;
        if (!pathMatches(reqPath, entry.path)) continue;
        if (entry.secure && !isHttps) continue;
        matched.push(entry);
      }
      matched.sort((a, b) => (b.path.length - a.path.length) || (a.updatedAt - b.updatedAt));
      return matched.map((entry) => `${entry.name}=${entry.value}`).join('; ');
    },

    hasHostCookies(hostname, currentNow = now()) {
      const host = String(hostname || '').toLowerCase();
      if (!ALLOWED_REQUEST_HOSTS.has(host)) return false;
      prune(currentNow);
      for (const entry of entries.values()) {
        if (domainMatches(host, entry.domain, entry.hostOnly)) return true;
      }
      return false;
    },

    clearHost(hostname) {
      const host = String(hostname || '').toLowerCase();
      for (const [key, entry] of entries) {
        if (entry.domain === host) entries.delete(key);
      }
    },

    snapshot(currentNow = now()) {
      prune(currentNow);
      return [...entries.values()].map((entry) => ({ ...entry }));
    },

    restore,

    reset() {
      entries.clear();
    },
  };
}

export function createIamSessionStore({
  file = IAM_SESSION_FILE,
  platform = process.platform,
  protect,
  unprotect,
  now = Date.now,
} = {}) {
  if (typeof file !== 'string' || !file || file.includes('\0') || basename(file).toLowerCase() !== 'iam-session.json') {
    throw invalidStore();
  }
  if ((protect !== undefined || unprotect !== undefined)
    && (typeof protect !== 'function' || typeof unprotect !== 'function')) {
    throw protectionFailed();
  }

  const target = resolve(file);
  const useDpapi = Boolean(protect || platform === 'win32');
  const expectedProtection = useDpapi ? DPAPI_PROTECTION : FILE_PROTECTION;
  const encrypt = protect || ((plaintext) => dpapiProtect(plaintext, {
    entropy: ENTROPY,
    maxInputBytes: MAX_PLAIN_BYTES,
    maxOutputBytes: MAX_DOCUMENT_BYTES,
    maxCipherBytes: MAX_CIPHER_BYTES,
  }));
  const decrypt = unprotect || ((ciphertext) => dpapiUnprotect(ciphertext, {
    entropy: ENTROPY,
    maxInputBytes: MAX_CIPHER_BYTES,
    maxOutputBytes: MAX_PLAIN_BYTES,
    maxStreamBytes: MAX_DOCUMENT_BYTES,
  }));

  const empty = () => ({
    supported: true,
    configured: false,
    cookieCount: 0,
    hasIamCookies: false,
    updatedAt: null,
  });

  const validateEntries = (list, currentNow) => {
    if (!Array.isArray(list)) throw invalidStore();
    const jar = createCookieJar([], { now: () => currentNow });
    jar.restore(list, currentNow);
    return jar.snapshot(currentNow);
  };

  async function documentAt() {
    try {
      const info = await lstat(target);
      if (!info.isFile() || info.size > MAX_DOCUMENT_BYTES) throw invalidStore();
      const text = await readFile(target, 'utf8');
      if (Buffer.byteLength(text, 'utf8') > MAX_DOCUMENT_BYTES) throw invalidStore();
      const doc = JSON.parse(text);
      if (!object(doc) || doc.version !== 1 || doc.protection !== expectedProtection
        || !Number.isSafeInteger(doc.cookieCount) || doc.cookieCount < 0 || doc.cookieCount > MAX_COOKIES
        || typeof doc.hasIamCookies !== 'boolean'
        || typeof doc.updatedAt !== 'string' || !Number.isFinite(Date.parse(doc.updatedAt))) {
        throw invalidStore();
      }
      if (useDpapi) {
        if (Object.keys(doc).sort().join(',') !== 'ciphertext,cookieCount,hasIamCookies,protection,updatedAt,version') {
          throw invalidStore();
        }
        validateBase64(doc.ciphertext, MAX_CIPHER_BYTES);
      } else {
        if (Object.keys(doc).sort().join(',') !== 'cookieCount,cookies,hasIamCookies,protection,updatedAt,version'
          || !Array.isArray(doc.cookies)) {
          throw invalidStore();
        }
      }
      return doc;
    } catch (error) {
      if (error?.code === 'ENOENT') return null;
      throw invalidStore();
    }
  }

  const summary = (doc) => doc ? {
    supported: true,
    configured: doc.cookieCount > 0,
    cookieCount: doc.cookieCount,
    hasIamCookies: doc.hasIamCookies,
    updatedAt: doc.updatedAt,
  } : empty();

  return {
    status: () => serial(target, async () => summary(await documentAt())),

    load: () => serial(target, async () => {
      const doc = await documentAt();
      if (!doc) return [];
      const currentNow = now();
      if (!useDpapi) {
        return validateEntries(doc.cookies, currentNow);
      }
      try {
        const plaintext = await decrypt(doc.ciphertext);
        if (typeof plaintext !== 'string' || Buffer.byteLength(plaintext, 'utf8') > MAX_PLAIN_BYTES) {
          throw invalidStore();
        }
        const parsed = JSON.parse(plaintext);
        if (!object(parsed) || parsed.version !== 1 || Object.keys(parsed).sort().join(',') !== 'cookies,version') {
          throw invalidStore();
        }
        return validateEntries(parsed.cookies, currentNow);
      } catch {
        throw invalidStore();
      }
    }),

    save: (entries) => serial(target, async () => {
      const currentNow = now();
      const jar = createCookieJar(entries, { now: () => currentNow });
      const cookies = jar.snapshot(currentNow);
      const hasIamCookies = jar.hasHostCookies('iam.tongji.edu.cn', currentNow);
      const updatedAt = new Date(currentNow).toISOString();
      let doc;
      if (useDpapi) {
        const payload = JSON.stringify({ version: 1, cookies });
        if (Buffer.byteLength(payload, 'utf8') > MAX_PLAIN_BYTES) throw protectionFailed();
        let ciphertext;
        try { ciphertext = validateBase64(await encrypt(payload), MAX_CIPHER_BYTES); }
        catch { throw protectionFailed(); }
        doc = {
          version: 1,
          protection: DPAPI_PROTECTION,
          cookieCount: cookies.length,
          hasIamCookies,
          updatedAt,
          ciphertext,
        };
      } else {
        doc = {
          version: 1,
          protection: FILE_PROTECTION,
          cookieCount: cookies.length,
          hasIamCookies,
          updatedAt,
          cookies,
        };
      }
      try {
        await writePrivateJson(target, doc);
      } catch {
        throw problem('IAM_SESSION_WRITE_FAILED', '无法安全保存 IAM 会话缓存。');
      }
      return summary(doc);
    }),

    clear: () => serial(target, async () => {
      try {
        const info = await lstat(target);
        if (!info.isFile()) throw invalidStore();
        await unlink(target);
      } catch (error) {
        if (error?.code !== 'ENOENT') {
          throw problem('IAM_SESSION_WRITE_FAILED', '无法清除 IAM 会话缓存。');
        }
      }
      return empty();
    }),
  };
}
