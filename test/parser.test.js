const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const XLSX = require('xlsx');
const parser = require('../server/parsers/networkParser');

const input = (file) => path.join(__dirname, '../inputs', file);
const schade = '21-genes_31-edges_Schade-data_';
const output = input(schade + 'estimation_output.xlsx');
const fromText = (text, ext = '.csv', options) => parser.parse(Buffer.from(text), ext, options);
const find = (g, a, b) => g.edges.find((e) => e.source === a && e.target === b);
const bad = (promise, message) => assert.rejects(promise, { status: 400, message });

test('weighted workbook, GraphML and SIF agree on direction, signs and magnitude', async () => {
  const excel = await parser.parseExcel(output);
  const xml = await parser.parseGraphML(input(schade + 'estimation_output.graphml'));
  const sif = await parser.parseSIF(input(schade + 'estimation_output.sif'));
  assert.equal(excel.meta.sheet, 'network_optimized_weights');
  assert.deepEqual(excel.meta.sheets, ['network', 'network_weights', 'network_optimized_weights']);
  assert.equal(excel.meta.orientation, 'columns');
  assert.equal(excel.meta.name, path.basename(output));
  for (const graph of [excel, xml, sif]) {
    assert.equal(graph.nodes.length, 21);
    assert.equal(graph.edges.length, 31);
    assert.equal(graph.edges.filter((e) => e.type === 'repression').length, 19);
    assert.equal(graph.edges.filter((e) => e.source === e.target).length, 4);
    assert.deepEqual(graph.meta.warnings, []);
    assert.equal(graph.meta.weighted, true);
  }
  for (const edge of excel.edges) {
    const { source, target } = edge;
    assert.deepEqual(find(xml, source, target), edge);
    assert.deepEqual(find(sif, source, target), { ...edge, weight: Number(edge.weight.toFixed(4)) });
  }
});

test('the two Schade estimates share all 31 edges, including two sign changes', async () => {
  const original = await parser.parseExcel(output, { sheet: 'network_weights' });
  const inputBook = await parser.parseExcel(input(schade + 'input.xlsx'));
  const optimized = await parser.parseExcel(output);
  assert.equal(original.meta.sheet, 'network_weights');
  assert.deepEqual(original.edges, inputBook.edges);
  const flipped = [];
  for (const edge of original.edges) {
    const updated = find(optimized, edge.source, edge.target);
    assert.notEqual(edge.weight, updated.weight);
    if (edge.type !== updated.type) flipped.push(edge.source + '→' + edge.target);
  }
  assert.deepEqual(flipped, ['ABF1→FHL1', 'HSF1→REB1']);
});

test('unweighted matrices and unsigned links remain unknown, never inferred activation', async () => {
  for (const graph of [
    await parser.parseExcel(output, { sheet: 'network' }),
    await parser.parseGraphML(input(schade + 'estimation_output_unweighted.graphml')),
    await parser.parseGraphML(input(schade + 'input.graphml')),
    await parser.parseSIF(input(schade + 'input.sif')),
  ]) {
    assert.equal(graph.edges.length, 31);
    assert.equal(graph.meta.weighted, false);
    assert.ok(graph.edges.every((e) => e.type === 'unknown' && e.weight === null));
  }
  const proteins = await parser.parseExcel(input('18_proteins_81_edges_PPI.xlsx'));
  assert.equal(proteins.nodes.length, 18);
  assert.equal(proteins.edges.length, 81);
  assert.equal(proteins.meta.weighted, false);
});

test('a named weights sheet containing only +1 is weighted unless explicitly overridden', async () => {
  const base = '15-genes_28-edges_db5_Dahlquist-data_';
  const original = await parser.parseExcel(input(base + 'input.xlsx'));
  const optimized = await parser.parseExcel(input(base + 'estimation_output.xlsx'));
  assert.equal(original.meta.weighted, true);
  assert.equal(original.nodes.length, 15);
  assert.equal(original.edges.length, 28);
  assert.ok(original.edges.every((e) => e.type === 'activation' && e.weight === 1));
  assert.equal(optimized.edges.length, 28);
  assert.equal(optimized.edges.filter((e) => e.type === 'repression').length, 16);
});

