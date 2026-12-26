const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../public/graph-engine');
const path = require('node:path');
const parser = require('../server/parsers/networkParser');

function graph(ids, edges) {
  return {
    nodes: ids.map((id) => ({ id, label: id })),
    edges: edges.map(([source, target, signed]) => ({
      source,
      target,
      type: signed == null ? 'unknown' : signed < 0 ? 'repression' : 'activation',
      weight: signed == null ? null : Math.abs(signed),
    })),
  };
}

const example = graph(
  ['A', 'B', 'C', 'D', 'E', 'F'],
  [
    ['A', 'B', 1],
    ['B', 'C', -2],
    ['C', 'B', 1],
    ['B', 'B', -1],
    ['C', 'D', 0.3],
    ['E', 'E', null],
  ]
);

test('directed degrees, weak components and cyclic groups include isolates and self-loops', () => {
  const analysis = engine.analyze(example);
  const { nodeCount, edgeCount, activation, repression, unknown } = analysis;
  assert.deepEqual([nodeCount, edgeCount, activation, repression, unknown], [6, 6, 3, 2, 1]);
  assert.deepEqual(analysis.components, [['A', 'B', 'C', 'D'], ['E'], ['F']]);
  assert.deepEqual(analysis.scc, [['B', 'C'], ['A'], ['D'], ['E'], ['F']]);
  assert.deepEqual(analysis.cycles, [['B', 'C'], ['E']]);
  assert.deepEqual(analysis.loops, ['B', 'E']);
  assert.deepEqual(analysis.ranking[0], {
    id: 'B',
    label: 'B',
    degree: 5,
    inDegree: 3,
    outDegree: 2,
    betweenness: 0.1,
  });
  assert.equal(analysis.ranking.at(-1).degree, 0);
  assert.equal(analysis.approximate, false);
});

test('normalized betweenness splits equally short paths and ignores signed weights', () => {
  const diamond = graph(
    ['A', 'B', 'C', 'D'],
    [
      ['A', 'B', 90],
      ['A', 'C', -0.1],
      ['B', 'D', 7],
      ['C', 'D', null],
    ]
  );
  const byId = new Map(engine.analyze(diamond).ranking.map((n) => [n.id, n.betweenness]));
  assert.equal(byId.get('B'), 1 / 12);
  assert.equal(byId.get('C'), 1 / 12);
  assert.equal(byId.get('A'), 0);
  assert.deepEqual(engine.shortestPath(diamond, 'A', 'D'), ['A', 'B', 'D']);
  assert.deepEqual(engine.shortestPath(diamond, 'A', 'A'), ['A']);
  assert.deepEqual(engine.shortestPath(diamond, 'D', 'A'), []);
  assert.deepEqual(engine.shortestPath(diamond, 'D', 'X'), []);
});

test('empty, disconnected and long-chain graphs are safe to inspect', () => {
  assert.deepEqual(engine.analyze(graph([], [])).ranking, []);
  const single = graph(['A'], []);
  assert.equal(engine.analyze(single).ranking[0].betweenness, 0);
  assert.deepEqual(engine.ask(single, 'What cycles exist?').nodes, []);
  const ids = Array.from({ length: 500 }, (_, i) => String(i));
  const chain = graph(
    ids,
    ids.slice(1).map((id, i) => [ids[i], id, 1])
  );
  assert.equal(engine.analyze(chain).scc.length, 500);
  assert.deepEqual(engine.shortestPath(chain, ids[0], ids.at(-1)), ids);
});

test('comparison aligns ordered pairs by ID and keeps missing values distinct from missing links', () => {
  const after = graph(
    ['A', 'B', 'C', 'E', 'F', 'G'],
    [
      ['E', 'E', null],
      ['B', 'B', null],
      ['C', 'B', 3],
      ['B', 'C', 2],
      ['B', 'A', 1],
      ['G', 'C', null],
    ]
  );
  const diff = engine.compare(example, after);
  assert.deepEqual(diff.counts, {
    added: 2,
    removed: 2,
    sign: 1,
    magnitude: 1,
    unknown: 1,
    unchanged: 1,
    total: 8,
    changed: 7,
  });
  assert.deepEqual(diff.addedNodes, ['G']);
  assert.deepEqual(diff.removedNodes, ['D']);
  assert.deepEqual(
    diff.rows.find((row) => row.change === 'sign'),
    {
      source: 'B',
      target: 'C',
      before: -2,
      after: 2,
      beforeType: 'repression',
      afterType: 'activation',
      delta: 4,
      change: 'sign',
    }
  );
  assert.equal(diff.rows.find((row) => row.change === 'unknown').delta, null);
  const result = engine.ask(after, 'Which links changed sign?', diff);
  assert.deepEqual(result.edges, [{ source: 'B', target: 'C' }]);
  assert.match(result.text, /-2 to \+2/);
  assert.equal(engine.ask(after, 'What changed?', diff).edges.length, 7);
  assert.match(engine.ask(after, 'Compare the two networks').text, /second network/);
  assert.equal(engine.compare(after, example).counts.sign, 1);
});

