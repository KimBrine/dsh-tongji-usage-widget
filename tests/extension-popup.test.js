import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const directory = new URL('../browser-extension/', import.meta.url);
const sources = Object.fromEntries(await Promise.all(['shared.js', 'popup.js', 'popup.html'].map(async file => [file, await readFile(new URL(file, directory), 'utf8')])));
const markup = sources['popup.html'];
const settle = () => new Promise(resolve => setImmediate(resolve));
const edgeNavigator = { userAgent: 'Mozilla/5.0 Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0' };
const chromeNavigator = { userAgent: 'Mozilla/5.0 Chrome/142.0.0.0 Safari/537.36' };

function popup(status, { navigatorLike = edgeNavigator, loadShared = true, reloadError = null, replyFor = null } = {}) {
  const elements = new Map();
  const calls = [];
  const documentListeners = new Map(), windowListeners = new Map();
  let reloads = 0;
  for (const match of markup.matchAll(/<([a-z][\w-]*)\b[^>]*\bid="([^"]+)"[^>]*>/g)) {
    const listeners = new Map();
    const attributes = new Map([...match[0].matchAll(/([\w-]+)="([^"]*)"/g)].map(item => [item[1], item[2]]));
    elements.set(match[2], {
      tagName: match[1], type: attributes.get('type') || '', title: attributes.get('title') || '', textContent: '', value: match[0].match(/\bvalue="([^"]*)"/)?.[1] || '', disabled: /\bdisabled\b/.test(match[0]), open: /\bopen\b/.test(match[0]), hidden: /\bhidden\b/.test(match[0]),
      setAttribute(name, value) { attributes.set(name, String(value)); },
      getAttribute(name) { return attributes.get(name) ?? null; },
      addEventListener(event, listener) { listeners.set(event, listener); },
      dispatch(event) { return listeners.get(event)?.({ preventDefault() {} }); },
    });
  }
  const document = {
    hidden: false,
    addEventListener(event, listener) { documentListeners.set(event, listener); },
    getElementById(id) { assert.ok(elements.has(id), `missing popup element: ${id}`); return elements.get(id); },
    querySelectorAll(selector) { assert.equal(selector, 'button'); return [...elements.values()].filter(element => element.tagName === 'button'); },
  };
  const window = { addEventListener(event, listener) { windowListeners.set(event, listener); } };
  const chrome = { runtime: {
    async sendMessage(message) { calls.push(message); return replyFor ? replyFor(message) : { ok: true, status: typeof status === 'function' ? await status(message) : status }; },
    reload() { reloads++; if (reloadError) throw reloadError; },
  } };
  const context = vm.createContext({ document, window, chrome, navigator: navigatorLike });
  for (const [, file] of markup.matchAll(/<script src="([^"]+)"><\/script>/g)) {
    if (!loadShared && file === 'shared.js') continue;
    assert.ok(sources[file], `unexpected popup script: ${file}`);
    vm.runInContext(sources[file], context, { filename: file });
  }
  return { element: id => elements.get(id), calls, get reloads() { return reloads; },
    windowEvent(event) { return windowListeners.get(event)?.(); },
    documentHidden(hidden) { document.hidden = hidden; return documentListeners.get('visibilitychange')?.(); } };
}

const connected = overrides => ({ paired: true, connected: true, enabled: true, browser: 'edge', state: 'idle', port: 17945, hasOwnedTab: false, startupNotifications: true, ...overrides });

test('the paired Edge popup describes twelve-hour and browser-start renewal without another request or timer', async () => {
  const view = popup(connected());
  await settle();
  assert.equal(view.element('browser').textContent, '当前浏览器：Edge');
  assert.equal(view.element('details').textContent, '每12小时尝试更新，浏览器助手启动时也会更新。');
  assert.equal(view.element('renew').disabled, false);
  assert.equal(view.element('focus').disabled, true);
  assert.equal(view.element('connection').textContent, '已连接本机 DSH');
  assert.equal(view.element('pair-settings').open, false);
  assert.equal(view.element('compatibility').hidden, true);
  assert.equal(view.element('reload-assistant').hidden, true);
  assert.deepEqual(view.calls.map(call => call.action), ['status']);
});

