/* SIDE B CLUB - admin app build (admin/vite.config.js).
   A completely separate Vite build from the public site: it reads only the
   files in admin/ and writes to dist/admin with base "/admin/". Nothing here
   can be imported by the public bundle, and the admin bundle is only
   reachable at /admin/ (noindex, no-store - see vercel.json). */

import { defineConfig } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: here,
  base: '/admin/',
  publicDir: false,
  plugins: [
    {
      name: 'side-b-admin-noindex',
      transformIndexHtml(html) {
        return html.replace('</title>', '</title>\n    <meta name="robots" content="noindex, nofollow, noarchive" />');
      },
    },
  ],
  build: {
    outDir: path.resolve(here, '../dist/admin'),
    emptyOutDir: true,
    assetsInlineLimit: 0,
    rollupOptions: {
      input: path.resolve(here, 'index.html'),
    },
  },
});
