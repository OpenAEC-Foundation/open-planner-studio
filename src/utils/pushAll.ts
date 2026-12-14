export function pushAll<T>(dst: T[], src: readonly T[]): void {
  for (let k = 0; k < src.length; k++) dst.push(src[k]);
}
