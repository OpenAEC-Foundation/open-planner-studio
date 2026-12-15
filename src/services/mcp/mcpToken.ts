import { loadMcpToken, saveMcpToken } from '@/utils/settingsStore';

export function generateToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let hex = '';
  for (const b of bytes) hex += b.toString(16).padStart(2, '0');
  return hex;
}

export function ensureMcpToken(): string {
  const existing = loadMcpToken();
  if (existing) return existing;
  const token = generateToken();
  saveMcpToken(token);
  return token;
}

export function regenerateMcpToken(): string {
  const token = generateToken();
  saveMcpToken(token);
  return token;
}
