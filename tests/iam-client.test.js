import test from 'node:test';
import assert from 'node:assert/strict';
import { constants, generateKeyPairSync, privateDecrypt } from 'node:crypto';
import { createCookieJar } from '../lib/iam-session-store.js';
import {
  AGI_ORIGIN,
  IAM_DISCOVER_URL,
  IAM_ORIGIN,
  SCHOOL_ENTITY,
  createIamClient,
  encryptIamPassword,
  extractRsaPublicKeyFromCryptJs,
  parseAuthen1Form,
  parseAuthen4Form,
  toSbc,
} from '../lib/iam-client.js';

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 1024 });
const testPublicDerBase64 = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const { publicKey: staleKey } = generateKeyPairSync('rsa', { modulusLength: 1024 });
const stalePublicDerBase64 = staleKey.export({ type: 'spki', format: 'der' }).toString('base64');

function iamLoginHtml({ lcKey = 'lc-123', chainCode = 'deadbeef1234', action = `/idp/AuthnEngine?currentAuth=urn_oasis_names_tc_SAML_2.0_ac_classes_BAMUsernamePassword&amp;authnLcKey=${lcKey}&amp;entityId=${SCHOOL_ENTITY}` } = {}) {
  return `<!doctype html><html><head><base href="https://iam.tongji.edu.cn:443/idp/"></head><body>
    <form method="post" id="authen1Form" action='${action}'>
      <input type="text" name="j_username" id="j_username" value="">
      <input type="password" name="j_password" id="j_password" value="">
      <input type="text" name="j_checkcode" id="j_checkcode" value="请输入验证码">
      <input type="hidden" name="op" value="login">
      <input type="hidden" name="spAuthChainCode" id="spAuthChainCode1" value="">
      <input type="hidden" name="authnLcKey" value="${lcKey}">
      <script>$("#spAuthChainCode1").val('${chainCode}');</script>
    </form>
    <form method="post" id="authen4Form" action='/idp/AuthnEngine?currentAuth=urn_oasis_names_tc_SAML_2.0_ac_classes_SMSUsernamePassword&amp;authnLcKey=${lcKey}&amp;entityId=${SCHOOL_ENTITY}' autocomplete="off">
      <select class="inputLogin" id="sel_auth_method"></select>
      <input type="hidden" id="fs4_username24" name="j_username">
      <input type="hidden" id="fs4_type24" name="type">
      <input type="text" name="sms_checkcode" id="sms_otpOrSms24">
      <input type="button" name="smsBtn" id="smsBtn" value="发送验证码">
      <input type="text" name="popViewException" value="Pop2">
      <input type="text" name="op" value="login">
      <input type="hidden" name="spAuthChainCode" id="spAuthChainCode24" value="${chainCode}">
      <input type="hidden" name="j_checkcode" value="请输入验证码">
    </form>
    <script src="themes/default/js/main/crypt.js?date=1"></script>
  </body></html>`;
}

function redirectResponse(location, cookies = []) {
  const headers = new Headers({ Location: location });
  for (const cookie of cookies) headers.append('Set-Cookie', cookie);
  return new Response(null, { status: 302, headers });
}

test('encryptIamPassword produces PKCS1v15 ciphertext decryptable by the corresponding RSA private key', () => {
  const secret = 'Synthetic-Password-!@#123';
  const ciphertext = encryptIamPassword(secret, testPublicDerBase64);
  const decrypted = privateDecrypt(
    { key: privateKey, padding: constants.RSA_PKCS1_PADDING },
    Buffer.from(ciphertext, 'base64'),
  ).toString('utf8');
  assert.equal(decrypted, secret);
});

test('extractRsaPublicKeyFromCryptJs ignores commented-out keys and validates SPKI format', () => {
  const script = `
    function encryptByRSA(message) {
      //encrypt.setPublicKey('${stalePublicDerBase64}');
      /* encrypt.setPublicKey('${stalePublicDerBase64}'); */
      encrypt.setPublicKey('${testPublicDerBase64}');
    }
  `;
  assert.equal(extractRsaPublicKeyFromCryptJs(script), testPublicDerBase64);
  assert.equal(extractRsaPublicKeyFromCryptJs('//encrypt.setPublicKey("abc")'), null);
  assert.equal(extractRsaPublicKeyFromCryptJs(`encrypt.setPublicKey('${'A'.repeat(160)}')`), null);
});

