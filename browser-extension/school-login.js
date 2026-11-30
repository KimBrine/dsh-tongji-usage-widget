/* Passwords stay in this owned IAM document's memory and the school's own login form. */
(function () {
  'use strict';
  const core = TongjiLoginCore;
  if (window.top !== window || !core.schoolLoginUrl(location.href)) return;
  let running = false, stopped = false, checks = 0, attempted = false, submittedAt = 0, manual = false;
  const send = message => chrome.runtime.sendMessage(message);
  const visible = element => {
    if (!element || element.hidden || element.getAttribute?.('type') === 'hidden') return false;
    for (let current = element; current && current !== document; current = current.parentElement) {
      const style = getComputedStyle(current);
      if (current.hidden || style.display === 'none' || ['hidden', 'collapse'].includes(style.visibility)) return false;
    }
    return element.getClientRects().length > 0;
  };
  function firstVisible(selector, root = document) { return [...root.querySelectorAll(selector)].find(visible); }
  function challenge() {
    // The normal page contains many hidden alternative forms. Only visible controls count.
    if (firstVisible('#yzm1Bar, #j_checkcode, input[name="j_otpcode"], input[name="sms_checkcode"], input[autocomplete="one-time-code"], input[name="smsBtn"], #sel_auth_method, #fs1_passwordNew, #fs1_passwordQr, #modifyButton, #qrcode, #qrCode, #wxQrCode, #wx_QRImage, #wx_QRImage212, #login_container, [id^="pop"][id$="LgView"]')) return 'MFA_REQUIRED';
    const warning = [...document.querySelectorAll('#errorDivMsg, #usernameErrorDivMsg, #passwordErrorDivMsg, #infoDivMsg, .input-error-tip')].find(element => visible(element) && element.textContent.trim());
    if (warning) return /密码|口令|账户|帐号|账号|锁定|失败|错误/.test(warning.textContent) ? 'PASSWORD_REJECTED' : 'LOGIN_REQUIRED';
    return null;
  }
  function normalForm() {
    const form = document.querySelector('#authen1Form');
    if (!visible(form) || form.getAttribute('method')?.toLowerCase() !== 'post') return null;
    let action;
    try { action = new URL(form.getAttribute('action'), location.href); } catch { return null; }
    if (action.origin !== core.SCHOOL_ORIGIN || action.pathname !== '/idp/AuthnEngine' || action.searchParams.get('entityId') !== core.SCHOOL_ENTITY ||
        action.searchParams.get('currentAuth') !== 'urn_oasis_names_tc_SAML_2.0_ac_classes_BAMUsernamePassword') return null;
    const username = form.querySelector('#j_username'), password = form.querySelector('#j_password'), button = form.querySelector('#loginButton');
    if (![username, password, button].every(visible) || username.disabled || password.disabled || button.disabled ||
        username.getAttribute('name') !== 'j_username' || password.getAttribute('name') !== 'j_password' || password.getAttribute('type') !== 'password' ||
        !/^validateLoginFields\(['"]authen1Form['"]\);?$/.test((button.getAttribute('onclick') || '').trim())) return null;
    return { form, username, password, button, action: action.href };
  }
  function setInput(input, value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (!setter) throw new Error('FORM_UNAVAILABLE');
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.dispatchEvent(new Event('blur', { bubbles: false }));
  }
  async function waitForUser(job, code) {
    stopped = true;
    await send({ action: 'school-waiting', jobId: job.id, code });
  }
  // A person working in this tab takes over from automatic input immediately.
  for (const type of ['input', 'keydown', 'pointerdown']) document.addEventListener(type, event => { if (event.isTrusted) manual = true; }, true);
  async function check() {
    if (running || stopped) return;
    running = true;
    try {
      if (!core.schoolLoginUrl(location.href)) { stopped = true; return; }
      const response = await send({ action: 'school-owned-job' });
      const job = response?.ok && response.job;
      if (!job) { if (++checks >= 20) stopped = true; return; }
      const blocked = challenge();
      if (blocked) { await waitForUser(job, blocked); return; }
      if (manual) { await waitForUser(job, 'LOGIN_REQUIRED'); return; }
      if (job.paused || response.schoolLogin?.paused) { stopped = true; return; }
      if (attempted || job.passwordClaimed) {
        // A reload after submitting cannot claim or submit the password again.
        if (!submittedAt || Date.now() - submittedAt > 15000) await waitForUser(job, 'LOGIN_REQUIRED');
        return;
      }
      const form = normalForm();
      if (!form) { if (++checks >= 20) await waitForUser(job, 'LOGIN_REQUIRED'); return; }
      if (!response.schoolLogin?.configured || !response.schoolLogin?.supported) { await waitForUser(job, 'LOGIN_REQUIRED'); return; }
      attempted = true;
      let claimed = await send({ action: 'school-claim', jobId: job.id, entityId: core.SCHOOL_ENTITY });
      if (!claimed?.ok || !claimed.credentials) { await waitForUser(job, 'LOGIN_REQUIRED'); return; }
      let credentials = claimed.credentials;
      claimed = null;
      try {
        // Blur runs the school's existing conditional CAPTCHA check. Wait for its response.
        setInput(form.username, credentials.username);
        await new Promise(resolve => setTimeout(resolve, 1500));
        const current = normalForm();
        const changed = !current || current.form !== form.form || current.action !== form.action || !core.schoolLoginUrl(location.href);
        const required = challenge();
        if (changed || required || manual) { await waitForUser(job, required || 'LOGIN_REQUIRED'); return; }
        const authorized = await send({ action: 'school-authorize', jobId: job.id });
        if (!authorized?.ok) { stopped = true; return; }
        // Clearing/pausing credentials during the CAPTCHA wait cancels this login. Recheck the DOM after the authorization await.
        const finalForm = normalForm(), finalChallenge = challenge();
        if (!finalForm || finalForm.form !== form.form || finalForm.action !== form.action || finalChallenge || manual) {
          await waitForUser(job, finalChallenge || 'LOGIN_REQUIRED'); return;
        }
        setInput(finalForm.password, credentials.password);
        const afterFill = challenge();
        if (afterFill || manual) { setInput(finalForm.password, ''); await waitForUser(job, afterFill || 'LOGIN_REQUIRED'); return; }
        // The native click invokes the school's normal validation/encryption/submit code.
        finalForm.button.click();
        submittedAt = Date.now();
        await send({ action: 'school-submitted', jobId: job.id });
      } finally { credentials = null; }
    } catch { stopped = true; /* Never log credentials, page HTML or remote errors. */ }
    finally { running = false; if (!stopped) setTimeout(check, 1000); }
  }
  void check();
})();
