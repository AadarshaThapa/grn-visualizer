import '/vendor/d3.min.js';
import { createSimulation } from './forces.js';

// Iterating a settled simulation off the UI thread keeps pan and zoom responsive.
self.onmessage = ({ data: { nodes, links, settings } }) => {
  const sim = createSimulation(nodes, links, settings);
  sim.tick(nodes.length > 200 ? 120 : 230);
  self.postMessage(nodes.map(({ id, x, y }) => [id, x, y]));
};
