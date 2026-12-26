import { NetworkVisualizer } from './network-visualizer.js';
import { defaults } from './forces.js';
import {
  $,
  $$,
  esc,
  icons,
  icon,
  notify,
  keyLabel,
  edgeLabel,
  closeMenus,
  loadSource,
  otherSheet,
  sourceName,
  sourceControl,
  importDialog,
  workspaceDialog,
} from './ui.js';
import { overview, tab, assistant } from './inspector.js';
import { comparisonPanel } from './comparison.js';
import { renderAnalytics } from './analytics.js';
import { exportData } from './exports.js';

const engine = window.GraphEngine;
const state = { view: 'explore', settings: { ...defaults }, focus: null };
let renderer,
  compareRenderer,
  changeFocus,
  lastRequest = 0;
const chat = assistant(
  () => state,
  (result) => highlight(result, true)
);

function reportError(message) {
  $('#notice').hidden = false;
  $('#notice').textContent = message;
}
function clearFocus() {
  state.focus = null;
  renderer?.highlight();
  $('#clearFocus').hidden = true;
  $('#search').value = '';
  $('#suggestions').hidden = true;
  if (state.graph) overview(state);
}

function applyFocus() {
  const { nodes = [], edges = [], node = null } = state.focus || {};
  renderer?.highlight(nodes, edges, node);
  $('#clearFocus').hidden = !state.focus;
}

function highlight(result, fromChat = false) {
  const edges = result.edges.map((e) => (Array.isArray(e) ? e : [e.source, e.target]));
  if (state.view !== 'explore') navigate('explore');
  if (filtered()) resetFilters();
  clearFocus();
  if (result.nodes.length || edges.length) {
    state.focus = { nodes: result.nodes, edges, text: result.text };
    applyFocus();
    overview(state, state.focus);
  }
  if (!fromChat) tab(false);
}

function inspectNode(id) {
  if (state.view !== 'explore') navigate('explore');
  const node = state.graph.nodes.find((n) => n.id === id);
  if (!node) return;
  const links = state.graph.edges.filter((e) => e.source === id || e.target === id);
  if (filtered()) resetFilters();
  clearFocus();
  state.focus = {
    node: id,
    nodes: [id, ...links.flatMap((e) => [e.source, e.target])],
    edges: links.map((e) => [e.source, e.target]),
  };
  applyFocus();
  overview(state, state.focus);
  tab(false);
}
function inspectEdge(e) {
  if (filtered()) resetFilters();
  state.focus = { edge: e, nodes: [e.source, e.target], edges: [[e.source, e.target]] };
  applyFocus();
  overview(state, state.focus);
  tab(false);
}

function filtered() {
  return !!$('#types input:not(:checked)') || $('#hideIsolated').checked || $('#minWeight').valueAsNumber > 0;
}
function filterGraph() {
  const allowed = new Set($$('#types input:checked').map((input) => input.value));
  const min = Math.max(0, $('#minWeight').valueAsNumber || 0);
  const visible = state.graph.edges.filter((e) => allowed.has(e.type) && (e.weight ?? 0) >= min);
  const nodes = new Set(visible.flatMap((e) => [e.source, e.target]));
  const edges = new Set(visible);
  const layer = renderer.layers[0];
  layer?.edges.attr('display', (e) => (edges.has(e) ? null : 'none'));
  layer?.nodes.attr('display', (n) => (!$('#hideIsolated').checked || nodes.has(n.id) ? null : 'none'));
  $('#filters').classList.toggle('active', filtered());
  $('#graphStatus').textContent = filtered()
    ? visible.length + ' of ' + state.graph.edges.length + ' links visible'
    : '';
}
function resetFilters() {
  $$('#types input').forEach((input) => (input.checked = true));
  $('#hideIsolated').checked = false;
  $('#minWeight').value = '0';
  if (state.graph) filterGraph();
}
function drawExplore(saved = []) {
  state.comparePositions = saved;
  renderer?.destroy();
  renderer = new NetworkVisualizer([$('#networkGraph')], {
    error: reportError,
    node: inspectNode,
    edge: inspectEdge,
    clear: clearFocus,
    zoom: (n) => ($('#scale').textContent = n + '%'),
    ready() {
      applyFocus();
      filterGraph();
    },
    moved() {
      state.comparePositions = [];
    },
  });
  renderer.draw([state.graph], {
    sample: state.after.dataset === 'schade' && !state.adjusted,
    settings: state.settings,
    saved,
  });
}

