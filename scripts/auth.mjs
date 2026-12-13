import { randomUUID } from 'node:crypto';
import { unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { getCredentialStatus } from '../lib/api.js';
import { CREDENTIAL_FILE, saveAccessToken, tokenMetadata } from '../lib/credential-store.js';
import { SCHOOL_LOGIN_FILE, createSchoolLoginStore } from '../lib/school-login-store.js';
import { IAM_SESSION_FILE, createCookieJar, createIamSessionStore } from '../lib/iam-session-store.js';
import { createIamClient } from '../lib/iam-client.js';

const target = CREDENTIAL_FILE;
const command = process.argv[2];
const schoolStore = createSchoolLoginStore();
const iamSessionStore = createIamSessionStore();
const iamClient = createIamClient();

try {
  if (command === 'status') {
    const [status, schoolStatus, iamStatus] = await Promise.all([
      getCredentialStatus(),
      schoolStore.status().catch((error) => ({ supported: process.platform === 'win32', configured: false, errorCode: error?.code })),
      iamSessionStore.status().catch((error) => ({ supported: true, configured: false, cookieCount: 0, hasIamCookies: false, errorCode: error?.code })),
    ]);
    console.log(status.configured ? `已配置 ${status.type === 'token' ? 'access_token' : 'Cookie'}。` : '尚未配置登录令牌。');
    console.log(`本机凭据路径：${target}`);
    if (schoolStatus.errorCode) {
      console.log(`学校账号：无法读取（${schoolStatus.errorCode}），可执行 clear-school-login 清除。`);
    } else if (!schoolStatus.supported) {
      console.log('学校账号：当前系统不支持 Windows DPAPI 加密保存。');
    } else {
      console.log(schoolStatus.configured
        ? `学校账号：已加密保存（${schoolStatus.usernameHint || '***'}）`
        : '学校账号：未保存');
    }
    console.log(`学校凭据路径：${SCHOOL_LOGIN_FILE}`);
    if (iamStatus.errorCode) {
      console.log(`IAM 会话缓存：无法读取（${iamStatus.errorCode}）`);
    } else {
      console.log(iamStatus.hasIamCookies
        ? `IAM 会话缓存：已保存（${iamStatus.cookieCount} 条 Cookie，更新于 ${iamStatus.updatedAt}）`
        : 'IAM 会话缓存：暂无有效 IAM 会话');
    }
    console.log(`IAM 缓存路径：${IAM_SESSION_FILE}`);
  } else if (command === 'clear') {
    await unlink(target).catch((error) => { if (error.code !== 'ENOENT') throw error; });
    console.log('已清除本机登录凭据。读取同一文件的其他本机工具也会受影响。');
  } else if (command === 'set-token') {
    console.log("在已登录的 https://agi.tongji.edu.cn 页面控制台执行：\ncopy(sessionStorage.getItem('access_token'))");
    const raw = await secretInput('粘贴 access_token 后按回车（不显示输入）：');
    const token = raw.trim().replace(/^["']|["']$/g, '').replace(/^Bearer\s+/i, '');
    if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) throw new Error('需要完整的网站 JWT access_token。');
    await saveAccessToken(token);
    console.log('已保存到本机凭据文件。回到浮窗点击刷新即可。');
  } else if (command === 'set-school-login') {
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
      throw new Error('请在本机交互式终端中设置学号和密码。');
    }
    const username = (await lineInput('请输入同济学号/工号：')).trim();
    const password = await secretInput('请输入统一身份认证密码（不显示输入）：', { allowAllPrintable: true });
    const saved = await schoolStore.save({ username, password });
    await iamSessionStore.clear().catch(() => {});
    console.log(`已使用 Windows DPAPI 加密保存学校账号（${saved.usernameHint}），并清空旧 IAM 会话缓存。`);
  } else if (command === 'clear-school-login') {
    await schoolStore.clear();
    await iamSessionStore.clear();
    console.log('已清除本机保存的学校账号密码与 IAM 会话缓存。');
  } else if (command === 'login' || command === 'renew') {
    await runDirectLogin({ interactive: command === 'login' });
  } else {
    console.log('用法：node scripts/auth.mjs status | login | renew | set-school-login | clear-school-login | set-token | clear\n不要通过命令行参数或聊天传入令牌或密码。');
    if (command && !['--help', '-h'].includes(command)) process.exitCode = 2;
  }
} catch (error) {
  console.error(`未完成：${error.message}`);
  process.exitCode = 1;
}

async function runDirectLogin({ interactive }) {
  if (interactive && (!process.stdin.isTTY || !process.stdout.isTTY)) {
    throw new Error('login 命令需要交互式终端；非交互静默续期请使用 renew。');
  }

  let initialCookies = [];
  try { initialCookies = await iamSessionStore.load(); } catch { initialCookies = []; }
  const jar = createCookieJar(initialCookies);

  let formResult = null;
  if (jar.hasHostCookies('iam.tongji.edu.cn')) {
    console.log('正在尝试使用已缓存的 IAM 会话静默登录…');
    const silent = await iamClient.silentRenew({ jar, signal: AbortSignal.timeout(30_000) });
    if (silent.ok) {
      await persistDirectSuccess(silent.accessToken, jar, '已通过 IAM 会话静默登录并更新本机凭据。');
      return;
    }
    if (silent.code === 'SSO_EXPIRED') {
      formResult = silent;
    } else if (silent.code === 'NETWORK') {
      throw new Error('连接同济统一认证失败，请检查网络后重试。');
    }
  }

  let creds = null;
  let fromPrompt = false;
  try {
    const st = await schoolStore.status().catch(() => ({ supported: false, configured: false }));
    if (st.supported && st.configured) {
      creds = await schoolStore.read();
    }
    if (!creds) {
      if (!interactive) {
        throw new Error('IAM 会话已过期且本机未配置学校账号密码，请运行 node scripts/auth.mjs login。');
      }
      const username = (await lineInput('请输入同济学号/工号：')).trim();
      const password = await secretInput('请输入统一身份认证密码（不显示输入）：', { allowAllPrintable: true });
      if (!username || !password) throw new Error('学号或密码不能为空。');
      creds = { username, password };
      fromPrompt = true;
    }

    let result = await iamClient.passwordLogin({
      jar,
      username: creds.username,
      password: creds.password,
      existingForm: formResult,
      signal: AbortSignal.timeout(30_000),
    });

    while (!result.ok && result.code === 'CAPTCHA_REQUIRED') {
      if (!interactive) {
        throw new Error('同济统一认证要求输入图形验证码，请运行 node scripts/auth.mjs login 或在浮窗中完成。');
      }
      const code = await promptCaptcha(jar, result.captchaImage);
      result = await iamClient.passwordLogin({
        jar,
        username: creds.username,
        password: creds.password,
        captcha: code,
        existingForm: result,
        signal: AbortSignal.timeout(30_000),
      });
    }

    if (!result.ok && result.code === 'SMS_REQUIRED') {
      if (!interactive) {
        throw new Error('同济统一认证要求短信或邮箱二次验证，请在终端运行 node scripts/auth.mjs login 或在浮窗中完成。');
      }
      result = await promptSmsVerification(jar, result);
    }

    if (!result.ok) {
      const reasons = {
        PASSWORD_REJECTED: '同济统一认证拒绝了学号或密码，请核对后重试。',
        MFA_REQUIRED: '同济统一认证触发了暂不支持的二次认证方式，请先使用浏览器或浏览器助手完成一次认证。',
        SMS_REQUIRED: '同济统一认证要求短信或邮箱二次验证，请重新登录并完成验证。',
        SMS_CODE_INVALID: '二次验证码无效或多次验证未通过。',
        NETWORK: '连接同济统一认证网络异常，请稍后重试。',
      };
      throw new Error(reasons[result.code] || `统一认证未完成（${result.code || 'UNKNOWN'}）。`);
    }

    if (interactive && fromPrompt && process.platform === 'win32') {
      const saveAnswer = (await lineInput('是否使用 Windows DPAPI 加密保存学号密码以便后续自动续期？(y/N)：')).trim().toLowerCase();
      if (saveAnswer === 'y' || saveAnswer === 'yes') {
        const saved = await schoolStore.save(creds);
        console.log(`已加密保存学校账号（${saved.usernameHint}）。`);
      }
    }

    await persistDirectSuccess(result.accessToken, jar, '已通过同济 IAM 直连登录并保存新凭据与会话缓存。');
  } finally {
    creds = null;
  }
}

async function promptSmsVerification(jar, challenge) {
  const methods = Array.isArray(challenge?.methods) ? challenge.methods : [];
  if (methods.length === 0) {
    return { ok: false, code: 'MFA_REQUIRED' };
  }

  console.log('需要同济统一认证二次验证（不会自动发送验证码）：');
  methods.forEach((item, index) => {
    const suffix = item.target ? `（${item.target}）` : '';
    console.log(`  ${index + 1}. ${item.label || item.type}${suffix}`);
  });

  let selectedIndex = 0;
  if (methods.length > 1) {
    while (true) {
      const choice = (await lineInput(`请选择验证方式编号 [1-${methods.length}]（默认 1，输入 q 取消）：`)).trim();
      if (choice.toLowerCase() === 'q') throw new Error('已取消二次验证。');
      if (!choice) break;
      const parsed = Number.parseInt(choice, 10);
      if (Number.isInteger(parsed) && parsed >= 1 && parsed <= methods.length && String(parsed) === choice) {
        selectedIndex = parsed - 1;
        break;
      }
      console.log('请输入有效编号。');
    }
  }

  const chosen = methods[selectedIndex];
  const targetSuffix = chosen.target ? `（${chosen.target}）` : '';

  const triggerSend = async () => {
    const sendRes = await iamClient.sendSmsCode({
      jar,
      smsUsername: challenge.smsUsername,
      method: chosen.type,
      pageUrl: challenge.pageUrl,
      signal: AbortSignal.timeout(20_000),
    });
    if (sendRes.ok) {
      const validNote = sendRes.validMinutes ? `（有效期 ${sendRes.validMinutes} 分钟）` : '';
      console.log(`验证码已发送至${chosen.label || chosen.type}${targetSuffix}${validNote}。`);
    } else if (sendRes.code === 'SMS_TOO_FAST') {
      console.log('发送过于频繁，请稍候输入验证码或稍后输入 r 重试。');
    } else {
      console.log(`发送验证码失败（${sendRes.code || 'UNKNOWN'}），可输入 r 重试或 q 取消。`);
    }
  };

  const confirm = (await lineInput(`按回车向${chosen.label || chosen.type}${targetSuffix}发送验证码（输入 s 跳过发送直接填码，q 取消）：`)).trim().toLowerCase();
  if (confirm === 'q') throw new Error('已取消二次验证。');
  if (confirm !== 's') {
    await triggerSend();
  }

  while (true) {
    const answer = (await lineInput('请输入收到的数字验证码（输入 r 重发，输入 q 取消）：')).trim();
    if (answer.toLowerCase() === 'q') throw new Error('已取消二次验证。');
    if (answer.toLowerCase() === 'r') {
      await triggerSend();
      continue;
    }
    if (!/^[0-9]{1,8}$/.test(answer)) {
      console.log('请输入有效的数字验证码。');
      continue;
    }
    const submitRes = await iamClient.submitSmsCode({
      jar,
      form4: challenge.form4,
      pageUrl: challenge.pageUrl,
      smsUsername: challenge.smsUsername,
      method: chosen.type,
      code: answer,
      signal: AbortSignal.timeout(30_000),
    });
    if (submitRes.ok) return submitRes;
    if (submitRes.code === 'SMS_CODE_INVALID') {
      console.log(submitRes.tip ? `${submitRes.tip} 请重新输入（或输入 r 重发）。` : '验证码不正确，请重新输入（或输入 r 重发）。');
      continue;
    }
    return submitRes;
  }
}

async function promptCaptcha(jar, initialImage) {
  let imageUrl = initialImage;
  while (true) {
    const match = String(imageUrl || '').match(/^data:image\/(jpeg|jpg|png|gif|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) throw new Error('无法解析验证码图片。');
    const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
    const file = join(tmpdir(), `tongji-captcha-${process.pid}-${randomUUID()}.${ext}`);
    try {
      await writeFile(file, Buffer.from(match[2], 'base64'), { mode: 0o600, flag: 'wx' });
      console.log(`需要图形验证码，图片已保存到临时文件：${file}`);
      const answer = (await lineInput('请打开图片查看后输入验证码（输入 r 刷新图片）：')).trim();
      if (answer.toLowerCase() === 'r') {
        imageUrl = await iamClient.fetchCaptchaImage({ jar, signal: AbortSignal.timeout(20_000) });
        continue;
      }
      if (!/^[A-Za-z0-9]{1,16}$/.test(answer)) {
        throw new Error('验证码格式无效。');
      }
      return answer;
    } finally {
      await unlink(file).catch(() => {});
    }
  }
}

async function persistDirectSuccess(accessToken, jar, successMessage) {
  const meta = tokenMetadata(accessToken);
  const response = await fetch('https://agi.tongji.edu.cn/api/v1/auth/me', {
    method: 'GET',
    headers: { Accept: 'application/json', Authorization: `Bearer ${accessToken}` },
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`平台拒绝了新登录令牌（HTTP ${response.status}）。`);
  let data = await response.json();
  for (let depth = 0; depth < 3 && data && typeof data === 'object'; depth++) {
    if (Object.hasOwn(data, 'code') && ![0, 200, '0', '200'].includes(data.code)) {
      throw new Error('平台未接受新登录令牌。');
    }
    if (!Object.hasOwn(data, 'data')) break;
    data = data.data;
  }
  if (!data || typeof data !== 'object' || String(data.id) !== meta.userId) {
    throw new Error('平台返回的账号信息与令牌不一致。');
  }
  await saveAccessToken(accessToken);
  await iamSessionStore.save(jar.snapshot());
  console.log(successMessage);
}

async function lineInput(prompt) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await rl.question(prompt);
  } finally {
    rl.close();
  }
}

function stripTerminalEscapes(text) {
  return text
    .replace(/\x1b\[[0-9;?]*[a-zA-Z~]/g, '')
    .replace(/\x1b./g, '');
}

function secretInput(prompt, { allowAllPrintable = false } = {}) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('请在本机交互式终端中导入令牌。');
  }
  process.stdout.write(prompt);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.setEncoding('utf8');

  return new Promise((resolve, reject) => {
    let value = '';
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      process.stdin.off('data', onData);
      try { process.stdin.setRawMode(false); } catch { /* ignore tty teardown errors */ }
      process.stdin.pause();
      process.stdout.write('\n');
      if (error) reject(error);
      else resolve(value);
    };

    const onData = (rawChunk) => {
      for (const char of stripTerminalEscapes(String(rawChunk))) {
        if (char === '\u0003') return finish(new Error('已取消导入。'));
        if (char === '\r' || char === '\n') return finish();
        if (char === '\u007f' || char === '\b') value = value.slice(0, -1);
        else if (allowAllPrintable ? (char >= ' ' && char !== '\u007f') : /[a-zA-Z0-9_.\-='": ]/.test(char)) {
          value += char;
        }
      }
    };

    process.stdin.on('data', onData);
  });
}
