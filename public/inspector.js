import { $, $$, esc, icon, icons, keyLabel, edgeLabel, signed, showModal } from './ui.js';

const engine = window.GraphEngine;
const formatMetric = (value, name) => '<div><strong>' + value + '</strong><span>' + name + '</span></div>';
export function overview(state, selection) {
  const { analysis: a, graph } = state;
  const host = $('#overview');
  const names = new Map(graph.nodes.map((n) => [n.id, n.label]));
  const back = '<button class="textbtn" data-clear>' + icon('arrow-left') + 'Network overview</button>';
  const linkWord = (e) => signed(engine.signedWeight(e));
  const linkButton = (e) =>
    '<button class="linkrow" data-link="' +
    graph.edges.indexOf(e) +
    '">' +
    esc(e.source) +
    ' → ' +
    esc(e.target) +
    '<b class="' +
    e.type +
    '">' +
    linkWord(e) +
    '</b></button>';
  if (selection?.node) {
    const id = selection.node;
    const n = a.ranking.find((n) => n.id === id);
    host.innerHTML =
      back +
      '<h2>' +
      esc(n.label) +
      '</h2>' +
      (n.label !== id ? '<small>' + esc(id) + '</small>' : '') +
      '<div class="metrics small">' +
      formatMetric(n.inDegree, 'Incoming') +
      formatMetric(n.outDegree, 'Outgoing') +
      formatMetric(n.degree, 'Degree') +
      '</div><p>Betweenness <strong>' +
      Number(n.betweenness.toPrecision(4)) +
      '</strong></p>' +
      '<h3>Connections</h3>' +
      (graph.edges
        .filter((e) => e.source === id || e.target === id)
        .map(linkButton)
        .join('') || '<p>No connections.</p>');
  } else if (selection?.edge) {
    const e = selection.edge;
    const endpoints = [e.source, e.target].map(
      (id) => '<button class="textbtn" data-node="' + esc(id) + '">' + esc(names.get(id)) + '</button>'
    );
    host.innerHTML =
      back +
      '<h2>Connection</h2><div class="endpoints">' +
      endpoints.join(icon('arrow-right')) +
      '</div>' +
      '<p class="relationship">' +
      keyLabel(e.type) +
      '</p><h3>Signed weight</h3><strong class="weight ' +
      e.type +
      '">' +
      linkWord(e) +
      '</strong>' +
      '<p>' +
      (e.source === e.target ? 'This link returns to its source. ' : '') +
      (e.weight == null
        ? 'No numeric weight was provided.'
        : 'Line thickness represents the absolute weight.') +
      '</p>';
  } else {
    const kinds = Object.keys(edgeLabel).filter((k) => a[k]);
    const total = a.edgeCount || 1;
    const ranks = a.ranking
      .slice(0, 5)
      .map(
        (n) =>
          '<button class="rank" data-node="' +
          esc(n.id) +
          '"><span>' +
          esc(n.label) +
          '</span><span class="track"><i style="width:' +
          (100 * n.degree) / (a.ranking[0].degree || 1) +
          '%"></i></span><strong>' +
          n.degree +
          '</strong>' +
          icon('chevron-right') +
          '</button>'
      );
    host.innerHTML =
      (selection?.text ? '<p class="focusNote">' + esc(selection.text) + '</p>' : '') +
      '<h2>Network overview</h2><div class="metrics">' +
      formatMetric(a.nodeCount, 'Nodes') +
      formatMetric(a.edgeCount, 'Connections') +
      '</div>' +
      '<div class="ratio">' +
      kinds.map((k) => '<i class="' + k + '" style="width:' + (100 * a[k]) / total + '%"></i>').join('') +
      '</div>' +
      kinds
        .map(
          (k) =>
            '<div class="between kind"><span><i class="dot ' +
            k +
            '"></i>' +
            edgeLabel[k] +
            '</span><span><b>' +
            a[k] +
            '</b> ' +
            Math.round((100 * a[k]) / total) +
            '%</span></div>'
        )
        .join('') +
      '<div class="separator"></div><div class="between"><h3>Most connected</h3><small>Degree</small></div>' +
      '<div class="ranks">' +
      ranks.join('') +
      '</div>' +
      '<button class="textbtn allstats" data-view="analytics">View all analytics' +
      icon('arrow-up-right') +
      '</button>';
  }
  host.scrollTop = 0;
  icons();
}

