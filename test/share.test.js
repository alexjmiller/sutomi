import { test } from 'node:test'
import assert from 'node:assert/strict'
import { summarise, buildNotice, VERSION } from '../server/share.js'

test('the build notice names the site, the version and what it is built on', () => {
  assert.equal(buildNotice('0.0.1'), '<!-- sutomi 0.0.1 — built on Platen by Alexander Miller -->')
  assert.match(VERSION, /^\d+\.\d+\.\d+$/)
})

test('summarise: plain text, tables left out, a space where a tag was, cut at a word', () => {
  assert.equal(summarise('<p>Here is a table</p><table><thead><tr><th>this</th><th>that</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table><ul><li>one</li><li>two</li></ul>'), 'Here is a table one two')
  assert.equal(summarise('<p>short</p>'), 'short')
})

test('the Feedbakkr meta tag is in the page only with a site key, and never a script', async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const { shareHandler } = await import('../server/share.js')
  const dir = mkdtempSync(join(tmpdir(), 'share-'))
  const indexFile = join(dir, 'index.html')
  writeFileSync(indexFile, '<html><head><title>sutomi</title></head><body></body></html>')
  const render = (feedbackSiteId) => new Promise((resolve) => {
    shareHandler({ indexFile, origin: 'https://sutomi.net', readArticles: () => [], feedbackSiteId })({ path: '/' }, { setHeader() {}, send: resolve })
  })
  const withKey = await render('fbk_pk_abc'), without = await render('')
  assert.match(withKey, /<meta name="sutomi-feedbakkr" content="fbk_pk_abc" \/>/)
  assert.doesNotMatch(withKey, /<script/) // the widget comes from our own bundle, not a third-party script
  assert.doesNotMatch(without, /feedbakkr/)
})
