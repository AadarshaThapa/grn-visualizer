const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const app = require('../server');

// Keep the original fetch for loopback even when the model provider is stubbed.
const request = globalThis.fetch;
let server, base;
before(async () => {
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));

async function api(route, params, expected = 200) {
  const response = await request(base + '/api/' + route, params);
  const body = await response.json();
  assert.equal(response.status, expected, JSON.stringify(body).slice(0, 300));
  if (expected >= 400) {
    assert.equal(body.success, false);
    assert.ok(body.error);
  }
  return body;
}

function upload(name, contents, fields = {}, status = 200) {
  const body = new FormData();
  body.set('networkFile', new Blob([contents]), name);
  for (const [key, value] of Object.entries(fields)) body.set(key, value);
  return api('upload', { method: 'POST', body }, status);
}

test('serves the app and its browser libraries locally', async () => {
  for (const route of ['/', '/vendor/d3.min.js', '/vendor/lucide.min.js', '/vendor/dm.woff2']) {
    const response = await request(base + route);
    assert.equal(response.status, 200, route);
    assert.ok((await response.arrayBuffer()).byteLength > 0);
  }
});

test('sample API selects the weighted sheet and only serves listed datasets', async () => {
  const { data } = await api('sample');
  assert.equal(data.meta.sheet, 'network_optimized_weights');
  assert.equal(data.edges.length, 31);
  assert.equal(data.nodes.length, 21);
  const measurement = await api('sample?dataset=schade&sheet=network_weights');
  assert.equal(measurement.data.meta.sheet, 'network_weights');
  for (const [dataset, count] of [
    ['dahlquist', 15],
    ['proteins', 18],
    ['demo', 5],
  ]) {
    assert.equal((await api('sample?dataset=' + dataset)).data.nodes.length, count);
  }
  await api('sample?dataset=other', undefined, 400);
  await api('sample?sheet=missing', undefined, 400);
  await api('sample?mode=weighted&mode=auto', undefined, 400);
});

test('multipart upload respects orientation and unweighted options', async () => {
  const matrix = 'id\tA\tB\nA\t0\t-2\nB\t0\t0';
  const { data } = await upload('matrix.TSV', matrix, { orientation: 'columns' });
  assert.equal(data.meta.name, 'matrix.TSV');
  assert.deepEqual(data.edges, [{ source: 'B', target: 'A', type: 'repression', weight: 2 }]);
  const unsigned = await upload('matrix.tsv', matrix, { mode: 'unweighted' });
  assert.deepEqual(unsigned.data.edges, [{ source: 'A', target: 'B', type: 'unknown', weight: null }]);
});

test('the same uploaded workbook can be compared by changing the worksheet', async () => {
  const file = await readFile(
    path.join(__dirname, '../inputs/21-genes_31-edges_Schade-data_estimation_output.xlsx')
  );
  const settings = { orientation: 'auto', mode: 'auto' };
  const before = await upload('same.xlsx', file, { ...settings, sheet: 'network_weights' });
  const after = await upload('same.xlsx', file, { ...settings, sheet: 'network_optimized_weights' });
  const { compare } = require('../public/graph-engine');
  const { counts } = compare(before.data, after.data);
  assert.equal(counts.sign, 2);
  assert.equal(counts.magnitude, 29);
});

test('uploads produce useful errors for missing, unsupported, invalid and oversized inputs', async () => {
  await api('upload', { method: 'POST', body: new FormData() }, 400);
  await upload('test.xml', '', {}, 400);
  await upload('test.txt', 'A 1 B', {}, 400);
  const malformed = await upload('matrix.csv', ',a\na,invalid', {}, 400);
  assert.match(malformed.error, /B2/);
  await upload('matrix.csv', Buffer.alloc(10 * 1024 * 1024 + 1), {}, 413);
});

function configure(t, key) {
  const previousKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = key;
  t.after(() => {
    if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousKey;
  });
}

function ask(body, status = 200, origin = base) {
  return api(
    'interpret',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify(body),
    },
    status
  );
}

test('AI is optional, same-origin and accepts a single bounded question', async (t) => {
  const upstream = t.mock.method(globalThis, 'fetch', () => {
    throw new Error('Unexpected external call');
  });
  configure(t, '');
  assert.deepEqual(await api('config'), { aiAvailable: false });
  await ask({ question: 'Node count?' }, 503);
  process.env.OPENAI_API_KEY = 'test-only';
  assert.deepEqual(await api('config'), { aiAvailable: true });
  await ask({ question: 'Node count?' }, 403, 'https://example.org');
  await ask({ question: ' ' }, 400);
  await ask({ question: 'x'.repeat(1001) }, 400);
  await ask({ question: 'x'.repeat(10000) }, 413);
  await ask({ question: 'Summary', graph: {} }, 400);
  assert.equal(upstream.mock.callCount(), 0);
});

function answer(query) {
  return Response.json({
    output: [{ type: 'function_call', name: 'query_graph', arguments: JSON.stringify(query) }],
  });
}

test('AI produces a constrained graph query without forwarding the graph', async (t) => {
  configure(t, 'test-only');
  const question = 'Find a path from Gene1 to Gene3';
  const query = { intent: 'path', source: 'Gene1', target: 'Gene3' };
  const upstream = t.mock.method(globalThis, 'fetch', () => answer(query));
  assert.deepEqual(await ask({ question }), { query });
  const [url, params] = upstream.mock.calls[0].arguments;
  assert.equal(url, 'https://api.openai.com/v1/responses');
  const payload = JSON.parse(params.body);
  assert.equal(payload.input, question);
  assert.equal(payload.store, false);
  assert.equal(payload.tools.length, 1);
  assert.ok(payload.tools[0].strict);
  assert.ok(payload.tools[0].parameters.properties.intent.enum.includes('path'));
  assert.equal(payload.tools[0].parameters.additionalProperties, false);
});

test('AI distinguishes direct links from incoming signed links', async (t) => {
  configure(t, 'test-only');
  const pair = { intent: 'node', source: 'Gene1', target: 'Gene3' };
  const incoming = { intent: 'repression', source: null, target: 'Gene3' };
  const provider = t.mock.method(globalThis, 'fetch', () => answer(pair));
  assert.deepEqual(await ask({ question: 'Gene1 to Gene3 weight?' }), { query: pair });
  provider.mock.mockImplementation(() => answer(incoming));
  assert.deepEqual(await ask({ question: 'Who represses Gene3?' }), { query: incoming });
});

test('AI rejects unknown operations, made-up names and leaks no upstream error details', async (t) => {
  configure(t, 'test-only');
  const provider = t.mock.method(globalThis, 'fetch', () =>
    answer({ intent: 'other', source: null, target: null })
  );
  await ask({ question: 'Summary' }, 502);
  provider.mock.mockImplementation(() => answer({ intent: 'node', source: 'UnmentionedID', target: null }));
  await ask({ question: 'Explain Gene1' }, 502);
  provider.mock.mockImplementation(() => new Response('private upstream error', { status: 429 }));
  const body = await ask({ question: 'Explain Gene1' }, 502);
  assert.doesNotMatch(body.error, /private|test-only|Gene1/);
});
