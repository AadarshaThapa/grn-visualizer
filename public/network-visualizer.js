/* global d3 */
import { createSimulation, defaults } from './forces.js';

// One set of coordinates and a shared zoom transform keep comparisons aligned.
const colors = { activation: '#00865d', repression: '#d34534', unknown: '#778295' };
export const pairKey = (a, b) => JSON.stringify([a, b]);
const dragThreshold = 4;

// Stable opening layout for the Schade sample. Every other graph uses D3 forces.
const sampleLayout = new Map(
  Object.entries({
    AFT1: [233, 88],
    RPH1: [75, 204],
    RAP1: [215, 253],
    HSF1: [387, 165],
    REB1: [522, 230],
    GTS1: [658, 157],
    HAL9: [76, 464],
    MSN4: [279, 414],
    FHL1: [359, 574],
    ABF1: [545, 641],
    MSN1: [754, 614],
    PHD1: [481, 458],
    MAC1: [600, 339],
    CUP9: [704, 467],
    CIN5: [897, 542],
    ROX1: [820, 345],
    YAP6: [1018, 438],
    SKN7: [1010, 261],
    NRG1: [1100, 116],
    YAP1: [867, 169],
    ACE2: [733, 61],
  })
);
const polar = (p, angle, r) => [p.x + r * Math.cos(angle), p.y + r * Math.sin(angle)];
const weight = (e) =>
  e.weight == null ? 'unweighted' : (e.type === 'repression' ? '−' : '+') + Number(e.weight.toPrecision(5));

function edgePath(edge, positions, pairs) {
  const from = positions.get(edge.source),
    to = positions.get(edge.target);
  const endGap = edge.type === 'activation' ? 16 : 7;
  if (from === to) {
    const a = from.angle;
    return (
      'M' +
      polar(from, a - 0.55, from.r) +
      'C' +
      polar(from, a - 0.72, from.r + 77) +
      ' ' +
      polar(from, a + 0.72, from.r + 77) +
      ' ' +
      polar(from, a + 0.55, from.r + endGap)
    );
  }
  const theta = Math.atan2(to.y - from.y, to.x - from.x);
  const curve = pairs.has(pairKey(edge.target, edge.source)) ? 34 : 0;
  const mid = polar({ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }, theta + Math.PI / 2, curve);
  const start = polar(from, Math.atan2(mid[1] - from.y, mid[0] - from.x), from.r + 1);
  const end = polar(to, Math.atan2(mid[1] - to.y, mid[0] - to.x), to.r + endGap);
  return 'M' + start + 'Q' + mid + ' ' + end;
}

export class NetworkVisualizer {
  constructor(hosts, handlers) {
    this.handlers = handlers;
    this.hosts = hosts;
    this.transform = d3.zoomIdentity;
    this.layers = [];
    this.zoom = d3
      .zoom()
      .scaleExtent([0.12, 10])
      .on('zoom', (event) => {
        this.transform = event.transform;
        this.syncZoom();
        this.tooltip();
      });
    this.resize = new ResizeObserver(() => this.frame());
    hosts.forEach((host) => this.resize.observe(host));
  }

  destroy() {
    this.worker?.terminate();
    this.simulation?.stop();
    this.simulation = null;
    this.layers = [];
    this.resize.disconnect();
    this.hosts.forEach((host) => host.replaceChildren());
    this.tooltip();
  }

