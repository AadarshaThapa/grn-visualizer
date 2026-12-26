const { intents } = require('../public/graph-engine');

// The model can only select a local graph operation. It never receives the graph
// or writes the answer displayed to the user.
const instructions = [
  'Translate the question to one graph query. Do not answer it.',
  'Use summary for overview, counts for totals, components for connected groups,',
  'cycles for cycles, loops for self-links, and legend for visual notation.',
  'Use node with source for one node, or source and target for a direct link and its weight.',
  'Use path with source and target for a shortest directed path.',
  'Use degree for total links, incoming for inbound links, outgoing for outbound links,',
  'betweenness for centrality, activation for positive and repression for negative links.',
  'These six queries take an optional source. Do not supply a ranking winner.',
  'For activation or repression only, use target for links going into a named node.',
  'For comparisons use changes for all differences, sign for polarity changes,',
  'magnitude for weight changes, added for new links or removed for missing links.',
  'Copy node names exactly from the question.',
  'Use null for unused fields. Choose help for unsupported or incomplete requests.',
].join(' ');

function available() {
  return Boolean(process.env.OPENAI_API_KEY?.trim());
}

function validate(args, question) {
  if (!args || Object.keys(args).length !== 3 || !intents.includes(args.intent)) {
    throw new Error('Invalid graph query.');
  }
  const { intent, source, target } = args;
  for (const name of [source, target]) {
    if (name === null) continue;
    if (typeof name !== 'string' || !name.trim() || !question.toLowerCase().includes(name.toLowerCase())) {
      throw new Error('Unexpected node name.');
    }
  }
  const needsSource = intent === 'node' || intent === 'path';
  const optionalSource = ['degree', 'incoming', 'outgoing', 'betweenness', 'activation', 'repression'];
  if (
    (needsSource && !source) ||
    (source && !needsSource && !optionalSource.includes(intent)) ||
    (intent === 'path' && !target) ||
    (target && !['path', 'node', 'activation', 'repression'].includes(intent))
  ) {
    throw new Error('Wrong arguments for graph query.');
  }
  return { intent, source, target };
}

async function interpret(question) {
  const tool = {
    type: 'function',
    name: 'query_graph',
    description: 'Select a read-only operation to be computed on the local graph.',
    strict: true,
    parameters: {
      type: 'object',
      properties: {
        intent: { type: 'string', enum: intents },
        source: { type: ['string', 'null'] },
        target: { type: ['string', 'null'] },
      },
      required: ['intent', 'source', 'target'],
      additionalProperties: false,
    },
  };

  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    signal: AbortSignal.timeout(12000),
    headers: {
      Authorization: `Bearer ${process.env.OPENAI_API_KEY.trim()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL?.trim() || 'gpt-6-luna',
      store: false,
      instructions,
      input: question,
      tools: [tool],
      tool_choice: { type: 'function', name: tool.name },
      parallel_tool_calls: false,
      max_output_tokens: 512,
    }),
  });
  if (!response.ok) throw new Error('Upstream request failed.');
  const result = await response.json();
  const calls = result.output.filter((item) => item.type === 'function_call');
  if (calls.length !== 1 || calls[0].name !== tool.name) throw new Error('Expected a single graph query.');
  return validate(JSON.parse(calls[0].arguments), question);
}

module.exports = { available, interpret };
