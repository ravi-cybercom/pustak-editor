import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';

/**
 * A Content Security Policy for the published site: scripts only from the site itself, data only
 * from the Pustak Supabase project, no plugins, no other site's forms. GitHub Pages cannot send
 * headers, so it goes in a <meta> tag (added to the build only; the dev server needs inline scripts).
 */
function csp(): Plugin {
  const url = /SUPABASE_URL = '([^']+)'/.exec(readFileSync('src/config.ts', 'utf8'))?.[1] ?? '';
  const host = url.replace(/^https:\/\//, '');
  const policy = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' https: data: blob:",
    "font-src 'self'",
    `connect-src 'self' ${url} wss://${host}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
  return {
    name: 'csp',
    apply: 'build',
    // the CSP, and an early connection to the cloud so the first data arrives sooner
    transformIndexHtml: (html) =>
      html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />\n    <link rel="preconnect" href="${url}" crossorigin />`),
  };
}

// GitHub Pages serves the site under /<repo name>/
export default defineConfig({
  base: process.env.BASE_PATH ?? '/pustak-editor/',
  plugins: [react(), csp()],
  build: {
    // libraries in their own files: they rarely change, so the browser keeps them across updates
    rollupOptions: {
      output: {
        manualChunks: (id) => (id.includes('@supabase') ? 'supabase' : id.includes('node_modules/react') ? 'react' : undefined),
      },
    },
  },
});
