import { WIDGET_STYLES } from './widget/styles.js';
import { WIDGET_TEMPLATE } from './widget/template.js';

export const WIDGET_ASSETS = Object.freeze({
  styles: WIDGET_STYLES,
  template: WIDGET_TEMPLATE,
});

/**
 * Dynamic Island Widget (3-Stage Choreography):
 * 1. `capsule` (default): Compact high-contrast pill with live SVG quota ring; zero screen clutter.
 * 2. `peek` (hover): Gliding the cursor over the capsule smoothly blooms a bold glance card; moving away auto-collapses.
 * 3. `pinned` (click): Clicking locks open the flat 3-tab panel (Usage / Login / Settings); clicking outside or Esc dismisses.
 */
export function mountWidget({ call, storage, document: documentOption } = {}, assets) {
  const resolvedAssets = assets || (typeof WIDGET_ASSETS !== 'undefined' ? WIDGET_ASSETS : { styles: '', template: '' });
  const doc = documentOption || globalThis.document;
  const win = doc?.defaultView || globalThis;
  if (!doc?.body || typeof call !== 'function') return () => {};

  const previous = doc.getElementById('tongji-ai-usage-widget');
  if (previous?.__tongjiDispose) previous.__tongjiDispose();
  else previous?.remove();

  if (storage === undefined) {
    try { storage = win.localStorage; } catch { storage = null; }
  }

  const storageKey = 'tongji-ai-usage-widget:v1';
  let saved = {};
  try { saved = JSON.parse(storage?.getItem(storageKey) || '{}') || {}; } catch { /* optional storage */ }

  const numeric = (value) => typeof value === 'number' && Number.isFinite(value);
  const preferences = {
    // Dynamic Island starts as a sleek unobtrusive capsule unless explicitly pinned by saved state.
    collapsed: saved.collapsed !== false,
    lowBalance: numeric(saved.lowBalance) && saved.lowBalance >= 0 ? saved.lowBalance : 100,
    dailyBudget: numeric(saved.dailyBudget) && saved.dailyBudget >= 0 ? saved.dailyBudget : 0,
    theme: ['dark', 'light', 'auto'].includes(saved.theme) ? saved.theme : 'dark',
    x: numeric(saved.x) ? saved.x : null,
    y: numeric(saved.y) ? saved.y : null,
    edgeX: ['left', 'right'].includes(saved.edgeX) ? saved.edgeX : numeric(saved.x) ? null : 'right',
    edgeY: ['top', 'bottom'].includes(saved.edgeY) ? saved.edgeY : numeric(saved.y) ? null : 'bottom',
  };

  let stage = preferences.collapsed ? 'capsule' : 'pinned';
  let pinnedTab = 'usage'; // 'usage' | 'auth' | 'prefs'
  let disposed = false;
  let loading = false;
  let timer;
  let hoverTimer;
  let clickResetTimer;
  let smsCooldownTimer;
  let currentMorph = null;
  let range = 'today';
  let report = null;
  let todayUsage = null;
  let todayError = null;
  let error = null;
  let setupCommand = '';
  let autoLogin = null;
  let autoBusy = false;
  let autoActionMessage = '';
  let pairCode = '';
  let pairExpiresAt = null;
  let activeChallengeId = null;
  let manualSetupOpen = false;
  let updates = null;
  let availableUpdate = null;
  let updateBusy = false;
  let updateActionError = '';
  let installer = null;
  let installBusy = false;
  let installActionError = '';
  let refreshSeconds = 30;
  let drag = null;
  let dragged = false;
  let rangeNeedsRefresh = false;

  const cleanups = [];
  const listen = (target, event, listener, options) => {
    if (!target) return;
    target.addEventListener(event, listener, options);
    cleanups.push(() => target.removeEventListener(event, listener, options));
  };

  const host = doc.createElement('div');
  host.id = 'tongji-ai-usage-widget';
  host.style.cssText = 'position:fixed;z-index:2147483000;right:16px;bottom:20px;display:block;width:max-content;max-width:calc(100vw - 16px);font-size:13px;';

  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `<style>${resolvedAssets.styles}</style>${resolvedAssets.template}`;

  const element = (id) => shadow.getElementById(id);
  const island = element('island');
  const card = shadow.querySelector('.card');
  const pill = element('pill');
  const put = (id, value) => {
    const node = element(id);
    if (node) node.textContent = value;
  };

  const numberText = (value, maximumFractionDigits = 2) => (
    numeric(value) ? value.toLocaleString('zh-CN', { maximumFractionDigits }) : '—'
  );

  const compactTokenText = (value) => {
    if (!numeric(value)) return '—';
    if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
    if (value >= 10_000) return `${(value / 1_000).toFixed(1)}K`;
    return value.toLocaleString('zh-CN', { maximumFractionDigits: 0 });
  };

  const dateText = (value, short = false) => {
    const date = value ? new Date(value) : null;
    if (!date || !Number.isFinite(date.getTime())) return '未提供';
    return date.toLocaleString('zh-CN', short
      ? { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }
      : { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  };

  const refreshTimeText = (value) => {
    const date = value ? new Date(value) : null;
    if (!date || !Number.isFinite(date.getTime())) return '未提供';
    return date.toLocaleString('zh-CN', {
      timeZone: 'Asia/Shanghai',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  };

  const resolveEffectiveTheme = () => {
    if (preferences.theme === 'light' || preferences.theme === 'dark') return preferences.theme;
    const rootEl = doc.documentElement;
    if (rootEl) {
      const dataTheme = rootEl.getAttribute?.('data-theme') || rootEl.getAttribute?.('data-color-mode') || '';
      if (dataTheme === 'light' || rootEl.classList?.contains?.('light')) return 'light';
      if (dataTheme === 'dark' || rootEl.classList?.contains?.('dark')) return 'dark';
    }
    if (win.matchMedia?.('(prefers-color-scheme: light)')?.matches) return 'light';
    return 'dark';
  };

  const applyTheme = () => {
    const effective = resolveEffectiveTheme();
    host.setAttribute('data-theme', effective);
    for (const [id, mode] of [['theme-dark', 'dark'], ['theme-light', 'light'], ['theme-auto', 'auto']]) {
      element(id)?.setAttribute('aria-checked', String(preferences.theme === mode));
    }
    if (element('theme-mode')) element('theme-mode').value = preferences.theme;
  };

  const isPausedLogin = () => Boolean(
    autoLogin?.state === 'waiting_for_login'
    && !autoLogin?.activeJob
    && autoLogin?.schoolLogin?.paused === true,
  );

  const isAutoPending = () => Boolean(
    autoLogin?.enabled
    && !isPausedLogin()
    && ['queued', 'opening', 'waiting_for_login', 'validating', 'direct_renewing', 'waiting_for_captcha', 'waiting_for_sms'].includes(autoLogin.state),
  );

  const validCaptchaImage = (value) => (
    typeof value === 'string' && /^data:image\/(?:jpeg|jpg|png|gif|webp);base64,[A-Za-z0-9+/]+=*$/.test(value)
  );

  const browserName = () => (
    !autoLogin?.paired
      ? '浏览器'
      : autoLogin.browser === 'edge'
        ? 'Edge'
        : autoLogin.browser === 'chrome'
          ? 'Chrome'
          : '已配对浏览器'
  );
  const browserInText = () => (['Edge', 'Chrome'].includes(browserName()) ? ` ${browserName()} ` : browserName());
  const assistantName = () => (['Edge', 'Chrome'].includes(browserName()) ? `${browserName()} 助手` : `${browserName()}助手`);

  const renewalPolicy = () => (
    autoLogin?.renewOnExpiry === true
      ? '令牌有效时复用，失效后自动登录。浏览器助手启动时会检查令牌状态。'
      : `每${numeric(autoLogin?.renewIntervalHours) && autoLogin.renewIntervalHours > 0 ? autoLogin.renewIntervalHours : 12}小时尝试更新，浏览器助手启动时也会更新。`
  );

  const schoolLoginMessage = () => {
    const school = autoLogin?.schoolLogin;
    if (autoLogin?.directLogin?.enabled === true) {
      if (!school) return '尚未配置学校账号。';
      if (school.supported !== true) return '当前系统不支持 Windows 加密保存。';
      if (school.errorCode) return '本机学校账号不可读，请在终端执行 clear-school-login 后重新保存。';
      if (!school.configured) return '未保存学校账号（终端执行 node scripts/auth.mjs set-school-login）。';
      const hintRaw = typeof school.usernameHint === 'string' && school.usernameHint ? school.usernameHint.slice(0, 80) : '';
      if (school.paused && school.pauseReason === 'password_rejected') {
        return `账号：${hintRaw || '已保存'} · 密码未通过验证，请重新保存`;
      }
      if (school.paused) {
        const retryReady = typeof school.retryAt === 'string' && Number.isFinite(Date.parse(school.retryAt));
        return `账号：${hintRaw || '已保存'} · 需二次验证${retryReady ? `（${dateText(school.retryAt)} 自动重试）` : ''}`;
      }
      return `账号：${hintRaw || '已保存'}（本机 DPAPI 加密）`;
    }
    if (!school) return '学号密码自动登录需更新 DSH 插件和浏览器助手后，在浏览器助手中设置。';
    if (school.supported !== true) return '当前环境不支持 Windows 用户加密保存，请在学校页面手动登录。';
    if (school.errorCode) return '本机保存的学校登录信息不可用，请在浏览器助手中删除后重新设置。';
    if (!school.configured) return '可在浏览器助手中保存学号密码；仅当前 Windows 用户可解密。';
    const hint = typeof school.usernameHint === 'string' && school.usernameHint ? `（${school.usernameHint.slice(0, 80)}）` : '';
    if (school.paused && school.pauseReason === 'password_rejected') {
      return `登录信息已加密保存${hint}；密码未被学校接受，请在浏览器助手中修改并重新保存。`;
    }
    if (school.paused) {
      const retryReady = typeof school.retryAt === 'string' && Number.isFinite(Date.parse(school.retryAt));
      const retryHint = retryReady ? `；未手动完成时将于 ${dateText(school.retryAt)} 后自动重试。` : '。';
      return `登录信息已加密保存${hint}；请在学校官方页面完成二次认证，短信验证码需自行点击发送并填写${retryHint}`;
    }
    return `登录信息已加密保存${hint}；在浏览器助手中管理。二次认证需在学校官方页面自行发送并填写验证码。`;
  };

  const autoMessage = () => {
    if (!autoLogin) return '';
    if (autoLogin.state === 'direct_renewing') return '正在静默续期…';
    if (autoLogin.state === 'waiting_for_captcha') {
      return typeof autoLogin.challenge?.prompt === 'string' && autoLogin.challenge.prompt
        ? autoLogin.challenge.prompt.slice(0, 200)
        : '同济统一认证需要图形验证码，请在“登录续期”面板中填写。';
    }
    if (autoLogin.state === 'waiting_for_sms') {
      return typeof autoLogin.challenge?.prompt === 'string' && autoLogin.challenge.prompt
        ? autoLogin.challenge.prompt.slice(0, 200)
        : '同济统一认证需要二次验证，请发送并填写验证码。';
    }
    if (autoLogin.state === 'disabled') return '自动更新登录已关闭。';
    const directEnabled = autoLogin.directLogin?.enabled === true;
    const directAvailable = autoLogin.directLogin?.available === true;
    if (directAvailable) {
      if (autoLogin.state === 'waiting_for_login') {
        if (autoLogin.schoolLogin?.pauseReason === 'password_rejected') {
          return '密码未通过验证，自动续期已暂停，请重新保存学号密码。';
        }
        return autoLogin.paired && autoLogin.connected
          ? '触发额外验证，可点击“立即更新登录”重试，或在已配对浏览器完成验证。'
          : '触发额外验证，可点击“立即更新登录”重新触发验证码，或等待自动重试。';
      }
      if (autoLogin.state === 'queued' && !autoLogin.connected && autoLogin.paired) {
        return `已排队，请打开${browserInText().trimEnd()}；连接后会自动更新登录。`;
      }
      if (['queued', 'opening', 'validating'].includes(autoLogin.state)) {
        return `正在通过${browserInText()}自动更新登录，请稍候…`;
      }
      if (autoLogin.state === 'error') {
        return typeof autoLogin.message === 'string' && autoLogin.message
          ? autoLogin.message.slice(0, 500)
          : 'IAM 直连自动更新未完成，请稍后重试或使用手动导入。';
      }
      if (!autoLogin.enabled) return '自动更新登录已关闭。';
      if (autoLogin.state === 'success') {
        if (autoLogin.directLogin?.lastMethod === 'iam_cookie') return '已通过 IAM 会话静默续期';
        if (autoLogin.directLogin?.lastMethod === 'iam_password') return '已通过 IAM 直连更新登录';
        return '登录已自动更新。';
      }
      if (autoLogin.state === 'idle') {
        return autoLogin.directLogin?.hasSessionCookies
          ? 'IAM 直连已就绪 · 会话免密续期'
          : 'IAM 直连已就绪 · 到期自动续期';
      }
      if (typeof autoLogin.message === 'string' && autoLogin.message) return autoLogin.message.slice(0, 500);
      return 'IAM 直连已就绪 · 到期自动续期';
    }
    if (autoLogin.state === 'unpaired') {
      return directEnabled
        ? '尚未配置直连账号，请在终端保存学号密码或连接备用助手。'
        : '先连接一次浏览器助手，之后可自动更新登录。';
    }
    if (!autoLogin.paired) {
      return directEnabled
        ? '尚未配置直连账号，请在终端保存学号密码或连接备用助手。'
        : '先连接一次浏览器助手，之后可自动更新登录。';
    }
    if (autoLogin.state === 'waiting_for_login') {
      return `请在${browserInText()}完成学校登录，完成后会自动更新积分。需要短信验证码时，请在学校官方页面自行点击发送并填写。`;
    }
    if (autoLogin.state === 'queued' && !autoLogin.connected) {
      return `已排队，请打开${browserInText().trimEnd()}；连接后会自动更新登录。`;
    }
    if (['queued', 'opening', 'validating'].includes(autoLogin.state)) {
      return `正在通过${browserInText()}自动更新登录，请稍候…`;
    }
    if (autoLogin.state === 'error') {
      return typeof autoLogin.message === 'string' && autoLogin.message
        ? autoLogin.message.slice(0, 500)
        : `自动更新未完成，请在${browserInText()}重试，或使用手动导入。`;
    }
    if (!autoLogin.enabled) return '自动更新登录已关闭。';
    if (!autoLogin.connected || autoLogin.state === 'offline') {
      return `${assistantName()}离线，请打开${browserInText().trimEnd()}；连接恢复后会自动更新。`;
    }
    if (autoLogin.state === 'idle') return `${assistantName()}已连接，${renewalPolicy()}`;
    if (typeof autoLogin.message === 'string' && autoLogin.message) return autoLogin.message.slice(0, 500);
    return autoLogin.state === 'success' ? '登录已自动更新。' : `${assistantName()}已连接，${renewalPolicy()}`;
  };

  const acceptAutoLogin = (snapshot) => {
    if (snapshot?.autoLogin && typeof snapshot.autoLogin === 'object') {
      const previouslyPaired = autoLogin?.paired;
      autoLogin = snapshot.autoLogin;
      if (autoLogin.paired && !previouslyPaired) {
        pairCode = '';
        pairExpiresAt = null;
      }
    }
  };

  const acceptUpdates = (snapshot, installResult = false) => {
    const next = snapshot?.updates;
    if (!next || typeof next !== 'object') return;
    const nextInstaller = next.installer;
    if (nextInstaller && typeof nextInstaller === 'object' && ['idle', 'installing', 'installed', 'error', 'unsupported'].includes(nextInstaller.state)) {
      if (installResult || (!installBusy && installer?.state !== 'installed'
        && !(installer?.state === 'installing' && nextInstaller.state === 'idle'))) {
        installer = nextInstaller;
      }
    }
    const nextCheckedAt = Date.parse(next.checkedAt);
    const previousCheckedAt = Date.parse(updates?.checkedAt);
    if (Number.isFinite(previousCheckedAt) && (Number.isFinite(nextCheckedAt) ? nextCheckedAt < previousCheckedAt : next.state === 'unchecked')) {
      return;
    }
    updates = next;
    updateActionError = '';
    if (next.state === 'available' && typeof next.latestVersion === 'string') {
      availableUpdate = next.latestVersion.slice(0, 80);
    } else if (next.state === 'current') {
      availableUpdate = null;
    }
  };

  const persist = () => {
    try { storage?.setItem(storageKey, JSON.stringify(preferences)); } catch { /* optional storage */ }
  };

  const moveFree = (x, y) => {
    const rect = host.getBoundingClientRect();
    const width = rect.width || 296;
    const height = rect.height || 40;
    const maxX = Math.max(8, win.innerWidth - width - 8);
    const maxY = Math.max(8, win.innerHeight - Math.min(height, win.innerHeight - 16) - 8);
    preferences.x = Math.max(8, Math.min(maxX, x));
    preferences.y = Math.max(8, Math.min(maxY, y));
    host.style.right = 'auto';
    host.style.bottom = 'auto';
    host.style.left = `${preferences.x}px`;
    host.style.top = `${preferences.y}px`;
    card.style.maxHeight = `${Math.max(180, win.innerHeight - 24)}px`;
  };

  const place = () => {
    if (disposed || drag) return;
    card.style.maxHeight = `${Math.max(180, win.innerHeight - 24)}px`;

    const originY = preferences.edgeY === 'top' ? 'top' : 'bottom';
    const originX = preferences.edgeX === 'left' ? 'left' : 'right';
    if (island) island.style.transformOrigin = `${originY} ${originX}`;

    // Native CSS corner docking guarantees zero jitter when Dynamic Island morphs size!
    if (preferences.edgeX === 'right') {
      host.style.left = 'auto';
      host.style.right = '16px';
    } else if (preferences.edgeX === 'left') {
      host.style.right = 'auto';
      host.style.left = '14px';
    } else if (preferences.x !== null) {
      const rect = host.getBoundingClientRect();
      const maxX = Math.max(8, win.innerWidth - (rect.width || 296) - 8);
      host.style.right = 'auto';
      host.style.left = `${Math.max(8, Math.min(maxX, preferences.x))}px`;
    } else {
      host.style.left = 'auto';
      host.style.right = '16px';
    }

    if (preferences.edgeY === 'bottom') {
      host.style.top = 'auto';
      host.style.bottom = '20px';
    } else if (preferences.edgeY === 'top') {
      host.style.bottom = 'auto';
      host.style.top = '14px';
    } else if (preferences.y !== null) {
      const rect = host.getBoundingClientRect();
      const maxY = Math.max(8, win.innerHeight - Math.min(rect.height || 40, win.innerHeight - 16) - 8);
      host.style.bottom = 'auto';
      host.style.top = `${Math.max(8, Math.min(maxY, preferences.y))}px`;
    } else {
      host.style.top = 'auto';
      host.style.bottom = '20px';
    }
  };

  const setStage = (nextStage, persistCollapse = false) => {
    if (disposed) return;
    if (stage === nextStage) {
      render();
      return;
    }
    const prevRect = island?.getBoundingClientRect?.();
    const prevRadius = stage === 'capsule' ? '20px' : '26px';
    stage = nextStage;
    preferences.collapsed = stage === 'capsule';
    if (persistCollapse) persist();
    render();

    if (prevRect && typeof island?.animate === 'function' && !win.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) {
      const nextRect = island.getBoundingClientRect();
      const nextRadius = stage === 'capsule' ? '20px' : '26px';
      if (prevRect.width > 0 && nextRect.width > 0
        && (Math.abs(prevRect.width - nextRect.width) > 2 || Math.abs(prevRect.height - nextRect.height) > 2)) {
        try { currentMorph?.cancel?.(); } catch { /* ignore finished animation */ }
        currentMorph = island.animate(
          [
            { width: `${prevRect.width}px`, height: `${prevRect.height}px`, borderRadius: prevRadius },
            { width: `${nextRect.width}px`, height: `${nextRect.height}px`, borderRadius: nextRadius },
          ],
          { duration: stage === 'capsule' ? 210 : 270, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
        );
      }
    }
  };

  const syncSettingsInputs = () => {
    element('low-balance').value = String(preferences.lowBalance);
    element('daily-budget').value = String(preferences.dailyBudget);
    if (element('theme-mode')) element('theme-mode').value = preferences.theme;
    put('settings-message', '');
  };

  const syncPinnedTabs = (isAuth) => {
    const navMap = [
      ['nav-usage', 'usage'],
      ['nav-auth', 'auth'],
      ['nav-prefs', 'prefs'],
    ];
    for (const [navId, tabKey] of navMap) {
      element(navId)?.setAttribute('aria-selected', String(pinnedTab === tabKey));
    }

    const showDetails = stage === 'pinned' && pinnedTab === 'usage';
    const showSettingsForm = stage === 'pinned' && (pinnedTab === 'auth' || pinnedTab === 'prefs');
    element('details').hidden = !showDetails;
    element('details-toggle').setAttribute('aria-expanded', String(showDetails));
    put('details-toggle', showDetails ? '收起明细' : '查看明细');

    element('settings').hidden = !showSettingsForm;
    element('settings-toggle').setAttribute('aria-expanded', String(stage === 'pinned' && pinnedTab === 'prefs'));

    const setPanelActive = (id, active) => {
      const panel = element(id);
      if (!panel) return;
      if (active) panel.removeAttribute('data-inactive');
      else panel.setAttribute('data-inactive', 'true');
    };

    setPanelActive('auto-login-section', pinnedTab === 'auth');
    setPanelActive('setup-panel', pinnedTab === 'auth' && Boolean(isAuth || !autoLogin));
    setPanelActive('panel-prefs', pinnedTab === 'prefs');
  };

  const render = () => {
    if (disposed) return;
    applyTheme();

    const points = report?.points || {};
    const usage = report?.usage?.range === range ? report.usage : null;
    const isAuth = Boolean(error && ['AUTH_MISSING', 'AUTH_EXPIRED', 'INVALID_CREDENTIALS'].includes(error.code));
    const remaining = points.planRemaining;
    const low = preferences.lowBalance > 0 && numeric(remaining) && remaining < preferences.lowBalance;
    const overBudget = preferences.dailyBudget > 0 && numeric(todayUsage?.pointsCost) && todayUsage.pointsCost >= preferences.dailyBudget;

    const alerts = [];
    if (low) alerts.push(`剩余积分低于 ${numberText(preferences.lowBalance, 3)}`);
    if (overBudget) alerts.push(`今日消耗已达预算 ${numberText(preferences.dailyBudget, 3)} 积分`);

    const health = (isAuth && !isAutoPending()) ? 'error' : (low || overBudget) ? 'low' : 'healthy';
    if (island) {
      island.setAttribute('data-stage', stage);
      island.setAttribute('data-health', health);
    }

    const isCapsule = stage === 'capsule';
    pill.hidden = !isCapsule;
    card.hidden = isCapsule;

    put('balance-label', points.source === 'account' ? '账户总积分' : '套餐本周期剩余');
    put('balance', numberText(remaining, 3));

    if (isAuth && !numeric(remaining)) {
      put('pill-value', ['waiting_for_captcha', 'waiting_for_sms'].includes(autoLogin?.state) ? '验证码' : isAutoPending() ? '登录中' : '待登录');
      if (element('pill-unit')) element('pill-unit').hidden = true;
    } else {
      put('pill-value', numberText(remaining, 1));
      if (element('pill-unit')) element('pill-unit').hidden = false;
    }

    const installationState = installBusy ? 'installing' : installer?.state;
    const installationDone = installationState === 'installed';
    const updateTitle = installationDone
      ? '新版已安装，重启 DSH 生效'
      : availableUpdate
        ? `发现新版本 v${availableUpdate}，展开查看更新`
        : '';

    pill.setAttribute(
      'aria-label',
      `同济 AI ${points.source === 'account' ? '账户总积分' : '套餐剩余'} ${numberText(remaining, 3)} 积分${alerts.length ? `；${alerts.join('；')}` : ''}${updateTitle ? `；${updateTitle}` : ''}；回车展开，方向键移动`,
    );
    pill.title = [alerts.join('；'), updateTitle].filter(Boolean).join('；');

    element('pill-update').hidden = !availableUpdate && !installationDone;
    put('pill-update', installationDone ? '重启' : '新');
    element('pill-update').title = updateTitle;
    element('pill-update').setAttribute('aria-label', updateTitle || '');

    element('update-notice').hidden = !availableUpdate && !installationDone && installationState !== 'installing';
    put(
      'update-notice-text',
      installationDone
        ? '新版已安装，重启 DSH 生效'
        : installationState === 'installing'
          ? '正在下载并安装更新…'
          : availableUpdate
            ? `发现新版本 v${availableUpdate}`
            : '',
    );

    put(
      'plan',
      report?.plan?.name
        || (report
          ? points.source === 'account'
            ? '当前无活动套餐'
            : '套餐信息未提供'
          : error
            ? '等待连接'
            : '正在连接平台…'),
    );

    const percentage = numeric(points.remainingPercentage) ? Math.max(0, Math.min(100, points.remainingPercentage)) : null;
    element('progress').hidden = percentage === null;
    element('progress').classList.toggle('low', low);
    if (percentage !== null) element('progress').setAttribute('aria-valuenow', String(percentage));
    else element('progress').removeAttribute('aria-valuenow');
    element('progress-fill').style.width = `${percentage ?? 0}%`;

    const ringFill = element('pill-ring-fill');
    if (ringFill) {
      const circumference = 57.8;
      const ringRatio = percentage !== null ? percentage / 100 : (numeric(remaining) && remaining > 0 ? 1 : 0);
      ringFill.style.strokeDashoffset = String(circumference * (1 - Math.max(0, Math.min(1, ringRatio))));
    }
    element('pill-core-dot')?.classList.toggle('busy', Boolean(loading || isAutoPending()));

    put('remaining-percentage', percentage === null ? (points.source === 'account' ? '账户余额' : '比例未知') : `剩余 ${numberText(percentage, 1)}%`);
    put('reset-short', points.resetAt ? `${dateText(points.resetAt, true)} 重置` : '重置日期未提供');

    put('today-cost', numberText(todayUsage?.pointsCost, 3));
    put('today-label', todayError ? (todayUsage ? '今日已用 · 上次统计' : '今日已用 · 暂不可用') : '今日已用 · 平台统计');

    const budgetMeter = element('budget-meter');
    const budgetMeterFill = element('budget-meter-fill');
    if (budgetMeter && budgetMeterFill) {
      const showBudget = preferences.dailyBudget > 0 && numeric(todayUsage?.pointsCost);
      budgetMeter.hidden = !showBudget;
      budgetMeter.classList.toggle('over', overBudget);
      if (showBudget) {
        const pct = Math.min(100, Math.max(0, (todayUsage.pointsCost / preferences.dailyBudget) * 100));
        budgetMeterFill.style.width = `${pct}%`;
      }
    }

    put('account-total', numberText(points.totalAvailable, 3));
    put('period-usage', `${numberText(points.planPeriodUsed, 3)} / ${numberText(points.planIncluded, 3)}`);
    put('reset-full', dateText(points.resetAt));

    for (const [segId, segRange] of [['range-today', 'today'], ['range-yesterday', 'yesterday'], ['range-7d', '7d']]) {
      element(segId)?.setAttribute('aria-selected', String(range === segRange));
    }
    if (element('range')) element('range').value = range;

    const tokenComp = element('token-comp');
    if (tokenComp) {
      const hasParts = numeric(usage?.inputTokens) && numeric(usage?.cachedInputTokens) && numeric(usage?.outputTokens)
        && (usage.inputTokens + usage.cachedInputTokens + usage.outputTokens) > 0;
      tokenComp.hidden = !hasParts;
      if (hasParts) {
        const sumParts = usage.inputTokens + usage.cachedInputTokens + usage.outputTokens;
        element('bar-in').style.width = `${(usage.inputTokens / sumParts) * 100}%`;
        element('bar-cache').style.width = `${(usage.cachedInputTokens / sumParts) * 100}%`;
        element('bar-out').style.width = `${(usage.outputTokens / sumParts) * 100}%`;
        const hitRate = numeric(usage.cacheHitRate)
          ? usage.cacheHitRate
          : (usage.inputTokens + usage.cachedInputTokens) > 0
            ? (usage.cachedInputTokens / (usage.inputTokens + usage.cachedInputTokens)) * 100
            : null;
        const hitBadge = element('cache-hit-rate');
        if (hitBadge) {
          hitBadge.hidden = hitRate === null;
          if (hitRate !== null) hitBadge.textContent = `缓存命中 ${numberText(hitRate, 1)}%`;
        }
      }
    }

    put('range-cost', numberText(usage?.pointsCost, 3));
    put('tokens-total', numberText(usage?.totalTokens, 0));
    put('tokens-io', `${numberText(usage?.inputTokens, 0)} / ${numberText(usage?.outputTokens, 0)}`);
    put('tokens-cached', numberText(usage?.cachedInputTokens, 0));
    put('calls', numberText(usage?.calls, 0));

    const models = element('models');
    models.replaceChildren();
    const modelEntries = (Array.isArray(usage?.byModel) ? usage.byModel : []).slice(0, 8);
    const maxModelCost = modelEntries.reduce((max, item) => (numeric(item.pointsCost) && item.pointsCost > max ? item.pointsCost : max), 0);
    for (const model of modelEntries) {
      const row = doc.createElement('li');
      const top = doc.createElement('div');
      top.setAttribute('class', 'model-top');
      const name = doc.createElement('span');
      name.setAttribute('class', 'model-name');
      const cost = doc.createElement('span');
      cost.setAttribute('class', 'model-cost');
      name.textContent = String(model.model || model.name || '未命名模型');
      cost.textContent = `${numberText(model.pointsCost, 3)} 积分`;
      top.append(name, cost);
      row.append(top);

      if (numeric(model.calls) || numeric(model.totalTokens)) {
        const meta = doc.createElement('div');
        meta.setAttribute('class', 'model-meta');
        const callsSpan = doc.createElement('span');
        callsSpan.textContent = numeric(model.calls) ? `${numberText(model.calls, 0)} 次调用` : '';
        const tokSpan = doc.createElement('span');
        tokSpan.textContent = numeric(model.totalTokens) ? `${compactTokenText(model.totalTokens)} Token` : '';
        meta.append(callsSpan, tokSpan);
        row.append(meta);
      }

      if (maxModelCost > 0 && numeric(model.pointsCost)) {
        const bar = doc.createElement('div');
        bar.setAttribute('class', 'model-bar');
        const fill = doc.createElement('span');
        fill.style.width = `${Math.min(100, Math.max(4, (model.pointsCost / maxModelCost) * 100))}%`;
        bar.append(fill);
        row.append(bar);
      }
      models.append(row);
    }

    const warningMessages = (Array.isArray(report?.warnings) ? report.warnings : [])
      .map((warningItem) => (typeof warningItem === 'string' ? warningItem : warningItem?.message))
      .filter(Boolean);
    if (todayError) {
      warningMessages.push(todayUsage ? '今日统计更新失败，今日已用为上次成功查询值。' : '今日统计暂不可用。');
    }
    element('warnings').hidden = warningMessages.length === 0;
    put('warnings', warningMessages.join('；'));

    const notice = element('notice');
    const message = (isAuth && autoLogin ? autoMessage() : error?.message)
      || (todayError && !todayUsage ? '今日统计暂不可用，余额已单独更新。' : alerts.join('；'));
    notice.hidden = !message;
    notice.classList.toggle('error', Boolean(isAuth && !isAutoPending()));
    notice.classList.toggle('info', Boolean(isAuth && isAutoPending()));
    if (notice.textContent !== message) notice.textContent = message;

    element('pill-alert').hidden = !(error || low || overBudget || warningMessages.length);
    element('status-dot').classList.toggle('stale', Boolean(error || warningMessages.length));
    element('status-dot').classList.toggle('busy', Boolean(loading || isAutoPending()));
    element('refresh').classList.toggle('spinning', loading);

    const statusLine = loading
      ? '正在刷新…'
      : isAutoPending()
        ? '正在更新登录…'
        : error
          ? report
            ? `更新失败 · 上次 ${dateText(report.queriedAt)}`
            : '尚未成功更新'
          : report
            ? `更新于 ${dateText(report.queriedAt)} · ${refreshSeconds}秒刷新`
            : '等待首次更新';

    const peekRefreshLine = loading
      ? '正在刷新额度…'
      : isAutoPending()
        ? '正在自动更新登录…'
        : error
          ? report
            ? `刷新失败 · 最新刷新 ${refreshTimeText(report.queriedAt)}`
            : '尚未成功刷新'
          : report
            ? `最新刷新 ${refreshTimeText(report.queriedAt)} · ${refreshSeconds}秒自动同步`
            : '等待首次刷新';

    put('status', statusLine);
    element('status').title = report?.queriedAt ? `平台数据查询时间：${dateText(report.queriedAt)}（北京时间）` : '';
    put('peek-refresh-time', peekRefreshLine);
    if (element('peek-refresh-time')) {
      element('peek-refresh-time').title = report?.queriedAt ? `平台数据查询时间：${refreshTimeText(report.queriedAt)}（北京时间）` : '';
    }
    put('peek-status-hint', numeric(todayUsage?.calls) ? `今日 ${numberText(todayUsage.calls, 0)} 次调用 ›` : '移开自动收起 ›');

    for (const id of ['refresh', 'refresh-quota']) {
      element(id).disabled = loading;
      element(id).setAttribute('aria-busy', String(loading));
    }
    put('refresh-quota', loading ? '刷新中…' : '刷新额度');

    element('setup').hidden = !isAuth;
    put('setup-message', autoLogin ? autoMessage() : '请在同济 AI 平台重新登录，再使用本机终端导入凭据。');
    element('setup-auto-settings').hidden = !autoLogin;
    element('manual-toggle').hidden = !autoLogin;
    element('manual-toggle').setAttribute('aria-expanded', String(manualSetupOpen));
    element('manual-setup').hidden = Boolean(autoLogin && !manualSetupOpen);
    put('setup-command', setupCommand || '请在插件目录执行：node scripts/auth.mjs set-token');

    element('auto-login-section').hidden = !autoLogin;
    syncPinnedTabs(isAuth);

    const directEnabled = autoLogin?.directLogin?.enabled === true;
    const directAvailable = autoLogin?.directLogin?.available === true;
    put('auto-state', autoMessage());
    put('extension-summary', directEnabled ? '终端管理与备用浏览器助手' : '首次配对说明与扩展目录');
    const cliGuide = element('direct-cli-guide');
    if (cliGuide) {
      cliGuide.hidden = !directEnabled;
      put('direct-cli-guide', directEnabled ? '终端管理：node scripts/auth.mjs set-school-login / login / status' : '');
    }
    put(
      'extension-guide',
      directEnabled
        ? '如遇暂不支持的二次认证（如人脸/扫码），可选配备用浏览器助手（Edge / Chrome 加载 browser-extension 目录）。'
        : `首次使用：在 Edge 的 edge://extensions 或 Chrome 的 chrome://extensions 开启开发者模式，加载同一个 browser-extension 文件夹，再打开助手输入连接码。${renewalPolicy()}`,
    );
    put(
      'auto-expiry',
      directAvailable
        ? (autoLogin?.expiresAt ? `令牌到期：${dateText(autoLogin.expiresAt)}` : '令牌到期时间待查询')
        : (autoLogin?.expiresAt ? `当前登录到期：${dateText(autoLogin.expiresAt)}（北京时间）` : '当前登录到期时间待查询'),
    );
    if (element('auto-last-renewal')) element('auto-last-renewal').hidden = !autoLogin?.lastRenewedAt;
    put(
      'auto-last-renewal',
      autoLogin?.lastRenewedAt
        ? `${directAvailable ? '上次续期' : '上次自动更新'}：${dateText(autoLogin.lastRenewedAt)}`
        : '',
    );
    put('auto-school-login', schoolLoginMessage());
    const directFacts = element('auto-direct-facts');
    if (directFacts) {
      directFacts.hidden = !directAvailable;
      if (directAvailable) {
        const parts = [autoLogin.directLogin.hasSessionCookies ? 'IAM 会话已缓存' : '首次直连后自动缓存'];
        if (autoLogin.directLogin.lastMethod === 'iam_cookie') parts.push('上次：IAM 静默续期');
        else if (autoLogin.directLogin.lastMethod === 'iam_password') parts.push('上次：IAM 直连登录');
        else if (autoLogin.directLogin.lastMethod === 'browser') parts.push('上次：浏览器助手');
        put('auto-direct-facts', `会话：${parts.join(' · ')}`);
      } else {
        put('auto-direct-facts', '');
      }
    }
    element('auto-pair').hidden = directAvailable;
    element('auto-toggle').classList.toggle('full', directAvailable);
    put('auto-pair', autoLogin?.paired ? '重新连接助手' : '连接浏览器助手');
    if (element('auto-pair-fallback')) {
      element('auto-pair-fallback').hidden = !directAvailable;
      element('auto-pair-fallback').disabled = autoBusy || loading;
      put('auto-pair-fallback', autoLogin?.paired ? '重连备用浏览器助手' : '连接备用浏览器助手');
    }
    put('auto-toggle', autoLogin?.enabled ? '停用自动更新' : '启用自动更新');

    for (const id of ['auto-pair', 'auto-toggle']) element(id).disabled = autoBusy || loading;
    const passwordRejectedOnly = Boolean(
      isPausedLogin()
      && autoLogin?.schoolLogin?.pauseReason === 'password_rejected'
      && !autoLogin?.paired,
    );
    element('auto-renew').disabled = autoBusy || loading || !autoLogin?.enabled || (!autoLogin?.paired && !directAvailable) || isAutoPending() || passwordRejectedOnly;
    element('copy-extension-path').disabled = !autoLogin?.extensionPath;

    if (pairExpiresAt && new Date(pairExpiresAt).getTime() <= Date.now()) {
      pairCode = '';
      pairExpiresAt = null;
    }
    element('pairing').hidden = !pairCode;
    put('pair-code', pairCode);
    put('pair-expiry', pairExpiresAt ? `${dateText(pairExpiresAt)} 前有效；在浏览器助手中点击“连接”。` : '在浏览器助手中点击“连接”。');

    const challenge = autoLogin?.challenge;
    const showCaptcha = Boolean(challenge && challenge.kind === 'image' && validCaptchaImage(challenge.image));
    const showSms = Boolean(challenge && challenge.kind === 'sms' && Array.isArray(challenge.methods) && challenge.methods.length > 0);
    const captchaPanel = element('captcha-panel');
    if (captchaPanel) captchaPanel.hidden = !showCaptcha;
    const captchaImg = element('captcha-image');
    const captchaInput = element('captcha-code');
    if (showCaptcha) {
      put('captcha-prompt', typeof challenge.prompt === 'string' && challenge.prompt ? challenge.prompt.slice(0, 200) : '同济统一认证需要图形验证码：');
      if (captchaImg) {
        captchaImg.src = challenge.image;
        captchaImg.setAttribute('src', challenge.image);
      }
      if (challenge.id !== activeChallengeId) {
        activeChallengeId = typeof challenge.id === 'string' ? challenge.id : null;
        if (captchaInput) captchaInput.value = '';
      }
      for (const id of ['captcha-submit', 'captcha-refresh', 'captcha-cancel']) {
        if (element(id)) element(id).disabled = autoBusy || loading;
      }
    } else {
      if (captchaInput) captchaInput.value = '';
      if (captchaImg) {
        captchaImg.src = '';
        captchaImg.removeAttribute?.('src');
      }
    }

    const smsPanel = element('sms-panel');
    if (smsPanel) smsPanel.hidden = !showSms;
    const smsMethod = element('sms-method');
    const smsCodeInput = element('sms-code');
    const smsStatusEl = element('sms-status');
    win.clearTimeout(smsCooldownTimer);
    smsCooldownTimer = undefined;
    if (showSms) {
      put('sms-prompt', typeof challenge.prompt === 'string' && challenge.prompt ? challenge.prompt.slice(0, 200) : '同济统一认证需要二次验证：');
      if (challenge.id !== activeChallengeId) {
        activeChallengeId = typeof challenge.id === 'string' ? challenge.id : null;
        if (smsCodeInput) smsCodeInput.value = '';
        if (smsMethod) {
          const options = challenge.methods.map((item) => {
            const opt = doc.createElement('option');
            opt.value = String(item.type || '');
            opt.textContent = item.target ? `${item.label || item.type}（${item.target}）` : String(item.label || item.type || '');
            return opt;
          });
          smsMethod.replaceChildren(...options);
          smsMethod.value = typeof challenge.selectedMethod === 'string' && challenge.methods.some(item => item.type === challenge.selectedMethod)
            ? challenge.selectedMethod
            : String(challenge.methods[0].type || '');
        }
      }
      const chosenMethod = String(smsMethod?.value || challenge.selectedMethod || challenge.methods[0]?.type || '');
      const resendMs = typeof challenge.resendAvailableAt === 'string' ? Date.parse(challenge.resendAvailableAt) : NaN;
      const remainMs = Number.isFinite(resendMs) ? resendMs - Date.now() : 0;
      const cooling = remainMs > 0 && challenge.sentMethod === chosenMethod;
      if (cooling) {
        smsCooldownTimer = win.setTimeout(() => {
          smsCooldownTimer = undefined;
          if (!disposed) render();
        }, Math.min(remainMs + 50, 120000));
      }
      const statusText = typeof challenge.statusMessage === 'string' ? challenge.statusMessage.slice(0, 200) : '';
      if (smsStatusEl) {
        smsStatusEl.hidden = !statusText;
        put('sms-status', statusText);
      }
      if (element('sms-method')) element('sms-method').disabled = autoBusy || loading;
      if (element('sms-send')) {
        element('sms-send').disabled = autoBusy || loading || cooling;
        put('sms-send', cooling ? '稍后再发' : challenge.sentMethod === chosenMethod ? '重新发送' : '发送验证码');
      }
      for (const id of ['sms-submit', 'sms-cancel']) {
        if (element(id)) element(id).disabled = autoBusy || loading;
      }
    } else {
      if (smsCodeInput) smsCodeInput.value = '';
      if (smsMethod) {
        smsMethod.replaceChildren();
        smsMethod.value = '';
      }
      if (smsStatusEl) {
        smsStatusEl.hidden = true;
        put('sms-status', '');
      }
    }
    if (!showCaptcha && !showSms) {
      activeChallengeId = null;
    }
    put('auto-action-message', autoActionMessage);

    put('update-current', typeof updates?.currentVersion === 'string' ? `当前版本 v${updates.currentVersion.slice(0, 80)}` : '当前版本待查询');
    const updateState = updateBusy ? 'checking' : updateActionError ? 'error' : updates?.state;
    put(
      'update-status',
      installationDone
        ? '新版已安装，重启 DSH 生效'
        : installationState === 'installing'
          ? '正在下载并安装更新…'
          : installActionError || installationState === 'error'
            ? '安装更新失败'
            : updateState === 'checking'
              ? '正在检查更新…'
              : updateState === 'error'
                ? '检查更新失败'
                : updateState === 'available'
                  ? `发现新版本 v${String(updates.latestVersion || '').slice(0, 80)}`
                  : updateState === 'current'
                    ? '已是最新版本'
                    : '尚未检查更新',
    );
    put('update-checked-at', updates?.checkedAt ? `上次检查：${dateText(updates.checkedAt)}（北京时间）` : '尚无检查记录');

    const updateError = installActionError
      || (installationState === 'error'
        ? typeof installer?.message === 'string'
          ? installer.message.slice(0, 500)
          : '安装更新失败，请稍后重试。'
        : '')
      || updateActionError
      || (typeof updates?.error === 'string' ? updates.error.slice(0, 500) : '')
      || (updates?.state === 'error' ? '暂时无法检查更新，请稍后重试。' : '');

    element('update-error').hidden = !updateError;
    put('update-error', updateError);
    element('check-update').disabled = updateBusy || installBusy || installationState === 'installing';
    element('check-update').setAttribute('aria-busy', String(updateBusy));
    put('check-update', updateBusy ? '正在检查…' : '检查更新');

    const supportsInstall = installer?.canInstall !== false && installationState !== 'unsupported';
    for (const id of ['install-update', 'install-update-notice']) {
      element(id).hidden = !installationDone && installationState !== 'installing' && (!availableUpdate || !supportsInstall);
      element(id).disabled = updateBusy || installBusy || installationState === 'installing' || installationDone || !supportsInstall;
      element(id).setAttribute('aria-busy', String(installBusy || installationState === 'installing'));
      put(id, installationDone ? '已安装，重启 DSH 生效' : installationState === 'installing' ? '正在安装…' : '下载并安装更新');
    }

    let installationMessage = installationDone
      ? (directAvailable ? '请完全退出并重新打开 DSH 生效。' : '请完全退出并重新打开 DSH。浏览器助手如有更新，需在扩展管理页重新加载。')
      : installBusy
        ? '正在从 GitHub 下载并安装，请稍候。'
        : typeof installer?.message === 'string'
          ? installer.message.slice(0, 500)
          : '';
    if (!installationDone && installer?.restartRequired === true) {
      installationMessage += ' 本机文件可能已经变化，请完全退出并重新打开 DSH 后核对版本；若仍异常，请使用“手动下载”。';
    }
    for (const id of ['install-status', 'install-notice-status']) {
      element(id).hidden = !installationMessage;
      put(id, installationMessage);
    }
    put(
      'install-help',
      !supportsInstall
        ? '当前无法一键安装，请使用“手动下载”获取 GitHub Release 安装包。'
        : '点击后下载并安装新版，完成后重启 DSH 生效。',
    );

    place();
  };

  const schedule = () => {
    win.clearTimeout(timer);
    if (!disposed && !doc.hidden) {
      const fastPoll = isAutoPending() || installBusy || installer?.state === 'installing';
      timer = win.setTimeout(() => refresh(false), fastPoll ? 5000 : refreshSeconds * 1000);
    }
  };

  const accept = (snapshot, expectedRange, updateReport = true) => {
    if (!snapshot || typeof snapshot !== 'object') throw new Error('invalid snapshot');
    if (typeof snapshot.setupCommand === 'string') setupCommand = snapshot.setupCommand;
    acceptAutoLogin(snapshot);
    acceptUpdates(snapshot);
    if (numeric(snapshot.refreshInterval)) refreshSeconds = Math.max(30, Math.min(3600, snapshot.refreshInterval));

    if (snapshot.error && ['AUTH_MISSING', 'AUTH_EXPIRED', 'INVALID_CREDENTIALS'].includes(snapshot.error.code)) {
      report = null;
      todayUsage = null;
      todayError = snapshot.error;
      error = snapshot.error;
      return snapshot;
    }

    if (expectedRange === 'today') {
      if (snapshot.report) {
        todayUsage = snapshot.report.usage?.range === 'today' ? snapshot.report.usage : null;
        todayError = snapshot.error || (todayUsage ? null : { code: 'STATS_UNAVAILABLE', message: '今日统计暂不可用。' });
      } else {
        todayError = snapshot.error || null;
      }
    }

    if (updateReport && expectedRange === range) {
      if (snapshot.report) report = snapshot.report;
      error = snapshot.error || null;
    }
    return snapshot;
  };

  async function refresh(force = false) {
    if (disposed || doc.hidden) return;
    if (loading) {
      if (force) rangeNeedsRefresh = true;
      return;
    }
    win.clearTimeout(timer);
    const requestedRange = range;
    loading = true;
    render();
    try {
      if (requestedRange !== 'today') {
        const daily = accept(await call('status', { range: 'today', force }), 'today', false);
        if (disposed) return;
        if (daily.error && ['AUTH_MISSING', 'AUTH_EXPIRED', 'INVALID_CREDENTIALS'].includes(daily.error.code)) {
          error = daily.error;
          return;
        }
      }
      const snapshot = await call('status', { range: requestedRange, force });
      if (!disposed) accept(snapshot, requestedRange);
    } catch {
      if (!disposed) error = { code: 'BRIDGE_ERROR', message: '暂时无法连接 DSH，稍后将自动重试。' };
    } finally {
      loading = false;
      if (!disposed) {
        render();
        if (rangeNeedsRefresh || requestedRange !== range) {
          rangeNeedsRefresh = false;
          timer = win.setTimeout(() => refresh(false), 0);
        } else {
          schedule();
        }
      }
    }
  }

  async function requestAutoLogin(action, extraPayload = {}) {
    if (disposed || autoBusy || loading || !autoLogin) return;
    autoBusy = true;
    autoActionMessage = '';
    win.clearTimeout(timer);
    render();
    let skipRefresh = ['pair', 'refresh-captcha', 'cancel-captcha', 'send-sms', 'cancel-sms'].includes(action);
    try {
      const hasExtra = extraPayload && Object.keys(extraPayload).length > 0;
      const snapshot = await call('auto-login', hasExtra ? { action, ...extraPayload } : { action });
      if (disposed) return;
      acceptAutoLogin(snapshot);
      if (action === 'pair' && /^\d{8}$/.test(String(snapshot?.pairCode || ''))) {
        pairCode = String(snapshot.pairCode);
        pairExpiresAt = typeof snapshot.pairExpiresAt === 'string' ? snapshot.pairExpiresAt : null;
        put('copy-pair-code', '复制连接码');
      }
      if (action === 'renew' && ['waiting_for_captcha', 'waiting_for_sms'].includes(snapshot?.autoLogin?.state)) skipRefresh = true;
      if (['submit-captcha', 'submit-sms'].includes(action) && snapshot?.ok === false) skipRefresh = true;
      if (snapshot?.error) {
        autoActionMessage = typeof snapshot.error?.message === 'string' && snapshot.error.message
          ? snapshot.error.message.slice(0, 200)
          : '自动登录操作未完成，请稍后重试。';
      }
    } catch (err) {
      if (['submit-captcha', 'submit-sms'].includes(action)) skipRefresh = true;
      if (!disposed) {
        autoActionMessage = ['submit-captcha', 'refresh-captcha', 'cancel-captcha', 'send-sms', 'submit-sms', 'cancel-sms'].includes(action)
          && typeof err?.message === 'string' && err.message
          ? err.message.slice(0, 200)
          : '暂时无法连接自动登录助手，请稍后重试。';
      }
    } finally {
      autoBusy = false;
      if (!disposed) {
        render();
        if (skipRefresh) schedule();
        else await refresh(true);
      }
    }
  }

  async function checkUpdates() {
    if (disposed || updateBusy || installBusy || installer?.state === 'installing') return;
    updateBusy = true;
    updateActionError = '';
    render();
    try {
      const snapshot = await call('check-update');
      if (disposed) return;
      if (!snapshot?.updates || typeof snapshot.updates !== 'object') throw new Error('invalid update status');
      acceptUpdates(snapshot);
    } catch {
      if (!disposed) updateActionError = '暂时无法检查更新，请稍后重试。';
    } finally {
      updateBusy = false;
      if (!disposed) render();
    }
  }

  async function installUpdate() {
    if (disposed || installBusy || updateBusy || !availableUpdate || installer?.canInstall === false
      || ['installed', 'installing', 'unsupported'].includes(installer?.state)) {
      return;
    }
    installBusy = true;
    installActionError = '';
    render();
    schedule();
    try {
      const snapshot = await call('install-update');
      if (disposed) return;
      if (!snapshot?.updates?.installer || typeof snapshot.updates.installer !== 'object'
        || !['idle', 'installing', 'installed', 'error', 'unsupported'].includes(snapshot.updates.installer.state)) {
        throw new Error('invalid install status');
      }
      acceptUpdates(snapshot, true);
    } catch (err) {
      if (!disposed) {
        installActionError = ['NO_RELEASE', 'INVALID_RELEASE', 'RELEASE_NETWORK'].includes(err?.code) && typeof err.message === 'string'
          ? err.message.slice(0, 500)
          : '暂时无法安装更新，请稍后重试，或使用“手动下载”。';
      }
    } finally {
      installBusy = false;
      if (!disposed) {
        render();
        schedule();
      }
    }
  }

  const openPinned = (preferredTab) => {
    win.clearTimeout(hoverTimer);
    const isAuth = Boolean(error && ['AUTH_MISSING', 'AUTH_EXPIRED', 'INVALID_CREDENTIALS'].includes(error.code));
    if (preferredTab) pinnedTab = preferredTab;
    else if (isAuth || ['waiting_for_captcha', 'waiting_for_sms'].includes(autoLogin?.state)) pinnedTab = 'auth';
    syncSettingsInputs();
    setStage('pinned', true);
  };

  const closeToCapsule = () => {
    win.clearTimeout(hoverTimer);
    setStage('capsule', true);
    pill.focus();
  };

  // Hover-to-Peek ("悬停即看，移开即收")
  listen(island, 'mouseenter', () => {
    win.clearTimeout(hoverTimer);
    if (stage === 'capsule' && !drag && !dragged) {
      hoverTimer = win.setTimeout(() => {
        hoverTimer = undefined;
        if (!disposed && stage === 'capsule' && !drag && !dragged) setStage('peek');
      }, 35);
    }
  });

  listen(island, 'mouseleave', () => {
    win.clearTimeout(hoverTimer);
    if (stage === 'peek' && !drag) {
      hoverTimer = win.setTimeout(() => {
        hoverTimer = undefined;
        if (!disposed && stage === 'peek' && !drag) setStage('capsule');
      }, 160);
    }
  });

  // Click capsule or Peek card -> lock Pinned open
  listen(element('expand'), 'click', () => { if (!dragged) openPinned(); });
  listen(pill, 'click', (event) => {
    if (event.target !== element('expand') && !dragged) openPinned();
  });
  listen(element('peek-pin'), 'click', () => openPinned());
  listen(element('hero-body'), 'click', (event) => {
    if (stage === 'peek' && !dragged && !event.target?.closest?.('button,a,input,select')) {
      openPinned();
    }
  });

  // Dismiss Pinned mode when clicking outside on host page or pressing Escape
  listen(doc, 'pointerdown', (event) => {
    if (stage !== 'pinned' || drag) return;
    const inside = event.target === host || event.composedPath?.().includes?.(host);
    if (!inside) setStage('capsule', true);
  });

  listen(doc, 'keydown', (event) => {
    if (event.key === 'Escape' && stage !== 'capsule') closeToCapsule();
  });

  const refreshQuota = () => { if (!loading) void refresh(true); };
  listen(element('refresh'), 'click', refreshQuota);
  listen(element('refresh-quota'), 'click', refreshQuota);
  listen(element('collapse'), 'click', closeToCapsule);

  // Flat 3-Tab Switcher
  for (const [navId, tabKey] of [['nav-usage', 'usage'], ['nav-auth', 'auth'], ['nav-prefs', 'prefs']]) {
    listen(element(navId), 'click', () => openPinned(tabKey));
  }

  // Compatibility / Keyboard action toggles
  listen(element('details-toggle'), 'click', () => {
    if (stage === 'pinned' && pinnedTab === 'usage') setStage('peek');
    else openPinned('usage');
  });

  listen(element('settings-toggle'), 'click', () => {
    if (stage === 'pinned' && pinnedTab === 'prefs') setStage('peek');
    else openPinned('prefs');
  });

  listen(element('setup-auto-settings'), 'click', () => openPinned('auth'));

  // Theme switches (1-click header flip + pill buttons + select)
  const selectTheme = (mode) => {
    if (!['dark', 'light', 'auto'].includes(mode)) return;
    preferences.theme = mode;
    persist();
    render();
  };

  listen(element('theme-quick-toggle'), 'click', () => {
    selectTheme(resolveEffectiveTheme() === 'dark' ? 'light' : 'dark');
  });

  for (const [btnId, mode] of [['theme-dark', 'dark'], ['theme-light', 'light'], ['theme-auto', 'auto']]) {
    listen(element(btnId), 'click', () => selectTheme(mode));
  }

  listen(element('theme-mode'), 'change', () => selectTheme(element('theme-mode').value));

  // Range pills & hidden select
  const selectRange = (nextRange) => {
    if (!['today', 'yesterday', '7d'].includes(nextRange) || nextRange === range) return;
    range = nextRange;
    if (element('range')) element('range').value = nextRange;
    render();
    void refresh(true);
  };

  for (const [segId, segRange] of [['range-today', 'today'], ['range-yesterday', 'yesterday'], ['range-7d', '7d']]) {
    listen(element(segId), 'click', () => selectRange(segRange));
  }

  listen(element('range'), 'change', () => {
    range = element('range').value;
    render();
    void refresh(true);
  });

  listen(element('manual-toggle'), 'click', () => {
    manualSetupOpen = !manualSetupOpen;
    render();
  });

  listen(element('auto-pair'), 'click', () => requestAutoLogin('pair'));
  listen(element('auto-pair-fallback'), 'click', () => requestAutoLogin('pair'));
  listen(element('auto-renew'), 'click', () => requestAutoLogin('renew'));
  listen(element('auto-toggle'), 'click', () => requestAutoLogin(autoLogin?.enabled ? 'disable' : 'enable'));
  const submitCaptchaCode = () => {
    if (!activeChallengeId) return;
    const code = String(element('captcha-code')?.value || '').trim();
    if (!/^[A-Za-z0-9]{1,16}$/.test(code)) {
      autoActionMessage = '请输入有效的图形验证码（仅字母或数字）。';
      render();
      return;
    }
    void requestAutoLogin('submit-captcha', { challengeId: activeChallengeId, code });
  };
  listen(element('captcha-submit'), 'click', submitCaptchaCode);
  listen(element('captcha-code'), 'keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation?.();
      submitCaptchaCode();
    }
  });
  listen(element('captcha-refresh'), 'click', () => {
    if (activeChallengeId) void requestAutoLogin('refresh-captcha', { challengeId: activeChallengeId });
  });
  listen(element('captcha-cancel'), 'click', () => {
    void requestAutoLogin('cancel-captcha');
  });
  listen(element('sms-method'), 'change', () => {
    render();
  });
  listen(element('sms-send'), 'click', () => {
    if (!activeChallengeId) return;
    const method = String(element('sms-method')?.value || '').trim();
    void requestAutoLogin('send-sms', { challengeId: activeChallengeId, method });
  });
  const submitSmsCode = () => {
    if (!activeChallengeId) return;
    const method = String(element('sms-method')?.value || '').trim();
    const code = String(element('sms-code')?.value || '').trim();
    if (!/^[0-9]{1,8}$/.test(code)) {
      autoActionMessage = '请输入有效的短信或邮箱验证码（仅数字）。';
      render();
      return;
    }
    void requestAutoLogin('submit-sms', { challengeId: activeChallengeId, method, code });
  };
  listen(element('sms-submit'), 'click', submitSmsCode);
  listen(element('sms-code'), 'keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation?.();
      submitSmsCode();
    }
  });
  listen(element('sms-cancel'), 'click', () => {
    void requestAutoLogin('cancel-sms');
  });
  listen(element('check-update'), 'click', checkUpdates);
  listen(element('install-update'), 'click', installUpdate);
  listen(element('install-update-notice'), 'click', installUpdate);

  listen(element('copy-pair-code'), 'click', async () => {
    if (!pairCode) return;
    try {
      await win.navigator.clipboard.writeText(pairCode);
      if (!disposed) put('copy-pair-code', '已复制');
    } catch {
      if (!disposed) put('copy-pair-code', '请手动选中连接码复制');
    }
  });

  listen(element('copy-extension-path'), 'click', async () => {
    if (!autoLogin?.extensionPath) return;
    try {
      await win.navigator.clipboard.writeText(autoLogin.extensionPath);
      if (!disposed) put('copy-extension-path', '助手文件夹路径已复制');
    } catch {
      if (!disposed) {
        autoActionMessage = `助手文件夹：${autoLogin.extensionPath}`;
        render();
      }
    }
  });

  listen(element('settings'), 'submit', (event) => {
    event.preventDefault();
    const lowBalance = Number(element('low-balance').value);
    const dailyBudget = Number(element('daily-budget').value);
    if (![lowBalance, dailyBudget].every((value) => Number.isFinite(value) && value >= 0 && value <= 1e9)) {
      put('settings-message', '请输入 0 至 10 亿之间的有效数字。');
      return;
    }
    preferences.lowBalance = lowBalance;
    preferences.dailyBudget = dailyBudget;
    const mode = element('theme-mode')?.value;
    if (['dark', 'light', 'auto'].includes(mode)) preferences.theme = mode;
    persist();
    put('settings-message', '');
    render();
  });

  listen(element('reset-position'), 'click', () => {
    preferences.edgeX = 'right';
    preferences.edgeY = 'bottom';
    preferences.x = null;
    preferences.y = null;
    place();
    persist();
  });

  listen(element('copy-command'), 'click', async () => {
    try {
      await win.navigator.clipboard.writeText(setupCommand || 'node scripts/auth.mjs set-token');
      if (!disposed) put('copy-command', '已复制');
    } catch {
      if (!disposed) put('copy-command', '请手动选中命令复制');
    }
  });

  const snap = () => {
    const rect = host.getBoundingClientRect();
    preferences.edgeX = rect.left < 36 ? 'left' : win.innerWidth - rect.right < 36 ? 'right' : null;
    preferences.edgeY = rect.top < 36 ? 'top' : win.innerHeight - rect.bottom < 36 ? 'bottom' : null;
    place();
    persist();
  };

  for (const handle of shadow.querySelectorAll('[data-drag]')) {
    listen(handle, 'pointerdown', (event) => {
      if (event.button !== 0 || event.target.closest('button,a,input,select')) return;
      win.clearTimeout(hoverTimer);
      const rect = host.getBoundingClientRect();
      drag = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, x: rect.left, y: rect.top, handle };
      dragged = false;
      handle.setPointerCapture?.(event.pointerId);
      event.preventDefault();
    });

    listen(handle, 'keydown', (event) => {
      if (event.target !== handle) return;
      if (handle === pill && ['Enter', ' '].includes(event.key)) {
        event.preventDefault();
        openPinned();
        return;
      }
      const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
      if (!direction) return;
      event.preventDefault();
      const rect = host.getBoundingClientRect();
      const step = event.shiftKey ? 24 : 8;
      preferences.edgeX = null;
      preferences.edgeY = null;
      moveFree((preferences.x ?? rect.left) + direction[0] * step, (preferences.y ?? rect.top) + direction[1] * step);
      persist();
    });
  }

  listen(win, 'pointermove', (event) => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (Math.abs(dx) + Math.abs(dy) > 4) dragged = true;
    if (!dragged) return;
    host.classList.add('dragging');
    preferences.edgeX = null;
    preferences.edgeY = null;
    moveFree(drag.x + dx, drag.y + dy);
  });

  const stopDrag = (event) => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    try { drag.handle.releasePointerCapture?.(event.pointerId); } catch { /* pointer capture already lost */ }
    drag = null;
    host.classList.remove('dragging');
    snap();
    win.clearTimeout(clickResetTimer);
    clickResetTimer = win.setTimeout(() => { dragged = false; }, 0);
  };

  listen(win, 'pointerup', stopDrag);
  listen(win, 'pointercancel', stopDrag);
  listen(win, 'resize', place);
  listen(doc, 'visibilitychange', () => {
    if (doc.hidden) win.clearTimeout(timer);
    else void refresh(false);
  });

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    win.clearTimeout(timer);
    win.clearTimeout(hoverTimer);
    win.clearTimeout(clickResetTimer);
    win.clearTimeout(smsCooldownTimer);
    try { currentMorph?.cancel?.(); } catch { /* ignore */ }
    for (const cleanup of cleanups) cleanup();
    host.remove();
  };

  host.__tongjiDispose = dispose;
  doc.body.append(host);
  render();
  void refresh(false);
  return dispose;
}
