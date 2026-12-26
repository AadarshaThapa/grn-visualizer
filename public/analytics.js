const columns = [
  ['label', 'Node'],
  ['inDegree', 'In-degree', 'In'],
  ['outDegree', 'Out-degree', 'Out'],
  ['degree', 'Degree', 'Total'],
  ['betweenness', 'Betweenness'],
];

const nodeName = (node) =>
  node.label && node.label !== node.id ? node.label + ' (' + node.id + ')' : node.id;
const count = (n, name) => n + ' ' + name + (n === 1 ? '' : 's');

function element(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text != null) el.textContent = text;
  return el;
}

function icon(name) {
  const i = element('i');
  i.dataset.lucide = name;
  i.setAttribute('aria-hidden', 'true');
  return i;
}

function rankingCard({ analysis, onNode }) {
  const card = element('section', 'card ranking');
  const header = element('div', 'between');
  const search = element('input');
  search.type = 'search';
  search.placeholder = 'Find a node';
  search.setAttribute('aria-label', 'Search node rankings');
  const results = element('small');
  results.setAttribute('role', 'status');
  const title = element('div', 'rank-title');
  title.append(element('h2', null, 'Node ranking'), results);
  header.append(title, search);
  const note = element(
    'p',
    'metric-note',
    'Degree counts incoming and outgoing links. A loop counts twice. Betweenness measures how often a node lies on shortest directed paths between other nodes.' +
      (analysis.approximate ? ' Betweenness is estimated from a sample.' : '')
  );
  const wrap = element('div', 'scrolltable');
  const table = element('table');
  table.setAttribute('aria-label', 'Node centrality');
  const headings = table.createTHead().insertRow();
  const body = table.createTBody();
  const maxDegree = analysis.ranking[0]?.degree || 1;
  let sort = 'degree';
  let ascending = false;

  function refresh() {
    const term = search.value.trim().toLowerCase();
    const matches = analysis.ranking.filter((row) => nodeName(row).toLowerCase().includes(term));
    matches.sort((a, b) => {
      const delta = sort === 'label' ? a.label.localeCompare(b.label) : a[sort] - b[sort];
      return delta * (ascending ? 1 : -1) || a.id.localeCompare(b.id);
    });
    results.textContent = matches.length + ' of ' + analysis.nodeCount;
    for (const th of headings.cells) {
      if (th.dataset.field === sort) th.setAttribute('aria-sort', ascending ? 'ascending' : 'descending');
      else th.removeAttribute('aria-sort');
    }
    const fragment = document.createDocumentFragment();
    for (const row of matches) {
      const tr = element('tr');
      const link = element('button', 'textbtn', nodeName(row));
      link.title = nodeName(row);
      link.addEventListener('click', () => onNode(row.id));
      tr.insertCell().append(link);
      tr.insertCell().textContent = row.inDegree;
      tr.insertCell().textContent = row.outDegree;
      const total = tr.insertCell();
      const bar = element('span', 'degree-bar');
      bar.style.setProperty('--share', (100 * row.degree) / maxDegree + '%');
      bar.setAttribute('aria-hidden', 'true');
      total.append(bar, row.degree);
      const score = tr.insertCell();
      score.textContent =
        row.betweenness === 0
          ? '0'
          : row.betweenness < 0.0001
            ? row.betweenness.toExponential(2)
            : row.betweenness.toFixed(4);
      score.title = String(row.betweenness);
      fragment.append(tr);
    }
    body.replaceChildren(fragment);
    if (!matches.length) {
      const cell = body.insertRow().insertCell();
      cell.colSpan = columns.length;
      cell.textContent = 'No nodes match this search.';
    }
    wrap.scrollTop = 0;
  }

  for (const [key, label, short] of columns) {
    const th = element('th');
    th.scope = 'col';
    th.dataset.field = key;
    const button = element('button');
    button.setAttribute('aria-label', 'Sort by ' + label);
    button.append(element('span', short ? 'long-title' : null, label));
    if (short) button.append(element('span', 'short-title', short));
    button.addEventListener('click', () => {
      ascending = sort === key ? !ascending : key === 'label';
      sort = key;
      refresh();
    });
    th.append(button);
    headings.append(th);
  }
  search.addEventListener('input', refresh);
  wrap.append(table);
  card.append(header, note, wrap);
  refresh();
  return card;
}

