// The images and files library (the sutomi edition of Platen's server/library.js: no event covers, no home page
// slot, no bucket migration): one record per object in the store — uploads from the editor — carrying the text
// assistive technology needs. `alt` says what the image shows in a
// sentence; `decorative: true` says there is nothing to say (the text beside it already tells the reader) so screen
// readers skip it; `description` is the longer account a slide, poster, chart or diagram needs. The library is the
// one place that text lives: `annotate()` writes it into every <img> on the way out of the API, so a description
// changed here changes everywhere the image appears without rewriting article bodies. `usage()` says where each file is
// used, so nothing in use can be deleted by accident.
import { Router } from 'express'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'fs'
import { dirname } from 'path'
import { randomBytes } from 'crypto'

export const MAX_ALT = 250
export const MAX_DESCRIPTION = 2000
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const clean = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const IMAGE_EXT = /\.(webp|png|jpe?g|gif|avif)$/i

/** Our URL → storage key, for the store in use or the local /uploads path older files still have; anything else null. */
export const keyOfUrl = (url, store) => (store?.keyOf(url) ?? null) || (typeof url === 'string' && url.startsWith('/uploads/') ? url.slice('/uploads/'.length) : null)

/** Every src and href in a piece of stored HTML. */
export function urlsIn(html) {
  const out = new Set()
  for (const m of String(html || '').matchAll(/\s(?:src|href)="([^"]+)"/g)) out.add(m[1].replace(/&amp;/g, '&'))
  return [...out]
}

/**
 * Rewrites every <img> whose src is in the library with the library's alt text — or alt="" when it is decorative —
 * and, for public output (`describe`), hangs the longer description off it as visually hidden text via
 * aria-describedby. Images the library doesn't know are left exactly as they are.
 */
export function annotateHtml(html, lookup, { describe = false } = {}) {
  if (!html || !html.includes('<img')) return html || ''
  let n = 0
  return html.replace(/<img\b([^>]*)>/g, (tag, attrs) => {
    const src = /\ssrc="([^"]*)"/.exec(attrs)?.[1]
    const entry = src ? lookup(src.replace(/&amp;/g, '&')) : null
    if (!entry) return tag
    const rest = attrs.replace(/\s(?:alt|aria-describedby)="[^"]*"/g, '').replace(/\s*\/?$/, '')
    const alt = entry.decorative ? '' : esc(entry.alt || '')
    if (!describe || entry.decorative || !entry.description) return `<img${rest} alt="${alt}">`
    const id = `img-description-${entry.id}-${++n}`
    return `<img${rest} alt="${alt}" aria-describedby="${id}"><span class="sr-only" id="${id}">${esc(entry.description)}</span>`
  })
}

