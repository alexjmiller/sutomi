import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inviteState, validPerson, INVITE_DAYS } from '../server/auth.js'

test('inviteState: open until it is used or expires', () => {
  const t = Date.parse('2026-11-04T12:00:00Z')
  const inv = { createdAt: t, expiresAt: t + INVITE_DAYS * 86400000, usedAt: null }
  assert.equal(inviteState(inv, t), 'open')
  assert.equal(inviteState(inv, inv.expiresAt - 1), 'open')
  assert.equal(inviteState(inv, inv.expiresAt), 'expired')
  assert.equal(inviteState({ ...inv, usedAt: t + 10 }, t + 20), 'used')
  assert.equal(INVITE_DAYS, 7)
})

test('validPerson: trims, lower-cases the email, refuses blanks and bad addresses', () => {
  assert.deepEqual(validPerson({ name: '  Fiona ', email: ' Fiona@Example.ORG ' }).person, { name: 'Fiona', email: 'fiona@example.org' })
  assert.equal(validPerson({ email: 'a@b.co' }).error, 'a name is needed')
  assert.match(validPerson({ name: 'x', email: 'nope' }).error, /email/)
})
