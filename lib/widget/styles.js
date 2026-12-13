export const WIDGET_STYLES = `
  :host {
    /* Signature Dynamic Island Obsidian Dark (Default) */
    --island-bg: rgba(11, 14, 20, 0.96);
    --island-solid: #0b0e14;
    --tile-bg: rgba(255, 255, 255, 0.065);
    --tile-hover: rgba(255, 255, 255, 0.11);
    --tile-active: rgba(255, 255, 255, 0.15);
    --fg: #ffffff;
    --fg-soft: #c8d1de;
    --muted: #7f8b9c;
    --rim: rgba(255, 255, 255, 0.13);
    --rim-soft: rgba(255, 255, 255, 0.075);
    --accent: #2ce69b;
    --accent-ink: #042417;
    --accent-fill: linear-gradient(90deg, #10b981 0%, #34f5c5 100%);
    --accent-soft: rgba(44, 230, 155, 0.15);
    --accent-rim: rgba(44, 230, 155, 0.32);
    --warn: #ffb020;
    --warn-fill: linear-gradient(90deg, #f59e0b 0%, #ffd166 100%);
    --warn-soft: rgba(255, 176, 32, 0.16);
    --warn-rim: rgba(255, 176, 32, 0.34);
    --danger: #ff5c5c;
    --danger-soft: rgba(255, 92, 92, 0.16);
    --danger-rim: rgba(255, 92, 92, 0.34);
    --info: #38bdf8;
    --info-soft: rgba(56, 189, 248, 0.16);
    --info-rim: rgba(56, 189, 248, 0.34);
    --tok-in: #2ce69b;
    --tok-cache: #38bdf8;
    --tok-out: #a78bfa;
    --shadow-capsule: 0 10px 28px -4px rgba(0, 0, 0, 0.42), 0 2px 8px rgba(0, 0, 0, 0.24), inset 0 1px 0 rgba(255, 255, 255, 0.12);
    --shadow-expanded: 0 24px 60px -12px rgba(0, 0, 0, 0.58), 0 6px 20px rgba(0, 0, 0, 0.32), inset 0 1px 0 rgba(255, 255, 255, 0.11);
    --shadow-drag: 0 30px 72px -10px rgba(0, 0, 0, 0.68), 0 12px 28px rgba(0, 0, 0, 0.40);
    font: 13px/1.45 -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI Variable", "Segoe UI", "PingFang SC", "Microsoft YaHei UI", sans-serif;
    color: var(--fg);
    color-scheme: dark;
    box-sizing: border-box;
    -webkit-font-smoothing: antialiased;
  }

  /* Pure Ceramic White Mode */
  :host([data-theme="light"]) {
    --island-bg: rgba(255, 255, 255, 0.97);
    --island-solid: #ffffff;
    --tile-bg: #f2f5f9;
    --tile-hover: #e6ecf3;
    --tile-active: #dce5ef;
    --fg: #0b121e;
    --fg-soft: #334155;
    --muted: #64748b;
    --rim: rgba(15, 23, 42, 0.11);
    --rim-soft: rgba(15, 23, 42, 0.065);
    --accent: #059669;
    --accent-ink: #ffffff;
    --accent-fill: linear-gradient(90deg, #059669 0%, #10b981 100%);
    --accent-soft: rgba(16, 185, 129, 0.12);
    --accent-rim: rgba(16, 185, 129, 0.28);
    --warn: #d97706;
    --warn-fill: linear-gradient(90deg, #ea580c 0%, #f59e0b 100%);
    --warn-soft: rgba(245, 158, 11, 0.13);
    --warn-rim: rgba(245, 158, 11, 0.30);
    --danger: #e11d48;
    --danger-soft: rgba(225, 29, 72, 0.10);
    --danger-rim: rgba(225, 29, 72, 0.26);
    --info: #0284c7;
    --info-soft: rgba(2, 132, 199, 0.11);
    --info-rim: rgba(2, 132, 199, 0.26);
    --tok-in: #10b981;
    --tok-cache: #0ea5e9;
    --tok-out: #8b5cf6;
    --shadow-capsule: 0 10px 28px -6px rgba(15, 23, 42, 0.18), 0 2px 8px rgba(15, 23, 42, 0.08), inset 0 1px 0 #ffffff;
    --shadow-expanded: 0 24px 56px -12px rgba(15, 23, 42, 0.22), 0 6px 18px rgba(15, 23, 42, 0.09), inset 0 1px 0 #ffffff;
    --shadow-drag: 0 30px 68px -10px rgba(15, 23, 42, 0.28), 0 10px 24px rgba(15, 23, 42, 0.12);
    color-scheme: light;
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
    transition: background-color 0.16s ease, color 0.16s ease, transform 0.14s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.16s ease;
  }

  button:active:not(:disabled) {
    transform: scale(0.95);
  }

  button:disabled {
    cursor: not-allowed;
    opacity: 0.42;
  }

  button:focus-visible,
  a:focus-visible,
  input:focus-visible,
  select:focus-visible,
  [data-drag]:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  @keyframes di-spin {
    to { transform: rotate(360deg); }
  }

  @keyframes di-pulse {
    0%, 100% { opacity: 1; transform: scale(1); }
    50% { opacity: 0.45; transform: scale(0.82); }
  }

  @keyframes di-bloom {
    from { opacity: 0; transform: scale(0.94); }
    to { opacity: 1; transform: scale(1); }
  }

  @keyframes di-fade-up {
    from { opacity: 0; transform: translateY(4px); }
    to { opacity: 1; transform: translateY(0); }
  }

  .island {
    position: relative;
    max-width: calc(100vw - 16px);
    background: var(--island-bg);
    backdrop-filter: blur(24px) saturate(180%);
    -webkit-backdrop-filter: blur(24px) saturate(180%);
    border: 1px solid var(--rim);
    border-radius: 999px;
    box-shadow: var(--shadow-capsule);
    overflow: hidden;
    transition: box-shadow 0.25s ease, border-color 0.22s ease, background-color 0.22s ease;
  }

  .island[data-stage="peek"],
  .island[data-stage="pinned"] {
    border-radius: 26px;
    box-shadow: var(--shadow-expanded);
  }

  .island[data-health="low"] {
    border-color: var(--warn-rim);
  }

  .island[data-health="error"] {
    border-color: var(--danger-rim);
  }

  /* =========================================
     STAGE 1: COMPACT DYNAMIC CAPSULE
     ========================================= */
  .pill {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 40px;
    padding: 0 13px 0 8px;
    cursor: pointer;
    touch-action: none;
    user-select: none;
    white-space: nowrap;
  }

  .pill:active {
    cursor: grabbing;
  }

  .pill-ring-wrap {
    position: relative;
    width: 24px;
    height: 24px;
    display: grid;
    place-items: center;
    flex: none;
  }

  .pill-ring {
    position: absolute;
    inset: 0;
    width: 24px;
    height: 24px;
    transform: rotate(-90deg);
  }

  .pill-ring-track {
    fill: none;
    stroke: var(--tile-hover);
    stroke-width: 2.8;
  }

  .pill-ring-fill {
    fill: none;
    stroke: var(--accent);
    stroke-width: 2.8;
    stroke-linecap: round;
    transition: stroke-dashoffset 0.5s cubic-bezier(0.22, 1, 0.36, 1), stroke 0.2s ease;
  }

  .island[data-health="low"] .pill-ring-fill {
    stroke: var(--warn);
  }

  .island[data-health="error"] .pill-ring-fill {
    stroke: var(--danger);
  }

  .pill-core-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--accent);
    transition: background-color 0.2s ease;
  }

  .island[data-health="low"] .pill-core-dot {
    background: var(--warn);
  }

  .island[data-health="error"] .pill-core-dot {
    background: var(--danger);
  }

  .pill-core-dot.busy {
    animation: di-pulse 1s ease-in-out infinite;
  }

  .pill-value {
    font-size: 15.5px;
    font-weight: 760;
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.025em;
    line-height: 1;
  }

  .pill-unit {
    font-size: 11px;
    font-weight: 550;
    color: var(--muted);
    margin-left: -3px;
  }

  .pill-alert {
    display: inline-grid;
    place-items: center;
    width: 17px;
    height: 17px;
    border-radius: 50%;
    background: var(--warn-soft);
    color: var(--warn);
    font-size: 10.5px;
    font-weight: 800;
  }

  .island[data-health="error"] .pill-alert {
    background: var(--danger-soft);
    color: var(--danger);
  }

  .pill-update {
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--accent);
    color: var(--accent-ink);
    font-size: 10px;
    font-weight: 750;
    line-height: 1.3;
  }

  .pill-expand {
    display: none;
  }

  /* =========================================
     STAGE 2 & 3: EXPANDED ISLAND CARD
     ========================================= */
  .card {
    width: 306px;
    max-width: calc(100vw - 16px);
    overflow-x: hidden;
    overflow-y: auto;
    scrollbar-width: thin;
    scrollbar-color: var(--rim) transparent;
    animation: di-bloom 0.2s cubic-bezier(0.22, 1, 0.36, 1);
  }

  .island[data-stage="pinned"] .card {
    width: 316px;
  }

  /* Top Island Bar */
  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 13px 15px 6px;
    cursor: grab;
    touch-action: none;
    user-select: none;
  }

  .header:active {
    cursor: grabbing;
  }

  .island-identity {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
    flex: 1;
  }

  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--accent);
    flex: none;
    box-shadow: 0 0 10px var(--accent);
  }

  .dot.stale {
    background: var(--warn);
    box-shadow: 0 0 10px var(--warn);
  }

  .island[data-health="error"] .dot {
    background: var(--danger);
    box-shadow: 0 0 10px var(--danger);
  }

  .dot.busy {
    animation: di-pulse 1.1s ease-in-out infinite;
  }

  .plan-pill {
    font-size: 11.5px;
    font-weight: 650;
    color: var(--fg-soft);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex: none;
  }

  .icon-btn {
    display: grid;
    place-items: center;
    width: 27px;
    height: 27px;
    padding: 0;
    border-radius: 50%;
    background: var(--tile-bg);
    color: var(--fg-soft);
  }

  .icon-btn:hover:not(:disabled) {
    background: var(--tile-hover);
    color: var(--fg);
  }

  .icon-btn svg {
    width: 13.5px;
    height: 13.5px;
  }

  .icon-btn.spinning svg {
    animation: di-spin 0.8s linear infinite;
  }

  .close-pill-btn {
    padding: 4px 10px;
    border-radius: 999px;
    background: var(--tile-bg);
    color: var(--fg-soft);
    font-size: 11px;
    font-weight: 650;
  }

  .close-pill-btn:hover {
    background: var(--tile-hover);
    color: var(--fg);
  }

  .island[data-stage="peek"] .pinned-only {
    display: none !important;
  }

  .island[data-stage="pinned"] .peek-only {
    display: none !important;
  }

  /* Hero Readout — Big Numbers, Zero Fluff */
  .body {
    padding: 2px 16px 14px;
  }

  .hero-line {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    margin: 2px 0 8px;
  }

  .balance-group {
    display: flex;
    align-items: baseline;
    gap: 6px;
    min-width: 0;
  }

  .balance {
    font-size: 38px;
    font-weight: 800;
    line-height: 1.02;
    letter-spacing: -0.045em;
    font-variant-numeric: tabular-nums;
  }

  .island[data-stage="pinned"] .balance {
    font-size: 34px;
  }

  .unit {
    font-size: 12px;
    font-weight: 600;
    color: var(--muted);
  }

  .pct-pill {
    padding: 3px 8px;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--accent);
    font-size: 11.5px;
    font-weight: 720;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .island[data-health="low"] .pct-pill {
    background: var(--warn-soft);
    color: var(--warn);
  }

  .island[data-health="error"] .pct-pill {
    background: var(--danger-soft);
    color: var(--danger);
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
  }

  /* Vivid Energy Bar */
  .progress {
    height: 8px;
    background: var(--tile-bg);
    border-radius: 999px;
    overflow: hidden;
    margin-bottom: 12px;
  }

  .progress > span {
    display: block;
    height: 100%;
    width: 0;
    border-radius: 999px;
    background: var(--accent-fill);
    transition: width 0.5s cubic-bezier(0.22, 1, 0.36, 1);
  }

  .progress.low > span {
    background: var(--warn-fill);
  }

  /* 2 Bold Glance Chips */
  .glance-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }

  .glance-chip {
    padding: 9px 11px;
    border-radius: 15px;
    background: var(--tile-bg);
    min-width: 0;
  }

  .chip-label {
    display: block;
    font-size: 10.5px;
    font-weight: 550;
    color: var(--muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .chip-value {
    display: flex;
    align-items: baseline;
    gap: 3px;
    margin-top: 2px;
    font-size: 15px;
    font-weight: 740;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .chip-value#reset-short {
    font-size: 13.5px;
    letter-spacing: -0.015em;
  }

  .chip-value small {
    font-size: 10.5px;
    font-weight: 550;
    color: var(--muted);
  }

  .budget-meter {
    height: 3px;
    border-radius: 99px;
    background: var(--rim-soft);
    overflow: hidden;
    margin-top: 5px;
  }

  .budget-meter > span {
    display: block;
    height: 100%;
    background: var(--accent);
    border-radius: 99px;
  }

  .budget-meter.over > span {
    background: var(--warn);
  }

  /* Vivid Banner Pills */
  .notice {
    margin-top: 10px;
    padding: 8px 11px;
    border-radius: 13px;
    background: var(--warn-soft);
    border: 1px solid var(--warn-rim);
    color: var(--warn);
    font-size: 11.5px;
    font-weight: 600;
    line-height: 1.4;
    overflow-wrap: anywhere;
  }

  .notice.error {
    background: var(--danger-soft);
    border-color: var(--danger-rim);
    color: var(--danger);
  }

  .notice.info {
    background: var(--info-soft);
    border-color: var(--info-rim);
    color: var(--info);
  }

  .update-notice {
    display: flex;
    flex-direction: column;
    gap: 7px;
    margin-top: 10px;
    padding: 9px 11px;
    border-radius: 14px;
    background: var(--accent-soft);
    border: 1px solid var(--accent-rim);
    color: var(--accent);
    font-size: 11.5px;
  }

  .update-notice-summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-weight: 700;
  }

  /* Peek Bottom Prompt */
  .peek-footer {
    margin-top: 10px;
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 7px 11px;
    border-radius: 12px;
    background: var(--tile-bg);
    color: var(--fg-soft);
    font-size: 11px;
    font-weight: 600;
  }

  .peek-footer:hover {
    background: var(--tile-hover);
    color: var(--fg);
  }

  .peek-status {
    color: var(--muted);
    font-size: 10.5px;
    font-weight: 500;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 165px;
  }

  .peek-refresh {
    margin-top: 8px;
    font-size: 10px;
    line-height: 1.25;
    color: var(--muted);
    text-align: center;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* =========================================
     STAGE 3: PINNED NAVIGATION & PANELS
     ========================================= */
  .pinned-nav-wrap {
    padding: 0 16px 10px;
  }

  .pinned-nav {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    padding: 3px;
    border-radius: 13px;
    background: var(--tile-bg);
    gap: 3px;
  }

  .nav-pill {
    padding: 6px 8px;
    border-radius: 10px;
    font-size: 11.5px;
    font-weight: 650;
    color: var(--muted);
    text-align: center;
  }

  .nav-pill:hover {
    color: var(--fg);
  }

  .nav-pill[aria-selected="true"] {
    background: var(--fg);
    color: var(--island-solid);
    font-weight: 750;
  }

  .details,
  .settings,
  .setup {
    border-top: 1px solid var(--rim-soft);
    padding: 13px 16px 16px;
    animation: di-fade-up 0.16s ease-out;
  }

  .settings-panel[data-inactive="true"] {
    display: none !important;
  }

  /* Usage Tab */
  .range-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 10px;
  }

  .range-bar-title {
    font-size: 11.5px;
    font-weight: 700;
    color: var(--fg-soft);
  }

  .segmented {
    display: inline-flex;
    padding: 2px;
    border-radius: 10px;
    background: var(--tile-bg);
    gap: 2px;
  }

  .seg-btn {
    padding: 3.5px 9px;
    border-radius: 8px;
    font-size: 11px;
    font-weight: 650;
    color: var(--muted);
  }

  .seg-btn[aria-selected="true"] {
    background: var(--tile-active);
    color: var(--fg);
  }

  .stat-trio {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 6px;
    margin-bottom: 10px;
  }

  .trio-box {
    padding: 8px 9px;
    border-radius: 13px;
    background: var(--tile-bg);
    text-align: center;
  }

  .trio-val {
    display: block;
    font-size: 14px;
    font-weight: 760;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .trio-lbl {
    display: block;
    font-size: 10px;
    color: var(--muted);
    margin-top: 1px;
  }

  /* Token Cache Bar */
  .token-comp {
    padding: 9px 11px;
    border-radius: 13px;
    background: var(--tile-bg);
    margin-bottom: 10px;
  }

  .token-comp-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 10.5px;
    color: var(--fg-soft);
    font-weight: 600;
    margin-bottom: 6px;
  }

  .hit-badge {
    padding: 1.5px 7px;
    border-radius: 99px;
    background: var(--accent-soft);
    color: var(--accent);
    font-size: 10px;
    font-weight: 720;
    font-variant-numeric: tabular-nums;
  }

  .token-bar {
    display: flex;
    height: 6px;
    border-radius: 99px;
    overflow: hidden;
    background: var(--rim-soft);
    gap: 1.5px;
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
    justify-content: space-between;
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

  /* Model Ranking List */
  .models {
    padding: 0;
    margin: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .models li {
    padding: 8px 10px;
    border-radius: 13px;
    background: var(--tile-bg);
    font-size: 11px;
  }

  .model-top {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 8px;
  }

  .model-name {
    font-weight: 680;
    color: var(--fg);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 170px;
  }

  .model-cost {
    color: var(--accent);
    font-weight: 720;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .model-meta {
    display: flex;
    justify-content: space-between;
    font-size: 10px;
    color: var(--muted);
    margin-top: 2px;
    font-variant-numeric: tabular-nums;
  }

  .model-bar {
    height: 3.5px;
    border-radius: 99px;
    background: var(--rim-soft);
    overflow: hidden;
    margin-top: 5px;
  }

  .model-bar > span {
    display: block;
    height: 100%;
    border-radius: 99px;
    background: var(--accent-fill);
  }

  /* Collapsible More Facts */
  .more-facts {
    margin-top: 9px;
    border-radius: 12px;
    background: var(--tile-bg);
    padding: 7px 10px;
  }

  .more-facts summary {
    cursor: pointer;
    font-size: 10.5px;
    font-weight: 600;
    color: var(--muted);
    user-select: none;
  }

  .facts {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 5px 10px;
    margin: 7px 0 0;
    font-size: 10.5px;
  }

  .facts dt {
    color: var(--muted);
  }

  .facts dd {
    margin: 0;
    text-align: right;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }

  /* Buttons & Controls */
  .button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    padding: 7px 13px;
    border-radius: 11px;
    background: var(--tile-bg);
    color: var(--fg);
    font-size: 11.5px;
    font-weight: 650;
  }

  .button:hover:not(:disabled) {
    background: var(--tile-hover);
  }

  .button.primary {
    background: var(--accent);
    color: var(--accent-ink);
    font-weight: 750;
  }

  .button.primary:hover:not(:disabled) {
    filter: brightness(1.07);
  }

  .text-button {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    color: var(--accent);
    padding: 3px 6px;
    border-radius: 8px;
    font-size: 11px;
    font-weight: 650;
    text-decoration: none;
  }

  .text-button:hover:not(:disabled) {
    background: var(--accent-soft);
  }

  /* Login & Settings Cards */
  .auto-card {
    padding: 11px 12px;
    border-radius: 14px;
    background: var(--tile-bg);
  }

  .auto-state {
    font-size: 12px;
    font-weight: 680;
    line-height: 1.45;
    overflow-wrap: anywhere;
  }

  .auto-facts {
    font-size: 10.5px;
    color: var(--muted);
    margin-top: 4px;
    line-height: 1.45;
    overflow-wrap: anywhere;
  }

  .actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 7px;
    margin-top: 10px;
    flex-wrap: wrap;
  }

  .actions-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 7px;
    margin-top: 10px;
  }

  .actions-grid .full {
    grid-column: 1 / -1;
  }

  .pairing {
    margin-top: 10px;
    padding: 12px;
    border-radius: 15px;
    background: var(--accent-soft);
    border: 1px solid var(--accent-rim);
    text-align: center;
  }

  .pair-code {
    display: block;
    margin: 7px 0;
    padding: 7px;
    border-radius: 11px;
    background: var(--island-solid);
    font: 800 24px/1.3 "Cascadia Mono", Consolas, ui-monospace, monospace;
    letter-spacing: 4px;
    user-select: all;
    color: var(--accent);
  }

  .captcha-panel {
    margin-top: 10px;
    padding: 11px 12px;
    border-radius: 15px;
    background: var(--info-soft);
    border: 1px solid var(--info-rim);
  }

  .captcha-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-top: 8px;
  }

  .captcha-img {
    height: 40px;
    max-width: 150px;
    border-radius: 8px;
    background: #ffffff;
    border: 1px solid var(--rim);
    object-fit: contain;
  }

  .captcha-input-row {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 8px;
  }

  .captcha-input {
    flex: 1;
    min-width: 0;
    background: var(--island-solid);
    border: 1px solid var(--rim);
    border-radius: 9px;
    padding: 6px 9px;
    color: var(--fg);
    font-size: 12.5px;
    font-weight: 650;
    letter-spacing: 1px;
  }

  .sms-method-row {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 8px;
  }

  .sms-select {
    flex: 1;
    min-width: 0;
    background: var(--island-solid);
    border: 1px solid var(--rim);
    border-radius: 9px;
    padding: 6px 8px;
    color: var(--fg);
    font-size: 12px;
    font-weight: 600;
  }

  .theme-pills {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    padding: 3px;
    border-radius: 12px;
    background: var(--tile-bg);
    gap: 3px;
    margin-bottom: 10px;
  }

  .theme-pill {
    padding: 5.5px 6px;
    border-radius: 9px;
    font-size: 11px;
    font-weight: 650;
    color: var(--muted);
    text-align: center;
  }

  .theme-pill[aria-checked="true"] {
    background: var(--tile-active);
    color: var(--fg);
  }

  .setting-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-top: 7px;
    padding: 8px 11px;
    border-radius: 13px;
    background: var(--tile-bg);
    font-size: 11.5px;
    font-weight: 600;
    gap: 8px;
  }

  .setting-row input {
    width: 96px;
    min-width: 0;
    background: var(--island-solid);
    border: 1px solid var(--rim);
    border-radius: 8px;
    padding: 4.5px 8px;
    color: var(--fg);
    font-size: 12px;
    font-weight: 680;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  .caption {
    margin-top: 7px;
    font-size: 10.5px;
    color: var(--muted);
    line-height: 1.45;
  }

  .warning-text,
  .settings-message {
    margin-top: 7px;
    font-size: 10.5px;
    color: var(--warn);
    overflow-wrap: anywhere;
  }

  .settings-message {
    color: var(--danger);
  }

  .divider-block {
    margin-top: 12px;
    padding-top: 11px;
    border-top: 1px solid var(--rim-soft);
  }

  .section-label {
    font-size: 10.5px;
    font-weight: 700;
    color: var(--muted);
    letter-spacing: 0.04em;
    margin-bottom: 7px;
  }

  .command {
    display: block;
    white-space: pre-wrap;
    word-break: break-all;
    background: var(--island-solid);
    border: 1px solid var(--rim);
    border-radius: 10px;
    padding: 8px 10px;
    font: 10.5px/1.45 "Cascadia Mono", Consolas, ui-monospace, monospace;
    user-select: text;
    margin-top: 6px;
  }

  .status-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-top: 10px;
  }

  .status-line {
    font-size: 10.5px;
    color: var(--muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  :host(.dragging) .island {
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
