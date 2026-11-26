// Users — who can sign in here. Everyone is an admin (the only role so far). One row per person: their
// passkeys, or the invitation link they have not used yet. Changing anything asks for a fresh Touch ID /
// Face ID if the current sign-in is more than a few minutes old; the bootstrap password session can only look.
// The sutomi edition of Platen's users page (~/Projects/letstalkux/src/tools/users).
import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { listUsers, removeUser, addPasskey, removePasskey, renamePasskey, withFreshSignIn, deviceName, me, updateMe, createInvite, joinUrl } from '../../auth'
import './users.css'

const fmt = (ms) => (ms ? new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : 'never')
const INVITE_DAYS = 7

export default function Users() {
  const [users, setUsers] = useState(null)
  const [who, setWho] = useState(null) // /me: { name, email, named, via }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(null) // key of the row asked "remove?"
  const [renaming, setRenaming] = useState(null) // { id, value }
  const [link, setLink] = useState(null) // { key, url } — a link just made or shown
  const [note, setNote] = useState('')
  const [editingMe, setEditingMe] = useState(false)
  const [myName, setMyName] = useState('')
  const [myEmail, setMyEmail] = useState('')
  const [meNote, setMeNote] = useState('')
  const [invName, setInvName] = useState('')
  const [invEmail, setInvEmail] = useState('')
  const [invNote, setInvNote] = useState('')
  const [keyName, setKeyName] = useState(deviceName) // only asked for while there is no passkey at all

  const reload = () => listUsers().then(setUsers).catch((err) => setError(err.message))
  useEffect(() => {
    reload()
    me().then((m) => { setWho(m); setMyName(m.named ? m.name : ''); setMyEmail(m.email || '') }).catch(() => {})
  }, [])

  const readOnly = who?.via === 'password'
  const total = users ? users.reduce((n, u) => n + u.passkeys.length, 0) : 0
  const mine = users?.find((u) => u.me) || null

  async function run(action, after) {
    setError(''); setNote(''); setBusy(true)
    try { const r = await withFreshSignIn(action); if (after) after(r); await reload() } catch (err) { setError(err.message || 'something went wrong') } finally { setBusy(false); setConfirm(null) }
  }
  const addKey = () => run(() => addPasskey(keyName, keyName === deviceName()))
  const dropKey = (id) => run(() => removePasskey(id))
  const dropUser = (u) => run(() => removeUser(u.email))
  const newLink = (u) => run(() => createInvite(u.name, u.email), (inv) => setLink({ key: u.key, url: joinUrl(inv.token) }))

  async function copy(key, url) {
    setLink({ key, url })
    try { await navigator.clipboard.writeText(url); setNote('link copied') } catch { setNote('select the link and copy it') }
  }

  async function saveName() {
    const { id, value } = renaming
    setRenaming(null)
    const current = users.flatMap((u) => u.passkeys).find((k) => k.id === id)
    if (!value.trim() || !current || value.trim() === current.name) return
    try { await renamePasskey(id, value.trim()); await reload() } catch (err) { setError(err.message) }
  }

  async function saveMe(e) {
    e.preventDefault(); setMeNote('')
    try {
      const u = await updateMe(myName, myEmail)
      setWho((w) => ({ ...w, ...u })); setMeNote('saved'); setEditingMe(false)
      window.dispatchEvent(new CustomEvent('sutomi:user', { detail: u }))
      await reload()
    } catch (err) { setMeNote(err.message) }
  }

  async function invite(e) {
    e.preventDefault(); setInvNote(''); setLink(null)
    try {
      const inv = await withFreshSignIn(() => createInvite(invName, invEmail))
      setInvName(''); setInvEmail('')
      await reload()
      setLink({ key: inv.email, url: joinUrl(inv.token) })
    } catch (err) { setInvNote(err.message) }
  }

  const status = (u) => {
    if (u.state === 'active') return <><span className="manage-status live">active</span><span className="us-sub">last signed in {fmt(u.lastUsedAt)}{u.invite ? ` · new link open until ${fmt(u.invite.expiresAt)}` : ''}</span></>
    if (u.state === 'invited') return <><span className="manage-status pending">invited</span><span className="us-sub">link open until {fmt(u.invite.expiresAt)} · by {u.invite.createdBy}</span></>
    return <><span className="manage-status todo">link expired</span><span className="us-sub">expired {fmt(u.invite.expiresAt)} · invited by {u.invite.createdBy}</span></>
  }

  const actions = (u) => {
    if (readOnly) return null
    if (confirm === u.key) {
      return (
        <span className="us-confirm">
          {u.state === 'active' ? 'remove their access?' : 'withdraw the invitation?'}
          <button type="button" className="us-text" onClick={() => dropUser(u)} disabled={busy}>yes</button>
          <button type="button" className="us-text" onClick={() => setConfirm(null)} disabled={busy}>no</button>
        </span>
      )
    }
    if (u.me) {
      return (
        <>
          <button type="button" className="us-text" onClick={addKey} disabled={busy}>{busy ? 'waiting for the device…' : 'add a passkey'}</button>
          {who?.via === 'passkey' && <button type="button" className="us-text" onClick={() => setEditingMe((v) => !v)}>{who.named ? 'edit my details' : 'set my name'}</button>}
        </>
      )
    }
    if (!u.email) return null // a passkey nobody has claimed: only its own remove, in the passkeys column
    return (
      <>
        {u.invite?.state === 'open' && <button type="button" className="us-text" onClick={() => copy(u.key, joinUrl(u.invite.token))}>copy link</button>}
        <button type="button" className="us-text" onClick={() => newLink(u)} disabled={busy}>{u.state === 'active' ? 'new sign-in link' : 'new link'}</button>
        <button type="button" className="us-text" onClick={() => setConfirm(u.key)} disabled={busy}>{u.state === 'active' ? 'remove access' : 'withdraw'}</button>
      </>
    )
  }

  return (
    <main className="page us-page" id="main">
      <Link to="/dashboard" className="back-link">&lt; dashboard</Link>
      <h1 className="article-heading">users</h1>
      <div className="us-intro">
        <p>Everyone here is an <b>admin</b>: they can edit anything on the site and manage the other users. Each person signs in with a passkey (Touch ID, Face ID, a passcode or a password manager); one synced through iCloud Keychain works on all their Apple devices. A new device for yourself is a sign-in link from your own row.</p>
        {readOnly && <p className="us-muted">You are signed in with the password, so this page is read-only until a passkey exists.</p>}
      </div>

      {users === null && !error && <p className="us-muted">loading…</p>}
      {users !== null && total === 0 && (
        <section className="us-bootstrap">
          <p className="us-warning">No passkey yet. The password still works until you add one. Add one now, on the device you'll edit from.</p>
          <form className="us-inline" onSubmit={(e) => { e.preventDefault(); addKey() }}>
            <input className="login-input" value={keyName} onChange={(e) => setKeyName(e.target.value)} placeholder="a name for the passkey" maxLength={60} />
            <button type="submit" className="login-button" disabled={busy || !keyName.trim()}>{busy ? 'waiting for the device…' : 'add a passkey'}</button>
          </form>
        </section>
      )}

      {users !== null && users.length > 0 && (
        <div className="us-table" role="table" aria-label="users">
          <div className="us-head" role="row">
            <span role="columnheader">person</span><span role="columnheader">role</span><span role="columnheader">status</span><span role="columnheader">passkeys</span><span role="columnheader"><span className="sr-only">actions</span></span>
          </div>
          {users.map((u) => (
            <div key={u.key} className={`us-row${u.me ? ' me' : ''}`} role="row">
              <div className="us-cell us-person" role="cell" data-label="person">
                <span className="us-name">{u.name || <i>not named yet</i>}{u.me && <span className="us-you">you</span>}</span>
                {u.email && <span className="us-sub">{u.email}</span>}
              </div>
              <div className="us-cell" role="cell" data-label="role">{u.role}</div>
              <div className="us-cell us-status" role="cell" data-label="status">{status(u)}</div>
              <div className="us-cell us-keys" role="cell" data-label="passkeys">
                {u.passkeys.length === 0 && <span className="us-sub">none yet</span>}
                {u.passkeys.map((k) => (
                  <div key={k.id} className="us-key">
                    {renaming?.id === k.id ? (
                      <input className="login-input us-rename" value={renaming.value} onChange={(e) => setRenaming({ id: k.id, value: e.target.value })} onBlur={saveName}
                        onKeyDown={(e) => { if (e.key === 'Enter') saveName(); if (e.key === 'Escape') setRenaming(null) }} maxLength={60} autoFocus />
                    ) : (
                      <button type="button" className="us-keyname" title="rename" onClick={() => !readOnly && setRenaming({ id: k.id, value: k.name })}>{k.name}</button>
                    )}
                    <span className="us-sub">{k.provider && k.provider !== k.name ? `${k.provider} · ` : ''}added {fmt(k.createdAt)} · last used {fmt(k.lastUsedAt)}{k.backedUp ? ' · synced' : ''}</span>
                    {!readOnly && total > 1 && <button type="button" className="us-text us-keyremove" onClick={() => dropKey(k.id)} disabled={busy} title="remove this passkey">remove</button>}
                  </div>
                ))}
              </div>
              <div className="us-cell us-actions" role="cell">{actions(u)}</div>
              {link?.key === u.key && (
                <div className="us-linkrow" role="cell">
                  <input className="login-input us-link" readOnly value={link.url} onFocus={(e) => e.target.select()} aria-label="sign-in link" />
                  <button type="button" className="us-text" onClick={() => copy(u.key, link.url)}>copy</button>
                  <span className="us-sub">send this to {u.name || 'them'}; it works once, for {INVITE_DAYS} days, and makes one passkey on the device it is opened on</span>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {(error || note) && <p className={error ? 'login-error' : 'us-muted us-note'}>{error || note}</p>}

      {editingMe && who?.via === 'passkey' && (
        <section className="us-section">
          <h2 className="us-h2">Your details</h2>
          <p className="us-muted">{who.named ? 'Your name is shown in the header and goes on the passkeys you add.' : 'Give your name and email so this row is yours: a sign-in link for a new device is made from it.'}</p>
          <form className="us-inline" onSubmit={saveMe}>
            <input className="login-input" value={myName} onChange={(e) => setMyName(e.target.value)} placeholder="your name" maxLength={80} />
            <input className="login-input" type="email" value={myEmail} onChange={(e) => setMyEmail(e.target.value)} placeholder="your email" maxLength={254} />
            <button type="submit" className="login-button" disabled={!myName.trim() || !myEmail.trim()}>save</button>
            {meNote && <span className="us-muted">{meNote}</span>}
          </form>
        </section>
      )}
      {!editingMe && mine && who?.via === 'passkey' && !who.named && (
        <p className="us-warning">Your passkey has no name on it yet, so there is no row to make a sign-in link for your other devices from. <button type="button" className="us-text" onClick={() => setEditingMe(true)}>Set your name</button>.</p>
      )}

      {!readOnly && (
        <section className="us-section">
          <h2 className="us-h2">Invite someone</h2>
          <p className="us-muted">Their name and email go on the passkey they make. Nothing is emailed: you get a link to send them yourself. It works once, for {INVITE_DAYS} days.</p>
          <form className="us-inline" onSubmit={invite}>
            <input className="login-input" value={invName} onChange={(e) => setInvName(e.target.value)} placeholder="their name" maxLength={80} />
            <input className="login-input" type="email" value={invEmail} onChange={(e) => setInvEmail(e.target.value)} placeholder="their email" maxLength={254} />
            <button type="submit" className="login-button" disabled={!invName.trim() || !invEmail.trim()}>invite</button>
          </form>
          {invNote && <p className="login-error">{invNote}</p>}
        </section>
      )}

      <p className="us-muted us-foot">
        A passkey's name comes from where it lives (iCloud Keychain, a password manager) unless you type one; click a name to change it. Someone who has lost every device can be sent a new sign-in link from their row. If every passkey is lost, clearing the passkey file on the server reopens password sign-in.
      </p>
    </main>
  )
}
