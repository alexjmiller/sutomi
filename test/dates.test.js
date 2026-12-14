import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dayText, dateText, todayLondon } from '../server/dates.js'

test('dateText: one format for article dates, calendar days and timestamps, London time', () => {
  assert.equal(dayText('2026-11-20'), 'Fri 20 Nov 2026')
  assert.equal(dayText('2026-11-20', { year: false }), 'Fri 20 Nov')
  assert.equal(dayText('nope'), '')
  assert.equal(dateText('09/12/2026'), 'Wed 9 Dec 2026')
  assert.equal(dateText('2026-12-09'), 'Wed 9 Dec 2026')
  assert.equal(dateText('2026-11-01T11:00:00.000Z'), 'Sun 1 Nov 2026')
  assert.equal(dateText('2026-11-01T11:00:00.000Z', { time: true }), 'Sun 1 Nov 2026, 11:00')
  assert.equal(dateText('2026-07-01T11:00:00.000Z', { time: true }), 'Wed 1 Jul 2026, 12:00') // BST
  assert.equal(dateText(''), ''); assert.equal(dateText('nonsense'), '')
  assert.match(todayLondon(), /^\d{4}-\d{2}-\d{2}$/)
})
