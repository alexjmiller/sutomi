// The sutomi edition of Platen's test/stats.test.js: no events, attendee pages or click-throughs here.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { classify, deviceOf, isBot, referrerOf, statsCounter, summarise, todayLondon } from '../server/stats.js'

const UA = { mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15', phone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1', bot: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' }

test('classify: the home page and real articles are views, everything else is nothing', () => {
  const opts = { articleExists: (id) => id === 'hello' }
  const html = (path) => classify({ method: 'GET', path, accept: 'text/html,application/xhtml+xml' }, opts)
  assert.deepEqual(html('/'), { view: '/', visit: true })
  assert.deepEqual(html('/article/hello/'), { view: '/article/hello', visit: true })
  assert.equal(html('/article/nope'), null)
  assert.equal(html('/dashboard'), null); assert.equal(html('/login'), null); assert.equal(html('/tools/stats'), null); assert.equal(html('/articles'), null)
  assert.equal(html('/assets/index-abc123.js'), null); assert.equal(html('/uploads/2026/12/x.webp'), null)
  assert.equal(classify({ method: 'GET', path: '/', accept: 'application/json' }, opts), null)
  assert.equal(classify({ method: 'GET', path: '/api/welcome', accept: '*/*' }, opts), null)
  assert.equal(classify({ method: 'POST', path: '/', accept: 'text/html' }, opts), null)
  assert.match(todayLondon(new Date('2026-06-01T23:30:00Z')), /^2026-06-02$/)
})

test('device, bot and referrer helpers', () => {
  assert.equal(deviceOf(UA.mac), 'desktop'); assert.equal(deviceOf(UA.phone), 'phone')
  assert.equal(deviceOf('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)'), 'tablet')
  assert.equal(isBot(UA.bot), true); assert.equal(isBot(''), true); assert.equal(isBot(UA.mac), false); assert.equal(isBot('curl/8.4'), true)
  assert.equal(referrerOf('https://www.linkedin.com/feed', ['sutomi.net']), 'linkedin.com')
  assert.equal(referrerOf('https://sutomi.net/article/x', ['sutomi.net']), '')
  assert.equal(referrerOf('', []), ''); assert.equal(referrerOf('nonsense', []), '')
})

function hit(counter, { path = '/', accept = 'text/html', ua = UA.mac, ip = '1.1.1.1', referer = '', country = '', status = 200 } = {}) {
  const req = { method: 'GET', path, ip, headers: { accept, 'user-agent': ua, referer, ...(country ? { 'cf-ipcountry': country } : {}) } }
  const res = new EventEmitter(); res.statusCode = status
  counter.middleware(req, res, () => {})
  res.emit('finish')
}

test('the counter: views, visitors by day, devices, countries, referrers, bots, the signed-in user, failures', () => {
  let clock = new Date('2026-12-01T10:00:00Z')
  const dir = mkdtempSync(join(tmpdir(), 'sutomi-stats-'))
  const file = join(dir, 'stats.json')
  const counter = statsCounter({ file, ownHosts: ['sutomi.net'], signedIn: (req) => req.headers.cookie === 'me', articleExists: () => true, now: () => clock })
  hit(counter, { referer: 'https://www.linkedin.com/feed', country: 'GB' })
  hit(counter, { path: '/article/hello', referer: 'https://sutomi.net/' }) // same person, a second page: one visitor, no referrer
  hit(counter, { path: '/article/hello', status: 404 }) // not found: nothing
  hit(counter, { path: '/', ua: UA.phone, ip: '2.2.2.2', referer: 'https://t.co/abc', country: 'FR' }) // a second person
  hit(counter, { path: '/', ua: UA.bot, ip: '3.3.3.3' }) // a crawler
  const req = { method: 'GET', path: '/', ip: '5.5.5.5', headers: { accept: 'text/html', 'user-agent': UA.mac, cookie: 'me' } }
  const res = new EventEmitter(); res.statusCode = 200; counter.middleware(req, res, () => {}); res.emit('finish') // the signed-in user, not counted

  const d = counter.read()['2026-12-01']
  assert.equal(d.views, 3)
  assert.deepEqual(d.pages, { '/': 2, '/article/hello': 1 })
  assert.equal(d.visitors, 2)
  assert.deepEqual(d.devices, { desktop: 1, phone: 1 })
  assert.deepEqual(d.countries, { GB: 1, FR: 1 })
  assert.deepEqual(d.referrers, { 'linkedin.com': 1, 't.co': 1 })
  assert.equal(d.bots, 1)

  clock = new Date('2026-12-02T10:00:00Z') // next day: the same person is a new visitor again
  hit(counter, { path: '/' })
  assert.equal(counter.read()['2026-12-02'].visitors, 1)
  assert.equal(counter.read()['2026-12-01'].visitors, 2)

  counter.flush()
  assert.equal(existsSync(file), true)
  const again = statsCounter({ file, now: () => clock })
  assert.equal(again.read()['2026-12-01'].views, 3)
  assert.equal(readFileSync(file, 'utf-8').includes('1.1.1.1'), false) // never an address in the file
  assert.deepEqual(again.range('2026-11-30', '2026-12-02').map((x) => [x.date, x.views]), [['2026-11-30', 0], ['2026-12-01', 3], ['2026-12-02', 1]])
})

test('summarise: totals, tops with labels', () => {
  const days = [
    { date: '2026-12-01', views: 3, visitors: 2, pages: { '/': 2, '/article/hello': 1 }, referrers: { 'linkedin.com': 1 }, devices: { desktop: 1, phone: 1 }, countries: { GB: 1 }, clicks: {}, bots: 7 },
    { date: '2026-12-02', views: 1, visitors: 1, pages: { '/': 1 }, referrers: { 'linkedin.com': 2 }, devices: { phone: 1 }, countries: { GB: 1 }, clicks: {}, bots: 0 },
  ]
  const s = summarise({ days, from: '2026-12-01', to: '2026-12-02', labels: { page: (p) => ({ '/': 'home', '/article/hello': 'Hello' }[p]) } })
  assert.deepEqual(s.totals, { views: 4, visitors: 3, bots: 7, clicks: 0 })
  assert.deepEqual(s.pages, [{ path: '/', title: 'home', views: 3 }, { path: '/article/hello', title: 'Hello', views: 1 }])
  assert.deepEqual(s.referrers, [{ host: 'linkedin.com', n: 3 }])
  assert.deepEqual(s.devices, [{ kind: 'phone', n: 2 }, { kind: 'desktop', n: 1 }])
  assert.deepEqual(s.countries, [{ code: 'GB', n: 2 }])
  assert.deepEqual(s.sponsors, [])
  assert.deepEqual(s.series.map((d) => d.views), [3, 1])
})
