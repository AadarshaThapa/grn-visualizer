const XLSX = require('xlsx');
const xml2js = require('xml2js');
const fs = require('node:fs/promises');
const path = require('node:path');

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_NODES = 500;
const MAX_EDGES = 5000;
const NETWORK_SHEETS = ['network_optimized_weights', 'network_weights', 'network'];
const DECIMAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

function invalid(message) {
  throw Object.assign(new Error(message), { status: 400 });
}

function name(value, location) {
  const id = String(value ?? '').trim();
  if (!id) invalid('Missing name at ' + location + '.');
  if (id.length > 256 || /[\x00-\x1f]/.test(id)) {
    invalid('Use a single-line name up to 256 characters at ' + location + '.');
  }
  return id;
}

function weight(value, location) {
  const raw = String(value ?? '').trim();
  const parsed = Number(raw);
  if (!DECIMAL.test(raw) || !Number.isFinite(parsed)) {
    invalid('Invalid weight at ' + location + '. Enter a finite number.');
  }
  return parsed;
}

function interactionType(value) {
  const label = String(value ?? '')
    .trim()
    .toLowerCase();
  if (/^(?:repres|inhib|negative|deactiv)/.test(label) || ['-|', '-', '-1'].includes(label))
    return 'repression';
  if (/^(?:activ|positive|stimulat)/.test(label) || ['->', '+', '+1', '1'].includes(label))
    return 'activation';
  return 'unknown';
}

// A directed pair must be unique so a comparison can align two networks by ID.
class Network {
  constructor(options) {
    this.meta = {
      name: options.name,
      sheet: null,
      sheets: [],
      orientation: null,
      weighted: false,
      warnings: [],
    };
    this.nodes = new Map();
    this.edges = [];
    this.pairs = new Set();
    this.mode = options.mode;
  }

  addNode(id, label = id) {
    if (this.nodes.has(id)) return;
    if (this.nodes.size >= MAX_NODES) invalid('Networks can have at most ' + MAX_NODES + ' nodes.');
    this.nodes.set(id, { id, label });
  }

  addEdge(source, target, value, interaction) {
    if (!this.nodes.has(source) || !this.nodes.has(target)) {
      invalid('Unknown node in ' + source + ' → ' + target + '. Declare both nodes first.');
    }
    const key = source + '\0' + target;
    if (this.pairs.has(key)) invalid('Duplicate connection ' + source + ' → ' + target + '.');
    if (this.edges.length >= MAX_EDGES) invalid('Networks can have at most ' + MAX_EDGES + ' connections.');
    this.pairs.add(key);

    // Explicit interactions may carry an unsigned magnitude, e.g. "represses 1.8".
    let type = interactionType(interaction);
    const numeric = this.mode !== 'unweighted' && value != null;
    if (numeric) {
      if (value < 0 && type === 'activation')
        invalid('Conflicting signs for ' + source + ' → ' + target + '.');
      if (type === 'unknown' && value !== 0) type = value < 0 ? 'repression' : 'activation';
      this.meta.weighted = true;
    }
    this.edges.push({ source, target, weight: numeric ? Math.abs(value) : null, type });
  }

  finish() {
    if (!this.nodes.size) invalid('The file contains no nodes.');
    if (!this.edges.length) this.meta.warnings.push('No connections found. Only nodes are shown.');
    const missing = this.edges.filter((edge) => edge.weight == null).length;
    if (missing && (this.meta.weighted || this.mode === 'weighted')) {
      this.meta.warnings.push(
        'Connections without numeric weights: ' + missing + '. No values were inferred.'
      );
    }
    return { nodes: [...this.nodes.values()], edges: this.edges, meta: this.meta };
  }
}

function orientationFromHeader(header) {
  const hint = String(header ?? '').toLowerCase();
  // GRN workbooks use "cols regulators/rows targets". Plain CSV matrices
  // use the project's original convention of one source per row.
  if (/\b(?:cols?|columns?)\W+(?:regulators?|sources?)\b|\brows?\W+targets?\b/.test(hint)) return 'columns';
  if (/\brows?\W+(?:regulators?|sources?)\b|\b(?:cols?|columns?)\W+targets?\b/.test(hint)) return 'rows';
  if (/\b(?:regulators?|sources?)\s+(?:in|as)\s+(?:cols?|columns?)\b/.test(hint)) return 'columns';
  return 'rows';
}

