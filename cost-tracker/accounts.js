import { isIPv4 } from 'node:net';


const path = '/api/model-cost-quota';
const maxBodyBytes = 64 * 1024;
const errors = new Map(Object.entries({
  invalid_request: [400, 'Invalid Model cost tracker request.'],
  local_owner_required: [403, 'Open Model cost tracker in the local Harness Desktop app or a signed-in loopback browser.'],
  unknown_action: [400, 'Unknown Model cost tracker action.'],
  invalid_account: [400, 'Choose the primary or secondary account.'],
  invalid_token: [400, 'Enter a valid K token.'],
  account_not_configured: [409, 'That K account is not configured.'],
  connection_failed: [502, 'Could not connect to K.'],
  quota_failed: [502, 'Could not retrieve K quota.'],
  storage_failed: [500, 'Could not access Model cost tracker storage.'],
  worker_spawn: [503, 'K Python environment unavailable.'],
  internal_error: [500, 'Model cost tracker could not complete the request.'],
}));

function reply(res, status, body, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, no-transform',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(JSON.stringify(body));
}

function fail(res, code, statusOverride, headers) {
  if (!errors.has(code)) code = 'internal_error';
  const [status, message] = errors.get(code);
  return reply(res, statusOverride ?? status, { error: { code, message } }, headers);
}

function loopbackAddress(address) {
  if (typeof address !== 'string') return false;
  const ip = address.toLowerCase();
  const v4 = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  return ip === '::1' || (isIPv4(v4) && v4.startsWith('127.'));
}

function localUiRequest(req, protocol) {
  const { host, origin, 'sec-fetch-site': fetchSite, 'x-model-cost-quota-request': marker } = req.headers;
  if (!loopbackAddress(req.socket.remoteAddress) || !loopbackAddress(req.socket.localAddress)) return false;
  if (marker !== '1' || typeof host !== 'string') return false;
  if (!/^(?:[a-z0-9.]+|\[[0-9a-f:.]+\])(?::[0-9]+)?$/i.test(host)) return false;
  try {
    const expected = new URL(`${protocol}//${host}`);
    const hostname = expected.hostname;
    if (!(hostname === 'localhost' || hostname === '[::1]' || loopbackAddress(hostname) ||
      /^\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\]$/i.test(hostname))) return false;
    // Desktop's owned dsh-app forwarder strips both browser headers and adds
    // its Host-issued browser cookie. The marker requires a CORS preflight
    // cross-origin, which this route never grants; it is not authentication.
    if (origin === undefined) return fetchSite === undefined;
    return origin === expected.origin && (fetchSite === undefined || fetchSite === 'same-origin');
  } catch {
    return false;
  }
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBodyBytes) {
      req.resume();
      throw new Error('invalid_request');
    }
    chunks.push(chunk);
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size)));
}

function validate(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.action !== 'string') {
    throw new Error('invalid_request');
  }
  const { action, account, token } = body;
  switch (action) {
    case 'status':
      return { action };
    case 'save':
    case 'forget':
    case 'select':
    case 'refresh':
      if (account !== 'primary' && account !== 'secondary') throw new Error('invalid_account');
      if (action !== 'save') return { action, account };
      if (typeof token !== 'string' || !token.trim()) throw new Error('invalid_token');
      return { action, account, token };
    default:
      throw new Error('unknown_action');
  }
}

export function registerAccounts(ctx, worker) {
  const { connection, webServer } = ctx;
  const { protocol } = new URL(webServer.getOrigin());


  ctx.effect(() => webServer.register({
    kind: 'exact',
    path,
    async handler(req, res, peerArg) {
      if (!localUiRequest(req, protocol)) return fail(res, 'local_owner_required');
      // DSH 0.4 authenticates routes in the web server and passes the Peer;
      // connection.admit now needs an extra `connection:authentication` inject.
      let peer = peerArg;
      if (!peer) {
        const admission = connection.admit(req);
        if ('rejection' in admission) return fail(res, 'local_owner_required', admission.rejection);
        peer = admission.peer;
      }
      if (peer.principal.kind !== 'owner' || peer.signal.aborted) {
        return fail(res, 'local_owner_required');
      }
      if (req.method !== 'POST') return fail(res, 'invalid_request', 405, { Allow: 'POST' });
      if (!/^application\/json(?:\s*;|\s*$)/i.test(req.headers['content-type'] ?? '')) {
        return fail(res, 'invalid_request', 415);
      }
      if (Number(req.headers['content-length']) > maxBodyBytes) return fail(res, 'invalid_request', 413);

      let body;
      try {
        body = await readBody(req);
      } catch {
        if (!res.destroyed) return fail(res, 'invalid_request');
        return;
      }
      try {
        const payload = validate(body);
        const result = await worker.request(payload);
        if (res.destroyed) return;
        return reply(res, 200, { result });
      } catch (error) {
        if (!res.destroyed) return fail(res, error instanceof Error ? error.message : 'internal_error');
      }
    },
  }));


}
