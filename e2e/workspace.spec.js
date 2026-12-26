const { test, expect } = require('@playwright/test');
const fs = require('node:fs/promises');
const path = require('node:path');

const nav = (page, view) => page.locator('nav [data-view="' + view + '"]').click();
const graph = '#networkGraph';
const selected = '#networkGraph .edge[opacity="1"]';
const node = (page, id, host = graph) => page.locator(host + ' .node[aria-label="Inspect ' + id + '"]');
const center = (marker) =>
  marker.evaluate((el) => {
    const { e: x, f: y } = el.getScreenCTM();
    return { x, y };
  });
async function dragAndHold(page, marker, dx, dy) {
  const { x, y } = await center(marker);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 8 });
}
async function expectVisibleMovement(marker, start) {
  await expect
    .poll(async () => {
      const { x, y } = await center(marker);
      return Math.hypot(x - start.x, y - start.y);
    })
    .toBeGreaterThan(3);
}
const upload = async (page, file) => {
  await page.locator('#import').click();
  await page.locator('#fileInput').setInputFiles(file);
  await page.locator('#uploadForm .primary').click();
};

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (err) => {
    throw err;
  });
  await page.goto('/');
  await expect(page.locator(graph + ' .node')).toHaveCount(21);
});

test('opens the weighted network, inspects and filters links, zooms and resets', async ({ page }) => {
  await expect(page.locator(graph + ' .edge')).toHaveCount(31);
  await expect(page.locator('#primarySource select')).toHaveValue('network_optimized_weights');
  await expect(page.locator(graph + ' path[d*="C"]:not(.hit)')).toHaveCount(4);
  await node(page, 'RAP1').click();
  await expect(page.locator('#overview h2')).toHaveText('RAP1');
  await page.locator('.linkrow').filter({ hasText: 'RAP1 → HSF1' }).click();
  await expect(page.locator('#overview .weight')).toContainText('-1.232');
  await page.locator('#clearFocus').click();
  await page.locator('#filters summary').click();
  await page.locator('#types [value="activation"]').uncheck();
  await expect(page.locator('#graphStatus')).toHaveText('19 of 31 links visible');
  await page.locator('#clearFilters').click();
  await page.keyboard.press('Escape');
  await page.locator('[data-zoom=in]').click();
  await expect(page.locator('#scale')).toHaveText('125%');
  await page.locator('#canvas [data-zoom=fit]').click();
  await expect(page.locator('#scale')).toHaveText('100%');
  await page.locator('#search').fill('rap1');
  await page.locator('#search').press('Enter');
  await expect(page.locator('#overview h2')).toHaveText('RAP1');
});

test('clicking a node inspects it without starting a layout simulation', async ({ page }) => {
  const positions = () =>
    page
      .locator(graph + ' .node')
      .evaluateAll((markers) => markers.map((el) => el.getAttribute('transform')));
  const initial = await positions();
  await node(page, 'RAP1').click();
  await expect(page.locator('#overview h2')).toHaveText('RAP1');
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  );
  expect(await positions()).toEqual(initial);
});

test('dragging RAP1 moves connected genes before release', async ({ page }) => {
  const neighbors = [node(page, 'RPH1'), node(page, 'AFT1')];
  const starts = await Promise.all(neighbors.map(center));
  const root = page.locator(graph + ' svg > g');
  const frame = await root.getAttribute('transform');
  await dragAndHold(page, node(page, 'RAP1'), 90, 65);
  try {
    await Promise.all(neighbors.map((marker, i) => expectVisibleMovement(marker, starts[i])));
    // A pan would move the genes on screen without changing the network layout.
    await expect(root).toHaveAttribute('transform', frame);
  } finally {
    await page.mouse.up();
  }
});

