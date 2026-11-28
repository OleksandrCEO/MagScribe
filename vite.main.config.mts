import { defineConfig } from 'vite';

// https://vitejs.dev/config
export default defineConfig({
  // ESM-only and finding its native library next to itself, the local engine's binding is imported at runtime
  // instead of bundled; forge.config.ts ships it in node_modules. See src/local.ts.
  build: { rolldownOptions: { external: ['transcribe-cpp'] } },
});
