import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { packs } from './src/lib/stickerPacks.js'

function releasePolicy(mode) {
  const test = mode === 'render-test'
  const host = test ? 'whisper-mls-test.onrender.com' : 'whisper-593j.onrender.com'
  const media = "https://" + host + " https://res.cloudinary.com"
  const gifs = ['i','media','media0','media1','media2','media3','media4'].map(name => 'https://' + name + '.giphy.com').join(' ')
  return {
    name: 'whisper-release-policy',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        // Only the pre-paint theme bootstrap may run inline. Hash the actual
        // built text after browser newline normalization, including whitespace.
        const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
        if (scripts.length !== 1) throw Error('Unexpected inline script in release shell')
        const hash = createHash('sha256').update(scripts[0][1].replace(/\r\n?/g,'\n')).digest('base64')
        const policy = [
          "default-src 'none'", "base-uri 'none'", "object-src 'none'", "form-action 'none'",
          "script-src 'self' 'wasm-unsafe-eval' 'sha256-" + hash + "'", "script-src-attr 'none'",
          "worker-src 'self'", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
          "font-src 'self' https://fonts.gstatic.com",
          "img-src 'self' data: blob: " + media + ' ' + gifs,
          "media-src 'self' data: blob: " + media,
          "connect-src 'self' blob: " + media + " wss://" + host +
            " https://identitytoolkit.googleapis.com https://securetoken.googleapis.com" +
            " https://firebaseinstallations.googleapis.com https://fcmregistrations.googleapis.com https://api.giphy.com " + gifs,
        ].join('; ')
        const charset = '<meta charset="UTF-8" />'
        if (!html.includes(charset)) throw Error('Missing release charset')
        return html.replace(charset, charset + '\n    <meta http-equiv="Content-Security-Policy" content="' + policy + '" />')
      },
    },
  }
}

function offlineShell() {
  return {
    name: 'whisper-offline-shell',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const files = Object.keys(bundle).filter((file) => file.startsWith('assets/') || file === 'index.html').sort()
      const worker = readFileSync(new URL('./app-shell-worker.js', import.meta.url), 'utf8')
      const hash = createHash('sha256')
      for (const pack of packs) for (const { url } of pack.items) {
        files.push(url.slice(1))
        hash.update(readFileSync(new URL('./public' + url, import.meta.url)))
      }
      const version = hash.update(JSON.stringify(files)).update(bundle['index.html'].source).update(worker).digest('hex').slice(0, 16)
      this.emitFile({ type: 'asset', fileName: 'offline-shell.js', source: worker.replaceAll('__WHISPER_SHELL__', JSON.stringify({ cache: `whisper-shell-${version}`, files })) })
    },
  }
}

const localBackend = {
  target: 'http://127.0.0.1:5000',
  changeOrigin: true,
  configure(proxy) {
    const forwardSameOrigin = (outgoing, incoming) => {
      const origin = incoming.headers.origin
      const host = incoming.headers.host
      if (host && origin === `http://${host}`) outgoing.removeHeader('origin')
    }
    proxy.on('proxyReq', forwardSameOrigin)
    proxy.on('proxyReqWs', forwardSameOrigin)
  },
}

export default defineConfig(({ mode, command }) => ({
  ...(command === "build" && mode !== "mls-stage" && {
    define: { 'import.meta.env.VITE_MLS_REQUIRED': JSON.stringify("true") },
  }),
  plugins: [react(), mode !== "mls-stage" && releasePolicy(mode), offlineShell()],
  worker: { format: "es" },
  build: { target: "esnext", rollupOptions: { external: [
    "@hpke/chacha20poly1305", "@hpke/dhkem-x448", "@hpke/ml-kem", "@hpke/hybridkem-x-wing",
    "@noble/curves/ed25519.js","@noble/curves/ed448.js", /^@noble\/post-quantum\//,
  ] } },
  ...(mode === 'mls-stage' && {
    envDir: false,
    define: { 'import.meta.env.VITE_API_URL': JSON.stringify('') },
    worker: { format: 'es' },
    build: { outDir: 'node_modules/.cache/whisper-mls-stage', target: 'esnext' },
    preview: { host: '127.0.0.1', proxy: { '/api': localBackend, '/socket.io': { ...localBackend, ws: true } } },
  }),
  server: {
    proxy: {
      '/api': localBackend,
      '/socket.io': { ...localBackend, ws: true },
    },
  },
}))