function updateComparisonFocus(nodes, edges) {
  changeFocus = { nodes, edges };
  compareRenderer?.highlight(nodes, edges);
}
function drawComparison(initial) {
  compareRenderer?.destroy();
  const { before, after } = state;
  compareRenderer = new NetworkVisualizer([$('#beforeGraph'), $('#afterGraph')], {
    error: reportError,
    node: (id) => {
      const links = state.comparison.rows.filter((e) => e.source === id || e.target === id);
      updateComparisonFocus(
        [id, ...links.flatMap((e) => [e.source, e.target])],
        links.map((e) => [e.source, e.target])
      );
    },
    edge: (e) => updateComparisonFocus([e.source, e.target], [[e.source, e.target]]),
    clear: () => updateComparisonFocus([], []),
    ready: () => compareRenderer.highlight(changeFocus.nodes, changeFocus.edges),
    moved: (positions) => {
      state.comparePositions = positions;
      renderer.reposition(positions);
    },
  });
  comparisonPanel(state, updateComparisonFocus, initial);
  compareRenderer.draw([before.graph, after.graph], {
    saved: state.comparePositions.length ? state.comparePositions : renderer.snapshot(),
    settings: state.settings,
    sample: after.dataset === 'schade' && before.dataset === 'schade',
  });
}

function navigate(view, initial) {
  if (!state.graph) return;
  if (view === 'compare' && !state.before) {
    openImport('before');
    return;
  }
  if (state.view === 'compare') compareRenderer?.finishMotion();
  if (view !== 'explore') renderer.finishMotion();
  closeMenus();
  $('#suggestions').hidden = true;
  $('#canvas').classList.remove('expanded');
  state.view = view;
  $('#toolbar').hidden = view === 'compare';
  $('.tools').hidden = view !== 'explore';
  for (const name of ['explore', 'compare', 'analytics']) $('#' + name).hidden = name !== view;
  $$('nav button').forEach((b) => b.setAttribute('aria-current', b.dataset.view === view ? 'page' : 'false'));
  if (view === 'compare') drawComparison(initial);
  if (view === 'analytics')
    renderAnalytics($('#analytics'), {
      graph: state.graph,
      analysis: state.analysis,
      onNode: inspectNode,
      onFocus: (result) => highlight(result),
    });
  if (view === 'explore') renderer.frame();
  icons();
  window.scrollTo(0, 0);
}

function activate(after, before, view = 'explore', saved = [], settings = null) {
  clearTimeout(layoutTimer);
  compareRenderer?.destroy();
  compareRenderer = null;
  const graph = after.graph;
  const analysis = engine.analyze(graph);
  const comparison = before ? engine.compare(before.graph, graph) : null;
  Object.assign(state, {
    after,
    before,
    graph,
    analysis,
    comparison,
    settings: { ...defaults, ...settings },
    focus: null,
    adjusted: !!settings,
  });
  $('#empty').hidden = true;
  $('#notice').hidden = true;
  $('#explore').hidden = false;
  $('#toolbar').hidden = false;
  $('#exportMenu [data-export="diff"]').hidden = !comparison;
  sourceControl($('#primarySource'), after, 'after');
  const warnings = [...new Set([...(graph.meta.warnings || []), ...(before?.graph.meta.warnings || [])])];
  $('#warning').hidden = !warnings.length;
  $('#warning').textContent = warnings.join(' ');
  const kinds = Object.keys(edgeLabel).filter((k) => analysis[k] > 0);
  $('#types').innerHTML = kinds
    .map(
      (k) =>
        '<label class="check"><input type="checkbox" checked value="' + k + '">' + keyLabel(k) + '</label>'
    )
    .join('');
  $('#legend').innerHTML = kinds.map((k) => '<span>' + keyLabel(k) + '</span>').join('');
  $('#search').placeholder =
    after.dataset === 'proteins'
      ? 'Find a protein'
      : after.file || after.snapshot
        ? 'Find a node'
        : 'Find a gene';
  $('#search').setAttribute('aria-label', $('#search').placeholder);
  $('#hideIsolated').checked = false;
  $('#minWeight').value = '0';
  syncSettings();
  clearFocus();
  chat.reset();
  tab(false);
  drawExplore(saved);
  navigate(view);
}