test('the popup accepts a positive numeric renewal interval and otherwise uses twelve hours', async () => {
  for (const [renewIntervalHours, expected] of [[6, 6], [0, 12], [-1, 12], ['6', 12], [NaN, 12]]) {
    const view = popup(connected({ browser: 'chrome', renewIntervalHours }), { navigatorLike: chromeNavigator });
    await settle();
    assert.equal(view.element('browser').textContent, '当前浏览器：Chrome');
    assert.equal(view.element('details').textContent, `每${expected}小时尝试更新，浏览器助手启动时也会更新。`);
  }
});

test('unpaired, offline, disabled and school-verification states keep their required guidance', async () => {
  for (const [overrides, state, details] of [
    [{ paired: false, connected: false }, '尚未配对', /先在 DSH 浮窗中生成配对码/],
    [{ connected: false, code: 'BRIDGE_OFFLINE' }, '本机插件未连接', /请打开 DSH，并核对端口/],
    [{ state: 'disabled', enabled: false }, '自动更新已关闭', /在 DSH 浮窗设置中重新启用/],
    [{ state: 'waiting_for_login', browser: null, hasOwnedTab: true }, '需要完成学校登录', /继续学校登录.*Edge.*完成学校验证/],
  ]) {
    const view = popup(connected(overrides));
    await settle();
    assert.equal(view.element('state').textContent, state);
    assert.match(view.element('details').textContent, details);
    assert.ok(!view.element('details').textContent.includes('每12小时'));
    if (overrides.browser === null) assert.equal(view.element('browser').textContent, '当前浏览器：Edge');
    assert.equal(view.element('pair-settings').open, overrides.paired === false || overrides.connected === false);
  }
});

test('a successful old-worker status without browser metadata still identifies this Chrome popup and keeps the connection', async () => {
  const view = popup(connected({ state: 'success', browser: undefined, startupNotifications: undefined, renewIntervalHours: 12 }), { navigatorLike: chromeNavigator });
  await settle();
  assert.equal(view.element('browser').textContent, '当前浏览器：Chrome');
  assert.equal(view.element('state').textContent, '登录已自动更新');
  assert.equal(view.element('connection').textContent, '已连接本机 DSH');
  assert.equal(view.element('renew').disabled, false);
  assert.equal(view.element('pair-settings').open, false);
  assert.equal(view.element('pair-settings-summary').textContent, '重新配对 / 更换端口');
  assert.equal(view.element('code').value, '');
  assert.equal(view.element('compatibility').hidden, false);
  assert.equal(view.element('reload-assistant').hidden, false);
  assert.equal(view.element('compatibility').textContent, '助手后台需要重新加载，才能启用启动自动更新；当前连接正常。');
  assert.equal(view.element('details').textContent, '每12小时尝试更新，浏览器助手启动时也会更新。');
});

test('the Edge popup identifies its local browser when worker metadata is absent or names Chrome', async () => {
  for (const browser of [undefined, 'chrome']) {
    const view = popup(connected({ state: 'success', browser }), { navigatorLike: edgeNavigator });
    await settle();
    assert.equal(view.element('browser').textContent, '当前浏览器：Edge');
    assert.equal(view.element('state').textContent, '登录已自动更新');
    assert.equal(view.element('connection').textContent, '已连接本机 DSH');
    assert.equal(view.element('renew').disabled, false);
  }
});

