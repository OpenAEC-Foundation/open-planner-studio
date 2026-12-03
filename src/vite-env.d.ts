/// <reference types="vite/client" />

declare const __APP_VERSION__: string;
declare const __OPS_DEV_INSTANCE__: string;
declare const __OPS_IFC_MERGE_COMPARISON__: boolean;
declare var __OPS_IFC_FIRST_SAVE_ORACLE__: boolean | undefined;

interface ImportMetaEnv {
  readonly VITE_OPS_PLATFORM?: string;
}
