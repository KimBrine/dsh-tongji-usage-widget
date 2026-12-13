import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { browserScript, BASE_PATH } from '../lib/index.js';
import { createUsageService } from '../lib/service.js';
import { createAutoLoginManager } from '../lib/auto-login.js';
import { createUpdateChecker } from '../lib/update-checker.js';

const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const [major, minor] = pkg.version.split('.').map(Number);
const nextDemoVersion = `${major}.${(minor || 0) + 1}.0`;

const demo = process.argv.includes('--demo');
let demoScenario = process.argv.includes('--demo-update') ? 'update' : 'normal';

const updateChecker = createUpdateChecker(demo ? {
  manualCooldownMs: 0,
  fetchImpl: async () => new Response(JSON.stringify({
    name: 'dsh-tongji-usage-widget',
    version: demoScenario === 'update' ? nextDemoVersion : pkg.version,
  })),
} : {});
updateChecker.start();

const autoLogin = !demo && process.argv.includes('--with-login') ? createAutoLoginManager() : null;
await autoLogin?.start();

const portArg = process.argv.findIndex((arg) => arg === '--port');
const port = portArg >= 0 ? Number(process.argv[portArg + 1]) : 17941;
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('端口无效。');

const demoModelsByRange = {
  today: [
    { model: 'DeepSeek-V3.2-Thinking', pointsCost: 14.82, calls: 42, inputTokens: 184000, cachedInputTokens: 612000, outputTokens: 48200, totalTokens: 844200 },
    { model: 'Claude-Sonnet-4.5', pointsCost: 8.64, calls: 15, inputTokens: 62000, cachedInputTokens: 198000, outputTokens: 21400, totalTokens: 281400 },
    { model: 'Qwen3-Coder-Plus', pointsCost: 3.18, calls: 19, inputTokens: 45000, cachedInputTokens: 110000, outputTokens: 16800, totalTokens: 171800 },
  ],
  yesterday: [
    { model: 'DeepSeek-V3.2-Thinking', pointsCost: 31.40, calls: 88, inputTokens: 410000, cachedInputTokens: 1320000, outputTokens: 96000, totalTokens: 1826000 },
    { model: 'Claude-Sonnet-4.5', pointsCost: 19.25, calls: 31, inputTokens: 140000, cachedInputTokens: 420000, outputTokens: 49000, totalTokens: 609000 },
    { model: 'GLM-4.6', pointsCost: 4.15, calls: 24, inputTokens: 58000, cachedInputTokens: 92000, outputTokens: 18500, totalTokens: 168500 },
  ],
  '7d': [
    { model: 'DeepSeek-V3.2-Thinking', pointsCost: 112.50, calls: 342, inputTokens: 1580000, cachedInputTokens: 5420000, outputTokens: 392000, totalTokens: 7392000 },
    { model: 'Claude-Sonnet-4.5', pointsCost: 68.90, calls: 114, inputTokens: 520000, cachedInputTokens: 1680000, outputTokens: 174000, totalTokens: 2374000 },
    { model: 'Qwen3-Coder-Plus', pointsCost: 24.30, calls: 128, inputTokens: 310000, cachedInputTokens: 840000, outputTokens: 112000, totalTokens: 1262000 },
    { model: 'GLM-4.6', pointsCost: 11.85, calls: 67, inputTokens: 160000, cachedInputTokens: 290000, outputTokens: 51000, totalTokens: 501000 },
  ],
};

function buildDemoUsage(range) {
  const models = demoModelsByRange[range] || demoModelsByRange.today;
  const sum = (key) => models.reduce((acc, item) => acc + item[key], 0);
  const inputTokens = sum('inputTokens');
  const cachedInputTokens = sum('cachedInputTokens');
  return {
    range,
    pointsCost: Number(sum('pointsCost').toFixed(3)),
    totalTokens: sum('totalTokens'),
    inputTokens,
    cachedInputTokens,
    outputTokens: sum('outputTokens'),
    cacheHitRate: (cachedInputTokens / (inputTokens + cachedInputTokens)) * 100,
    calls: sum('calls'),
    byModel: models,
  };
}

