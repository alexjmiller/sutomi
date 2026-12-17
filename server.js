import express from 'express'
import { localiseLinks } from './server/sitelinks.js'
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'
import { thinkingRouter } from './server/thinking.js'
import { tasklistsRouter } from './server/tasklists.js'
import { eventHorizonRouter } from './server/eventhorizon.js'
import { authRouter, actor } from './server/auth.js'
import { uploadsRouter } from './server/uploads.js'
import { localStore } from './server/storage.js'
import { imageLibrary } from './server/library.js'
import sharp from 'sharp'
import { statsCounter, statsRouter } from './server/stats.js'
import { shareHandler, FEEDBAKKR_API, VERSION } from './server/share.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const app = express()
const PORT = process.env.PORT || 3000
const DATA_DIR = process.env.SUTOMI_DATA_DIR || join(__dirname, 'data') // another folder for tests and throwaway servers
const DATA_FILE = join(DATA_DIR, 'articles.json')
// Sign-in is by passkey (server/auth.js). SUTOMI_PASSWORD only enrols the first one.
const { router: authRoutes, requireAuth: auth, origins, signedIn } = authRouter({
  dataDir: DATA_DIR, password: process.env.SUTOMI_PASSWORD || '', apiToken: process.env.SUTOMI_API_TOKEN || '',
})

const FEEDBAKKR_SITE_ID = String(process.env.FEEDBAKKR_SITE_ID || '').trim() // the feedback widget's public site key; empty = no widget

app.set('trust proxy', 1) // Traefik in front: req.ip is the visitor, for rate limiting
app.disable('x-powered-by')

// Browser hardening. Articles render stored HTML, so scripts may only come from our own bundle;
// images may be hosted anywhere (articles link to them) and blobs are the QR downloads.
app.use((req, res, next) => {
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' https: data: blob:",
    "font-src 'self'", `connect-src 'self'${FEEDBAKKR_SITE_ID ? ` ${FEEDBAKKR_API}` : ''}`, "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
  ].join('; '))
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  res.setHeader('X-Frame-Options', 'DENY')
  if (process.env.NODE_ENV === 'production') res.setHeader('Strict-Transport-Security', 'max-age=31536000')
  // Writes must come from our own pages (the session cookie is SameSite=Strict too; belt and braces).
  // A bearer request (sutomi-mcp) has no Origin: a browser can't send that header cross-site without a
  // CORS preflight we never answer, and requireAuth judges it on the token alone.
  const bearer = String(req.headers.authorization || '').startsWith('Bearer ')
  if (!bearer && req.path.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    const origin = req.headers.origin
    if (!origin || !origins.includes(origin)) return res.status(403).json({ error: 'cross-site request refused' })
  }
  next()
})

app.use(express.json({ limit: '2mb' })) // interview state round-trips whole compiled plans
app.use(express.static(join(__dirname, 'dist'), { index: false })) // `/` goes through the share handler below

// Stats (server/stats.js, from Platen): page views, daily visitors, referrers, devices, countries — counted here from
// the requests, nothing in the browser. The signed-in user and crawlers are left out. readArticles is defined below;
// it is only called per request, after start-up.
const stats = statsCounter({
  file: join(DATA_DIR, 'stats.json'),
  ownHosts: origins.map((o) => { try { return new URL(o).hostname } catch { return '' } }).filter(Boolean),
  signedIn,
  articleExists: (id) => readArticles().some((a) => a.id === id && a.live !== false && a.type !== 'welcome'),
})
app.use(stats.middleware)
for (const sig of ['SIGTERM', 'SIGINT']) process.once(sig, () => { stats.flush(); process.exit(0) }) // write the counts before docker stops us
app.use('/api/stats', statsRouter(stats, auth, {
  labels: { page: (path) => { if (path === '/') return 'home'; const m = /^\/article\/(.+)$/.exec(path); return m ? readArticles().find((a) => a.id === m[1])?.title || null : null } },
}))
app.use('/api/auth', authRoutes)

// Uploaded images and files live on the data volume (server/storage.js) and are served at /uploads; keys are random,
// so a URL never changes meaning and may be cached for a year. The library (server/library.js, data/images.json) holds
// each file's alt text and description and writes them into every <img> on the way out of the API (annotateBody).
const store = localStore(join(DATA_DIR, 'uploads'))
const library = imageLibrary(join(DATA_DIR, 'images.json'), { store })
// Links to this site in a body become paths with no new-tab target on the way out (server/sitelinks.js, from Platen
// 2026-12-14), whatever host the address was typed on, so stored bodies need no rewriting.
const OWN_HOSTS = [...new Set([...origins.map((o) => { try { return new URL(o).hostname } catch { return '' } }), 'sutomi.net', 'www.sutomi.net'].filter(Boolean))]
const annotateBody = (a, { editor = false } = {}) => (a && typeof a.body === 'string' ? { ...a, body: localiseLinks(library.annotate(a.body, { describe: !editor }), { hosts: OWN_HOSTS }) } : a)
app.use('/uploads', express.static(join(DATA_DIR, 'uploads'), {
  index: false, immutable: true, maxAge: '365d',
  setHeaders: (res, path) => { if (!/.(webp|png|jpe?g|gif|avif)$/i.test(path)) res.setHeader('Content-Disposition', 'attachment') },
}))

function readArticles() {
  if (!existsSync(DATA_FILE)) return []
  return JSON.parse(readFileSync(DATA_FILE, 'utf-8'))
}

