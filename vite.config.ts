import { defineConfig, loadEnv, type Plugin, type Rollup } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import fs from 'fs';
import pkg from './package.json';

/**
 * Mappen die de dev-server mag serveren.
 *
 * In een git worktree is `node_modules` een symlink naar de hoofdcheckout, die buiten de Vite-root
 * ligt. Vite weigert dan alles wat erdoorheen wordt opgevraagd ("outside of Vite serving allow
 * list") — in de praktijk de @fontsource-woff2-bestanden, waardoor elke worktree-dev met
 * systeemfonts draait in plaats van met Inter. Het ECHTE pad van node_modules toestaan lost dat op;
 * in een gewone checkout valt dat samen met de root en verandert er niets.
 *
 * De realpath staat bewust in een try/catch: deze config wordt óók door `vite build` in CI geladen,
 * en `fs.realpathSync` gooit hard (ENOENT) als node_modules er op dat moment niet is. Zonder vangnet
 * zou dat een onbegrijpelijke configfout geven in plaats van een nette melding. Faalt hij, dan
 * blijft alleen de root over — exact het gedrag van vóór deze toevoeging.
 *
 * Is een pakketmap in die node_modules zelf weer een symlink naar een andere checkout (bijv.
 * `node_modules/@fontsource`), dan ligt ook dat echte pad buiten de lijst. Daarom komen de echte
 * paden van zulke gelinkte pakketten er ook bij.
 */
function allowedFsRoots(): string[] {
  const root = path.resolve(__dirname);
  try {
    const modules = fs.realpathSync(path.resolve(root, 'node_modules'));
    return [root, modules, ...linkedPackageRoots(modules)];
  } catch {
    return [root];
  }
}

function linkedPackageRoots(modules: string): string[] {
  const roots = new Set<string>();
  for (const name of fs.readdirSync(modules)) {
    const entry = path.join(modules, name);
    try {
      if (fs.lstatSync(entry).isSymbolicLink()) roots.add(fs.realpathSync(entry));
    } catch {
      // Een kapotte link levert geen pad op; de rest blijft gelden.
    }
  }
  return [...roots];
}
// @ts-expect-error — dev-port.mjs is plain JS zonder types
import { worktreeRoot, readRecordedPort } from './scripts/dev-port.mjs';
// @ts-expect-error — headless-bundle.mjs is plain JS zonder types
import { STUBBED, stubModuleSource, zustandWithoutReactSource } from './scripts/lib/headless-bundle.mjs';
import { assertNoIfcComparison } from './scripts/lib/ifc-comparison-bundle.mjs';

function ifcComparisonBoundary(): Plugin {
  return {
    name: 'ops-ifc-comparison-boundary',
    apply: 'build',
    generateBundle(_options, bundle) {
      for (const [file, output] of Object.entries(bundle)) {
        if (output.type === 'chunk') assertNoIfcComparison(output.code, file);
      }
    },
  };
}

function preloadAppGraph(): Plugin {
  let base = '/';
  return {
    name: 'ops-preload-app-graph',
    apply: 'build',
    configResolved(config) {
      base = config.base;
    },
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        const chunks = Object.values(ctx.bundle ?? {}).filter((output): output is Rollup.OutputChunk => output.type === 'chunk');
        const byName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
        const walk = (name: string, into: Set<string>) => {
          if (into.has(name)) return;
          into.add(name);
          for (const dependency of byName.get(name)?.imports ?? []) walk(dependency, into);
        };
        const loadedByEntry = new Set<string>();
        for (const chunk of chunks) if (chunk.isEntry) walk(chunk.fileName, loadedByEntry);
        const appGraph = new Set<string>();
        for (const chunk of chunks) {
          if (chunk.moduleIds.some((id) => /[\\/]src[\\/](App\.tsx|startup[\\/]initialSettings\.ts)$/.test(id))) walk(chunk.fileName, appGraph);
        }
        const cssOf = (names: Set<string>) => new Set([...names].flatMap((name) => [...(byName.get(name)?.viteMetadata?.importedCss ?? [])]));
        const entryCss = cssOf(loadedByEntry);
        const scripts = [...appGraph].filter((name) => !loadedByEntry.has(name));
        const styles = [...cssOf(appGraph)].filter((name) => !entryCss.has(name));
        return [
          ...scripts.map((name) => ({ rel: 'modulepreload', href: name })),
          ...styles.map((name) => ({ rel: 'preload', as: 'style', href: name })),
        ].map(({ href, ...attrs }) => ({
          tag: 'link',
          attrs: { ...attrs, crossorigin: true, href: base + href },
          injectTo: 'head' as const,
        }));
      },
    },
  };
}

