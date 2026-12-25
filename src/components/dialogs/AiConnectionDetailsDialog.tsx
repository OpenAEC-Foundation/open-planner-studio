import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '@/components/icons';
import { Dialog, DialogHeader } from '@/components/common/Dialog';
import { Select } from '@/components/common/Select';
import { COMMAND_TOOLS } from '@/services/mcp/commandTools';
import { useCopyFeedback } from '@/hooks/useCopyFeedback';
import { AI_CONNECTION_HELP_ARTICLE_ID } from '@/state/helpArticles';
import { PromptBlock } from '@/components/common/PromptBlock';
import { loadHelpArticlePrompt } from '@/utils/helpArticlePrompt';

interface AiConnectionDetailsDialogProps {
  port: number;
  token: string;
  onClose: () => void;
}

const MASK = '••••••••••••••••';

const SERVER_KEY = 'open-planner-studio';

const CLIENTS = {
  stdio: 'MCP (stdio)',
  cursor: 'Cursor',
  windsurf: 'Windsurf',
  codex: 'Codex',
  copilot: 'GitHub Copilot (VS Code)',
  claudeCode: 'Claude Code',
  claudeDesktop: 'Claude Desktop',
  http: 'MCP (Streamable HTTP)',
};

type Client = keyof typeof CLIENTS;
const CLIENT_OPTIONS = Object.entries(CLIENTS).map(([value, label]) => ({ value, label }));

const emptyPaths = { node: '', bundle: '', root: '' };

function localSetup(client: Client, profile: string, paths: typeof emptyPaths) {
  const command = paths.node || '<NODE>';
  const script = `${(paths.bundle || '<MCP_DIR>').replace(/\/$/, '')}/server/index.mjs`;
  const root = paths.root.trim();
  const server = { command, args: [script], ...(root ? { env: { OPS_MCP_ROOT: root } } : {}) };
  const json = (config: object) => JSON.stringify(config, null, 2);
  switch (client) {
    case 'cursor':
    case 'windsurf':
      return {
        target: client === 'cursor' ? '~/.cursor/mcp.json' : '~/.codeium/windsurf/mcp_config.json',
        config: json({ mcpServers: { [SERVER_KEY]: server } }),
      };
    case 'copilot':
      return {
        target: profile,
        config: json({ servers: { [SERVER_KEY]: { type: 'stdio', ...server } } }),
      };
    case 'codex': {
      const toml = (path: string) => JSON.stringify(path).split('\x7f').join('\\u007f');
      return {
        target: '~/.codex/config.toml',
        config: `[mcp_servers.${SERVER_KEY}]
command = ${toml(command)}
args = [${toml(script)}]${root ? `
env = { OPS_MCP_ROOT = ${toml(root)} }` : ''}`,
      };
    }
    case 'claudeCode': {
      const windows = navigator.platform.startsWith('Win');
      const quote = (path: string) => windows
        ? `'${path.replace(/['\u2018-\u201b]/g, '$&$&')}'`
        : `'${path.replace(/'/g, "'\\''")}'`;
      return {
        target: windows ? 'Claude Code CLI · PowerShell' : 'Claude Code CLI · Bash',
        config: `claude mcp add ${SERVER_KEY} --scope user ${root ? `-e ${quote('OPS_MCP_ROOT=' + root)} ` : ''}-- ${quote(command)} ${quote(script)}`,
      };
    }
    case 'stdio':
      return { target: SERVER_KEY, config: json(server) };
    case 'claudeDesktop':
    case 'http':
      return null;
  }
}

function buildSnippet(endpoint: string, token: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        [SERVER_KEY]: {
          type: 'http',
          url: endpoint,
          headers: { Authorization: `Bearer ${token}` },
        },
      },
    },
    null,
    2,
  );
}