test('a zoomed drag pushes an unconnected node out of the way on an imported graph', async ({ page }) => {
  await upload(page, {
    name: 'pairs.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(',A,B,C,D\nA,0,1,0,0\nB,0,0,0,0\nC,0,0,0,1\nD,0,0,0,0'),
  });
  await expect(page.locator(graph + ' .node')).toHaveCount(4);
  await page.locator('#canvas [data-zoom=out]').click();
  const dragged = node(page, 'A');
  const other = node(page, 'C');
  const from = await center(dragged);
  const to = await center(other);
  const diameter = (await other.boundingBox()).width;
  await dragAndHold(page, dragged, to.x - from.x, to.y - from.y);
  try {
    await expect
      .poll(async () => {
        const { x, y } = await center(dragged);
        return Math.hypot(x - to.x, y - to.y);
      })
      .toBeLessThan(2);
    await expect
      .poll(async () => {
        const { x, y } = await center(other);
        return Math.hypot(x - to.x, y - to.y);
      })
      .toBeGreaterThan(diameter);
  } finally {
    await page.mouse.up();
  }
});

test('D3 drag and force layout controls change node positions', async ({ page }) => {
  const position = () => node(page, 'RAP1').getAttribute('transform');
  const initial = await position();
  await dragAndHold(page, node(page, 'RAP1'), 52, 8);
  await page.mouse.up();
  await expect.poll(position).not.toBe(initial);
  await page.locator('#layout summary').click();
  async function setSlider(slider, key, expected) {
    // Dragged positions may already be fractional. Wait for the debounced
    // worker and the replacement SVG before reading the new layout.
    const worker = page.waitForEvent('worker', (w) => w.url().endsWith('/layout-worker.js'));
    await slider.press(key);
    await expect(slider).toHaveValue(expected);
    await worker;
    await expect(page.locator(graph + ' .node')).toHaveCount(21);
  }
  const strength = page.locator('#strength');
  const gravity = page.locator('#gravity');
  await setSlider(strength, 'Home', '5');
  const low = await position();
  await setSlider(strength, 'End', '100');
  const high = await position();
  expect(high).not.toBe(low);
  await expect(gravity).toHaveValue('40');
  await setSlider(gravity, 'End', await gravity.getAttribute('max'));
  expect(await position()).not.toBe(high);
  await page.locator('#resetLayout').click();
  await expect(gravity).toHaveValue('40');
  await expect(strength).toHaveValue('60');
  await expect.poll(position).toBe(initial);
});

