import { isTauri } from '@/utils/platform';
import i18n from '@/i18n/config';
import { dataUrlToBytes } from '@/utils/dataUrl';
import { GITHUB_REPO } from '@/services/githubRepo';
import { raceAbort } from '@/services/asyncRetry';
import { packedProject, type ProjectSnapshot } from './anonymousProject';

const FEEDBACK_ENDPOINT = 'https://open-feedback-studio.pages.dev/api/feedback';
const FEEDBACK_APP_ID = 'open-planner-studio';
const FEEDBACK_TIMEOUT_MS = 20_000;
let timeoutMs = FEEDBACK_TIMEOUT_MS;
export function setFeedbackTimeoutForTests(ms: number | null): void {
  if (!import.meta.env.DEV) return;
  timeoutMs = ms ?? FEEDBACK_TIMEOUT_MS;
}
export const FEEDBACK_IMAGE_MAX_BYTES = 900 * 1024;
const SCREENSHOT_QUALITIES = [0.9, 0.85, 0.8, 0.75];
const SCREENSHOT_SHRINK_STEP = 0.8;
const SCREENSHOT_MIN_WIDTH = 480;

import type { FeedbackType } from './feedbackDraft';
export type { FeedbackType } from './feedbackDraft';

interface FeedbackPayload {
  type: FeedbackType;
  title: string;
  description: string;
  screenshotDataUrl: string | null;
}

export type FeedbackErrorKind = 'validation' | 'rateLimited' | 'duplicate' | 'failed' | 'uncertain';

export class FeedbackSubmitError extends Error {
  readonly kind: FeedbackErrorKind;
  constructor(kind: FeedbackErrorKind, detail: string) {
    super(detail);
    this.name = 'FeedbackSubmitError';
    this.kind = kind;
  }
}

interface SubmitFeedbackInput extends FeedbackPayload {
  email: string;
  project: ProjectSnapshot | null;
}

export interface SubmitFeedbackResult {
  githubIssueUrl: string | null;
  screenshotDropped: boolean;
  screenshotBytes: number | null;
  projectDropped: boolean;
}

interface SavedScreenshot {
  savedPath: string | null;
  downloadName: string | null;
}

export interface SendResult extends SavedScreenshot {
  copied: boolean;
  githubUrl: string;
}

function buildGitHubUrl(payload: FeedbackPayload, os: string, screenshotCopied: boolean): string {
  const label = payload.type === 'bug' ? 'bug' : payload.type === 'feature' ? 'enhancement' : null;
  const typeLabel = payload.type === 'bug' ? 'Bug' : payload.type === 'feature' ? 'Feature request' : 'Question or comment';
  const locale = i18n.language;

  const screenshotHint = screenshotCopied
    ? 'Plak hier je screenshot met **Ctrl + V** (Cmd + V op Mac).'
    : 'Sleep hier het bestand met je screenshot naartoe.';

  let body: string;
  if (payload.screenshotDataUrl) {
    body =
      `### Omschrijving\n${payload.description}\n\n` +
      `### Screenshot\n> ${screenshotHint}\n\n` +
      `---\nType: ${typeLabel} · Open Planner Studio v${__APP_VERSION__} · ${os} · ${locale}`;
  } else {
    body =
      `### Omschrijving\n${payload.description}\n\n` +
      `---\nType: ${typeLabel} · Open Planner Studio v${__APP_VERSION__} · ${os} · ${locale}`;
  }

  const enc = encodeURIComponent;
  const labels = label ? `&labels=${enc(label)}` : '';
  return `https://github.com/${GITHUB_REPO}/issues/new?title=${enc(payload.title)}${labels}&body=${enc(body)}`;
}

async function getPlatform(): Promise<string> {
  if (isTauri()) {
    try {
      const { platform } = await import('@tauri-apps/plugin-os');
      return platform();
    } catch {
    }
  }
  return navigator.platform || 'unknown';
}

function readableOsName(raw: string): string {
  const r = raw.toLowerCase();
  if (/mac|darwin/.test(r)) return 'macOS';
  if (/iphone|ipad|ios/.test(r)) return 'iOS';
  if (r.includes('android')) return 'Android';
  if (r.includes('win')) return 'Windows';
  if (r.includes('linux')) return 'Linux';
  return raw || 'unknown';
}

export interface FeedbackMeta { version: string; os: string; locale: string; }

