export const $ = (selector) => document.querySelector(selector);
export const $$ = (selector) => Array.from(document.querySelectorAll(selector));
export const esc = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]
  );
export const icon = (name) => '<i data-lucide="' + name + '"></i>';
export const icons = () => lucide.createIcons({ attrs: { 'aria-hidden': 'true' } });
export const signed = (value) =>
  value == null ? '—' : (value > 0 ? '+' : '') + Number(value.toPrecision(4));
export const edgeLabel = { activation: 'Activation', repression: 'Repression', unknown: 'Unspecified' };
export function keyLabel(kind) {
  const mark = kind === 'repression' ? 'M23 1v12' : 'M16 2l8 5-8 5z';
  return (
    '<svg class="key ' +
    kind +
    '" viewBox="0 0 26 14" aria-hidden="true"><path d="M0 7h22"/><path d="' +
    mark +
    '"/></svg>' +
    edgeLabel[kind]
  );
}
export const titleCase = (sheet) =>
  ({
    network: 'Network',
    network_weights: 'Initial weights',
    network_optimized_weights: 'Optimized weights',
  })[sheet] || sheet;

export function closeMenus(except) {
  $$('details[open]').forEach((details) => {
    if (details !== except) details.open = false;
  });
}
export function notify(message, error = false) {
  const popup = $('#toast');
  popup.textContent = message;
  popup.classList.toggle('error', error);
  popup.hidden = false;
  clearTimeout(notify.timer);
  notify.timer = setTimeout(() => (popup.hidden = true), error ? 7000 : 3200);
}
export const samples = {
  schade: 'Schade network',
  dahlquist: 'Dahlquist network',
  proteins: 'Protein interactions',
  demo: 'Five-gene demo',
};
export function sourceName(source) {
  const sheet = source.graph.meta.sheet;
  return source.name + (sheet ? ' · ' + titleCase(sheet) : '');
}

async function request(source, options) {
  let response;
  if (source.file) {
    const form = new FormData();
    form.append('networkFile', source.file);
    Object.entries(options).forEach(([k, v]) => form.append(k, v));
    response = await fetch('/api/upload', { method: 'POST', body: form });
  } else {
    const query = new URLSearchParams({ dataset: source.dataset, ...options });
    response = await fetch('/api/sample?' + query);
  }
  const result = await response.json();
  if (!result.success) throw new Error(result.error || 'Unable to load this network.');
  return result.data;
}

export async function loadSource({ dataset, file, name, options = {} }) {
  const info = { dataset, file, name: name || (file ? file.name : samples[dataset]), options };
  const graph = await request(info, options);
  return { ...info, graph };
}
export async function otherSheet(source) {
  const { sheet, sheets } = source.graph.meta;
  const choice = ['network_weights', 'network_optimized_weights', ...sheets].find(
    (name) => sheets.includes(name) && name !== sheet
  );
  if (!choice || source.snapshot) return null;
  return loadSource({ ...source, options: { ...source.options, sheet: choice } });
}

export function sourceControl(host, source, side, compact = false) {
  const meta = source?.graph.meta;
  const workbook = meta && meta.sheets.length > 1 && !source.snapshot;
  const options = workbook
    ? meta.sheets
        .map(
          (s) =>
            '<option value="' +
            esc(s) +
            '" ' +
            (meta.sheet === s ? 'selected' : '') +
            '>' +
            esc(titleCase(s)) +
            '</option>'
        )
        .join('')
    : '';
  host.innerHTML =
    (compact ? '<span class="side">' + (side === 'before' ? 'A' : 'B') + '</span>' : '') +
    '<button class="choose" data-source="' +
    side +
    '"><span>' +
    esc(source?.name || 'Choose network') +
    '</span>' +
    icon('chevron-down') +
    '</button>' +
    (workbook
      ? '<label class="sheet">' +
        icon('sheet') +
        '<select data-sheet="' +
        side +
        '" aria-label="' +
        side +
        ' worksheet">' +
        options +
        '</select>' +
        icon('chevron-down') +
        '</label>'
      : meta?.sheet
        ? '<small>' + esc(titleCase(meta.sheet)) + '</small>'
        : '');
}

export function showModal(content) {
  closeMenus();
  $('#modalBody').innerHTML = content;
  icons();
  $('#modal').showModal();
}