test('pairing clears the one-time code, confirms the DSH connection and folds the pairing fields', async () => {
  const view = popup(message => connected(message.action === 'pair' ? {} : { paired: false, connected: false }));
  await settle();
  assert.equal(view.element('pair-settings').open, true);
  assert.equal(view.element('compatibility').hidden, true);
  view.element('code').value = '12345678';
  await view.element('pair-form').dispatch('submit');
  await settle();
  assert.deepEqual(view.calls.map(call => call.action), ['status', 'pair']);
  assert.equal(view.element('code').value, '');
  assert.equal(view.element('connection').textContent, '已连接本机 DSH');
  assert.equal(view.element('pair-settings').open, false);
  assert.equal(view.element('pair-settings-summary').textContent, '重新配对 / 更换端口');
});

test('the worker browser name remains a compatibility fallback if shared browser detection is unavailable', async () => {
  const view = popup(connected(), { loadShared: false });
  await settle();
  assert.equal(view.element('browser').textContent, '当前浏览器：Edge');
  assert.equal(view.element('connection').textContent, '已连接本机 DSH');
});

test('reloading an old helper restarts only this extension once without pairing or renewal requests', async () => {
  const view = popup(connected({ startupNotifications: undefined }));
  await settle();
  assert.equal(view.element('reload-assistant').hidden, false);
  view.element('reload-assistant').dispatch('click');
  view.element('reload-assistant').dispatch('click');
  assert.equal(view.reloads, 1);
  assert.equal(view.element('reload-assistant').disabled, true);
  assert.deepEqual(view.calls.map(call => call.action), ['status']);
  assert.equal(view.element('message').textContent, '');
});

test('a helper reload exception displays only the safe extension-management instruction', async () => {
  const view = popup(connected({ startupNotifications: undefined }), { reloadError: new Error('sensitive browser exception') });
  await settle();
  view.element('reload-assistant').dispatch('click');
  assert.equal(view.reloads, 1);
  assert.equal(view.element('reload-assistant').disabled, false);
  assert.equal(view.element('message').textContent, '无法重新加载，请在扩展管理页重新加载助手');
  assert.deepEqual(view.calls.map(call => call.action), ['status']);
  assert.equal(view.element('connection').textContent, '已连接本机 DSH');
});

const schoolLogin = overrides => ({ supported: true, configured: false, usernameHint: null, paused: false, pauseReason: null, ...overrides });

test('expiry-based renewal replaces periodic login text and keeps credentials optional', async () => {
  const view = popup(connected({ renewOnExpiry: true, schoolLogin: schoolLogin() }));
  await settle();
  assert.match(view.element('details').textContent, /令牌有效时复用，失效后自动登录/);
  assert.ok(!view.element('details').textContent.includes('12小时'));
  assert.match(view.element('school-status').textContent, /尚未保存.*学校页面手动登录/);
  assert.equal(view.element('save-school-login').disabled, false);
  assert.equal(view.element('clear-school-login').disabled, true);
  assert.equal(view.element('school-settings').open, false);
  assert.match(markup, /id="school-username"[^>]*autocomplete="username"/);
  assert.match(markup, /id="school-password"[^>]*type="password"[^>]*autocomplete="off"/);
  assert.deepEqual(view.calls.map(call => call.action), ['status']);
});

test('saving credentials sends one explicit message, clears the password before waiting and does not log in', async () => {
  const initial = connected({ renewOnExpiry: true, schoolLogin: schoolLogin() });
  let completeSave;
  const view = popup(initial, { replyFor: message => message.action === 'status' ? { ok: true, status: initial }
    : new Promise(resolve => { completeSave = resolve; }) });
  await settle();
  view.element('school-username').value = ' 2000000 ';
  view.element('school-password').value = 'fake-test-password';
  view.element('school-password').dispatch('input');
  view.element('toggle-school-password').dispatch('click');
  assert.equal(view.element('school-password').type, 'text');
  const pending = view.element('school-login-form').dispatch('submit');
  assert.equal(view.element('school-password').value, '');
  assert.equal(view.element('school-password').type, 'password');
  assert.equal(view.element('toggle-school-password').disabled, true);
  assert.equal(view.element('toggle-school-password').getAttribute('aria-pressed'), 'false');
  assert.equal(view.element('school-password').disabled, true);
  assert.equal(view.element('save-school-login').disabled, true);
  assert.equal(view.calls.length, 2);
  assert.equal(JSON.stringify(view.calls[1]), JSON.stringify({ action: 'save-school-login', username: '2000000', password: 'fake-test-password' }));
  completeSave({ ok: true, status: connected({ renewOnExpiry: true, schoolLogin: schoolLogin({ configured: true, usernameHint: '20***00' }) }) });
  await pending;
  assert.equal(view.element('school-password').value, '');
  assert.equal(view.element('save-school-login').disabled, false);
  assert.equal(view.element('clear-school-login').disabled, false);
  assert.match(view.element('school-status').textContent, /20\*\*\*00/);
  assert.equal(view.element('school-username').value, ' 2000000 ');
  assert.deepEqual(view.calls.map(call => call.action), ['status', 'save-school-login']);
  assert.ok(!['message', 'school-status', 'details'].some(id => view.element(id).textContent.includes('fake-test-password')));
});

