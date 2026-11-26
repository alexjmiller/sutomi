import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { getImages, updateImage, deleteImage } from './api'
import { upload, ACCEPT } from '../../uploads'
import './images.css'

// The sutomi edition of Platen's images tool (~/Projects/letstalkux/src/tools/images): no event covers, no home page photo slot.

const FILTERS = [
  { id: 'all', name: 'everything' },
  { id: 'todo', name: 'need a description' },
  { id: 'images', name: 'images' },
  { id: 'files', name: 'files' },
]

const size = (n) => (!n ? '' : n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)
const when = (iso) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '')
const needs = (e) => e.kind === 'image' && !e.decorative && !e.alt
export const status = (e) => (e.kind !== 'image' ? null : e.decorative ? ['decorative', 'quiet'] : e.alt ? ['described', 'live'] : ['no description yet', 'todo'])

/** Where a file is used, as links where there is a page to go to. */
function UsedIn({ list }) {
  if (!list.length) return <span className="img-unused">not used anywhere yet</span>
  const to = (u) => ({ article: `/article/${u.id}`, page: '/' })[u.kind]
  const label = (u) => ({ article: 'the article', page: 'the welcome message' })[u.kind]
  return (
    <span>used in {list.map((u, i) => <span key={u.kind + u.id}>{i > 0 && ', '}{u.kind === 'page' ? <Link to={to(u)}>{label(u)}</Link> : <>{label(u)} <Link to={to(u)}>{u.title}</Link></>}</span>)}</span>
  )
}

