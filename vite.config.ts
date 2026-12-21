import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/** The packaged page may load only its own files and talk only to a language model on this computer. */
const contentSecurityPolicy: Plugin = {
  name: 'content-security-policy', apply: 'build',
  transformIndexHtml: () => [{ tag: 'meta', injectTo: 'head-prepend', attrs: { 'http-equiv': 'Content-Security-Policy', content: "default-src 'self'; script-src 'self'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self' http://127.0.0.1:11434; object-src 'none'; base-uri 'none'; form-action 'none'" } }],
}

// Relative asset paths work both from file:// inside Electron and from a sub-folder on a web server.
export default defineConfig({ base: './', plugins: [react(), contentSecurityPolicy], build: { chunkSizeWarningLimit: 3000 } })
