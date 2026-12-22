import { expect, type Locator } from '@playwright/test';
import { test, waitForOps, waitForWelcomeDialog } from './fixtures/ops';

const SYNTHETIC_TOKEN = 'a1-synthetic-token-not-a-secret';
const SYNTHETIC_PORT = 4319;
const ENDPOINT = `http://localhost:${SYNTHETIC_PORT}/mcp`;
const MASK = '••••••••••••••••';

type CopyLogWindow = Window & {
  __opsA1Copied?: string[];
  __opsA1RejectNextCopy?: boolean;
};

function copyInSection(dialog: Locator, heading: RegExp) {
  return dialog.getByText(heading, { exact: true }).locator('..').getByRole('button', { name: /^(Copy|Kopiëren)$/ });
}

test('AI-verbindingsgegevens maskeren de UI maar kopiëren elke bruikbare echte waarde', async ({ page, ops: _ops }) => {
  await page.addInitScript(({ token, port }) => {
    localStorage.setItem('ops-mcpToken', token);
    localStorage.setItem('ops-mcpPort', JSON.stringify(port));

    const copied: string[] = [];
    Object.defineProperty(window, '__opsA1RejectNextCopy', { configurable: true, writable: true, value: false });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: (value: string) => {
          const testWindow = window as CopyLogWindow;
          if (testWindow.__opsA1RejectNextCopy) {
            testWindow.__opsA1RejectNextCopy = false;
            return Promise.reject(new Error('synthetische klembordfout'));
          }
          copied.push(value);
          return Promise.resolve();
        },
      },
    });
    Object.defineProperty(window, '__opsA1Copied', { configurable: true, value: copied });
  }, { token: SYNTHETIC_TOKEN, port: SYNTHETIC_PORT });
  await page.reload();
  await waitForOps(page);
  // Eerst het welkomstvenster laten komen, dan pas verbergen (zie `waitForWelcomeDialog`).
  await waitForWelcomeDialog(page);

  await page.evaluate(() => {
    window.__OPS__!.store.getState().setUI({
      aiMode: true,
      activeRibbonTab: 'ai',
      ribbonCompact: false,
      showWelcomeDialog: false,
      showTourOverlay: false,
    });
  });

  const tokenControl = page.locator('input[type="password"]').locator('..');
  await expect(tokenControl).toBeVisible();
  await page.evaluate(() => {
    (window as CopyLogWindow).__opsA1RejectNextCopy = true;
    document.execCommand = () => false;
  });
  await tokenControl.getByRole('button', { name: /^(Copy|Kopiëren)$/ }).click();
  const copyFailed = page.locator('.ops-toast.toast-error', { hasText: /Copying did not work|Kopiëren lukte niet/ });
  await expect(copyFailed).toBeVisible();
  await copyFailed.locator('[data-ops-toast-close]').click();
  await expect(tokenControl.locator('svg[data-icon="status.success"]')).toHaveCount(0);
  await tokenControl.getByRole('button', { name: /^(Copy|Kopiëren)$/ }).click();

  await page.getByRole('button', { name: /^(Connect|Verbinden)$/ }).click();
  const dialog = page.locator('[data-ops-ai-connection-dialog]');
  await expect(dialog).toBeVisible();
  await expect(dialog).not.toContainText(SYNTHETIC_TOKEN);
  const client = dialog.getByRole('combobox', { name: /^MCP[ -]client$/ });
  const chooseClient = async (name: string) => {
    await client.click();
    await dialog.getByRole('option', { name, exact: true }).click();
    await expect(client).toHaveText(name);
  };
  await expect(dialog.getByRole('button', { name: /^(Copy prompt|Prompt kopiëren)$/ })).toBeVisible();
  await expect(client).toBeHidden();
  await dialog.locator('summary').click();
  const template = dialog.locator('details pre');
  const command = '/home/example/Node 22/bin/node';
  const bundle = '/home/example/MCP server';
  const root = '/home/example/Planning "as built"';
  await dialog.getByPlaceholder('<NODE>').fill(command);
  await dialog.getByPlaceholder('<MCP_DIR>').fill(bundle);
  await dialog.getByPlaceholder('<WORK_DIR>').fill(root);
  const server = { command, args: [`${bundle}/server/index.mjs`], env: { OPS_MCP_ROOT: root } };
  for (const name of ['MCP (stdio)', 'Cursor', 'Windsurf', 'GitHub Copilot (VS Code)', 'Codex', 'Claude Code']) {
    await chooseClient(name);
    const config = await template.innerText();
    expect(config).toContain(command);
    if (name === 'Codex') expect(config).toContain(`env = { OPS_MCP_ROOT = ${JSON.stringify(root)} }`);
    else if (name === 'Claude Code') expect(config).toContain('claude mcp add open-planner-studio');
    else if (name === 'MCP (stdio)') expect(JSON.parse(config)).toEqual(server);
    else if (name === 'GitHub Copilot (VS Code)') expect(JSON.parse(config).servers['open-planner-studio']).toEqual({ type: 'stdio', ...server });
    else expect(JSON.parse(config).mcpServers['open-planner-studio']).toEqual(server);
    await expect(dialog).not.toContainText(SYNTHETIC_TOKEN);
  }
  await chooseClient('Claude Desktop');
  await expect(dialog.locator('details')).toContainText('.mcpb');
  await chooseClient('MCP (Streamable HTTP)');
  await expect(dialog).toContainText(MASK);

  await copyInSection(dialog, /^(Endpoint)$/).click();
  await copyInSection(dialog, /^(Authentication|Authenticatie)$/).click();
  await copyInSection(dialog, /^(Configuration snippet|Configuratiefragment)$/).click();
  await copyInSection(dialog, /^(Connection prompt|Koppelprompt)$/).click();

  const copied = await page.evaluate(() => (window as CopyLogWindow).__opsA1Copied);
  expect(copied).toHaveLength(5);
  expect(copied![0]).toBe(SYNTHETIC_TOKEN);
  expect(copied![1]).toBe(ENDPOINT);
  expect(copied![2]).toBe(`Authorization: Bearer ${SYNTHETIC_TOKEN}`);
  expect(copied![2]).not.toContain(MASK);
  expect(copied![3]).toBe(JSON.stringify({
    mcpServers: {
      'open-planner-studio': {
        type: 'http',
        url: ENDPOINT,
        headers: { Authorization: `Bearer ${SYNTHETIC_TOKEN}` },
      },
    },
  }, null, 2));
  expect(copied![3]).not.toContain(MASK);
  expect(copied![4]).toContain(`Authorization: Bearer ${SYNTHETIC_TOKEN}`);
  expect(copied![4]).toContain(ENDPOINT);
  expect(copied![4]).toMatch(/\b2 tools\b[^.]*\bplanner_command_/);
  expect(copied![4]).toContain('guide.get');
  expect(copied![4]).not.toContain(MASK);

  await dialog.getByRole('button', { name: /^(Close|Sluiten)$/ }).last().click();
  for (const compact of [false, true]) {
    await page.evaluate(compact => window.__OPS__!.store.getState().setUI({ ribbonCompact: compact }), compact);
    if (compact) await page.getByRole('button', { name: /^(Connect|Verbinden)$/ }).click();
    const port = page.getByRole('spinbutton', { name: /^(Port|Poort)$/ });
    for (const serverState of ['port-busy', 'error'] as const) {
      await page.evaluate(state => window.__OPS__!.store.getState().setAiServerStatus({ state, port: 4319 }), serverState);
      await expect(port).toBeEnabled();
      const chosen = String((compact ? 4322 : 4320) + (serverState === 'error' ? 1 : 0));
      await port.fill(chosen);
      await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().ui.aiServerStatus))
        .toEqual({ state: 'off', port: Number(chosen) });
      expect(await page.evaluate(() => JSON.parse(localStorage.getItem('ops-mcpPort')!))).toBe(Number(chosen));
    }
    await page.evaluate(() => window.__OPS__!.store.getState().setAiServerStatus({ state: 'live', port: 4321 }));
    await expect(port).toBeDisabled();
    await page.evaluate(() => window.__OPS__!.store.getState().setAiServerStatus({ state: 'off', port: 4321 }));
    await expect(port).toBeEnabled();
    if (compact) await page.keyboard.press('Escape');
  }

  await page.evaluate(() => window.__OPS__!.store.getState().setUI({ ribbonCompact: false }));
  await page.getByRole('button', { name: /^(Connect|Verbinden)$/ }).click();
  await expect(dialog).toBeVisible();
  const setup = dialog.locator('[data-ops-ai-setup-prompt]');
  const setupText = await setup.locator('[data-help-prompt] pre').textContent();
  expect(setupText).toContain('open-planner-studio-mcp-');
  expect(setupText).toContain('guide.get');
  expect(setupText).not.toContain(SYNTHETIC_TOKEN);
  await setup.getByRole('button', { name: /^(Copy prompt|Prompt kopiëren)$/ }).click();
  await expect(setup.getByRole('status')).toHaveText(/^(Copied|Gekopieerd)\./);
  const afterDialog = await page.evaluate(() => (window as CopyLogWindow).__opsA1Copied!.slice());
  expect(afterDialog[afterDialog.length - 1]).toBe(setupText);

  // De ?-knop van het venster opent het artikel; Help toont en kopieert precies dezelfde prompt.
  await dialog.locator('[data-ops-help-button="howto-ai-assistent-koppelen"]').click();
  await expect(dialog).toHaveCount(0);
  const article = page.locator('.help-article-body');
  await expect(article).toHaveAttribute('data-help-current', 'howto-ai-assistent-koppelen');
  const helpPrompt = article.locator('[data-help-prompt]');
  expect(await helpPrompt.locator('pre').textContent()).toBe(setupText);
  await helpPrompt.getByRole('button', { name: /^(Copy prompt|Prompt kopiëren)$/ }).click();
  await expect(helpPrompt.getByRole('status')).toHaveText(/^(Copied|Gekopieerd)\./);
  const afterHelp = await page.evaluate(() => (window as CopyLogWindow).__opsA1Copied!.slice());
  expect(afterHelp).toHaveLength(afterDialog.length + 1);
  expect(afterHelp[afterHelp.length - 1]).toBe(setupText);
});
