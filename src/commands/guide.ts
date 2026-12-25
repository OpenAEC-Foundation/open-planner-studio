import { errorText } from '@/utils/errors';
import { fetchTextAsset, type TextAssetFetch } from '@/utils/textAsset';
import { buildEnvelope, commandError } from './runtime';
import type { Command, CommandContext, CommandResult } from './command';

export const GUIDE_PUBLIC_BASE = 'https://open-planner-studio.open-aec.com';

export const AGENT_GUIDE_PATH = 'agent/planning-guide.md';
export const AGENT_GUIDE_URL = `${GUIDE_PUBLIC_BASE}/${AGENT_GUIDE_PATH}`;

export const AGENT_SKILLS = [{ name: 'goed-plannen' }, { name: 'progress-update' }] as const;

type AgentSkillName = (typeof AGENT_SKILLS)[number]['name'];

export function skillAssetPath(name: AgentSkillName): string {
  return `skills/${name}/SKILL.md`;
}

export function publicAssetUrl(path: string): string {
  return `${GUIDE_PUBLIC_BASE}/${path}`;
}

export const GUIDE_PARTS = {
  'goed-plannen': { guide: true, skills: ['goed-plannen'], install: true },
  'progress-update': { guide: false, skills: ['progress-update'], install: false },
  guide: { guide: true, skills: [], install: false },
  skill: { guide: false, skills: ['goed-plannen', 'progress-update'], install: true },
} as const satisfies Record<string, { guide: boolean; skills: readonly AgentSkillName[]; install: boolean }>;

type GuidePart = keyof typeof GUIDE_PARTS;

const DEFAULT_GUIDE_PART: GuidePart = 'guide';

export const SKILL_INSTALL_HINT =
  `If your client supports Agent Skills, install ${GUIDE_PUBLIC_BASE}/skills/<name>/SKILL.md as <name>/SKILL.md in its skills directory. Otherwise read the returned text directly. ` +
  `Skills: ${AGENT_SKILLS.map((s) => s.name).join(', ')}.`;

export function readingText(markdown: string): string {
  let text = markdown.replace(/\r\n/g, '\n');
  const fm = /^---\n[\s\S]*?\n---\n/.exec(text);
  if (fm) text = text.slice(fm[0].length);
  text = text.replace(/^\n+/, '');
  const h1 = /^# [^\n]*\n+/.exec(text);
  if (h1) text = text.slice(h1[0].length);
  return text.replace(/\n{2,}/g, '\n');
}

interface MissingAsset {
  path: string;
  url: string;
  reason: string;
}

interface PlanningGuidePayload {
  connectionMode: CommandContext['connectionMode'];
  guide?: string;
  skills?: { name: AgentSkillName; text: string }[];
  missing?: MissingAsset[];
  install?: string;
}

function assetBase(): string {
  const base: unknown = import.meta.env?.BASE_URL;
  return typeof base === 'string' && base !== '' ? base : '/';
}

export async function loadPlanningGuide(
  part: GuidePart,
  fetchImpl?: TextAssetFetch,
): Promise<Pick<PlanningGuidePayload, 'guide' | 'skills' | 'missing'>> {
  const base = assetBase();
  const missing: MissingAsset[] = [];
  const load = async (path: string): Promise<string | undefined> => {
    try {
      return await fetchTextAsset(`${base}${path}`, fetchImpl);
    } catch (e) {
      missing.push({ path, url: publicAssetUrl(path), reason: errorText(e) });
      return undefined;
    }
  };
  const out: Pick<PlanningGuidePayload, 'guide' | 'skills' | 'missing'> = {};
  const wanted = GUIDE_PARTS[part];
  const shape = wanted.install ? (text: string) => text : readingText;
  if (wanted.guide) {
    const guide = await load(AGENT_GUIDE_PATH);
    if (guide !== undefined) out.guide = shape(guide);
  }
  if (wanted.skills.length > 0) {
    const skills: { name: AgentSkillName; text: string }[] = [];
    for (const name of wanted.skills) {
      const text = await load(skillAssetPath(name));
      if (text !== undefined) skills.push({ name, text: shape(text) });
    }
    out.skills = skills;
  }
  if (missing.length > 0) out.missing = missing;
  return out;
}

export const guideToolDeps: { fetchImpl?: TextAssetFetch } = {};

export const guideCommands: Command[] = [
  {
    id: 'guide.get',
    keywords: ['help', 'instructions', 'how to', 'manual', 'documentation', 'rules'],
    description:
      'Read before building or restructuring; for progress, `part: "progress-update"`.',
    policy: 'none',
    params: {
      type: 'object',
      additionalProperties: false,
      properties: {
        part: {
          type: 'string',
          enum: Object.keys(GUIDE_PARTS),
          description: '"goed-plannen" (guide + skill) or "skill" (both skills): to install.',
        },
      },
    },
    run: async (args, ctx: CommandContext): Promise<CommandResult> => {
      const a = args as { part?: GuidePart };
      const part = a.part ?? DEFAULT_GUIDE_PART;
      const texts = await loadPlanningGuide(part, guideToolDeps.fetchImpl);
      if (texts.guide === undefined && (texts.skills?.length ?? 0) === 0) {
        const missing = texts.missing ?? [];
        return commandError(
          ctx,
          'NOT_FOUND',
          `The planning guide could not be read from the app assets (${missing.map((m) => `${m.path}: ${m.reason}`).join('; ')}). ` +
            `Download instead: ${missing.map((m) => m.url).join(', ')}.`,
        );
      }
      const data: PlanningGuidePayload = { connectionMode: ctx.connectionMode, ...texts };
      if (GUIDE_PARTS[part].install) data.install = SKILL_INSTALL_HINT;
      return { ok: true, envelope: buildEnvelope(ctx), data };
    },
  },
];
