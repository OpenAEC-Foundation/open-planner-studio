import { hasOwn, isRecord } from '@/utils/guards';

const SUPPORTED_KEYWORDS: readonly string[] = [
  'type',
  'enum',
  'required',
  'properties',
  'additionalProperties',
  'items',
  'minItems',
  'maxItems',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'pattern',
  'minLength',
];

const DOC_KEYWORDS: readonly string[] = ['description', 'title', 'examples', 'default'];

type Json = unknown;

function jsonType(v: Json): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  const t = typeof v;
  if (t === 'number') return Number.isInteger(v as number) ? 'integer' : 'number';
  return t;
}

function show(v: Json): string {
  if (v === undefined) return 'undefined';
  let s: string;
  try {
    s = JSON.stringify(v) ?? String(v);
  } catch {
    s = String(v);
  }
  return s.length > 60 ? `${s.slice(0, 57)}...` : s;
}

function gotLabel(v: Json): string {
  const t = jsonType(v);
  return `${t === 'integer' ? 'number' : t} ${show(v)}`;
}

function matchesType(v: Json, want: string): boolean {
  switch (want) {
    case 'null': return v === null;
    case 'array': return Array.isArray(v);
    case 'object': return isRecord(v);
    case 'string': return typeof v === 'string';
    case 'boolean': return typeof v === 'boolean';
    case 'number': return typeof v === 'number' && Number.isFinite(v);
    case 'integer': return typeof v === 'number' && Number.isInteger(v);
    default: return true;
  }
}

function joinPath(base: string, key: string): string {
  return base ? `${base}.${key}` : key;
}

function namesOf(keys: string[]): string {
  return keys.length === 0 ? 'It takes none.' : `It takes: ${keys.join(', ')}.`;
}

export type ParamHints = Readonly<Record<string, string>>;

export function hintsUnder(holder: string, hints: ParamHints): ParamHints {
  return Object.fromEntries(Object.entries(hints).map(([key, hint]) => [`${holder}.${key}`, hint]));
}

function hintKey(path: string, key: string): string {
  const holder = path.replace(/\[\d+\]/g, '').split('.').pop() ?? '';
  return holder ? `${holder}.${key}` : key;
}

