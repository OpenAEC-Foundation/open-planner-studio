import { clamp } from '@/utils/collections';

export function parseBoolean(raw: unknown): boolean | undefined {
  return typeof raw === 'boolean' ? raw : undefined;
}

export function parseEnum<T extends string>(allowed: readonly T[], raw: unknown): T | undefined {
  return typeof raw === 'string' && (allowed as readonly string[]).includes(raw) ? (raw as T) : undefined;
}

export function enumParser<T extends string>(allowed: readonly T[]): (raw: unknown) => T | undefined {
  return (raw) => parseEnum(allowed, raw);
}

export function parseClampedInt(raw: unknown, min: number, max: number): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined;
  return clamp(Math.round(raw), min, max);
}

export function parseClampedNumber(raw: unknown, min: number, max: number): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined;
  return clamp(raw, min, max);
}

export function clampedIntParser(min: number, max: number): (raw: unknown) => number | undefined {
  return (raw) => parseClampedInt(raw, min, max);
}
