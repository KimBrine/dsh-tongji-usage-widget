import { isAbsolute, join } from 'node:path';
import { spawn } from 'node:child_process';

export const DPAPI_PROTECTION = 'windows-dpapi-current-user';
const ENTROPY_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
const DEFAULT_MAX_STREAM_BYTES = 32_768;

function problem(code, message) {
  return Object.assign(new Error(message), { code });
}

export function validateBase64(value, maxLength = 16_384) {
  if (typeof value !== 'string' || !value || value.length > maxLength
    || !/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4 !== 0
    || Buffer.from(value, 'base64').toString('base64') !== value) {
    throw problem('INVALID_BASE64', 'Invalid base64 payload.');
  }
  return value;
}

function buildScript(entropy, action) {
  if (typeof entropy !== 'string' || !ENTROPY_PATTERN.test(entropy)) {
    throw problem('DPAPI_FAILED', 'Invalid DPAPI entropy.');
  }
  const operation = action === 'protect'
    ? `$inputBytes = [Text.Encoding]::UTF8.GetBytes($inputText);
  $outputBytes = [Security.Cryptography.ProtectedData]::Protect($inputBytes, $entropy, [Security.Cryptography.DataProtectionScope]::CurrentUser);`
    : `$inputBytes = [Convert]::FromBase64String($inputText);
  $outputBytes = [Security.Cryptography.ProtectedData]::Unprotect($inputBytes, $entropy, [Security.Cryptography.DataProtectionScope]::CurrentUser);`;

  return `$ErrorActionPreference = 'Stop';
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false);
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false);
try {
  Add-Type -AssemblyName System.Security;
  $inputText = [Console]::In.ReadToEnd();
  $entropy = [Text.Encoding]::UTF8.GetBytes('${entropy}');
  ${operation}
  [Console]::Out.Write([Convert]::ToBase64String($outputBytes));
} catch { [Console]::Error.Write('DPAPI protection failed.'); exit 1 }`;
}

function runProtection(script, input, inputByteLimit, maxStreamBytes) {
  if (process.platform !== 'win32' || !process.env.SystemRoot || !isAbsolute(process.env.SystemRoot)
    || typeof input !== 'string' || Buffer.byteLength(input, 'utf8') > inputByteLimit) {
    return Promise.reject(problem('DPAPI_FAILED', 'Windows DPAPI protection unavailable.'));
  }
  const executable = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return new Promise((resolveOutput, reject) => {
    let child, timer, size = 0, settled = false;
    const chunks = [];
    const finish = (error, output) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) {
        child?.kill();
        reject(problem('DPAPI_FAILED', 'Windows DPAPI protection failed.'));
      } else {
        resolveOutput(output);
      }
    };
    try {
      child = spawn(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {
        windowsHide: true,
        shell: false,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      timer = setTimeout(() => finish(true), 10_000);
      timer.unref?.();
      child.on('error', () => finish(true));
      child.stdin.on('error', () => finish(true));
      child.stdout.on('data', (chunk) => {
        size += chunk.length;
        if (size > maxStreamBytes) finish(true);
        else chunks.push(chunk);
      });
      // Do not collect or surface stderr: PowerShell/OS diagnostics may include input.
      child.stderr.on('data', (chunk) => {
        size += chunk.length;
        if (size > maxStreamBytes) finish(true);
      });
      child.on('close', (code) => {
        if (code !== 0) finish(true);
        else finish(false, Buffer.concat(chunks).toString('utf8'));
      });
      child.stdin.end(input, 'utf8');
    } catch {
      finish(true);
    }
  });
}

export async function protectCurrentUser(plaintext, {
  entropy,
  maxInputBytes = 4_096,
  maxOutputBytes = 32_768,
  maxCipherBytes = 16_384,
} = {}) {
  const script = buildScript(entropy, 'protect');
  const output = await runProtection(script, plaintext, maxInputBytes, maxOutputBytes);
  return validateBase64(output, maxCipherBytes);
}

export async function unprotectCurrentUser(ciphertextBase64, {
  entropy,
  maxInputBytes = 16_384,
  maxOutputBytes = 4_096,
  maxStreamBytes = DEFAULT_MAX_STREAM_BYTES,
} = {}) {
  const validated = validateBase64(ciphertextBase64, maxInputBytes);
  const script = buildScript(entropy, 'unprotect');
  const output = validateBase64(await runProtection(script, validated, maxInputBytes, maxStreamBytes), maxStreamBytes);
  const bytes = Buffer.from(output, 'base64');
  if (bytes.length > maxOutputBytes) {
    throw problem('DPAPI_FAILED', 'Decrypted DPAPI payload exceeds limit.');
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw problem('DPAPI_FAILED', 'Decrypted DPAPI payload is not valid UTF-8.');
  }
}
