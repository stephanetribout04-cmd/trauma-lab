import { defineConfig, type Plugin } from 'vite';
import { CURRENT_VERSION, LATEST_PATCH } from './src/modules/MenuAndPatchManager/patchNotes';

/**
 * Publie version.json à côté du site (dist/version.json et /version.json en dev).
 * La page le lit au lancement pour afficher la vraie version en ligne.
 */
function versionManifest(): Plugin {
  const json = JSON.stringify({
    version: CURRENT_VERSION,
    codename: LATEST_PATCH.codename,
    date: LATEST_PATCH.date,
  });
  const serve = (res: { setHeader(name: string, value: string): void; end(body: string): void }): void => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(json);
  };
  return {
    name: 'trauma-version-manifest',
    configureServer(server) {
      server.middlewares.use('/version.json', (_req, res) => serve(res));
    },
    configurePreviewServer(server) {
      server.middlewares.use('/version.json', (_req, res) => serve(res));
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: json });
    },
  };
}

export default defineConfig({
  // Chemins relatifs : le site fonctionne a la racine ou dans un sous-dossier (GitHub Pages).
  base: './',
  plugins: [versionManifest()],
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
