import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': { target: 'https://localhost:4550', secure: false, changeOrigin: true },
      '/proxy': { target: 'https://localhost:4550', secure: false, changeOrigin: true }
    }
  },
  build: { outDir: 'dist', sourcemap: false }
});
