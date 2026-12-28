import type { IfcxValue } from './fieldTable';
import type { SharedForm } from './fields/placement';

const EXPONENT = /^(-?)(\d)(?:\.(\d+))?e([+-]\d+)$/;
const DECIMAL = /^(-?)(\d+)(?:\.(\d+))?$/;
const DURATION = /^(-?)P(?:(\d+(?:\.\d+)?)D|T(\d+(?:\.\d+)?)M)$/;

export const ISO_DURATION: IfcxValue = {
  dataType: 'String',
  form: { name: 'ISO 8601-duur P<dagen>D of PT<minuten>M, met een minteken voor een negatieve duur', pattern: DURATION },
};

export const ISO_DAYS: IfcxValue = {
  dataType: 'String',
  form: { name: 'ISO 8601-duur P<dagen>D, met een minteken voor een negatieve duur', pattern: /^-?P\d+(\.\d+)?D$/ },
};

export const ISO_MINUTES: IfcxValue = {
  dataType: 'String',
  form: { name: 'ISO 8601-duur PT<minuten>M, met een minteken voor een negatieve duur', pattern: /^-?PT\d+(\.\d+)?M$/ },
};

export function plainNumber(value: number): string {
  const text = String(value);
  const match = EXPONENT.exec(text);
  if (!match) return text;
  const [, sign, lead, rest = '', exponent] = match;
  const digits = lead + rest;
  const point = 1 + Number(exponent);
  if (point <= 0) return `${sign}0.${'0'.repeat(-point)}${digits}`;
  if (point >= digits.length) return `${sign}${digits}${'0'.repeat(point - digits.length)}`;
  return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`;
}

export function shiftedDecimal(value: number, places: number): number | undefined {
  const match = DECIMAL.exec(plainNumber(value));
  if (!match) return undefined;
  const [, sign, whole, fraction = ''] = match;
  const digits = whole + fraction;
  const point = whole.length + places;
  const padded = point <= 0 ? '0'.repeat(1 - point) + digits : point > digits.length ? digits + '0'.repeat(point - digits.length) : digits;
  const at = Math.max(point, 1);
  return Number(`${sign}${padded.slice(0, at)}.${padded.slice(at) || '0'}`);
}

function duration(amount: number, designator: 'D' | 'M'): string | undefined {
  if (!Number.isFinite(amount)) return undefined;
  const magnitude = plainNumber(Math.abs(amount));
  return `${amount < 0 ? '-' : ''}${designator === 'D' ? 'P' : 'PT'}${magnitude}${designator}`;
}

export function daysDuration(days: number): string | undefined {
  return duration(days, 'D');
}

export function minutesDuration(minutes: number): string | undefined {
  return duration(minutes, 'M');
}

export interface ParsedDuration {
  readonly amount: number;
  readonly unit: 'days' | 'minutes';
}

export function parsedDuration(text: string): ParsedDuration {
  const match = DURATION.exec(text);
  if (!match) throw new Error(`Geen ISO 8601-duur: ${text}`);
  const [, sign, days, minutes] = match;
  const magnitude = Number(days ?? minutes);
  return { amount: sign ? -magnitude : magnitude, unit: days !== undefined ? 'days' : 'minutes' };
}

export function durationDays(text: string): number {
  return parsedDuration(text).amount;
}

export const DAYS_FORM: Omit<SharedForm, 'key'> = {
  value: ISO_DAYS, encode: value => daysDuration(value as number), decode: value => durationDays(value as string),
};
