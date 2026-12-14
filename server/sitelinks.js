// Links in stored HTML, shared by the server and the editor (from Platen, 2026-12-14; in server/ like listops.js — pure, the client bundle imports it too). Pure, no dependencies.
//
// A link to this site should be a path, and open in the same tab: a reader expects the site's own pages to behave like
// the nav. Pasted and typed links often arrive as full addresses on whichever host the editor was open on (the demo,
// the old host, the live domain), which break when the domain moves, and the editor used to mark every link to open in
// a new tab. localiseLinks() turns `https://<one of ours>/path` into `/path` and drops target/rel from links that stay
// on the site; links elsewhere keep their new-tab target. Applied on the way out by the server (so stored bodies need
// no rewriting) and by the editor when it cleans HTML.

/** True for a link that stays on this site: a path, a fragment, or a relative address — not mailto:/tel:/http(s). */
export const isInternal = (href) => { const h = String(href || '').trim(); return h !== '' && !/^[a-z][a-z0-9+.-]*:/i.test(h) && !h.startsWith('//') }

/** `https://host/path?x#y` → `/path?x#y` when host is one of ours (case-insensitive, port ignored); otherwise unchanged. */
export function localiseHref(href, hosts) {
  const m = /^https?:\/\/([^/?#]+)([^]*)$/i.exec(String(href || '').trim())
  if (!m) return href
  const host = m[1].replace(/:\d+$/, '').toLowerCase()
  if (!hosts.some((h) => h.toLowerCase() === host)) return href
  return m[2] || '/'
}

/** Rewrites every <a …> in the HTML: own-host addresses become paths; links that stay on the site lose target and rel. */
export function localiseLinks(html, { hosts = [] } = {}) {
  return String(html || '').replace(/<a\s([^>]*)>/gi, (tag, attrs) => {
    const m = /(^|\s)href="([^"]*)"/i.exec(attrs)
    if (!m) return tag
    const href = m[2]
    const local = localiseHref(href, hosts)
    let out = ` ${attrs}`.replace(/\shref="[^"]*"/i, ` href="${local}"`)
    if (isInternal(local)) out = out.replace(/\s(target|rel)="[^"]*"/gi, '')
    return `<a${out.replace(/\s+/g, ' ').trimEnd()}>`
  })
}