  draw(graphs, { sample = false, saved = [], settings = defaults } = {}) {
    this.worker?.terminate();
    this.simulation?.stop();
    this.simulation = null;
    this.settings = settings;
    const nodes = new Map(),
      links = new Map();
    for (const graph of graphs) {
      for (const { id, label } of graph.nodes) {
        nodes.set(id, { id, r: Math.min(68, Math.max(36, label.length * 5.7 + 9)) });
      }
      for (const e of graph.edges) links.set(pairKey(e.source, e.target), e);
    }
    this.positions = nodes;
    this.links = [...links.values()];
    this.springs = this.links.filter((e) => e.source !== e.target);
    this.layers = [];
    this.hosts.forEach((host) => host.replaceChildren());
    const preset = sample && [...nodes.keys()].every((id) => sampleLayout.has(id));
    const coords = saved.length
      ? new Map(saved.map(([id, x, y]) => [id, [x, y]]))
      : preset
        ? sampleLayout
        : null;
    const ready = (positions) => {
      for (const [id, n] of nodes) [n.x, n.y] = positions.get(id);
      this.setLoopAngles();
      this.layers = graphs.map((graph, i) => this.render(graph, this.hosts[i]));
      this.fit();
      this.handlers.ready?.();
    };
    if (coords && [...nodes.keys()].every((id) => coords.has(id))) {
      ready(coords);
    } else {
      this.worker = new Worker('layout-worker.js', { type: 'module' });
      this.worker.onmessage = ({ data }) => {
        this.worker.terminate();
        ready(new Map(data.map(([id, x, y]) => [id, [x, y]])));
      };
      this.worker.onerror = () => this.handlers.error('Could not lay out the graph. Reload to try again.');
      this.worker.postMessage({
        nodes: [...nodes.values()],
        links: this.springs,
        settings,
      });
    }
  }

  startDrag(start) {
    const node = start.subject;
    const scale = this.base.k * this.transform.k;
    let moved = false;
    start.on('drag', ({ x, y }) => {
      if (!this.layers.length) return;
      if (!moved) {
        // Inspecting a gene with a click should leave the layout untouched.
        if (Math.hypot(x - start.x, y - start.y) * scale <= dragThreshold) return;
        moved = true;
        this.tooltip();
        if (this.simulation?.alphaTarget() === 0) this.finishMotion();
        if (!this.simulation) {
          // forceLink replaces endpoint IDs with objects. Keep data used by
          // the inspector, comparison and exports separate from its springs.
          const links = this.springs.map(({ source, target }) => ({ source, target }));
          this.simulation = createSimulation([...this.positions.values()], links, this.settings, true)
            .on('tick', () => this.place())
            .on('end', () => this.finishMotion())
            .alpha(0.38)
            .alphaTarget(0.32)
            .restart();
        }
      }
      node.fx = node.x = x;
      node.fy = node.y = y;
    });
    start.on('end', (event) => {
      // Keep the drop point fixed while the surrounding nodes settle.
      if (!event.active) this.simulation?.alphaTarget(0);
    });
  }

  finishMotion() {
    if (!this.simulation) return;
    this.simulation.stop();
    this.simulation = null;
    for (const node of this.positions.values()) {
      node.fx = node.fy = null;
      node.vx = node.vy = 0;
    }
    this.setLoopAngles();
    this.place();
    this.handlers.moved?.(this.snapshot());
  }

  place() {
    this.layers.forEach((layer) => layer.place());
  }

  setLoopAngles() {
    for (const e of this.links) {
      if (e.source !== e.target) continue;
      const center = this.positions.get(e.source);
      const angles = [...this.positions.values()]
        .filter((n) => n !== center && Math.hypot(n.x - center.x, n.y - center.y) < 240)
        .map((n) => Math.atan2(n.y - center.y, n.x - center.x))
        .sort((a, b) => a - b);
      let max = -1;
      center.angle = -Math.PI / 2;
      angles.forEach((a, i) => {
        const gap = (angles[i + 1] ?? angles[0] + 2 * Math.PI) - a;
        if (gap > max) {
          max = gap;
          center.angle = a + gap / 2;
        }
      });
    }
  }

