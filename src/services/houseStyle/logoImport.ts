import type { ProjectLogo, ProjectLogoMime } from '@/types/project';
import { logoFromBytes, PROJECT_LOGO_MAX_BYTES, PROJECT_LOGO_MAX_SIDE_PX } from '@/utils/houseStyle';

export type LogoImportRefusal = 'unreadable' | 'tooLarge';

export type LogoImportResult = { logo: ProjectLogo } | { refusal: LogoImportRefusal };

const SVG_FALLBACK_SIDE_PX = 600;
const JPEG_QUALITIES = [0.9, 0.8, 0.7, 0.6] as const;

function sniffMime(bytes: Uint8Array): ProjectLogoMime | undefined {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  return undefined;
}

const PNG_SIGNATURE_BYTES = 8;

function isAnimatedPng(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = PNG_SIGNATURE_BYTES;
  while (at + 8 <= bytes.length) {
    const type = String.fromCharCode(bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7]);
    if (type === 'acTL') return true;
    if (type === 'IDAT' || type === 'IEND') return false;
    at += 12 + view.getUint32(at);
  }
  return false;
}

function loadImage(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('logo-unreadable'));
    image.src = url;
  }).then(async image => {
    await image.decode();
    return image;
  }).finally(() => URL.revokeObjectURL(url));
}

function canvasBlob(canvas: HTMLCanvasElement, mime: ProjectLogoMime, quality?: number): Promise<Blob | null> {
  return new Promise(resolve => canvas.toBlob(resolve, mime, quality));
}

function targetSize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, PROJECT_LOGO_MAX_SIDE_PX / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

async function rasterize(image: HTMLImageElement, isSvg: boolean): Promise<LogoImportResult> {
  const naturalWidth = image.naturalWidth || (isSvg ? SVG_FALLBACK_SIDE_PX : 0);
  const naturalHeight = image.naturalHeight || (isSvg ? SVG_FALLBACK_SIDE_PX : 0);
  if (naturalWidth < 1 || naturalHeight < 1) return { refusal: 'unreadable' };
  const size = targetSize(naturalWidth, naturalHeight);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext('2d');
  if (!context) return { refusal: 'unreadable' };
  context.drawImage(image, 0, 0, size.width, size.height);
  const png = await canvasBlob(canvas, 'image/png');
  if (png && png.size <= PROJECT_LOGO_MAX_BYTES) {
    const logo = logoFromBytes(new Uint8Array(await png.arrayBuffer()), 'image/png');
    if (logo) return { logo };
  }
  const flat = document.createElement('canvas');
  flat.width = size.width;
  flat.height = size.height;
  const flatContext = flat.getContext('2d');
  if (!flatContext) return { refusal: 'unreadable' };
  flatContext.fillStyle = '#ffffff';
  flatContext.fillRect(0, 0, size.width, size.height);
  flatContext.drawImage(canvas, 0, 0);
  for (const quality of JPEG_QUALITIES) {
    const jpeg = await canvasBlob(flat, 'image/jpeg', quality);
    if (!jpeg || jpeg.size > PROJECT_LOGO_MAX_BYTES) continue;
    const logo = logoFromBytes(new Uint8Array(await jpeg.arrayBuffer()), 'image/jpeg');
    if (logo) return { logo };
  }
  return { refusal: 'tooLarge' };
}

export async function importLogoFile(file: File): Promise<LogoImportResult> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = sniffMime(bytes);
  const isSvg = !mime && (file.type === 'image/svg+xml' || /\.svg$/i.test(file.name));
  let image: HTMLImageElement;
  try {
    image = await loadImage(new Blob([bytes], { type: mime ?? (isSvg ? 'image/svg+xml' : file.type || 'application/octet-stream') }));
  } catch {
    return { refusal: 'unreadable' };
  }
  if (mime && !(mime === 'image/png' && isAnimatedPng(bytes))) {
    const logo = logoFromBytes(bytes, mime);
    if (logo && logo.width === image.naturalWidth && logo.height === image.naturalHeight) return { logo };
  }
  return rasterize(image, isSvg);
}

export function logoDataUrl(logo: ProjectLogo): string {
  return `data:${logo.mime};base64,${logo.data}`;
}
