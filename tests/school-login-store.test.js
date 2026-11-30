import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rmdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSchoolLoginStore } from '../lib/school-login-store.js';

const account = { username: '7654321', password: 'Synthetic-only-安全-Password!' };

async function fixture(action) {
  const folder = await mkdtemp(join(tmpdir(), 'tongji-school-login-'));
  try { await action(join(folder, 'private', 'school-login.json'), folder); }
  finally { await rm(folder, { recursive: true, force: true }); }
}

function fakeCrypto() {
  const data = new Map();
  let number = 0;
  return {
    protect: async (plaintext) => {
      const cipher = Buffer.from(`synthetic-ciphertext-${++number}`).toString('base64');
      data.set(cipher, plaintext);
      return cipher;
    },
    unprotect: async (ciphertext) => {
      if (!data.has(ciphertext)) throw new Error(account.password);
      return data.get(ciphertext);
    },
  };
}

function create(file, crypto = fakeCrypto()) {
  return createSchoolLoginStore({ file, platform: 'win32', ...crypto });
}

test('school login encrypts both fields and status never decrypts or exposes credentials', async () => {
  await fixture(async (file) => {
    const crypto = fakeCrypto();
    let decryptions = 0;
    const store = create(file, { ...crypto, unprotect: async (cipher) => { decryptions++; return crypto.unprotect(cipher); } });
    assert.deepEqual(await store.status(), { supported: true, configured: false, usernameHint: null });
    assert.deepEqual(await store.read(), null);
    assert.deepEqual(await store.save(account), { supported: true, configured: true, usernameHint: '76***21' });
    const disk = await readFile(file, 'utf8');
    assert.equal(disk.includes(account.username), false);
    assert.equal(disk.includes(account.password), false);
    assert.equal(disk.includes('password'), false);
    assert.deepEqual(await store.status(), { supported: true, configured: true, usernameHint: '76***21' });
    assert.equal(decryptions, 0);
    assert.deepEqual(await store.read(), account);
    assert.equal(decryptions, 1);
  });
});

test('unsupported platforms never write plaintext or invoke encryption', async () => {
  await fixture(async (file) => {
    const store = createSchoolLoginStore({ file, platform: 'linux', protect: () => assert.fail('encryption called'), unprotect: () => assert.fail('decryption called') });
    assert.deepEqual(await store.status(), { supported: false, configured: false, usernameHint: null });
    await assert.rejects(store.save(account), { code: 'SCHOOL_LOGIN_UNSUPPORTED' });
    await assert.rejects(store.read(), { code: 'SCHOOL_LOGIN_UNSUPPORTED' });
    await assert.rejects(readFile(file), { code: 'ENOENT' });
    assert.deepEqual(await store.clear(), { supported: false, configured: false, usernameHint: null });
  });
});

test('invalid input errors do not echo supplied username or password', async () => {
  await fixture(async (file) => {
    const store = create(file);
    const cases = [null, { username: 'do-not-echo-this\n', password: 'unsafe\nsecret' },
      { username: '123', password: '\0' }, { username: '123', password: 'x'.repeat(257) },
      { username: 'a'.repeat(65), password: 'secret' }, { username: '123', password: '' }];
    for (const input of cases) {
      await assert.rejects(store.save(input), (error) => {
        assert.equal(error.code, 'SCHOOL_LOGIN_INVALID_INPUT');
        if (input?.password) assert.equal(error.message.includes(input.password), false);
        assert.equal(error.cause, undefined);
        return true;
      });
    }
    await assert.rejects(readFile(file), { code: 'ENOENT' });
  });
});

test('short username is completely masked; password whitespace is retained', async () => {
  await fixture(async (file) => {
    const store = create(file);
    const short = { username: '  abc  ', password: '  P a s s  ' };
    assert.equal((await store.save(short)).usernameHint, '***');
    assert.deepEqual(await store.read(), { username: 'abc', password: short.password });
  });
});

test('crypto failures are redacted and preserve the previous encrypted file', async () => {
  await fixture(async (file) => {
    const crypto = fakeCrypto();
    const store = create(file, crypto);
    await store.save(account);
    const before = await readFile(file);
    const broken = create(file, { ...crypto, protect: async () => { throw new Error(account.password); } });
    await assert.rejects(broken.save({ ...account, password: 'replacement-secret' }), (error) => {
      assert.equal(error.code, 'SCHOOL_LOGIN_PROTECTION_FAILED');
      assert.equal(error.message.includes(account.password), false);
      assert.equal(error.cause, undefined);
      return true;
    });
    assert.deepEqual(await readFile(file), before);
    const brokenRead = create(file, { ...crypto, unprotect: () => { throw new Error(account.password); } });
    await assert.rejects(brokenRead.read(), (error) => error.code === 'SCHOOL_LOGIN_INVALID_STORE' && !error.message.includes(account.password));
    assert.deepEqual(await readFile(file), before);
    assert.equal((await brokenRead.status()).configured, true);
  });
});