  render(graph, host) {
    const svg = d3
      .select(host)
      .append('svg')
      .attr('role', 'group')
      .attr('aria-label', 'Interactive network')
      .attr('width', '100%')
      .attr('height', '100%')
      .call(this.zoom)
      .on('dblclick.zoom', null)
      .on('click', (e) => {
        if (e.target === svg.node()) this.handlers.clear();
      });
    const defs = svg.append('defs');
    for (const [kind, color] of Object.entries(colors)) {
      const marker = defs
        .append('marker')
        .attr('id', host.id + '-' + kind)
        .attr('viewBox', '-1 -8 16 16')
        .attr('refX', 0)
        .attr('refY', 0)
        .attr('markerUnits', 'userSpaceOnUse')
        .attr('markerWidth', 16)
        .attr('markerHeight', 16)
        .attr('orient', 'auto')
        .attr('overflow', 'visible');
      if (kind === 'repression')
        marker
          .append('path')
          .attr('d', 'M0,-7V7')
          .attr('stroke', color)
          .attr('stroke-linecap', 'round')
          .attr('stroke-width', 3.5);
      else marker.append('path').attr('d', 'M0,-7L13,0L0,7Z').attr('fill', color);
    }

    const root = svg.append('g');
    const edges = root
      .append('g')
      .selectAll('g')
      .data(graph.edges)
      .join('g')
      .attr('class', 'edge')
      .on('click', (ev, e) => this.handlers.edge(e))
      .on('pointermove', (ev, e) =>
        this.tooltip(
          ev,
          e.source +
            ' → ' +
            e.target +
            ' · ' +
            (e.type === 'unknown' ? 'unspecified' : e.type) +
            ' · ' +
            weight(e)
        )
      )
      .on('pointerleave', () => this.tooltip());
    edges
      .append('path')
      .attr('fill', 'none')
      .attr('stroke', (e) => colors[e.type])
      .attr('stroke-width', (e) => (e.weight == null ? 2.2 : 1.4 + Math.min(6, Math.sqrt(e.weight) * 2.65)))
      .attr('marker-end', (e) => 'url(#' + host.id + '-' + e.type + ')');
    edges
      .append('path')
      .attr('class', 'hit')
      .attr('fill', 'none')
      .attr('stroke', 'transparent')
      .attr('stroke-width', 16);

    const nodes = root
      .append('g')
      .selectAll('g')
      .data(graph.nodes)
      .join('g')
      .attr('class', 'node')
      .attr('tabindex', 0)
      .attr('role', 'button')
      .attr('aria-label', (n) => 'Inspect ' + n.label)
      .on('click', (ev, n) => this.handlers.node(n.id))
      .on('keydown', (ev, n) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          this.handlers.node(n.id);
        }
      })
      .on('pointermove', (ev, n) => {
        if (n.label.length > 10 || n.label !== n.id) this.tooltip(ev, n.label + ' · ' + n.id);
      })
      .on('pointerleave', () => this.tooltip())
      .call(
        d3
          .drag()
          .clickDistance(dragThreshold)
          .subject((ev, n) => this.positions.get(n.id))
          .on('start', (ev) => this.startDrag(ev))
      );
    nodes
      .append('circle')
      .attr('r', (n) => this.positions.get(n.id).r)
      .attr('stroke-width', 2);
    nodes
      .append('text')
      .attr('text-anchor', 'middle')
      .attr('dy', '.34em')
      .attr('font-family', 'DM Sans, Arial, sans-serif')
      .attr('font-weight', 600)
      .attr('font-size', (n) => (n.label.length > 6 ? 17 : 20))
      .text((n) => (n.label.length > 11 ? n.label.slice(0, 10) + '…' : n.label));
    const pairs = new Set(graph.edges.map((e) => pairKey(e.source, e.target)));
    const place = () => {
      nodes.attr('transform', (n) => {
        const { x, y } = this.positions.get(n.id);
        return 'translate(' + x + ',' + y + ')';
      });
      edges.each((edge, i, groups) => {
        const d = edgePath(edge, this.positions, pairs);
        for (const path of groups[i].children) path.setAttribute('d', d);
      });
    };
    place();
    return { svg, root, edges, nodes, place };
  }

  frame() {
    if (!this.layers.length) return;
    const boxes = this.layers.map((l) => l.root.node().getBBox());
    if (boxes.every((b) => !b.width || !b.height)) return;
    const left = Math.min(...boxes.map((b) => b.x)),
      top = Math.min(...boxes.map((b) => b.y));
    const w = Math.max(...boxes.map((b) => b.x + b.width)) - left;
    const h = Math.max(...boxes.map((b) => b.y + b.height)) - top;
    const host = this.hosts[0],
      width = host.clientWidth,
      height = host.clientHeight;
    if (!width || !height) return;
    const pad = this.layers.length === 1 ? 104 : 26;
    const k = Math.max(0.001, Math.min((width - 36) / (w + 26), (height - pad) / (h + 22)));
    this.base = d3.zoomIdentity
      .translate(width / 2, height / 2)
      .scale(k)
      .translate(-left - w / 2, -top - h / 2);
    this.syncZoom();
  }

  syncZoom() {
    if (!this.base) return;
    const t = this.transform.translate(this.base.x, this.base.y).scale(this.base.k);
    for (const { svg, root } of this.layers) {
      svg.property('__zoom', this.transform);
      root.attr('transform', t);
    }
    this.handlers.zoom?.(Math.round(this.transform.k * 100));
  }

  fit() {
    this.transform = d3.zoomIdentity;
    this.frame();
  }
  scale(factor) {
    if (this.layers.length) this.layers[0].svg.call(this.zoom.scaleBy, factor);
  }
  snapshot() {
    return [...this.positions.values()].filter((n) => Number.isFinite(n.x)).map((n) => [n.id, n.x, n.y]);
  }

  reposition(positions) {
    for (const [id, x, y] of positions) {
      const n = this.positions.get(id);
      if (n) Object.assign(n, { x, y });
    }
    this.setLoopAngles();
    this.place();
  }

  highlight(ids = [], pairs = [], selected = null) {
    const nodes = new Set(ids),
      edges = new Set(pairs.map(([a, b]) => pairKey(a, b)));
    const focused = nodes.size || edges.size;
    for (const layer of this.layers) {
      layer.nodes.attr('opacity', (n) => (!focused || nodes.has(n.id) ? 1 : 0.28));
      const primary = (n) => n.id === selected || (focused && !edges.size && nodes.has(n.id));
      layer.nodes
        .select('circle')
        .attr('stroke', (n) => (primary(n) ? '#264bc4' : '#5976d4'))
        .attr('fill', (n) => (primary(n) ? '#3656c9' : '#e8efff'));
      layer.nodes.select('text').attr('fill', (n) => (primary(n) ? '#fff' : '#1d3364'));
      layer.edges.attr('opacity', (e) => (!focused || edges.has(pairKey(e.source, e.target)) ? 1 : 0.12));
    }
  }

  tooltip(ev, text) {
    const el = document.getElementById('tooltip');
    el.hidden = !ev;
    if (!ev) return;
    el.textContent = text;
    el.style.left = Math.max(6, Math.min(innerWidth - el.offsetWidth - 8, ev.clientX + 14)) + 'px';
    el.style.top = Math.min(innerHeight - el.offsetHeight - 8, ev.clientY + 16) + 'px';
  }

  serialize(full = false) {
    const layer = this.layers.at(-1);
    if (!layer) return '';
    const svg = layer.svg.node().cloneNode(true);
    svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    const root = svg.querySelector('g');
    root.removeAttribute('transform');
    svg.querySelectorAll('.hit').forEach((el) => el.remove());
    svg.querySelectorAll('[tabindex]').forEach((el) => el.removeAttribute('tabindex'));
    if (full) {
      svg.querySelectorAll('.node,.edge').forEach((el) => {
        el.removeAttribute('display');
        el.removeAttribute('opacity');
      });
    } else {
      svg.querySelectorAll('[display="none"]').forEach((el) => el.remove());
    }
    if (!root.querySelector('.node')) throw new Error('Reset the filters before exporting the graph.');
    // Analytics can export even though the graph tab is display:none.
    const measure = document.createElement('div');
    measure.style.cssText = 'position:fixed;visibility:hidden;inset:0;pointer-events:none';
    measure.append(svg);
    document.body.append(measure);
    const box = root.getBBox();
    measure.remove();
    svg.setAttribute('viewBox', [box.x - 22, box.y - 22, box.width + 44, box.height + 44].join(' '));
    svg.setAttribute('width', box.width + 44);
    svg.setAttribute('height', box.height + 44);
    return new XMLSerializer().serializeToString(svg);
  }
}
