import { cloudflare } from '@cloudflare/vite-plugin';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// One build produces the SPA (dist/client) and the Worker (dist/taskbuzz*). `vite dev` runs the Worker
// in workerd with local D1 / R2 / Queues, so development matches production behaviour.
export default defineConfig({
  plugins: [react(), tailwindcss(), cloudflare()],
  build: { target: 'es2022', sourcemap: false },
  server: { port: 5173, strictPort: true },
});
