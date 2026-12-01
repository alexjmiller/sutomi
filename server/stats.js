// Site stats — the sutomi edition of Platen's server/stats.js (~/Projects/letstalkux; keep the two in step). Counted on
// the server and nothing in the browser: no cookie, no script, no third party, so "no cookies, no tracking" stays
// true. What is kept is daily totals in data/stats.json — never a row per visitor:
//   days[YYYY-MM-DD] = { views, visitors, pages: { path: n }, referrers: { host: n }, devices: { kind: n },
//                        countries: { CC: n }, clicks: { target: n }, bots: n }
// A view is a page a visitor loaded from the server: `/` (the home page, with the welcome and the article list) or
// `/article/<id>` (an article opened by its own address). Opening an article from the list is an animation inside
// the page, not a request, so it is not seen — the home view already covers it. Unique visitors: a sha256 of a
// secret salt + IP + user agent, kept in memory for the day and thrown away with the salt at midnight (London);
// only the day's count is written. The salt is random on every start, so a restart can count a returning visitor
// again that day. Crawlers (by user agent) and the signed-in user are not counted; crawlers add to `bots` so the
// page can say how much of the traffic they were. `click()` and the click-through fields are Platen's (sponsor
// logos, booking links); sutomi has no outward buttons, so nothing calls it here.
import { Router } from 'express'
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'fs'
import { dirname } from 'path'
import { createHash, randomBytes } from 'crypto'

/** Today's calendar date in London, YYYY-MM-DD. */
export const todayLondon = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)

export const KEEP_DAYS = 400
const FLUSH_MS = 15000
const MAX_KEYS = 300 // distinct pages / referrers / countries kept per day — plenty for a site this size, a cap against junk

const BOT_RE = /bot|crawl|spider|slurp|fetch|scan|monitor|uptime|preview|headless|lighthouse|pingdom|curl\/|wget\/|python-requests|go-http-client|java\/|okhttp|axios|node-fetch|undici|facebookexternalhit|whatsapp|telegram|discord|slack|twitterbot|linkedinbot|embedly|quora|pinterest|vkshare|w3c_validator|validator|archive\.org|semrush|ahrefs|mj12|dotbot|petalbot|bytespider|gptbot|claudebot|anthropic|openai|perplexity|ccbot|applebot|bingpreview|yandex|baidu|duckduck|sogou|exabot|ia_archiver/i

/** phone · tablet · desktop, from the user agent (good enough for a split, never stored per person). */
export function deviceOf(ua = '') {
  if (/ipad|tablet|kindle|silk|playbook/i.test(ua) || (/android/i.test(ua) && !/mobile/i.test(ua))) return 'tablet'
  if (/mobi|iphone|ipod|android|phone|opera mini|iemobile/i.test(ua)) return 'phone'
  return 'desktop'
}

export const isBot = (ua = '') => !ua || BOT_RE.test(ua)

/** The referring site's host (no www), or '' for none / our own pages. */
export function referrerOf(referer = '', ownHosts = []) {
  try {
    const u = new URL(referer)
    if (!/^https?:$/.test(u.protocol)) return ''
    const host = u.hostname.toLowerCase().replace(/^www\./, '')
    return ownHosts.includes(host) ? '' : host
  } catch { return '' }
}

/**
 * What a request is for the stats: { view: path, visit: true } or null when it is nothing to count (assets, the API,
 * the tools). `articleExists` says whether an article id is a live article.
 */
export function classify({ method, path, accept = '' }, { articleExists = () => true } = {}) {
  if (method !== 'GET' || path.startsWith('/api/') || path.startsWith('/uploads/')) return null
  if (!/text\/html/.test(accept) || /\.[a-z0-9]{2,5}$/i.test(path)) return null // assets, feeds, odd requests
  const clean = path.length > 1 ? path.replace(/\/+$/, '') : path
  if (clean === '/') return { view: '/', visit: true }
  const art = /^\/article\/([^/]+)$/.exec(clean)
  if (art) return articleExists(decodeURIComponent(art[1])) ? { view: clean, visit: true } : null
  return null
}

