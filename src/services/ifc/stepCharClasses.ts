export const isStepDigit = (c: number): boolean => c >= 0x30 && c <= 0x39;
export const isUpper = (c: number): boolean => (c >= 0x41 && c <= 0x5a) || c === 0x5f;
export const toUpperAscii = (c: number): number => c >= 0x61 && c <= 0x7a ? c - 0x20 : c;
export const isStepNameChar = (c: number): boolean => isStepDigit(c) || isUpper(c) || (c >= 0x61 && c <= 0x7a);
export const isStepSpaceChar = (c: number): boolean => c === 0x20 || (c >= 0x09 && c <= 0x0d);
