import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { createHash } from 'crypto'
import { groupUsers } from '../server/auth.js'

const DAY = 86400000
const t = Date.parse('2026-11-25T12:00:00Z')
const alex = { id: 'A1', name: 'iCloud Keychain', person: { name: 'Alexander Miller', email: 'alex@example.org' }, lastUsedAt: t - DAY, createdAt: t - 20 * DAY }
const alex2 = { id: 'A2', name: 'iPhone', person: { name: 'Alexander Miller', email: 'Alex@Example.org' }, lastUsedAt: t - 2 * DAY, createdAt: t - 10 * DAY }
const unnamed = { id: 'U1', name: 'Chrome on Mac', person: null, lastUsedAt: null, createdAt: t - 30 * DAY }
const fionaOld = { token: 'f1', name: 'Fiona MacNiell', email: 'fiona@example.org', createdAt: t - 20 * DAY, expiresAt: t - 13 * DAY, usedAt: null }
const fionaNew = { token: 'f2', name: 'Fiona MacNeill', email: 'fiona@example.org', createdAt: t - DAY, expiresAt: t + 6 * DAY, usedAt: null }
const used = { token: 'a0', name: 'Alexander Miller', email: 'alex@example.org', createdAt: t - 25 * DAY, expiresAt: t - 18 * DAY, usedAt: t - 20 * DAY }
const sam = { token: 's1', name: 'Sam', email: 'sam@example.org', createdAt: t - 9 * DAY, expiresAt: t - 2 * DAY, usedAt: null }

test('groupUsers: one row per person, passkeys and the newest unused link together, me first', () => {
  const rows = groupUsers([unnamed, alex, alex2], [fionaOld, fionaNew, used, sam], { meCred: 'A2', t })
  assert.deepEqual(rows.map((r) => [r.key, r.state, r.passkeys.length, r.invite?.token || null, r.me]), [
    ['alex@example.org', 'active', 2, null, true],
    ['passkey:U1', 'active', 1, null, false],
    ['fiona@example.org', 'invited', 0, 'f2', false],
    ['sam@example.org', 'expired', 0, 's1', false],
  ])
  assert.equal(rows[0].lastUsedAt, t - DAY) // the most recent of the person's passkeys
  assert.equal(rows[0].role, 'admin')
  assert.equal(rows[2].name, 'Fiona MacNeill') // the newer link's spelling
  assert.equal(rows[1].name, null) // a passkey nobody has claimed yet
})

test('groupUsers: a used invitation adds no row of its own', () => {
  assert.deepEqual(groupUsers([], [used], { t }), [])
})

// The routes, against a temporary data dir with a hand-made passkey session.
test('users routes: list, remove access, re-invite replaces the old link', async () => {
  const [{ default: express }, { authRouter }] = await Promise.all([import('express'), import('../server/auth.js')])
  const dir = mkdtempSync(join(tmpdir(), 'sutomi-users-'))
  const now = Date.now()
  const creds = (...ids) => ids.map((id) => ({ id, publicKey: 'AA', counter: 0, transports: [], name: id, createdAt: now, lastUsedAt: null, person: id.startsWith('A') ? { name: 'Alexander Miller', email: 'alex@example.org' } : id.startsWith('F') ? { name: 'Fiona MacNeill', email: 'fiona@example.org' } : null }))
  writeFileSync(join(dir, 'passkeys.json'), JSON.stringify({ userId: 'dXNlcg', credentials: creds('A1', 'F1', 'F2') }))
  writeFileSync(join(dir, 'invites.json'), JSON.stringify([
    { token: 'f-old', name: 'Fiona MacNiell', email: 'fiona@example.org', createdAt: now - 20 * DAY, expiresAt: now - 13 * DAY, usedAt: null, credentialId: null },
    { token: 's-open', name: 'Sam', email: 'sam@example.org', createdAt: now - DAY, expiresAt: now + 6 * DAY, usedAt: null, credentialId: null },
  ]))
  const token = 'secret-token'
  writeFileSync(join(dir, 'sessions.json'), JSON.stringify([
    { hash: createHash('sha256').update(token).digest('hex'), via: 'passkey', by: 'Alexander Miller', cred: 'A1', createdAt: now, verifiedAt: now, expiresAt: now + DAY },
    { hash: createHash('sha256').update('fiona-token').digest('hex'), via: 'passkey', by: 'Fiona MacNeill', cred: 'F1', createdAt: now, verifiedAt: now, expiresAt: now + DAY },
  ]))
  const logged = []
  const auth = authRouter({ dataDir: dir, password: 'pw', log: (e) => logged.push(e) })
  const app = express()
  app.use(express.json())
  app.use('/api/auth', auth.router)
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)) })
  const base = `http://localhost:${server.address().port}/api/auth`
  const call = (path, init = {}) => fetch(base + path, { ...init, headers: { 'Content-Type': 'application/json', Cookie: `sutomi_session=${token}`, ...init.headers } })
  try {
    let rows = await (await call('/users')).json()
    assert.deepEqual(rows.map((r) => [r.key, r.state, r.passkeys.length, r.me]), [
      ['alex@example.org', 'active', 1, true], ['fiona@example.org', 'active', 2, false], ['sam@example.org', 'invited', 0, false],
    ])
    assert.equal(rows[1].invite, null) // Fiona's old expired link is hidden behind her passkeys
    assert.ok(!('publicKey' in rows[0].passkeys[0]))

    // not my own
    assert.equal((await call('/users/alex@example.org', { method: 'DELETE' })).status, 400)
    // a new link for a person replaces their old unused one
    let res = await call('/invites', { method: 'POST', body: JSON.stringify({ name: 'Fiona MacNeill', email: 'fiona@example.org' }) })
    assert.equal(res.status, 200)
    const made = await res.json()
    const stored = JSON.parse(readFileSync(join(dir, 'invites.json'), 'utf8'))
    assert.deepEqual(stored.map((i) => i.token).sort(), [made.token, 's-open'].sort())
    rows = await (await call('/users')).json()
    assert.equal(rows[1].invite.token, made.token)
    assert.equal(rows[1].state, 'active') // still active: the link is for another device

    // remove Fiona: both passkeys, her link, and her session
    res = await call('/users/Fiona@example.org', { method: 'DELETE' })
    assert.equal(res.status, 200)
    rows = await (await call('/users')).json()
    assert.deepEqual(rows.map((r) => r.key), ['alex@example.org', 'sam@example.org'])
    assert.equal((await fetch(base + '/me', { headers: { Cookie: 'sutomi_session=fiona-token' } })).status, 401)
    assert.equal(logged.at(-1).action, 'removed access for')
    assert.equal(logged.at(-1).title, 'Fiona MacNeill')

    // withdrawing an invitation-only user
    res = await call('/users/sam@example.org', { method: 'DELETE' })
    assert.equal(res.status, 200)
    assert.equal(logged.at(-1).action, 'withdrew the invitation for')
    assert.equal((await call('/users/sam@example.org', { method: 'DELETE' })).status, 404)
    // the last passkey stays
    writeFileSync(join(dir, 'passkeys.json'), JSON.stringify({ userId: 'dXNlcg', credentials: [...creds('A1'), { ...creds('B1')[0], person: { name: 'Bo', email: 'bo@example.org' } }] }))
    assert.equal((await call('/users/bo@example.org', { method: 'DELETE' })).status, 200)
    assert.equal(JSON.parse(readFileSync(join(dir, 'passkeys.json'), 'utf8')).credentials.length, 1)
  } finally { server.close() }
})
