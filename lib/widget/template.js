export const WIDGET_TEMPLATE = `
  <section class="card" aria-label="同济 AI 积分监控">
    <div class="header" data-drag tabindex="0" aria-label="拖动积分卡片；方向键移动，Shift 加速">
      <span class="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <polygon points="12 2 21 12 12 22 3 12 12 2"></polygon>
          <circle cx="12" cy="12" r="3"></circle>
        </svg>
      </span>
      <div class="brand-copy">
        <div class="title-row"><span class="title">同济 AI</span></div>
        <span class="subtitle">积分与用量监控</span>
      </div>
      <div class="header-actions">
        <button class="icon-btn" id="refresh" type="button" aria-label="刷新额度" title="刷新额度">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M21 12a9 9 0 1 1-2.64-6.36"></path>
            <polyline points="21 3 21 9 15 9"></polyline>
          </svg>
        </button>
        <button class="icon-btn" id="settings-toggle" type="button" aria-label="偏好与连接设置" aria-expanded="false" title="偏好与连接设置">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="3"></circle>
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"></path>
          </svg>
        </button>
        <button class="icon-btn" id="collapse" type="button" aria-label="收起积分卡片" title="收起为胶囊">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
            <line x1="5" y1="12" x2="19" y2="12"></line>
          </svg>
        </button>
      </div>
    </div>

    <div class="body">
      <div class="hero-meta">
        <div class="balance-label" id="balance-label">套餐本周期剩余</div>
        <div class="plan-badge" id="plan">正在连接平台…</div>
      </div>
      <div class="balance-row">
        <span class="balance" id="balance">—</span>
        <span class="unit">积分</span>
      </div>

      <div class="progress-wrap">
        <div class="progress" id="progress" role="progressbar" aria-label="套餐剩余比例" aria-valuemin="0" aria-valuemax="100">
          <span id="progress-fill"></span>
        </div>
        <div class="progress-text">
          <span id="remaining-percentage">剩余 —</span>
          <span id="reset-short">重置日期待查询</span>
        </div>
      </div>

      <div class="bento-row">
        <div class="bento-tile">
          <span class="bento-label" id="today-label">今日已用 · 平台统计</span>
          <span class="bento-value"><span id="today-cost">—</span><small>积分</small></span>
          <div class="budget-meter" id="budget-meter" hidden><span id="budget-meter-fill"></span></div>
        </div>
        <div class="bento-tile">
          <span class="bento-label" id="quick-secondary-label">今日调用 · Token</span>
          <span class="bento-value"><span id="quick-secondary-value">—</span><small id="quick-secondary-unit"></small></span>
        </div>
      </div>

      <div class="notice" id="notice" role="status" aria-live="polite" hidden></div>

      <div class="update-notice" id="update-notice" role="status" aria-live="polite" hidden>
        <div class="update-notice-summary">
          <span id="update-notice-text"></span>
          <a class="text-button" id="update-link" href="https://github.com/KimBrine/dsh-tongji-usage-widget/releases/latest" target="_blank" rel="noopener noreferrer">版本说明 ↗</a>
        </div>
        <button class="button primary" type="button" id="install-update-notice" hidden>下载并安装更新</button>
        <div class="caption" id="install-notice-status" hidden></div>
      </div>

      <div class="footer-bar">
        <div class="status">
          <span class="dot" id="status-dot"></span>
          <span class="status-text" id="status">等待首次更新</span>
        </div>
        <div class="quota-actions">
          <button class="button" type="button" id="refresh-quota" title="查询最新额度，不主动更新登录">刷新额度</button>
          <button class="text-button" type="button" id="details-toggle" aria-expanded="false">查看明细</button>
        </div>
      </div>
    </div>

    <div class="details" id="details" hidden>
      <div class="section-title">积分概览</div>
      <div class="facts-card">
        <dl class="facts">
          <dt>账户总积分</dt><dd id="account-total">—</dd>
          <dt>本周期已用 / 总额</dt><dd id="period-usage">—</dd>
          <dt>下次重置</dt><dd id="reset-full">—</dd>
        </dl>
      </div>

      <div class="range-header">
        <label for="range">实际 Token 用量</label>
        <div class="segmented" role="tablist" aria-label="统计时间范围">
          <button class="seg-btn" type="button" id="range-today" data-range="today" role="tab" aria-selected="true">今日</button>
          <button class="seg-btn" type="button" id="range-yesterday" data-range="yesterday" role="tab" aria-selected="false">昨日</button>
          <button class="seg-btn" type="button" id="range-7d" data-range="7d" role="tab" aria-selected="false">近 7 天</button>
        </div>
        <select class="sr-select" id="range" tabindex="-1">
          <option value="today">今日</option>
          <option value="yesterday">昨日</option>
          <option value="7d">近 7 天</option>
        </select>
      </div>

      <div class="token-comp" id="token-comp" hidden>
        <div class="token-comp-head">
          <span>Token 构成占比</span>
          <span class="hit-badge" id="cache-hit-rate" hidden></span>
        </div>
        <div class="token-bar">
          <span class="seg-in" id="bar-in"></span>
          <span class="seg-cache" id="bar-cache"></span>
          <span class="seg-out" id="bar-out"></span>
        </div>
        <div class="token-legend">
          <span class="legend-item"><span class="legend-dot seg-in"></span>未缓存输入</span>
          <span class="legend-item"><span class="legend-dot seg-cache"></span>缓存命中</span>
          <span class="legend-item"><span class="legend-dot seg-out"></span>模型输出</span>
        </div>
      </div>

      <div class="facts-card">
        <dl class="facts">
          <dt>统计积分消耗</dt><dd id="range-cost">—</dd>
          <dt>Token 总计</dt><dd id="tokens-total">—</dd>
          <dt>未缓存输入 / 输出</dt><dd id="tokens-io">—</dd>
          <dt>缓存输入</dt><dd id="tokens-cached">—</dd>
          <dt>调用次数</dt><dd id="calls">—</dd>
        </dl>
      </div>

      <ul class="models" id="models"></ul>
      <div class="caption">Token 总计由未缓存输入、缓存输入和输出组成。统计为平台账户范围，包含其他客户端的使用；所选范围不等同于套餐重置周期。</div>
      <div class="warning-text" id="warnings" hidden></div>
    </div>

    <form class="settings" id="settings" hidden>
      <div class="settings-tabs" id="settings-tabs" role="tablist" aria-label="设置分组">
        <button class="tab-btn" type="button" id="tab-alerts" role="tab" aria-selected="true">提醒与外观</button>
        <button class="tab-btn" type="button" id="tab-auth" role="tab" aria-selected="false">自动登录</button>
        <button class="tab-btn" type="button" id="tab-updates" role="tab" aria-selected="false">版本更新</button>
      </div>

      <div class="settings-panel" id="panel-alerts">
        <div class="section-title">提醒与界面偏好</div>
        <label class="setting-row">低积分阈值<input id="low-balance" type="number" min="0" max="1000000000" step="any" inputmode="decimal" required></label>
        <label class="setting-row">每日积分预算<input id="daily-budget" type="number" min="0" max="1000000000" step="any" inputmode="decimal" required></label>
        <label class="setting-row">外观主题
          <select id="theme-mode">
            <option value="auto">跟随系统与页面</option>
            <option value="light">浅色毛玻璃</option>
            <option value="dark">深色黑曜石</option>
          </select>
        </label>
        <div class="caption">阈值填 0 关闭对应提醒。偏好仅保存在当前浏览器，余额与登录令牌不会存入浏览器。</div>
        <div class="settings-message" id="settings-message" role="status"></div>
        <div class="actions">
          <button class="button" type="button" id="reset-position">复位位置</button>
          <button class="button primary" type="submit">保存设置</button>
        </div>
      </div>

      <section class="settings-panel" id="auto-login-section" aria-label="自动更新登录" hidden>
        <div class="section-title">自动更新登录</div>
        <div class="auto-card">
          <div class="auto-state" id="auto-state" role="status" aria-live="polite"></div>
          <div class="auto-facts" id="auto-expiry"></div>
          <div class="auto-facts" id="auto-last-renewal"></div>
          <div class="auto-facts" id="auto-school-login"></div>
        </div>
        <div class="actions">
          <button class="button" type="button" id="auto-pair">连接浏览器助手</button>
          <button class="button" type="button" id="auto-toggle">启用</button>
          <button class="button primary" type="button" id="auto-renew">立即更新登录</button>
        </div>
        <div class="pairing" id="pairing" hidden>
          <div class="caption">在要连接的浏览器中打开“同济 AI 登录助手”，输入这 8 位连接码：</div>
          <code class="pair-code" id="pair-code"></code>
          <div class="caption" id="pair-expiry"></div>
          <div class="actions"><button class="button" type="button" id="copy-pair-code">复制连接码</button></div>
        </div>
        <div class="caption" id="extension-guide">首次使用：在 Edge 的 edge://extensions 或 Chrome 的 chrome://extensions 开启开发者模式，加载同一个 browser-extension 文件夹，再打开助手输入连接码。令牌有效时复用，失效后自动登录。</div>
        <div class="actions"><button class="text-button" type="button" id="copy-extension-path">复制助手文件夹路径</button></div>
        <div class="settings-message" id="auto-action-message" role="status"></div>
      </section>

      <section class="settings-panel" id="update-section" aria-label="版本更新">
        <div class="section-title">版本更新</div>
        <div class="auto-card">
          <div class="auto-state" id="update-current"></div>
          <div class="auto-facts" id="update-status" role="status" aria-live="polite"></div>
          <div class="auto-facts" id="update-checked-at"></div>
        </div>
        <div class="settings-message" id="update-error" role="status" hidden></div>
        <div class="caption" id="install-status" role="status" aria-live="polite" hidden></div>
        <div class="caption" id="install-help">点击后下载并安装新版，完成后重启 DSH 生效；浏览器助手如有更新，需在扩展管理页重新加载。</div>
        <div class="actions">
          <a class="text-button update-help" id="update-help" href="https://github.com/KimBrine/dsh-tongji-usage-widget/releases/latest" target="_blank" rel="noopener noreferrer">手动下载 ↗</a>
          <button class="button" type="button" id="check-update">检查更新</button>
          <button class="button primary" type="button" id="install-update" hidden>下载并安装更新</button>
        </div>
      </section>
    </form>

    <div class="setup" id="setup" hidden>
      <p id="setup-message">请更新登录后再刷新积分。</p>
      <div class="actions">
        <button class="button primary" type="button" id="setup-auto-settings">自动登录设置</button>
        <button class="text-button" type="button" id="manual-toggle" aria-expanded="false">手动导入备用</button>
      </div>
      <div id="manual-setup" hidden>
        <p style="margin-top:10px">在 <a href="https://agi.tongji.edu.cn/models/hub" target="_blank" rel="noopener noreferrer">同济 AI 平台</a>登录，然后在本机终端导入 access_token：</p>
        <code class="command" id="setup-command"></code>
        <div class="actions"><button class="button" type="button" id="copy-command">复制导入命令</button></div>
        <div class="caption">令牌只粘贴到本机导入终端，请勿发到聊天中。完成后点击刷新。</div>
      </div>
    </div>
  </section>

  <div class="pill" id="pill" data-drag tabindex="0" aria-label="同济 AI 积分；回车展开，方向键移动" hidden>
    <span class="pill-ring-wrap" aria-hidden="true">
      <svg class="pill-ring" viewBox="0 0 26 26">
        <circle class="pill-ring-track" cx="13" cy="13" r="10.5"></circle>
        <circle class="pill-ring-fill" id="pill-ring-fill" cx="13" cy="13" r="10.5" stroke-dasharray="65.97" stroke-dashoffset="0"></circle>
      </svg>
      <svg class="pill-glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
        <polygon points="12 3 20 12 12 21 4 12 12 3"></polygon>
      </svg>
    </span>
    <span class="pill-value" id="pill-value">—</span>
    <span class="pill-unit">积分</span>
    <span class="pill-alert" id="pill-alert" hidden>!</span>
    <span class="pill-update" id="pill-update" hidden>新</span>
    <button class="pill-expand" id="expand" type="button" aria-label="展开积分卡片" title="展开">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <polyline points="15 3 21 3 21 9"></polyline>
        <polyline points="9 21 3 21 3 15"></polyline>
        <line x1="21" y1="3" x2="14" y2="10"></line>
        <line x1="3" y1="21" x2="10" y2="14"></line>
      </svg>
    </button>
  </div>
`;
