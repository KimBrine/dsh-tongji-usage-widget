(function () {
  'use strict';
  const byId = id => document.getElementById(id);
  let reloading = false, busy = false, lastStatus = null;
  const localBrowser = (() => {
    try {
      const browser = globalThis.TongjiLoginCore?.detectBrowser?.(globalThis.navigator);
      return ['edge', 'chrome'].includes(browser) ? browser : null;
    } catch { return null; }
  })();
  const errors = {
    INVALID_PORT: '端口应为 1024 至 65535 的整数。', INVALID_PAIR_CODE: '请输入浮窗显示的 8 位配对码。',
    PAIR_REJECTED: '配对码不正确或已过期，请在浮窗重新生成。', BRIDGE_OFFLINE: '本机插件未连接。请打开 DSH，并核对端口。',
    BRIDGE_UNAUTHORIZED: '本机连接已失效，请重新配对。', NOT_PAIRED: '请先连接浮窗中的配对码。',
    NO_LOGIN_TAB: '当前没有需要继续的登录页，可点击立即更新登录。', ACCOUNT_MISMATCH: '学校页面登录的账号与插件原账号不同，已保留原凭据。',
    JOB_EXPIRED: '本次更新已过期，请重新点击立即更新。', INVALID_TOKEN: '平台尚未返回新的有效登录凭据。',
    LOGIN_REQUIRED: '请点击继续学校登录，在学校页面完成认证。', BROWSER_ERROR: '未完成，请检查当前浏览器或稍后重试。', BUSY: '正在更新，请稍候。',
    SCHOOL_LOGIN_UNSUPPORTED: '当前本机插件不支持加密保存学号密码，请更新 DSH 插件，或在学校页面手动登录。',
    INVALID_SCHOOL_LOGIN: '请输入自己的学号和统一身份认证密码。',
    SCHOOL_LOGIN_STORE_ERROR: '本机加密保存未完成，请确认 DSH 正常运行后重试。',
    SCHOOL_LOGIN_INVALID_INPUT: '请输入有效的学号和统一身份认证密码。',
    SCHOOL_LOGIN_INVALID_STORE: '本机保存的登录信息不可用，请重新保存。',
    SCHOOL_LOGIN_PROTECTION_FAILED: '当前 Windows 用户无法加密保存登录信息，请在学校页面手动登录。',
    SCHOOL_LOGIN_WRITE_FAILED: '本机加密保存未完成，请确认 DSH 正常运行后重试。',
    CREDENTIALS_MISSING: '尚未保存学号密码，请先保存，或在学校页面手动登录。',
    PASSWORD_ALREADY_ATTEMPTED: '本次已尝试账号密码登录，请在学校页面完成验证。',
    SCHOOL_LOGIN_PAUSED: '自动填写已暂停，请在学校页面继续；密码错误时请修改后重新保存。',
    PASSWORD_REJECTED: '学校未接受保存的学号密码，已暂停自动填写。请修改后重新保存，或在学校页面手动登录。',
    MFA_REQUIRED: '需要二次认证，请点击继续学校登录，在学校官方页面自行发送并填写验证码。',
  };
  const states = { idle: '已连接，等待更新', connected: '已连接', ready: '已连接', opening: '正在打开学校登录', renewing: '正在自动更新登录', queued: '等待浏览器更新', waiting_for_login: '需要完成学校登录', login_required: '需要完成学校登录', renewed: '登录已自动更新', success: '登录已自动更新', disabled: '自动更新已关闭', error: '登录尚未更新' };
  const dateText = value => { const date = value ? new Date(typeof value === 'number' && value < 1e12 ? value * 1000 : value) : null; return date && Number.isFinite(date.getTime()) ? date.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : ''; };
  function setPasswordVisibility(reveal) {
    const input = byId('school-password'), button = byId('toggle-school-password');
    const available = !busy && !input.disabled && input.value.length > 0;
    const visible = reveal && available;
    input.type = visible ? 'text' : 'password';
    button.disabled = !available;
    button.setAttribute('aria-pressed', String(visible));
    button.setAttribute('aria-label', visible ? '隐藏密码' : '显示密码');
    button.title = visible ? '隐藏密码' : '显示密码';
  }
  function schoolStatus(status) {
    const school = status.schoolLogin;
    if (!status.paired || !status.connected) return '先连接本机 DSH，再设置学号密码自动登录。';
    if (!school) return '当前助手或 DSH 版本尚不支持学号密码自动登录，请更新并重新加载助手。';
    if (school.supported !== true) return '当前环境不支持 Windows 用户加密保存；请在学校页面手动登录。';
    if (school.errorCode) return `${errors[school.errorCode] || errors.SCHOOL_LOGIN_INVALID_STORE}可点击“删除已保存信息”清除后重新设置。`;
    if (!school.configured) return '尚未保存登录信息；可在下方填写，或继续在学校页面手动登录。';
    const account = typeof school.usernameHint === 'string' && school.usernameHint ? `（${school.usernameHint.slice(0, 80)}）` : '';
    if (school.paused) {
      const reason = school.pauseReason || (typeof school.paused === 'string' ? school.paused : status.code);
      return `已保存登录信息${account}。${['PASSWORD_REJECTED', 'password_rejected'].includes(reason) ? errors.PASSWORD_REJECTED : ['MFA_REQUIRED', 'LOGIN_REQUIRED', 'verification_required'].includes(reason) ? errors.MFA_REQUIRED : '自动填写已暂停，请在学校页面完成验证；也可点击立即更新登录重试。'}`;
    }
    return `已加密保存登录信息${account}。令牌失效后优先尝试账号密码登录。`;
  }
  function render(status) {
    const browser = localBrowser || status.browser;
    const browserName = browser === 'edge' ? 'Edge' : browser === 'chrome' ? 'Chrome' : null;
    const isConnected = status.paired && status.connected;
    const intervalHours = typeof status.renewIntervalHours === 'number' && Number.isFinite(status.renewIntervalHours) && status.renewIntervalHours > 0 ? status.renewIntervalHours : 12;
    byId('browser').textContent = `当前浏览器：${browserName || '未识别'}`;
    byId('connection').textContent = isConnected ? '已连接本机 DSH' : '尚未连接本机 DSH';
    byId('pair-settings').open = !isConnected;
    byId('pair-settings-summary').textContent = isConnected ? '重新配对 / 更换端口' : '连接助手 / 设置端口';
    const compatibility = isConnected && status.startupNotifications !== true ? '助手后台需要重新加载，才能启用启动自动更新；当前连接正常。' : '';
    byId('compatibility').hidden = !compatibility;
    byId('compatibility').textContent = compatibility;
    byId('reload-assistant').hidden = !compatibility;
    byId('reload-assistant').disabled = reloading || busy;
    byId('port').value = String(status.port || 17945);
    byId('pair').disabled = busy;
    byId('status').disabled = busy;
    byId('renew').disabled = busy || !status.paired || !status.connected;
    byId('focus').disabled = busy || !status.hasOwnedTab;
    const canSave = isConnected && status.schoolLogin?.supported === true;
    byId('school-status').textContent = schoolStatus(status);
    for (const id of ['school-username', 'school-password', 'save-school-login']) byId(id).disabled = busy || !canSave;
    setPasswordVisibility(byId('school-password').type === 'text');
    byId('clear-school-login').disabled = busy || !canSave || !(status.schoolLogin?.configured || status.schoolLogin?.errorCode);
    byId('state').textContent = !status.paired ? '尚未配对' : !status.connected ? '本机插件未连接' : states[status.state] || '已连接';
    byId('details').textContent = !status.paired ? '先在 DSH 浮窗中生成配对码。'
      : !status.connected ? errors[status.code] || errors.BRIDGE_OFFLINE
      : status.state === 'disabled' || status.enabled === false ? '自动更新已关闭，可在 DSH 浮窗设置中重新启用。'
      : ['waiting_for_login', 'login_required'].includes(status.state) ? `请点击“继续学校登录”，在${browserName ? ` ${browserName} ` : '当前浏览器'}中完成学校验证。需要短信验证码时，请在学校官方页面自行点击发送并填写。`
      : status.renewOnExpiry === true ? '令牌有效时复用，失效后自动登录。浏览器助手启动时会检查令牌状态。'
      : `每${intervalHours}小时尝试更新，浏览器助手启动时也会更新。`;
    const expiresAt = dateText(status.expiresAt), renewedAt = dateText(status.lastRenewedAt);
    byId('expiry').textContent = [expiresAt ? `当前到期：${expiresAt}` : '', renewedAt ? `上次更新：${renewedAt}` : ''].filter(Boolean).join('；');
  }
  async function send(message, successText = '') {
    if (busy) return false;
    busy = true;
    const buttons = [...document.querySelectorAll('button')];
    buttons.forEach(button => { button.disabled = true; });
    if (lastStatus) render(lastStatus);
    byId('message').textContent = '';
    try {
      const reply = await chrome.runtime.sendMessage(message);
      if (reply?.status) { lastStatus = reply.status; render(lastStatus); }
      if (!reply?.ok) throw new Error(reply?.code || 'BROWSER_ERROR');
      byId('message').textContent = successText;
      return true;
    } catch (error) { byId('message').textContent = errors[error.message] || errors.BROWSER_ERROR; return false; }
    finally {
      busy = false;
      if (lastStatus) render(lastStatus);
      else { byId('pair').disabled = false; byId('status').disabled = false; }
    }
  }
  byId('pair-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (await send({ action: 'pair', port: byId('port').value, code: byId('code').value }, '连接成功，今后会自动更新登录。')) byId('code').value = '';
  });
  byId('renew').addEventListener('click', () => send({ action: 'renew' }, '已请求更新。需要你登录时会提示。'));
  byId('focus').addEventListener('click', () => send({ action: 'focus' }, '已打开助手创建的登录页。'));
  byId('status').addEventListener('click', () => send({ action: 'status' }));
  byId('toggle-school-password').addEventListener('click', () => {
    if (!byId('toggle-school-password').disabled) setPasswordVisibility(byId('school-password').type !== 'text');
  });
  byId('school-password').addEventListener('input', () => setPasswordVisibility(byId('school-password').type === 'text'));
  window.addEventListener('blur', () => setPasswordVisibility(false));
  window.addEventListener('pagehide', () => setPasswordVisibility(false));
  document.addEventListener('visibilitychange', () => { if (document.hidden) setPasswordVisibility(false); });
  byId('school-login-form').addEventListener('submit', async event => {
    event.preventDefault();
    const username = byId('school-username').value.trim();
    let password = byId('school-password').value;
    byId('school-password').value = '';
    setPasswordVisibility(false);
    try {
      if (busy) return;
      if (!lastStatus?.paired || !lastStatus?.connected || lastStatus.schoolLogin?.supported !== true) {
        byId('message').textContent = errors.SCHOOL_LOGIN_UNSUPPORTED;
        return;
      }
      if (!username || username.length > 64 || !password || password.length > 256) {
        byId('message').textContent = errors.INVALID_SCHOOL_LOGIN;
        return;
      }
      await send({ action: 'save-school-login', username, password }, '登录信息已在本机加密保存；令牌失效后使用。');
    } finally { password = ''; byId('school-password').value = ''; setPasswordVisibility(false); }
  });
  byId('clear-school-login').addEventListener('click', async () => {
    byId('school-password').value = '';
    setPasswordVisibility(false);
    if (busy || !(lastStatus?.schoolLogin?.configured || lastStatus?.schoolLogin?.errorCode) || lastStatus.schoolLogin.supported !== true) return;
    if (await send({ action: 'clear-school-login' }, '已删除本机保存的学号密码。')) byId('school-username').value = '';
  });
  byId('reload-assistant').addEventListener('click', () => {
    if (reloading || byId('reload-assistant').hidden) return;
    reloading = true;
    byId('reload-assistant').disabled = true;
    byId('message').textContent = '';
    try { chrome.runtime.reload(); }
    catch {
      reloading = false;
      byId('reload-assistant').disabled = false;
      byId('message').textContent = '无法重新加载，请在扩展管理页重新加载助手';
    }
  });
  void send({ action: 'status' });
})();
