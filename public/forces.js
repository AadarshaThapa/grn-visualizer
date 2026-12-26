/* global d3 */
export const defaults = { distance: 145, repulsion: 315, strength: 60, gravity: 40 };

// The worker starts from scratch. A drag starts from the visible layout, which
// may include manual edits, saved positions or the Schade opening arrangement.
export function createSimulation(nodes, links, settings, dragging = false) {
  const { distance, strength, repulsion, gravity } = settings;
  const link = d3
    .forceLink(links)
    .id((n) => n.id)
    .distance(distance)
    .strength(strength / 100);
  const charge = d3.forceManyBody().strength(-repulsion);
  const cx = dragging ? d3.mean(nodes, (n) => n.x) : 0;
  const cy = dragging ? d3.mean(nodes, (n) => n.y) : 0;
  const pull = (gravity / defaults.gravity) * (dragging ? 0.2 : 1);
  const sim = d3
    .forceSimulation(nodes)
    .stop()
    .force('links', link)
    .force('charge', charge)
    .force('collide', d3.forceCollide((n) => n.r + 18).iterations(2))
    .force('x', d3.forceX(cx).strength(0.025 * pull))
    .force('y', d3.forceY(cy).strength(0.08 * pull));

  if (dragging) {
    // Keep most of each spring's current length so the first tug doesn't
    // rearrange distant groups. D3 caches these lengths and anchors at setup.
    link.distance(
      ({ source, target }) => 0.8 * Math.hypot(source.x - target.x, source.y - target.y) + 0.2 * distance
    );
    charge.distanceMin(48).distanceMax(Math.max(240, 2 * distance));
    sim
      .force('anchorX', d3.forceX((n) => n.x).strength(0.1))
      .force('anchorY', d3.forceY((n) => n.y).strength(0.1))
      .alphaDecay(0.1);
  }
  return sim;
}
