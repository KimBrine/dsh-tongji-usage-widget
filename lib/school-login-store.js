import { lstat, readFile, unlink } from 'node:fs/promises';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { CREDENTIAL_DIR, writePrivateJson } from './credential-store.js';

export const SCHOOL_LOGIN_FILE = join(CREDENTIAL_DIR, 'school-login.json');
const PROTECTION = 'windows-dpapi-current-user';
const MAX_DOCUMENT_BYTES = 32_768;
const MAX_SECRET_BYTES = 4_096;
const MAX_CIPHER_BYTES = 16_384;
const operations = new Map();

function problem(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalidStore() {
  return problem('SCHOOL_LOGIN_INVALID_STORE', '本机学校账号配置无法读取或解密，请清除后重新保存。');
}

function protectionFailed() {
  return problem('SCHOOL_LOGIN_PROTECTION_FAILED', 'Windows 用户加密保护不可用，未保存学校账号。');
}

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function credentials(value) {
  if (!object(value) || typeof value.username !== 'string' || typeof value.password !== 'string') {
    throw problem('SCHOOL_LOGIN_INVALID_INPUT', '请输入有效学号和密码。');
  }
  const username = value.username.trim(), password = value.password;
  if (!/^[A-Za-z0-9._@-]{3,64}$/.test(username)
    || !password || password.length > 256 || Buffer.byteLength(password, 'utf8') > 1_024
    || /[\u0000-\u001f\u007f]/.test(password)) {
    throw problem('SCHOOL_LOGIN_INVALID_INPUT', '学号或密码格式无效，未保存学校账号。');
  }
  return { username, password };
}

function usernameHint(username) {
  return username.length >= 6 ? `${username.slice(0, 2)}***${username.slice(-2)}` : '***';
}

function base64(value, maximum = MAX_CIPHER_BYTES) {
  if (typeof value !== 'string' || !value || value.length > maximum
    || !/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4 !== 0
    || Buffer.from(value, 'base64').toString('base64') !== value) throw invalidStore();
  return value;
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

// These commands never contain credentials. Only the fixed command is passed in argv;
// its bounded stdin and stdout are pipes, and child failures are replaced with safe errors.
const POWERSHELL_PREFIX = `$ErrorActionPreference = 'Stop';
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false);
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false);
try {
  Add-Type -AssemblyName System.Security;
  $inputText = [Console]::In.ReadToEnd();
  $entropy = [Text.Encoding]::UTF8.GetBytes('dsh-tongji-school-login-v1');
`;
const POWERSHELL_SUFFIX = `
  [Console]::Out.Write([Convert]::ToBase64String($outputBytes));
} catch { [Console]::Error.Write('School login protection failed.'); exit 1 }`;
const PROTECT_SCRIPT = `${POWERSHELL_PREFIX}
  $inputBytes = [Text.Encoding]::UTF8.GetBytes($inputText);
  $outputBytes = [Security.Cryptography.ProtectedData]::Protect($inputBytes, $entropy, [Security.Cryptography.DataProtectionScope]::CurrentUser);
${POWERSHELL_SUFFIX}`;
const UNPROTECT_SCRIPT = `${POWERSHELL_PREFIX}
  $inputBytes = [Convert]::FromBase64String($inputText);
  $outputBytes = [Security.Cryptography.ProtectedData]::Unprotect($inputBytes, $entropy, [Security.Cryptography.DataProtectionScope]::CurrentUser);
${POWERSHELL_SUFFIX}`;

function runProtection(script, input, limit) {
  if (process.platform !== 'win32' || !process.env.SystemRoot || !isAbsolute(process.env.SystemRoot)
    || typeof input !== 'string' || Buffer.byteLength(input, 'utf8') > limit) {
    return Promise.reject(protectionFailed());
  }
  const executable = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return new Promise((resolveOutput, reject) => {
    let child, timer, size = 0, settled = false;
    const chunks = [];
    const finish = (error, output) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) { child?.kill(); reject(protectionFailed()); }
      else resolveOutput(output);
    };
    try {
      child = spawn(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {
        windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'],
      });
      timer = setTimeout(() => finish(true), 10_000);
      timer.unref?.();
      child.on('error', () => finish(true));
      child.stdin.on('error', () => finish(true));
      child.stdout.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_DOCUMENT_BYTES) finish(true);
        else chunks.push(chunk);
      });
      // Do not collect or surface stderr: PowerShell/OS diagnostics may include input.
      child.stderr.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_DOCUMENT_BYTES) finish(true);
      });
      child.on('close', (code) => {
        if (code !== 0) finish(true);
        else finish(false, Buffer.concat(chunks).toString('utf8'));
      });
      child.stdin.end(input, 'utf8');
    } catch { finish(true); }
  });
}

