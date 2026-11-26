import { test } from 'node:test'
import assert from 'node:assert/strict'
import { safeName, classify, keyFor } from '../server/uploads.js'

test('safeName: ascii, lower-case, keeps the extension, never empty', () => {
  assert.equal(safeName('Figma workshop practice file.fig'), 'figma-workshop-practice-file.fig')
  assert.equal(safeName('Café menu (final) v2.PDF'), 'cafe-menu-final-v2.pdf')
  assert.equal(safeName('../../etc/passwd'), 'etc-passwd')
  assert.equal(safeName(''), 'file')
})

test('classify: images by type, files by extension, the rest refused', () => {
  assert.equal(classify('photo.HEIC', 'image/heic'), 'image')
  assert.equal(classify('slides.pptx', 'application/octet-stream'), 'file')
  assert.equal(classify('evil.html', 'text/html'), null)
  assert.equal(classify('script.svg', 'image/svg+xml'), null)
})

test('keyFor: year/month/random, .webp for images, the safe name for files', () => {
  const now = new Date('2026-11-04T12:00:00Z')
  assert.equal(keyFor('image', 'Photo.jpg', now, 'abc'), '2026/11/abc.webp')
  assert.equal(keyFor('file', 'My Deck.pptx', now, 'abc'), '2026/11/abc-my-deck.pptx')
  assert.match(keyFor('image', 'x.png'), /^\d{4}\/\d{2}\/[A-Za-z0-9_-]{12}\.webp$/)
})

test('POST /copy: an outside image is fetched, shrunk and stored; our own address comes back as it is; bad addresses refused', async () => {
  const [{ default: express }, { default: sharp }, { uploadsRouter }] = await Promise.all([import('express'), import('sharp'), import('../server/uploads.js')])
  const png = await sharp({ create: { width: 30, height: 20, channels: 3, background: '#fff' } }).png().toBuffer()
  const puts = [], records = []
  const store = { put: async (key, bytes, type) => { puts.push({ key, type, n: bytes.length }); return `https://img.example/${key}` }, keyOf: (u) => (u.startsWith('https://img.example/') ? u.slice(20) : null) }
  const library = { add: (e) => { records.push(e); return e } }
  const fetchImpl = async (url) => (url.endsWith('nope.png') ? { ok: false, status: 404 } : { ok: true, headers: new Headers({ 'content-type': 'image/png' }), arrayBuffer: async () => png })
  const app = express().use('/api/uploads', uploadsRouter({ store, auth: (_q, _s, n) => n(), sharp, library, actor: () => 'Alex', fetchImpl }))
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)) })
  const base = `http://localhost:${server.address().port}/api/uploads/copy`
  const post = async (url) => { const r = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) }); return [r.status, await r.json()] }
  const [s1, copied] = await post('https://pictures.example.org/photos/Team%20photo.JPG')
  assert.equal(s1, 200); assert.match(copied.url, /^https:\/\/img\.example\/\d{4}\/\d{2}\/[A-Za-z0-9_-]{12}\.webp$/); assert.deepEqual([copied.kind, copied.name, copied.width], ['image', 'team-photo.webp', 30])
  assert.equal(puts[0].type, 'image/webp'); assert.deepEqual([records[0].by, records[0].from], ['Alex', 'https://pictures.example.org/photos/Team%20photo.JPG'])
  assert.deepEqual(await post('https://img.example/2026/11/abc.webp'), [200, { url: 'https://img.example/2026/11/abc.webp', kind: 'image', ours: true }])
  assert.equal((await post('http://pictures.example.org/a.png'))[0], 400)
  assert.equal((await post('https://10.0.0.1/a.png'))[0], 400)
  assert.equal((await post('https://pictures.example.org/nope.png'))[0], 422)
  server.close()
})
