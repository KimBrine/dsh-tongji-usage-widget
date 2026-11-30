import { WIDGET_STYLES } from './widget/styles.js';
import { WIDGET_TEMPLATE } from './widget/template.js';

export const WIDGET_ASSETS = Object.freeze({
  styles: WIDGET_STYLES,
  template: WIDGET_TEMPLATE,
});

/**
 * Dependency-free Shadow DOM widget.
 * Accepts serialized `assets` when injected into browser pages via `mountWidget.toString()`,
 * and falls back to `WIDGET_ASSETS` when imported directly in Node tests.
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
    collapsed: saved.collapsed === true,
    lowBalance: numeric(saved.lowBalance) && saved.lowBalance >= 0 ? saved.lowBalance : 100,
    dailyBudget: numeric(saved.dailyBudget) && saved.dailyBudget >= 0 ? saved.dailyBudget : 0,
    theme: ['auto', 'light', 'dark'].includes(saved.theme) ? saved.theme : 'auto',
    x: numeric(saved.x) ? saved.x : null,
    y: numeric(saved.y) ? saved.y : null,
    edgeX: ['left', 'right'].includes(saved.edgeX) ? saved.edgeX : numeric(saved.x) ? null : 'right',
    edgeY: ['top', 'bottom'].includes(saved.edgeY) ? saved.edgeY : numeric(saved.y) ? null : 'bottom',
  };

  let disposed = false;
  let loading = false;
  let timer;
  let clickResetTimer;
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
  let manualSetupOpen = false;
  let updates = null;
  let availableUpdate = null;
  let updateBusy = false;
  let updateActionError = '';
  let installer = null;
  let installBusy = false;
  let installActionError = '';
  let refreshSeconds = 30;
  let detailsOpen = false;
  let settingsOpen = false;
  let activeSettingsTab = 'alerts';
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
  host.style.cssText = 'position:fixed;z-index:2147483000;left:0;top:0;display:block;width:max-content;max-width:calc(100vw - 16px);font-size:13px;';

  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `<style>${resolvedAssets.styles}</style>${resolvedAssets.template}`;

  const element = (id) => shadow.getElementById(id);
  const card = shadow.querySelector('.card');
  const pill = element('pill');
  const put = (id, value) => {
    const node = element(id);
    if (node) node.textContent = value;
  };

  const numberText = (value, maximumFractionDigits = 3) => (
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

  const resolveTheme = () => {
    if (preferences.theme === 'light' || preferences.theme === 'dark') return preferences.theme;
    const rootEl = doc.documentElement;
    if (rootEl) {
      const dataTheme = rootEl.getAttribute?.('data-theme') || rootEl.getAttribute?.('data-color-mode') || '';
      if (dataTheme === 'dark' || rootEl.classList?.contains?.('dark')) return 'dark';
      if (dataTheme === 'light' || rootEl.classList?.contains?.('light')) return 'light';
    }
    return null;
  };

  const applyTheme = () => {
    const resolved = resolveTheme();
    if (resolved) host.setAttribute('data-theme', resolved);
    else host.removeAttribute('data-theme');
  };

  const isAutoPending = () => Boolean(
    autoLogin?.enabled && ['queued', 'opening', 'waiting_for_login', 'validating'].includes(autoLogin.state),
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
    if (!school) return '学号密码自动登录需更新 DSH 插件和浏览器助手后，在浏览器助手中设置。';
    if (school.supported !== true) return '当前环境不支持 Windows 用户加密保存，请在学校页面手动登录。';
    if (school.errorCode) return '本机保存的学校登录信息不可用，请在浏览器助手中删除后重新设置。';
    if (!school.configured) return '可在浏览器助手中保存学号密码；仅当前 Windows 用户可解密。';
    const hint = typeof school.usernameHint === 'string' && school.usernameHint ? `（${school.usernameHint.slice(0, 80)}）` : '';
    if (school.paused && school.pauseReason === 'password_rejected') {
      return `登录信息已加密保存${hint}；密码未被学校接受，请在浏览器助手中修改并重新保存。`;
    }
    if (school.paused) {
      return `登录信息已加密保存${hint}；请在学校官方页面完成二次认证，短信验证码需自行点击发送并填写。`;
    }
    return `登录信息已加密保存${hint}；在浏览器助手中管理。二次认证需在学校官方页面自行发送并填写验证码。`;
  };

  const autoMessage = () => {
    if (!autoLogin) return '';
    if (autoLogin.state === 'unpaired') return '先连接一次浏览器助手，之后可自动更新登录。';
    if (autoLogin.state === 'disabled') return '自动更新登录已关闭。';
    if (!autoLogin.paired) return '先连接一次浏览器助手，之后可自动更新登录。';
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

  const move = (x, y, commitPosition = true) => {
    const rect = host.getBoundingClientRect();
    const width = rect.width || 284;
    const height = rect.height || 320;
    const maxX = Math.max(8, win.innerWidth - width - 8);
    const maxY = Math.max(8, win.innerHeight - Math.min(height, win.innerHeight - 16) - 8);
    const clampedX = Math.max(8, Math.min(maxX, x));
    const clampedY = Math.max(8, Math.min(maxY, y));
    if (commitPosition) {
      preferences.x = clampedX;
      preferences.y = clampedY;
    }
    host.style.left = `${clampedX}px`;
    host.style.top = `${clampedY}px`;
    card.style.maxHeight = `${Math.max(160, win.innerHeight - 20)}px`;
    card.style.overflowY = 'auto';
  };

  const place = () => {
    if (disposed || drag) return;
    const rect = host.getBoundingClientRect();
    const x = preferences.edgeX === 'left'
      ? 14
      : preferences.edgeX === 'right'
        ? win.innerWidth - rect.width - 16
        : preferences.x ?? win.innerWidth - rect.width - 16;
    const y = preferences.edgeY === 'top'
      ? 14
      : preferences.edgeY === 'bottom'
        ? win.innerHeight - rect.height - 20
        : preferences.y ?? win.innerHeight - rect.height - 20;
    // Do not overwrite user-dragged coordinates solely because card expanded temporarily near an edge.
    move(x, y, preferences.edgeX !== null || preferences.edgeY !== null || preferences.x === null || preferences.y === null);
  };

  const syncSettingsTabs = () => {
    if (!autoLogin && activeSettingsTab === 'auth') activeSettingsTab = 'alerts';
    const tabsContainer = element('settings-tabs');
    if (tabsContainer) tabsContainer.setAttribute('data-cols', autoLogin ? '3' : '2');
    const tabAuth = element('tab-auth');
    if (tabAuth) tabAuth.hidden = !autoLogin;

    const pairs = [
      ['tab-alerts', 'panel-alerts', 'alerts'],
      ['tab-auth', 'auto-login-section', 'auth'],
      ['tab-updates', 'update-section', 'updates'],
    ];
    for (const [tabId, panelId, key] of pairs) {
      const tab = element(tabId);
      const panel = element(panelId);
      const selected = activeSettingsTab === key;
      if (tab) tab.setAttribute('aria-selected', String(selected));
      if (panel) {
        if (selected) panel.removeAttribute('data-inactive');
        else panel.setAttribute('data-inactive', 'true');
      }
    }
  };

  const render = () => {
    if (disposed) return;
    applyTheme();

    const points = report?.points || {};
    const usage = report?.usage?.range === range ? report.usage : null;
    const isAuth = error && ['AUTH_MISSING', 'AUTH_EXPIRED', 'INVALID_CREDENTIALS'].includes(error.code);
    const remaining = points.planRemaining;
    const low = preferences.lowBalance > 0 && numeric(remaining) && remaining < preferences.lowBalance;
    const overBudget = preferences.dailyBudget > 0 && numeric(todayUsage?.pointsCost) && todayUsage.pointsCost >= preferences.dailyBudget;

    const alerts = [];
    if (low) alerts.push(`剩余积分低于 ${numberText(preferences.lowBalance)}`);
    if (overBudget) alerts.push(`今日消耗已达预算 ${numberText(preferences.dailyBudget)} 积分`);

    const health = (isAuth && !isAutoPending()) ? 'error' : (low || overBudget) ? 'low' : 'healthy';
    card.setAttribute('data-health', health);
    pill.setAttribute('data-health', health);

    card.hidden = preferences.collapsed;
    pill.hidden = !preferences.collapsed;

    put('balance-label', points.source === 'account' ? '账户总积分' : '套餐本周期剩余');
    put('balance', numberText(remaining));
    put('pill-value', numberText(remaining));

    const installationState = installBusy ? 'installing' : installer?.state;
    const installationDone = installationState === 'installed';
    const updateTitle = installationDone
      ? '新版已安装，重启 DSH 生效'
      : availableUpdate
        ? `发现新版本 v${availableUpdate}，展开查看更新`
        : '';

    pill.setAttribute(
      'aria-label',
      `同济 AI ${points.source === 'account' ? '账户总积分' : '套餐剩余'} ${numberText(remaining)} 积分${alerts.length ? `；${alerts.join('；')}` : ''}${updateTitle ? `；${updateTitle}` : ''}；回车展开，方向键移动`,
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
      const circumference = 65.97;
      const ringRatio = percentage !== null ? percentage / 100 : (numeric(remaining) && remaining > 0 ? 1 : 0);
      ringFill.style.strokeDashoffset = String(circumference * (1 - Math.max(0, Math.min(1, ringRatio))));
    }

    put('remaining-percentage', percentage === null ? '周期比例未知' : `剩余 ${numberText(percentage, 1)}%`);
    put('reset-short', points.resetAt ? `${dateText(points.resetAt, true)} 重置` : '重置日期未提供');

    put('today-cost', numberText(todayUsage?.pointsCost));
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

    if (numeric(todayUsage?.calls) || numeric(todayUsage?.totalTokens)) {
      put('quick-secondary-label', '今日调用 · Token');
      put('quick-secondary-value', numeric(todayUsage?.calls) ? numberText(todayUsage.calls, 0) : compactTokenText(todayUsage?.totalTokens));
      put('quick-secondary-unit', numeric(todayUsage?.calls) && numeric(todayUsage?.totalTokens) ? `次 · ${compactTokenText(todayUsage.totalTokens)}` : numeric(todayUsage?.calls) ? '次' : 'Token');
    } else {
      put('quick-secondary-label', '账户总积分');
      put('quick-secondary-value', numberText(points.totalAvailable));
      put('quick-secondary-unit', numeric(points.totalAvailable) ? '积分' : '');
    }

    put('account-total', numberText(points.totalAvailable));
    put('period-usage', `${numberText(points.planPeriodUsed)} / ${numberText(points.planIncluded)}`);
    put('reset-full', dateText(points.resetAt));

    for (const [segId, segRange] of [['range-today', 'today'], ['range-yesterday', 'yesterday'], ['range-7d', '7d']]) {
      element(segId)?.setAttribute('aria-selected', String(range === segRange));
    }
    if (element('range')) element('range').value = range;

    // Token composition visual bar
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

    put('range-cost', numberText(usage?.pointsCost));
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
      cost.textContent = `${numberText(model.pointsCost)} 积分`;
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
        fill.style.width = `${Math.min(100, Math.max(3, (model.pointsCost / maxModelCost) * 100))}%`;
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

    put(
      'status',
      loading
        ? '正在刷新…'
        : isAutoPending()
          ? '正在更新登录…'
          : error
            ? report
              ? `更新失败 · 上次 ${dateText(report.queriedAt)}`
              : '尚未成功更新'
            : report
              ? `更新于 ${dateText(report.queriedAt)} · ${refreshSeconds}秒刷新`
              : '等待首次更新',
    );
    element('status').title = report?.queriedAt ? `平台数据查询时间：${dateText(report.queriedAt)}（北京时间）` : '';

    for (const id of ['refresh', 'refresh-quota']) {
      element(id).disabled = loading;
      element(id).setAttribute('aria-busy', String(loading));
    }
    put('refresh-quota', loading ? '刷新中…' : '刷新额度');

    element('details').hidden = !detailsOpen;
    element('details-toggle').setAttribute('aria-expanded', String(detailsOpen));
    put('details-toggle', detailsOpen ? '收起明细' : '查看明细');

    element('settings').hidden = !settingsOpen;
    element('settings-toggle').setAttribute('aria-expanded', String(settingsOpen));

    element('setup').hidden = !isAuth;
    put('setup-message', autoLogin ? autoMessage() : '请在同济 AI 平台重新登录，再使用本机终端导入凭据。');
    element('setup-auto-settings').hidden = !autoLogin;
    element('manual-toggle').hidden = !autoLogin;
    element('manual-toggle').setAttribute('aria-expanded', String(manualSetupOpen));
    element('manual-setup').hidden = Boolean(autoLogin && !manualSetupOpen);
    put('setup-command', setupCommand || '请在插件目录执行：node scripts/auth.mjs set-token');

    element('auto-login-section').hidden = !autoLogin;
    syncSettingsTabs();

    put('auto-state', autoMessage());
    put('extension-guide', `首次使用：在 Edge 的 edge://extensions 或 Chrome 的 chrome://extensions 开启开发者模式，加载同一个 browser-extension 文件夹，再打开助手输入连接码。${renewalPolicy()}`);
    put('auto-expiry', autoLogin?.expiresAt ? `当前登录到期：${dateText(autoLogin.expiresAt)}（北京时间）` : '当前登录到期时间待查询');
    put('auto-last-renewal', autoLogin?.lastRenewedAt ? `上次自动更新：${dateText(autoLogin.lastRenewedAt)}` : '');
    put('auto-school-login', schoolLoginMessage());
    put('auto-pair', autoLogin?.paired ? '重新连接助手' : '连接浏览器助手');
    put('auto-toggle', autoLogin?.enabled ? '停用自动更新' : '启用自动更新');

    for (const id of ['auto-pair', 'auto-toggle']) element(id).disabled = autoBusy || loading;
    element('auto-renew').disabled = autoBusy || loading || !autoLogin?.enabled || !autoLogin?.paired || isAutoPending();
    element('copy-extension-path').disabled = !autoLogin?.extensionPath;

    if (pairExpiresAt && new Date(pairExpiresAt).getTime() <= Date.now()) {
      pairCode = '';
      pairExpiresAt = null;
    }
    element('pairing').hidden = !pairCode;
    put('pair-code', pairCode);
    put('pair-expiry', pairExpiresAt ? `${dateText(pairExpiresAt)} 前有效；在浏览器助手中点击“连接”。` : '在浏览器助手中点击“连接”。');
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
      ? '请完全退出并重新打开 DSH。浏览器助手如有更新，需在扩展管理页重新加载。'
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
        : '点击后下载并安装新版，完成后重启 DSH 生效；浏览器助手如有更新，需在扩展管理页重新加载。',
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

  async function requestAutoLogin(action) {
    if (disposed || autoBusy || loading || !autoLogin) return;
    autoBusy = true;
    autoActionMessage = '';
    win.clearTimeout(timer);
    render();
    try {
      const snapshot = await call('auto-login', { action });
      if (disposed) return;
      acceptAutoLogin(snapshot);
      if (action === 'pair' && /^\d{8}$/.test(String(snapshot?.pairCode || ''))) {
        pairCode = String(snapshot.pairCode);
        pairExpiresAt = typeof snapshot.pairExpiresAt === 'string' ? snapshot.pairExpiresAt : null;
        put('copy-pair-code', '复制连接码');
      }
      if (snapshot?.error) autoActionMessage = '自动登录操作未完成，请稍后重试。';
    } catch {
      if (!disposed) autoActionMessage = '暂时无法连接自动登录助手，请稍后重试。';
    } finally {
      autoBusy = false;
      if (!disposed) {
        render();
        if (action === 'pair') schedule();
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

  const collapse = (collapsed) => {
    preferences.collapsed = collapsed;
    persist();
    render();
    if (!collapsed) element('collapse').focus();
    else pill.focus();
  };

  const syncSettingsInputs = () => {
    element('low-balance').value = String(preferences.lowBalance);
    element('daily-budget').value = String(preferences.dailyBudget);
    if (element('theme-mode')) element('theme-mode').value = preferences.theme;
    put('settings-message', '');
  };

  const selectRange = (nextRange) => {
    if (!['today', 'yesterday', '7d'].includes(nextRange) || nextRange === range) return;
    range = nextRange;
    if (element('range')) element('range').value = nextRange;
    render();
    void refresh(true);
  };

  const refreshQuota = () => { if (!loading) void refresh(true); };
  listen(element('refresh'), 'click', refreshQuota);
  listen(element('refresh-quota'), 'click', refreshQuota);
  listen(element('collapse'), 'click', () => collapse(true));
  listen(element('expand'), 'click', () => { if (!dragged) collapse(false); });
  listen(pill, 'click', (event) => { if (event.target !== element('expand') && !dragged) collapse(false); });

  listen(element('details-toggle'), 'click', () => {
    detailsOpen = !detailsOpen;
    if (detailsOpen) settingsOpen = false;
    render();
  });

  listen(element('settings-toggle'), 'click', () => {
    settingsOpen = !settingsOpen;
    if (settingsOpen) {
      detailsOpen = false;
      syncSettingsInputs();
    }
    render();
  });

  listen(element('setup-auto-settings'), 'click', () => {
    settingsOpen = true;
    detailsOpen = false;
    activeSettingsTab = autoLogin ? 'auth' : 'alerts';
    syncSettingsInputs();
    render();
  });

  for (const [tabId, tabName] of [['tab-alerts', 'alerts'], ['tab-auth', 'auth'], ['tab-updates', 'updates']]) {
    listen(element(tabId), 'click', () => {
      activeSettingsTab = tabName;
      render();
    });
  }

  for (const [segId, segRange] of [['range-today', 'today'], ['range-yesterday', 'yesterday'], ['range-7d', '7d']]) {
    listen(element(segId), 'click', () => selectRange(segRange));
  }

  listen(element('range'), 'change', () => {
    range = element('range').value;
    render();
    void refresh(true);
  });

  listen(element('theme-mode'), 'change', () => {
    const mode = element('theme-mode').value;
    if (['auto', 'light', 'dark'].includes(mode)) {
      preferences.theme = mode;
      persist();
      render();
    }
  });

  listen(element('manual-toggle'), 'click', () => {
    manualSetupOpen = !manualSetupOpen;
    render();
  });

  listen(element('auto-pair'), 'click', () => requestAutoLogin('pair'));
  listen(element('auto-renew'), 'click', () => requestAutoLogin('renew'));
  listen(element('auto-toggle'), 'click', () => requestAutoLogin(autoLogin?.enabled ? 'disable' : 'enable'));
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
    if (['auto', 'light', 'dark'].includes(mode)) preferences.theme = mode;
    settingsOpen = false;
    persist();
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
    preferences.edgeX = rect.left < 34 ? 'left' : win.innerWidth - rect.right < 34 ? 'right' : null;
    preferences.edgeY = rect.top < 34 ? 'top' : win.innerHeight - rect.bottom < 34 ? 'bottom' : null;
    place();
    persist();
  };

  for (const handle of shadow.querySelectorAll('[data-drag]')) {
    listen(handle, 'pointerdown', (event) => {
      if (event.button !== 0 || event.target.closest('button,a,input,select')) return;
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
        collapse(false);
        return;
      }
      const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
      if (!direction) return;
      event.preventDefault();
      const rect = host.getBoundingClientRect();
      const step = event.shiftKey ? 24 : 8;
      preferences.edgeX = null;
      preferences.edgeY = null;
      move((preferences.x ?? rect.left) + direction[0] * step, (preferences.y ?? rect.top) + direction[1] * step, true);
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
    move(drag.x + dx, drag.y + dy, true);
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
    win.clearTimeout(clickResetTimer);
    for (const cleanup of cleanups) cleanup();
    host.remove();
  };

  host.__tongjiDispose = dispose;
  doc.body.append(host);
  render();
  void refresh(false);
  return dispose;
}