test('legacy XLS, quoted CSV, TSV and overrides preserve the same labels and weights', async () => {
  const rows = [
    ['', 'A,1', 'B'],
    ['A,1', 0, -2],
    ['B', 0.3, 0],
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'My graph');
  const excel = await parser.parse(XLSX.write(wb, { type: 'buffer', bookType: 'xls' }), '.xls');
  const tsv = await fromText('\tA,1\tB\nA,1\t0\t-2\nB\t3e-1\t0', '.tsv');
  const csv = await fromText('\uFEFF,"A,1",B\r\n"A,1",0,-2\r\nB,.3,0', '.CSV', { name: 'g.csv' });
  assert.equal(csv.meta.name, 'g.csv');
  assert.equal(csv.meta.orientation, 'rows');
  assert.deepEqual(tsv.edges, excel.edges);
  assert.deepEqual(csv.edges, [
    { source: 'A,1', target: 'B', weight: 2, type: 'repression' },
    { source: 'B', target: 'A,1', weight: 0.3, type: 'activation' },
  ]);
  assert.deepEqual(csv.edges, excel.edges);
  const flipped = await fromText('rows sources,A,B\nA,0,-2\nB,0,0', '.csv', { orientation: 'columns' });
  assert.equal(flipped.edges[0].source, 'B');
  const forced = await fromText(',A,B\nA,0,1\nB,,0', '.csv', { mode: 'weighted' });
  assert.equal(forced.edges[0].weight, 1);
  assert.match(forced.meta.warnings[0], /Blank/);
  const unsigned = await parser.parseExcel(output, { mode: 'unweighted' });
  assert.ok(unsigned.edges.every((e) => e.weight === null && e.type === 'unknown'));
});

test('SIF supports isolated nodes, named interactions and numeric relation fields', async () => {
  const g = await fromText(
    '# interaction list\nA activates B 1.2\nB represses C 0.3\nC -2 A\nD\t\t\nE pd F G\n',
    '.sif'
  );
  assert.deepEqual(
    g.nodes.map((n) => n.id),
    ['A', 'B', 'C', 'D', 'E', 'F', 'G']
  );
  assert.equal(find(g, 'A', 'B').type, 'activation');
  assert.equal(find(g, 'B', 'C').type, 'repression');
  assert.equal(find(g, 'C', 'A').weight, 2);
  assert.equal(find(g, 'E', 'G').type, 'unknown');
  assert.ok(g.meta.warnings.length);
});

test('GraphML reads namespaced keys, including explicit sign without numeric weight', async () => {
  const g = await fromText(
    '<g:graphml xmlns:g="http://graphml.graphdrawing.org/xmlns">' +
      '<g:key id="d0" attr.name="label"/><g:key id="d1" attr.name="weight"/>' +
      '<g:graph edgedefault="directed">' +
      '<g:node id="A"><g:data key="d0">Alpha</g:data></g:node><g:node id="B"/>' +
      '<g:edge source="A" target="B"><g:data key="d1">-0.3</g:data></g:edge>' +
      '<g:edge source="B" target="A"><g:data key="interaction">activates</g:data></g:edge>' +
      '</g:graph></g:graphml>',
    '.xml'
  );
  assert.deepEqual(g.nodes[0], { id: 'A', label: 'Alpha' });
  assert.deepEqual(g.edges, [
    { source: 'A', target: 'B', weight: 0.3, type: 'repression' },
    { source: 'B', target: 'A', weight: null, type: 'activation' },
  ]);
});

test('malformed input produces actionable validation errors', async () => {
  for (const value of ['NaN', 'Infinity', '0.5xyz', '1e999']) {
    await bad(fromText(',A\nA,' + value), /Invalid weight at B2/);
  }
  await bad(fromText(',A,A\nA,1,1'), /Duplicate column/);
  await bad(fromText(',A\nA,1\nA,2'), /Duplicate row/);
  await bad(fromText(',A,,B\nA,1,2,3'), /Missing name at C1/);
  await bad(fromText('A pd B\nA pd B', '.sif'), /Duplicate connection/);
  await bad(fromText('A activates', '.sif'), /line 1/);
  await bad(fromText('A activates B NaN', '.sif'), /weight/);
  await bad(fromText('<graphml>', '.xml'), /GraphML/);
  await bad(
    fromText('<graphml><graph><node id="A"/><edge source="A" target="B"/></graph></graphml>', '.graphml'),
    /Unknown node/
  );
  await bad(parser.parseExcel(output, { sheet: 'missing' }), /not found/);
  await bad(parser.parseExcel(output, { orientation: 'bad' }), /Orientation/);
  await bad(parser.parseExcel(output, { mode: 'other' }), /Mode/);
  await bad(fromText('anything', '.txt'), /Unsupported/);
  await bad(fromText(''), /empty/);
});

test('rejects excessive sizes and dense matrices before returning any partial graph', async () => {
  await bad(parser.parse(Buffer.alloc(10 * 1024 * 1024 + 1), '.csv'), /10 MiB/);
  await bad(fromText(Array.from({ length: 501 }, (_, i) => 'n' + i).join('\n'), '.sif'), /500 nodes/);
  const labels = Array.from({ length: 71 }, (_, i) => 'n' + i);
  const matrix = [',' + labels.join(','), ...labels.map((id) => id + ',1'.repeat(labels.length))];
  await bad(fromText(matrix.join('\n')), /5000 connections/);
});
