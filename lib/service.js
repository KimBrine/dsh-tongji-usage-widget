import { fileURLToPath } from 'node:url';
import { queryUsage, getCredentialStatus, getCredentialRevision } from './api.js';
import { resolveLatestRelease } from './release-info.js';

const SETUP_COMMAND = `node "${fileURLToPath(new URL('../scripts/auth.mjs', import.meta.url))}" set-token`;
const VALID_RANGES = new Set(['today', 'yesterday', '7d']);
const REFRESH_INTERVAL_SECONDS = 30;
const CACHE_DURATION_MS = REFRESH_INTERVAL_SECONDS * 1000;
const MANUAL_COOLDOWN_MS = 3000;

const SAFE_ERRORS = {
  AUTH_MISSING: '尚未绑定同济平台登录令牌，请按下方说明在本机导入。',
  AUTH_EXPIRED: '同济平台登录已过期，请重新登录并导入 access_token。',
  INVALID_CREDENTIALS: '本机凭据不可读或格式无效，请重新导入。',
  NETWORK: '无法连接同济平台，稍后自动重试。',
  HTTP_ERROR: '平台暂时无法完成查询，稍后自动重试。',
  INVALID_RESPONSE: '平台返回格式已变化，请检查接口适配。',
  API_ERROR: '平台未接受此次查询，请稍后重试。',
  INVALID_DATA: '平台返回的数据不完整，暂时无法更新积分。',
};

function isAuthErrorCode(code) {
  return typeof code === 'string' && (code.startsWith('AUTH_') || code === 'INVALID_CREDENTIALS');
}