async function protectCurrentUser(input) {
  return base64(await runProtection(PROTECT_SCRIPT, input, MAX_SECRET_BYTES));
}

async function unprotectCurrentUser(input) {
  const output = base64(await runProtection(UNPROTECT_SCRIPT, input, MAX_CIPHER_BYTES));
  const bytes = Buffer.from(output, 'base64');
  if (bytes.length > MAX_SECRET_BYTES) throw invalidStore();
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

async function documentAt(file) {
  try {
    const info = await lstat(file);
    if (!info.isFile() || info.size > MAX_DOCUMENT_BYTES) throw invalidStore();
    const text = await readFile(file, 'utf8');
    if (Buffer.byteLength(text, 'utf8') > MAX_DOCUMENT_BYTES) throw invalidStore();
    const value = JSON.parse(text);
    if (!object(value) || value.version !== 1 || value.protection !== PROTECTION
      || Object.keys(value).sort().join(',') !== 'ciphertext,protection,usernameHint,version'
      || typeof value.usernameHint !== 'string' || !/^(?:\*\*\*|[A-Za-z0-9._@-]{2}\*\*\*[A-Za-z0-9._@-]{2})$/.test(value.usernameHint)) {
      throw invalidStore();
    }
    base64(value.ciphertext);
    return value;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw invalidStore();
  }
}

/** School credentials are separate from the AI access token and are never returned by status().
 * Injected protect(plaintext) / unprotect(base64Ciphertext) functions support isolated tests.
 */
export function createSchoolLoginStore({ file = SCHOOL_LOGIN_FILE, platform = process.platform, protect, unprotect } = {}) {
  if (typeof file !== 'string' || !file || file.includes('\0') || basename(file).toLowerCase() !== 'school-login.json') {
    throw problem('SCHOOL_LOGIN_INVALID_STORE', '学校账号保存位置无效。');
  }
  if ((protect !== undefined || unprotect !== undefined)
    && (typeof protect !== 'function' || typeof unprotect !== 'function')) {
    throw problem('SCHOOL_LOGIN_PROTECTION_FAILED', '学校账号加密配置无效。');
  }
  const target = resolve(file), supported = platform === 'win32';
  const encrypt = protect || protectCurrentUser, decrypt = unprotect || unprotectCurrentUser;
  const empty = () => ({ supported, configured: false, usernameHint: null });
  const supportedOnly = () => {
    if (!supported) throw problem('SCHOOL_LOGIN_UNSUPPORTED', '当前系统不支持 Windows 用户加密保存，请使用学校网页登录。');
  };
  const summary = (doc) => doc ? { supported, configured: true, usernameHint: doc.usernameHint } : empty();
  return {
    status: () => serial(target, async () => supported ? summary(await documentAt(target)) : empty()),
    save: (input) => serial(target, async () => {
      supportedOnly();
      const value = credentials(input);
      // A corrupt existing file is preserved until the user explicitly clears it.
      await documentAt(target);
      let ciphertext;
      try { ciphertext = base64(await encrypt(JSON.stringify({ version: 1, ...value }))); }
      catch { throw protectionFailed(); }
      const doc = { version: 1, protection: PROTECTION, usernameHint: usernameHint(value.username), ciphertext };
      try { await writePrivateJson(target, doc); }
      catch { throw problem('SCHOOL_LOGIN_WRITE_FAILED', '无法安全保存学校账号，原有配置保持不变。'); }
      return summary(doc);
    }),
    read: () => serial(target, async () => {
      supportedOnly();
      const doc = await documentAt(target);
      if (!doc) return null;
      try {
        const plaintext = await decrypt(doc.ciphertext);
        if (typeof plaintext !== 'string' || Buffer.byteLength(plaintext, 'utf8') > MAX_SECRET_BYTES) throw invalidStore();
        const parsed = JSON.parse(plaintext);
        if (!object(parsed) || parsed.version !== 1
          || Object.keys(parsed).sort().join(',') !== 'password,username,version') throw invalidStore();
        const value = credentials(parsed);
        if (value.username !== parsed.username || usernameHint(value.username) !== doc.usernameHint) throw invalidStore();
        return value;
      } catch { throw invalidStore(); }
    }),
    clear: () => serial(target, async () => {
      try {
        const info = await lstat(target);
        if (!info.isFile()) throw invalidStore();
        await unlink(target);
      } catch (error) {
        if (error.code !== 'ENOENT') throw problem('SCHOOL_LOGIN_WRITE_FAILED', '无法清除学校账号配置，请稍后重试。');
      }
      return empty();
    }),
  };
}
