import { notifyUnauthorized } from '../../auth'

/** The stats summary for the last N days (signed in only): GET /api/stats?days=N — the sutomi edition of Platen's. */
export async function getStats(days) {
  const res = await fetch(`/api/stats?days=${days}`)
  if (res.status === 401) notifyUnauthorized()
  if (!res.ok) throw new Error(`request failed (${res.status})`)
  return res.json()
}