async function replace(source, side) {
  const ticket = ++lastRequest;
  if (side === 'before') {
    activate(state.after, { ...source, pinned: true }, 'compare');
    return;
  }
  const old = state.after;
  let baseline = state.before;
  const sameSource = old && (source.file ? source.file === old.file : source.dataset === old.dataset);
  if (state.view !== 'compare' && !(baseline?.pinned && sameSource)) {
    try {
      baseline = await otherSheet(source);
    } catch {
      baseline = null;
      notify('Opened this sheet. Choose a second source to compare.', true);
    }
    if (!baseline && old && !old.dataset) baseline = old;
  }
  if (ticket === lastRequest) activate(source, baseline, state.view);
}
function openImport(side) {
  importDialog(side, state.after, (source) => replace(source, side));
}
function syncSettings() {
  for (const [id, key] of [
    ['linkDistance', 'distance'],
    ['strength', 'strength'],
    ['repulsion', 'repulsion'],
    ['gravity', 'gravity'],
  ]) {
    const input = $('#' + id);
    input.value = state.settings[key];
    input.previousElementSibling.value = input.value;
  }
}

function suggestions() {
  const text = $('#search').value.trim().toLowerCase();
  const host = $('#suggestions');
  host.hidden = !text;
  if (!text) return;
  const results = state.graph.nodes.filter((n) =>
    [n.id, n.label].some((v) => v.toLowerCase().includes(text))
  );
  results.sort((a, b) => Number(b.id.toLowerCase() === text) - Number(a.id.toLowerCase() === text));
  host.innerHTML =
    results
      .slice(0, 8)
      .map(
        (n) =>
          '<button data-node="' +
          esc(n.id) +
          '">' +
          esc(n.label) +
          (n.label !== n.id ? '<small>' + esc(n.id) + '</small>' : '') +
          '</button>'
      )
      .join('') || '<p>No matching nodes</p>';
}
$('#search').oninput = suggestions;
$('#search').onkeydown = (ev) => {
  if (ev.key === 'Enter') $('#suggestions:not([hidden]) button')?.click();
  if (ev.key === 'ArrowDown') {
    ev.preventDefault();
    $('#suggestions button')?.focus();
  }
};
$('#filters').oninput = () => {
  clearFocus();
  filterGraph();
};
$('#clearFilters').onclick = resetFilters;
let layoutTimer;
$('#layout').oninput = (e) => {
  const input = e.target;
  const key = input.id === 'linkDistance' ? 'distance' : input.id;
  state.settings[key] = input.valueAsNumber;
  input.previousElementSibling.value = input.value;
  state.adjusted = true;
  clearTimeout(layoutTimer);
  layoutTimer = setTimeout(() => drawExplore(), 120);
};
$('#resetLayout').onclick = () => {
  clearTimeout(layoutTimer);
  state.settings = { ...defaults };
  state.adjusted = false;
  syncSettings();
  drawExplore();
};
$('#expand').onclick = () => {
  const full = $('#canvas').classList.toggle('expanded');
  $('#expand').innerHTML = icon(full ? 'minimize-2' : 'maximize-2');
  $('#expand').title = full ? 'Exit expanded view' : 'Expand graph';
  $('#expand').setAttribute('aria-label', $('#expand').title);
  icons();
};
$('#clearFocus').onclick = clearFocus;
$('#swap').onclick = () => activate(state.before, { ...state.after, pinned: true }, 'compare');
$('#modal .close').onclick = () => $('#modal').close();
$('#import').onclick = () => openImport('after');
$('#saved').onclick = () => {
  if (!state.after) return;
  try {
    const vis = state.view === 'compare' ? compareRenderer : renderer;
    vis.finishMotion();
    workspaceDialog(
      {
        after: state.after,
        before: state.before,
        name: sourceName(state.after),
        view: state.view,
        positions: vis.snapshot(),
        settings: state.settings,
      },
      (item) => {
        activate(item.after, item.before, item.view || 'explore', item.positions, item.settings);
      }
    );
  } catch {
    notify('Saved workspaces are unavailable in this browser.', true);
  }
};

