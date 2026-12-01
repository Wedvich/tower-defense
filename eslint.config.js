// Lint rules that enforce the layer boundaries in docs/ARCHITECTURE.md.
// Do not loosen these to make a change pass. Propose an `architecture` issue instead.
import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// Render and UI may only use the simulation's public API (src/sim/index.ts).
const simInternals = {
  group: ['**/sim/*', '!**/sim/index', '!**/sim/index.ts'],
  message: 'Import from the simulation\'s public API (src/sim/index.ts), not its internals.',
};

export default defineConfig([
  globalIgnores(['.claude/', 'dist/', 'coverage/', 'test-results/', 'playwright-report/', 'blob-report/']),

  js.configs.recommended,
  tseslint.configs.recommended,

  {
    languageOptions: {
      globals: { ...globals.browser },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/consistent-type-imports': 'error',
      // Hot paths must not create a closure per call.
      'no-restricted-syntax': ['error', {
        selector: "CallExpression[callee.property.name='forEach']",
        message: 'Use for..of, or an indexed for loop when you need the index (for..of over .entries() can allocate a pair per item).',
      }],
    },
  },

  // Simulation: pure, deterministic TypeScript.
  {
    files: ['src/sim/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        paths: [{ name: 'three', message: 'The simulation must not depend on Three.js.' }],
        patterns: [
          { group: ['three/*'], message: 'The simulation must not depend on Three.js.' },
          { group: ['**/render', '**/render/*', '**/ui', '**/ui/*', '**/main', '**/main.ts'], message: 'The simulation must not depend on render, UI or the entry point.' },
        ],
      }],
      'no-restricted-globals': ['error',
        ...['window', 'document', 'navigator', 'localStorage', 'sessionStorage', 'performance',
          'requestAnimationFrame', 'setTimeout', 'setInterval', 'queueMicrotask', 'fetch', 'Date']
          .map((name) => ({ name, message: 'The simulation is pure: no DOM, timers, wall clock or I/O. Use the Time singleton.' })),
      ],
      'no-restricted-properties': ['error',
        { object: 'Math', property: 'random', message: 'Use the seeded Rng singleton so the simulation stays deterministic.' },
        { object: 'Date', property: 'now', message: 'Use the Time singleton.' },
        { object: 'performance', property: 'now', message: 'Use the Time singleton.' },
      ],
    },
  },

  // Renderer: reads the world, never imports UI.
  {
    files: ['src/render/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          simInternals,
          { group: ['**/ui', '**/ui/*'], message: 'Render must not depend on UI. Wire them together in src/main.ts.' },
        ],
      }],
    },
  },

  // UI: HTML/CSS overlay, talks to the sim through selectors and commands only.
  {
    files: ['src/ui/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        paths: [{ name: 'three', message: 'UI must not depend on Three.js.' }],
        patterns: [
          simInternals,
          { group: ['three/*'], message: 'UI must not depend on Three.js.' },
          { group: ['**/render', '**/render/*'], message: 'UI must not depend on render. Wire them together in src/main.ts.' },
        ],
      }],
    },
  },

  // Tests and tool configs run in Node.
  {
    files: ['tests/**/*.ts', '*.config.ts', '*.config.js', 'scripts/**/*.js', 'scripts/**/*.mjs'],
    languageOptions: {
      globals: { ...globals.node },
    },
  },
]);