test('failed saving clears the password, preserves usable controls and shows a safe error', async () => {
  const state = connected({ schoolLogin: schoolLogin() });
  const view = popup(state, { replyFor: message => message.action === 'status' ? { ok: true, status: state }
    : { ok: false, code: 'SCHOOL_LOGIN_WRITE_FAILED' } });
  await settle();
  view.element('school-username').value = '2000000';
  view.element('school-password').value = 'fake-test-password';
  view.element('school-password').dispatch('input');
  view.element('toggle-school-password').dispatch('click');
  await view.element('school-login-form').dispatch('submit');
  assert.equal(view.element('school-password').value, '');
  assert.equal(view.element('school-password').type, 'password');
  assert.equal(view.element('toggle-school-password').disabled, true);
  assert.match(view.element('message').textContent, /加密保存未完成/);
  assert.equal(view.element('save-school-login').disabled, false);
  assert.equal(view.element('renew').disabled, false);
  assert.equal(view.element('focus').disabled, true);
  assert.deepEqual(view.calls.map(call => call.action), ['status', 'save-school-login']);
});

test('clearing credentials sends only the delete action and clears popup input fields', async () => {
  const view = popup(message => connected({ schoolLogin: schoolLogin({ configured: message.action !== 'clear-school-login', usernameHint: '20***00' }) }));
  await settle();
  view.element('school-username').value = '2000000';
  view.element('school-password').value = 'unsaved-password';
  view.element('school-password').dispatch('input');
  view.element('toggle-school-password').dispatch('click');
  await view.element('clear-school-login').dispatch('click');
  assert.equal(view.element('school-password').value, '');
  assert.equal(view.element('school-password').type, 'password');
  assert.equal(view.element('toggle-school-password').disabled, true);
  assert.equal(view.element('school-username').value, '');
  assert.equal(view.element('clear-school-login').disabled, true);
  assert.equal(view.element('save-school-login').disabled, false);
  assert.deepEqual(view.calls.map(call => call.action), ['status', 'clear-school-login']);
});

test('old and unsupported backends keep credentials unavailable and never send entered secrets', async () => {
  for (const [metadata, expected] of [[undefined, /尚不支持.*请更新/], [schoolLogin({ supported: false }), /不支持 Windows 用户加密保存/]]) {
    const view = popup(connected({ schoolLogin: metadata }));
    await settle();
    assert.match(view.element('school-status').textContent, expected);
    assert.equal(view.element('save-school-login').disabled, true);
    assert.equal(view.element('school-username').disabled, true);
    assert.equal(view.element('school-password').disabled, true);
    assert.equal(view.element('toggle-school-password').disabled, true);
    view.element('toggle-school-password').dispatch('click');
    assert.equal(view.element('school-password').type, 'password');
    view.element('school-password').value = 'fake-test-password';
    await view.element('school-login-form').dispatch('submit');
    assert.equal(view.element('school-password').value, '');
    assert.deepEqual(view.calls.map(call => call.action), ['status']);
    assert.equal(view.element('renew').disabled, false);
  }
});

