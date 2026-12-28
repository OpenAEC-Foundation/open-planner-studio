// @ts-check
//
// Minimale ESLint-flat-config (K-item 28) — bewust GEEN stijlregels.
//
// Deze repo heeft geen formatter en geen stijlconventie in code; die discussie hoort hier niet.
// Wat hier staat is de kleine set regels die dingen vangt die `tsc` niet ziet en die in dit project
// aantoonbaar zijn misgegaan:
//
//   no-floating-promises  — een `Promise` zonder await/catch. De faalmodus is stil: de actie lijkt
//                           te slagen, de fout verdwijnt als unhandled rejection. Dit is de duurste
//                           regel (vereist type-informatie) en de enige reden dat deze config
//                           type-aware is.
//   no-misused-promises   — een async functie als event-handler of in een `if`, waar de Promise
//                           zelf (altijd truthy) wordt gebruikt in plaats van zijn resultaat.
//   no-control-regex      — de klasse waar de NUL-byte in `visibleRows.ts` onder viel: een
//                           stuurteken in een reguliere expressie is bijna altijd per ongeluk.
//   no-restricted-imports — `lucide-react`: elk icoon gaat via `Icon` (`@/components/icons`), de OpenAEC
//                           B2-iconen. Een merge bracht er twee Lucide-iconen terug (#765, ronde 2); die
//                           hebben geen `data-icon`, dus de kleurtests zagen ze niet.
//
// Bewust NIET opgenomen:
//   import/no-cycle       — `npm run verify:cycles` doet dit al, en beter: die kijkt naar de graaf
//                           ná type-erasure (dus geen valse treffers op `import type`) en toont het
//                           volledige pad. Zou hier een tweede, zwakkere bron van waarheid zijn.
//   no-console            — `scripts/` en `tests/` zijn juist gebouwd op console-uitvoer (de
//                           OK/XX-regels ZIJN het testresultaat), en `src/` heeft een eigen log-bus
//                           achter de DebugTerminal. Een regel die overal een uitzondering nodig
//                           heeft, bewaakt niets.
//
// Alleen `src/` wordt getypecheckt door de type-aware regels; `scripts/` en `tests/` vallen onder
// `tsconfig.tests.json` en hebben hun eigen poort (`npm run typecheck`).
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

export default tseslint.config(
  {
    ignores: ['dist/**', 'dist-core/**', 'node_modules/**', 'src-tauri/**', 'public/**', 'tests/**/.*.mjs'],
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    extends: [tseslint.configs.base],
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    plugins: { 'react-hooks': reactHooks },
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      'no-control-regex': 'error',
      'no-restricted-imports': ['error', {
        paths: [{ name: 'lucide-react', message: 'Gebruik <Icon id="…" /> uit @/components/icons (OpenAEC B2-iconen).' }],
      }],
      'react-hooks/exhaustive-deps': 'error',
      'react-hooks/rules-of-hooks': 'error',
    },
  },
  {
    files: [
      'src/components/layout/Ribbon/**', 'src/components/ribbon/ai/**', 'src/components/layout/TitleBar/**',
      'src/components/layout/StatusBar/**', 'src/components/layout/DocumentChrome/**', 'src/components/canvas/ContextMenu.tsx',
      'src/hooks/keyboard/shortcutRegistry.ts', 'src/hooks/keyboard/nativeMenuActions.ts', 'src/hooks/useMacOSMenu.ts',
    ],
    ignores: ['src/components/layout/DocumentChrome/CloseDocumentDialog.tsx'],
    rules: {
      'no-restricted-imports': ['error', {
        paths: [
          { name: 'lucide-react', message: 'Gebruik <Icon id="…" /> uit @/components/icons (OpenAEC B2-iconen).' },
          { name: '@/state/appStore', importNames: ['useAppStore', 'appStoreContext'], message: 'Read with useAppData or readAppData from @/hooks/useCommand; change through a command.' },
          ...['@/state/taskInsertActions', '@/state/relationActions', '@/state/taskBulkActions', '@/components/settings/applySetting', '@/services/mcp/appContext', '@/services/mcp/backup']
            .map((name) => ({ name, message: 'A button changes the app only through a command (run, runCommand or useCommand).' })),
        ],
        patterns: [{ group: ['@/utils/settingsStore'], importNamePattern: '^save', message: 'A button changes a setting only through a command.' }],
      }],
    },
  },
  {
    files: ['src/components/**/*.tsx'],
    rules: {
      'no-restricted-syntax': ['error', {
        selector: 'MemberExpression[property.name=/^(addTask|deleteTask|pasteTasks|recalculate|removeSequence|updateSequence|setCollapsedGroupKey|setSort|setStatusDate|setTaskCalendar|setTaskWorkRule|setTasksDurationUnit|toggleCollapse|undoHistoryEvent|undoScheduleShift)$/]',
        message: 'A button changes the plan only through a command (run, runner or runShowingRefusal from @/state/runCommand).',
      }],
    },
  },
  {
    // De oude Lucide-iconen zolang de B2-iconen achter de vlag `b2-icons` staan: alleen deze tabel mag lucide-react laden.
    files: ['src/components/icons/lucideMapping.ts'],
    rules: { 'no-restricted-imports': 'off' },
  },
);
