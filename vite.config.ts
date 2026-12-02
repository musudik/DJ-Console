import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    // Spotify rejects "localhost" redirect URIs; a loopback IP is allowed, so serve on 127.0.0.1
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      // Optional local media backend (see server/). Safe to leave even if it's not running.
      '/api': { target: 'http://localhost:8787', changeOrigin: true },
    },
  },
  build: { target: 'es2020', sourcemap: false },
});
