import { notifyUnauthorized } from '../../auth'

const API = '/api/images'
const headers = { 'Content-Type': 'application/json' }

async function checked(res) {
  if (res.status === 401) notifyUnauthorized()
  if (!res.ok) {
    let message = `request failed (${res.status})`
    try { message = (await res.json()).error || message } catch { /* keep the status */ }
    throw new Error(message)
  }
  return res
}

/** Everything in the library, newest first, each with `usedIn`; plus the home page photo slot: { items, home } */
export const getImages = async () => (await checked(await fetch(API))).json()
/** Change an image's text: { alt?, decorative?, description? } */
export const updateImage = async (id, patch) => (await checked(await fetch(`${API}/${encodeURIComponent(id)}`, { method: 'PATCH', headers, body: JSON.stringify(patch) }))).json()
export const deleteImage = async (id) => { await checked(await fetch(`${API}/${encodeURIComponent(id)}`, { method: 'DELETE' })) }