test('corrupt files are preserved until explicitly cleared, without touching adjacent credentials', async () => {
  await fixture(async (file, folder) => {
    await mkdir(join(folder, 'private'));
    const text = `{"password":"${account.password}"}`;
    await writeFile(file, text);
    const adjacent = join(folder, 'private', 'credentials.json');
    await writeFile(adjacent, 'unrelated synthetic AI token');
    const store = create(file);
    await assert.rejects(store.status(), { code: 'SCHOOL_LOGIN_INVALID_STORE' });
    await assert.rejects(store.read(), { code: 'SCHOOL_LOGIN_INVALID_STORE' });
    await assert.rejects(store.save(account), { code: 'SCHOOL_LOGIN_INVALID_STORE' });
    assert.equal(await readFile(file, 'utf8'), text);
    await store.clear();
    await store.clear();
    assert.equal(await readFile(adjacent, 'utf8'), 'unrelated synthetic AI token');
    assert.deepEqual(await readdir(join(folder, 'private')), ['credentials.json']);
  });
});

test('oversized or malformed ciphertext and metadata are rejected without decryption', async () => {
  await fixture(async (file, folder) => {
    await mkdir(join(folder, 'private'));
    const store = create(file, { protect: async () => 'unused', unprotect: async () => assert.fail('decryption called') });
    const doc = { version: 1, protection: 'windows-dpapi-current-user', usernameHint: '76***21', ciphertext: 'YQ==' };
    for (const value of [{ ...doc, ciphertext: 'YQ' }, { ...doc, usernameHint: account.username },
      { ...doc, password: account.password }, { ...doc, ciphertext: 'a'.repeat(40_000) }]) {
      await writeFile(file, JSON.stringify(value));
      await assert.rejects(store.status(), { code: 'SCHOOL_LOGIN_INVALID_STORE' });
      await assert.rejects(store.read(), { code: 'SCHOOL_LOGIN_INVALID_STORE' });
    }
  });
});

test('a failed private write cannot replace an existing target directory', async () => {
  await fixture(async (file) => {
    await mkdir(file, { recursive: true });
    const store = create(file);
    await assert.rejects(store.save(account), { code: 'SCHOOL_LOGIN_INVALID_STORE' });
    await assert.rejects(store.clear(), { code: 'SCHOOL_LOGIN_WRITE_FAILED' });
    assert.deepEqual(await readdir(file), []);
  });
});

test('an unusable parent path preserves the unrelated file and returns a safe platform-independent error', async () => {
  await fixture(async (file, folder) => {
    const existing = join(folder, 'private');
    await writeFile(existing, 'synthetic-existing-file');
    const store = create(file);
    await assert.rejects(store.save(account), (error) => {
      // lstat reports ENOENT on Windows and ENOTDIR on POSIX for this path.
      assert.ok(['SCHOOL_LOGIN_WRITE_FAILED', 'SCHOOL_LOGIN_INVALID_STORE'].includes(error.code));
      assert.equal(error.message.includes(account.password), false);
      return true;
    });
    assert.equal(await readFile(existing, 'utf8'), 'synthetic-existing-file');
    assert.deepEqual(await readdir(folder), ['private']);
  });
});

test('a parent changed after validation fails during the private write without overwriting unrelated data', async () => {
  await fixture(async (file, folder) => {
    const existing = join(folder, 'private');
    await mkdir(existing);
    const crypto = fakeCrypto();
    const store = create(file, { ...crypto, protect: async plaintext => {
      await rmdir(existing);
      await writeFile(existing, 'synthetic-existing-file');
      return crypto.protect(plaintext);
    } });
    await assert.rejects(store.save(account), error => {
      assert.equal(error.code, 'SCHOOL_LOGIN_WRITE_FAILED');
      assert.equal(error.message.includes(account.password), false);
      return true;
    });
    assert.equal(await readFile(existing, 'utf8'), 'synthetic-existing-file');
    assert.deepEqual(await readdir(folder), ['private']);
  });
});

test('same-file stores serialize save, read, clear and subsequent saves', async () => {
  await fixture(async (file) => {
    const crypto = fakeCrypto();
    let release;
    const blocker = new Promise((resolve) => { release = resolve; });
    const first = create(file, { ...crypto, protect: async (plaintext) => { await blocker; return crypto.protect(plaintext); } });
    const second = create(file, crypto);
    const saving = first.save(account);
    const reading = second.read();
    const clearing = second.clear();
    const nextAccount = { username: '7654322', password: 'Another-synthetic-secret' };
    const nextSaving = second.save(nextAccount);
    release();
    await saving;
    assert.deepEqual(await reading, account);
    await clearing;
    assert.equal((await nextSaving).configured, true);
    assert.deepEqual(await second.read(), nextAccount);
  });
});

test('only the owned filename is accepted and incomplete crypto injection is rejected', () => {
  assert.throws(() => createSchoolLoginStore({ file: join(tmpdir(), 'credentials.json') }), { code: 'SCHOOL_LOGIN_INVALID_STORE' });
  assert.throws(() => createSchoolLoginStore({ protect: () => '' }), { code: 'SCHOOL_LOGIN_PROTECTION_FAILED' });
});

test('Windows DPAPI CurrentUser roundtrip stores no plaintext school credentials', { skip: process.platform !== 'win32' }, async () => {
  await fixture(async (file) => {
    const store = createSchoolLoginStore({ file });
    await store.save(account);
    assert.deepEqual(await store.read(), account);
    const another = createSchoolLoginStore({ file });
    assert.deepEqual(await another.read(), account);
    const disk = await readFile(file, 'utf8');
    assert.equal(disk.includes(account.username), false);
    assert.equal(disk.includes(account.password), false);
    await store.clear();
    assert.equal((await store.status()).configured, false);
  });
});
