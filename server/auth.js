// Sign-in with passkeys (WebAuthn), server side. One user (the site owner); any number of devices.
//
// - Credentials live in data/passkeys.json, sessions in data/sessions.json (both in the data volume).
// - A session is a random token in an HttpOnly cookie; the file holds only its hash. The browser never
//   sees a secret it can read, and logging out revokes the session server-side.
// - Touch ID / Face ID (user verification) is required on every assertion and at enrolment.
// - Password sign-in exists only to enrol the first passkey: once one is registered the route closes
//   (403). If every device is lost, clear data/passkeys.json on the server to reopen it.
// - Adding or removing a passkey needs a sign-in within the last few minutes (the client re-asserts).
// - The users page (GET /users) groups passkeys and unused invitations by person; DELETE /users/:email removes a
//   person's access (every passkey with that email, their unused invitation, their sessions). Everyone is an admin.
// - People are invited: a signed-in user makes an invitation (name + email) and shares its link, /join/<token>,
//   which is good for INVITE_DAYS and one passkey. The passkey that accepts it carries { person: { name, email } }
//   and sessions carry the person's name. Devices added later from such a session inherit the person. All
//   passkeys still belong to the one WebAuthn user (the site), as before. Inviting yourself is the way to put a
//   passkey on a new device when the old one is out of reach.
// - An API token (SUTOMI_API_TOKEN) is accepted as `Authorization: Bearer …` by requireAuth for
//   server-to-server use (sutomi-mcp). It never counts as a fresh sign-in, so it cannot touch passkeys or users.
// - The optional `log` callback gets one entry per change to who can sign in (shape of a change-log entry).
//
// This file is the sutomi edition of Platen's server/auth.js (~/Projects/letstalkux); keep the two in step.
//
// Env: SUTOMI_RP_ID (default sutomi.net in production, localhost in dev), SUTOMI_ORIGIN (comma list;
// default https://sutomi.net or the local dev origins), SUTOMI_PASSWORD (bootstrap only), SUTOMI_API_TOKEN.
import { Router } from 'express'
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs'
import { join } from 'path'
import { createHash, randomBytes, timingSafeEqual } from 'crypto'
import {
  generateRegistrationOptions, verifyRegistrationResponse,
  generateAuthenticationOptions, verifyAuthenticationResponse,
} from '@simplewebauthn/server'

const PROD = process.env.NODE_ENV === 'production'
const RP_ID = process.env.SUTOMI_RP_ID || (PROD ? 'sutomi.net' : 'localhost')
const ORIGINS = (process.env.SUTOMI_ORIGIN || (PROD ? 'https://sutomi.net' : 'http://localhost:3000,http://localhost:5173'))
  .split(',').map((s) => s.trim()).filter(Boolean)
const RP_NAME = 'sutomi'
const USER_NAME = 'alexander'
const DISPLAY_NAME = 'Alex'
const COOKIE = 'sutomi_session'
const SESSION_DAYS = 30
const CHALLENGE_MS = 2 * 60 * 1000
const FRESH_MS = 10 * 60 * 1000 // how recent a sign-in must be to change the passkey list
export const INVITE_DAYS = 7
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

/** open | used | expired */
export const inviteState = (invite, t = Date.now()) => (invite.usedAt ? 'used' : invite.expiresAt <= t ? 'expired' : 'open')

/** The name and email an invitation (or a user's own details) must carry. */
export function validPerson(input = {}) {
  const name = String(input.name ?? '').trim().slice(0, 80)
  const email = String(input.email ?? '').trim().toLowerCase().slice(0, 254)
  if (!name) return { error: 'a name is needed' }
  if (!EMAIL_RE.test(email)) return { error: "that doesn't look like an email address" }
  return { person: { name, email } }
}

/**
 * The users page: passkeys and invitations grouped by person (lower-cased email). A passkey without a person
 * is a row of its own ("not named yet"); a used invitation belongs to whoever enrolled with it and adds nothing.
 * state: active (has a passkey) | invited (an open link, no passkey yet) | expired (only an expired link).
 */