/**
 * De grens van de workerbundels (#804 stap 4), dezelfde als die van de headless kern (`scripts/lib/headless-bundle.mjs`).
 * De opslagworker laadt de storefabriek voor de heropening van de merge. Daarmee komen `zustand` (dat React importeert
 * voor zijn hook) en, achter dynamische imports in bestandstoegang en `fileSlice.ts`, Tauri en de i18n-UI-config mee. Een
 * worker rekent alleen: `zustand` zonder React, en de modules uit `STUBBED` als stub die bij gebruik gooit, zodat ze niet
 * in de uitvoer van een worker komen. De andere workers raken die modules niet. Alleen de productiebouw: de dev-server
 * laadt een worker met de gewone plugins. Bewijs: `tests/browser/save-worker-production.spec.ts`.
 */
function workerBoundary(): Plugin {
  const prefix = '\0ops-worker:';
  const label = 'a Web Worker';
  const stubbed = (source: string) => (STUBBED as RegExp[]).some((pattern) => pattern.test(source))
    || /[\\/]src[\\/]i18n[\\/]config(\.ts)?$/.test(source);
  return {
    name: 'ops-worker-boundary',
    enforce: 'pre',
    resolveId: (source) => (source === 'zustand' ? `${prefix}zustand` : stubbed(source) ? `${prefix}stub:${source}` : null),
    load: (id) => {
      if (id === `${prefix}zustand`) return zustandWithoutReactSource(label) as string;
      if (id.startsWith(`${prefix}stub:`)) return stubModuleSource(id.slice(prefix.length + 5), label) as string;
      return null;
    },
  };
}

/**
 * Vite-modus van de platformbouw voor de OpenAEC-app op Frappe (issue #307). Alleen
 * `scripts/build-platform.mjs` (`npm run build:platform -- --base /pad/`) bouwt in deze modus; Vite
 * leest dan ook `.env.platform` (bouwvlag `VITE_OPS_PLATFORM`, zie `src/utils/buildFlags.ts`).
 * Alleen in deze modus: `build.manifest` (de site voegt de entry uit `.vite/manifest.json` in) en een
 * eigen uitvoermap, zodat de gewone `npm run build` en de live-deploy ongewijzigd blijven.
 */
const PLATFORM_MODE = 'platform';
const PLATFORM_OUT_DIR = 'dist-platform';

