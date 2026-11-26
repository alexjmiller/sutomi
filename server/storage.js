// Where uploaded images and files live: local disk under data/uploads (so they sit in the sutomi-data volume),
// served by express.static at /uploads. One interface — put(key, bytes, contentType) → public URL, remove(key),
// keyOf(url) → key or null, urlOf(key), list() — so the upload route, the library and the editor never know where
// the bytes are. The sutomi edition of Platen's server/storage.js, which also has an S3-style bucket store; sutomi
// keeps its images with the site, so only the local store is here.
import { mkdirSync, writeFileSync, rmSync, readdirSync, statSync, existsSync } from 'fs'
import { dirname, join } from 'path'

export function localStore(dir, publicBase = '/uploads') {
  return {
    kind: 'local',
    describe: `local disk (${dir})`,
    async put(key, bytes) {
      const file = join(dir, key)
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, bytes)
      return `${publicBase}/${key}`
    },
    async remove(key) { rmSync(join(dir, key), { force: true }) },
    keyOf(url) { return typeof url === 'string' && url.startsWith(publicBase + '/') ? url.slice(publicBase.length + 1) : null },
    urlOf(key) { return `${publicBase}/${key}` },
    /** Everything stored: [{ key, size, lastModified }]. */
    async list() {
      if (!existsSync(dir)) return []
      return readdirSync(dir, { recursive: true, withFileTypes: true }).filter((d) => d.isFile()).map((d) => {
        const key = join(d.parentPath ?? d.path, d.name).slice(dir.length + 1).split('\\').join('/')
        const st = statSync(join(dir, key))
        return { key, size: st.size, lastModified: st.mtime.toISOString() }
      })
    },
  }
}