document.addEventListener('change', async (ev) => {
  const control = ev.target.closest('[data-sheet]');
  if (!control) return;
  const side = control.dataset.sheet,
    source = state[side];
  control.disabled = true;
  const ticket = ++lastRequest;
  try {
    const next = await loadSource({ ...source, options: { ...source.options, sheet: control.value } });
    if (ticket === lastRequest) await replace(next, side);
  } catch (e) {
    control.value = source.graph.meta.sheet;
    notify(e.message, true);
  } finally {
    control.disabled = false;
  }
});

document.addEventListener('click', async (ev) => {
  const menu = ev.target.closest('details');
  closeMenus(menu);
  if (!ev.target.closest('.search,#suggestions')) $('#suggestions').hidden = true;
  const b = ev.target.closest('button');
  if (!b || !state.graph) return;
  const d = b.dataset;
  if (d.view) navigate(d.view);
  if (d.compare) navigate('compare', d.compare);
  if (d.source) openImport(d.source);
  if (d.node) inspectNode(d.node);
  if (d.clear !== undefined) clearFocus();
  if (d.link !== undefined) inspectEdge(state.graph.edges[Number(d.link)]);
  if (d.zoom) {
    const vis = state.view === 'compare' ? compareRenderer : renderer;
    if (d.zoom === 'fit') vis.fit();
    else vis.scale(d.zoom === 'in' ? 1.25 : 0.8);
  }
  if (d.export) {
    closeMenus();
    try {
      const vis = state.view === 'compare' ? compareRenderer : renderer;
      await exportData(d.export, {
        graph: state.graph,
        name: sourceName(state.after),
        analysis: state.analysis,
        comparison: state.comparison,
        beforeName: state.before && sourceName(state.before),
        svg: ['report', 'svg'].includes(d.export)
          ? vis.serialize(d.export === 'report' || state.view === 'analytics')
          : '',
      });
    } catch (e) {
      notify(e.message, true);
    }
  }
});

document.addEventListener('keydown', (ev) => {
  if ($('#modal').open) return;
  if (ev.key === 'Escape') {
    if ($('#canvas').classList.contains('expanded')) return $('#expand').click();
    if ($('details[open]')) return closeMenus();
    if (!$('#suggestions').hidden) $('#suggestions').hidden = true;
    else clearFocus();
  }
  if (ev.key === '/' && !ev.target.matches('input,textarea,select') && state.view === 'explore') {
    ev.preventDefault();
    $('#search').focus();
  }
});

async function start() {
  $('#explore').hidden = true;
  $('#toolbar').hidden = true;
  icons();
  try {
    const [after, before] = await Promise.all([
      loadSource({ dataset: 'schade' }),
      loadSource({ dataset: 'schade', options: { sheet: 'network_weights' } }),
    ]);
    if (!state.graph) activate(after, before);
  } catch (e) {
    $('#empty').hidden = true;
    reportError('Unable to open the sample. ' + e.message + ' Try Import data.');
    console.error(e);
  }
}
start();