export async function getFeedbackMeta(): Promise<FeedbackMeta> {
  return { version: __APP_VERSION__, os: readableOsName(await getPlatform()), locale: i18n.language };
}

export function isValidFeedbackEmail(email: string): boolean {
  const e = email.trim();
  return e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
}

function feedbackUserText(title: string, description: string): string {
  const t = title.trim();
  const d = description.trim();
  return d ? `${t}\n\n${d}` : t;
}

function buildFeedbackMessage(payload: Pick<FeedbackPayload, 'title' | 'description'>, os: string, locale: string): string {
  return `${feedbackUserText(payload.title, payload.description)}\n\n---\nOpen Planner Studio v${__APP_VERSION__} · ${os} · ${locale}`;
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Screenshot kon niet worden geladen'));
    img.src = dataUrl;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise(resolve => canvas.toBlob(resolve, type, quality));
}

let webpSupport: boolean | null = null;
function canEncodeWebp(): boolean {
  if (webpSupport === null) {
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    webpSupport = c.toDataURL('image/webp').startsWith('data:image/webp');
  }
  return webpSupport;
}

export async function prepareScreenshotForUpload(dataUrl: string): Promise<Blob | null> {
  const img = await loadImage(dataUrl);
  const type = canEncodeWebp() ? 'image/webp' : 'image/jpeg';
  let width = img.width;
  for (;;) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width));
    canvas.height = Math.max(1, Math.round(img.height * (width / img.width)));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    for (const quality of SCREENSHOT_QUALITIES) {
      const blob = await canvasToBlob(canvas, type, quality);
      if (blob && blob.size <= FEEDBACK_IMAGE_MAX_BYTES) return blob;
    }
    if (width <= SCREENSHOT_MIN_WIDTH) return null;
    width = Math.max(SCREENSHOT_MIN_WIDTH, width * SCREENSHOT_SHRINK_STEP);
  }
}

function errorDetail(err: unknown): string {
  return err instanceof Error ? `${err.name}: ${err.message}` : String(err);
}

const abortError = (alreadyAborted: boolean) => new DOMException(alreadyAborted ? 'Afgebroken' : 'Time-out', 'AbortError');

function errorKindForStatus(status: number): FeedbackErrorKind {
  if (status === 400) return 'validation';
  if (status === 409) return 'duplicate';
  if (status === 429) return 'rateLimited';
  return 'failed';
}

export async function submitFeedback(input: SubmitFeedbackInput): Promise<SubmitFeedbackResult> {
  const meta = await getFeedbackMeta();
  const fields: Record<string, string> = {
    app: FEEDBACK_APP_ID,
    category: input.type,
    message: buildFeedbackMessage(input, meta.os, meta.locale),
    appVersion: meta.version,
  };
  const email = input.email.trim();
  if (email) fields.email = email;

  let image: Blob | null = null;
  let screenshotDropped = false;
  if (input.screenshotDataUrl) {
    try {
      image = await prepareScreenshotForUpload(input.screenshotDataUrl);
    } catch (err) {
      console.warn('Screenshot verkleinen mislukt:', err);
      image = null;
    }
    screenshotDropped = image === null;
  }

  let project: Blob | null = null;
  try {
    project = input.project && await packedProject(input.project);
  } catch (err) {
    console.warn('Projectbestand maken mislukt:', err);
  }

  let body: BodyInit;
  const headers: Record<string, string> = {};
  if (image || project) {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    if (image) form.append('screenshot', image, `screenshot.${image.type === 'image/webp' ? 'webp' : 'jpg'}`);
    if (project) form.append('project', project, 'project.ifc.gz');
    body = form;
  } else {
    body = JSON.stringify(fields);
    headers['Content-Type'] = 'application/json';
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new FeedbackSubmitError('failed', 'offline vóór verzenden');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  let data: { success?: unknown; githubIssueUrl?: unknown; projectStored?: unknown; error?: unknown } = {};
  try {
    try {
      response = await raceAbort(
        fetch(FEEDBACK_ENDPOINT, { method: 'POST', body, headers, signal: controller.signal }),
        controller.signal,
        abortError,
      );
    } catch (err) {
      throw new FeedbackSubmitError('uncertain', errorDetail(err));
    }

    if (!response.ok) {
      let detail = `HTTP ${response.status}`;
      try {
        const json = await raceAbort(response.json() as Promise<unknown>, controller.signal, abortError);
        if (json && typeof json === 'object' && typeof (json as { error?: unknown }).error === 'string') {
          detail = (json as { error: string }).error;
        }
      } catch { }
      throw new FeedbackSubmitError(errorKindForStatus(response.status), detail);
    }

    try {
      const json = await raceAbort(response.json() as Promise<unknown>, controller.signal, abortError);
      if (json && typeof json === 'object') data = json as typeof data;
    } catch (err) {
      throw new FeedbackSubmitError('uncertain', errorDetail(err));
    }
  } finally {
    clearTimeout(timer);
  }

  if (data.success !== true) {
    throw new FeedbackSubmitError('uncertain', typeof data.error === 'string' ? data.error : 'geen success in antwoord');
  }

  return {
    githubIssueUrl: typeof data.githubIssueUrl === 'string' && data.githubIssueUrl.startsWith('https://')
      ? data.githubIssueUrl : null,
    screenshotDropped,
    screenshotBytes: image ? image.size : null,
    projectDropped: input.project !== null && data.projectStored !== true,
  };
}

function dataUrlToBlob(dataUrl: string): Blob {
  const mime = dataUrl.match(/^data:(.*?);/)?.[1] ?? 'image/png';
  return new Blob([dataUrlToBytes(dataUrl)], { type: mime });
}

async function getRgbaFromDataUrl(dataUrl: string): Promise<{ data: Uint8Array; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) { reject(new Error('No 2D context')); return; }
      ctx.drawImage(img, 0, 0);
      const imageData = ctx.getImageData(0, 0, img.width, img.height);
      resolve({ data: new Uint8Array(imageData.data.buffer), width: img.width, height: img.height });
    };
    img.onerror = reject;
    img.src = dataUrl;
  });
}

