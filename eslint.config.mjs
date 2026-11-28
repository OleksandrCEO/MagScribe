import js from '@eslint/js';
import { createTypeScriptImportResolver } from 'eslint-import-resolver-typescript';
import { flatConfigs as importConfigs } from 'eslint-plugin-import-x';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import { config, configs as tsConfigs } from 'typescript-eslint';

// ESLint 10, flat config; import-x stands in for eslint-plugin-import, which stops at ESLint 9. The one addition that matters is eslint-plugin-react-hooks: the hook rules are the
// only tool that catches the class of mistake App.tsx can make — a stale closure in an effect, a dependency
// that is really a ref, a load started from a callback that captured the previous render.
export default config(
  { ignores: ['.vite/', 'out/', 'dist/', '.direnv/', '.claude/'] }, // .claude/worktrees holds other checkouts
  {
    // Named explicitly: without it `eslint .` would only discover the .js files.
    files: ['**/*.{ts,tsx,mts,js,mjs}'],
    extends: [
      js.configs.recommended,
      tsConfigs.recommended,
      importConfigs.recommended,
      importConfigs.electron,
      importConfigs.typescript,
      reactHooks.configs.flat['recommended-latest'],
    ],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    settings: { 'import-x/resolver-next': [createTypeScriptImportResolver({ project: './tsconfig.json' })] },
  },
);
