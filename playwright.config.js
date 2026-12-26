const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: './e2e',
  timeout: 20000,
  expect: { timeout: 4000 },
  use: { baseURL: 'http://127.0.0.1:38193', viewport: { width: 1366, height: 820 } },
  webServer: {
    command: 'node server/index.js',
    env: { PORT: '38193', OPENAI_API_KEY: '' },
    url: 'http://127.0.0.1:38193/api/config',
    reuseExistingServer: false,
  },
});
