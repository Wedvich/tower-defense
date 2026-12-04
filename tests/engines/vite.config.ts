import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// The engine hash page (#496): its own root and output, so it never touches the game's build in dist/.
export default defineConfig({
  root: fileURLToPath(new URL('./page', import.meta.url)),
  base: './',
  publicDir: false,
  logLevel: 'warn',
  build: {
    outDir: fileURLToPath(new URL('../../dist/engines', import.meta.url)),
    emptyOutDir: true,
    target: 'es2023',
  },
});
