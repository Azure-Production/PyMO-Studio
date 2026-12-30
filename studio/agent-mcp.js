'use strict';

// Newline-framed JSON-RPC only. No application logging on the protocol stream.
const modern = '2026-07-28';
const legacy = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const supported = [modern, ...legacy];
const prefix = 'io.modelcontextprotocol/';
const serverInfo = { name: 'pymo-studio', version: require('./package.json').version };
const capabilities = { tools: {} };
const cache = { ttlMs: 0, cacheScope: 'private' };
const maxLine = 8 * 1024 * 1024;
const record = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const error = (code, message, data) => ({ error: { code, message, data } });

// Limit *bytes* before decoding, including the case of an unterminated line.
// Discard the remainder of an oversized request without losing the next one.
async function* frames(input) {
  let line = Buffer.allocUnsafe(65536),
    size = 0;
  for await (const part of input) {
    const buf = Buffer.isBuffer(part) ? part : Buffer.from(part);
    for (let start = 0; start < buf.length; ) {
      const lf = buf.indexOf(10, start);
      const end = lf < 0 ? buf.length : lf;
      const next = size + end - start;
      if (next <= maxLine) {
        if (next > line.length) {
          const larger = Buffer.allocUnsafe(Math.min(maxLine, Math.max(next, line.length * 2)));
          line.copy(larger, 0, 0, size);
          line = larger;
        }
        buf.copy(line, size, start, end);
      }
      size = next;
      if (lf < 0) break;
      yield size > maxLine ? null : line.subarray(0, size);
      size = 0;
      start = lf + 1;
    }
  }
  if (size) yield size > maxLine ? null : line.subarray(0, size);
}

function dispatcher(tools, call) {
  const allowed = new Set(tools.map((tool) => tool.name));
  let negotiated;
  return async ({ method, params = {} }) => {
    if (!record(params)) return error(-32602, 'Invalid params');
    const requested = params._meta?.[prefix + 'protocolVersion'];
    const current = requested === modern;
    if (requested !== undefined && !current)
      return error(-32022, 'Unsupported protocol version', { requested, supported });
    if (current && !record(params._meta[prefix + 'clientCapabilities']))
      return error(-32602, 'Missing clientCapabilities');
    const ok = (result) => ({
      result: current
        ? { ...result, resultType: 'complete', _meta: { [prefix + 'serverInfo']: serverInfo } }
        : result,
    });
    if (current && method === 'server/discover')
      return ok({ supportedVersions: supported, capabilities, ...cache });
    if (!current && method === 'initialize') {
      if (negotiated) return error(-32600, 'Already initialized');
      if (typeof params.protocolVersion !== 'string')
        return error(-32602, 'Missing protocolVersion');
      negotiated = legacy.includes(params.protocolVersion) ? params.protocolVersion : legacy[0];
      return ok({ protocolVersion: negotiated, capabilities, serverInfo });
    }
    if (!current && method === 'ping') return ok({});
    if (!current && !negotiated) return error(-32002, 'Initialize the MCP server first');
    if (method === 'tools/list') {
      if (params.cursor != null && params.cursor !== '') return error(-32602, 'Invalid cursor');
      return ok(current ? { tools, ...cache } : { tools });
    }
    if (method !== 'tools/call') return error(-32601, 'Method not found');
    const { name, arguments: args = {} } = params;
    if (!allowed.has(name)) return error(-32602, 'Unknown or unavailable tool');
    if (!record(args)) return error(-32602, 'Expected an object for arguments');
    let value,
      isError = false;
    try {
      value = await call(name, args);
    } catch (err) {
      isError = true;
      value = {
        code: err?.code ?? 'TOOL_ERROR',
        message: err?.message ?? String(err),
        details: err?.details,
      };
    }
    const response = { isError, content: [{ type: 'text', text: JSON.stringify(value) }] };
    if (current || negotiated >= '2025-06-18') response.structuredContent = value;
    return ok(response);
  };
}

async function serve({
  input = process.stdin,
  output = process.stdout,
  tools,
  call,
  readOnly = false,
}) {
  const dispatch = dispatcher(
    tools.filter((t) => !readOnly || t.annotations?.readOnlyHint === true),
    call,
  );
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const pending = new Map();
  let tail = Promise.resolve(),
    queued = 0,
    bytes = 0,
    stopped = false;
  function stop() {
    stopped = true;
    input.destroy?.();
  }
  output.on('error', stop);
  output.on('close', stop);

  function enqueue(id, length, execute) {
    // Serialize project operations, but keep listening for cancellations while
    // an async export runs. An in-progress save finishes atomically.
    const job = { cancelled: false };
    if (id !== null) pending.set(id, job);
    queued++;
    bytes += length;
    tail = tail
      .then(async () => {
        if (stopped || job.cancelled) return;
        let line;
        try {
          line = JSON.stringify({ jsonrpc: '2.0', id, ...(await execute()) });
        } catch {
          line = JSON.stringify({ jsonrpc: '2.0', id, ...error(-32603, 'Internal error') });
        }
        if (!stopped && !job.cancelled) {
          await new Promise((resolve, reject) => {
            output.write(line + '\n', (err) => (err ? reject(err) : resolve()));
          });
        }
      })
      .catch(stop)
      .finally(() => {
        pending.delete(id);
        queued--;
        bytes -= length;
      });
  }
  try {
    for await (const line of frames(input)) {
      if (queued >= 32 || bytes >= maxLine) await tail;
      if (stopped) break;
      if (line === null) {
        enqueue(null, 0, () => error(-32600, 'Request exceeds 8 MiB'));
        continue;
      }
      let message;
      try {
        const text = decoder.decode(line);
        if (!text.trim()) continue;
        message = JSON.parse(text);
      } catch {
        enqueue(null, 0, () => error(-32700, 'Parse error'));
        continue;
      }
      if (!record(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
        enqueue(null, 0, () => error(-32600, 'Invalid request'));
        continue;
      }
      const { id, method } = message;
      if (id === undefined) {
        // Includes notifications/initialized. A call with no id must never execute.
        if (method === 'notifications/cancelled') {
          const job = pending.get(message.params?.requestId);
          if (job) job.cancelled = true;
        }
        continue;
      }
      if ((typeof id !== 'string' && !Number.isSafeInteger(id)) || pending.has(id)) {
        enqueue(null, 0, () => error(-32600, 'Invalid or duplicate request id'));
        continue;
      }
      enqueue(id, line.length, () => dispatch(message));
    }
  } catch (err) {
    if (!stopped) throw err;
  } finally {
    await tail;
    output.off('error', stop);
    output.off('close', stop);
  }
}

module.exports = { serve };
