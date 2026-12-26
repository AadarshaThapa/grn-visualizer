const express = require('express');
const multer = require('multer');
const path = require('node:path');
const parser = require('./parsers/networkParser');
const assistant = require('./assistant');

const app = express();
app.disable('x-powered-by');
app.use(express.static(path.join(__dirname, '../public')));
const assets = {
  'd3.min.js': 'd3/dist/d3.min.js',
  'dm.woff2': '@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2',
  'lucide.min.js': 'lucide/dist/umd/lucide.min.js',
};
for (const [name, file] of Object.entries(assets)) {
  app.get(`/vendor/${name}`, (req, res) => res.sendFile(path.join(__dirname, '../node_modules', file)));
}

const workbooks = new Map([
  ['schade', '21-genes_31-edges_Schade-data_estimation_output.xlsx'],
  ['dahlquist', '15-genes_28-edges_db5_Dahlquist-data_estimation_output.xlsx'],
  ['proteins', '18_proteins_81_edges_PPI.xlsx'],
]);

const demo = {
  nodes: ['Gene1', 'Gene2', 'Gene3', 'Gene4', 'Gene5'].map((id) => ({ id, label: id })),
  edges: [
    { source: 'Gene1', target: 'Gene2', weight: 2.5, type: 'activation' },
    { source: 'Gene1', target: 'Gene3', weight: 1.8, type: 'repression' },
    { source: 'Gene2', target: 'Gene4', weight: 1.2, type: 'activation' },
    { source: 'Gene3', target: 'Gene4', weight: 0.9, type: 'repression' },
    { source: 'Gene3', target: 'Gene5', weight: 3.1, type: 'activation' },
    { source: 'Gene4', target: 'Gene5', weight: 2.3, type: 'repression' },
  ],
  meta: {
    name: 'Five-gene demo',
    sheet: null,
    sheets: [],
    orientation: null,
    weighted: true,
    warnings: [],
  },
};

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 3, fieldSize: 1024, fieldNameSize: 64 },
}).single('networkFile');

function options(fields, name) {
  const result = { name };
  for (const key of ['sheet', 'orientation', 'mode']) {
    const value = fields[key];
    if (value === undefined || value === '') continue;
    if (typeof value !== 'string' || value.length > 255) {
      throw Object.assign(new Error(`Specify a single valid ${key}.`), { status: 400 });
    }
    result[key] = value;
  }
  return result;
}

function fail(res, status, error) {
  return res.status(status).json({ success: false, error });
}

app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

app.get('/api/sample', async (req, res, next) => {
  const dataset = req.query.dataset ?? 'schade';
  if (dataset === 'demo') return res.json({ success: true, data: demo });
  const name = workbooks.get(dataset);
  if (!name) return fail(res, 400, 'Choose a sample from schade, dahlquist, proteins or demo.');
  try {
    const data = await parser.parse(
      path.join(__dirname, '../inputs', name),
      '.xlsx',
      options(req.query, name)
    );
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

function receiveFile(req, res, next) {
  upload(req, res, (error) => {
    if (!error) return next();
    if (error.code === 'LIMIT_FILE_SIZE') return fail(res, 413, 'The maximum file size is 10 MiB.');
    return fail(res, 400, 'Upload one networkFile with optional sheet, orientation and mode fields.');
  });
}

app.post('/api/upload', receiveFile, async (req, res, next) => {
  if (!req.file?.size) return fail(res, 400, 'Select a nonempty network file to upload.');
  const name = req.file.originalname;
  const ext = path.extname(name).toLowerCase();
  if (!['.xlsx', '.xls', '.csv', '.tsv', '.sif', '.xml', '.graphml'].includes(ext)) {
    return fail(res, 400, 'Choose an Excel, CSV, TSV, SIF or GraphML file.');
  }
  try {
    const data = await parser.parse(req.file.buffer, ext, options(req.body, name));
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

app.get('/api/config', (req, res) => {
  res.json({ aiAvailable: assistant.available() });
});

// Keep the paid interpretation endpoint same-origin and bound the number of calls per client.
const clients = new Map();
function allowInterpretation(req, res, next) {
  const site = req.get('Sec-Fetch-Site');
  const origin = req.get('Origin');
  // TLS may terminate at a reverse proxy. Only accept the HTTPS origin in
  // that case when the browser explicitly reports a same-origin request.
  const host = req.get('host');
  const sameOrigin =
    origin === `${req.protocol}://${host}` || (site === 'same-origin' && origin === `https://${host}`);
  if ((site && site !== 'same-origin') || (origin && !sameOrigin)) {
    return fail(res, 403, 'Send questions from the same origin as this app.');
  }
  if (!req.is('application/json')) return fail(res, 415, 'Send the question as JSON.');
  if (!assistant.available()) return fail(res, 503, 'AI is not configured. Local analysis is available.');
  next();
}

app.post('/api/interpret', allowInterpretation, express.json({ limit: '8kb' }), async (req, res) => {
  const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
  if (!question || question.length > 1000 || Object.keys(req.body).length !== 1) {
    return fail(res, 400, 'Send only a question of 1 to 1,000 characters.');
  }
  const count = clients.get(req.ip) || 0;
  if (count >= 12) return fail(res, 429, 'Too many questions. Try again in one minute.');
  if (!count) setTimeout(() => clients.delete(req.ip), 60000).unref();
  clients.set(req.ip, count + 1);
  try {
    const query = await assistant.interpret(question);
    res.json({ query });
  } catch {
    // Keep the question, credentials and upstream error text out of logs and responses.
    fail(res, 502, 'AI interpretation failed. Try local analysis.');
  }
});

app.use('/api', (req, res) => fail(res, 404, 'Unknown API route.'));
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.type === 'entity.parse.failed') return fail(res, 400, 'Invalid JSON.');
  if (error.status === 413) return fail(res, 413, 'The request is too large.');
  if (error.status === 415) return fail(res, 415, 'Unsupported request format.');
  if (error.status === 400) return fail(res, 400, error.message);
  if (error.status === 404) return fail(res, 404, 'File not found.');
  fail(res, 500, 'Unable to process this request.');
});

if (require.main === module) {
  if (require('node:fs').existsSync('.env')) process.loadEnvFile();
  const port = process.env.PORT || 3000;
  const host = process.env.GRN_HOST || '127.0.0.1';
  app.listen(port, host, () => console.log(`GRN Visualizer running on http://${host}:${port}`));
}

module.exports = app;
