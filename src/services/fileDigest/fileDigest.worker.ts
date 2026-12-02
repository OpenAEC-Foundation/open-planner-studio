export type FileDigestRequest = { readonly id: number; readonly file: Blob };
export type FileDigestResponse = { readonly ready: true } | { readonly id: number; readonly hex: string | null };

const hexOf = (digest: ArrayBuffer): string => Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');

async function answer({ id, file }: FileDigestRequest): Promise<FileDigestResponse> {
  try {
    return { id, hex: hexOf(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())) };
  } catch {
    return { id, hex: null };
  }
}

self.onmessage = ({ data }: MessageEvent<FileDigestRequest>) => {
  void answer(data).then(response => self.postMessage(response));
};
self.postMessage({ ready: true } satisfies FileDigestResponse);