export function importDialog(side, current, onLoad) {
  const options = Object.entries(samples)
    .map(
      ([key, name]) =>
        '<button data-sample="' + key + '">' + icon('network') + name + icon('chevron-right') + '</button>'
    )
    .join('');
  showModal(
    '<h2>Open a network</h2><p>' +
      esc(
        side === 'before' ? 'Choose the first network for comparison.' : 'Upload a file or explore a sample.'
      ) +
      '</p>' +
      '<form id="uploadForm"><label class="drop">' +
      icon('file-up') +
      '<strong>Choose a file or drop it here</strong><small>Excel, CSV, TSV, SIF or GraphML · Up to 10 MiB</small>' +
      '<input id="fileInput" type="file" required accept=".xlsx,.xls,.csv,.tsv,.sif,.graphml,.xml"></label>' +
      '<details class="importOptions"><summary>Import settings</summary>' +
      '<label class="field">Regulators in matrix<select name="orientation"><option value="auto">Detect from header, otherwise rows</option><option value="columns">Columns</option><option value="rows">Rows</option></select></label>' +
      '<label class="field">Weights<select name="mode"><option value="auto">Detect automatically</option><option value="weighted">Weighted</option><option value="unweighted">Unweighted</option></select></label>' +
      '</details><button class="btn primary">Import file</button></form>' +
      '<p id="uploadError" role="alert"></p><div class="kicker">Sample networks</div><div class="sampleList">' +
      (current?.file
        ? '<button data-reuse>' +
          icon('file-spreadsheet') +
          esc(current.name) +
          icon('chevron-right') +
          '</button>'
        : '') +
      options +
      '</div>'
  );
  const input = $('#fileInput'),
    form = $('#uploadForm');
  const update = () => {
    $('.drop strong').textContent = input.files[0]?.name || 'Choose a file or drop it here';
  };
  input.onchange = update;
  $('.drop').ondragover = (ev) => ev.preventDefault();
  $('.drop').ondrop = (ev) => {
    ev.preventDefault();
    input.files = ev.dataTransfer.files;
    update();
  };
  async function select(info) {
    const buttons = $$('#modalBody button');
    buttons.forEach((b) => (b.disabled = true));
    $('#uploadError').textContent = '';
    try {
      if (info.file?.size > 10 * 1024 * 1024) throw new Error('Choose a file smaller than 10 MiB.');
      const source = await loadSource(info);
      if (!form.isConnected || !$('#modal').open) return;
      await onLoad(source);
      $('#modal').close();
    } catch (e) {
      if (form.isConnected) $('#uploadError').textContent = e.message;
    } finally {
      buttons.forEach((b) => (b.disabled = false));
    }
  }
  form.onsubmit = (ev) => {
    ev.preventDefault();
    select({ file: input.files[0], options: Object.fromEntries(new FormData(form)) });
  };
  $$('[data-sample]').forEach((b) => (b.onclick = () => select({ dataset: b.dataset.sample })));
  if ($('[data-reuse]')) $('[data-reuse]').onclick = () => select(current);
}

// Save parsed data only on request. Browser storage never contains the uploaded workbook.
export function workspaceDialog(current, restore) {
  const key = 'grn.workspaces.v1';
  const read = () => JSON.parse(localStorage.getItem(key) || '[]');
  const write = (items) => localStorage.setItem(key, JSON.stringify(items));
  const items = read();
  function render() {
    showModal(
      '<h2>Saved workspaces</h2><p>Save this network, its comparison and layout in this browser. Imported files are saved as snapshots of the selected sheets.</p>' +
        '<form id="saveForm"><input required maxlength="80" aria-label="Workspace name" value="' +
        esc(current.name.slice(0, 80)) +
        '"><button class="btn primary">Save</button></form>' +
        '<div class="sampleList">' +
        items
          .map(
            (item, i) =>
              '<div class="between"><button data-load="' +
              i +
              '">' +
              icon('folder') +
              esc(item.name) +
              '</button>' +
              '<button class="remove" data-remove="' +
              i +
              '" aria-label="Remove ' +
              esc(item.name) +
              '">' +
              icon('trash-2') +
              '</button></div>'
          )
          .join('') +
        '</div>'
    );
    $('#saveForm').onsubmit = (ev) => {
      ev.preventDefault();
      const name = $('#saveForm input').value.trim();
      if (!name) return;
      const snap = (source) =>
        source && { ...source, file: undefined, snapshot: !!source.file || source.snapshot };
      try {
        write([{ ...current, name, before: snap(current.before), after: snap(current.after) }, ...items]);
        $('#modal').close();
        notify('Workspace saved in this browser.');
      } catch {
        notify('Browser storage is full or unavailable.', true);
      }
    };
    $$('[data-load]').forEach(
      (b) =>
        (b.onclick = () => {
          restore(items[b.dataset.load]);
          $('#modal').close();
        })
    );
    $$('[data-remove]').forEach(
      (b) =>
        (b.onclick = () => {
          const item = items[b.dataset.remove];
          if (!confirm('Remove “' + item.name + '” from this browser?')) return;
          items.splice(b.dataset.remove, 1);
          write(items);
          render();
        })
    );
  }
  render();
}
