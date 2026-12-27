import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

function offlineShell() {
  return {
    name: 'whisper-offline-shell',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const files = Object.keys(bundle).filter((file) => file.startsWith('assets/') || file === 'index.html').sort()
      const worker = readFileSync(new URL('./app-shell-worker.js', import.meta.url), 'utf8')
      const version = createHash('sha256').update(JSON.stringify(files)).update(bundle['index.html'].source).update(worker).digest('hex').slice(0, 16)
      this.emitFile({ type: 'asset', fileName: 'offline-shell.js', source: worker.replaceAll('__WHISPER_SHELL__', JSON.stringify({ cache: `whisper-shell-${version}`, files })) })
    },
  }
}

export default defineConfig({
  plugins: [react(), offlineShell()],
})
