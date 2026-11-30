import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const directory = new URL('../browser-extension/', import.meta.url);
const shared = await readFile(new URL('shared.js', directory), 'utf8');
const source = await readFile(new URL('school-login.js', directory), 'utf8');
const flush = () => new Promise(resolve => setImmediate(resolve));

function page({ owned = true, configured = true, passwordClaimed = false, challenge = null, challengeHidden = false,
  entity = 'SYS20260057', auth = 'urn_oasis_names_tc_SAML_2.0_ac_classes_BAMUsernamePassword',
  url = 'https://iam.tongji.edu.cn/idp/authcenter/ActionAuthChain', subframe = false, onUsernameBlur = () => {},
  method = 'post', authorize = () => ({ ok: true }) } = {}) {
  const calls = [], timers = [], events = [], handlers = {};
  let clock = Date.now(), passwordReads = 0, passwordWrites = 0, clicks = 0, smsClicks = 0;
  class Node {
    constructor(attrs = {}, parent = null) {
      this.attrs = attrs; this.id = attrs.id || ''; this.parentElement = parent; this.children = []; this.hidden = false;
      this.display = 'block'; this.disabled = false; this.textContent = attrs.text || ''; if (parent) parent.children.push(this);
    }
    getAttribute(key) { return this.attrs[key.toLowerCase()] ?? null; }
    getClientRects() { return this.hidden || this.display === 'none' ? [] : [{}]; }
    querySelectorAll(selector) {
      const descendants = []; const visit = node => { for (const child of node.children) { descendants.push(child); visit(child); } }; visit(this);
      return descendants.filter(node => selector.split(',').some(item => {
        const part = item.trim();
        if (part.startsWith('#')) return node.id === part.slice(1);
        if (part.startsWith('.')) return node.attrs.class?.split(' ').includes(part.slice(1));
        if (part === '[id^="pop"][id$="LgView"]') return node.id.startsWith('pop') && node.id.endsWith('LgView');
        const match = /^input\[(name|autocomplete)="([^"]+)"\]$/.exec(part);
        return !!match && node instanceof Input && node.attrs[match[1]] === match[2];
      }));
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    dispatchEvent(event) {
      events.push({ id: this.id, type: event.type });
      if (this.id === 'j_username' && event.type === 'blur') onUsernameBlur({ captcha, sms, warning });
      return true;
    }
  }
  class Input extends Node {
    get value() { if (this.id === 'j_password') passwordReads++; return this.currentValue || ''; }
    set value(value) { if (this.id === 'j_password') passwordWrites++; this.currentValue = value; }
  }
  class FakeEvent { constructor(type, options) { this.type = type; this.bubbles = options.bubbles; } }
  const document = new Node();
  document.addEventListener = (type, fn) => { handlers[type] = fn; };
  const form = new Node({ id: 'authen1Form', method, action: `/idp/AuthnEngine?currentAuth=${auth}&entityId=${entity}` }, document);
  const username = new Input({ id: 'j_username', name: 'j_username', type: 'text' }, form);
  const password = new Input({ id: 'j_password', name: 'j_password', type: 'password' }, form);
  const button = new Node({ id: 'loginButton', onclick: "validateLoginFields('authen1Form')" }, form);
  button.click = () => { clicks++; };
  const hiddenPanel = new Node({}, document); hiddenPanel.display = 'none';
  const normalPanel = challengeHidden ? hiddenPanel : document;
  const captcha = new Node({ id: 'yzm1Bar' }, normalPanel); captcha.hidden = challenge !== 'captcha';
  new Input({ id: 'j_checkcode', name: 'j_checkcode', type: 'text' }, captcha);
  const sms = new Input({ name: 'sms_checkcode', type: 'text' }, normalPanel); sms.hidden = challenge !== 'sms';
  const smsButton = new Input({ name: 'smsBtn', type: 'button' }, normalPanel); smsButton.hidden = challenge !== 'sms';
  smsButton.click = () => { smsClicks++; };
  const qr = new Node({ id: 'login_container' }, normalPanel); qr.hidden = challenge !== 'qr';
  const wechatQr = new Node({ id: 'wx_QRImage' }, normalPanel); wechatQr.hidden = challenge !== 'wechat-qr';
  const modify = new Input({ id: 'fs1_passwordNew', type: 'password' }, normalPanel); modify.hidden = challenge !== 'change-password';
  new Node({ id: 'errorDivMsg' }, document);
  const warning = new Node({ id: 'passwordErrorDivMsg', text: challenge === 'wrong-password' ? '用户名或密码错误' : '' }, normalPanel);
  warning.hidden = challenge !== 'wrong-password';
  const window = {}; window.top = subframe ? {} : window;
  const location = new URL(url);
  const context = vm.createContext({ URL, window, location, document, HTMLInputElement: Input, Event: FakeEvent,
    Date: class extends Date { static now() { return clock; } },
    getComputedStyle: element => ({ display: element.display, visibility: 'visible' }),
    chrome: { runtime: { async sendMessage(message) {
      calls.push(message);
      if (message.action === 'school-owned-job') return { ok: true, job: owned ? { id: 'school-job', passwordClaimed, paused: false } : null,
        schoolLogin: { configured, supported: true, paused: false } };
      if (message.action === 'school-claim') return { ok: true, credentials: { username: '1234567', password: 'fake-password-only' } };
      if (message.action === 'school-authorize') return authorize();
      return { ok: true };
    } } },
    sessionStorage: { getItem() { assert.fail('IAM automation must not inspect website storage'); } },
    localStorage: { getItem() { assert.fail('IAM automation must not inspect website storage'); } },
    setTimeout(callback, delay) { timers.push({ callback, delay }); },
  });
  vm.runInContext(shared, context);
  vm.runInContext(source, context);
  return { calls, timers, events, username, password, captcha, sms, warning,
    get clicks() { return clicks; }, get smsClicks() { return smsClicks; }, get passwordReads() { return passwordReads; }, get passwordWrites() { return passwordWrites; },
    async tick() { const timer = timers.shift(); if (timer) { clock += timer.delay; timer.callback(); await flush(); } },
    async run(count) { for (let i = 0; i < count; i++) { const timer = timers.shift(); if (!timer) break; clock += timer.delay; timer.callback(); await flush(); } },
    interact(type = 'input') { handlers[type]?.({ isTrusted: true }); },
  };
}

