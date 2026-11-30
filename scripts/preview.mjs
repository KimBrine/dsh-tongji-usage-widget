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
      extensionPath: 'D:\\plugins\\dsh-tongji-usage-widget\\browser-extension',
    };
  },
  async requestRenew() {},
  async action(name) {
    if (name === 'pair') {
      return {
        autoLogin: await this.status(),
        pairCode: '84920517',
        pairExpiresAt: new Date(Date.now() + 5 * 60000).toISOString(),
      };
    }
    return { autoLogin: await this.status() };
  },
};

const service = createUsageService(demo ? {
  updateChecker,
  autoLogin: demoAutoLoginStub,
  credentialStatus: async () => ({ configured: demoScenario !== 'auth', type: demoScenario !== 'auth' ? 'demo' : null }),
  credentialRevision: async () => `demo-${demoScenario}`,
  query: async ({ range }) => {
    const isLow = demoScenario === 'low';
    const remaining = isLow ? 42.18 : 782.46;
    const included = 1000;
    return {
      plan: { id: 'demo', name: 'Tongji Coding Pro · 演示' },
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
      warnings: [{ code: 'DEMO', message: '当前为模拟演示数据，不代表真实平台账户。' }],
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
      const value = await manager.action(body.action);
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
<html lang="zh-CN" data-theme="dark">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>同济 AI 积分浮窗 · Preview Studio</title>
<style>
  :root {
    --page-bg: radial-gradient(circle at 15% 15%, rgba(14, 163, 148, 0.14), transparent 45%),
               radial-gradient(circle at 80% 75%, rgba(59, 130, 246, 0.10), transparent 45%),
               #0b1318;
    --page-fg: #e8f2f2;
    --page-muted: #8aa3ab;
    --card-bg: rgba(255, 255, 255, 0.045);
    --card-border: rgba(255, 255, 255, 0.10);
    --btn-bg: rgba(255, 255, 255, 0.07);
    --btn-active: #2dd4bf;
    --btn-active-fg: #062824;
  }
  html[data-theme="light"] {
    --page-bg: radial-gradient(circle at 15% 15%, rgba(14, 163, 148, 0.12), transparent 45%),
               radial-gradient(circle at 80% 75%, rgba(59, 130, 246, 0.08), transparent 45%),
               #eef4f5;
    --page-fg: #10242c;
    --page-muted: #58727b;
    --card-bg: rgba(255, 255, 255, 0.78);
    --card-border: rgba(15, 45, 52, 0.12);
    --btn-bg: rgba(15, 45, 52, 0.06);
    --btn-active: #0b877d;
    --btn-active-fg: #ffffff;
  }
  body {
    margin: 0;
    min-height: 100vh;
    background: var(--page-bg);
    color: var(--page-fg);
    font: 15px/1.7 -apple-system, BlinkMacSystemFont, "Segoe UI Variable", "PingFang SC", "Microsoft YaHei", sans-serif;
    transition: background 0.25s ease, color 0.25s ease;
  }
  main {
    max-width: 720px;
    padding: 9vh 36px 12vh;
    margin: 0 auto;
  }
  .eyebrow {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 4px 12px;
    border-radius: 999px;
    border: 1px solid var(--card-border);
    background: var(--card-bg);
    font-size: 11.5px;
    font-weight: 650;
    letter-spacing: 0.12em;
    color: #2dd4bf;
  }
  html[data-theme="light"] .eyebrow { color: #0b877d; }
  h1 {
    font-size: clamp(32px, 5vw, 46px);
    letter-spacing: -0.035em;
    line-height: 1.15;
    margin: 18px 0 14px;
  }
  p.lead {
    color: var(--page-muted);
    font-size: 16px;
    max-width: 560px;
    margin: 0 0 28px;
  }
  .studio-card {
    border: 1px solid var(--card-border);
    border-radius: 20px;
    padding: 22px 24px;
    background: var(--card-bg);
    backdrop-filter: blur(16px);
    margin-bottom: 16px;
  }
  .studio-title {
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--page-muted);
    margin-bottom: 12px;
  }
  .toolbar {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  button.ctrl {
    font: inherit;
    font-size: 13px;
    font-weight: 600;
    padding: 7px 14px;
    border-radius: 10px;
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
    <span class="eyebrow">TONGJI AI · DSH WIDGET v${pkg.version}</span>
    <h1>轻盈毛玻璃浮窗，<br>把积分与 Token 尽收眼底。</h1>
    <p class="lead">右下角挂载的是真实 Shadow DOM 组件。支持四边磁吸拖拽、圆环进度胶囊、Token 缓存构成条与三栏设置抽屉。</p>

    <div class="studio-card">
      <div class="studio-title">宿主页面外观切换</div>
      <div class="toolbar">
        <button class="ctrl active" type="button" data-host-theme="dark">深色宿主背景</button>
        <button class="ctrl" type="button" data-host-theme="light">浅色宿主背景</button>
      </div>
    </div>

    ${demo ? `
    <div class="studio-card">
      <div class="studio-title">交互式状态演练（模拟数据）</div>
      <div class="toolbar">
        <button class="ctrl ${demoScenario === 'normal' ? 'active' : ''}" type="button" data-scenario="normal">正常套餐额度</button>
        <button class="ctrl ${demoScenario === 'low' ? 'active' : ''}" type="button" data-scenario="low">低积分预警</button>
        <button class="ctrl ${demoScenario === 'update' ? 'active' : ''}" type="button" data-scenario="update">发现新版本 (v${nextDemoVersion})</button>
        <button class="ctrl ${demoScenario === 'auth' ? 'active' : ''}" type="button" data-scenario="auth">登录待验证</button>
      </div>
    </div>` : `
    <div class="studio-card">
      <div class="studio-title">实时模式</div>
      <div style="font-size:13.5px;color:var(--page-muted)">当前连接本机共享凭据实时查询同济 AI 平台。如需体验全部模拟状态，可使用 <code>node scripts/preview.mjs --demo</code> 启动。</div>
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
  console.log(`同济 AI 浮窗预览工作台${demo ? '（模拟演示模式）' : '（实时查询模式）'}：http://127.0.0.1:${server.address().port}`);
});
process.on('SIGINT', () => {
  service.dispose();
  updateChecker.dispose();
  void autoLogin?.dispose();
  server.close();
});