const demoAutoLoginStub = {
  async status() {
    return {
      state: demoScenario === 'auth' ? 'waiting_for_login' : 'idle',
      enabled: true,
      paired: true,
      connected: true,
      browser: 'edge',
      port: 17945,
      renewOnExpiry: true,
      expiresAt: new Date(Date.now() + 18 * 3600 * 1000).toISOString(),
      lastRenewedAt: new Date(Date.now() - 2 * 3600 * 1000).toISOString(),
      schoolLogin: { supported: true, configured: true, usernameHint: '22***89', paused: demoScenario === 'auth', pauseReason: demoScenario === 'auth' ? 'verification_required' : null },
      directLogin: { enabled: true, available: true, hasSessionCookies: true, lastMethod: 'iam_cookie' },
      challenge: null,
      extensionPath: 'D:\\plugins\\dsh-tongji-usage-widget\\browser-extension',
    };
  },
  async requestRenew() {},
  async action(name, payload = {}) {
    if (name === 'pair') {
      return {
        autoLogin: await this.status(),
        pairCode: '84920517',
        pairExpiresAt: new Date(Date.now() + 5 * 60000).toISOString(),
      };
    }
    return { autoLogin: await this.status(payload) };
  },
};

const service = createUsageService(demo ? {
  updateChecker,
  autoLogin: demoAutoLoginStub,
  credentialStatus: async () => ({ configured: demoScenario !== 'auth', type: demoScenario !== 'auth' ? 'demo' : null }),
  credentialRevision: async () => `demo-${demoScenario}`,
  query: async ({ range }) => {
    const isLow = demoScenario === 'low';
    const remaining = isLow ? 42.18 : 782.5;
    const included = 1000;
    return {
      plan: { id: 'demo', name: 'Coding Pro' },
      points: {
        planRemaining: remaining,
        planIncluded: included,
        planPeriodUsed: Number((included - remaining).toFixed(2)),
        totalAvailable: Number((remaining + 120).toFixed(2)),
        walletBalance: 120,
        remainingPercentage: (remaining / included) * 100,
        resetAt: '2026-12-07T00:00:00+08:00',
        source: 'plan',
      },
      usage: buildDemoUsage(range),
      queriedAt: new Date().toISOString(),
      warnings: [],
    };
  },
} : { autoLogin, updateChecker });

