import { mountWidget, WIDGET_ASSETS } from './widget.js';
import { createUsageService } from './service.js';
import { createAutoLoginManager } from './auto-login.js';
import { createUpdateChecker } from './update-checker.js';
import { createUpdateInstaller } from './update-installer.js';
import { sendJson, verifyWidgetRequest, readBoundedJson } from './http-guard.js';

export const BASE_PATH = '/tongji-ai-widget';
const SCRIPT_PATH = `${BASE_PATH}/widget.js`;
const ALLOWED_AUTO_LOGIN_ACTIONS = new Set([
  'pair',
  'renew',
  'enable',
  'disable',
  'submit-captcha',
  'refresh-captcha',
  'cancel-captcha',
  'send-sms',
  'submit-sms',
  'cancel-sms',
]);
const SAFE_RELEASE_CODES = new Set(['NO_RELEASE', 'INVALID_RELEASE', 'RELEASE_NETWORK']);

// Runs in DSH's page, including the desktop dsh-app://app carrier.
function boot(mount, basePath, assets) {
  if (window.__tongjiUsageBoot) return;
  window.__tongjiUsageBoot = true;
  let destroy;
  let observer;

  function cleanup() {
    observer?.disconnect();
    destroy?.();
    window.__tongjiUsageBoot = false;
    delete window.__tongjiUsageDestroy;
  }
  window.__tongjiUsageDestroy = cleanup;

  async function call(action, payload = {}) {
    if (!['status', 'auto-login', 'check-update', 'install-update'].includes(action)) {
      throw new Error('不支持的操作。');
    }

    if (action === 'install-update') {
      const response = await fetch(`${basePath}/install-update`, {
        method: 'POST',
        headers: { 'X-Tongji-Widget': '1', 'Content-Type': 'application/json' },
        body: '{}',
        cache: 'no-store',
        signal: AbortSignal.timeout(180000),
      });
      const data = await response.json();
      if (!response.ok) {
        throw Object.assign(
          new Error(data.error?.message || '插件更新失败，请稍后重试。'),
          { code: data.error?.code },
        );
      }
      return data;
    }

    if (action === 'check-update') {
      const response = await fetch(`${basePath}/updates.json`, {
        headers: { 'X-Tongji-Widget': '1' },
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw new Error('暂时无法检查插件更新。');
      return response.json();
    }

    if (action === 'auto-login') {
      const response = await fetch(`${basePath}/auto-login`, {
        method: 'POST',
        headers: { 'X-Tongji-Widget': '1', 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        cache: 'no-store',
        signal: AbortSignal.timeout(30000),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error?.message || '自动登录操作暂时不可用。');
      return data;
    }

    const params = new URLSearchParams({
      range: payload.range || 'today',
      force: payload.force ? '1' : '0',
    });
    const response = await fetch(`${basePath}/status.json?${params}`, {
      headers: { 'X-Tongji-Widget': '1' },
      cache: 'no-store',
      signal: AbortSignal.timeout(90000),
    });
    if ([404, 410].includes(response.status)) {
      cleanup();
      throw new Error('插件已停用，请重新打开 DSH。');
    }
    if (!response.ok) throw new Error('DSH 未接受积分查询，请重新打开 DSH。');
    return response.json();
  }

  function start() {
    if (destroy) return;
    const composerSelector = [
      '#root [data-composer-input]',
      '#root [data-composer-seat]',
      '#root textarea',
      '#root [role="textbox"][aria-multiline="true"]',
      '[data-tongji-widget-preview]',
    ].join(', ');
    if (!document.querySelector(composerSelector)) return;
    destroy = mount({ call }, assets);
    observer?.disconnect();
  }

  observer = new MutationObserver(start);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  start();
}

export function browserScript() {
  return `;(${boot.toString()})(${mountWidget.toString()}, ${JSON.stringify(BASE_PATH)}, ${JSON.stringify(WIDGET_ASSETS)});`;
}

export function registerRoutes(ctx, service, autoLogin = null) {
  const disposers = [];
  const script = browserScript();
  const register = (path, handler) => disposers.push(ctx.webServer.register({ kind: 'exact', path, auth: 'required', handler }));

  register(SCRIPT_PATH, (req, res, peer) => {
    if (req.method !== 'GET') {
      res.writeHead(405);
      res.end();
      return;
    }
    if (peer !== undefined) {
      if (peer?.signal?.aborted) {
        res.writeHead(401, { 'Cache-Control': 'no-store' });
        res.end();
        return;
      }
      if (peer?.principal?.kind !== 'owner') {
        res.writeHead(403, { 'Cache-Control': 'no-store' });
        res.end();
        return;
      }
    }
    res.writeHead(200, {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(script);
  });

  register(`${BASE_PATH}/updates.json`, async (req, res, peer) => {
    if (req.method !== 'GET') return sendJson(res, 405, { error: 'GET required' });
    const rejected = verifyWidgetRequest(req, ctx, { peer, preserveRejectionStatus: true });
    if (rejected) return sendJson(res, rejected, { error: 'Forbidden' });
    try {
      sendJson(res, 200, await service.checkUpdate());
    } catch {
      sendJson(res, 503, { error: '暂时无法检查插件更新。' });
    }
  });

  register(`${BASE_PATH}/install-update`, async (req, res, peer) => {
    if (req.method !== 'POST') return sendJson(res, 405, { error: { message: '需要 POST 请求。' } });
    const rejected = verifyWidgetRequest(req, ctx, { peer, preserveRejectionStatus: false });
    if (rejected) return sendJson(res, 403, { error: { message: '请求未被接受。' } });

    try {
      const body = await readBoundedJson(req, 128);
      if (Object.keys(body).length > 0) {
        return sendJson(res, 400, { error: { message: '更新请求不接受自定义地址或路径。' } });
      }
    } catch {
      return sendJson(res, 400, { error: { message: '更新请求无效。' } });
    }

    try {
      sendJson(res, 200, await service.installUpdate());
    } catch (error) {
      const safe = SAFE_RELEASE_CODES.has(error?.code);
      sendJson(res, 503, {
        error: {
          ...(safe ? { code: error.code } : {}),
          message: safe ? error.message : '更新未完成，请检查插件设置中的提示后重试。',
        },
      });
    }
  });

  register(`${BASE_PATH}/status.json`, async (req, res, peer) => {
    if (req.method !== 'GET') return sendJson(res, 405, { error: 'GET required' });
    const rejected = verifyWidgetRequest(req, ctx, { peer, preserveRejectionStatus: true });
    if (rejected) return sendJson(res, rejected, { error: 'Forbidden' });

    try {
      const params = new URL(req.url, 'http://dsh.internal').searchParams;
      const value = await service.status({
        range: params.get('range') || 'today',
        force: params.get('force') === '1',
      });
      sendJson(res, 200, value);
    } catch (error) {
      sendJson(res, error?.code === 'INVALID_ARGUMENT' ? 400 : 503, { error: '暂时无法查询积分。' });
    }
  });

  if (autoLogin) {
    register(`${BASE_PATH}/auto-login`, async (req, res, peer) => {
      if (req.method !== 'POST') return sendJson(res, 405, { error: { message: '需要 POST 请求。' } });
      const rejected = verifyWidgetRequest(req, ctx, { peer, preserveRejectionStatus: false });
      if (rejected) return sendJson(res, 403, { error: { message: '请求未被接受。' } });

      try {
        const body = await readBoundedJson(req, 2048);
        if (!ALLOWED_AUTO_LOGIN_ACTIONS.has(body.action)) throw new Error('Unsupported action');
        sendJson(res, 200, await autoLogin.action(body.action, body));
      } catch (error) {
        sendJson(res, 400, { error: { message: error?.code && !String(error.code).startsWith('INVALID_') && error.code !== 'PAYLOAD_TOO_LARGE' ? error.message : '自动登录请求无效。' } });
      }
    });
  }

  return () => {
    for (const dispose of disposers) dispose();
    service.dispose();
  };
}

export default {
  name: 'tongji-usage-widget',
  apply(root) {
    // Register before waiting on host services: desktop collects this table once.
    root.on('webserver/index-inject', (rows, peer) => {
      if (peer !== undefined && peer?.principal?.kind !== 'owner') return;
      if (!Array.isArray(rows) || rows.some((row) => row.kind === 'script' && row.text?.includes(SCRIPT_PATH))) return;
      rows.push({
        kind: 'script',
        placement: 'body',
        text: `(function(){try{var s=document.createElement('script');s.src=${JSON.stringify(SCRIPT_PATH)};s.onerror=function(){};(document.body||document.head).appendChild(s)}catch(e){}})()`,
      });
    });

    root.inject(['webServer', 'connection'], (ctx) => {
      ctx.effect(() => {
        const autoLogin = createAutoLoginManager();
        const updateChecker = createUpdateChecker();
        const updateInstaller = createUpdateInstaller({ currentVersion: updateChecker.status().currentVersion });
        void autoLogin.start();
        void updateInstaller.probe();
        updateChecker.start();
        const cleanup = registerRoutes(ctx, createUsageService({ autoLogin, updateChecker, updateInstaller }), autoLogin);
        return () => {
          cleanup();
          updateChecker.dispose();
          updateInstaller.dispose();
          void autoLogin.dispose();
        };
      });

      ctx.effect(() => ctx.webServer.tapIndex((html) => {
        if (html.includes(SCRIPT_PATH)) return html;
        const tag = `<script defer src="${SCRIPT_PATH}"></script>`;
        return html.includes('</body>') ? html.replace('</body>', `${tag}</body>`) : `${html}${tag}`;
      }));
    });
  },
};
