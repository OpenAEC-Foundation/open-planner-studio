import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '@/components/icons';
import { Dialog, DialogHeader } from '@/components/common/Dialog';
import { Select } from '@/components/common/Select';
import { useCopyFeedback } from '@/hooks/useCopyFeedback';
import { AI_CONNECTION_HELP_ARTICLE_ID } from '@/state/helpArticles';
import { PromptBlock } from '@/components/common/PromptBlock';
import { loadHelpArticlePrompt } from '@/utils/helpArticlePrompt';
import { commandLineMissing, installCommandLine } from '@/services/commandLineOffer';
import { useAppStore } from '@/state/appStore';

interface AiConnectionDetailsDialogProps {
  onClose: () => void;
}

const SERVER_KEY = 'openaec-planner';
const PLANNER_CLI = 'planner-cli';
const SERVER = { command: PLANNER_CLI, args: ['mcp'] };

const CONNECTS_ITSELF = {
  claude: 'Claude Code',
  codex: 'Codex',
  gemini: 'Gemini CLI',
  cursor: 'Cursor',
  'claude-desktop': 'Claude Desktop',
};

const CONFIGURED = {
  windsurf: 'Windsurf',
  copilot: 'GitHub Copilot (VS Code)',
  stdio: 'MCP (stdio)',
};

type ConnectsItself = keyof typeof CONNECTS_ITSELF;
type Configured = keyof typeof CONFIGURED;
type Client = ConnectsItself | Configured;

const CLIENT_OPTIONS = Object.entries({ ...CONNECTS_ITSELF, ...CONFIGURED }).map(([value, label]) => ({ value, label }));

const connectsItself = (client: Client): client is ConnectsItself => client in CONNECTS_ITSELF;

function configuration(client: Configured, profile: string): { target: string; config: string } {
  const json = (config: object) => JSON.stringify(config, null, 2);
  switch (client) {
    case 'windsurf':
      return { target: '~/.codeium/windsurf/mcp_config.json', config: json({ mcpServers: { [SERVER_KEY]: SERVER } }) };
    case 'copilot':
      return { target: profile, config: json({ servers: { [SERVER_KEY]: { type: 'stdio', ...SERVER } } }) };
    case 'stdio':
      return { target: SERVER_KEY, config: json(SERVER) };
  }
}

export function AiConnectionDetailsDialog({ onClose }: AiConnectionDetailsDialogProps) {
  const { t, i18n } = useTranslation('common');
  const [client, setClient] = useState<Client>('claude');
  const [setupPrompt, setSetupPrompt] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const notify = useAppStore(s => s.notify);

  useEffect(() => {
    let cancelled = false;
    commandLineMissing().then(away => { if (!cancelled) setMissing(away); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const install = async () => {
    await installCommandLine(notify);
    setMissing(await commandLineMissing().catch(() => false));
  };

  useEffect(() => {
    let cancelled = false;
    loadHelpArticlePrompt(AI_CONNECTION_HELP_ARTICLE_ID, i18n.language)
      .then(text => { if (!cancelled) setSetupPrompt(text); })
      .catch(err => { console.error('[Verbindingsgegevens] setup-prompt uit Help laden mislukt:', err); });
    return () => { cancelled = true; };
  }, [i18n.language]);
  const { copiedKey: copied, failedKey, copy } = useCopyFeedback(1500);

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

  const setup = connectsItself(client)
    ? { target: CONNECTS_ITSELF[client], hint: t('ai.connectCommandHint'), config: `${PLANNER_CLI} connect ${client}` }
    : { ...configuration(client, t('ai.mcpProfile')), hint: t('ai.mcpConfigHint') };

  return (
    <Dialog
      onCancel={onClose}
      panelClassName="bg-surface border border-border rounded-[14px] shadow-[var(--shadow-pop)] w-[560px] max-h-[88vh] flex flex-col overflow-hidden"
      panelProps={{ 'data-ops-ai-connection-dialog': true }}
    >
      <DialogHeader title={t('ai.connectionDetailsTitle')} onClose={onClose} help={{ articleId: AI_CONNECTION_HELP_ARTICLE_ID }} />

      <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4">
        {missing && (
          <div role="status" className="flex flex-wrap items-center gap-2 p-2 border border-border rounded-[8px] bg-surface-alt" data-ops-command-line-missing="">
            <span className="flex-1 min-w-0 !text-body text-text-primary">{t('ai.commandLineMissing', { command: PLANNER_CLI })}</span>
            <button type="button" onClick={() => { void install(); }} className="btn btn--sm btn--primary">{t('notifications.actions.installCommandLine')}</button>
          </div>
        )}
        {setupPrompt && (
          <div className="flex flex-col gap-1" data-ops-ai-setup-prompt="">
            <span className="!text-body text-text-secondary">{t('ai.mcpInstallHint')}</span>
            <PromptBlock text={setupPrompt} />
          </div>
        )}
        <details>
          <summary className="cursor-pointer text-small font-semibold text-text-primary">{t('ai.setUpYourself')}</summary>
          <div className="pt-3 flex flex-col gap-4">
            <label className="flex flex-col gap-1">
              <span className="text-small leading-4 font-semibold text-text-primary">{t('ai.mcpClient')}</span>
              <Select
                role="combobox"
                aria-label={t('ai.mcpClient')}
                value={client}
                options={CLIENT_OPTIONS}
                onChange={value => setClient(value as Client)}
              />
            </label>
            <div className="flex flex-col gap-1">
              <span className="text-small leading-4 font-semibold text-text-primary">{setup.target}</span>
              <span className="!text-body text-text-secondary">{setup.hint}</span>
              <div className="flex flex-wrap items-start gap-2">
                <pre dir="ltr" className="flex-1 min-w-0 px-2 py-1 font-mono !text-body leading-relaxed bg-surface-alt border border-border rounded-[8px] overflow-x-auto select-all">
                  {setup.config}
                </pre>
                {copyButton(setup.config, client)}
              </div>
            </div>
          </div>
        </details>
      </div>

      <div className="flex justify-end px-4 py-3 border-t border-border">
        <button onClick={onClose} className="btn btn--sm btn--secondary">{t('close')}</button>
      </div>
    </Dialog>
  );
}
