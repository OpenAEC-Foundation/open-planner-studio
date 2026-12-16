import type { ReadyStoredExtension } from './types';

const publishedPackages: Record<string, string> = {
  'noto-sans-jp@1.0.0': '945d5a3ee9056f629765c4b3e2b1bfddd94263807ed3a60ea75f020e1bd59e4d',
  'noto-sans-kr@1.0.0': '9f1162cc4396f0cc03b99198d714bd65268af37214313757a15bc503b2084720',
  'noto-sans-sc@1.0.0': 'c2534b5f6bfb1ff6ee8fc765aab3a92c683e6d8d4d01ba3d9f44a670e17c92ec',
  'tutorials@1.2.0': '0b7170c7cd18676b43899409794e53cb600dc10071bcf07763ff3f1243413985',
  'tutorials@1.2.1': '8c1fe68ef80820165a2f8ab37b12ead55f6f9c4e5dd95c84ce537227024a1fb5',
  'tutorials@1.2.2': 'd9284f753fb192824cbab22546a2ba1b32d640e2f88c8401dc2c2596e057ddcf',
  'tutorials@1.2.3': 'f8a117cf9f6472e696e54d8141593060ba5a8f6eb8898fad88405e3a2898c567',
  'tutorials@1.2.4': '8a7343b0872b3450e54c9e552da0842bec806510d2354a97155d2beb1aa8a9c5',
  'tutorials@1.3.0': '69b0d13e41ba45a6d979a33623869c409b037fd0aacd33f4e5744965ae2ba185',
  'tutorials@1.3.1': '83be032da8755bd32cb7d0673204b8c7cf8ed67e3cf2fb604b4441eb01ee1a87',
  'tutorials@1.3.2': 'a8e9bb6ac6d1ce7953e258ec6f28b55ccb0604c0fcf5171919e1c01c5f236e22',
  'tutorials@1.3.3': '1d4f7fe0416518b12346754457378b69ec5ef7384ffbb2381e9decd390d243ba',
  'voorbeeld-takenlijst-importer@1.0.0': 'df85f50a19a14a7572a3c8e02188288f59912e23621554da767f894371dc57c2',
};

export async function isCatalogInstallation(ext: ReadyStoredExtension, digest: (bytes: Uint8Array) => Promise<string>): Promise<boolean> {
  if (ext.catalogInstalled !== undefined) return ext.catalogInstalled;
  const expected = publishedPackages[`${ext.id}@${ext.manifest.version}`];
  if (!expected) return false;
  const assets = ext.assets ?? {};
  const files = await Promise.all(Object.keys(assets).sort().map(async name => [name, await digest(assets[name])]));
  return expected === await digest(new TextEncoder().encode(JSON.stringify([ext.manifest, ext.mainCode, files])));
}