function ensureDataDir() {
  const dir = dirname(DATA_FILE)
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
}

function writeArticles(articles) {
  ensureDataDir()
  writeFileSync(DATA_FILE, JSON.stringify(articles, null, 2))
}

function slugify(title) {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30).replace(/-$/, '')
}

function uniqueSlug(title, articles) {
  let slug = slugify(title)
  if (!articles.some((a) => a.id === slug)) return slug
  let i = 2
  while (articles.some((a) => a.id === `${slug}-${i}`)) i++
  return `${slug}-${i}`
}

function stripHtml(html) { // a summary: tables are left out (their cells read as nonsense), a space where a tag was
  return html.replace(/<table[\s\S]*?<\/table>/gi, ' ').replace(/<[^>]*>/g, ' ').replace(/&[^;]+;/g, ' ').replace(/\s+/g, ' ').trim()
}

function makePreview(body, maxLen = 200) {
  const plain = stripHtml(body || '')
  if (plain.length <= maxLen) return plain
  const cut = plain.lastIndexOf(' ', maxLen)
  return plain.slice(0, cut > 0 ? cut : maxLen) + '...'
}

function withPreview(article) {
  return { ...annotateBody(article), preview: makePreview(article.body) } // the preview from the raw body: no hidden descriptions in it
}

// Public: get welcome message
app.get('/api/welcome', (_req, res) => {
  const welcome = readArticles().find((a) => a.type === 'welcome')
  res.json(annotateBody(welcome) || null)
})

// Newest first: by date (dd/mm/yyyy), same-day articles in reverse creation order. The file keeps creation order.
const dateKey = (d) => (typeof d === 'string' && /^\d{2}\/\d{2}\/\d{4}$/.test(d) ? d.slice(6) + d.slice(3, 5) + d.slice(0, 2) : '')
const newestFirst = (articles) => articles
  .map((a, i) => [a, i])
  .sort(([a, i], [b, j]) => dateKey(b.date).localeCompare(dateKey(a.date)) || j - i)
  .map(([a]) => a)

// Public: get live articles (excluding welcome)
app.get('/api/articles', (_req, res) => {
  const articles = readArticles().filter((a) => a.live && a.type !== 'welcome')
  res.json(newestFirst(articles).map(withPreview))
})

// Auth: get all articles (including drafts)
app.get('/api/articles/all', auth, (_req, res) => {
  res.json(newestFirst(readArticles()).map((a) => annotateBody(a, { editor: true }))) // alt only: the editor never saves the hidden text back
})

// Auth: create article
app.post('/api/articles', auth, (req, res) => {
  const { title, body, live } = req.body
  if (!title) return res.status(400).json({ error: 'title required' })
  const articles = readArticles()
  const article = {
    id: uniqueSlug(title, articles),
    title,
    body: body || '',
    date: new Date().toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }),
    live: live === undefined || Boolean(live), // "save as draft" sends false; anything else is published at once
  }
  articles.push(article)
  writeArticles(articles)
  res.json(article)
})

// Auth: update article
app.put('/api/articles/:id', auth, (req, res) => {
  const articles = readArticles()
  const idx = articles.findIndex((a) => a.id === req.params.id)
  if (idx === -1) return res.status(404).json({ error: 'not found' })
  const { title, body, live } = req.body
  if (title !== undefined && title !== articles[idx].title && articles[idx].type !== 'welcome') {
    articles[idx].title = title
    articles[idx].id = uniqueSlug(title, articles.filter((_, i) => i !== idx))
  } else if (title !== undefined) {
    articles[idx].title = title
  }
  if (body !== undefined) articles[idx].body = body
  if (live !== undefined) articles[idx].live = live
  writeArticles(articles)
  res.json(articles[idx])
})

// Auth: delete article
app.delete('/api/articles/:id', auth, (req, res) => {
  let articles = readArticles()
  articles = articles.filter((a) => a.id !== req.params.id)
  writeArticles(articles)
  res.json({ ok: true })
})

// Tools (auth): Thinking Machine briefs
// Uploads (POST, and POST /copy for an image elsewhere on the web) and the images library: what the store holds,
// with alt text and descriptions, where each is used. At start-up anything on disk the library doesn't know gets a record.
app.use('/api/uploads', uploadsRouter({ store, auth, sharp, library, actor }))
app.use('/api/images', library.router(auth, { sources: { readArticles }, actor }))
store.list()
  .then((objects) => { const added = library.adopt({ articles: readArticles(), objects }); if (added) console.log(`[images] ${added} file(s) the library did not know were added to it`) })
  .catch((e) => console.error(`[images] ${e.message}`))

app.use('/api/thinking', auth, thinkingRouter(join(DATA_DIR, 'thinking.json')))
app.use('/api/tasklists', auth, tasklistsRouter(join(DATA_DIR, 'tasklists.json')))
app.use('/api/eh', auth, eventHorizonRouter())

// SPA fallback — index.html with social-preview tags for the page being shared (server/share.js)
app.get('/{*splat}', shareHandler({ indexFile: join(__dirname, 'dist', 'index.html'), origin: origins[0], readArticles, feedbackSiteId: FEEDBAKKR_SITE_ID }))

app.listen(PORT, () => {
  console.log(`sutomi ${VERSION}, built on Platen by Alexander Miller — running on port ${PORT}${FEEDBAKKR_SITE_ID ? ' with the Feedbakkr widget' : ''}`)
})