export function AiConnectionDetailsDialog({ port, token, onClose }: AiConnectionDetailsDialogProps) {
  const { t, i18n } = useTranslation('common');
  const [client, setClient] = useState<Client>('stdio');
  const [paths, setPaths] = useState(emptyPaths);
  const [showToken, setShowToken] = useState(false);
  const [setupPrompt, setSetupPrompt] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadHelpArticlePrompt(AI_CONNECTION_HELP_ARTICLE_ID, i18n.language)
      .then(text => { if (!cancelled) setSetupPrompt(text); })
      .catch(err => { console.error('[Verbindingsgegevens] setup-prompt uit Help laden mislukt:', err); });
    return () => { cancelled = true; };
  }, [i18n.language]);
  const { copiedKey: copied, failedKey, copy, resetCopied } = useCopyFeedback(1500);

  const local = localSetup(client, t('ai.mcpProfile'), paths);
  const pathInput = (key: keyof typeof paths, label: string, placeholder: string) => (
    <label className="flex flex-col gap-1">
      {label}
      <input className="input" dir="ltr" spellCheck={false} placeholder={placeholder} value={paths[key]}
        onChange={event => {
          setPaths({ ...paths, [key]: event.target.value });
          resetCopied();
        }} />
    </label>
  );
  const endpoint = `http://localhost:${port}/mcp`;
  const authReal = `Authorization: Bearer ${token}`;
  const authShown = `Authorization: Bearer ${showToken ? token : MASK}`;
  const snippetReal = buildSnippet(endpoint, token);
  const snippetShown = showToken ? snippetReal : buildSnippet(endpoint, MASK);

  const promptFor = (tok: string) => t('ai.connectPromptText', {
    name: SERVER_KEY,
    url: endpoint,
    token: tok,
    count: COMMAND_TOOLS.length,
    prefix: 'planner_command_',
  });
  const promptReal = promptFor(token);
  const promptShown = showToken ? promptReal : promptFor(MASK);

  const copyButton = (text: string, key: string) => (<>
    <button
      type="button"
      onClick={() => { void copy(text, key); }}
      title={t('ai.copy')}
      aria-label={t('ai.copy')}
      className="shrink-0 p-1 border border-border rounded-[8px] hover:bg-surface-hover"
    >
      {copied === key ? <Icon id="status.success" size={14} /> : <Icon id="edit.copy" size={14} />}
    </button>
    {failedKey === key && <span role="alert" className="basis-full !text-body text-text-primary">{t('notifications.copyFailed')}</span>}
  </>);

  const toggleButton = (
    <button
      type="button"
      onClick={() => setShowToken(v => !v)}
      title={showToken ? t('ai.hideToken') : t('ai.showToken')}
      aria-label={showToken ? t('ai.hideToken') : t('ai.showToken')}
      className="shrink-0 p-1 border border-border rounded-[8px] hover:bg-surface-hover"
    >
      {showToken ? <Icon id="credential.hide" size={14} /> : <Icon id="credential.show" size={14} />}
    </button>
  );

  const section = (title: string, hint: string, body: ReactNode) => (
    <div className="flex flex-col gap-1">
      <span className="text-small leading-4 font-semibold text-text-primary">{title}</span>
      <span className="!text-body text-text-secondary">{hint}</span>
      {body}
    </div>
  );

  const codeLine = (value: string) => (
    <code className="flex-1 min-w-0 px-2 py-1 font-mono !text-body bg-surface-alt border border-border rounded-[8px] overflow-x-auto whitespace-nowrap select-all">
      {value}
    </code>
  );

  return (
    <Dialog
      onCancel={onClose}
      panelClassName="bg-surface border border-border rounded-[14px] shadow-[var(--shadow-pop)] w-[560px] max-h-[88vh] flex flex-col overflow-hidden"
      panelProps={{ 'data-ops-ai-connection-dialog': true }}
    >
      <DialogHeader title={t('ai.connectionDetailsTitle')} onClose={onClose} help={{ articleId: AI_CONNECTION_HELP_ARTICLE_ID }} />

      <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4">
        {setupPrompt && (
          <div className="flex flex-col gap-1" data-ops-ai-setup-prompt="">
            <span className="!text-body text-text-secondary">{t('ai.mcpInstallHint')}</span>
            <PromptBlock text={setupPrompt} />
          </div>
        )}
        <details onToggle={event => { if (!event.currentTarget.open) setShowToken(false); }}>
          <summary className="cursor-pointer text-small font-semibold text-text-primary">{t('ai.mcpManual')}</summary>
          <div className="pt-3 flex flex-col gap-4">
            <label className="flex flex-col gap-1">
              <span className="text-small leading-4 font-semibold text-text-primary">{t('ai.mcpClient')}</span>
              <Select
                role="combobox"
                aria-label={t('ai.mcpClient')}
                value={client}
                options={CLIENT_OPTIONS}
                onChange={value => {
                  setClient(value as Client);
                  setShowToken(false);
                }}
              />
            </label>
            {local && section(
              local.target,
              t('ai.mcpLocalHint'),
              <>
                {pathInput('node', t('ai.mcpNode'), '<NODE>')}
                {pathInput('bundle', t('ai.mcpBundle'), '<MCP_DIR>')}
                {pathInput('root', t('ai.mcpRootOptional'), t('ai.mcpRootPlaceholder'))}
                <div className="flex flex-wrap items-start gap-2">
                  <pre dir="ltr" className="flex-1 min-w-0 px-2 py-1 font-mono !text-body leading-relaxed bg-surface-alt border border-border rounded-[8px] overflow-x-auto select-all">
                    {local.config}
                  </pre>
                  {copyButton(local.config, client)}
                </div>
              </>,
            )}
            {client === 'claudeDesktop' && <p className="!text-body text-text-secondary">{t('ai.mcpExtensionFolders')}</p>}
            {client === 'http' && <>
              {section(
                t('ai.endpoint'),
                t('ai.endpointHint'),
                <div className="flex flex-wrap items-center gap-2">
                  {codeLine(endpoint)}
                  {copyButton(endpoint, 'endpoint')}
                </div>,
              )}

              {section(
                t('ai.auth'),
                t('ai.authHint'),
                <div className="flex flex-wrap items-center gap-2">
                  {codeLine(authShown)}
                  {toggleButton}
                  {copyButton(authReal, 'auth')}
                </div>,
              )}

              {section(
                t('ai.configSnippet'),
                t('ai.configSnippetHint'),
                <div className="flex flex-wrap items-start gap-2">
                  <pre className="flex-1 min-w-0 px-2 py-1 font-mono !text-body leading-relaxed bg-surface-alt border border-border rounded-[8px] overflow-x-auto select-all">
                    {snippetShown}
                  </pre>
                  {copyButton(snippetReal, 'snippet')}
                </div>,
              )}

              {section(
                t('ai.connectPrompt'),
                t('ai.connectPromptHint'),
                <div className="flex flex-wrap items-start gap-2">
                  <p className="flex-1 min-w-0 px-2 py-1 !text-body leading-relaxed bg-surface-alt border border-border rounded-[8px] select-all">
                    {promptShown}
                  </p>
                  {copyButton(promptReal, 'prompt')}
                </div>,
              )}

              <div className="flex items-start gap-2 !text-body text-text-secondary">
                <Icon id="status.warning" size={14} className="shrink-0 mt-px" style={{ color: 'var(--theme-warning-text)' }} />
                <span>{t('ai.tokenWarning')}</span>
              </div>
            </>}
          </div>
        </details>
      </div>

      <div className="flex justify-end px-4 py-3 border-t border-border">
        <button onClick={onClose} className="btn btn--sm btn--secondary">{t('close')}</button>
      </div>
    </Dialog>
  );
}