export default defineConfig(({ mode }) => ({
  plugins: [react(), ifcComparisonBoundary(), preloadAppGraph()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __OPS_IFC_MERGE_COMPARISON__: 'false',
    // Per-worktree instance slug (set by scripts/tauri-dev.mjs); '' in a plain
    // build. Used to isolate the auto-save recovery file across worktrees.
    __OPS_DEV_INSTANCE__: JSON.stringify(process.env.OPS_DEV_INSTANCE ?? ''),
    // Bouwvlag van de platformbouw (`src/utils/buildFlags.ts`), in ELKE modus als letterlijke waarde
    // (uit `.env.platform`, anders ''). Vite vervangt `import.meta.env?.X` alleen als X een define is;
    // zonder deze regel blijft de vlag in de gewone bouw een runtime-check en snoeit de bundelaar niets.
    'import.meta.env.VITE_OPS_PLATFORM': JSON.stringify(loadEnv(mode, __dirname, 'VITE_OPS_').VITE_OPS_PLATFORM ?? ''),
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  // Web Workers (nivelleren op de achtergrond, `services/leveling/`): ES-modules, zodat een worker
  // die engine-code met dynamische imports meeneemt ook in de productiebuild bundelt.
  worker: { format: 'es', plugins: () => [workerBoundary(), ifcComparisonBoundary()] },
  server: {
    // Port comes from scripts/tauri-dev.mjs (OPS_DEV_PORT) so the desktop
    // window's devUrl always matches. strictPort makes a clash fail loudly
    // instead of silently drifting to another port — see scripts/tauri-dev.mjs.
    // Poort: launcher zet OPS_DEV_PORT; anders de vastgelegde opsDevPort van dit
    // worktree; anders 3007. readRecordedPort/worktreeRoot gooien nooit (CI: vite
    // build in een .claude-loze checkout). strictPort maakt een clash luid.
    port: Number(process.env.OPS_DEV_PORT) || readRecordedPort(worktreeRoot()) || 3007,
    strictPort: true,
    // Zie allowedFsRoots(): laat de dev-server door de node_modules-symlink van een worktree heen.
    fs: { allow: allowedFsRoots() },
    watch: {
      // Sibling git worktrees under .claude/worktrees/ each carry a full src
      // tree (28 locales × 4 namespaces + all components). Watching them
      // recursively multiplies inotify usage ~10× and blows past
      // fs.inotify.max_user_watches (ENOSPC) once a second dev server starts —
      // the main dev server has no business watching other worktrees. Appended
      // to Vite's defaults (node_modules/.git stay ignored).
      //
      // BELANGRIJK: anker deze paden aan __dirname (de ACTIEVE root) i.p.v. een
      // vrije glob. Een glob als '**/.claude/worktrees/**' matcht namelijk óók de
      // eigen bestanden zodra je de dev-server ván binnen een worktree draait
      // (het root-pad bevat dan zelf '.claude/worktrees/') — dan negeert Vite de
      // hele src-boom en valt HMR volledig stil: je krijgt stilzwijgend verouderde
      // modules geserveerd. Absoluut ankeren negeert alleen worktrees ONDER deze
      // root, dus de ENOSPC-bescherming blijft intact vanuit de hoofdmap.
      ignored: [
        path.resolve(__dirname, '.claude/worktrees') + '/**',
        path.resolve(__dirname, 'dist') + '/**',
        path.resolve(__dirname, PLATFORM_OUT_DIR) + '/**',
      ],
    },
  },
  build: {
    target: 'es2020',
    outDir: mode === PLATFORM_MODE ? PLATFORM_OUT_DIR : 'dist',
    // Alleen in de platformbouw: de site leest hieruit welke entry (JS + CSS) hij invoegt.
    manifest: mode === PLATFORM_MODE,
    rollupOptions: {
      output: {
        // Split large, stable code out of the main entry chunk into separate
        // vendor/data chunks. This is pure output partitioning — no module is
        // made async, so runtime load order/timing is unchanged. The benefit is
        // a smaller main chunk and better browser caching: a vendor bump (or an
        // app-code edit) only invalidates the chunk it touches, not everything.
        manualChunks(id) {
          // Translation JSON: één chunk per taal. Alleen 'en' is statisch
          // geïmporteerd (blijft dus eager); de overige 27 talen worden enkel
          // dynamisch via loadLocale() geïmporteerd en worden daardoor async
          // chunks die pas bij een taalwissel/-detectie geladen worden.
          if (id.includes('/src/i18n/locales/')) {
            const m = id.match(/\/locales\/([^/]+)\//);
            return m ? `locale-${m[1]}` : 'locales';
          }
          // MPP-lezer (CFB-container + fieldmaps, fase 3.8 e1, T8): alleen dynamisch geïmporteerd
          // via de mpp-entry in formatRegistry.ts, dus een eigen chunk houdt hem uit de main graf.
          if (id.includes('/src/services/mpp/')) return 'mpp-reader';
          // XER-lezer: byteparser, kalenderdecoder en semantische reader worden alleen via de
          // registry geladen en blijven samen in een eigen lazy chunk.
          if (id.includes('/src/services/xer/')) return 'xer-reader';
          if (id.includes('/node_modules/')) {
            // React runtime (react, react-dom, its scheduler dep).
            if (
              /\/node_modules\/(react|react-dom|scheduler)\//.test(id) ||
              /\/node_modules\/react@/.test(id)
            ) {
              return 'react-vendor';
            }
            // i18n stack (i18next + react-i18next).
            if (/\/node_modules\/(i18next|react-i18next)\//.test(id)) {
              return 'i18n-vendor';
            }
            // Icon set (lucide-react) — large and tree-shaken but worth isolating.
            if (/\/node_modules\/lucide-react\//.test(id)) {
              return 'icons-vendor';
            }
            // State management (zustand + immer).
            if (/\/node_modules\/(zustand|immer)\//.test(id)) {
              return 'state-vendor';
            }
          }
          return undefined;
        },
      },
    },
  },
}));
