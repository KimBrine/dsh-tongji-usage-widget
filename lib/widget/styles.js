export const WIDGET_STYLES = `
  :host {
    --bg: rgba(255, 255, 255, 0.90);
    --bg-solid: #ffffff;
    --surface: #f4f8f8;
    --surface-hover: #eaf1f1;
    --surface-elevated: #ffffff;
    --fg: #0f2128;
    --fg-secondary: #3b535c;
    --muted: #688088;
    --line: rgba(15, 45, 52, 0.10);
    --line-strong: rgba(15, 45, 52, 0.16);
    --accent: #0b877d;
    --accent-strong: #086e66;
    --accent-gradient: linear-gradient(135deg, #0ea394 0%, #087a72 100%);
    --accent-soft: rgba(11, 135, 125, 0.11);
    --accent-border: rgba(11, 135, 125, 0.28);
    --hero-glow: radial-gradient(140px 90px at 18% 12%, rgba(14, 163, 148, 0.14), transparent 72%);
    --warn: #9a5b0c;
    --warn-bg: rgba(245, 158, 11, 0.13);
    --warn-border: rgba(217, 119, 6, 0.28);
    --warn-fill: linear-gradient(90deg, #e59324 0%, #d47113 100%);
    --danger: #b43432;
    --danger-bg: rgba(225, 65, 62, 0.11);
    --danger-border: rgba(210, 56, 53, 0.26);
    --tok-in: #0ea394;
    --tok-cache: #3b82f6;
    --tok-out: #8b5cf6;
    --shadow-card: 0 18px 46px -10px rgba(10, 34, 41, 0.18), 0 4px 14px -2px rgba(10, 34, 41, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.75);
    --shadow-pill: 0 10px 28px -6px rgba(10, 34, 41, 0.20), 0 2px 8px rgba(10, 34, 41, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.8);
    --shadow-drag: 0 26px 60px -12px rgba(10, 34, 41, 0.28), 0 8px 20px rgba(10, 34, 41, 0.12);
    font: 12.5px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI Variable", "Segoe UI", "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif;
    color: var(--fg);
    color-scheme: light;
    box-sizing: border-box;
    -webkit-font-smoothing: antialiased;
  }

  @media (prefers-color-scheme: dark) {
    :host(:not([data-theme="light"])) {
      --bg: rgba(16, 26, 32, 0.88);
      --bg-solid: #121e24;
      --surface: rgba(255, 255, 255, 0.055);
      --surface-hover: rgba(255, 255, 255, 0.095);
      --surface-elevated: rgba(255, 255, 255, 0.075);
      --fg: #eaf3f2;
      --fg-secondary: #b9cdcf;
      --muted: #849ea3;
      --line: rgba(255, 255, 255, 0.09);
      --line-strong: rgba(255, 255, 255, 0.15);
      --accent: #3dd9bf;
      --accent-strong: #27bfa6;
      --accent-gradient: linear-gradient(135deg, #47e3c8 0%, #1cb59e 100%);
      --accent-soft: rgba(61, 217, 191, 0.13);
      --accent-border: rgba(61, 217, 191, 0.30);
      --hero-glow: radial-gradient(160px 100px at 18% 12%, rgba(61, 217, 191, 0.15), transparent 74%);
      --warn: #f4c16d;
      --warn-bg: rgba(245, 166, 35, 0.15);
      --warn-border: rgba(245, 166, 35, 0.30);
      --warn-fill: linear-gradient(90deg, #f5b041 0%, #e67e22 100%);
      --danger: #f79895;
      --danger-bg: rgba(239, 83, 80, 0.16);
      --danger-border: rgba(239, 83, 80, 0.32);
      --tok-in: #3dd9bf;
      --tok-cache: #60a5fa;
      --tok-out: #a78bfa;
      --shadow-card: 0 22px 54px -10px rgba(0, 0, 0, 0.52), 0 6px 18px rgba(0, 0, 0, 0.30), inset 0 1px 0 rgba(255, 255, 255, 0.08);
      --shadow-pill: 0 12px 32px -6px rgba(0, 0, 0, 0.50), 0 3px 10px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.09);
      --shadow-drag: 0 28px 66px -10px rgba(0, 0, 0, 0.65), 0 10px 24px rgba(0, 0, 0, 0.36);
      color-scheme: dark;
    }
  }

  :host([data-theme="dark"]) {
    --bg: rgba(16, 26, 32, 0.88);
    --bg-solid: #121e24;
    --surface: rgba(255, 255, 255, 0.055);
    --surface-hover: rgba(255, 255, 255, 0.095);
    --surface-elevated: rgba(255, 255, 255, 0.075);
    --fg: #eaf3f2;
    --fg-secondary: #b9cdcf;
    --muted: #849ea3;
    --line: rgba(255, 255, 255, 0.09);
    --line-strong: rgba(255, 255, 255, 0.15);
    --accent: #3dd9bf;
    --accent-strong: #27bfa6;
    --accent-gradient: linear-gradient(135deg, #47e3c8 0%, #1cb59e 100%);
    --accent-soft: rgba(61, 217, 191, 0.13);
    --accent-border: rgba(61, 217, 191, 0.30);
    --hero-glow: radial-gradient(160px 100px at 18% 12%, rgba(61, 217, 191, 0.15), transparent 74%);
    --warn: #f4c16d;
    --warn-bg: rgba(245, 166, 35, 0.15);
    --warn-border: rgba(245, 166, 35, 0.30);
    --warn-fill: linear-gradient(90deg, #f5b041 0%, #e67e22 100%);
    --danger: #f79895;
    --danger-bg: rgba(239, 83, 80, 0.16);
    --danger-border: rgba(239, 83, 80, 0.32);
    --tok-in: #3dd9bf;
    --tok-cache: #60a5fa;
    --tok-out: #a78bfa;
    --shadow-card: 0 22px 54px -10px rgba(0, 0, 0, 0.52), 0 6px 18px rgba(0, 0, 0, 0.30), inset 0 1px 0 rgba(255, 255, 255, 0.08);
    --shadow-pill: 0 12px 32px -6px rgba(0, 0, 0, 0.50), 0 3px 10px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.09);
    --shadow-drag: 0 28px 66px -10px rgba(0, 0, 0, 0.65), 0 10px 24px rgba(0, 0, 0, 0.36);
    color-scheme: dark;
  }

  *, *::before, *::after {
    box-sizing: border-box;
  }

  [hidden] {
    display: none !important;
  }

  button, input, select {
    font: inherit;
    color: inherit;
  }

  button {
    cursor: pointer;
    border: 0;
    background: transparent;
    transition: background-color 0.16s ease, color 0.16s ease, border-color 0.16s ease, transform 0.14s ease, opacity 0.16s ease, box-shadow 0.16s ease;
  }

  button:active:not(:disabled) {
    transform: scale(0.97);
  }

  button:disabled {
    cursor: not-allowed;
    opacity: 0.44;
  }

  button:focus-visible,
  a:focus-visible,
  select:focus-visible,
  input:focus-visible,
  [data-drag]:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  @keyframes tj-spin {
    to { transform: rotate(360deg); }
  }

  @keyframes tj-pulse {
    0%, 100% { opacity: 1; transform: scale(1); }
    50% { opacity: 0.45; transform: scale(0.86); }
  }

  @keyframes tj-panel-in {
    from { opacity: 0; transform: translateY(-4px); }
    to { opacity: 1; transform: translateY(0); }
  }

  .card {
    width: 312px;
    max-width: calc(100vw - 16px);
    border: 1px solid var(--line-strong);
    border-radius: 20px;
    background: var(--bg);
    backdrop-filter: blur(22px) saturate(165%);
    -webkit-backdrop-filter: blur(22px) saturate(165%);
    box-shadow: var(--shadow-card);
    overflow-x: hidden;
    overflow-y: auto;
    scrollbar-width: thin;
    scrollbar-color: var(--line-strong) transparent;
    transition: box-shadow 0.2s ease, border-color 0.2s ease;
  }

  .card[data-health="low"] {
    --hero-glow: radial-gradient(155px 95px at 18% 12%, rgba(245, 158, 11, 0.16), transparent 74%);
  }

  .card[data-health="error"] {
    --hero-glow: radial-gradient(155px 95px at 18% 12%, rgba(235, 77, 75, 0.15), transparent 74%);
  }

  /* Header */
  .header {
    display: flex;
    align-items: center;
    gap: 9px;
    padding: 12px 13px 10px;
    cursor: grab;
    touch-action: none;
    user-select: none;
    border-bottom: 1px solid var(--line);
    background: linear-gradient(180deg, rgba(255, 255, 255, 0.04), transparent);
  }

  .header:active {
    cursor: grabbing;
  }

  .brand-mark {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    border-radius: 10px;
    background: var(--accent-soft);
    border: 1px solid var(--accent-border);
    color: var(--accent);
    flex: none;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.2);
  }

  .brand-mark svg {
    width: 16px;
    height: 16px;
  }

  .brand-copy {
    flex: 1;
    min-width: 0;
  }

  .title-row {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .title {
    font-size: 12.5px;
    font-weight: 700;
    letter-spacing: 0.02em;
    line-height: 1.2;
  }

  .subtitle {
    display: block;
    font-size: 10.5px;
    color: var(--muted);
    font-weight: 450;
    line-height: 1.25;
    margin-top: 1px;
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: 3px;
  }

  .icon-btn {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    padding: 0;
    border-radius: 9px;
    color: var(--fg-secondary);
    background: transparent;
  }

  .icon-btn svg {
    width: 15px;
    height: 15px;
  }

  .icon-btn:hover:not(:disabled) {
    background: var(--surface-hover);
    color: var(--fg);
  }

  .icon-btn[aria-expanded="true"] {
    background: var(--accent-soft);
    color: var(--accent);
  }

  .icon-btn.spinning svg {
    animation: tj-spin 0.85s linear infinite;
  }

  /* Hero Body */
  .body {
    padding: 13px 15px 13px;
    background-image: var(--hero-glow);
  }

  .hero-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .balance-label {
    color: var(--muted);
    font-size: 11px;
    font-weight: 500;
    letter-spacing: 0.02em;
  }

  .plan-badge {
    display: inline-flex;
    align-items: center;
    max-width: 148px;
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--surface);
    border: 1px solid var(--line);
    color: var(--fg-secondary);
    font-size: 10.5px;
    font-weight: 550;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .balance-row {
    display: flex;
    align-items: baseline;
    gap: 6px;
    margin: 4px 0 9px;
  }

  .balance {
    font-size: 34px;
    font-weight: 760;
    line-height: 1.08;
    letter-spacing: -0.04em;
    font-variant-numeric: tabular-nums;
  }

  .unit {
    font-size: 11.5px;
    font-weight: 500;
    color: var(--muted);
  }

  /* Progress */
  .progress-wrap {
    margin: 4px 0 11px;
  }

  .progress {
    height: 6px;
    background: var(--surface);
    border-radius: 999px;
    overflow: hidden;
    margin-bottom: 6px;
    box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.06);
  }

  .progress > span {
    display: block;
    background: var(--accent-gradient);
    height: 100%;
    width: 0;
    border-radius: 999px;
    transition: width 0.45s cubic-bezier(0.22, 1, 0.36, 1);
  }

  .progress.low > span {
    background: var(--warn-fill);
  }

  .progress-text {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 10.5px;
    color: var(--muted);
    gap: 8px;
    font-variant-numeric: tabular-nums;
  }

  /* Bento Summary Tiles */
  .bento-row {
    display: grid;
    grid-template-columns: 1.15fr 0.85fr;
    gap: 8px;
    margin-top: 10px;
  }

  .bento-tile {
    padding: 9px 10px;
    border-radius: 12px;
    background: var(--surface);
    border: 1px solid var(--line);
    min-width: 0;
  }

  .bento-label {
    display: block;
    font-size: 10px;
    color: var(--muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .bento-value {
    display: flex;
    align-items: baseline;
    gap: 3px;
    margin-top: 2px;
    font-size: 15px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    line-height: 1.25;
  }

  .bento-value small {
    font-size: 10px;
    font-weight: 450;
    color: var(--muted);
  }

  .budget-meter {
    height: 3px;
    border-radius: 99px;
    background: var(--line);
    overflow: hidden;
    margin-top: 6px;
  }

  .budget-meter > span {
    display: block;
    height: 100%;
    border-radius: 99px;
    background: var(--accent);
    transition: width 0.35s ease;
  }

  .budget-meter.over > span {
    background: var(--warn-fill);
  }

  /* Notices & Callouts */
  .notice {
    font-size: 11px;
    line-height: 1.45;
    padding: 8px 10px;
    border-radius: 11px;
    margin-top: 10px;
    color: var(--warn);
    background: var(--warn-bg);
    border: 1px solid var(--warn-border);
    overflow-wrap: anywhere;
  }

  .notice.error {
    color: var(--danger);
    background: var(--danger-bg);
    border-color: var(--danger-border);
  }

  .notice.info {
    color: var(--accent);
    background: var(--accent-soft);
    border-color: var(--accent-border);
  }

  .update-notice {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
    margin-top: 10px;
    padding: 9px 11px;
    border: 1px solid var(--accent-border);
    border-radius: 12px;
    background: var(--accent-soft);
    color: var(--accent);
    font-size: 11px;
  }

  .update-notice-summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-weight: 600;
  }

  .update-notice span {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .update-notice a {
    white-space: nowrap;
  }

  /* Status & Footer Actions */
  .footer-bar {
    margin-top: 11px;
    padding-top: 10px;
    border-top: 1px solid var(--line);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .status {
    display: flex;
    gap: 6px;
    align-items: center;
    min-width: 0;
    font-size: 10.5px;
    color: var(--muted);
  }

  .dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--accent);
    flex: none;
    box-shadow: 0 0 0 2px var(--accent-soft);
  }

  .dot.busy {
    animation: tj-pulse 1.2s ease-in-out infinite;
  }

  .dot.stale {
    background: #d9822b;
    box-shadow: 0 0 0 2px var(--warn-bg);
  }

  .status-text {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .quota-actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    padding: 5.5px 11px;
    border: 1px solid var(--line-strong);
    border-radius: 9px;
    background: var(--surface-elevated);
    font-size: 11px;
    font-weight: 550;
    color: var(--fg);
  }

  .button:hover:not(:disabled) {
    background: var(--surface-hover);
  }

  .button.primary {
    background: var(--accent-gradient);
    color: #ffffff;
    border-color: transparent;
    box-shadow: 0 2px 8px rgba(11, 135, 125, 0.25);
  }

  :host([data-theme="dark"]) .button.primary {
    color: #082824;
    font-weight: 650;
  }

  @media (prefers-color-scheme: dark) {
    :host(:not([data-theme="light"])) .button.primary {
      color: #082824;
      font-weight: 650;
    }
  }

  .button.primary:hover:not(:disabled) {
    filter: brightness(1.05);
  }

  .text-button {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    color: var(--accent);
    background: transparent;
    padding: 2px 4px;
    border-radius: 6px;
    font-size: 11px;
    font-weight: 550;
    text-decoration: none;
    flex: none;
  }

  .text-button:hover:not(:disabled) {
    background: var(--accent-soft);
  }

  /* Expandable Drawers */
  .details,
  .settings,
  .setup {
    border-top: 1px solid var(--line);
    padding: 13px 15px 15px;
    animation: tj-panel-in 0.18s ease-out;
  }

  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 8px;
  }

  .section-title {
    font-size: 11px;
    letter-spacing: 0.03em;
    font-weight: 700;
    color: var(--fg);
    margin-bottom: 8px;
  }

  .section-head .section-title {
    margin-bottom: 0;
  }

  .facts-card {
    padding: 9px 11px;
    border-radius: 12px;
    background: var(--surface);
    border: 1px solid var(--line);
  }

  .facts {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 6px 10px;
    margin: 0;
    font-size: 11px;
  }

  .facts dt {
    color: var(--muted);
  }

  .facts dd {
    margin: 0;
    text-align: right;
    overflow-wrap: anywhere;
    max-width: 165px;
    font-weight: 550;
    font-variant-numeric: tabular-nums;
  }

  /* Segmented Controls */
  .range-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin: 13px 0 9px;
  }

  .range-header label {
    font-size: 11px;
    font-weight: 700;
  }

  .segmented {
    display: inline-flex;
    padding: 2px;
    border-radius: 9px;
    background: var(--surface);
    border: 1px solid var(--line);
    gap: 2px;
  }

  .seg-btn {
    padding: 3px 8px;
    border-radius: 7px;
    font-size: 10.5px;
    font-weight: 550;
    color: var(--muted);
  }

  .seg-btn:hover {
    color: var(--fg);
  }

  .seg-btn[aria-selected="true"] {
    background: var(--bg-solid);
    color: var(--accent);
    font-weight: 650;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
  }

  .sr-select {
    position: absolute;
    width: 1px;
    height: 1px;
    opacity: 0;
    pointer-events: none;
  }

  /* Token Composition Visual Bar */
  .token-comp {
    margin-bottom: 9px;
    padding: 8px 10px;
    border-radius: 11px;
    background: var(--surface);
    border: 1px solid var(--line);
  }

  .token-comp-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 10px;
    color: var(--muted);
    margin-bottom: 6px;
  }

  .hit-badge {
    padding: 1px 6px;
    border-radius: 99px;
    background: var(--accent-soft);
    color: var(--accent);
    font-weight: 650;
    font-variant-numeric: tabular-nums;
  }

  .token-bar {
    display: flex;
    height: 5px;
    border-radius: 99px;
    overflow: hidden;
    background: var(--line);
    gap: 1px;
  }

  .token-bar > span {
    display: block;
    height: 100%;
    transition: width 0.35s ease;
  }

  .seg-in { background: var(--tok-in); }
  .seg-cache { background: var(--tok-cache); }
  .seg-out { background: var(--tok-out); }

  .token-legend {
    display: flex;
    gap: 10px;
    margin-top: 6px;
    font-size: 9.5px;
    color: var(--muted);
  }

  .legend-item {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }

  .legend-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
  }

  /* Per-Model List */
  .models {
    padding: 0;
    margin: 9px 0 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .models li {
    padding: 7px 9px;
    border-radius: 10px;
    background: var(--surface);
    border: 1px solid var(--line);
    font-size: 10.5px;
  }

  .model-top {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 8px;
  }

  .model-name {
    font-weight: 600;
    color: var(--fg);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 165px;
  }

  .model-cost {
    color: var(--fg-secondary);
    font-weight: 650;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .model-meta {
    display: flex;
    justify-content: space-between;
    font-size: 9.5px;
    color: var(--muted);
    margin-top: 2px;
    font-variant-numeric: tabular-nums;
  }

  .model-bar {
    height: 3px;
    border-radius: 99px;
    background: var(--line);
    overflow: hidden;
    margin-top: 5px;
  }

  .model-bar > span {
    display: block;
    height: 100%;
    border-radius: 99px;
    background: var(--accent-gradient);
  }

  .caption {
    margin-top: 8px;
    font-size: 10px;
    color: var(--muted);
    line-height: 1.5;
  }

  .warning-text {
    margin-top: 8px;
    padding: 7px 9px;
    border-radius: 9px;
    background: var(--warn-bg);
    color: var(--warn);
    font-size: 10px;
    overflow-wrap: anywhere;
  }

  /* Settings Sub-Tabs & Forms */
  .settings-tabs {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    padding: 3px;
    border-radius: 10px;
    background: var(--surface);
    border: 1px solid var(--line);
    gap: 2px;
    margin-bottom: 11px;
  }

  .settings-tabs[data-cols="2"] {
    grid-template-columns: repeat(2, 1fr);
  }

  .tab-btn {
    padding: 4.5px 6px;
    border-radius: 7px;
    font-size: 10.5px;
    font-weight: 550;
    color: var(--muted);
    text-align: center;
    white-space: nowrap;
  }

  .tab-btn:hover {
    color: var(--fg);
  }

  .tab-btn[aria-selected="true"] {
    background: var(--bg-solid);
    color: var(--accent);
    font-weight: 650;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
  }

  .setting-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-top: 8px;
    padding: 7px 10px;
    border-radius: 10px;
    background: var(--surface);
    border: 1px solid var(--line);
    font-size: 11px;
    gap: 8px;
  }

  .setting-row input,
  .setting-row select {
    width: 104px;
    min-width: 0;
    background: var(--bg-solid);
    border: 1px solid var(--line-strong);
    border-radius: 7px;
    padding: 4px 7px;
    color: var(--fg);
    font-size: 11px;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  .setting-row select {
    text-align: left;
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    align-items: center;
    gap: 7px;
    margin-top: 10px;
    flex-wrap: wrap;
  }

  .settings-message {
    color: var(--danger);
    font-size: 10.5px;
    margin-top: 6px;
    overflow-wrap: anywhere;
  }

  .settings-panel {
    animation: tj-panel-in 0.14s ease-out;
  }

  .settings-panel[data-inactive="true"] {
    display: none !important;
  }

  .auto-card {
    padding: 10px 11px;
    border-radius: 12px;
    background: var(--surface);
    border: 1px solid var(--line);
  }

  .auto-state {
    font-size: 11px;
    font-weight: 550;
    line-height: 1.45;
    overflow-wrap: anywhere;
  }

  .auto-facts {
    font-size: 10px;
    color: var(--muted);
    margin-top: 5px;
    line-height: 1.45;
    overflow-wrap: anywhere;
  }

  .pairing {
    margin-top: 10px;
    padding: 11px;
    border-radius: 12px;
    background: var(--accent-soft);
    border: 1px solid var(--accent-border);
  }

  .pair-code {
    display: block;
    margin: 6px 0;
    padding: 6px 8px;
    border-radius: 9px;
    background: var(--bg-solid);
    border: 1px solid var(--accent-border);
    font: 700 22px/1.35 "Cascadia Mono", Consolas, ui-monospace, monospace;
    letter-spacing: 4px;
    text-align: center;
    user-select: all;
    color: var(--accent);
  }

  .setup {
    font-size: 11px;
    overflow-wrap: anywhere;
  }

  .setup p {
    margin: 0 0 8px;
    line-height: 1.5;
  }

  .setup a {
    color: var(--accent);
    font-weight: 550;
  }

  .command {
    display: block;
    white-space: pre-wrap;
    word-break: break-all;
    background: var(--surface);
    border: 1px solid var(--line-strong);
    border-radius: 9px;
    padding: 8px 10px;
    font: 10.5px/1.5 "Cascadia Mono", Consolas, ui-monospace, monospace;
    user-select: text;
    max-height: 100px;
    overflow: auto;
  }

  .update-help {
    margin-right: auto;
  }

  /* Collapsed Capsule Pill */
  .pill {
    display: flex;
    align-items: center;
    gap: 7px;
    max-width: calc(100vw - 16px);
    border: 1px solid var(--line-strong);
    border-radius: 999px;
    background: var(--bg);
    backdrop-filter: blur(20px) saturate(160%);
    -webkit-backdrop-filter: blur(20px) saturate(160%);
    box-shadow: var(--shadow-pill);
    padding: 5px 10px 5px 6px;
    cursor: grab;
    touch-action: none;
    user-select: none;
    transition: transform 0.16s ease, box-shadow 0.2s ease, border-color 0.2s ease;
  }

  .pill:hover {
    border-color: var(--accent-border);
  }

  .pill:active {
    cursor: grabbing;
  }

  .pill-ring-wrap {
    position: relative;
    width: 26px;
    height: 26px;
    display: grid;
    place-items: center;
    flex: none;
  }

  .pill-ring {
    position: absolute;
    inset: 0;
    width: 26px;
    height: 26px;
    transform: rotate(-90deg);
  }

  .pill-ring-track {
    fill: none;
    stroke: var(--line-strong);
    stroke-width: 2.4;
  }

  .pill-ring-fill {
    fill: none;
    stroke: var(--accent);
    stroke-width: 2.4;
    stroke-linecap: round;
    transition: stroke-dashoffset 0.45s ease, stroke 0.2s ease;
  }

  .pill[data-health="low"] .pill-ring-fill {
    stroke: #e59324;
  }

  .pill[data-health="error"] .pill-ring-fill {
    stroke: var(--danger);
  }

  .pill-glyph {
    width: 12px;
    height: 12px;
    color: var(--accent);
  }

  .pill-value {
    font-size: 15px;
    font-weight: 740;
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.02em;
  }

  .pill-unit {
    font-size: 10px;
    color: var(--muted);
  }

  .pill-alert {
    display: inline-grid;
    place-items: center;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: var(--warn-bg);
    color: var(--warn);
    font-size: 10px;
    font-weight: 800;
  }

  .pill-update {
    padding: 1.5px 6px;
    border-radius: 999px;
    background: var(--accent-soft);
    border: 1px solid var(--accent-border);
    color: var(--accent);
    font-size: 10px;
    font-weight: 700;
    white-space: nowrap;
  }

  .pill-expand {
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    padding: 0;
    border-radius: 50%;
    color: var(--muted);
  }

  .pill-expand:hover {
    background: var(--surface-hover);
    color: var(--fg);
  }

  .pill-expand svg {
    width: 13px;
    height: 13px;
  }

  :host(.dragging) .card,
  :host(.dragging) .pill {
    box-shadow: var(--shadow-drag);
    transition: none !important;
  }

  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after {
      transition: none !important;
      animation: none !important;
    }
  }
`;
