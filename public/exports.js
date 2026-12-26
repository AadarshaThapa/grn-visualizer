function download(filename, type, contents) {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function csvCell(value) {
  // Keep computed numbers numeric. Quoting alone won't stop a spreadsheet from
  // treating an imported identifier such as "=1+1" as a formula.
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  let text = String(value ?? '');
  if (/^[\s\u0000-\u001f]*[=+@\-＝＋＠－]|^[\t\r\n]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

function csv(filename, header, rows) {
  const lines = [header, ...rows].map((row) => row.map(csvCell).join(','));
  download(filename + '.csv', 'text/csv;charset=utf-8', '\uFEFF' + lines.join('\r\n') + '\r\n');
}

function add(parent, tag, text) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  parent.append(node);
  return node;
}

function table(parent, columns, rows) {
  const element = add(parent, 'table');
  const header = add(add(element, 'thead'), 'tr');
  for (const label of columns) add(header, 'th', label).scope = 'col';
  const body = add(element, 'tbody');
  for (const values of rows) {
    const row = add(body, 'tr');
    for (const value of values) add(row, 'td', value);
  }
}

function number(value, fallback = '—') {
  return value == null ? fallback : Number(value.toPrecision(5));
}

function comparisonSection(report, comparison, beforeName, name) {
  const { counts, rows, addedNodes, removedNodes } = comparison;
  add(report, 'h2', 'Network comparison');
  add(report, 'p', `${beforeName} → ${name}`);
  add(
    report,
    'p',
    [
      `${counts.added} links added`,
      `${counts.removed} removed`,
      `${counts.sign} sign changes`,
      `${counts.magnitude} magnitude changes`,
      `${counts.unknown} with incomplete weights or signs`,
      `${counts.unchanged} unchanged`,
      `${addedNodes.length} nodes added`,
      `${removedNodes.length} nodes removed`,
    ].join(' · ')
  );
  const changes = rows.filter((row) => row.change !== 'unchanged');
  if (changes.length) {
    table(
      report,
      ['Source', 'Target', 'Before', 'After', 'Delta', 'Change'],
      changes.map((row) => [
        row.source,
        row.target,
        number(row.before, row.beforeType ?? '—'),
        number(row.after, row.afterType ?? '—'),
        number(row.delta),
        row.change,
      ])
    );
  }
}

async function printReport({ graph, name, analysis, comparison, beforeName, svg }) {
  const report = document.getElementById('printReport') || add(document.body, 'div');
  report.id = 'printReport';
  report.replaceChildren();
  add(report, 'small', 'GRN Visualizer  /  Network report');
  add(report, 'h1', name);
  const { nodeCount, edgeCount, activation, repression, unknown, components, loops, ranking } = analysis;
  add(
    report,
    'p',
    [
      `${nodeCount} nodes`,
      `${edgeCount} links`,
      `${activation} positive`,
      `${repression} negative`,
      `${unknown} unsigned`,
      `${components.length} weak components`,
      `${loops.length} self-loops`,
    ].join(' · ')
  );
  for (const warning of graph.meta?.warnings ?? []) add(report, 'p', warning);
  // Render in an image context, keeping imported names and SVG out of the page's markup.
  const image = add(report, 'img');
  image.alt = 'Network diagram';
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  add(report, 'h2', 'Node ranking');
  const method = analysis.approximate ? 'Estimated betweenness' : 'Betweenness';
  add(
    report,
    'p',
    `${method} uses directed shortest paths without weights. A self-loop counts once in each direction.`
  );
  table(
    report,
    ['Node', 'In', 'Out', 'Degree', 'Betweenness'],
    ranking.map((node) => [
      node.label && node.label !== node.id ? `${node.label} (${node.id})` : node.id,
      node.inDegree,
      node.outDegree,
      node.degree,
      number(node.betweenness),
    ])
  );
  if (comparison) comparisonSection(report, comparison, beforeName, name);

  try {
    await image.decode();
  } catch {
    report.replaceChildren();
    throw new Error('Unable to render the diagram for printing.');
  }
  window.addEventListener('afterprint', () => report.replaceChildren(), { once: true });
  window.print();
}

export async function exportData(kind, context) {
  const { graph, name, analysis, comparison, svg } = context;
  const file = name.replace(/[^\p{L}\p{N}._-]+/gu, '-').slice(0, 90) || 'network';
  if ((kind === 'svg' || kind === 'report') && !svg) throw new Error('No diagram to export.');
  switch (kind) {
    case 'links':
      return csv(
        file + '-connections',
        ['source', 'target', 'type', 'weight', 'signed_weight'],
        graph.edges.map((edge) => [
          edge.source.id ?? edge.source,
          edge.target.id ?? edge.target,
          edge.type,
          edge.weight,
          GraphEngine.signedWeight(edge),
        ])
      );
    case 'stats':
      return csv(
        file + '-analytics',
        ['id', 'label', 'in_degree', 'out_degree', 'degree', 'betweenness', 'approximate'],
        analysis.ranking.map((row) => [
          row.id,
          row.label,
          row.inDegree,
          row.outDegree,
          row.degree,
          row.betweenness,
          analysis.approximate,
        ])
      );
    case 'diff':
      if (!comparison) throw new Error('Load a comparison first.');
      return csv(
        file + '-comparison',
        ['source', 'target', 'before_type', 'before_weight', 'after_type', 'after_weight', 'delta', 'change'],
        comparison.rows.map((row) => [
          row.source,
          row.target,
          row.beforeType,
          row.before,
          row.afterType,
          row.after,
          row.delta,
          row.change,
        ])
      );
    case 'svg':
      return download(file + '.svg', 'image/svg+xml;charset=utf-8', svg);
    case 'report':
      return printReport(context);
    default:
      throw new Error('Unknown export format.');
  }
}
