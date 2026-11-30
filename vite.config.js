import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Serves the read-only Jira/Tempo report under /api while the Vite server runs.
// The credentials live in .env and never reach the browser bundle.
function jiraApiPlugin() {
  const mount = async (server) => {
    const { createApiHandler } = await import('./server/api.js')
    const handler = createApiHandler()
    server.middlewares.use((req, res, next) => {
      if (!req.url?.startsWith('/api/')) {
        next()
        return
      }
      handler(req, res).catch((error) => {
        res.statusCode = 500
        res.setHeader('content-type', 'application/json; charset=utf-8')
        res.end(JSON.stringify({ error: error?.message || String(error) }))
      })
    })

    // Vite only restarts for config changes; server/ is imported once and would
    // stay stale after an edit (same class of bug as the WSL watcher one).
    if (server.watcher) {
      const backend = resolve(server.config.root, 'server')
      server.watcher.add(backend)
      server.watcher.on('change', (file) => {
        if (file.startsWith(backend) && typeof server.restart === 'function') {
          server.restart()
        }
      })
    }
  }
  return {
    name: 'bita-api',
    configureServer: mount,
    configurePreviewServer: mount,
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), jiraApiPlugin()],
  server: {
    // 5173 puede quedar ocupado por un socket huerfano de WSL; fijamos el puerto
    // para que la URL sea siempre la misma. strictPort avisa si esta tomado.
    port: 5174,
    strictPort: true,
    // WSL sobre /mnt/c (DrvFs) no propaga inotify: sin polling, Vite sirve
    // código viejo indefinidamente tras editar los archivos.
    watch: { usePolling: true, interval: 300 },
  },
})
