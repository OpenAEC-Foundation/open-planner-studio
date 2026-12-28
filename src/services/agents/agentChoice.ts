export const AGENT_APP = 'planner';

const networkPath = /^[\\/]{2}/;
export const isNetworkPath = (path: string): boolean => networkPath.test(path.trim());

export const AGENT_SETTINGS_PLACE = 'Settings › Advanced › Access for AI';

export const WHEN_APP_CLOSED = ['launch', 'headless', 'error'] as const;
export type WhenAppClosed = typeof WHEN_APP_CLOSED[number];

export interface AgentSettings {
  allow: boolean;
  whenAppClosed: WhenAppClosed;
  readFolder: string;
  writeFolder: string;
}

export const DEFAULT_AGENT_SETTINGS: AgentSettings = { allow: true, whenAppClosed: 'launch', readFolder: '', writeFolder: '' };

const REFUSED: AgentSettings = { ...DEFAULT_AGENT_SETTINGS, allow: false };

export interface AgentChoice {
  settings: AgentSettings;
  launcher: boolean;
}

export type ReadText = string | 'missing' | 'unreadable';

export interface AgentFiles {
  own: ReadText;
  launcher: ReadText;
  launcherProgramExists: (program: string) => boolean;
  launcherWrittenLately: boolean;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export function parseAgentSettings(value: unknown): AgentSettings | null {
  if (!isObject(value)) return null;
  const settings = { ...DEFAULT_AGENT_SETTINGS };
  if (value.allow !== undefined) {
    if (typeof value.allow !== 'boolean') return null;
    settings.allow = value.allow;
  }
  if (value.whenAppClosed !== undefined) {
    if (!WHEN_APP_CLOSED.includes(value.whenAppClosed as WhenAppClosed)) return null;
    settings.whenAppClosed = value.whenAppClosed as WhenAppClosed;
  }
  for (const key of ['readFolder', 'writeFolder'] as const) {
    if (value[key] === undefined) continue;
    if (typeof value[key] !== 'string') return null;
    settings[key] = value[key];
  }
  return settings;
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function ownSettings(own: ReadText): AgentSettings {
  if (own === 'missing') return { ...DEFAULT_AGENT_SETTINGS };
  if (own === 'unreadable') return REFUSED;
  return parseAgentSettings(parsed(own)) ?? REFUSED;
}

export function agentChoiceOf(files: AgentFiles, app = AGENT_APP): AgentChoice {
  const own = (): AgentChoice => ({ settings: ownSettings(files.own), launcher: false });
  if (files.launcher === 'missing') return own();
  const file = files.launcher === 'unreadable' ? undefined : parsed(files.launcher);
  const apps = isObject(file) && file.version === 1 && typeof file.launcher === 'string' && isObject(file.apps) ? file.apps : null;
  const all = apps === null ? null : Object.fromEntries(Object.entries(apps).map(([name, value]) => [name, parseAgentSettings(value)]));
  if (all === null || !isObject(file) || Object.values(all).includes(null)) return { settings: REFUSED, launcher: true };
  if (!files.launcherProgramExists(file.launcher as string) && !files.launcherWrittenLately) return own();
  const settings = all[app];
  return settings ? { settings, launcher: true } : own();
}

export function agentRefusal(choice: AgentChoice): string | null {
  if (choice.settings.allow) return null;
  const place = choice.launcher ? 'the OpenAEC launcher' : `the app, under ${AGENT_SETTINGS_PLACE}`;
  return `The person does not let assistants use this app. Only the person can change that, in ${place}.`;
}

export interface AgentFolders {
  read: string[];
  write: string[];
}

export function agentFolders(settings: AgentSettings, documents: string): AgentFolders {
  const folder = (chosen: string) => (chosen.trim() === '' ? documents : chosen.trim());
  const write = folder(settings.writeFolder);
  const read = folder(settings.readFolder);
  return { read: read === write ? [read] : [read, write], write: [write] };
}
