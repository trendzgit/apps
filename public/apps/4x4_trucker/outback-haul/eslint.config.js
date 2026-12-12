import js from '@eslint/js';
import globals from 'globals';

// Lint config for the game source, build scripts and tests. Build outputs and downloaded models are skipped.
export default [
  {
    ignores: ['dist/**', 'dist-single/**', 'node_modules/**', 'public/**', 'models/**', 'models-optimized/**', 'basis/**'],
  },
  js.configs.recommended,
  {
    files: ['**/*.js', '**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.node },
    },
    rules: {
      'no-unused-vars': ['error', { args: 'none' }],
    },
  },
];
