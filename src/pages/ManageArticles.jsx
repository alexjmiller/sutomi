import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { getAllArticles, createArticle, updateArticle, deleteArticle } from '../articles'
import RichEditor from '../components/RichEditor'
import { undescribedImages, upload } from '../uploads'

// The sutomi edition of Platen's ManageArticles (~/Projects/letstalkux/src/pages/ManageArticles.jsx): the one typed
// article here is the welcome message (body only, no delete); no author box, no change log.
export default function ManageArticles() {
  const [articles, setArticles] = useState([])
  const [welcome, setWelcome] = useState(null)
  const [editing, setEditing] = useState(null)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [isWelcome, setIsWelcome] = useState(false)
  const [saved, setSaved] = useState('')
  const [confirm, setConfirm] = useState(false) // Delete has been clicked once
  const [altWarn, setAltWarn] = useState(0) // images without a description, when a publish was stopped to point them out

  function refresh() {
    getAllArticles().then((all) => {
      setWelcome(all.find((a) => a.type === 'welcome') || null)
      setArticles(all.filter((a) => a.type !== 'welcome'))
    })
  }

  useEffect(() => { refresh() }, [])

  function handleNew() {
    setEditing('new')
    setTitle('')
    setBody('')
    setIsWelcome(false)
    setSaved('')
    setConfirm(false)
  }

  function handleEdit(article) {
    setEditing(article.id)
    setTitle(article.title)
    setBody(article.body)
    setIsWelcome(article.type === 'welcome')
    setSaved('')
    setConfirm(false)
  }

  /** Where the published text shows on the site. */
  const liveUrl = (a) => (a.type === 'welcome' ? '/' : `/article/${a.id}`)

  // Save as draft keeps the article off the site; Publish puts it (or a draft) on. Either way the editor stays
  // open, with a note saying what happened and, when it is live, a link to check the result on the site.
  async function handleSave(live) {
    if (!isWelcome && !title.trim()) return
    setConfirm(false)
    // Publishing with images nobody has described: say so once; the same button then publishes anyway
    const missing = live ? undescribedImages(body) : 0
    if (missing && altWarn !== missing) return setAltWarn(missing)
    setAltWarn(0)
    try {
      const result = editing === 'new' ? await createArticle({ title, body, live }) : await updateArticle(editing, isWelcome ? { body } : { title, body, live })
      if (result.id !== editing) setEditing(result.id)
      setSaved({ article: result, live, at: new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) })
      refresh()
    } catch (e) {
      setSaved({ error: e.message, live })
    }
  }

  // A second click deletes; anything else in between (editing, saving) resets the question.
  async function handleDelete() {
    if (editing === 'new') {
      setEditing(null)
      return
    }
    if (!confirm) return setConfirm(true)
    try {
      await deleteArticle(editing)
      setEditing(null)
      refresh()
    } catch (e) {
      setSaved({ error: e.message, live: false, verb: 'delete' })
    }
  }

  async function handleToggleLive(article) {
    await updateArticle(article.id, { live: !article.live })
    refresh()
  }

  return (
    <main className="page">
      <Link to="/dashboard" className="back-link">&lt; back</Link>
      <h1 className="article-heading">Articles</h1>

      <div className="manage-layout">
        <div className="manage-sidebar">
          {welcome && (
            <div className="manage-section">
              <button className="manage-article-name" onClick={() => handleEdit(welcome)}>
                Welcome message
              </button>
            </div>
          )}
          <ul className="manage-list">
            {articles.map((a) => (
              <li key={a.id} className="manage-item">
                <button className="manage-article-name" onClick={() => handleEdit(a)}>
                  {a.title}
                </button>
                <button
                  className={`manage-status ${a.live ? 'live' : 'draft'}`}
                  onClick={() => handleToggleLive(a)}
                >
                  {a.live ? 'live' : 'draft'}
                </button>
              </li>
            ))}
          </ul>
          <button className="new-article-btn" onClick={handleNew}>new article</button>
        </div>

        {editing && (
          <div className="editor">
            {!isWelcome && (
              <input
                className="editor-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Article title"
              />
            )}
            <RichEditor
              value={body}
              onChange={setBody}
              onUpload={upload}
              placeholder={isWelcome ? 'Welcome message' : 'Article body'}
            />
            <div className="editor-actions">
              {!isWelcome && (
                <button className="editor-btn" onClick={() => handleSave(false)}>Save as draft</button>
              )}
              <button className="editor-btn publish" onClick={() => handleSave(true)}>{altWarn ? 'Publish anyway' : 'Publish'}</button>
              {!isWelcome && (
                <button className="editor-btn delete" onClick={handleDelete}>{confirm ? 'Delete — sure?' : 'Delete'}</button>
              )}
              {altWarn > 0 && <span className="editor-saved error">{altWarn} image{altWarn === 1 ? ' has' : 's have'} no description for screen readers — right-click {altWarn === 1 ? 'it' : 'each'} in the text and choose "describe image", or publish anyway.</span>}
              {!altWarn && saved && (saved.error
                ? <span className="editor-saved error">couldn't {saved.verb || (saved.live ? 'publish' : 'save')}: {saved.error}</span>
                : saved.live
                  ? <span className="editor-saved">Published {saved.at}. Please <a href={liveUrl(saved.article)} target="_blank" rel="noopener noreferrer">check it on the site</a>.</span>
                  : <span className="editor-saved">Saved as a draft {saved.at}. It stays off the site until you publish it.</span>)}
            </div>
          </div>
        )}
      </div>
    </main>
  )
}
