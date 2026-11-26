// Images and files for articles (the sutomi edition of Platen's server/uploads.js). POST /api/uploads with the file as the raw body,
// its MIME type in Content-Type and the original name in X-File-Name. An image is straightened from its EXIF
// rotation, shrunk to at most MAX_WIDTH wide and re-encoded as WebP by sharp, so a phone photo of several
// megabytes becomes a page-friendly file; anything else on the allow-list is stored as it is and served as a
// download. Keys are year/month/random so names never collide and nothing can be guessed.
import { Router } from 'express'
import express from 'express'
import { randomBytes } from 'crypto'
import { extname } from 'path'

/** Where a copy may be fetched from: a public https host, never an address inside the network. */
export const REMOTE_IMAGE = /^https:\/\/(?!localhost)(?:[a-z0-9-]+\.)+(?!lan\b|local\b|internal\b)[a-z]{2,}(?::\d+)?(?:\/|$)/i

export const MAX_WIDTH = 1600
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024
export const MAX_FILE_BYTES = 25 * 1024 * 1024
export const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/heic', 'image/heif', 'image/tiff'])
// files served as downloads
export const FILE_EXTENSIONS = new Set(['.pdf', '.fig', '.zip', '.pptx', '.key', '.txt', '.csv', '.ics', '.md', '.docx', '.xlsx', '.sketch'])
// what a bucket serves the file as (local disk works it out from the name); the rest are a plain download
const MIME = { '.pdf': 'application/pdf', '.zip': 'application/zip', '.txt': 'text/plain', '.csv': 'text/csv', '.ics': 'text/calendar', '.md': 'text/markdown', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
export const mimeFor = (name) => MIME[extname(String(name || '')).toLowerCase()] || 'application/octet-stream'

/** "Figma workshop practice file.fig" → "figma-workshop-practice-file.fig": ascii, lower-case, short, keeps the extension. */
export function safeName(name) {
  const ext = extname(String(name || '')).toLowerCase().replace(/[^a-z0-9.]/g, '')
  const stem = String(name || '').slice(0, -ext.length || undefined).normalize('NFKD').replace(/[^\x20-\x7e]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'file'
  return stem + ext
}

/** image | file | null (refused), from the MIME type and the name. */
export function classify(name, type) {
  if (IMAGE_TYPES.has(String(type || '').toLowerCase())) return 'image'
  if (FILE_EXTENSIONS.has(extname(String(name || '')).toLowerCase())) return 'file'
  return null
}

/** Storage key: 2026/11/k3jx9...-name.ext (an image's name is replaced by .webp). */
export function keyFor(kind, name, now = new Date(), rand = randomBytes(9).toString('base64url')) {
  const y = now.getUTCFullYear(); const m = String(now.getUTCMonth() + 1).padStart(2, '0')
  return kind === 'image' ? `${y}/${m}/${rand}.webp` : `${y}/${m}/${rand}-${safeName(name)}`
}

export function uploadsRouter({ store, auth, sharp, library = null, actor = () => 'unknown', fetchImpl = fetch }) {
  const router = Router()
  /** The image pipeline shared by uploads and copies: straightened, shrunk, WebP, stored, recorded. */
  async function storeImage(bytes, name, type, extra) {
    const image = sharp(bytes, { animated: type === 'image/gif' }).rotate().resize({ width: MAX_WIDTH, withoutEnlargement: true })
    const out = await image.webp({ quality: 82 }).toBuffer({ resolveWithObject: true })
    const key = keyFor('image', name)
    const url = await store.put(key, out.data, 'image/webp')
    const reply = { url, kind: 'image', name: safeName(name).replace(/\.[^.]+$/, '.webp'), size: out.info.size, width: out.info.width, height: out.info.height }
    library?.add({ ...reply, key, ...extra })
    return reply
  }

  /**
   * An image somewhere else on the web (an address typed into the editor, a picture in pasted text) is copied into
   * our storage so the page never depends on another site. One of our own addresses comes back as it is.
   */
  router.post('/copy', auth, express.json(), async (req, res) => {
    const url = String(req.body?.url || '').trim()
    if (store.keyOf(url)) return res.json({ url, kind: 'image', ours: true })
    if (!REMOTE_IMAGE.test(url)) return res.status(400).json({ error: 'the image address must be a public https:// link' })
    try {
      const r = await fetchImpl(url, { headers: { 'User-Agent': 'sutomi (image copy)' }, signal: AbortSignal.timeout(20000) })
      if (!r.ok) return res.status(422).json({ error: `that image couldn't be fetched (${r.status})` })
      const bytes = Buffer.from(await r.arrayBuffer())
      if (!bytes.length) return res.status(422).json({ error: 'that image was empty' })
      if (bytes.length > MAX_IMAGE_BYTES) return res.status(413).json({ error: 'that image is over 20 MB' })
      const type = String(r.headers?.get?.('content-type') || '').split(';')[0].trim()
      const name = decodeURIComponent(new URL(url).pathname.split('/').pop() || 'image') || 'image'
      res.json(await storeImage(bytes, name, type, { by: actor(req), from: url }))
    } catch (e) {
      console.error(`[uploads] copy ${url}: ${e.message}`)
      res.status(422).json({ error: "that image couldn't be copied — is the address a picture?" })
    }
  })

  router.post('/', auth, express.raw({ type: () => true, limit: MAX_FILE_BYTES }), async (req, res) => {
    const name = decodeURIComponent(String(req.headers['x-file-name'] || 'file'))
    const type = String(req.headers['content-type'] || '').split(';')[0].trim()
    const kind = classify(name, type)
    if (!kind) return res.status(415).json({ error: `that kind of file isn't accepted (images, or ${[...FILE_EXTENSIONS].join(' ')})` })
    const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)
    if (!bytes.length) return res.status(400).json({ error: 'the file was empty' })
    if (kind === 'image' && bytes.length > MAX_IMAGE_BYTES) return res.status(413).json({ error: 'that image is over 20 MB' })
    try {
      if (kind === 'image') return res.json(await storeImage(bytes, name, type, { by: actor(req) }))
      const key = keyFor('file', name)
      const url = await store.put(key, bytes, mimeFor(name))
      const reply = { url, kind, name: safeName(name), size: bytes.length }
      library?.add({ ...reply, key, by: actor(req) })
      res.json(reply)
    } catch (e) {
      console.error(`[uploads] ${e.message}`)
      res.status(422).json({ error: kind === 'image' ? "that image couldn't be read" : "that file couldn't be stored" })
    }
  })
  return router
}
