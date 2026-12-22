export function basename(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

export function ensureExtension(path: string, ext: string): string {
  return withOneOfExtensions(path, [ext]);
}

export function withOneOfExtensions(path: string, extensions: readonly string[]): string {
  const lower = path.toLowerCase();
  if (extensions.length === 0 || extensions.some(ext => lower.endsWith(`.${ext.toLowerCase()}`))) return path;
  return `${path}.${extensions[0]}`;
}

export function extensionOf(name: string): string {
  const base = basename(name);
  const dot = base.lastIndexOf('.');
  return dot < 0 ? '' : base.slice(dot + 1).toLowerCase();
}

export function stripExtension(path: string): string {
  return path.replace(/\.[^.]+$/, '');
}

export function dirnameOf(path: string): string {
  const windowsPath = /^[a-z]:[\\/]|^\\\\/i.test(path);
  const lastSeparator = windowsPath ? Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) : path.lastIndexOf('/');
  return lastSeparator < 0 ? '' : path.slice(0, lastSeparator + 1);
}

export function isIfcxName(name: string | null | undefined): boolean {
  return !!name && /\.ifcx$/i.test(name);
}
