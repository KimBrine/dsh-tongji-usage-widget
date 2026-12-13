const MAX_HEADER_GUARD_STATUS = 599;

export function sendJson(res, status, body, extraHeaders = {}) {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(JSON.stringify(body));
}

function normalizeRejectionStatus(status, preserveRejectionStatus) {
  if (preserveRejectionStatus && typeof status === 'number' && status >= 400 && status <= MAX_HEADER_GUARD_STATUS) {
    return status;
  }
  return 403;
}

function checkPeerAuthorization(peer, preserveRejectionStatus) {
  if (peer?.signal?.aborted) {
    return normalizeRejectionStatus(401, preserveRejectionStatus);
  }
  return peer?.principal?.kind === 'owner' ? null : 403;
}

/**
 * Enforces the widget marker header, cross-site fetch metadata, and DSH's host connection guard.
 * Supports both DSH <= 0.2.x (`connection.requestRejection`) and DSH 0.3+ (`peer` / `connection.admit`).
 * Returns null when authorized, or an HTTP status code when rejected.
 */
export function verifyWidgetRequest(req, ctx, { peer, preserveRejectionStatus = true } = {}) {
  if (req.headers['sec-fetch-site'] === 'cross-site' || req.headers['x-tongji-widget'] !== '1') {
    return 403;
  }
  if (typeof ctx?.connection?.requestRejection === 'function') {
    try {
      const rejection = ctx.connection.requestRejection(req);
      return rejection ? normalizeRejectionStatus(rejection, preserveRejectionStatus) : null;
    } catch {
      return 403;
    }
  }
  if (peer !== undefined) {
    return checkPeerAuthorization(peer, preserveRejectionStatus);
  }
  if (typeof ctx?.connection?.admit === 'function') {
    try {
      const admission = ctx.connection.admit({
        headers: req.headers,
        method: req.method,
        url: new URL(req.url || '/', 'http://127.0.0.1').href,
        transport: 'http',
        socket: req.socket,
      });
      if (admission && typeof admission === 'object' && 'rejection' in admission) {
        return normalizeRejectionStatus(admission.rejection, preserveRejectionStatus);
      }
      return checkPeerAuthorization(admission?.peer, preserveRejectionStatus);
    } catch {
      return 403;
    }
  }
  return 403;
}

export async function readBoundedJson(req, maxBytes = 2048) {
  const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/json') {
    throw Object.assign(new Error('Expected application/json content type.'), { code: 'INVALID_CONTENT_TYPE' });
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      throw Object.assign(new Error('Request payload exceeds limit.'), { code: 'PAYLOAD_TOO_LARGE' });
    }
    chunks.push(chunk);
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw Object.assign(new Error('Malformed JSON payload.'), { code: 'INVALID_JSON' });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw Object.assign(new Error('JSON payload must be an object.'), { code: 'INVALID_JSON_OBJECT' });
  }
  return parsed;
}
