'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable, Writable, PassThrough } = require('node:stream');
const { once } = require('node:events');
const { serve } = require('../studio/agent-mcp');

const tools = ['inspect', 'edit', 'undeclared'].map((name) => ({
  name,
  inputSchema: { type: 'object' },
  annotations: name === 'undeclared' ? undefined : { readOnlyHint: name === 'inspect' },
}));
function frame(id, method, params) {
  return Buffer.from(JSON.stringify({ jsonrpc: '2.0', method, id, params }) + '\r\n');
}
function init(protocolVersion = '2025-11-25') {
  return frame(0, 'initialize', {
    protocolVersion,
    capabilities: {},
    clientInfo: { name: 'test', version: '1' },
  });
}
async function exchange(chunks, options = {}) {
  let result = '';
  const output = new Writable({
    write(data, enc, done) {
      result += data.toString();
      done();
    },
  });
  const input = Readable.from(chunks);
  await serve({ input, output, tools, call: async (name, args) => ({ name, args }), ...options });
  return result
    .trimEnd()
    .split('\n')
    .map((s) => JSON.parse(s));
}

test('MCP answers before EOF; initializes with negotiated legacy capabilities', async () => {
  const input = new PassThrough(),
    output = new PassThrough();
  const server = serve({ input, output, tools });
  const ready = once(output, 'data');
  input.write(init('2025-06-18'));
  const [line] = await ready;
  const reply = JSON.parse(line);
  assert.equal(reply.result.protocolVersion, '2025-06-18');
  assert.deepEqual(reply.result.capabilities, { tools: {} });
  input.end();
  await server;
});

test('MCP accepts fragmented UTF-8, coalesced CRLF, string ids and escaped newlines', async () => {
  const request = frame('请求', 'tools/call', {
    name: 'inspect',
    arguments: { title: '先生，\n您好' },
  });
  const split = request.indexOf('先') + 1;
  const replies = await exchange([
    Buffer.concat([
      init('9999-01-01'),
      frame(undefined, 'notifications/initialized'),
      frame(1, 'ping'),
      request.subarray(0, split),
    ]),
    request.subarray(split),
  ]);
  assert.deepEqual(
    replies.map((item) => item.id),
    [0, 1, '请求'],
  );
  assert.equal(replies[0].result.protocolVersion, '2025-11-25');
  assert.deepEqual(replies[1].result, {});
  const payload = replies[2].result;
  assert.equal(payload.structuredContent.args.title, '先生，\n您好');
  assert.deepEqual(JSON.parse(payload.content[0].text), payload.structuredContent);
});

test('MCP read-only restriction applies to both discovery and execution; notifications do not mutate', async () => {
  const seen = [];
  const replies = await exchange(
    [
      frame(-1, 'tools/call', { name: 'inspect' }),
      init('2024-11-05'),
      frame(1, 'tools/list'),
      frame(2, 'tools/call', { name: 'edit' }),
      frame(3, 'tools/call', { name: 'undeclared' }),
      frame(undefined, 'tools/call', { name: 'inspect' }),
      frame(4, 'tools/call', { name: 'inspect', arguments: [] }),
      frame(5, 'tools/call', { name: 'inspect' }),
    ],
    {
      readOnly: true,
      call: (name) => {
        seen.push(name);
        return { ok: true };
      },
    },
  );
  assert.deepEqual(seen, ['inspect']);
  assert.equal(replies[0].error.code, -32002);
  assert.deepEqual(replies[2].result.tools, [tools[0]]);
  assert.deepEqual(
    replies.slice(3, 6).map((r) => r.error.code),
    [-32602, -32602, -32602],
  );
  assert.equal(replies[6].result.structuredContent, undefined);
  assert.deepEqual(JSON.parse(replies[6].result.content[0].text), { ok: true });
});

test('MCP handles stateless discovery, per-request version and metadata', async () => {
  const _meta = {
    'io.modelcontextprotocol/protocolVersion': '2026-07-28',
    'io.modelcontextprotocol/clientCapabilities': {},
  };
  const [discover, list, inspect, bad] = await exchange([
    frame(1, 'server/discover', { _meta }),
    frame(2, 'tools/list', { _meta }),
    frame(3, 'tools/call', { _meta, name: 'inspect' }),
    frame(4, 'tools/list', { _meta: { 'io.modelcontextprotocol/protocolVersion': '9999-01-01' } }),
  ]);
  assert.ok(discover.result.supportedVersions.includes('2026-07-28'));
  assert.equal(list.result.tools.length, 3);
  assert.equal(inspect.result.resultType, 'complete');
  assert.equal(inspect.result._meta['io.modelcontextprotocol/serverInfo'].name, 'pymo-studio');
  assert.equal(bad.error.code, -32022);
});

test('MCP recovers from malformed, excessive and unsupported requests', async () => {
  const replies = await exchange([
    Buffer.from('bad\n[]\n'),
    Buffer.from([255, 10]),
    Buffer.alloc(8 * 1024 * 1024, 65),
    Buffer.from('x\n'),
    init(),
    frame(1, 'missing'),
    frame(2, 'ping'),
  ]);
  assert.deepEqual(
    replies.map((r) => r.error?.code),
    [-32700, -32600, -32700, -32600, undefined, -32601, undefined],
  );
  assert.equal(replies.at(-1).id, 2);
});

test('MCP serializes async tools, cancels queued writes and reports actionable errors', async () => {
  const events = [];
  const replies = await exchange(
    [
      init(),
      frame(1, 'tools/call', { name: 'inspect' }),
      frame(2, 'tools/call', { name: 'edit' }),
      frame(undefined, 'notifications/cancelled', { requestId: 2 }),
      frame(3, 'tools/call', { name: 'edit' }),
      frame(4, 'ping'),
    ],
    {
      call: async (name) => {
        events.push(name);
        if (name === 'edit')
          throw Object.assign(Error('已变更'), { code: 'CONFLICT', details: { script: 'start' } });
        await new Promise((resolve) => setImmediate(resolve));
        events.push('done');
        return {};
      },
    },
  );
  assert.deepEqual(events, ['inspect', 'done', 'edit']);
  assert.deepEqual(
    replies.map((r) => r.id),
    [0, 1, 3, 4],
  );
  assert.equal(replies[2].result.isError, true);
  assert.deepEqual(replies[2].result.structuredContent, {
    code: 'CONFLICT',
    message: '已变更',
    details: { script: 'start' },
  });
});
