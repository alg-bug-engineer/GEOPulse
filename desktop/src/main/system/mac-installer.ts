import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { createReadStream } from 'node:fs'
import type { AutoUpdater } from 'electron'
import type { DownloadedUpdate } from './update-download'

// Squirrel.Mac accepts a feed URL, not a local ZIP path. The feed exists only
// while staging the one previously verified ZIP, after a user requests restart.
export async function stageMacUpdate(
  updater: AutoUpdater,
  release: DownloadedUpdate,
  signal: AbortSignal
): Promise<void> {
  if (signal.aborted || release.format !== 'zip') throw Error('Update unavailable')
  const key = '/' + randomBytes(32).toString('hex')
  const file = key + '/update.zip'
  let address = ''
  const server = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    if (
      (req.method !== 'GET' && req.method !== 'HEAD') ||
      req.headers.host !== address ||
      ![key, file].includes(req.url || '')
    ) {
      res.writeHead(404).end()
      return
    }
    if (req.url === key) {
      const data = JSON.stringify({
        url: 'http://' + address + file,
        name: release.version,
        version: release.version,
        notes: release.notes,
        sha256: release.sha256,
        size: release.size
      })
      res
        .writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) })
        .end(data)
      return
    }
    res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': release.size })
    if (req.method === 'HEAD') {
      res.end()
      return
    }
    const stream = createReadStream(release.path)
    stream.on('error', () => res.destroy())
    res.on('close', () => stream.destroy())
    stream.pipe(res)
  })
  return new Promise<void>((resolve, reject) => {
    const finish = (err?: Error) => {
      clearTimeout(timeout)
      signal.removeEventListener('abort', fail)
      updater.off('update-downloaded', done)
      updater.off('update-not-available', fail)
      updater.off('error', fail)
      server.close()
      server.closeAllConnections()
      if (err) reject(err)
      else resolve()
    }
    const done = () => finish()
    const fail = () => finish(Error('Failed to stage macOS update'))
    const timeout = setTimeout(fail, 3 * 60 * 1000)
    signal.addEventListener('abort', fail, { once: true })
    server.once('error', fail)
    server.listen(0, '127.0.0.1', () => {
      const port = server.address()
      if (!port || typeof port === 'string' || signal.aborted) return fail()
      address = '127.0.0.1:' + port.port
      updater.once('error', fail)
      updater.once('update-not-available', fail)
      updater.once('update-downloaded', done)
      try {
        updater.setFeedURL({ url: 'http://' + address + key, serverType: 'default' })
        updater.checkForUpdates()
      } catch {
        fail()
      }
    })
  })
}