/** Shared by every window in this host; only redacted reports are cached in memory. */
export function createUsageService({
  query = queryUsage,
  credentialStatus = getCredentialStatus,
  credentialRevision = credentialStatus === getCredentialStatus ? getCredentialRevision : async () => 'test',
  now = Date.now,
  autoLogin = null,
  updateChecker = null,
  updateInstaller = null,
  releaseResolver = resolveLatestRelease,
} = {}) {
  const cache = new Map();
  const pending = new Map();
  let disposed = false;
  let epoch = 0;
  let revision;
  let authError = null;
  let authFailureAt = -Infinity;
  let installation = null;

  const updateStatus = () => ({
    ...updateChecker?.status(),
    ...(updateInstaller ? { installer: updateInstaller.status() } : {}),
  });

  const invalidate = () => {
    epoch++;
    cache.clear();
    pending.clear();
  };

  return {
    async status({ range = 'today', force = false } = {}) {
      if (!VALID_RANGES.has(range)) {
        throw Object.assign(new Error('不支持的统计范围。'), { code: 'INVALID_ARGUMENT' });
      }
      if (disposed) throw new Error('积分监控已停用。');

      // Version checks have their own cache and must never delay campus queries.
      void updateChecker?.check();

      let credential;
      try {
        credential = await credentialStatus();
      } catch {
        credential = { configured: false, type: null };
      }
      if (disposed) throw new Error('积分监控已停用。');

      const common = {
        credential,
        setupCommand: SETUP_COMMAND,
        refreshInterval: REFRESH_INTERVAL_SECONDS,
        ...(autoLogin ? { autoLogin: await autoLogin.status() } : {}),
        ...(updateChecker ? { updates: updateStatus() } : {}),
      };

      if (!credential.configured) {
        invalidate();
        revision = null;
        authError = { code: 'AUTH_MISSING', message: SAFE_ERRORS.AUTH_MISSING };
        return { ...common, report: null, error: authError };
      }

      const nextRevision = await credentialRevision();
      if (revision !== nextRevision) {
        invalidate();
        revision = nextRevision;
        authError = null;
      }

      const ttl = force ? MANUAL_COOLDOWN_MS : CACHE_DURATION_MS;
      if (authError && now() - authFailureAt < ttl) {
        return { ...common, report: null, error: authError };
      }

      const entry = cache.get(range);
      if (entry && now() - entry.at < ttl) {
        return { ...common, ...entry.value };
      }

      if (pending.has(range)) {
        const value = await pending.get(range);
        if (autoLogin) common.autoLogin = await autoLogin.status();
        return { ...common, ...value };
      }

      let activeEpoch = epoch;
      const startedEpoch = activeEpoch;
      const promise = (async () => {
        let value;
        try {
          value = { report: await query({ range }), error: null };
        } catch (error) {
          const code = Object.hasOwn(SAFE_ERRORS, error?.code) ? error.code : 'NETWORK';
          if (isAuthErrorCode(code)) {
            invalidate();
            const postInvalidateEpoch = epoch;
            authError = { code, message: SAFE_ERRORS[code] };
            authFailureAt = now();
            let retried = false;
            if (code === 'AUTH_EXPIRED' && autoLogin) {
              try { await autoLogin.requestRenew(); } catch { /* surfaced by autoLogin status */ }
              if (!disposed && epoch === postInvalidateEpoch) {
                const refreshedRevision = await credentialRevision();
                if (refreshedRevision && refreshedRevision !== revision && !disposed && epoch === postInvalidateEpoch) {
                  retried = true;
                  revision = refreshedRevision;
                  authError = null;
                  activeEpoch = epoch;
                  try {
                    value = { report: await query({ range }), error: null };
                  } catch (retryError) {
                    const retryCode = Object.hasOwn(SAFE_ERRORS, retryError?.code) ? retryError.code : 'NETWORK';
                    if (isAuthErrorCode(retryCode)) {
                      invalidate();
                      authError = { code: retryCode, message: SAFE_ERRORS[retryCode] };
                      authFailureAt = now();
                    }
                    value = {
                      report: null,
                      error: { code: retryCode, message: SAFE_ERRORS[retryCode] },
                    };
                  }
                }
              }
              common.autoLogin = await autoLogin.status();
            }
            if (!retried) {
              value = {
                report: null,
                error: { code, message: SAFE_ERRORS[code] },
              };
            }
          } else {
            value = {
              report: entry?.value.report || null,
              error: { code, message: SAFE_ERRORS[code] },
            };
          }
        }

        if (activeEpoch !== epoch || disposed) {
          return {
            report: null,
            error: authError || { code: 'AUTH_MISSING', message: '登录凭据已变更，请刷新后重新查询。' },
          };
        }

        // Check removal or replacement even if no other tab made a request in between.
        if (await credentialRevision() !== revision) {
          invalidate();
          return {
            report: null,
            error: { code: 'AUTH_MISSING', message: '登录凭据已变更，请刷新后重新查询。' },
          };
        }

        if (!disposed) {
          cache.set(range, { at: now(), value });
          if (!value.error) authError = null;
        }
        return value;
      })();

      pending.set(range, promise);
      try {
        const value = await promise;
        return { ...common, ...value };
      } finally {
        if (pending.get(range) === promise) pending.delete(range);
      }
    },

    async checkUpdate() {
      if (disposed) throw new Error('积分监控已停用。');
      if (!updateChecker) throw new Error('更新检测暂不可用。');
      await updateChecker.check({ force: true });
      return { updates: updateStatus() };
    },

    installUpdate() {
      if (disposed) return Promise.reject(new Error('积分监控已停用。'));
      if (!updateInstaller) return Promise.reject(new Error('当前安装方式不支持一键更新，请下载 Release。'));
      if (installation) return installation;

      installation = (async () => {
        await updateInstaller.probe();
        if (!updateInstaller.status().canInstall) return { updates: updateStatus() };
        const release = await releaseResolver();
        if (disposed) throw new Error('积分监控已停用。');
        await updateInstaller.install(release);
        return { updates: updateStatus() };
      })().finally(() => {
        installation = null;
      });
      return installation;
    },

    dispose() {
      disposed = true;
      invalidate();
    },
  };
}