function parseMatrix(worksheet, graph, orientation) {
  if (!worksheet?.['!ref']) invalid('The selected worksheet is empty.');
  const range = XLSX.utils.decode_range(worksheet['!fullref'] || worksheet['!ref']);
  const rows = range.e.r - range.s.r;
  const columns = range.e.c - range.s.c;
  if (rows > MAX_NODES || columns > MAX_NODES)
    invalid('Matrices can have at most ' + MAX_NODES + ' rows and columns plus headers.');
  if (rows < 1 || columns < 1) invalid('A matrix needs column names, row names and at least one data cell.');

  const address = (row, col) => XLSX.utils.encode_cell({ r: range.s.r + row, c: range.s.c + col });
  function cell(row, col) {
    const ref = address(row, col);
    const entry = worksheet[ref];
    if (entry?.t === 'e' || (entry?.f && (entry.v == null || entry.t === 'z'))) {
      invalid('Check the spreadsheet formula at ' + ref + ' and save its calculated value.');
    }
    return entry?.v;
  }

  function readAxis(count, axis) {
    const ids = new Set();
    for (let i = 1; i <= count; i++) {
      const coords = axis === 'row' ? [i, 0] : [0, i];
      const id = name(cell(...coords), address(...coords));
      if (ids.has(id)) invalid('Duplicate ' + axis + ' name "' + id + '".');
      ids.add(id);
      graph.addNode(id);
    }
    return [...ids];
  }

  const colIds = readAxis(columns, 'column');
  const rowIds = readAxis(rows, 'row');
  if (graph.nodes.size !== rows || graph.nodes.size !== columns) {
    graph.meta.warnings.push('Row and column names differ. Nodes from both axes are included.');
  }
  graph.meta.orientation = orientation === 'auto' ? orientationFromHeader(cell(0, 0)) : orientation;
  const fromColumn = graph.meta.orientation === 'columns';
  let blanks = 0;
  for (let row = 1; row <= rows; row++) {
    for (let col = 1; col <= columns; col++) {
      const value = cell(row, col);
      if (value == null || String(value).trim() === '') {
        blanks++;
        continue;
      }
      const number = weight(value, address(row, col));
      if (number === 0) continue;
      const left = rowIds[row - 1];
      const top = colIds[col - 1];
      graph.addEdge(fromColumn ? top : left, fromColumn ? left : top, number);
    }
  }
  if (blanks) graph.meta.warnings.push('Blank cells treated as absent connections: ' + blanks + '.');

  // A binary adjacency matrix says nothing about activation or repression.
  // A sheet explicitly named for weights can legitimately contain only +1s.
  const binary = graph.edges.every((edge) => edge.weight === 1 && edge.type === 'activation');
  if (graph.mode === 'auto' && binary && !/weights?$/i.test(graph.meta.sheet || '')) {
    graph.meta.weighted = false;
    for (const edge of graph.edges) {
      edge.type = 'unknown';
      edge.weight = null;
    }
  }
}

// XLSX is a ZIP archive. Check the declared expanded size in the central
// directory before SheetJS loads the workbook, in addition to the upload cap.
function checkWorkbookSize(data) {
  if (data[0] !== 0x50 || data[1] !== 0x4b) return; // legacy XLS
  const end = data.lastIndexOf('PK\x05\x06');
  if (end < 0 || end + 22 > data.length) invalid('Incomplete Excel workbook.');
  const count = data.readUInt16LE(end + 10);
  let offset = data.readUInt32LE(end + 16);
  let size = 0;
  for (let i = 0; i < count; i++) {
    if (offset + 46 > end || data.readUInt32LE(offset) !== 0x02014b50) invalid('Invalid Excel workbook.');
    size += data.readUInt32LE(offset + 24);
    if (size > 64 * 1024 * 1024)
      invalid('The expanded workbook exceeds 64 MiB. Export the network sheet as CSV.');
    const nameLength = data.readUInt16LE(offset + 28);
    const extraLength = data.readUInt16LE(offset + 30);
    const commentLength = data.readUInt16LE(offset + 32);
    offset += 46 + nameLength + extraLength + commentLength;
  }
}

