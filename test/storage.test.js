import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, existsSync, readFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { localStore } from '../server/storage.js'

test('local store: writes under the data dir, serves at /uploads, removes, recognises its own URLs, lists', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sutomi-store-'))
  const store = localStore(dir)
  const url = await store.put('2026/11/abc.webp', Buffer.from('img'), 'image/webp')
  assert.equal(url, '/uploads/2026/11/abc.webp')
  assert.equal(readFileSync(join(dir, '2026/11/abc.webp'), 'utf8'), 'img')
  assert.equal(store.keyOf(url), '2026/11/abc.webp')
  assert.equal(store.keyOf('https://elsewhere.example/x.jpg'), null)
  assert.equal(store.urlOf('2026/11/abc.webp'), url)
  assert.deepEqual((await store.list()).map((o) => [o.key, o.size]), [['2026/11/abc.webp', 3]])
  await store.remove('2026/11/abc.webp')
  assert.equal(existsSync(join(dir, '2026/11/abc.webp')), false)
  await store.remove('2026/11/gone.webp') // nothing there: not an error
  assert.deepEqual(await localStore(join(dir, 'nothing')).list(), [])
})