test('parseAuthen1Form parses real IAM HTML with base href and rejects tampered actions', () => {
  const pageUrl = `${IAM_ORIGIN}/idp/authcenter/ActionAuthChain?entityId=${SCHOOL_ENTITY}&authnLcKey=lc-999`;
  const form = parseAuthen1Form(iamLoginHtml({ lcKey: 'lc-999', chainCode: 'aa11bb22' }), pageUrl);
  assert.ok(form);
  assert.equal(form.action, `${IAM_ORIGIN}/idp/AuthnEngine?currentAuth=urn_oasis_names_tc_SAML_2.0_ac_classes_BAMUsernamePassword&authnLcKey=lc-999&entityId=${SCHOOL_ENTITY}`);
  assert.equal(form.lcKey, 'lc-999');
  assert.equal(form.fields.get('spAuthChainCode'), 'aa11bb22');
  assert.deepEqual(form.order, ['j_username', 'j_password', 'j_checkcode', 'op', 'spAuthChainCode', 'authnLcKey']);

  assert.equal(parseAuthen1Form(iamLoginHtml({ action: 'https://evil.example/steal' }), pageUrl), null);
  assert.equal(parseAuthen1Form(iamLoginHtml({ action: '/idp/AuthnEngine?entityId=WRONG' }), pageUrl), null);
});

