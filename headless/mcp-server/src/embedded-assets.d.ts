declare module 'ops:embedded-assets' {
  export const EMBEDDED_ASSETS: Readonly<Record<string, string>>;
}

declare module 'ops:report-files' {
  export const REPORT_FILES: Readonly<Record<string, string>>;
  export const REPORT_LOCALES: Readonly<Record<string, string>>;
}

declare module 'ops:ifcx-save' {
  export const IFCX_SAVE_WASM: string;
}