function checkSameOrigin(req, host) {
  if (!req.headers.origin) return true;
  try {
    return new URL(req.headers.origin).host === host;
  } catch {
    return false;
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const host = req.headers.host;
  let validHost = false;
  try {
    validHost = !!host && ['127.0.0.1', 'localhost'].includes(new URL(`http://${host}`).hostname);
  } catch { /* reject malformed host */ }
  if (!validHost) {
    res.writeHead(403);
    res.end();
    return;
  }

  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (demo && url.pathname === '/__preview/scenario' && req.method === 'POST') {
    if (!checkSameOrigin(req, host)) { res.writeHead(403); res.end(); return; }
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const parsed = JSON.parse(raw || '{}');
    if (['normal', 'low', 'auth', 'update'].includes(parsed.scenario)) {
      demoScenario = parsed.scenario;
      await updateChecker.check({ force: true });
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: true, scenario: demoScenario }));
    return;
  }

  if (url.pathname === `${BASE_PATH}/updates.json`) {
    if (req.method !== 'GET' || req.headers['x-tongji-widget'] !== '1' || req.headers['sec-fetch-site'] === 'cross-site' || !checkSameOrigin(req, host)) {
      res.writeHead(403);
      res.end('{}');
      return;
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    try { res.end(JSON.stringify(await service.checkUpdate())); }
    catch { res.writeHead(503); res.end('{}'); }
    return;
  }

  if (url.pathname === `${BASE_PATH}/install-update`) {
    if (req.method !== 'POST' || req.headers['x-tongji-widget'] !== '1' || req.headers['sec-fetch-site'] === 'cross-site' || !checkSameOrigin(req, host)) {
      res.writeHead(403);
      res.end('{}');
      return;
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    if (demo) {
      res.end(JSON.stringify({
        updates: {
          ...updateChecker.status(),
          installer: { state: 'installed', version: nextDemoVersion, canInstall: false, restartRequired: true },
        },
      }));
      return;
    }
    res.writeHead(503);
    res.end(JSON.stringify({ error: { message: '独立预览模式不执行 Git 更新，请在真实 DSH 环境中使用。' } }));
    return;
  }

  if (url.pathname === `${BASE_PATH}/auto-login` && (autoLogin || demo)) {
    if (req.method !== 'POST' || req.headers['x-tongji-widget'] !== '1' || req.headers['sec-fetch-site'] === 'cross-site' || !checkSameOrigin(req, host)) {
      res.writeHead(403);
      res.end('{}');
      return;
    }
    try {
      let size = 0;
      const chunks = [];
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 2048) throw new Error('Too large');
        chunks.push(chunk);
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const manager = demo ? demoAutoLoginStub : autoLogin;
      const value = await manager.action(body.action, body);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify(value));
    } catch (error) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: { message: error?.code ? error.message : '请求无效。' } }));
    }
    return;
  }

  if (req.method !== 'GET') {
    res.writeHead(405);
    res.end();
    return;
  }

  if (url.pathname === `${BASE_PATH}/widget.js`) {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.end(browserScript());
    return;
  }

  if (url.pathname === `${BASE_PATH}/status.json`) {
    if (req.headers['x-tongji-widget'] !== '1' || req.headers['sec-fetch-site'] === 'cross-site' || !checkSameOrigin(req, host)) {
      res.writeHead(403);
      res.end();
      return;
    }
    try {
      const status = await service.status({
        range: url.searchParams.get('range') || 'today',
        force: url.searchParams.get('force') === '1',
      });
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify(status));
    } catch {
      res.writeHead(400);
      res.end('{}');
    }
    return;
  }

  if (url.pathname !== '/') {
    res.writeHead(404);
    res.end();
    return;
  }

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(`<!doctype html>
<html lang="zh-CN" data-theme="light">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>同济 AI 灵动岛浮窗 · Preview Studio</title>
<style>
  :root {
    --page-bg: #f5f7fa;
    --page-fg: #0f172a;
    --page-muted: #64748b;
    --card-bg: #ffffff;
    --card-border: rgba(15, 23, 42, 0.08);
    --btn-bg: #f1f5f9;
    --btn-active: #0b0e14;
    --btn-active-fg: #ffffff;
  }
  html[data-theme="dark"] {
    --page-bg: #13161c;
    --page-fg: #f1f5f9;
    --page-muted: #94a3b8;
    --card-bg: #1c2029;
    --card-border: rgba(255, 255, 255, 0.08);
    --btn-bg: rgba(255, 255, 255, 0.06);
    --btn-active: #2ce69b;
    --btn-active-fg: #042417;
  }
  body {
    margin: 0;
    min-height: 100vh;
    background: var(--page-bg);
    color: var(--page-fg);
    font: 15px/1.65 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI Variable", "PingFang SC", "Microsoft YaHei", sans-serif;
    transition: background 0.22s ease, color 0.22s ease;
  }
  main {
    max-width: 680px;
    padding: 8vh 32px 14vh;
    margin: 0 auto;
  }
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 5px 13px;
    border-radius: 999px;
    background: #0b0e14;
    color: #ffffff;
    font-size: 12px;
    font-weight: 700;
  }
  .badge span { color: #2ce69b; }
  h1 {
    font-size: clamp(30px, 4.5vw, 42px);
    letter-spacing: -0.035em;
    line-height: 1.15;
    margin: 16px 0 12px;
  }
  p.lead {
    color: var(--page-muted);
    font-size: 15.5px;
    margin: 0 0 26px;
  }
  .steps {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 12px;
    margin-bottom: 20px;
  }
  .step {
    background: var(--card-bg);
    border: 1px solid var(--card-border);
    border-radius: 18px;
    padding: 16px;
  }
  .step strong {
    display: block;
    font-size: 14px;
    margin-bottom: 4px;
  }
  .step span {
    font-size: 12.5px;
    color: var(--page-muted);
  }
  .studio-card {
    border: 1px solid var(--card-border);
    border-radius: 18px;
    padding: 18px 20px;
    background: var(--card-bg);
    margin-bottom: 14px;
  }
  .studio-title {
    font-size: 11.5px;
    font-weight: 700;
    letter-spacing: 0.05em;
    color: var(--page-muted);
    margin-bottom: 10px;
  }
  .toolbar {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  button.ctrl {
    font: inherit;
    font-size: 13px;
    font-weight: 650;
    padding: 7px 14px;
    border-radius: 999px;
    border: 1px solid var(--card-border);
    background: var(--btn-bg);
    color: var(--page-fg);
    cursor: pointer;
    transition: all 0.15s ease;
  }
  button.ctrl.active {
    background: var(--btn-active);
    color: var(--btn-active-fg);
    border-color: transparent;
  }
</style>
<body data-tongji-widget-preview>
  <main>
    <div class="badge"><span>●</span> DYNAMIC ISLAND · v${pkg.version}</div>
    <h1>悬停即看，移开即收。<br>零打扰的同济 AI 灵动岛。</h1>
    <p class="lead">请看页面右下角的黑色灵动胶囊——专为聊天窗口设计的三段式交互：</p>

    <div class="steps">
      <div class="step">
        <strong>① 默认小胶囊</strong>
        <span>高对比状态色环 + 剩余积分，平时安静停靠不挡输入框。</span>
      </div>
      <div class="step">
        <strong>② 鼠标悬停速览</strong>
        <span>光标移上自动丝滑展开大字额度与今日消耗，移开即刻收回。</span>
      </div>
      <div class="step">
        <strong>③ 点击锁定面板</strong>
        <span>点击胶囊打开平铺三栏（排行 / 登录 / 外观），点页面空白处收回。</span>
      </div>
    </div>

    <div class="studio-card">
      <div class="studio-title">聊天页面背景切换</div>
      <div class="toolbar">
        <button class="ctrl active" type="button" data-host-theme="light">浅色聊天背景</button>
        <button class="ctrl" type="button" data-host-theme="dark">深色聊天背景</button>
      </div>
    </div>

    ${demo ? `
    <div class="studio-card">
      <div class="studio-title">一键切换状态演练</div>
      <div class="toolbar">
        <button class="ctrl ${demoScenario === 'normal' ? 'active' : ''}" type="button" data-scenario="normal">正常充沛额度 (78%)</button>
        <button class="ctrl ${demoScenario === 'low' ? 'active' : ''}" type="button" data-scenario="low">低额琥珀预警 (4%)</button>
        <button class="ctrl ${demoScenario === 'update' ? 'active' : ''}" type="button" data-scenario="update">发现新版徽章 (v${nextDemoVersion})</button>
        <button class="ctrl ${demoScenario === 'auth' ? 'active' : ''}" type="button" data-scenario="auth">待登录提醒态</button>
      </div>
    </div>` : `
    <div class="studio-card">
      <div class="studio-title">实时模式</div>
      <div style="font-size:13px;color:var(--page-muted)">当前使用本机凭据实时查询同济 AI 平台。加 <code>--demo</code> 参数可演练所有状态。</div>
    </div>`}
  </main>
  <script>
    for (const btn of document.querySelectorAll('[data-host-theme]')) {
      btn.addEventListener('click', () => {
        document.documentElement.setAttribute('data-theme', btn.dataset.hostTheme);
        document.querySelectorAll('[data-host-theme]').forEach(b => b.classList.toggle('active', b === btn));
        const widget = document.getElementById('tongji-ai-usage-widget');
        widget?.shadowRoot?.getElementById('refresh')?.click();
      });
    }
    for (const btn of document.querySelectorAll('[data-scenario]')) {
      btn.addEventListener('click', async () => {
        await fetch('/__preview/scenario', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scenario: btn.dataset.scenario }),
        });
        document.querySelectorAll('[data-scenario]').forEach(b => b.classList.toggle('active', b === btn));
        const widget = document.getElementById('tongji-ai-usage-widget');
        widget?.shadowRoot?.getElementById('refresh')?.click();
      });
    }
  </script>
  <script defer src="${BASE_PATH}/widget.js"></script>
</body>
</html>`);
});

server.listen(port, '127.0.0.1', () => {
  console.log(`同济 AI 灵动岛预览台${demo ? '（模拟演示模式）' : '（实时查询模式）'}：http://127.0.0.1:${server.address().port}`);
});
process.on('SIGINT', () => {
  service.dispose();
  updateChecker.dispose();
  void autoLogin?.dispose();
  server.close();
});