export function tab(ask) {
  $('#overviewTab').setAttribute('aria-pressed', String(!ask));
  $('#askTab').setAttribute('aria-pressed', String(ask));
  $('#overview').hidden = ask;
  $('#assistant').hidden = !ask;
}

export function assistant(getState, onFocus) {
  const form = $('#askForm'),
    question = $('#askForm textarea'),
    thread = $('#conversation');
  let session = 0;
  fetch('/api/config')
    .then((r) => r.json())
    .then((c) => ($('#aiControls').hidden = !c.aiAvailable))
    .catch(() => {});
  $('#aiMode').onchange = (e) => ($('#mode').textContent = e.target.checked ? 'OpenAI' : 'Local');
  $('#modeHelp').onclick = () =>
    showModal(
      '<h2>How questions work</h2>' +
        '<p>Local mode recognizes common questions about nodes, links, paths and comparisons in your browser.</p>' +
        '<p>OpenAI mode can interpret different wording. It sends only your question, including names you type. The browser calculates results in both modes.</p>' +
        ($('#aiControls').hidden
          ? '<p>To enable OpenAI on your own server, set <code>OPENAI_API_KEY</code> in the server environment and restart the app. API usage may incur charges.</p>'
          : '<p>Use the checkbox in the question panel to switch modes. If OpenAI is unavailable, your question runs locally.</p>')
    );
  $('#askTab').onclick = () => {
    tab(true);
    question.focus({ preventScroll: true });
  };
  $('#overviewTab').onclick = () => tab(false);
  function message(text, cls) {
    const p = document.createElement('p');
    p.className = cls;
    p.textContent = text;
    thread.append(p);
    thread.scrollTop = thread.scrollHeight;
    return p;
  }
  function reset() {
    session++;
    question.value = '';
    form.querySelector('button').disabled = false;
    thread.replaceChildren();
    message(
      'Ask about links, paths or changes. Answers use the full network, including any hidden links.',
      'intro'
    );
    const state = getState();
    const examples = ['Which nodes have the most connections?', 'Show self-loops'];
    if (state.comparison) examples.push('Which connections changed sign?');
    if (state.after.dataset === 'schade') examples.push('Path from RAP1 to REB1');
    $('#prompts').innerHTML = examples.map((q) => '<button>' + q + '</button>').join('');
    $$('#prompts button').forEach(
      (b) =>
        (b.onclick = () => {
          question.value = b.textContent;
          form.requestSubmit();
        })
    );
    $('#prompts').hidden = false;
  }
  question.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      form.requestSubmit();
    }
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const input = question.value.trim(),
      submit = form.querySelector('button');
    if (!input || submit.disabled) return;
    const token = session;
    question.value = '';
    submit.disabled = true;
    $('#prompts').hidden = true;
    message(input, 'question');
    const status = message('Checking the network…', 'answer');
    const { graph, analysis, comparison } = getState();
    let answer,
      note = '';
    if ($('#aiMode').checked) {
      try {
        const r = await fetch('/api/interpret', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ question: input }),
        });
        if (!r.ok) throw new Error();
        const { query } = await r.json();
        answer = engine.query(graph, query, comparison, analysis);
      } catch {
        note = 'OpenAI was unavailable. Used local search. ';
      }
    }
    if (session !== token) return;
    answer ||= engine.ask(graph, input, comparison, analysis);
    status.textContent = note + answer.text;
    if (['changes', 'sign', 'added', 'removed', 'magnitude'].includes(answer.intent) && comparison) {
      const b = document.createElement('button');
      b.className = 'textbtn';
      b.dataset.compare = answer.intent;
      b.textContent = 'View comparison →';
      status.append(document.createElement('br'), b);
    }
    const visible = getState().view === 'explore' && !$('#assistant').hidden;
    if (visible) onFocus(answer);
    thread.scrollTop = thread.scrollHeight;
    submit.disabled = false;
    if (visible) question.focus({ preventScroll: true });
  };
  return { reset };
}
