/// <reference types="vite/client" />

/** Injected by `vite.config.ts` from package.json + short SHA. */
declare const __APP_VERSION__: string;

interface ImportMetaEnv {
  readonly VITE_EDGE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