export function groupUsers(credentials, invites, { meCred = null, t = Date.now() } = {}) {
  const rows = new Map()
  const row = (key, name, email) => {
    if (!rows.has(key)) rows.set(key, { key, name, email, role: 'admin', state: 'active', passkeys: [], invite: null, lastUsedAt: null, me: false })
    return rows.get(key)
  }
  for (const c of credentials) {
    const r = c.person ? row(c.person.email.toLowerCase(), c.person.name, c.person.email) : row(`passkey:${c.id}`, null, null)
    r.passkeys.push(c)
    if (c.lastUsedAt && (!r.lastUsedAt || c.lastUsedAt > r.lastUsedAt)) r.lastUsedAt = c.lastUsedAt
    if (meCred && c.id === meCred) r.me = true
  }
  for (const i of invites) {
    const state = inviteState(i, t)
    if (state === 'used') continue
    const r = row(i.email.toLowerCase(), i.name, i.email)
    if (!r.invite || i.createdAt > r.invite.createdAt) { // the newest unused link is the one that counts, and names the person until they enrol
      r.invite = { ...i, state }
      if (!r.passkeys.length) { r.name = i.name; r.email = i.email }
    }
  }
  for (const r of rows.values()) {
    if (r.passkeys.length === 0) r.state = r.invite?.state === 'open' ? 'invited' : 'expired'
    else if (r.invite?.state === 'expired') r.invite = null // an old link means nothing once they are in
  }
  const order = { active: 0, invited: 1, expired: 2 }
  return [...rows.values()].sort((a, b) => (b.me - a.me) || (order[a.state] - order[b.state]) || (a.name || '').localeCompare(b.name || ''))
}

// Where a passkey lives, from the authenticator's AAGUID. A synced one (iCloud Keychain, a password manager)
// works from any browser on any device that shares it, so that is a better name than "Mac · Safari".
const PROVIDERS = {
  'fbfc3007-154e-4ecc-8c0b-6e020557d7bd': 'iCloud Keychain',
  'ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4': 'Google Password Manager',
  'adce0002-35bc-c60a-648b-0b25f1f05503': 'Chrome on Mac',
  '08987058-cadc-4b81-b6e1-30de50dcbe96': 'Windows Hello',
  '9ddd1817-af5a-4672-a2b9-3e3dd95000a9': 'Windows Hello',
  'bada5566-a7aa-401f-bd96-45619a55120d': '1Password',
  'd548826e-79b4-db40-a3d8-11116f7e8349': 'Bitwarden',
  '531126d6-e717-415c-9320-3d9aa6981239': 'Dashlane',
  '50726f74-6f6e-5061-7373-50726f746f6e': 'Proton Pass',
  'b5397666-4885-aa6b-cebf-e52262a439a2': 'Chromium browser',
}

const sha = (s) => createHash('sha256').update(s).digest('hex')
const sameSecret = (a, b) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest())
const now = () => Date.now()

function jsonFile(path, empty) {
  return {
    read() {
      if (!existsSync(path)) return structuredClone(empty)
      try { return JSON.parse(readFileSync(path, 'utf-8')) } catch { return structuredClone(empty) }
    },
    write(value) {
      const dir = join(path, '..')
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
      writeFileSync(path, JSON.stringify(value, null, 2))
    },
  }
}

/** Minimal cookie parsing — one cookie matters and nothing else is read. */
function cookieValue(req, name) {
  const header = req.headers.cookie
  if (!header) return null
  for (const part of header.split(';')) {
    const i = part.indexOf('=')
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim())
  }
  return null
}

function setCookie(res, value, maxAgeSeconds) {
  const attrs = [`${COOKIE}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAgeSeconds}`]
  if (PROD) attrs.push('Secure')
  res.setHeader('Set-Cookie', attrs.join('; '))
}