function parseSpreadsheet(data, graph, options, isExcel) {
  if (isExcel) checkWorkbookSize(data);
  let workbook;
  try {
    const settings = {
      sheetRows: MAX_NODES + 2,
      raw: true,
      cellHTML: false,
      cellText: false,
      sheetStubs: true,
    };
    if (isExcel) {
      workbook = XLSX.read(data, { ...settings, type: 'buffer' });
    } else {
      // Keep a leading tab. It denotes an empty top-left cell in a TSV.
      const text = data
        .toString('utf8')
        .replace(/^\uFEFF?[\r\n]*/, '')
        .trimEnd();
      const delimiter = text.split(/[\r\n]/, 1)[0].includes('\t') ? '\t' : ',';
      workbook = XLSX.read(text, { ...settings, type: 'string', FS: delimiter });
    }
  } catch {
    invalid('Could not read the spreadsheet. Check the file format and remove any password protection.');
  }

  let sheet = workbook.SheetNames[0];
  if (isExcel) {
    const names = workbook.SheetNames;
    const recognized = names.filter((n) => NETWORK_SHEETS.includes(n.toLowerCase()));
    graph.meta.sheets = recognized.length ? recognized : names.filter((n) => workbook.Sheets[n]?.['!ref']);
    if (options.sheet) {
      if (!names.includes(options.sheet)) invalid('Worksheet "' + options.sheet + '" was not found.');
      sheet = options.sheet;
      if (!graph.meta.sheets.includes(sheet)) graph.meta.sheets.push(sheet);
    } else {
      sheet =
        NETWORK_SHEETS.map((key) => recognized.find((n) => n.toLowerCase() === key)).find(Boolean) ||
        graph.meta.sheets[0];
    }
    graph.meta.sheet = sheet;
  }
  parseMatrix(workbook.Sheets[sheet], graph, options.orientation);
}

function parseSIF(text, graph) {
  let index = 0;
  for (const [raw] of text.matchAll(/[^\r\n]*(?:\r\n?|\n|$)/g)) {
    index++;
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    // A tab-delimited SIF may use spaces inside a node ID.
    const fields = line.split(line.includes('\t') ? '\t' : /\s+/, MAX_NODES + 4).map((s) => s.trim());
    const where = 'SIF line ' + index;
    if (fields.length > MAX_NODES + 3) invalid('Too many targets at ' + where + '.');
    const source = name(fields[0], where);
    graph.addNode(source);
    if (fields.length === 1) continue; // isolated node
    if (!fields[1] || fields.length < 3) invalid('Expected source, interaction and target at ' + where + '.');

    const relation = fields[1];
    const targets = fields.slice(2);
    let value = null;
    let interaction = relation;
    if (DECIMAL.test(relation)) {
      // GRNsight writes the signed value in the interaction column.
      value = weight(relation, where);
      interaction = null;
    } else if (/^(?:[+-]?Infinity|NaN)$/i.test(relation)) {
      invalid('Invalid weight at ' + where + '.');
    } else if (
      targets.length === 2 &&
      (DECIMAL.test(targets[1]) || interactionType(relation) !== 'unknown')
    ) {
      value = weight(targets.pop(), where);
    }
    for (const field of targets) {
      const target = name(field, where);
      graph.addNode(target);
      graph.addEdge(source, target, value, interaction);
    }
  }
}

