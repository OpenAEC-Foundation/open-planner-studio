import { core } from "ext:core/mod.js";
import { op_random } from "ext:core/ops";

const web = (name) => core.loadExtScript(`ext:deno_web/${name}.js`);

const { DOMException } = web("01_dom_exception");
const event = web("02_event");
const timers = web("02_timers");
const abort = web("03_abort_signal");
const { atob, btoa } = web("05_base64");
const { URL, URLSearchParams } = web("00_url");
const { TextDecoder, TextEncoder } = web("08_text_encoding");
const { Blob, File } = web("09_file");
const { ReadableStream, TransformStream, WritableStream } = web("06_streams");
const { CompressionStream, DecompressionStream } = web("14_compression");
const { structuredClone } = web("02_structured_clone");
const { Console } = web("01_console");

const QUOTA = 65536;

function getRandomValues(array) {
  if (!(array instanceof Int8Array || array instanceof Uint8Array || array instanceof Uint8ClampedArray
    || array instanceof Int16Array || array instanceof Uint16Array || array instanceof Int32Array
    || array instanceof Uint32Array || array instanceof BigInt64Array || array instanceof BigUint64Array)) {
    throw new DOMException("The array is not an integer typed array.", "TypeMismatchError");
  }
  if (array.byteLength > QUOTA) {
    throw new DOMException(`The array holds more than ${QUOTA} bytes.`, "QuotaExceededError");
  }
  op_random(new Uint8Array(array.buffer, array.byteOffset, array.byteLength));
  return array;
}

function randomUUID() {
  const bytes = getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

event.saveGlobalThisReference(globalThis);

const globals = {
  AbortController: abort.AbortController,
  AbortSignal: abort.AbortSignal,
  atob,
  Blob,
  btoa,
  clearInterval: timers.clearInterval,
  clearTimeout: timers.clearTimeout,
  CompressionStream,
  console: new Console((message) => core.print(message, true)),
  crypto: { getRandomValues, randomUUID },
  CustomEvent: event.CustomEvent,
  DecompressionStream,
  DOMException,
  ErrorEvent: event.ErrorEvent,
  Event: event.Event,
  EventTarget: event.EventTarget,
  File,
  ReadableStream,
  reportError: event.reportError,
  setInterval: timers.setInterval,
  setTimeout: timers.setTimeout,
  structuredClone,
  TextDecoder,
  TextEncoder,
  TransformStream,
  URL,
  URLSearchParams,
  WritableStream,
};

for (const [name, value] of Object.entries(globals)) {
  Object.defineProperty(globalThis, name, { value, writable: true, configurable: true, enumerable: false });
}
