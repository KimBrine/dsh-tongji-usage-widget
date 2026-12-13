export const WIDGET_TEMPLATE = `
  <div class="island" id="island" data-stage="capsule" data-health="healthy">
    <!-- STAGE 1: DYNAMIC ISLAND CAPSULE -->
    <div class="pill" id="pill" data-drag tabindex="0" aria-label="同济 AI 积分；回车展开，方向键移动">
      <span class="pill-ring-wrap" aria-hidden="true">
        <svg class="pill-ring" viewBox="0 0 24 24">
          <circle class="pill-ring-track" cx="12" cy="12" r="9.2"></circle>
          <circle class="pill-ring-fill" id="pill-ring-fill" cx="12" cy="12" r="9.2" stroke-dasharray="57.8" stroke-dashoffset="0"></circle>
        </svg>
        <span class="pill-core-dot" id="pill-core-dot"></span>
      </span>
      <span class="pill-value" id="pill-value">—</span>
      <span class="pill-unit" id="pill-unit">积分</span>
      <span class="pill-alert" id="pill-alert" hidden>!</span>
      <span class="pill-update" id="pill-update" hidden>新</span>
      <button class="pill-expand" id="expand" type="button" aria-label="展开积分卡片">↗</button>
    </div>

    <!-- STAGE 2 (HOVER PEEK) & STAGE 3 (PINNED PANEL) -->
    <section class="card" aria-label="同济 AI 积分灵动岛" hidden>
      <div class="header" data-drag tabindex="0" aria-label="拖动积分灵动岛；方向键移动，Shift 加速">
        <div class="island-identity">
          <span class="dot" id="status-dot"></span>
          <span class="plan-pill"><span id="balance-label">套餐本周期剩余</span> · <span id="plan">正在连接…</span></span>
        </div>
        <div class="header-actions">
          <button class="icon-btn pinned-only" id="theme-quick-toggle" type="button" aria-label="切换黑白风格" title="切换灵动黑 / 纯净白">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="4"></circle>
              <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"></path>
            </svg>
          </button>
          <button class="icon-btn" id="refresh" type="button" aria-label="刷新额度" title="刷新额度">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M21 12a9 9 0 1 1-2.64-6.36"></path>
              <polyline points="21 3 21 9 15 9"></polyline>
            </svg>
          </button>
          <button class="sr-only" id="settings-toggle" type="button" aria-label="提醒设置" aria-expanded="false">⚙</button>
          <button class="close-pill-btn pinned-only" id="collapse" type="button" aria-label="收起积分卡片" title="收起为胶囊 (Esc)">收起</button>
        </div>
      </div>

      <div class="body" id="hero-body">
        <div class="hero-line">
          <div class="balance-group">
            <span class="balance" id="balance">—</span>
            <span class="unit">积分</span>
          </div>
          <span class="pct-pill" id="remaining-percentage">剩余 —</span>
        </div>

        <div class="progress" id="progress" role="progressbar" aria-label="套餐剩余比例" aria-valuemin="0" aria-valuemax="100">
          <span id="progress-fill"></span>
        </div>

        <div class="glance-grid">
          <div class="glance-chip">
            <span class="chip-label" id="today-label">今日已用 · 平台统计</span>
            <span class="chip-value"><span id="today-cost">—</span><small>积分</small></span>
            <div class="budget-meter" id="budget-meter" hidden><span id="budget-meter-fill"></span></div>
          </div>
          <div class="glance-chip">
            <span class="chip-label">下次重置</span>
            <span class="chip-value" id="reset-short">重置日期待查询</span>
          </div>
        </div>

        <div class="notice" id="notice" role="status" aria-live="polite" hidden></div>

        <div class="update-notice" id="update-notice" role="status" aria-live="polite" hidden>
          <div class="update-notice-summary">
            <span id="update-notice-text"></span>
            <a class="text-button" id="update-link" href="https://github.com/KimBrine/dsh-tongji-usage-widget/releases/latest" target="_blank" rel="noopener noreferrer">说明 ↗</a>
          </div>
          <button class="button primary" type="button" id="install-update-notice" hidden>下载并安装更新</button>
          <div class="caption" id="install-notice-status" hidden></div>
        </div>

        <!-- Shown in Hover Peek mode: 1-click pin prompt + latest refresh timestamp -->
        <button class="peek-footer peek-only" id="peek-pin" type="button">
          <span>点击展开用量与设置</span>
          <span class="peek-status" id="peek-status-hint">移开自动收起 ›</span>
        </button>
        <div class="peek-refresh peek-only" id="peek-refresh-time">等待首次刷新</div>

        <!-- Shown in Pinned mode: clean sync status + refresh -->
        <div class="status-footer pinned-only">
          <span class="status-line" id="status">等待首次更新</span>
          <div style="display:flex;gap:6px;align-items:center">
            <button class="text-button" type="button" id="refresh-quota" title="查询最新额度，不主动更新登录">刷新额度</button>
            <button class="sr-only" type="button" id="details-toggle" aria-expanded="false">查看明细</button>
          </div>
        </div>
      </div>

      <!-- FLAT 3-TAB BAR IN PINNED MODE -->
      <div class="pinned-nav-wrap pinned-only">
        <div class="pinned-nav" role="tablist" aria-label="功能面板">
          <button class="nav-pill" type="button" id="nav-usage" role="tab" aria-selected="true">用量排行</button>
          <button class="nav-pill" type="button" id="nav-auth" role="tab" aria-selected="false">登录续期</button>
          <button class="nav-pill" type="button" id="nav-prefs" role="tab" aria-selected="false">外观与设置</button>
        </div>
      </div>

      <!-- TAB 1: USAGE LEADERBOARD -->
      <div class="details pinned-only" id="details" hidden>
        <div class="range-bar">
          <span class="range-bar-title">统计周期</span>
          <div class="segmented" role="tablist" aria-label="统计时间范围">
            <button class="seg-btn" type="button" id="range-today" role="tab" aria-selected="true">今日</button>
            <button class="seg-btn" type="button" id="range-yesterday" role="tab" aria-selected="false">昨日</button>
            <button class="seg-btn" type="button" id="range-7d" role="tab" aria-selected="false">近 7 天</button>
          </div>
          <select class="sr-only" id="range" tabindex="-1" aria-label="实际 Token 用量">
            <option value="today">今日</option>
            <option value="yesterday">昨日</option>
            <option value="7d">近 7 天</option>
          </select>
        </div>

        <div class="stat-trio">
          <div class="trio-box">
            <span class="trio-val" id="range-cost">—</span>
            <span class="trio-lbl">消耗积分</span>
          </div>
          <div class="trio-box">
            <span class="trio-val" id="tokens-total">—</span>
            <span class="trio-lbl">总 Token</span>
          </div>
          <div class="trio-box">
            <span class="trio-val" id="calls">—</span>
            <span class="trio-lbl">调用次数</span>
          </div>
        </div>

        <div class="token-comp" id="token-comp" hidden>
          <div class="token-comp-head">
            <span>Token 构成</span>
            <span class="hit-badge" id="cache-hit-rate" hidden></span>
          </div>
          <div class="token-bar">
            <span class="seg-in" id="bar-in"></span>
            <span class="seg-cache" id="bar-cache"></span>
            <span class="seg-out" id="bar-out"></span>
          </div>
          <div class="token-legend">
            <span class="legend-item"><span class="legend-dot seg-in"></span>新输入</span>
            <span class="legend-item"><span class="legend-dot seg-cache"></span>缓存命中</span>
            <span class="legend-item"><span class="legend-dot seg-out"></span>输出</span>
          </div>
        </div>

        <ul class="models" id="models"></ul>

        <details class="more-facts">
          <summary>更多账户与 Token 明细</summary>
          <dl class="facts">
            <dt>账户总积分</dt><dd id="account-total">—</dd>
            <dt>本周期已用 / 总额</dt><dd id="period-usage">—</dd>
            <dt>精确重置时间</dt><dd id="reset-full">—</dd>
            <dt>未缓存输入 / 输出</dt><dd id="tokens-io">—</dd>
            <dt>缓存输入 Token</dt><dd id="tokens-cached">—</dd>
          </dl>
        </details>
        <div class="warning-text" id="warnings" hidden></div>
      </div>

      <!-- TAB 2 (LOGIN) & TAB 3 (PREFS + UPDATES) -->
      <form class="settings pinned-only" id="settings" hidden>
        <!-- TAB 2: AUTO LOGIN -->
        <section class="settings-panel" id="auto-login-section" aria-label="自动更新登录" hidden>
          <div class="auto-card">
            <div class="auto-state" id="auto-state" role="status" aria-live="polite"></div>
            <div class="auto-facts" id="auto-expiry"></div>
            <div class="auto-facts" id="auto-last-renewal"></div>
            <div class="auto-facts" id="auto-school-login"></div>
            <div class="auto-facts" id="auto-direct-facts" hidden></div>
          </div>

          <div class="actions-grid">
            <button class="button primary full" type="button" id="auto-renew">立即更新登录</button>
            <button class="button" type="button" id="auto-pair">连接浏览器助手</button>
            <button class="button" type="button" id="auto-toggle">启用</button>
          </div>

          <div class="pairing" id="pairing" hidden>
            <div class="caption" style="margin-top:0;color:var(--fg)">打开浏览器扩展“同济 AI 登录助手”，输入 8 位连接码：</div>
            <code class="pair-code" id="pair-code"></code>
            <div class="caption" id="pair-expiry"></div>
            <div class="actions" style="justify-content:center"><button class="button primary" type="button" id="copy-pair-code">复制连接码</button></div>
          </div>

          <div class="captcha-panel" id="captcha-panel" hidden>
            <div class="caption" id="captcha-prompt" style="margin-top:0;color:var(--fg)">同济统一认证需要图形验证码：</div>
            <div class="captcha-row">
              <img class="captcha-img" id="captcha-image" alt="同济统一认证验证码">
              <button class="text-button" type="button" id="captcha-refresh">换一张</button>
            </div>
            <div class="captcha-input-row">
              <input class="captcha-input" id="captcha-code" type="text" autocomplete="off" maxlength="16" placeholder="输入验证码">
              <button class="button primary" type="button" id="captcha-submit">提交</button>
              <button class="button" type="button" id="captcha-cancel">取消</button>
            </div>
          </div>

          <div class="captcha-panel" id="sms-panel" hidden>
            <div class="caption" id="sms-prompt" style="margin-top:0;color:var(--fg)">同济统一认证需要二次验证：</div>
            <div class="sms-method-row">
              <select class="sms-select" id="sms-method" aria-label="验证方式"></select>
              <button class="button" type="button" id="sms-send">发送验证码</button>
            </div>
            <div class="caption" id="sms-status" hidden style="margin-top:6px"></div>
            <div class="captcha-input-row">
              <input class="captcha-input" id="sms-code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="8" placeholder="输入短信或邮箱验证码">
              <button class="button primary" type="button" id="sms-submit">提交</button>
              <button class="button" type="button" id="sms-cancel">取消</button>
            </div>
          </div>

          <details class="more-facts">
            <summary id="extension-summary">首次配对说明与扩展目录</summary>
            <div class="caption" id="direct-cli-guide" hidden></div>
            <div class="caption" id="extension-guide">首次使用：在 Edge 的 edge://extensions 或 Chrome 的 chrome://extensions 开启开发者模式，加载同一个 browser-extension 文件夹，再打开助手输入连接码。令牌有效时复用，失效后自动登录。</div>
            <div class="actions">
              <button class="text-button" type="button" id="auto-pair-fallback" hidden>连接备用浏览器助手</button>
              <button class="text-button" type="button" id="copy-extension-path">复制助手文件夹路径</button>
            </div>
          </details>
          <div class="settings-message" id="auto-action-message" role="status"></div>
        </section>

        <!-- FALLBACK SETUP WHEN NO AUTO-LOGIN OR UNCONFIGURED -->
        <div class="settings-panel" id="setup-panel">
          <div class="setup" id="setup" style="border:0;padding:0" hidden>
            <div class="auto-card">
              <div class="auto-state" id="setup-message">请更新登录后再刷新积分。</div>
            </div>
            <div class="actions">
              <button class="button primary" type="button" id="setup-auto-settings">自动登录设置</button>
              <button class="text-button" type="button" id="manual-toggle" aria-expanded="false">终端手动导入</button>
            </div>
            <div id="manual-setup" hidden>
              <div class="caption">登录 <a href="https://agi.tongji.edu.cn/models/hub" target="_blank" rel="noopener noreferrer" style="color:var(--accent)">同济 AI 平台</a> 后，在本机终端执行：</div>
              <code class="command" id="setup-command"></code>
              <div class="actions"><button class="button" type="button" id="copy-command">复制导入命令</button></div>
            </div>
          </div>
        </div>

        <!-- TAB 3: APPEARANCE, ALERTS & VERSION -->
        <div class="settings-panel" id="panel-prefs">
          <div class="section-label">浮窗视觉风格</div>
          <div class="theme-pills" role="radiogroup" aria-label="浮窗视觉风格">
            <button class="theme-pill" type="button" id="theme-dark" role="radio" aria-checked="true">灵动黑</button>
            <button class="theme-pill" type="button" id="theme-light" role="radio" aria-checked="false">纯净白</button>
            <button class="theme-pill" type="button" id="theme-auto" role="radio" aria-checked="false">跟随页面</button>
          </div>
          <select class="sr-only" id="theme-mode" tabindex="-1">
            <option value="dark">灵动黑</option>
            <option value="light">纯净白</option>
            <option value="auto">跟随页面</option>
          </select>

          <div class="section-label" style="margin-top:11px">额度提醒（填 0 关闭）</div>
          <label class="setting-row">低积分提醒阈值<input id="low-balance" type="number" min="0" max="1000000000" step="any" inputmode="decimal" required></label>
          <label class="setting-row">每日消耗预算<input id="daily-budget" type="number" min="0" max="1000000000" step="any" inputmode="decimal" required></label>
          <div class="settings-message" id="settings-message" role="status"></div>
          <div class="actions">
            <button class="button" type="button" id="reset-position">回到右下角</button>
            <button class="button primary" type="submit">保存偏好</button>
          </div>

          <section class="divider-block" id="update-section" aria-label="版本更新">
            <div class="section-label">插件版本</div>
            <div class="auto-card">
              <div class="auto-state" id="update-current"></div>
              <div class="auto-facts" id="update-status" role="status" aria-live="polite"></div>
              <div class="auto-facts" id="update-checked-at"></div>
            </div>
            <div class="settings-message" id="update-error" role="status" hidden></div>
            <div class="caption" id="install-status" role="status" aria-live="polite" hidden></div>
            <div class="caption" id="install-help">点击后下载并安装新版，完成后重启 DSH 生效。</div>
            <div class="actions">
              <a class="text-button" style="margin-right:auto" id="update-help" href="https://github.com/KimBrine/dsh-tongji-usage-widget/releases/latest" target="_blank" rel="noopener noreferrer">手动下载 ↗</a>
              <button class="button" type="button" id="check-update">检查更新</button>
              <button class="button primary" type="button" id="install-update" hidden>下载并安装更新</button>
            </div>
          </section>
        </div>
      </form>
    </section>
  </div>
`;