function walk(schema: Json, value: Json, path: string, out: string[], hints: ParamHints): void {
  if (!isRecord(schema)) return;
  const at = path || 'the parameters';

  const t = schema.type;
  if (typeof t === 'string') {
    if (!matchesType(value, t)) {
      out.push(`${at} must be ${t}, got ${gotLabel(value)}`);
      return;
    }
  } else if (Array.isArray(t)) {
    const wanted = t.filter((x): x is string => typeof x === 'string');
    if (wanted.length > 0 && !wanted.some((w) => matchesType(value, w))) {
      out.push(`${at} must be ${wanted.join(' or ')}, got ${gotLabel(value)}`);
      return;
    }
  }

  if (Array.isArray(schema.enum)) {
    const allowed = schema.enum as Json[];
    const hit = allowed.some((a) => a === value || (typeof a === 'object' && JSON.stringify(a) === JSON.stringify(value)));
    if (!hit) {
      out.push(`${at} must be one of [${allowed.map((a) => show(a)).join(', ')}], got ${show(value)}`);
    }
  }

  if (typeof value === 'string' && typeof schema.minLength === 'number' && value.length < schema.minLength) {
    out.push(schema.minLength === 1 ? `${at} must not be empty` : `${at} needs at least ${schema.minLength} characters, got ${value.length}`);
  }

  if (typeof value === 'string' && typeof schema.pattern === 'string') {
    let re: RegExp | null = null;
    try { re = new RegExp(schema.pattern); } catch { re = null; }
    if (re && !re.test(value)) {
      out.push(`${at} does not match the pattern /${schema.pattern}/, got ${show(value)}`);
    }
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    if (typeof schema.minimum === 'number' && value < schema.minimum) {
      out.push(`${at} must be ≥ ${schema.minimum}, got ${value}`);
    }
    if (typeof schema.maximum === 'number' && value > schema.maximum) {
      out.push(`${at} must be ≤ ${schema.maximum}, got ${value}`);
    }
    if (typeof schema.exclusiveMinimum === 'number' && value <= schema.exclusiveMinimum) {
      out.push(`${at} must be > ${schema.exclusiveMinimum}, got ${value}`);
    }
  }

  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) {
      out.push(`${at} needs at least ${schema.minItems} item(s), got ${value.length}`);
    }
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) {
      out.push(`${at} takes at most ${schema.maxItems} item(s), got ${value.length}`);
    }
    if (isRecord(schema.items)) {
      for (let i = 0; i < value.length; i++) walk(schema.items, value[i], `${path}[${i}]`, out, hints);
    }
  }

  if (isRecord(value)) {
    const props = isRecord(schema.properties) ? schema.properties : undefined;
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (typeof key !== 'string') continue;
        if (!(key in value) || value[key] === undefined) out.push(`${joinPath(path, key)} is required`);
      }
    }
    if (schema.additionalProperties === false && props) {
      for (const key of Object.keys(value)) {
        if (Object.prototype.propertyIsEnumerable.call(props, key)) continue;
        const allowed = Object.keys(props);
        const hint = hints[hintKey(path, key)];
        out.push(`${joinPath(path, key)} is not a parameter${hint ? `: ${hint}` : ''}. ${namesOf(allowed)}`);
      }
    }
    if (props) {
      for (const key in props) {
        if (!hasOwn(props, key) || value[key] === undefined) continue;
        walk(props[key], value[key], joinPath(path, key), out, hints);
      }
    }
    if (isRecord(schema.additionalProperties)) {
      const extra = schema.additionalProperties;
      for (const key of Object.keys(value)) {
        if ((props && hasOwn(props, key)) || value[key] === undefined) continue;
        walk(extra, value[key], joinPath(path, key), out, hints);
      }
    }
  }
}

export function checkParams(id: string, schema: unknown, params: unknown, hints: ParamHints = {}): string | null {
  const value = params === undefined || params === null ? {} : params;
  const out: string[] = [];
  walk(schema, value, '', out, hints);
  if (out.length === 0) return null;
  const shown = out.slice(0, 8);
  const rest = out.length - shown.length;
  return `${id}: ${shown.join('; ')}${rest > 0 ? ` (and ${rest} more)` : ''}`;
}

export function unsupportedKeywords(schema: unknown): string[] {
  const found = new Set<string>();
  const visit = (s: Json): void => {
    if (!isRecord(s)) return;
    for (const k of Object.keys(s)) {
      if (!SUPPORTED_KEYWORDS.includes(k) && !DOC_KEYWORDS.includes(k)) found.add(k);
    }
    if (isRecord(s.properties)) for (const v of Object.values(s.properties)) visit(v);
    if (isRecord(s.additionalProperties)) visit(s.additionalProperties);
    if (isRecord(s.items)) visit(s.items);
  };
  visit(schema);
  return [...found].sort();
}

export function openObjects(schema: unknown, path = ''): string[] {
  if (!isRecord(schema)) return [];
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  const isObject = types.includes('object') || schema.properties !== undefined;
  const open = isObject && schema.additionalProperties !== false && !isRecord(schema.additionalProperties) ? [path || '(top)'] : [];
  const nested = [
    ...Object.entries(isRecord(schema.properties) ? schema.properties : {}).flatMap(([key, sub]) => openObjects(sub, path ? `${path}.${key}` : key)),
    ...openObjects(schema.items, `${path}[]`),
    ...(isRecord(schema.additionalProperties) ? openObjects(schema.additionalProperties, `${path}.*`) : []),
  ];
  return [...open, ...nested];
}