export async function copyScreenshotToClipboard(dataUrl: string): Promise<void> {
  if (isTauri()) {
    try {
      const { writeImage } = await import('@tauri-apps/plugin-clipboard-manager');
      const { Image } = await import('@tauri-apps/api/image');
      const { data, width, height } = await getRgbaFromDataUrl(dataUrl);
      const image = await Image.new(data, width, height);
      await writeImage(image);
    } catch (err) {
      console.warn('Tauri clipboard write failed:', err);
      throw err;
    }
  } else {
    const blob = dataUrlToBlob(dataUrl);
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  }
}

async function saveScreenshot(dataUrl: string): Promise<SavedScreenshot> {
  const filename = `feedback-${Date.now()}.png`;
  if (isTauri()) {
    try {
      const { writeFile, mkdir } = await import('@tauri-apps/plugin-fs');
      const { appDataDir, join } = await import('@tauri-apps/api/path');
      const dir = await appDataDir();
      const feedbackDir = await join(dir, 'feedback');

      try {
        await mkdir(feedbackDir, { recursive: true });
      } catch {
      }

      const filepath = await join(feedbackDir, filename);

      await writeFile(filepath, dataUrlToBytes(dataUrl));
      return { savedPath: filepath, downloadName: null };
    } catch (err) {
      console.warn('Screenshot opslaan mislukt:', err);
      return { savedPath: null, downloadName: null };
    }
  } else {
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = filename;
    a.click();
    return { savedPath: null, downloadName: filename };
  }
}

export async function openFeedbackUrl(url: string): Promise<void> {
  if (isTauri()) {
    const { open } = await import('@tauri-apps/plugin-shell');
    await open(url);
  } else {
    const opened = window.open(url, '_blank');
    if (!opened) throw new Error('De browser blokkeert het nieuwe venster');
    opened.opener = null;
  }
}

export async function prepareGitHubFallback(payload: FeedbackPayload): Promise<SendResult> {
  const { os } = await getFeedbackMeta();
  if (!payload.screenshotDataUrl) {
    return { copied: false, savedPath: null, downloadName: null, githubUrl: buildGitHubUrl(payload, os, false) };
  }

  let copied = true;
  try {
    await copyScreenshotToClipboard(payload.screenshotDataUrl);
  } catch (err) {
    console.warn('Screenshot kopiëren mislukt:', err);
    copied = false;
  }

  const githubUrl = buildGitHubUrl(payload, os, copied);
  return { copied, ...await saveScreenshot(payload.screenshotDataUrl), githubUrl };
}