test('ordinary IAM tabs never claim credentials or touch password values and stop bounded ownership checks', async () => {
  const view = page({ owned: false }); await flush(); await view.run(25);
  assert.equal(view.calls.length, 20);
  assert.ok(view.calls.every(call => call.action === 'school-owned-job'));
  assert.equal(view.passwordReads, 0); assert.equal(view.passwordWrites, 0); assert.equal(view.clicks, 0);
  assert.equal(view.timers.length, 0);
});

test('owned normal AGI form uses native setters and normal login click once, without reading any existing password', async () => {
  const view = page(); await flush();
  assert.equal(view.calls.filter(call => call.action === 'school-claim').length, 1);
  assert.equal(view.passwordWrites, 0, 'username blur CAPTCHA check happens before filling password');
  assert.equal(view.timers[0].delay, 1500);
  await view.tick();
  assert.equal(view.username.currentValue, '1234567');
  assert.equal(view.password.currentValue, 'fake-password-only');
  assert.equal(view.passwordReads, 0); assert.equal(view.passwordWrites, 1); assert.equal(view.clicks, 1);
  assert.deepEqual(view.events, ['j_username', 'j_password'].flatMap(id => ['input', 'change', 'blur'].map(type => ({ id, type }))));
  assert.equal(view.calls.filter(call => call.action === 'school-submitted').length, 1);
  await view.run(20);
  assert.equal(view.clicks, 1); assert.equal(view.calls.filter(call => call.action === 'school-claim').length, 1);
  assert.equal(view.calls.at(-1).code, 'LOGIN_REQUIRED');
});

test('hidden MFA alternatives on the normal school page do not trigger a false challenge', async () => {
  const view = page({ challenge: 'sms', challengeHidden: true }); await flush(); await view.tick();
  assert.equal(view.clicks, 1); assert.equal(view.smsClicks, 0);
});

test('visible SMS, CAPTCHA, QR and password-change challenges stay entirely manual', async () => {
  for (const challenge of ['sms', 'captcha', 'qr', 'wechat-qr', 'change-password']) {
    const view = page({ challenge }); await flush();
    assert.equal(view.calls.filter(call => call.action === 'school-claim').length, 0, challenge);
    assert.equal(view.calls.at(-1).action, 'school-waiting'); assert.equal(view.calls.at(-1).code, 'MFA_REQUIRED');
    assert.equal(view.passwordWrites, 0); assert.equal(view.passwordReads, 0); assert.equal(view.clicks, 0); assert.equal(view.smsClicks, 0);
    assert.equal(view.timers.length, 0);
  }
});

test('a CAPTCHA appearing asynchronously after username blur prevents password fill and submit', async () => {
  const view = page({ onUsernameBlur({ captcha }) { captcha.hidden = false; } }); await flush(); await view.tick();
  assert.equal(view.calls.filter(call => call.action === 'school-claim').length, 1);
  assert.equal(view.calls.at(-1).code, 'MFA_REQUIRED');
  assert.equal(view.passwordWrites, 0); assert.equal(view.clicks, 0); assert.equal(view.smsClicks, 0);
});

test('password errors and reloaded attempted jobs cannot automatically try credentials again', async () => {
  const rejected = page({ challenge: 'wrong-password' }); await flush();
  assert.equal(rejected.calls.at(-1).code, 'PASSWORD_REJECTED');
  assert.equal(rejected.passwordWrites, 0); assert.equal(rejected.clicks, 0);
  const reloaded = page({ passwordClaimed: true }); await flush();
  assert.equal(reloaded.calls.at(-1).code, 'LOGIN_REQUIRED');
  assert.equal(reloaded.calls.filter(call => call.action === 'school-claim').length, 0);
});

test('other school applications, auth methods, paths and subframes cannot receive automatic password input', async () => {
  for (const options of [{ entity: 'OTHER_APP' }, { auth: 'SMSUsernamePassword' }, { method: 'get' },
    { url: 'https://iam.tongji.edu.cn/idp/oauth2/authorize' }, { url: 'https://example.com/idp/AuthnEngine' }, { subframe: true }]) {
    const view = page(options); await flush(); await view.run(25);
    assert.equal(view.calls.filter(call => call.action === 'school-claim').length, 0);
    assert.equal(view.passwordWrites, 0); assert.equal(view.clicks, 0);
  }
});

test('manual input during the username check takes over and prevents automatic password submission', async () => {
  const view = page(); await flush(); view.interact(); await view.tick();
  assert.equal(view.passwordWrites, 0); assert.equal(view.clicks, 0); assert.equal(view.calls.at(-1).code, 'LOGIN_REQUIRED');
});

test('disabling or clearing saved credentials during the CAPTCHA wait cancels the pending login', async () => {
  let enabled = true;
  const view = page({ authorize: () => ({ ok: enabled, code: 'DISABLED' }) }); await flush();
  enabled = false; await view.tick();
  assert.equal(view.calls.filter(call => call.action === 'school-authorize').length, 1);
  assert.equal(view.passwordWrites, 0); assert.equal(view.clicks, 0); assert.equal(view.timers.length, 0);
});