export default function ManageImages() {
  const [items, setItems] = useState([])
  const [filter, setFilter] = useState('all')
  const [drafts, setDrafts] = useState({}) // id → the text being edited, until saved
  const [notes, setNotes] = useState({}) // id → "saved 12:04" / an error
  const [confirm, setConfirm] = useState(null) // id waiting for a second click on delete
  const [problem, setProblem] = useState(null)
  const [uploading, setUploading] = useState(null)
  const fileRef = useRef()

  const refresh = () => getImages().then((r) => setItems(r.items)).catch((e) => setProblem(e.message))
  useEffect(() => { refresh() }, [])

  const draftOf = (e) => drafts[e.id] || { alt: e.alt || '', decorative: Boolean(e.decorative), description: e.description || '' }
  const setDraft = (e, patch) => setDrafts((d) => ({ ...d, [e.id]: { ...draftOf(e), ...patch } }))
  const changed = (e) => { const d = drafts[e.id]; return d && (d.alt !== (e.alt || '') || d.decorative !== Boolean(e.decorative) || d.description !== (e.description || '')) }
  const note = (e, text) => setNotes((n) => ({ ...n, [e.id]: text }))

  async function save(e) {
    const d = draftOf(e)
    try {
      const updated = await updateImage(e.id, d)
      setItems((all) => all.map((x) => (x.id === e.id ? updated : x)))
      setDrafts(({ [e.id]: _gone, ...rest }) => rest)
      note(e, `saved ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`)
    } catch (err) { note(e, `couldn't save: ${err.message}`) }
  }
  async function remove(e) {
    if (confirm !== e.id) return setConfirm(e.id)
    setConfirm(null)
    try { await deleteImage(e.id); setItems((all) => all.filter((x) => x.id !== e.id)) } catch (err) { note(e, err.message) }
  }
  async function addFiles(files) {
    for (const file of files) {
      setUploading(`uploading ${file.name}…`)
      try { await upload(file) } catch (err) { setProblem(`${file.name}: ${err.message}`) }
    }
    setUploading(null)
    refresh()
  }
  function copy(e) {
    const url = new URL(e.url, window.location.origin).href
    navigator.clipboard?.writeText(url).then(() => note(e, 'address copied'), () => note(e, url))
  }

  const todo = items.filter(needs).length
  const shown = items.filter((e) => filter === 'all' || (filter === 'todo' ? needs(e) : filter === 'images' ? e.kind === 'image' : e.kind !== 'image'))

  return (
    <main className="page img-page" id="main" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); addFiles([...e.dataTransfer.files]) }}>
      <Link to="/dashboard" className="back-link">&lt; back</Link>
      <h1 className="article-heading">Images and files</h1>
      <div className="intro img-intro">
        <p>Everything stored for the site: photos and files added through the article editor. They live with the site, on its data volume. Drop files here or use the button to add more; in the editor, right-click an image to describe it or set its size and layout.</p>
        <p><b>Every image needs a description for people who can't see it.</b> A screen reader speaks it in place of the picture, so say what the image shows and why it's there, in a sentence. Any words on the image — a title, a speaker's name — belong in the description. If the image adds nothing a reader isn't told in the text beside it, mark it decorative and screen readers will skip it. An image with a lot in it, such as a slide, poster, chart or diagram, can also take a longer description, read out after the short one.</p>
      </div>

      <div className="img-toolbar">
        <button type="button" className="new-article-btn" onClick={() => fileRef.current?.click()}>add images or files</button>
        <input ref={fileRef} type="file" accept={ACCEPT} multiple hidden onChange={(e) => { addFiles([...e.target.files]); e.target.value = '' }} />
        <span className="img-note img-uploading" aria-live="polite">{uploading || (todo ? `${todo} image${todo === 1 ? '' : 's'} still need${todo === 1 ? 's' : ''} a description` : items.length ? 'every image has a description' : '')}</span>
      </div>
      <div className="img-filters" role="group" aria-label="show">
        {FILTERS.map((f) => (
          <button key={f.id} type="button" className={`editor-textbtn ${filter === f.id ? 'on' : ''}`} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
            {f.name}{f.id === 'todo' && todo ? ` (${todo})` : ''}
          </button>
        ))}
      </div>
      {problem && <p className="login-error">{problem}</p>}

      <ul className="img-list">
        {shown.map((e) => {
          const d = draftOf(e)
          const st = status(e)
          return (
            <li key={e.id} className="img-item">
              <div className="img-thumb">
                {e.kind === 'image' ? <img src={e.url} alt={e.alt || ''} loading="lazy" /> : <span className="img-fileicon" aria-hidden="true">{e.name.split('.').pop()}</span>}
              </div>
              <div className="img-meta">
                <div className="img-name">
                  <a href={e.url} target="_blank" rel="noopener">{e.name}</a>
                  {st && <span className={`manage-status ${st[1]}`}>{st[0]}</span>}
                </div>
                <div className="img-facts">
                  {[e.width && e.height ? `${e.width} × ${e.height}` : '', size(e.size), e.createdAt ? `added ${when(e.createdAt)}${e.by && e.by !== 'password' ? ` by ${e.by}` : ''}` : '', e.source === 'found' ? 'found on disk' : ''].filter(Boolean).join(' · ')}
                </div>
                <div className="img-facts"><UsedIn list={e.usedIn || []} /></div>
                {e.kind === 'image' && (
                  <form className="img-form" onSubmit={(ev) => { ev.preventDefault(); save(e) }}>
                    <label>
                      description for screen readers
                      <textarea value={d.alt} maxLength={250} rows={2} disabled={d.decorative} onChange={(ev) => setDraft(e, { alt: ev.target.value })} placeholder="What the image shows and why it's here, in a sentence — include any words on it" />
                    </label>
                    <label className="img-check">
                      <input type="checkbox" checked={d.decorative} onChange={(ev) => setDraft(e, { decorative: ev.target.checked, ...(ev.target.checked ? { alt: '' } : {}) })} />
                      decorative — it adds nothing the text beside it doesn't say, so screen readers skip it
                    </label>
                    {!d.decorative && (
                      <label>
                        longer description <span className="img-optional">(optional, for a slide, poster, chart or diagram)</span>
                        <textarea value={d.description} maxLength={2000} rows={3} onChange={(ev) => setDraft(e, { description: ev.target.value })} placeholder="Set out what the image says, in the order a sighted reader would take it in" />
                      </label>
                    )}
                    <div className="img-actions">
                      <button type="submit" className="editor-btn publish" disabled={!changed(e)}>Save</button>
                      <span className="img-note" aria-live="polite">{notes[e.id] || ''}</span>
                    </div>
                  </form>
                )}
                <div className="img-actions img-tools">
                  <button type="button" className="editor-textbtn" onClick={() => copy(e)}>copy address</button>
                  <button type="button" className="editor-textbtn img-delete" disabled={Boolean(e.usedIn?.length)} title={e.usedIn?.length ? 'take it out of the pages that use it first' : ''} onClick={() => remove(e)}>{confirm === e.id ? 'delete — sure?' : 'delete'}</button>
                  {e.kind !== 'image' && notes[e.id] && <span className="img-note">{notes[e.id]}</span>}
                </div>
              </div>
            </li>
          )
        })}
      </ul>
      {!shown.length && <p className="img-note">{items.length ? 'nothing matches this filter' : 'nothing stored yet'}</p>}
    </main>
  )
}
