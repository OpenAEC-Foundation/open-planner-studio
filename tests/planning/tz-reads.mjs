import { appendFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import workerThreads from 'node:worker_threads';

const LOCAL_DATE_METHODS = [
  'getFullYear', 'getMonth', 'getDate', 'getDay', 'getHours', 'getMinutes', 'getTimezoneOffset', 'getYear',
  'setFullYear', 'setMonth', 'setDate', 'setHours', 'setMinutes', 'setYear',
  'toString', 'toDateString', 'toTimeString', 'toLocaleString', 'toLocaleDateString', 'toLocaleTimeString',
];
const ZONED_ISO = /^[+-]?\d{4,6}(-\d{2}(-\d{2})?)?$|\d{2}:\d{2}(:\d{2}(\.\d+)?)?\s*(Z|(GMT|UTC)\s*([+-]\d{2}(:?\d{2})?)?|[+-]\d{2}(:?\d{2})?)$/i;

const READ_SITES_KEPT = 40;
const currentMoments = new WeakSet();
const NOW_IN_LOCAL_TIME = new Set(['localTodayIso', 'localNowOnDayAxis', 'createDefaultCalendar', 'replaceCopyTime']);
const readSites = new Set();

function callerFrame() {
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = 4;
  const stack = new Error().stack ?? '';
  Error.stackTraceLimit = limit;
  return stack.split('\n')[4];
}

function noteRead(api) {
  if (readSites.size >= READ_SITES_KEPT) return;
  const caller = callerFrame()?.trim().replace(/^at /, '').replace(/ \(.*$/, '') ?? '?';
  if (NOW_IN_LOCAL_TIME.has(caller.replace(/^Object\./, '').replace(/ \[as .*\]$/, ''))) return;
  const site = `${api} in ${caller}`;
  if (readSites.has(site)) return;
  readSites.add(site);
  appendFileSync(process.env.OPS_TZ_READS, `${site}\n`);
}

const hasTimeZone = (options) => options !== null && typeof options === 'object' && options.timeZone !== undefined;
const OriginalDate = Date;
const originalParse = Date.parse;
const parsesAsLocal = (value) => typeof value === 'string' && !ZONED_ISO.test(value.trim()) && !Number.isNaN(originalParse.call(OriginalDate, value));

for (const name of LOCAL_DATE_METHODS) {
  const original = Date.prototype[name];
  const takesOptions = name.startsWith('toLocale');
  Object.defineProperty(Date.prototype, name, {
    configurable: true,
    writable: true,
    value: {
      [name](...args) {
        if (!currentMoments.has(this) && !(takesOptions && hasTimeZone(args[1]))) noteRead(`Date#${name}`);
        return original.apply(this, args);
      },
    }[name],
  });
}

const originalToPrimitive = Date.prototype[Symbol.toPrimitive];
Object.defineProperty(Date.prototype, Symbol.toPrimitive, {
  configurable: true,
  value: function (hint) {
    if (hint !== 'number' && !currentMoments.has(this)) noteRead('Date als tekst');
    return originalToPrimitive.call(this, hint);
  },
});

const TracedDate = new Proxy(OriginalDate, {
  construct(target, args, newTarget) {
    if (args.length >= 2 || parsesAsLocal(args[0])) noteRead(`new Date(${args.length >= 2 ? 'jaar, maand, …' : JSON.stringify(args[0])})`);
    if (newTarget === TracedDate) newTarget = target;
    const date = Reflect.construct(target, args, newTarget);
    if (args.length === 0) currentMoments.add(date);
    return date;
  },
  apply(target, self, args) {
    noteRead('Date()');
    return Reflect.apply(target, self, args);
  },
  get(target, key, receiver) {
    if (key === 'parse') {
      return function parse(value) {
        if (parsesAsLocal(value)) noteRead(`Date.parse(${JSON.stringify(value)})`);
        return originalParse.call(target, value);
      };
    }
    return Reflect.get(target, key, receiver);
  },
});
globalThis.Date = TracedDate;

const OriginalDateTimeFormat = Intl.DateTimeFormat;
Intl.DateTimeFormat = new Proxy(OriginalDateTimeFormat, {
  construct(target, args, newTarget) {
    if (!hasTimeZone(args[1])) noteRead('Intl.DateTimeFormat zonder timeZone');
    return Reflect.construct(target, args, newTarget);
  },
  apply(target, self, args) {
    if (!hasTimeZone(args[1])) noteRead('Intl.DateTimeFormat zonder timeZone');
    return Reflect.apply(target, self, args);
  },
});

const OriginalWorker = workerThreads.Worker;
workerThreads.Worker = class TracedWorker extends OriginalWorker {
  constructor(script, options = {}) {
    super(script, { ...options, execArgv: [...(options.execArgv ?? process.execArgv), `--import=${import.meta.url}`] });
  }
};
syncBuiltinESMExports();
