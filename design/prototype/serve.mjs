// Only prototype assets are public. The development workspace also contains local configuration.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'

const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/wardrobe.png', ['../../docs/assets/wardrobe-presentation-still-life.png', 'image/png']],
])

const port = Number(process.argv[2] || 5180)
createServer(async (req, res) => {
  const asset = assets.get((req.url || '/').split('?')[0])
  if (!asset || !['GET', 'HEAD'].includes(req.method)) {
    res.writeHead(404).end()
    return
  }
  try {
    const body = await readFile(new URL(asset[0], import.meta.url))
    res.writeHead(200, { 'Content-Type': asset[1], 'Cache-Control': 'no-cache' }).end(req.method === 'HEAD' ? undefined : body)
  } catch {
    res.writeHead(500).end()
  }
}).listen(port, '127.0.0.1', () => console.log('Graphite prototype: http://127.0.0.1:' + port))
