import { defineConfig } from 'vite';

export default defineConfig({
  // Chemins relatifs : le site fonctionne a la racine ou dans un sous-dossier (GitHub Pages).
  base: './',
  server: {
    host: '0.0.0.0',
    port: 3000,
    allowedHosts: ['56gq89t8zx-3000.agent37.app'],
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
  },
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 1500,
  },
});
