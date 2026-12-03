self.onmessage = async ({ data }: MessageEvent<Uint8Array>) => {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data as Uint8Array<ArrayBuffer>));
  self.postMessage(Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join(''));
};
