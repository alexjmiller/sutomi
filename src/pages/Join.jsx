import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { inviteInfo, acceptInvite } from '../auth'

/** /join/<token>: the page an invited person lands on. One click makes a passkey on this device and signs them in. */
export default function Join({ onLogin }) {
  const { token } = useParams()
  const [invite, setInvite] = useState(undefined) // undefined loading · null unknown · { name, state }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const navigate = useNavigate()

  useEffect(() => { inviteInfo(token).then(setInvite).catch(() => setInvite(null)) }, [token])

  async function accept() {
    setError(''); setBusy(true)
    try {
      const user = await acceptInvite(token)
      onLogin(user)
      navigate('/dashboard')
    } catch (err) {
      setError(err.message || 'that did not work')
    } finally { setBusy(false) }
  }

  return (
    <main className="page" id="main">
      <h1 className="article-heading">join</h1>
      {invite === undefined && <p className="login-hint">checking the invitation…</p>}
      {invite === null && <p className="login-hint">This link isn't an invitation we know. Ask whoever sent it for a new one.</p>}
      {invite && invite.state !== 'open' && (
        <p className="login-hint">{invite.state === 'used' ? 'This invitation has already been used.' : 'This invitation has expired.'} Ask whoever sent it for a new one.</p>
      )}
      {invite && invite.state === 'open' && (
        <div className="login-form join-form">
          <p className="join-intro">Hello {invite.name}. You've been invited to sign in to sutomi. Signing in here is by passkey: this device's Touch ID, Face ID, passcode or password manager, no password to remember.</p>
          <button type="button" className="login-button" onClick={accept} disabled={busy}>{busy ? 'waiting for the device…' : 'create my passkey and sign in'}</button>
          {error && <p className="login-error">{error}</p>}
          <p className="login-hint">Use the device you'll normally edit from. You can add others afterwards from the users page. Already have a passkey? <Link to="/login">Sign in</Link> instead.</p>
        </div>
      )}
    </main>
  )
}