test('compares sheets, highlights the two sign flips, synchronizes zoom, swaps A/B', async ({ page }) => {
  await nav(page, 'compare');
  await expect(page.locator('#changeSummary')).toContainText('31 of 31');
  await page.locator('[data-change=sign]').click();
  const rows = page.locator('#diffTable tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('ABF1 → FHL1');
  await expect(rows.last()).toContainText('HSF1 → REB1');
  await rows.first().click();
  await expect(page.locator('#beforeGraph .edge[opacity="1"]')).toHaveCount(1);
  await expect(page.locator('#afterGraph .edge[opacity="1"]')).toHaveCount(1);
  const transform = (side) => page.locator('#' + side + 'Graph svg > g').getAttribute('transform');
  const first = await transform('before');
  await page.locator('#beforeGraph').hover();
  await page.mouse.wheel(0, -200);
  await expect.poll(() => transform('before')).not.toBe(first);
  expect(await transform('after')).toBe(await transform('before'));
  await page.locator('#swap').click();
  await expect(page.locator('#afterSource select')).toHaveValue('network_weights');
  await page.locator('#beforeSource select').selectOption('network');
  await expect(page.locator('[data-change=unknown]')).toContainText('31');
});

test('queries, filters and sorts analytics and highlights a shortest path', async ({ page }) => {
  await nav(page, 'analytics');
  const table = page.locator('.ranking tbody tr');
  await expect(table.first()).toContainText('YAP6');
  await page.getByLabel('Sort by Out-degree').click();
  await expect(table.first()).toContainText('RAP1');
  await page.getByLabel('Search node rankings').fill('REB1');
  await expect(table).toHaveCount(1);
  await page.locator('.paths select').first().selectOption('RAP1');
  await page.locator('.paths select').last().selectOption('REB1');
  await page.getByText('Show path', { exact: false }).first().click();
  await expect(page.locator('.focusNote')).toContainText('HSF1');
  await expect(page.locator(selected)).toHaveCount(2);
});

test('questions run locally, highlight loops and navigate to changes', async ({ page }) => {
  await page.locator('#askTab').click();
  await expect(page.locator('#aiControls')).toBeHidden();
  await page.locator('#prompts button').filter({ hasText: 'Show self-loops' }).click();
  await expect(page.locator('.answer')).toContainText('4 self-loops');
  await expect(page.locator(selected)).toHaveCount(4);
  await page.locator('textarea').fill('What changed sign?');
  await page.locator('textarea').press('Enter');
  await expect(page.locator('.answer').last()).toContainText('2 links');
  await page.locator('[data-compare]').click();
  await expect(page.locator('#diffTable tbody tr')).toHaveCount(2);
});

test('optional interpretation is opt-in and falls back on failure', async ({ page }) => {
  await page.route('**/api/config', (r) => r.fulfill({ json: { aiAvailable: true } }));
  let requests = 0;
  await page.route('**/api/interpret', (r) => {
    requests++;
    expect(Object.keys(r.request().postDataJSON())).toEqual(['question']);
    return requests === 1
      ? r.fulfill({ json: { query: { intent: 'loops', source: null, target: null } } })
      : r.fulfill({ status: 502, json: {} });
  });
  await page.reload();
  await page.locator('#askTab').click();
  await page.locator('#aiMode').check();
  await page.locator('textarea').fill('Find self connections');
  await page.locator('textarea').press('Enter');
  await expect(page.locator('.answer')).toContainText('4 self-loops');
  await page.locator('textarea').fill('Which nodes have the most links?');
  await page.locator('textarea').press('Enter');
  await expect(page.locator('.answer').last()).toContainText('YAP6');
  await expect(page.locator('.answer').last()).toContainText('local');
  expect(requests).toBe(2);
});

test('invalid data is recoverable, workbook import and local snapshot restore work', async ({ page }) => {
  await upload(page, { name: 'bad.csv', mimeType: 'text/csv', buffer: Buffer.from(',Z\nZ,broken') });
  await expect(page.locator('#uploadError')).not.toBeEmpty();
  await page
    .locator('#fileInput')
    .setInputFiles(path.join('inputs', '15-genes_28-edges_db5_Dahlquist-data_estimation_output.xlsx'));
  await page.locator('#uploadForm .primary').click();
  await expect(page.locator('#networkGraph .node')).toHaveCount(15);
  await page.locator('#saved').click();
  await page.locator('#saveForm input').fill('My snapshot');
  await page.locator('#saveForm button').click();
  await page.reload();
  await expect(page.locator('#networkGraph .node')).toHaveCount(21);
  await page.locator('#saved').click();
  await page.getByText('My snapshot', { exact: true }).click();
  await expect(page.locator('#networkGraph .node')).toHaveCount(15);
  await nav(page, 'compare');
  await expect(page.locator('[data-change=sign]')).toContainText('16');
});

test('exports a standalone SVG, comparison CSV and a printable report', async ({ page }) => {
  async function getFile(kind) {
    await page.locator('#exportMenu summary').click();
    const download = page.waitForEvent('download');
    await page.locator('#exportMenu [data-export=' + kind + ']').click();
    return fs.readFile(await (await download).path(), 'utf8');
  }
  const svg = await getFile('svg');
  expect(svg).toContain('RAP1');
  expect(svg).toContain('marker-end');
  expect(svg).not.toContain('class="hit"');
  const csv = await getFile('diff');
  expect(csv.split('\n').filter((line) => line.includes('"sign"'))).toHaveLength(2);
  await page.evaluate(() => (window.print = () => document.body.setAttribute('data-printed', 'yes')));
  await page.locator('#exportMenu summary').click();
  await page.locator('[data-export=report]').click();
  await expect(page.locator('body')).toHaveAttribute('data-printed', 'yes');
  await expect(page.locator('#printReport')).toContainText('2 sign changes');
});

test('small screens keep navigation and graph controls in view', async ({ page }) => {
  for (const width of [360, 390, 820, 960]) {
    await page.setViewportSize({ width, height: 820 });
    for (const view of ['explore', 'compare', 'analytics']) {
      await nav(page, view);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
  }
});

test('exports real SVG bounds from the comparison and analytics tabs', async ({ page }) => {
  for (const view of ['compare', 'analytics']) {
    await nav(page, view);
    const download = page.waitForEvent('download');
    await page.locator('#exportMenu summary').click();
    await page.locator('[data-export=svg]').click();
    const svg = await fs.readFile(await (await download).path(), 'utf8');
    const [, box] = svg.match(/<svg[^>]*viewBox="([^"]+)"/);
    const [, , width, height] = box.split(' ').map(Number);
    expect(width).toBeGreaterThan(1000);
    expect(height).toBeGreaterThan(500);
  }
});

test('a completed assistant question stays in its tab', async ({ page }) => {
  await page.route('**/api/config', (r) => r.fulfill({ json: { aiAvailable: true } }));
  let respond;
  const received = new Promise((resolve) => {
    respond = resolve;
  });
  await page.route('**/api/interpret', (r) => respond(r));
  await page.reload();
  await page.locator('#askTab').click();
  await page.locator('#aiMode').check();
  await page.locator('textarea').fill('Show loops');
  await page.locator('textarea').press('Enter');
  const request = await received;
  await nav(page, 'analytics');
  await request.fulfill({ json: { query: { intent: 'loops', source: null, target: null } } });
  await expect(page.locator('.answer')).toContainText('4 self-loops');
  await expect(page.locator('#analytics')).toBeVisible();
});

test('search reveals filtered-out nodes', async ({ page }) => {
  await page.locator('#filters summary').click();
  await page.locator('#minWeight').fill('2');
  await page.locator('#hideIsolated').check();
  await expect(node(page, 'RAP1')).toBeHidden();
  await page.locator('#search').fill('RAP1');
  await page.locator('#search').press('Enter');
  await expect(node(page, 'RAP1')).toBeVisible();
  await expect(page.locator('#overview h2')).toHaveText('RAP1');
});

test('keeps a custom baseline when switching the active worksheet', async ({ page }) => {
  await nav(page, 'compare');
  await page.locator('#beforeSource .choose').click();
  await page
    .locator('#fileInput')
    .setInputFiles({ name: 'mine.csv', mimeType: 'text/csv', buffer: Buffer.from(',A,B\nA,0,-1\nB,1,0') });
  await page.locator('#uploadForm .primary').click();
  await expect(page.locator('#beforeSource')).toContainText('mine.csv');
  await nav(page, 'explore');
  await page.locator('#primarySource select').selectOption('network_weights');
  await expect(page.locator('#primarySource select')).toBeEnabled();
  await nav(page, 'compare');
  await expect(page.locator('#beforeSource')).toContainText('mine.csv');
  await expect(page.locator('#afterSource select')).toHaveValue('network_weights');
});

test('dragging in Compare persists on both sides of a saved workspace', async ({ page }) => {
  await nav(page, 'compare');
  const marker = node(page, 'RAP1', '#beforeGraph');
  const neighbor = node(page, 'RPH1', '#beforeGraph');
  const start = await center(neighbor);
  const initial = await marker.getAttribute('transform');
  await dragAndHold(page, marker, 40, 40);
  try {
    await expectVisibleMovement(neighbor, start);
    // Read both panels in the same animation frame while forces are active.
    const transforms = await page
      .locator('#compare .graph .node[aria-label="Inspect RPH1"]')
      .evaluateAll((markers) => markers.map((el) => el.getAttribute('transform')));
    expect(transforms).toHaveLength(2);
    expect(transforms[1]).toBe(transforms[0]);
  } finally {
    await page.mouse.up();
  }
  const changed = await marker.getAttribute('transform');
  expect(changed).not.toBe(initial);
  await page.locator('#saved').click();
  await page.locator('#saveForm input').fill('Changed layout');
  await page.locator('#saveForm button').click();
  await page.reload();
  await expect(page.locator('#networkGraph .node')).toHaveCount(21);
  await page.locator('#saved').click();
  await page.getByText('Changed layout', { exact: true }).click();
  await expect(marker).toHaveAttribute('transform', changed);
  await expect(page.locator('#afterGraph .node[aria-label="Inspect RAP1"]')).toHaveAttribute(
    'transform',
    changed
  );
});