test('comparison handles separators in IDs and rejects duplicate directed pairs', () => {
  const names = ['x:y', 'z', 'x', 'y:z', '__proto__'];
  const input = graph(names, [
    ['x:y', 'z', 0.3],
    ['x', 'y:z', -1],
    ['__proto__', 'x', null],
  ]);
  const after = structuredClone(input);
  after.edges[0].weight = 0.1 + 0.2;
  assert.equal(engine.compare(input, after).counts.unchanged, 3);
  assert.deepEqual(engine.shortestPath(input, '__proto__', 'y:z'), ['__proto__', 'x', 'y:z']);
  after.edges.push(after.edges[0]);
  assert.throws(() => engine.compare(input, after), /Duplicate/);
});

test('local questions and structured queries highlight identical directed paths', () => {
  const result = engine.ask(example, 'Show a path from A to D');
  assert.deepEqual(result.nodes, ['A', 'B', 'C', 'D']);
  assert.deepEqual(result.edges, [
    { source: 'A', target: 'B' },
    { source: 'B', target: 'C' },
    { source: 'C', target: 'D' },
  ]);
  assert.deepEqual(result, engine.query(example, { intent: 'path', source: 'A', target: 'D' }));
  assert.match(engine.ask(example, 'Shortest path from D to A').text, /No directed path/);
  assert.match(engine.query(example, { intent: 'node', source: 'missing' }).text, /could not match/);
  assert.equal(engine.query(example, { intent: 'made-up' }).intent, 'help');
});

test('offline assistant distinguishes rankings, cyclic subgraphs, summaries and legend', () => {
  assert.deepEqual(engine.ask(example, 'Which nodes have the most connections?').nodes, ['B']);
  assert.deepEqual(engine.ask(example, 'Show all self-referencing connections.').nodes, ['B', 'E']);
  assert.deepEqual(engine.ask(example, 'Which nodes have highest betweenness?').nodes, ['B', 'C']);
  const cycles = engine.ask(example, 'Show directed cycles');
  assert.equal(cycles.edges.length, 4);
  assert.deepEqual(cycles.nodes, ['B', 'C', 'E']);
  assert.match(engine.ask(example, 'Summarize the uploaded dataset.').text, /6 nodes and 6 directed links/);
  assert.equal(engine.ask(example, 'Explain the red and green connections.').intent, 'legend');
  assert.deepEqual(engine.ask(example, 'Show connected components').nodes, ['A', 'B', 'C', 'D']);
  assert.equal(engine.ask(example, 'How many activations and repressions?').intent, 'counts');
});

test('offline names can include punctuation and labels, with separate incoming and outgoing links', () => {
  const input = graph(
    ['Gene', 'Gene-A', 'Gene-B', 'n3'],
    [
      ['Gene-A', 'Gene-B', -2],
      ['Gene-B', 'n3', -3],
    ]
  );
  input.nodes[3].label = 'Gene C';
  assert.deepEqual(engine.ask(input, 'path from gene-a to Gene C').nodes, ['Gene-A', 'Gene-B', 'n3']);
  assert.deepEqual(engine.ask(input, 'Who represses Gene-B?').edges, [
    { source: 'Gene-A', target: 'Gene-B' },
  ]);
  assert.deepEqual(engine.ask(input, 'Which nodes does Gene-B repress?').edges, [
    { source: 'Gene-B', target: 'n3' },
  ]);
  assert.match(engine.ask(input, 'What is the weight of Gene-A → Gene-B?').text, /-2/);
  assert.match(engine.ask(input, 'Which nodes are connected to gene-b?').text, /1 incoming link/);
});

test('Schade workbook reproduces the comparison and analytics shown in the workspace', async () => {
  const file = path.join(__dirname, '../inputs/21-genes_31-edges_Schade-data_estimation_output.xlsx');
  const before = await parser.parse(file, '.xlsx', { sheet: 'network_weights' });
  const after = await parser.parse(file, '.xlsx', { sheet: 'network_optimized_weights' });
  const stats = engine.analyze(after);
  assert.deepEqual(stats.loops, ['AFT1', 'NRG1', 'RAP1', 'YAP6']);
  assert.equal(stats.ranking[0].id, 'YAP6');
  assert.equal(stats.ranking[0].degree, 9);
  const diff = engine.compare(before, after);
  assert.deepEqual([diff.counts.total, diff.counts.sign, diff.counts.magnitude], [31, 2, 29]);
  assert.deepEqual(engine.ask(after, 'Which connections changed sign?', diff, stats).edges, [
    { source: 'ABF1', target: 'FHL1' },
    { source: 'HSF1', target: 'REB1' },
  ]);
  assert.deepEqual(engine.ask(after, 'Path from RAP1 to REB1', diff, stats).nodes, ['RAP1', 'HSF1', 'REB1']);
});