async function parseGraphML(text, graph) {
  if (/<!DOCTYPE/i.test(text)) invalid('GraphML files with a DOCTYPE are unsupported.');
  let root;
  try {
    const xml = await xml2js.parseStringPromise(text, { tagNameProcessors: [xml2js.processors.stripPrefix] });
    root = xml?.graphml;
  } catch {
    invalid('Invalid GraphML. Check the XML syntax.');
  }
  if (!root?.graph?.length) invalid('Invalid GraphML. A graphml element containing a graph is required.');
  if (root.graph.length !== 1) invalid('Import one GraphML graph at a time.');
  const network = root.graph[0];
  const keys = new Map();
  const defaults = new Map();
  for (const key of root.key || []) {
    const id = key.$?.id;
    if (!id) continue;
    const keyName = String(key.$['attr.name'] || id).toLowerCase();
    keys.set(id, keyName);
    if (key.default && ['edge', 'all', undefined].includes(key.$.for)) defaults.set(keyName, key.default[0]);
  }
  function property(item, names, fallbacks) {
    // A data key like "d2" maps to its declared attr.name. Direct keys
    // such as "weight" are also common in files without declarations.
    for (const value of item.data || []) {
      const key = value.$?.key;
      if (names.includes(keys.get(key) || key?.toLowerCase())) return value._ ?? '';
    }
    for (const key of names) {
      if (item.$?.[key] != null) return item.$[key];
    }
    for (const key of names) {
      if (fallbacks?.has(key)) return fallbacks.get(key);
    }
    return null;
  }

  for (const item of network.node || []) {
    const id = name(item.$?.id, 'GraphML node ID');
    if (graph.nodes.has(id)) invalid('Duplicate GraphML node ID "' + id + '".');
    const label = property(item, ['label', 'name']);
    graph.addNode(id, label?.trim() ? name(label, 'GraphML node label') : id);
  }
  for (const item of network.edge || []) {
    const source = name(item.$?.source, 'GraphML edge source');
    const target = name(item.$?.target, 'GraphML edge target');
    const raw = property(item, ['weight', 'strength'], defaults);
    const value = raw == null ? null : weight(raw, source + ' → ' + target);
    graph.addEdge(source, target, value, property(item, ['type', 'interaction', 'sign'], defaults));
  }
  if (network.$?.edgedefault === 'undirected' || network.edge?.some((e) => e.$?.directed === 'false')) {
    graph.meta.warnings.push('Undirected connections use the source and target order in the GraphML file.');
  }
}

class NetworkParser {
  async parse(file, extension, options = {}) {
    const settings = { ...options };
    settings.orientation ??= 'auto';
    settings.mode ??= 'auto';
    if (!['auto', 'columns', 'rows'].includes(settings.orientation))
      invalid('Orientation must be auto, rows or columns.');
    if (!['auto', 'weighted', 'unweighted'].includes(settings.mode))
      invalid('Mode must be auto, weighted or unweighted.');
    const type = String(extension).toLowerCase();
    const excel = type === '.xlsx' || type === '.xls';
    if (settings.sheet && !excel) invalid('Only Excel files can select a worksheet.');

    if (!Buffer.isBuffer(file)) {
      settings.name ||= path.basename(file);
      if ((await fs.stat(file)).size > MAX_BYTES) invalid('Files must be 10 MiB or smaller.');
    }
    const data = Buffer.isBuffer(file) ? file : await fs.readFile(file);
    if (data.length > MAX_BYTES) invalid('Files must be 10 MiB or smaller.');
    if (!data.length) invalid('The selected file is empty.');

    const graph = new Network(settings);
    switch (type) {
      case '.xlsx':
      case '.xls':
      case '.csv':
      case '.tsv':
        parseSpreadsheet(data, graph, settings, excel);
        break;
      case '.sif':
        parseSIF(data.toString('utf8'), graph);
        break;
      case '.xml':
      case '.graphml':
        await parseGraphML(data.toString('utf8'), graph);
        break;
      default:
        invalid('Unsupported file type. Choose Excel, CSV, TSV, SIF or GraphML.');
    }
    return graph.finish();
  }

  parseExcel(file, options) {
    return this.parse(file, '.xlsx', options);
  }
  parseCSV(file, options) {
    return this.parse(file, '.csv', options);
  }
  parseSIF(file, options) {
    return this.parse(file, '.sif', options);
  }
  parseGraphML(file, options) {
    return this.parse(file, '.graphml', options);
  }
}

module.exports = new NetworkParser();
