import { $, $$, esc, signed, icons, sourceControl, keyLabel, edgeLabel } from './ui.js';
const types = {
  all: 'All',
  sign: 'Sign changed',
  added: 'Added',
  removed: 'Removed',
  magnitude: 'Magnitude',
  unknown: 'Incomplete',
  unchanged: 'Unchanged',
};
const weight = (row, side) => {
  if (!row[side + 'Type']) return '—';
  return row[side] === null ? edgeLabel[row[side + 'Type']] : signed(row[side]);
};

export function comparisonPanel(state, focus, initial = 'all') {
  const { before, after, comparison } = state;
  sourceControl($('#beforeSource'), before, 'before', true);
  sourceControl($('#afterSource'), after, 'after', true);
  $('#compareLegend').innerHTML = Object.keys(edgeLabel)
    .filter((k) => [before, after].some((s) => s.graph.edges.some((e) => e.type === k)))
    .map((k) => '<span>' + keyLabel(k) + '</span>')
    .join('');
  const { counts, rows, addedNodes, removedNodes } = comparison;
  $('#changeSummary').textContent =
    counts.changed +
    ' of ' +
    counts.total +
    ' directed pairs differ. ' +
    addedNodes.length +
    ' nodes added, ' +
    removedNodes.length +
    ' removed. Select a connection to highlight it in both views.';
  const filters = $('#changeFilters');
  filters.innerHTML = Object.keys(types)
    .filter((k) => k === 'all' || counts[k])
    .map(
      (k) =>
        '<button data-change="' + k + '">' + types[k] + ' <b>' + (counts[k] ?? counts.total) + '</b></button>'
    )
    .join('');
  const container = $('#diffTable');
  const order = Object.keys(types);
  const sorted = [...rows].sort(
    (a, b) => order.indexOf(a.change) - order.indexOf(b.change) || Math.abs(b.delta) - Math.abs(a.delta)
  );
  function show(key) {
    $$('#changeFilters button').forEach((b) =>
      b.setAttribute('aria-pressed', String(b.dataset.change === key))
    );
    const view = sorted.filter((row) => key === 'all' || row.change === key);
    const select = (matches) =>
      focus(
        matches.flatMap((r) => [r.source, r.target]),
        matches.map((r) => [r.source, r.target])
      );
    select(key === 'all' ? [] : view);
    container.innerHTML =
      '<table><thead><tr><th>Connection</th><th>Before (A)</th><th>After (B)</th><th>Difference</th><th>Change</th></tr></thead><tbody>' +
      view
        .map(
          (r, i) =>
            '<tr data-row="' +
            i +
            '"><td><button class="textbtn">' +
            esc(r.source) +
            ' → ' +
            esc(r.target) +
            '</button></td><td>' +
            weight(r, 'before') +
            '</td><td>' +
            weight(r, 'after') +
            '</td><td>' +
            signed(r.delta) +
            '</td><td class="change ' +
            r.change +
            '">' +
            types[r.change] +
            '</td></tr>'
        )
        .join('') +
      '</tbody></table>' +
      (!view.length ? '<p>No connections in this group.</p>' : '');
    container.scrollTop = 0;
    container.onclick = (ev) => {
      const row = ev.target.closest('[data-row]');
      if (!row) return;
      const previous = container.querySelector('.selected');
      previous?.classList.remove('selected');
      if (row === previous) {
        select(key === 'all' ? [] : view);
        return;
      }
      row.classList.add('selected');
      select([view[row.dataset.row]]);
      if ($('#beforeGraph').getBoundingClientRect().bottom < 100) $('#compare').scrollIntoView();
    };
  }
  filters.onclick = (ev) => {
    const b = ev.target.closest('[data-change]');
    if (b) show(b.dataset.change);
  };
  show(counts[initial] ? initial : 'all');
  icons();
}
