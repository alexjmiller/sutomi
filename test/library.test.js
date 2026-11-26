import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { imageLibrary, annotateHtml, urlsIn, keyOfUrl } from '../server/library.js'
import { localStore } from '../server/storage.js'

const fresh = () => { const dir = mkdtempSync(join(tmpdir(), 'sutomi-lib-')); return { dir, lib: imageLibrary(join(dir, 'images.json'), { store: localStore(join(dir, 'uploads')), now: () => '2026-11-05T10:00:00.000Z' }) } }

test('library: add once per URL, update, alt text for covers, remove', () => {
  const { dir, lib } = fresh()
  const a = lib.add({ key: '2026/11/abc.webp', url: '/uploads/2026/11/abc.webp', name: 'abc.webp', width: 800, height: 600 })
  assert.equal(lib.add({ key: '2026/11/abc.webp', url: '/uploads/2026/11/abc.webp' }).id, a.id)
  assert.deepEqual([a.kind, a.alt, a.decorative, a.description, a.source], ['image', '', false, '', 'upload'])
  lib.update(a.id, { alt: 'Twenty people around tables at Plus X' })
  assert.equal(lib.altFor('/uploads/2026/11/abc.webp'), 'Twenty people around tables at Plus X')
  lib.update(a.id, { decorative: true })
  assert.equal(lib.altFor('/uploads/2026/11/abc.webp'), '')
  assert.equal(lib.altFor('https://elsewhere/x.jpg'), '')
  assert.equal(lib.removeByUrl('/uploads/2026/11/abc.webp').id, a.id)
  assert.equal(lib.find('/uploads/2026/11/abc.webp'), null)
  rmSync(dir, { recursive: true, force: true })
})

test('annotate: library alt text goes into every <img> on the way out; the long description only for public output; unknown images untouched', () => {
  const entries = {
    '/uploads/a.webp': { id: 'A', alt: 'A speaker beside a slide that says "Design for everyone"', decorative: false, description: 'The slide lists three principles: clarity, consistency, care.' },
    '/uploads/b.webp': { id: 'B', alt: '', decorative: true, description: '' },
  }
  const lookup = (url) => entries[url] || null
  const html = '<p><img src="/uploads/a.webp" alt="old"> and <img src="/uploads/b.webp"> and <img src="https://x/y.png" alt="kept"></p>'
  assert.equal(annotateHtml(html, lookup), '<p><img src="/uploads/a.webp" alt="A speaker beside a slide that says &quot;Design for everyone&quot;"> and <img src="/uploads/b.webp" alt=""> and <img src="https://x/y.png" alt="kept"></p>')
  assert.equal(annotateHtml('<img src="/uploads/b.webp" class="img-left img-small" alt="x">', lookup), '<img src="/uploads/b.webp" class="img-left img-small" alt="">') // the editor's formatting classes survive
  const pub = annotateHtml(html, lookup, { describe: true })
  assert.match(pub, /<img src="\/uploads\/a.webp" alt="[^"]+" aria-describedby="img-description-A-1"><span class="sr-only" id="img-description-A-1">The slide lists three principles: clarity, consistency, care.<\/span>/)
  assert.doesNotMatch(pub, /b\.webp" alt="" aria/) // decorative: no description either
  assert.equal(annotateHtml('<p>no images</p>', lookup, { describe: true }), '<p>no images</p>')
  assert.equal(annotateHtml('', lookup), '')
})

test('usage and adopt: article bodies and the store listing are scanned', () => {
  const { dir, lib } = fresh()
  const articles = [
    { id: 'hello', title: 'Hello', body: '<p><img src="/uploads/2026/11/one.webp"> <a href="/uploads/2026/11/deck.pdf" download>deck</a></p>' },
    { id: 'welcome', type: 'welcome', title: 'Welcome', body: '<p><img src="/hand.svg" alt=""> <img src="/uploads/2026/11/two.webp"></p>' },
  ]
  const objects = [{ key: 'test/probe.bin', size: 5, lastModified: '2026-11-05T09:00:00.000Z' }, { key: '2026/11/one.webp', size: 100 }]
  assert.equal(lib.adopt({ articles, objects }), 4) // one.webp, deck.pdf, two.webp, probe.bin — not the site's own /hand.svg
  const all = lib.read()
  const probe = all.find((e) => e.key === 'test/probe.bin')
  assert.deepEqual([probe.kind, probe.url, probe.size, probe.createdAt, probe.source], ['file', '/uploads/test/probe.bin', 5, '2026-11-05T09:00:00.000Z', 'found'])
  assert.equal(all.find((e) => e.key === '2026/11/deck.pdf').kind, 'file')
  assert.equal(lib.adopt({ articles, objects }), 0) // second pass: nothing new
  assert.deepEqual(lib.usage('/uploads/2026/11/one.webp', { articles }), [{ kind: 'article', id: 'hello', title: 'Hello' }])
  assert.deepEqual(lib.usage('/uploads/2026/11/two.webp', { articles }), [{ kind: 'page', id: 'welcome', title: 'Welcome' }])
  assert.deepEqual(lib.usage('/uploads/2026/11/deck.pdf', { articles }), [{ kind: 'article', id: 'hello', title: 'Hello' }])
  assert.deepEqual(lib.usage('/uploads/test/probe.bin', { articles }), [])
  rmSync(dir, { recursive: true, force: true })
})

test('helpers: urlsIn finds src and href; keyOfUrl knows the store and the old /uploads path', () => {
  assert.deepEqual(urlsIn('<img src="/a.webp"><a href="/b.pdf?x=1&amp;y=2">x</a><img src="/a.webp">'), ['/a.webp', '/b.pdf?x=1&y=2'])
  const store = { keyOf: (u) => (u.startsWith('https://img.example/') ? u.slice(20) : null) }
  assert.equal(keyOfUrl('https://img.example/2026/11/x.webp', store), '2026/11/x.webp')
  assert.equal(keyOfUrl('/uploads/events/y.webp', store), 'events/y.webp')
  assert.equal(keyOfUrl('https://elsewhere.example/z.jpg', store), null)
})