test('silentRenew clears agi host cookies, sends IAM cookies, and extracts token from /sso/callback redirect', async () => {
  const seen = [];
  const jar = createCookieJar();
  jar.applyResponse(AGI_ORIGIN, new Response(null, { headers: { 'Set-Cookie': 'agi_old=stale; Path=/' } }));
  jar.applyResponse(IAM_ORIGIN, new Response(null, { headers: { 'Set-Cookie': 'TGC=iam-live-session; Path=/idp; Secure' } }));

  const client = createIamClient({
    fetchImpl: async (url, init) => {
      seen.push({ url, cookie: init.headers?.Cookie || '' });
      if (url === IAM_DISCOVER_URL) {
        return Response.json({
          code: 200,
          data: { redirect_url: `${IAM_ORIGIN}/idp/oauth2/authorize?client_id=${SCHOOL_ENTITY}&state=s1` },
        });
      }
      if (url.startsWith(`${IAM_ORIGIN}/idp/oauth2/authorize`)) {
        assert.match(init.headers.Cookie, /TGC=iam-live-session/);
        return redirectResponse(`${AGI_ORIGIN}/callback?code=c1&state=s1`);
      }
      if (url.startsWith(`${AGI_ORIGIN}/callback`)) {
        assert.equal(init.headers?.Cookie || '', '', 'agi host cookies were cleared before silentRenew');
        return redirectResponse(`${AGI_ORIGIN}/sso/callback?token=jwt.payload.sig`);
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  });

  const result = await client.silentRenew({ jar });
  assert.deepEqual(result, { ok: true, accessToken: 'jwt.payload.sig' });
  assert.equal(seen.some((item) => item.url.includes('/sso/callback')), false, 'SPA /sso/callback route is not fetched');
});

test('silentRenew returns SSO_EXPIRED with parsed form when IAM session has expired', async () => {
  const jar = createCookieJar();
  const client = createIamClient({
    fetchImpl: async (url) => {
      if (url === IAM_DISCOVER_URL) {
        return Response.json({
          code: 200,
          data: { redirect_url: `${IAM_ORIGIN}/idp/oauth2/authorize?client_id=${SCHOOL_ENTITY}` },
        });
      }
      if (url.startsWith(`${IAM_ORIGIN}/idp/oauth2/authorize`)) {
        return redirectResponse(`${IAM_ORIGIN}/idp/authcenter/ActionAuthChain?entityId=${SCHOOL_ENTITY}&authnLcKey=lc-1`, ['JSESSIONID=j1; Path=/idp']);
      }
      if (url.startsWith(`${IAM_ORIGIN}/idp/authcenter/ActionAuthChain`)) {
        return new Response(iamLoginHtml({ lcKey: 'lc-1' }), { status: 200, headers: { 'Content-Type': 'text/html' } });
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  });

  const result = await client.silentRenew({ jar });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'SSO_EXPIRED');
  assert.equal(result.form.lcKey, 'lc-1');
});

test('passwordLogin encrypts password with crypt.js RSA key, handles CAPTCHA, and completes /sso/callback', async () => {
  const jar = createCookieJar();
  let captchaCalls = 0;
  let chainCalls = 0;
  const secretPassword = 'Synthetic-Password-Only!';
  const client = createIamClient({
    now: () => 1_700_000_000_000,
    fetchImpl: async (url, init) => {
      if (url === IAM_DISCOVER_URL) {
        return Response.json({
          code: 200,
          data: { redirect_url: `${IAM_ORIGIN}/idp/oauth2/authorize?client_id=${SCHOOL_ENTITY}` },
        });
      }
      if (url.startsWith(`${IAM_ORIGIN}/idp/oauth2/authorize`)) {
        return redirectResponse(`${IAM_ORIGIN}/idp/authcenter/ActionAuthChain?entityId=${SCHOOL_ENTITY}&authnLcKey=lc-cap`, ['JSESSIONID=j-cap; Path=/idp']);
      }
      if (url.startsWith(`${IAM_ORIGIN}/idp/authcenter/ActionAuthChain`) && init.method === 'GET') {
        return new Response(iamLoginHtml({ lcKey: 'lc-cap', chainCode: 'cc99' }), { status: 200 });
      }
      if (url === `${IAM_ORIGIN}/idp/displayVerificationCode.do`) {
        assert.match(init.headers.Cookie, /JSESSIONID=j-cap/);
        return new Response('true', { status: 200 });
      }
      if (url.startsWith(`${IAM_ORIGIN}/idp/Kaptcha.jpg`)) {
        captchaCalls++;
        return new Response(Buffer.from(`img-${captchaCalls}`), { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
      }
      if (url.startsWith(`${IAM_ORIGIN}/idp/themes/default/js/main/crypt.js`)) {
        return new Response(`//encrypt.setPublicKey('${stalePublicDerBase64}');\nencrypt.setPublicKey('${testPublicDerBase64}');`, { status: 200 });
      }
      if (url === `${IAM_ORIGIN}/idp/authcenter/ActionAuthChain?authnLcKey=lc-cap` && init.method === 'POST') {
        chainCalls++;
        const params = new URLSearchParams(init.body);
        assert.equal(params.get('j_username'), '2098765');
        assert.equal(params.get('spAuthChainCode'), 'cc99');
        const dec = privateDecrypt(
          { key: privateKey, padding: constants.RSA_PKCS1_PADDING },
          Buffer.from(params.get('j_password'), 'base64'),
        ).toString('utf8');
        assert.equal(dec, secretPassword);
        if (params.get('j_checkcode') !== 'GOOD') {
          return Response.json({ loginFailed: true, authnErrorTip: '验证码错误，请重新输入' });
        }
        return Response.json({ loginFailed: false });
      }
      if (url.startsWith(`${IAM_ORIGIN}/idp/AuthnEngine`)) {
        assert.equal(init.method, 'POST');
        return redirectResponse(`${AGI_ORIGIN}/callback?code=code99&state=st`, ['TGC=new-tgc; Path=/idp; Secure']);
      }
      if (url.startsWith(`${AGI_ORIGIN}/callback`)) {
        assert.equal(init.method, 'GET');
        return redirectResponse(`${AGI_ORIGIN}/sso/callback?token=fresh.jwt.token`);
      }
      throw new Error(`Unexpected request: ${init.method} ${url}`);
    },
  });

  const first = await client.passwordLogin({ jar, username: '2098765', password: secretPassword });
  assert.equal(first.ok, false);
  assert.equal(first.code, 'CAPTCHA_REQUIRED');
  assert.equal(first.retry, false);
  assert.match(first.captchaImage, /^data:image\/jpeg;base64,/);

  const wrong = await client.passwordLogin({
    jar,
    username: '2098765',
    password: secretPassword,
    captcha: 'BAD',
    existingForm: first,
  });
  assert.equal(wrong.ok, false);
  assert.equal(wrong.code, 'CAPTCHA_REQUIRED');
  assert.equal(wrong.retry, true);
  assert.equal(captchaCalls, 2);

  const ok = await client.passwordLogin({
    jar,
    username: '2098765',
    password: secretPassword,
    captcha: 'GOOD',
    existingForm: wrong,
  });
  assert.deepEqual(ok, { ok: true, accessToken: 'fresh.jwt.token' });
  assert.equal(chainCalls, 2);
  assert.match(jar.cookieHeader(`${IAM_ORIGIN}/idp/`), /TGC=new-tgc/);
});

test('passwordLogin classifies PASSWORD_REJECTED, MFA_REQUIRED views, and disallowed redirect origins', async () => {
  const formPage = iamLoginHtml({ lcKey: 'lc-err' });
  const makeClient = (handler) => createIamClient({
    fetchImpl: async (url, init) => {
      if (url === `${IAM_ORIGIN}/idp/displayVerificationCode.do`) return new Response('false');
      if (url.startsWith(`${IAM_ORIGIN}/idp/themes/default/js/main/crypt.js`)) {
        return new Response(`encrypt.setPublicKey('${testPublicDerBase64}');`);
      }
      return handler(url, init);
    },
  });
  const baseForm = {
    form: parseAuthen1Form(formPage, `${IAM_ORIGIN}/idp/authcenter/ActionAuthChain?authnLcKey=lc-err`),
    pageUrl: `${IAM_ORIGIN}/idp/authcenter/ActionAuthChain?authnLcKey=lc-err`,
    html: formPage,
  };

  const badPass = await makeClient(async () => Response.json({ loginFailed: true, authnErrorTip: '用户名或密码错误' }))
    .passwordLogin({ jar: createCookieJar(), username: '2098765', password: 'wrong', existingForm: baseForm });
  assert.equal(badPass.code, 'PASSWORD_REJECTED');

  for (const view of ['4', '3', '12', 'biometrics', 'startFidoLogin']) {
    const mfa = await makeClient(async () => Response.json({ loginFailed: true, view }))
      .passwordLogin({ jar: createCookieJar(), username: '2098765', password: 'pw', existingForm: baseForm });
    assert.equal(mfa.code, 'MFA_REQUIRED', `view=${view}`);
  }

  const secret = 'NeverLeakThisPassword';
  const evilRedirect = await makeClient(async (url) => {
    if (url.includes('ActionAuthChain')) return Response.json({ loginFailed: false });
    return redirectResponse('https://evil.example/phish');
  }).passwordLogin({ jar: createCookieJar(), username: '2098765', password: secret, existingForm: baseForm });
  assert.equal(evilRedirect.ok, false);
  assert.equal(evilRedirect.code, 'SSO_FAILED');
  assert.equal(JSON.stringify(evilRedirect).includes(secret), false);
});

test('toSbc and parseAuthen4Form parse live-shaped SMS form and reject tampered actions', () => {
  assert.equal(toSbc('ｕｓｅｒ　１２３！'), 'user 123!');
  const pageUrl = `${IAM_ORIGIN}/idp/authcenter/ActionAuthChain?entityId=${SCHOOL_ENTITY}&authnLcKey=lc-sms`;
  const html = iamLoginHtml({ lcKey: 'lc-sms', chainCode: 'smschain1' });
  const form4 = parseAuthen4Form(html, pageUrl);
  assert.ok(form4);
  assert.equal(
    form4.action,
    `${IAM_ORIGIN}/idp/AuthnEngine?currentAuth=urn_oasis_names_tc_SAML_2.0_ac_classes_SMSUsernamePassword&authnLcKey=lc-sms&entityId=${SCHOOL_ENTITY}`,
  );
  assert.equal(form4.lcKey, 'lc-sms');
  assert.equal(form4.fields.get('spAuthChainCode'), 'smschain1');
  assert.deepEqual(
    form4.order,
    ['j_username', 'type', 'sms_checkcode', 'popViewException', 'op', 'spAuthChainCode', 'j_checkcode'],
  );
  assert.equal(form4.fields.has('smsBtn'), false);

  const tampered = html.replace(
    'currentAuth=urn_oasis_names_tc_SAML_2.0_ac_classes_SMSUsernamePassword',
    'currentAuth=urn_oasis_names_tc_SAML_2.0_ac_classes_BAMUsernamePassword',
  );
  assert.equal(parseAuthen4Form(tampered, pageUrl), null);
});

test('passwordLogin returns SMS_REQUIRED with masked targets for biometrics/sms and view 4, falling back for face-only', async () => {
  const html = iamLoginHtml({ lcKey: 'lc-mfa', chainCode: 'initchain' });
  const pageUrl = `${IAM_ORIGIN}/idp/authcenter/ActionAuthChain?authnLcKey=lc-mfa`;
  const existingForm = { form: parseAuthen1Form(html, pageUrl), pageUrl, html };
  const makeClient = (chainPayload) => createIamClient({
    fetchImpl: async (url) => {
      if (url === `${IAM_ORIGIN}/idp/displayVerificationCode.do`) return new Response('false');
      if (url.startsWith(`${IAM_ORIGIN}/idp/themes/default/js/main/crypt.js`)) {
        return new Response(`encrypt.setPublicKey('${testPublicDerBase64}');`);
      }
      if (url.includes('ActionAuthChain')) return Response.json(chainPayload);
      throw new Error(`Unexpected URL: ${url}`);
    },
  });

  const bioSms = await makeClient({
    loginFailed: 'popViewException',
    view: 'biometrics',
    authList: 'sms',
    authnErrorTip: '增强认证',
    show_username: '2098765',
    mobile: '13812345678',
    email: 'alice@tongji.edu.cn',
    face: '1',
    currentAuChainCodeEx: 'exchain99',
  }).passwordLogin({ jar: createCookieJar(), username: '2098765', password: 'pw', existingForm });

  assert.equal(bioSms.ok, false);
  assert.equal(bioSms.code, 'SMS_REQUIRED');
  assert.equal(bioSms.smsUsername, '2098765');
  assert.equal(bioSms.form4.fields.get('spAuthChainCode'), 'exchain99');
  assert.deepEqual(bioSms.methods, [
    { type: 'sms', label: '手机短信', target: '138****5678' },
    { type: 'email', label: '邮箱验证码', target: 'a***@tongji.edu.cn' },
  ]);

  const faceOnly = await makeClient({
    loginFailed: true,
    view: 'biometrics',
    authList: 'sms',
    show_username: '2098765',
    face: '1',
  }).passwordLogin({ jar: createCookieJar(), username: '2098765', password: 'pw', existingForm });
  assert.equal(faceOnly.code, 'MFA_REQUIRED');

  const view4Fallback = await makeClient({
    loginFailed: true,
    view: '4',
    showViewExcepUsername: '２０９８７６５',
  }).passwordLogin({ jar: createCookieJar(), username: '2098765', password: 'pw', existingForm });
  assert.equal(view4Fallback.code, 'SMS_REQUIRED');
  assert.equal(view4Fallback.smsUsername, '2098765');
  assert.deepEqual(view4Fallback.methods, [{ type: 'sms', label: '手机短信', target: '' }]);
});

test('sendSmsCode and submitSmsCode support cooldowns, invalid codes, and final SAML token exchange', async () => {
  const html = iamLoginHtml({ lcKey: 'lc-sms-ok', chainCode: 'smscc1' });
  const pageUrl = `${IAM_ORIGIN}/idp/authcenter/ActionAuthChain?authnLcKey=lc-sms-ok`;
  const form4 = parseAuthen4Form(html, pageUrl);
  const jar = createCookieJar();
  let sendCount = 0;

  const client = createIamClient({
    fetchImpl: async (url, init) => {
      if (url === `${IAM_ORIGIN}/idp/sendCheckCode.do`) {
        sendCount++;
        const params = new URLSearchParams(init.body);
        assert.equal(params.get('j_username'), '2098765');
        assert.equal(params.get('type'), 'email');
        if (sendCount === 1) {
          return Response.json({ message: 'I18NMessage.sendSMSCheckCodeSuccessmsg', validTime: 5 });
        }
        return Response.json({ message: 'I18NMessage.sendSMSCheckCodeTooFast' });
      }
      if (url === `${IAM_ORIGIN}/idp/authcenter/ActionAuthChain?authnLcKey=lc-sms-ok`) {
        const params = new URLSearchParams(init.body);
        assert.equal(params.get('j_username'), '2098765');
        assert.equal(params.get('type'), 'email');
        assert.equal(params.get('spAuthChainCode'), 'smscc1');
        if (params.get('sms_checkcode') !== '654321') {
          return Response.json({ loginFailed: 'popViewException', view: '4', authnErrorTip: '验证码不正确' });
        }
        return Response.json({ loginFailed: false });
      }
      if (url === form4.action) {
        const params = new URLSearchParams(init.body);
        assert.equal(params.get('sms_checkcode'), '654321');
        return redirectResponse(`${AGI_ORIGIN}/callback?code=c-sms&state=st`, ['TGC=sms-tgc; Path=/idp; Secure']);
      }
      if (url.startsWith(`${AGI_ORIGIN}/callback`)) {
        return redirectResponse(`${AGI_ORIGIN}/sso/callback?token=sms.jwt.token`);
      }
      throw new Error(`Unexpected request: ${init.method} ${url}`);
    },
  });

  const sent = await client.sendSmsCode({ jar, smsUsername: '2098765', method: 'email', pageUrl });
  assert.deepEqual(sent, { ok: true, validMinutes: 5 });

  const tooFast = await client.sendSmsCode({ jar, smsUsername: '2098765', method: 'email', pageUrl });
  assert.deepEqual(tooFast, { ok: false, code: 'SMS_TOO_FAST' });

  const badCode = await client.submitSmsCode({ jar, form4, pageUrl, smsUsername: '2098765', method: 'email', code: '000000' });
  assert.equal(badCode.ok, false);
  assert.equal(badCode.code, 'SMS_CODE_INVALID');

  const ok = await client.submitSmsCode({ jar, form4, pageUrl, smsUsername: '2098765', method: 'email', code: '654321' });
  assert.deepEqual(ok, { ok: true, accessToken: 'sms.jwt.token' });
  assert.match(jar.cookieHeader(`${IAM_ORIGIN}/idp/`), /TGC=sms-tgc/);
});