const bump = (obj, key, cap = MAX_KEYS) => { if (key in obj || Object.keys(obj).length < cap) obj[key] = (obj[key] || 0) + 1 }
const emptyDay = () => ({ views: 0, visitors: 0, pages: {}, referrers: {}, devices: {}, countries: {}, clicks: {}, bots: 0 })

/**
 * The counter. `now` is for tests. Returns the Express middleware, `click()` for /go, `read()` for the raw days,
 * `summary()` for the page and `flush()` to write at once.
 */
export function statsCounter({ file, ownHosts = [], signedIn = () => false, articleExists, now = () => new Date() }) {
  let days = {}
  try { if (existsSync(file)) days = JSON.parse(readFileSync(file, 'utf-8')).days || {} } catch (e) { console.error(`[stats] could not read ${file}: ${e.message}`) }
  let dirty = false, timer = null
  let salt = randomBytes(16), saltDay = '', seen = new Set(), profiled = new Set() // profiled: device and country noted, once per visitor per day

  function day() {
    const d = todayLondon(now())
    if (d !== saltDay) { salt = randomBytes(16); saltDay = d; seen = new Set(); profiled = new Set() } // a new day: new salt, nobody seen yet
    return days[d] ??= emptyDay()
  }
  function prune() {
    const keys = Object.keys(days).sort()
    for (const k of keys.slice(0, Math.max(0, keys.length - KEEP_DAYS))) delete days[k]
  }
  function flush() {
    if (!dirty) return
    try {
      prune()
      const dir = dirname(file)
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
      writeFileSync(`${file}.tmp`, JSON.stringify({ days }))
      renameSync(`${file}.tmp`, file)
      dirty = false
    } catch (e) { console.error(`[stats] could not write ${file}: ${e.message}`) }
  }
  function touch() {
    dirty = true
    if (!timer) { timer = setTimeout(() => { timer = null; flush() }, FLUSH_MS); timer.unref?.() }
  }
  /** A visitor's code for today: never stored, never the raw address. */
  function visitor(req, bucket) {
    const ip = String(req.headers['cf-connecting-ip'] || req.ip || '')
    const code = createHash('sha256').update(salt).update(ip).update('\n').update(String(req.headers['user-agent'] || '')).digest('base64url').slice(0, 22)
    if (!seen.has(code)) { seen.add(code); bucket.visitors = seen.size }
    return code
  }
  function record(req, what) {
    const bucket = day()
    const code = visitor(req, bucket)
    if (what.visit) {
      if (!profiled.has(code)) { // the first page load of the day for this visitor says what they are on and where from
        profiled.add(code)
        bump(bucket.devices, deviceOf(req.headers['user-agent']), 4)
        const cc = String(req.headers['cf-ipcountry'] || '').toUpperCase(); if (/^[A-Z]{2}$/.test(cc)) bump(bucket.countries, cc)
      }
      const ref = referrerOf(req.headers.referer, ownHosts)
      if (ref) bump(bucket.referrers, ref)
    }
    if (what.view) { bucket.views += 1; bump(bucket.pages, what.view) }
    touch()
  }

  function middleware(req, res, next) {
    const what = classify({ method: req.method, path: req.path, accept: req.headers.accept || '' }, { articleExists })
    if (!what) return next()
    const ua = String(req.headers['user-agent'] || '')
    if (isBot(ua)) { if (what.visit) { day().bots += 1; touch() } return next() }
    if (signedIn(req)) return next()
    res.on('finish', () => { if (res.statusCode === 200 || res.statusCode === 304) record(req, what) })
    next()
  }

  /** A click-through on /go/<target>: counted unless it is a crawler or an organiser. */
  function click(req, target) {
    if (isBot(req.headers['user-agent']) || signedIn(req)) return
    const bucket = day()
    visitor(req, bucket)
    bump(bucket.clicks, target)
    touch()
  }

  const read = () => days
  /** The days from `from` to `to` inclusive (YYYY-MM-DD), empty buckets for days with nothing. */
  function range(from, to) {
    const out = []
    for (let d = new Date(`${from}T12:00:00Z`); d.toISOString().slice(0, 10) <= to; d.setUTCDate(d.getUTCDate() + 1)) {
      const k = d.toISOString().slice(0, 10)
      out.push({ date: k, ...(days[k] || emptyDay()) })
    }
    return out
  }
  return { middleware, click, read, range, flush, day: () => todayLondon(now()) }
}

