export function equalByteSpan(left: Uint8Array, from: number, right: Uint8Array, at: number, length: number): boolean {
  const a = new DataView(left.buffer, left.byteOffset + from, length);
  const b = new DataView(right.buffer, right.byteOffset + at, length);
  const words = length - length % 4;
  for (let i = 0; i < words; i += 4) if (a.getUint32(i) !== b.getUint32(i)) return false;
  for (let i = words; i < length; i++) if (left[from + i] !== right[at + i]) return false;
  return true;
}
