import { notifyUnauthorized } from './auth'

/** Send one file to the server (POST /api/uploads). Resolves { url, kind: 'image' | 'file', name, size, width?, height? }. */
export async function upload(file) {
  const res = await fetch('/api/uploads', {
    method: 'POST',
    headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name || 'file') },
    body: file,
  })
  if (res.status === 401) notifyUnauthorized()
  let data = {}
  try { data = await res.json() } catch { /* no body */ }
  if (!res.ok) throw new Error(data.error || `upload failed (${res.status})`)
  return data
}

/**
 * Tell the library what an image shows (its alt text) from the editor; an empty alt marks it decorative. An image
 * the library doesn't know (one pasted from elsewhere) is a 404 the caller can ignore — its alt lives in the HTML.
 */
export async function describeImage(url, alt) {
  const res = await fetch('/api/images/alt', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url, alt, decorative: !alt }) })
  if (res.status === 401) notifyUnauthorized()
  return res.ok
}

/**
 * Copy an image from elsewhere on the web into our storage (POST /api/uploads/copy), so a page never depends on
 * another site. One of our own addresses comes back unchanged. Resolves { url, kind, name, … } like an upload.
 */
export async function copyImage(url) {
  const res = await fetch('/api/uploads/copy', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) })
  if (res.status === 401) notifyUnauthorized()
  let data = {}
  try { data = await res.json() } catch { /* no body */ }
  if (!res.ok) throw new Error(data.error || `copy failed (${res.status})`)
  return data
}

/** Images in a piece of HTML that nobody has described: no alt attribute at all (alt="" is a deliberate decorative image). */
export const undescribedImages = (html) => (String(html || '').match(/<img\b(?![^>]*\salt=)[^>]*>/g) || []).length

export const ACCEPT = 'image/*,.pdf,.fig,.zip,.pptx,.key,.txt,.csv,.ics,.md,.docx,.xlsx,.sketch'
