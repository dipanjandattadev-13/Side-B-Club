import js from '@eslint/js';
import globals from 'globals';
import prettier from 'eslint-config-prettier';

export default [
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      'test-results/**',
      'coverage/**',
      'playwright-report/**',
      'blob-report/**',
      'public/**',
      // Large generated SVG data file (no hand edits, not lintable line by line).
      'src/art/stitch-art.js',
    ],
  },
  js.configs.recommended,
  {
    files: ['src/**/*.js'],
    languageOptions: { ecmaVersion: 2025, sourceType: 'module', globals: globals.browser },
  },
  {
    files: ['admin/**/*.js'],
    languageOptions: { ecmaVersion: 2025, sourceType: 'module', globals: globals.browser },
  },
  {
    files: ['shared/**/*.js'],
    // Shared by browser and Node: allow both global sets, import attributes (JSON).
    languageOptions: {
      ecmaVersion: 2025,
      sourceType: 'module',
      parserOptions: { ecmaFeatures: {} },
      globals: { ...globals.browser, ...globals.node },
    },
  },
  {
    files: ['server/**/*.js', 'api/**/*.js', 'scripts/**/*.mjs', '*.js', '*.mjs', 'tests/**/*.js', 'tests/**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2025,
      sourceType: 'module',
      globals: { ...globals.node, ...globals.browser },
    },
  },
  {
    // Tests drive a browser (page.evaluate) and run in Node.
    files: ['tests/**/*.js', 'tests/**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2025,
      sourceType: 'module',
      globals: { ...globals.node, ...globals.browser },
    },
  },
  {
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
      'no-empty': ['error', { allowEmptyCatch: true }],
      eqeqeq: ['error', 'smart'],
      'prefer-const': 'error',
      'no-var': 'error',
    },
  },
  prettier,
];