/** The visitor's address: Cloudflare's header when proxied, else what Express derives behind Traefik. */
/** Who is acting: the person's or passkey's name, or the sign-in method for sessions from before this field. */
export const actor = (req) => req.session?.by || req.session?.via || 'unknown'

export const clientIp = (req) => String(req.headers['cf-connecting-ip'] || req.ip || 'unknown')

/** Sign-in outcomes go to the container log (never the secret itself). */
const log = (req, what) => console.log(`[auth] ${new Date().toISOString()} ${clientIp(req)} ${what}`)

/** A few attempts per client per window on the sign-in routes; everything else is unmetered. */
export function rateLimiter({ max, windowMs }) {
  const hits = new Map()
  return (req, res, next) => {
    const key = clientIp(req)
    const t = now()
    const entry = hits.get(key) || { count: 0, start: t }
    if (t - entry.start > windowMs) { entry.count = 0; entry.start = t }
    entry.count += 1
    hits.set(key, entry)
    if (hits.size > 5000) for (const [k, e] of hits) if (t - e.start > windowMs) hits.delete(k)
    if (entry.count > max) { log(req, `rate limited ${req.path}`); return res.status(429).json({ error: 'too many attempts — try again later' }) }
    next()
  }
}

export function authRouter({ dataDir, password, apiToken = '', log: changeLog = () => {} }) {
  const passkeys = jsonFile(join(dataDir, 'passkeys.json'), { userId: null, credentials: [] })
  const sessions = jsonFile(join(dataDir, 'sessions.json'), [])
  const invites = jsonFile(join(dataDir, 'invites.json'), [])
  const byName = (c) => c?.person?.name || c?.name || 'passkey' // what a session calls this passkey's owner
  const credOf = (session) => (session?.cred ? store().credentials.find((c) => c.id === session.cred) || null : null)
  const challenges = new Map() // challenge -> { kind, expires }
  const router = Router()

  function store() {
    const data = passkeys.read()
    if (!data.userId) { data.userId = randomBytes(16).toString('base64url'); passkeys.write(data) }
    return data
  }
  const passwordOpen = () => Boolean(password) && store().credentials.length === 0

  function rememberChallenge(challenge, kind) {
    for (const [c, e] of challenges) if (e.expires < now()) challenges.delete(c)
    challenges.set(challenge, { kind, expires: now() + CHALLENGE_MS })
  }
  function takeChallenge(kind) {
    return (challenge) => {
      const e = challenges.get(challenge)
      challenges.delete(challenge)
      return Boolean(e && e.kind === kind && e.expires >= now())
    }
  }

  function liveSessions() {
    const t = now()
    return sessions.read().filter((s) => s.expiresAt > t)
  }
  function sessionOf(req) {
    const token = cookieValue(req, COOKIE)
    if (!token) return null
    const hash = sha(token)
    return liveSessions().find((s) => s.hash === hash) || null
  }
  function createSession(res, via, by = via, cred = null) { // `by`: the person's or passkey's name, or "password"
    const token = randomBytes(32).toString('base64url')
    const t = now()
    const session = { hash: sha(token), via, by, cred, createdAt: t, verifiedAt: t, expiresAt: t + SESSION_DAYS * 86400000 }
    sessions.write([...liveSessions(), session])
    setCookie(res, token, SESSION_DAYS * 86400)
    return session
  }
  function refreshSession(session) {
    const all = liveSessions().map((s) => (s.hash === session.hash ? { ...s, verifiedAt: now() } : s))
    sessions.write(all)
  }
  function dropSession(session) {
    sessions.write(liveSessions().filter((s) => s.hash !== session.hash))
  }

  /** Express middleware: a valid session cookie, or the API token as a bearer, or 401. */
  function requireAuth(req, res, next) {
    const header = req.headers.authorization
    if (header !== undefined) {
      // A bearer request is judged on the token alone (the cookie is ignored). verifiedAt 0 = never fresh.
      const given = String(header).startsWith('Bearer ') ? String(header).slice(7).trim() : ''
      if (!apiToken || !given || !sameSecret(given, apiToken)) { log(req, 'api token refused'); return res.status(401).json({ error: 'unauthorized' }) }
      req.session = { via: 'token', createdAt: 0, verifiedAt: 0, expiresAt: null }
      return next()
    }
    const session = sessionOf(req)
    if (!session) return res.status(401).json({ error: 'unauthorized' })
    req.session = session
    next()
  }
  /** Changing the passkey list needs a recent sign-in — unless there is nothing to protect yet. */
  function requireFresh(req, res, next) {
    if (req.session.via === 'token') return res.status(403).json({ error: 'passkeys cannot be managed with the API token' })
    if (store().credentials.length === 0) return next()
    if (req.session.via === 'password') return res.status(403).json({ error: 'sign in with a passkey to change the passkeys' })
    if (now() - req.session.verifiedAt > FRESH_MS) return res.status(403).json({ error: 'reauth' })
    next()
  }

  const user = (cred) => ({ name: cred?.person?.name || DISPLAY_NAME, email: cred?.person?.email || null, named: Boolean(cred?.person) })
  const publicCredential = (c) => ({
    id: c.id, name: c.name, provider: c.provider || null, createdAt: c.createdAt, lastUsedAt: c.lastUsedAt || null, backedUp: Boolean(c.backedUp), person: c.person || null,
  })
  const toCredential = (c) => ({ id: c.id, publicKey: Buffer.from(c.publicKey, 'base64url'), counter: c.counter, transports: c.transports })

  const limited = rateLimiter({ max: 20, windowMs: 15 * 60 * 1000 })

  // What the login page should offer.
  router.get('/status', (req, res) => {
    const session = sessionOf(req)
    res.json({ passkeys: store().credentials.length, passwordLogin: passwordOpen(), user: session ? user(credOf(session)) : null })
  })

  router.get('/me', requireAuth, (req, res) => {
    const u = user(credOf(req.session))
    res.json({ ...u, via: req.session.via, session: { createdAt: req.session.createdAt, verifiedAt: req.session.verifiedAt, expiresAt: req.session.expiresAt } })
  })

  // A user's own name and email, kept on the passkey they are signed in with (devices added from this session inherit it).
  router.patch('/me', requireAuth, (req, res) => {
    if (req.session.via !== 'passkey') return res.status(403).json({ error: 'sign in with a passkey to set your name' })
    const { person, error } = validPerson(req.body)
    if (error) return res.status(400).json({ error })
    const data = store()
    const cred = data.credentials.find((c) => c.id === req.session.cred)
    if (!cred) return res.status(400).json({ error: 'this sign-in predates named users — sign out and in again first' })
    cred.person = person
    passkeys.write(data)
    sessions.write(liveSessions().map((s) => (s.hash === req.session.hash ? { ...s, by: person.name } : s)))
    req.session.by = person.name
    changeLog({ by: person.name, action: 'set their name and email', kind: 'user', id: cred.id, title: person.name })
    res.json(user(cred))
  })

  router.post('/logout', (req, res) => {
    const session = sessionOf(req)
    if (session) dropSession(session)
    setCookie(res, '', 0)
    res.json({ ok: true })
  })

  // Bootstrap: the password signs in only while no passkey exists.
  router.post('/password', limited, (req, res) => {
    if (!passwordOpen()) { log(req, 'password sign-in refused: closed'); return res.status(403).json({ error: 'password sign-in is closed — use a passkey' }) }
    const given = Buffer.from(String(req.body?.password || ''))
    const expected = Buffer.from(password)
    const ok = given.length === expected.length && timingSafeEqual(given, expected)
    if (!ok) { log(req, `password sign-in failed (${given.length} chars given, ${expected.length} expected)`); return res.status(401).json({ error: 'wrong password' }) }
    log(req, 'password sign-in ok')
    createSession(res, 'password', 'password')
    res.json(user(null))
  })

  // Sign in with a passkey — or, with a live session, re-verify it for a sensitive change.
  router.post('/login/options', limited, async (_req, res) => {
    const { credentials } = store()
    if (!credentials.length) return res.status(404).json({ error: 'no passkeys yet' })
    const options = await generateAuthenticationOptions({
      rpID: RP_ID,
      allowCredentials: credentials.map((c) => ({ id: c.id, transports: c.transports })),
      userVerification: 'required',
    })
    rememberChallenge(options.challenge, 'login')
    res.json(options)
  })

  router.post('/login/verify', limited, async (req, res) => {
    const response = req.body?.response
    const data = store()
    const stored = response?.id ? data.credentials.find((c) => c.id === response.id) : null
    if (!stored) return res.status(400).json({ error: 'unknown passkey' })
    let result
    try {
      result = await verifyAuthenticationResponse({
        response,
        expectedChallenge: takeChallenge('login'),
        expectedOrigin: ORIGINS,
        expectedRPID: RP_ID,
        credential: toCredential(stored),
        requireUserVerification: true,
      })
    } catch (err) {
      log(req, `passkey sign-in failed: ${err.message}`)
      return res.status(400).json({ error: err.message || 'verification failed' })
    }
    if (!result.verified) { log(req, 'passkey sign-in not verified'); return res.status(401).json({ error: 'not verified' }) }
    log(req, `passkey sign-in ok (${stored.name})`)
    stored.counter = result.authenticationInfo.newCounter
    stored.lastUsedAt = now()
    stored.backedUp = result.authenticationInfo.credentialBackedUp
    passkeys.write(data)
    const existing = sessionOf(req)
    if (existing) refreshSession(existing)
    else createSession(res, 'passkey', byName(stored), stored.id)
    res.json(user(stored))
  })

  // Managing the passkeys themselves (signed in, and recently so).
  router.get('/passkeys', requireAuth, (_req, res) => {
    res.json(store().credentials.map(publicCredential))
  })

  router.post('/passkeys/options', requireAuth, requireFresh, async (_req, res) => {
    const data = store()
    const options = await generateRegistrationOptions({
      rpName: RP_NAME,
      rpID: RP_ID,
      userName: USER_NAME,
      userDisplayName: DISPLAY_NAME,
      userID: Buffer.from(data.userId, 'base64url'),
      attestationType: 'none',
      excludeCredentials: data.credentials.map((c) => ({ id: c.id, transports: c.transports })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    })
    rememberChallenge(options.challenge, 'register')
    res.json(options)
  })

  router.post('/passkeys/verify', requireAuth, requireFresh, async (req, res) => {
    const { response, name, auto } = req.body || {} // auto: the name is the client's own guess, not typed
    let result
    try {
      result = await verifyRegistrationResponse({
        response,
        expectedChallenge: takeChallenge('register'),
        expectedOrigin: ORIGINS,
        expectedRPID: RP_ID,
        requireUserVerification: true,
      })
    } catch (err) {
      return res.status(400).json({ error: err.message || 'verification failed' })
    }
    if (!result.verified) return res.status(400).json({ error: 'not verified' })
    const { credential, credentialBackedUp, credentialDeviceType, aaguid } = result.registrationInfo
    const data = store()
    if (data.credentials.some((c) => c.id === credential.id)) return res.status(409).json({ error: 'already registered' })
    const provider = PROVIDERS[aaguid] || null
    const typed = String(name || '').trim().slice(0, 60)
    const person = credOf(req.session)?.person || null // another device for the same person
    data.credentials.push({
      person,
      id: credential.id,
      publicKey: Buffer.from(credential.publicKey).toString('base64url'),
      counter: credential.counter,
      transports: credential.transports || [],
      deviceType: credentialDeviceType,
      backedUp: credentialBackedUp,
      aaguid,
      provider,
      name: (auto && provider) || typed || provider || 'passkey',
      createdAt: now(),
      lastUsedAt: null,
    })
    passkeys.write(data)
    res.json(data.credentials.map(publicCredential))
  })

  // --- Invitations: a signed-in user names a person; the link lets that person enrol one passkey, once, within INVITE_DAYS ---
  const publicInvite = (i) => ({ token: i.token, name: i.name, email: i.email, createdAt: i.createdAt, createdBy: i.createdBy, expiresAt: i.expiresAt, usedAt: i.usedAt || null, state: inviteState(i) })

  router.get('/invites', requireAuth, (_req, res) => res.json(invites.read().map(publicInvite).reverse()))

  router.post('/invites', requireAuth, requireFresh, (req, res) => {
    const { person, error } = validPerson(req.body)
    if (error) return res.status(400).json({ error })
    const all = invites.read()
    const t = now()
    const invite = { token: randomBytes(12).toString('base64url'), ...person, createdAt: t, createdBy: req.session.by || req.session.via, expiresAt: t + INVITE_DAYS * 86400000, usedAt: null, credentialId: null }
    const kept = all.filter((i) => inviteState(i, t) === 'used' || i.email !== person.email) // one unused link per person: a new one replaces the old
    invites.write([...kept.filter((i) => inviteState(i, t) === 'open' || t - i.createdAt < 90 * 86400000), invite]) // old used/expired ones fall away after 90 days
    log(req, `invited ${person.email}`)
    changeLog({ by: req.session.by || req.session.via, action: 'invited', kind: 'user', id: invite.token, title: person.name })
    res.json(publicInvite(invite))
  })

  router.delete('/invites/:token', requireAuth, requireFresh, (req, res) => {
    const all = invites.read()
    const invite = all.find((i) => i.token === req.params.token)
    if (!invite) return res.status(404).json({ error: 'not found' })
    invites.write(all.filter((i) => i !== invite))
    changeLog({ by: req.session.by || req.session.via, action: 'withdrew the invitation for', kind: 'user', id: invite.token, title: invite.name })
    res.json({ ok: true })
  })

  // --- Users: the same passkeys and invitations, grouped by person, for the users page ---
  const publicUser = (r) => ({
    key: r.key, name: r.name, email: r.email, role: r.role, state: r.state, me: r.me, lastUsedAt: r.lastUsedAt,
    passkeys: r.passkeys.map(publicCredential), invite: r.invite ? publicInvite(r.invite) : null,
  })
  router.get('/users', requireAuth, (req, res) => {
    res.json(groupUsers(store().credentials, invites.read(), { meCred: req.session.cred }).map(publicUser))
  })

  // Remove a person's access: every passkey carrying their email and every unused invitation for it.
  router.delete('/users/:email', requireAuth, requireFresh, (req, res) => {
    const email = String(req.params.email || '').trim().toLowerCase()
    const data = store()
    const mine = credOf(req.session)
    if (mine?.person?.email?.toLowerCase() === email) return res.status(400).json({ error: 'you cannot remove your own access' })
    const theirs = data.credentials.filter((c) => c.person?.email?.toLowerCase() === email)
    const open = invites.read().filter((i) => i.email.toLowerCase() === email && inviteState(i) !== 'used')
    if (!theirs.length && !open.length) return res.status(404).json({ error: 'not found' })
    if (theirs.length && theirs.length === data.credentials.length) return res.status(400).json({ error: 'keep at least one passkey' })
    const name = theirs[0]?.person?.name || open[0]?.name || email
    if (theirs.length) { data.credentials = data.credentials.filter((c) => !theirs.includes(c)); passkeys.write(data) }
    if (open.length) invites.write(invites.read().filter((i) => !open.some((o) => o.token === i.token)))
    sessions.write(liveSessions().filter((s) => !theirs.some((c) => c.id === s.cred))) // they are signed out everywhere
    log(req, `removed access for ${email} (${theirs.length} passkeys, ${open.length} invitations)`)
    changeLog({ by: req.session.by || req.session.via, action: theirs.length ? 'removed access for' : 'withdrew the invitation for', kind: 'user', id: email, title: name })
    res.json({ ok: true })
  })

  // public: what the join page shows (no email), and the enrolment ceremony itself
  const openInvite = (token) => { const i = invites.read().find((x) => x.token === token); return i && inviteState(i) === 'open' ? i : null }

  router.get('/invites/:token', limited, (req, res) => {
    const i = invites.read().find((x) => x.token === req.params.token)
    if (!i) return res.status(404).json({ error: 'no such invitation' })
    res.json({ name: i.name, state: inviteState(i) })
  })

  router.post('/invites/:token/options', limited, async (req, res) => {
    const i = openInvite(req.params.token)
    if (!i) return res.status(410).json({ error: 'this invitation is no longer open' })
    const data = store()
    const options = await generateRegistrationOptions({
      rpName: RP_NAME, rpID: RP_ID, userName: USER_NAME, userDisplayName: DISPLAY_NAME, userID: Buffer.from(data.userId, 'base64url'),
      attestationType: 'none', excludeCredentials: data.credentials.map((c) => ({ id: c.id, transports: c.transports })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    })
    rememberChallenge(options.challenge, `invite:${i.token}`)
    res.json(options)
  })

  router.post('/invites/:token/verify', limited, async (req, res) => {
    const i = openInvite(req.params.token)
    if (!i) return res.status(410).json({ error: 'this invitation is no longer open' })
    let result
    try {
      result = await verifyRegistrationResponse({ response: req.body?.response, expectedChallenge: takeChallenge(`invite:${i.token}`), expectedOrigin: ORIGINS, expectedRPID: RP_ID, requireUserVerification: true })
    } catch (err) {
      log(req, `invitation enrolment failed: ${err.message}`)
      return res.status(400).json({ error: err.message || 'verification failed' })
    }
    if (!result.verified) return res.status(400).json({ error: 'not verified' })
    const { credential, credentialBackedUp, credentialDeviceType, aaguid } = result.registrationInfo
    const data = store()
    if (data.credentials.some((c) => c.id === credential.id)) return res.status(409).json({ error: 'already registered' })
    const provider = PROVIDERS[aaguid] || null
    const cred = {
      person: { name: i.name, email: i.email },
      id: credential.id, publicKey: Buffer.from(credential.publicKey).toString('base64url'), counter: credential.counter,
      transports: credential.transports || [], deviceType: credentialDeviceType, backedUp: credentialBackedUp, aaguid, provider,
      name: provider || 'passkey', createdAt: now(), lastUsedAt: now(),
    }
    data.credentials.push(cred)
    passkeys.write(data)
    invites.write(invites.read().map((x) => (x.token === i.token ? { ...x, usedAt: now(), credentialId: cred.id } : x)))
    log(req, `invitation accepted by ${i.email} (${cred.name})`)
    changeLog({ by: i.name, action: 'joined', kind: 'user', id: cred.id, title: i.name })
    createSession(res, 'passkey', i.name, cred.id)
    res.json(user(cred))
  })

  router.patch('/passkeys/:id', requireAuth, (req, res) => {
    const data = store()
    const cred = data.credentials.find((c) => c.id === req.params.id)
    if (!cred) return res.status(404).json({ error: 'not found' })
    const name = String(req.body?.name || '').trim().slice(0, 60)
    if (!name) return res.status(400).json({ error: 'name required' })
    cred.name = name
    passkeys.write(data)
    res.json(data.credentials.map(publicCredential))
  })

  router.delete('/passkeys/:id', requireAuth, requireFresh, (req, res) => {
    const data = store()
    if (!data.credentials.some((c) => c.id === req.params.id)) return res.status(404).json({ error: 'not found' })
    if (data.credentials.length === 1) return res.status(400).json({ error: 'keep at least one passkey' })
    data.credentials = data.credentials.filter((c) => c.id !== req.params.id)
    passkeys.write(data)
    res.json(data.credentials.map(publicCredential))
  })

  return { router, requireAuth, origins: ORIGINS, signedIn: (req) => Boolean(sessionOf(req)) } // signedIn: the stats leave the signed-in user out
}