export function imageLibrary(file, { store = null, now = () => new Date().toISOString(), newId = () => randomBytes(6).toString('base64url') } = {}) {
  const read = () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf-8')) : [])
  const write = (items) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, JSON.stringify(items, null, 2)) }
  const find = (url) => read().find((e) => e.url === url) || null

  /** Records a stored object; the same URL twice returns the record already there. */
  function add(entry) {
    const items = read()
    const existing = items.find((e) => e.url === entry.url)
    if (existing) return existing
    const full = { id: newId(), kind: 'image', name: '', size: 0, alt: '', decorative: false, description: '', source: 'upload', createdAt: now(), ...entry }
    items.push(full); write(items)
    return full
  }
  function update(id, patch) {
    const items = read()
    const idx = items.findIndex((e) => e.id === id)
    if (idx === -1) return null
    items[idx] = { ...items[idx], ...patch, updatedAt: now() }
    write(items)
    return items[idx]
  }
  function remove(id) {
    const items = read()
    const gone = items.find((e) => e.id === id) || null
    if (gone) write(items.filter((e) => e !== gone))
    return gone
  }
  const removeByUrl = (url) => { const e = find(url); return e ? remove(e.id) : null }
  /** The alt text an <img> for this URL should carry ('' when decorative or unknown). */
  const altFor = (url) => { const e = url ? find(url) : null; return e && !e.decorative ? e.alt || '' : '' }
  const annotate = (html, opts) => { const items = read(); return annotateHtml(html, (url) => items.find((e) => e.url === url) || null, opts) }

  /** Where a URL appears: article bodies (the welcome message is kind `page`). */
  function usage(url, { articles = [] } = {}) {
    const used = []
    for (const a of articles) if (urlsIn(a.body).includes(url)) used.push({ kind: a.type ? 'page' : 'article', id: a.id, title: a.title })
    return used
  }

  /**
   * Files the library doesn't know yet get a record each: those the site's content points at (stored before the
   * library existed) and, when `objects` is what the store lists, everything else in the bucket too.
   */
  function adopt({ articles = [], objects = [] } = {}) {
    const items = read()
    const known = new Set(items.map((e) => e.url))
    let added = 0
    const consider = (url, extra = {}) => {
      const key = keyOfUrl(url, store)
      if (!key || known.has(url)) return
      known.add(url)
      const name = key.split('/').pop()
      items.push({ id: newId(), kind: IMAGE_EXT.test(key) ? 'image' : 'file', key, url, name, size: 0, alt: '', decorative: false, description: '', source: 'found', createdAt: now(), ...extra })
      added++
    }
    for (const a of articles) for (const u of urlsIn(a.body)) consider(u)
    for (const o of objects) if (store?.urlOf) consider(store.urlOf(o.key), { size: o.size || 0, createdAt: o.lastModified || now() })
    if (added) write(items)
    return added
  }

  function router(auth, { sources, actor = () => 'unknown', log = () => {} }) {
    const r = Router()
    const content = () => ({ articles: sources.readArticles() })
    const present = (e, c) => ({ ...e, usedIn: usage(e.url, c) })
    r.get('/', auth, (_req, res) => {
      const c = content()
      res.json({ items: read().map((e) => present(e, c)).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')) })
    })
    /** The editor's "describe image": by URL, since that is all the editor knows. An image not in the library is a 404 the editor ignores. */
    r.put('/alt', auth, (req, res) => {
      const e = find(String(req.body?.url || ''))
      if (!e) return res.status(404).json({ error: 'not in the library' })
      const alt = clean(req.body?.alt, MAX_ALT)
      const updated = update(e.id, { alt, decorative: alt ? false : Boolean(req.body?.decorative) })
      log({ by: actor(req), action: alt ? 'described' : 'marked as decorative', kind: 'image', id: e.id, title: e.name })
      res.json(present(updated, content()))
    })
    r.patch('/:id', auth, (req, res) => {
      const e = read().find((x) => x.id === req.params.id)
      if (!e) return res.status(404).json({ error: 'not found' })
      const b = req.body || {}
      const patch = {}
      if (b.alt !== undefined) patch.alt = clean(b.alt, MAX_ALT)
      if (b.decorative !== undefined) patch.decorative = Boolean(b.decorative)
      if (b.description !== undefined) patch.description = String(b.description ?? '').trim().slice(0, MAX_DESCRIPTION)
      if (patch.alt && patch.decorative) patch.decorative = false // text wins: a described image is not decorative
      const updated = update(e.id, patch)
      const what = patch.decorative ? 'marked as decorative' : patch.alt !== undefined || patch.description !== undefined ? 'described' : 'changed'
      log({ by: actor(req), action: what, kind: 'image', id: e.id, title: e.name })
      res.json(present(updated, content()))
    })
    r.delete('/:id', auth, async (req, res) => {
      const e = read().find((x) => x.id === req.params.id)
      if (!e) return res.status(404).json({ error: 'not found' })
      const used = usage(e.url, content())
      if (used.length) return res.status(409).json({ error: `it's still used in ${used.map((u) => u.title).join(', ')} — take it out there first`, usedIn: used })
      try { if (store && e.key) await store.remove(e.key) } catch (err) { console.error(`[images] remove ${e.key}: ${err.message}`) }
      remove(e.id)
      log({ by: actor(req), action: 'deleted', kind: e.kind === 'file' ? 'file' : 'image', id: e.id, title: e.name })
      res.json({ ok: true })
    })
    return r
  }

  return { read, find, add, update, remove, removeByUrl, altFor, annotate, usage, adopt, router }
}