test('verification and rejected passwords explain the manual action without exposing credentials', async () => {
  for (const [pauseReason, expected] of [['verification_required', /学校官方页面自行发送并填写验证码/], ['password_rejected', /修改后重新保存/]]) {
    const view = popup(connected({ state: 'waiting_for_login', hasOwnedTab: true, renewOnExpiry: true,
      schoolLogin: schoolLogin({ configured: true, usernameHint: '20***00', paused: true, pauseReason }) }));
    await settle();
    assert.match(view.element('school-status').textContent, expected);
    assert.match(view.element('details').textContent, /学校官方页面自行点击发送并填写/);
    assert.equal(view.element('focus').disabled, false);
    assert.equal(view.element('school-password').value, '');
    assert.deepEqual(view.calls.map(call => call.action), ['status']);
  }
});

test('an unreadable school credential store remains deletable without presenting it as configured', async () => {
  const view = popup(message => connected({ schoolLogin: schoolLogin({ errorCode: message.action === 'clear-school-login' ? undefined : 'SCHOOL_LOGIN_INVALID_STORE' }) }));
  await settle();
  assert.match(view.element('school-status').textContent, /不可用.*删除已保存信息/);
  assert.equal(view.element('clear-school-login').disabled, false);
  await view.element('clear-school-login').dispatch('click');
  assert.deepEqual(view.calls.map(call => call.action), ['status', 'clear-school-login']);
  assert.equal(view.element('clear-school-login').disabled, true);
  assert.match(view.element('school-status').textContent, /尚未保存登录信息/);
});

test('password eye reveals only the current input and never fetches saved credentials or submits the form', async () => {
  const view = popup(connected({ schoolLogin: schoolLogin({ configured: true }) }));
  await settle();
  const input = view.element('school-password'), eye = view.element('toggle-school-password');
  assert.equal(input.type, 'password');
  assert.equal(eye.type, 'button');
  assert.equal(eye.disabled, true, 'a stored password is not fetched or revealed');
  eye.dispatch('click');
  assert.equal(input.type, 'password');
  input.value = 'synthetic-current-input';
  input.dispatch('input');
  assert.equal(eye.disabled, false);
  eye.dispatch('click');
  assert.equal(input.type, 'text');
  assert.equal(input.value, 'synthetic-current-input');
  assert.equal(eye.getAttribute('aria-pressed'), 'true');
  assert.equal(eye.getAttribute('aria-label'), '隐藏密码');
  assert.equal(eye.title, '隐藏密码');
  eye.dispatch('click');
  assert.equal(input.type, 'password');
  assert.equal(eye.getAttribute('aria-label'), '显示密码');
  eye.dispatch('click');
  input.value = ''; input.dispatch('input');
  assert.equal(input.type, 'password');
  assert.equal(eye.disabled, true);
  assert.equal(eye.getAttribute('aria-pressed'), 'false');
  assert.deepEqual(view.calls.map(call => call.action), ['status']);
});

test('leaving the popup hides a revealed password until explicitly revealed again', async () => {
  const view = popup(connected({ schoolLogin: schoolLogin() }));
  await settle();
  const input = view.element('school-password'), eye = view.element('toggle-school-password');
  input.value = 'synthetic-current-input'; input.dispatch('input');
  for (const leave of [() => view.windowEvent('blur'), () => view.windowEvent('pagehide'), () => view.documentHidden(true)]) {
    eye.dispatch('click');
    assert.equal(input.type, 'text');
    leave();
    assert.equal(input.type, 'password');
    assert.equal(eye.getAttribute('aria-pressed'), 'false');
    assert.equal(eye.getAttribute('aria-label'), '显示密码');
    assert.equal(input.value, 'synthetic-current-input');
  }
  view.documentHidden(false);
  assert.equal(input.type, 'password');
  assert.deepEqual(view.calls.map(call => call.action), ['status']);
});