const top = (maps, key, n = 50) => {
  const sum = {}
  for (const m of maps) for (const [k, v] of Object.entries(m[key] || {})) sum[k] = (sum[k] || 0) + v
  return Object.entries(sum).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => ({ key: k, n: v }))
}

/**
 * What the stats page shows for a span of days: totals, the daily series, the pages (with their titles), referrers,
 * devices, countries, click-throughs, and a block per sponsor over the sponsor's own period.
 * `labels` turns a page path or a click target into words; `sponsors` is the full list (from/to/name/id).
 */
export function summarise({ days, from, to, labels = {}, sponsors = [], sponsorRange = () => [] }) {
  const series = days.map((d) => ({ date: d.date, views: d.views, visitors: d.visitors }))
  const totals = {
    views: days.reduce((n, d) => n + d.views, 0),
    visitors: days.reduce((n, d) => n + d.visitors, 0), // visitor-days: a person back on another day counts again
    bots: days.reduce((n, d) => n + (d.bots || 0), 0),
    clicks: days.reduce((n, d) => n + Object.values(d.clicks || {}).reduce((a, b) => a + b, 0), 0),
  }
  const name = (fn, key) => (typeof fn === 'function' ? fn(key) : null) || key
  return {
    from, to, totals, series,
    pages: top(days, 'pages').map((p) => ({ path: p.key, title: name(labels.page, p.key), views: p.n })),
    referrers: top(days, 'referrers', 30).map((r) => ({ host: r.key, n: r.n })),
    devices: top(days, 'devices').map((d) => ({ kind: d.key, n: d.n })),
    countries: top(days, 'countries', 30).map((c) => ({ code: c.key, n: c.n })),
    clicks: top(days, 'clicks').map((c) => ({ target: c.key, label: name(labels.click, c.key), n: c.n })),
    sponsors: sponsors.map((s) => {
      const span = sponsorRange(s)
      return {
        id: s.id, name: s.name, tier: s.tier, from: s.from, to: s.to || '', phase: s.phase,
        views: span.reduce((n, d) => n + d.views, 0),
        visitors: span.reduce((n, d) => n + d.visitors, 0),
        clicks: span.reduce((n, d) => n + ((d.clicks || {})[`sponsor:${s.id}`] || 0), 0),
        days: span.length,
      }
    }),
  }
}

/** `GET /api/stats?days=30` (organisers): the summary for the last N days, today included. */
export function statsRouter(counter, auth, { labels, sponsors = () => [], today = () => counter.day() }) {
  const router = Router()
  router.get('/', auth, (req, res) => {
    const n = Math.min(KEEP_DAYS, Math.max(1, parseInt(req.query.days, 10) || 30))
    const to = today()
    const start = new Date(`${to}T12:00:00Z`); start.setUTCDate(start.getUTCDate() - (n - 1))
    const from = start.toISOString().slice(0, 10)
    const list = sponsors().filter((s) => s.from && s.from <= to)
    res.json(summarise({
      days: counter.range(from, to), from, to, labels, sponsors: list,
      sponsorRange: (s) => counter.range(s.from, s.to && s.to < to ? s.to : to),
    }))
  })
  return router
}

