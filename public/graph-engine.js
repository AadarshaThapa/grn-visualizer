// The same graph calculations run in the browser and in Node. Keep all answers
// local, even when an external service has classified the question.
(function () {
  'use strict';

  const intents = Object.freeze([
    'summary',
    'counts',
    'degree',
    'incoming',
    'outgoing',
    'betweenness',
    'node',
    'path',
    'components',
    'cycles',
    'loops',
    'changes',
    'sign',
    'added',
    'removed',
    'magnitude',
    'legend',
    'activation',
    'repression',
    'help',
  ]);
  const byId = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const endpoint = (value) => String(value?.id ?? value);
  const pair = (edge) => ({ source: endpoint(edge.source), target: endpoint(edge.target) });
  const edgeType = (edge) => (['activation', 'repression'].includes(edge.type) ? edge.type : 'unknown');

  function signedWeight(edge) {
    if (!edge || !Number.isFinite(edge.weight)) return null;
    if (edge.weight === 0) return 0;
    if (edgeType(edge) === 'unknown') return null;
    return edge.type === 'repression' ? -Math.abs(edge.weight) : Math.abs(edge.weight);
  }

  // Store dense indices internally. Keep imported IDs intact, including IDs
  // such as "__proto__", numeric strings, and identifiers with punctuation.
  function indexGraph(graph) {
    const ids = graph.nodes.map(endpoint);
    const index = new Map(ids.map((id, i) => [id, i]));
    if (index.size !== ids.length) throw new Error('Node IDs must be unique.');
    const out = ids.map(() => []);
    const incoming = ids.map(() => []);
    const counts = { activation: 0, repression: 0, unknown: 0 };
    const loops = [];
    for (const edge of graph.edges) {
      const u = index.get(endpoint(edge.source));
      const v = index.get(endpoint(edge.target));
      if (u === undefined || v === undefined) throw new Error('A link refers to a missing node.');
      out[u].push(v);
      incoming[v].push(u);
      counts[edgeType(edge)]++;
      if (u === v) loops.push(ids[u]);
    }
    return { ids, index, out, incoming, counts, loops: loops.sort(byId) };
  }

  // Kosaraju's two passes, using explicit stacks to handle long chains.
  // The weak component pass follows both incoming and outgoing links.
  function groups({ ids, out, incoming }) {
    const seen = new Uint8Array(ids.length);
    const order = [];
    for (let start = 0; start < ids.length; start++) {
      if (seen[start]) continue;
      const stack = [{ i: start, next: 0 }];
      seen[start] = 1;
      while (stack.length) {
        const top = stack[stack.length - 1];
        if (top.next === out[top.i].length) {
          order.push(stack.pop().i);
          continue;
        }
        const next = out[top.i][top.next++];
        if (!seen[next]) {
          seen[next] = 1;
          stack.push({ i: next, next: 0 });
        }
      }
    }
    order.reverse();
    function collect(weak) {
      seen.fill(0);
      const components = [];
      for (const start of order) {
        if (seen[start]) continue;
        const members = [];
        const stack = [start];
        seen[start] = 1;
        while (stack.length) {
          const i = stack.pop();
          members.push(ids[i]);
          const neighbors = weak ? incoming[i].concat(out[i]) : incoming[i];
          for (const v of neighbors) {
            if (seen[v]) continue;
            seen[v] = 1;
            stack.push(v);
          }
        }
        components.push(members.sort(byId));
      }
      return components.sort((a, b) => b.length - a.length || byId(a[0], b[0]));
    }
    return { components: collect(true), scc: collect(false) };
  }

  // Brandes centrality for directed, unweighted shortest paths. Ignore the
  // weight here because a regulatory strength is not a travel distance.
  function centrality(out, edgeCount) {
    const n = out.length;
    const scores = new Float64Array(n);
    if (n < 3 || !edgeCount) return { scores, approximate: false };
    // Bound work on dense graphs and use evenly spaced, reproducible sources.
    const samples = Math.min(n, Math.max(1, Math.floor(3000000 / (n + edgeCount))));
    const queue = new Int32Array(n);
    const distance = new Int32Array(n);
    const paths = new Float64Array(n);
    const dependency = new Float64Array(n);
    for (let k = 0; k < samples; k++) {
      const start = Math.floor(((k + 0.5) * n) / samples);
      distance.fill(-1);
      paths.fill(0);
      dependency.fill(0);
      queue[0] = start;
      paths[start] = 1;
      distance[start] = 0;
      let end = 1;
      for (let i = 0; i < end; i++) {
        const u = queue[i];
        for (const v of out[u]) {
          if (distance[v] === -1) {
            distance[v] = distance[u] + 1;
            queue[end++] = v;
          }
          if (distance[v] === distance[u] + 1) paths[v] += paths[u];
        }
      }
      // Walk the shortest-path DAG backwards, splitting credit on ties.
      for (let i = end - 1; i > 0; i--) {
        const u = queue[i];
        for (const v of out[u]) {
          if (distance[v] === distance[u] + 1) {
            dependency[u] += (paths[u] / paths[v]) * (1 + dependency[v]);
          }
        }
        scores[u] += dependency[u];
      }
    }
    const scale = n / samples / (n - 1) / (n - 2);
    for (let i = 0; i < n; i++) scores[i] = Math.min(1, scores[i] * scale);
    return { scores, approximate: samples < n };
  }

  function analyze(graph) {
    const data = indexGraph(graph);
    const { ids, counts, loops, incoming, out } = data;
    const { components, scc } = groups(data);
    const self = new Set(loops);
    const cycles = scc.filter((group) => group.length > 1 || self.has(group[0]));
    const { scores, approximate } = centrality(out, graph.edges.length);
    const ranking = ids.map((id, i) => ({
      id,
      label: graph.nodes[i].label || id,
      inDegree: incoming[i].length,
      outDegree: out[i].length,
      degree: incoming[i].length + out[i].length,
      betweenness: scores[i],
    }));
    ranking.sort((a, b) => b.degree - a.degree || byId(a.id, b.id));
    return {
      nodeCount: ids.length,
      edgeCount: graph.edges.length,
      ...counts,
      ranking,
      components,
      scc,
      cycles,
      loops,
      approximate,
    };
  }

  function shortestPath(graph, source, target) {
    const { ids, index, out } = indexGraph(graph);
    const start = index.get(endpoint(source));
    const end = index.get(endpoint(target));
    if (start === undefined || end === undefined) return [];
    const previous = new Int32Array(ids.length).fill(-1);
    const queue = [start];
    previous[start] = start;
    for (let i = 0; i < queue.length; i++) {
      const u = queue[i];
      if (u === end) {
        const path = [];
        for (let v = end; v !== start; v = previous[v]) path.push(ids[v]);
        return [ids[start], ...path.reverse()];
      }
      for (const v of out[u]) {
        if (previous[v] !== -1) continue;
        previous[v] = u;
        queue.push(v);
      }
    }
    return [];
  }

  function compare(before, after) {
    const previous = new Set(before.nodes.map(endpoint));
    const current = new Set(after.nodes.map(endpoint));
    const rowsByPair = new Map();
    function add(graph, side) {
      for (const edge of graph.edges) {
        const { source, target } = pair(edge);
        const key = JSON.stringify([source, target]);
        if (!rowsByPair.has(key)) {
          rowsByPair.set(key, {
            source,
            target,
            before: null,
            after: null,
            beforeType: null,
            afterType: null,
          });
        }
        const row = rowsByPair.get(key);
        if (row[side + 'Type'] !== null) throw new Error('Duplicate directed link in comparison.');
        row[side + 'Type'] = edgeType(edge);
        row[side] = signedWeight(edge);
      }
    }
    add(before, 'before');
    add(after, 'after');
    const rows = [...rowsByPair.values()];
    const counts = {
      added: 0,
      removed: 0,
      sign: 0,
      magnitude: 0,
      unknown: 0,
      unchanged: 0,
      total: rows.length,
      changed: 0,
    };
    for (const row of rows) {
      const { before: a, after: b, beforeType, afterType } = row;
      row.delta = a === null || b === null ? null : b - a;
      // A missing endpoint pair and a present link with no weight are
      // distinct. Never turn an unsigned relationship into a sign flip.
      if (beforeType === null) row.change = 'added';
      else if (afterType === null) row.change = 'removed';
      else if (beforeType === afterType && a === b) row.change = 'unchanged';
      else if (beforeType === 'unknown' || afterType === 'unknown') row.change = 'unknown';
      else if (beforeType !== afterType) row.change = 'sign';
      else if (row.delta === null) row.change = 'unknown';
      else
        row.change =
          Math.abs(row.delta) <= 16 * Number.EPSILON * Math.max(Math.abs(a), Math.abs(b))
            ? 'unchanged'
            : 'magnitude';
      counts[row.change]++;
    }
    counts.changed = counts.total - counts.unchanged;
    return {
      rows,
      counts,
      addedNodes: [...current].filter((id) => !previous.has(id)).sort(byId),
      removedNodes: [...previous].filter((id) => !current.has(id)).sort(byId),
    };
  }
  const numberOf = (n, noun) => n + ' ' + noun + (n === 1 ? '' : 's');
  const list = (items, max = 6) =>
    items.slice(0, max).join(', ') + (items.length > max ? ' and ' + (items.length - max) + ' more' : '');
  const arrow = (e) => e.source + ' → ' + e.target;
  const formatWeight = (n) => (n > 0 ? '+' : '') + Number(n.toPrecision(4));

  function answer(intent, text, nodes = [], edges = []) {
    return { intent, text, nodes: [...new Set(nodes)], edges: edges.map(pair) };
  }

  function withLinks(intent, text, edges) {
    return answer(
      intent,
      text,
      edges.flatMap((edge) => [edge.source, edge.target]),
      edges
    );
  }

  function changes(intent, comparison) {
    if (!comparison) return answer(intent, 'Load a second network in Compare to inspect changes.');
    const { counts, rows, addedNodes, removedNodes } = comparison;
    if (intent === 'changes') {
      const changed = rows.filter((row) => row.change !== 'unchanged');
      let message = counts.changed + ' of ' + numberOf(counts.total, 'directed pair') + ' changed.';
      if (counts.sign) message += ' ' + numberOf(counts.sign, 'link') + ' changed sign.';
      if (counts.magnitude) message += ' ' + numberOf(counts.magnitude, 'link') + ' changed magnitude only.';
      if (counts.added || counts.removed)
        message += ' ' + counts.added + ' added and ' + counts.removed + ' removed.';
      if (counts.unknown)
        message += ' ' + numberOf(counts.unknown, 'pair') + ' with missing sign or weight data.';
      if (addedNodes.length) message += ' New nodes include ' + list(addedNodes) + '.';
      if (removedNodes.length) message += ' Removed nodes include ' + list(removedNodes) + '.';
      const highlights = changed.flatMap((row) => [row.source, row.target]);
      return answer(intent, message, highlights.concat(addedNodes, removedNodes), changed);
    }
    const matches = rows.filter((row) => row.change === intent);
    const action = {
      sign: 'changed sign',
      added: 'added',
      removed: 'removed',
      magnitude: 'changed magnitude without changing sign',
    }[intent];
    let message = numberOf(matches.length, 'link') + ' ' + action + '.';
    const examples = matches.slice(0, 4).map((row) => {
      if (row.delta === null) return arrow(row);
      return arrow(row) + ' (' + formatWeight(row.before) + ' to ' + formatWeight(row.after) + ')';
    });
    const suffix =
      matches.length > examples.length ? ' and ' + (matches.length - examples.length) + ' more' : '';
    if (examples.length) message += ' ' + examples.join(', ') + suffix + '.';
    if (counts.unknown && (intent === 'sign' || intent === 'magnitude')) {
      message += ' ' + numberOf(counts.unknown, 'pair') + ' could not be fully compared.';
    }
    const extra = intent === 'added' ? addedNodes : intent === 'removed' ? removedNodes : [];
    if (extra.length) message += ' Nodes ' + intent + ' include ' + list(extra) + '.';
    return answer(intent, message, matches.flatMap((row) => [row.source, row.target]).concat(extra), matches);
  }

  // Match exact IDs first and allow unique case-insensitive labels as aliases.
  function lookup(graph, value) {
    const name = String(value ?? '').trim();
    if (!name) return null;
    const direct = graph.nodes.find((node) => endpoint(node) === name);
    if (direct) return endpoint(direct);
    const key = name.toLowerCase();
    const matches = graph.nodes.filter(
      (node) => endpoint(node).toLowerCase() === key || String(node.label ?? '').toLowerCase() === key
    );
    return matches.length === 1 ? endpoint(matches[0]) : null;
  }

  function leaders(intent, stats, id) {
    const fields = {
      incoming: 'inDegree',
      outgoing: 'outDegree',
      degree: 'degree',
      betweenness: 'betweenness',
    };
    const names = {
      incoming: 'in-degree',
      outgoing: 'out-degree',
      degree: 'total degree',
      betweenness: 'betweenness',
    };
    const field = fields[intent];
    const name = names[intent];
    const rows = id ? stats.ranking.filter((row) => row.id === id) : stats.ranking;
    const max = rows.reduce((best, row) => Math.max(best, row[field]), 0);
    const ties = rows.filter((row) => Math.abs(row[field] - max) < 1e-12).map((row) => row.id);
    const value = field === 'betweenness' ? Number(max.toPrecision(4)) : max;
    const prefix = id
      ? id + ' has a '
      : list(ties) + (ties.length === 1 ? ' has the highest ' : ' share the highest ');
    let text = prefix + name + ' of ' + value + '.';
    if (field === 'betweenness') {
      text += ' This measures how often a node lies between other nodes on shortest directed paths.';
      if (stats.approximate) text += ' This score is estimated from sampled source nodes.';
    } else if (field === 'degree') {
      text += ' Total degree counts incoming and outgoing links, including both ends of a self-loop.';
    }
    return answer(intent, text, ties);
  }

  function inspect(intent, id, edges) {
    const incoming = edges.filter((e) => e.target === id);
    const outgoing = edges.filter((e) => e.source === id);
    const showIn = intent !== 'outgoing';
    const showOut = intent !== 'incoming';
    const details = [];
    if (showIn) {
      const sources = incoming.map((edge) => edge.source);
      details.push(
        numberOf(sources.length, 'incoming link') + (sources.length ? ' from ' + list(sources) : '')
      );
    }
    if (showOut) {
      const targets = outgoing.map((edge) => edge.target);
      details.push(
        numberOf(targets.length, 'outgoing link') + (targets.length ? ' to ' + list(targets) : '')
      );
    }
    const relevant = edges.filter((e) => (showIn && e.target === id) || (showOut && e.source === id));
    const text = id + ' has ' + details.join(' and ') + '.';
    return relevant.length ? withLinks(intent, text, relevant) : answer(intent, text, [id]);
  }

  function query(graph, spec, comparison, analysis) {
    const intent = intents.includes(spec?.intent) ? spec.intent : 'help';
    if (intent === 'help') {
      return answer(
        intent,
        'Ask about the loaded graph. Try “Which nodes have the most links?”, “Show self-loops” or “What changed sign?”'
      );
    }
    if (intent === 'legend') {
      return answer(
        intent,
        'Green arrows show activation. Red bars show repression. Gray links have no assigned sign. Thicker lines represent larger absolute weights.'
      );
    }
    if (['changes', 'sign', 'added', 'removed', 'magnitude'].includes(intent))
      return changes(intent, comparison);
    if (!graph.nodes.length) return answer(intent, 'This network has no nodes to analyze.');
    const source = lookup(graph, spec.source);
    const target = lookup(graph, spec.target);
    if ((spec.source && !source) || (spec.target && !target)) {
      const missing = spec.source && !source ? spec.source : spec.target;
      return answer(
        intent,
        'I could not match “' + missing + '” to one node. Check the exact ID in this network.'
      );
    }
    if (intent === 'path') {
      if (!source || !target)
        return answer(intent, 'Give two node IDs in order, such as “path from A to B”.');
      const route = shortestPath(graph, source, target);
      if (!route.length)
        return answer(intent, 'No directed path leads from ' + source + ' to ' + target + '.', [
          source,
          target,
        ]);
      const links = route.slice(1).map((v, i) => ({ source: route[i], target: v }));
      const path =
        route.length <= 12
          ? route.join(' → ')
          : route.slice(0, 6).join(' → ') + ' → … → ' + route.slice(-3).join(' → ');
      return answer(
        intent,
        'The shortest directed path takes ' + numberOf(links.length, 'step') + '. ' + path,
        route,
        links
      );
    }
    const edges = graph.edges.map((edge) => ({ ...edge, ...pair(edge) }));
    if (intent === 'node' && source && target) {
      const edge = edges.find((e) => e.source === source && e.target === target);
      if (!edge)
        return answer(intent, 'No direct link goes from ' + source + ' to ' + target + '.', [source, target]);
      const weight = signedWeight(edge);
      const type = {
        unknown: 'an unsigned link',
        activation: 'an activation link',
        repression: 'a repression link',
      };
      return withLinks(
        intent,
        arrow(edge) +
          ' is ' +
          type[edgeType(edge)] +
          (weight === null ? ' with no recorded weight.' : ' with weight ' + formatWeight(weight) + '.'),
        [edge]
      );
    }
    const id = source || target;
    if (intent === 'node' && !id)
      return answer(intent, 'Include a node ID from the current graph to inspect its links.');
    if (id && ['node', 'incoming', 'outgoing'].includes(intent)) return inspect(intent, id, edges);
    if (intent === 'activation' || intent === 'repression') {
      const matches = edges.filter(
        (e) => e.type === intent && (!source || e.source === source) && (!target || e.target === target)
      );
      const scope = (source ? ' from ' + source : '') + (target ? ' to ' + target : '');
      const examples = matches.length ? ' ' + list(matches.map(arrow), 4) + '.' : '';
      return withLinks(intent, numberOf(matches.length, intent + ' link') + scope + '.' + examples, matches);
    }
    const stats = analysis || analyze(graph);
    if (['degree', 'betweenness', 'incoming', 'outgoing'].includes(intent)) return leaders(intent, stats, id);
    if (intent === 'loops') {
      const suffix = stats.loops.length ? ' on ' + list(stats.loops) : '';
      const links = edges.filter((e) => e.source === e.target);
      return answer(intent, numberOf(stats.loops.length, 'self-loop') + suffix + '.', stats.loops, links);
    }
    if (intent === 'cycles') {
      if (!stats.cycles.length)
        return answer(intent, 'There are no directed cycles or self-loops in this graph.');
      const groupId = new Map();
      stats.cycles.forEach((group, i) => group.forEach((node) => groupId.set(node, i)));
      const internal = edges.filter(
        (e) => groupId.has(e.source) && groupId.get(e.source) === groupId.get(e.target)
      );
      const text =
        numberOf(stats.cycles.length, 'strongly connected group') +
        ' with directed cycles' +
        (stats.loops.length ? ', including self-loops. ' : '. ');
      return answer(
        intent,
        text +
          list(
            stats.cycles.map((group) => '[' + list(group) + ']'),
            4
          ) +
          '.',
        [...groupId.keys()],
        internal
      );
    }
    if (intent === 'components') {
      const largest = stats.components[0];
      const set = new Set(largest);
      const text =
        numberOf(stats.components.length, 'connected component') +
        ' when ignoring direction. The largest contains ' +
        numberOf(largest.length, 'node') +
        '.';
      return answer(
        intent,
        text,
        largest,
        edges.filter((e) => set.has(e.source))
      );
    }
    const unknown = stats.unknown ? ' and ' + stats.unknown + ' with unknown sign' : '';
    const summary =
      numberOf(stats.nodeCount, 'node') +
      ' and ' +
      numberOf(stats.edgeCount, 'directed link') +
      '. ' +
      numberOf(stats.activation, 'activation') +
      ', ' +
      numberOf(stats.repression, 'repression') +
      unknown +
      '.';
    return answer(
      intent,
      summary +
        ' ' +
        numberOf(stats.loops.length, 'self-loop') +
        ' and ' +
        numberOf(stats.components.length, 'weakly connected component') +
        '.'
    );
  }

  // Look for literal IDs or labels, never using file contents as regexes.
  // Prefer the longest match at each position (e.g. "A-1" before "A").
  function mentions(graph, question) {
    const text = question.toLowerCase();
    const word = /[\p{L}\p{N}_]/u;
    const matches = [];
    const names = new Set(graph.nodes.flatMap((node) => [endpoint(node), node.label]));
    for (const name of names) {
      if (!name) continue;
      const key = String(name).toLowerCase();
      let at = text.indexOf(key);
      while (at !== -1) {
        const end = at + key.length;
        const token = question.slice(at, end);
        if (
          !word.test(text[at - 1] || '') &&
          !word.test(text[end] || '') &&
          !(
            token === 'a' && /^ (path|node|link|graph|network|gene|shortest|directed)\b/.test(text.slice(end))
          )
        ) {
          matches.push({ at, end, token });
        }
        at = text.indexOf(key, end);
      }
    }
    matches.sort((a, b) => a.at - b.at || b.end - a.end);
    const first = matches[0];
    const second = first && matches.find((m) => m.at >= first.end);
    return [first?.token, second?.token];
  }

  function classify(graph, question) {
    const q = question.toLowerCase();
    if (
      /\b(legend|colou?rs?|notation|symbols?|arrowheads?|thickness)\b/.test(q) ||
      (/\b(green|red|grey|gray|arrows?|bars?)\b/.test(q) &&
        /\b(mean|represent|explain|stand|and|indicate)\b/.test(q))
    )
      return { intent: 'legend' };
    if (
      /\b(flips?|flipped|switched)\b/.test(q) ||
      (/\b(signs?|polarity)\b/.test(q) && /\b(chang\w*|different|compare|reversed)\b/.test(q))
    )
      return { intent: 'sign' };
    if (/\b(added|new|appear(?:ed)?)\b/.test(q)) return { intent: 'added' };
    if (/\b(removed|lost|missing|disappear(?:ed)?)\b/.test(q)) return { intent: 'removed' };
    if (/\bmagnitudes?\b/.test(q)) return { intent: 'magnitude' };
    if (/\b(changes?|changed|diffs?|differ\w*|compar\w*)\b/.test(q)) return { intent: 'changes' };
    if (/\b(cycles?|cyclic|feedback|strongly connected)\b/.test(q)) return { intent: 'cycles' };
    if (
      /\b(self[-\s]?(?:loops?|links?|edges?|regulat\w*|referenc\w*|connect\w*)|itself|themselves|loops?)\b/.test(
        q
      )
    )
      return { intent: 'loops' };
    if (/\b(components?|clusters?|groups?|disconnected|connected graph)\b/.test(q))
      return { intent: 'components' };
    const [source, target] = mentions(graph, question);
    if (
      /\b(paths?|routes?|shortest|reach|hops?)\b/.test(q) ||
      (target && /\b(from|between)\b/.test(q) && !/\b(link|edge|weight|sign|direct)\b/.test(q))
    ) {
      return { intent: 'path', source, target };
    }
    if (source && target) return { intent: 'node', source, target };
    if (/\b(betweenness|bridges?|centrality|central)\b/.test(q) && !/\bdegree\b/.test(q))
      return { intent: 'betweenness', source };
    const positive = /\b(activat\w*|positive|green)\b/.test(q);
    const negative = /\b(repress\w*|inhibit\w*|negative|red)\b/.test(q);
    if (positive && negative) return { intent: source ? 'node' : 'counts', source };
    if (positive || negative) {
      const intent = positive ? 'activation' : 'repression';
      const inbound =
        /\b(incoming|inbound|inputs?)\b/.test(q) ||
        /\b(what|who|which \w+) (activates?|repress(?:es)?|inhibits?)\b/.test(q);
      return inbound ? { intent, target: source } : { intent, source };
    }
    if (
      /\b(in[- ]?degree|incoming|inbound|inputs?|upstream|regulators?)\b/.test(q) ||
      /\b(what|who|which \w+) regulates?\b/.test(q)
    )
      return { intent: 'incoming', source };
    if (/\b(out[- ]?degree|outgoing|outbound|outputs?|downstream|targets?|regulates?)\b/.test(q))
      return { intent: 'outgoing', source };
    if (/\b(degree|most|top|hubs?|rank\w*|highest|busiest)\b/.test(q)) return { intent: 'degree', source };
    if (source) return { intent: 'node', source };
    if (/\b(summary|summar[yi]\w*|describe|overview|statistics|stats|dataset|breakdown)\b/.test(q))
      return { intent: 'summary' };
    if (/\b(counts?|total|how many|number of|size)\b/.test(q)) return { intent: 'counts' };
    return { intent: 'help' };
  }

  function ask(graph, question, comparison, analysis) {
    const text = String(question ?? '')
      .trim()
      .slice(0, 1000);
    return query(graph, classify(graph, text), comparison, analysis);
  }

  const graphEngine = Object.freeze({ intents, analyze, shortestPath, compare, signedWeight, ask, query });
  if (typeof module !== 'undefined' && module.exports) module.exports = graphEngine;
  else globalThis.GraphEngine = graphEngine;
})();