function pathCard({ graph, analysis, onFocus }) {
  const card = element('section', 'card paths');
  const heading = element('h2', null, 'Shortest path');
  heading.prepend(icon('route'));
  const form = element('form');
  const nodes = [...analysis.ranking].sort((a, b) => a.label.localeCompare(b.label));
  function select(label) {
    const field = element('label', 'field', label);
    const menu = element('select');
    for (const node of nodes) menu.append(new Option(nodeName(node), node.id));
    field.append(menu);
    form.append(field);
    return menu;
  }
  const from = select('From');
  const swap = element('button', 'iconbtn');
  swap.type = 'button';
  swap.setAttribute('aria-label', 'Swap path endpoints');
  swap.append(icon('arrow-left-right'));
  form.append(swap);
  const to = select('To');
  // Prefer a two-step route so a first-time visitor can see an intermediate node.
  const links = graph.edges.filter((e) => e.source !== e.target);
  const next = new Map(links.map((e) => [e.source, e.target]));
  const example = links.find((e) => next.has(e.target) && next.get(e.target) !== e.source);
  if (links.length) {
    from.value = (example || links[0]).source;
    to.value = example ? next.get(example.target) : links[0].target;
  } else if (nodes.length > 1) to.selectedIndex = 1;
  const status = element('div', 'path-status');
  status.setAttribute('role', 'status');
  const show = element('button', 'btn primary', 'Show path');
  show.append(icon('arrow-right'));
  form.append(status, show);
  let result;
  function update() {
    result = window.GraphEngine.query(
      graph,
      { intent: 'path', source: from.value, target: to.value },
      null,
      analysis
    );
    const reachable = result.nodes.length && (result.edges.length || from.value === to.value);
    show.disabled = !reachable;
    status.replaceChildren();
    if (!reachable) {
      status.textContent = result.text;
      return;
    }
    status.append(
      element('strong', null, result.nodes.join(' → ')),
      ' ',
      element('span', null, count(result.edges.length, 'step'))
    );
  }
  form.addEventListener('change', update);
  swap.addEventListener('click', () => {
    [from.value, to.value] = [to.value, from.value];
    update();
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!show.disabled) onFocus(result);
  });
  card.append(heading, element('p', 'metric-note', 'Each directed link counts as one step.'), form);
  update();
  return card;
}

function structureCard({ graph, analysis, onFocus }) {
  const card = element('section', 'card structure');
  const heading = element('h2', null, 'Network structure');
  heading.prepend(icon('network'));
  card.append(heading);
  const sections = [
    ['Components', 'Connected groups when direction is ignored.', analysis.components],
    ['Cyclic groups', 'Strongly connected groups with a cycle or self-loop.', analysis.cycles],
    ['Self-loops', 'Nodes with a link back to themselves.', analysis.loops.map((id) => [id])],
  ];
  for (const [title, description, groups] of sections) {
    const section = element('section');
    const header = element('h3', 'between', title);
    header.append(element('span', null, groups.length));
    section.append(header, element('p', 'metric-note', description));
    const list = element('div', 'group-list');
    for (const nodes of groups) {
      const label =
        nodes.length === analysis.nodeCount && nodes.length > 3
          ? 'All ' + nodes.length + ' nodes'
          : nodes.slice(0, 3).join(', ') + (nodes.length > 3 ? ' +' + (nodes.length - 3) : '');
      const button = element('button', 'group', label);
      button.title = 'Highlight ' + nodes.join(', ');
      button.setAttribute('aria-label', 'Highlight ' + title.toLowerCase() + ' · ' + label);
      button.addEventListener('click', () => {
        const set = new Set(nodes);
        const edges = graph.edges
          .filter((e) => set.has(e.source) && set.has(e.target))
          .map(({ source, target }) => ({ source, target }));
        onFocus({
          text: title + ' · ' + count(nodes.length, 'node') + ', ' + count(edges.length, 'link'),
          nodes,
          edges,
        });
      });
      list.append(button);
    }
    if (groups.length) section.append(list);
    card.append(section);
  }
  return card;
}

export function renderAnalytics(host, options) {
  host.replaceChildren(rankingCard(options), pathCard(options), structureCard(options));
}
