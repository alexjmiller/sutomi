import { useState, useEffect } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import Header from './components/Header'
import Footer from './components/Footer'
import Home from './pages/Home'
import Login from './pages/Login'
import Join from './pages/Join'
import Dashboard from './pages/Dashboard'
import ManageArticles from './pages/ManageArticles'
import QrCreator from './tools/qr/QrCreator'
import ThinkingMachine from './tools/thinking/ThinkingMachine'
import EventHorizon from './tools/eventhorizon/EventHorizon'
import Users from './tools/users/Users'
import ManageImages from './tools/images/ManageImages'
import Tasklists from './tools/tasklists/Tasklists'
import Stats from './tools/stats/Stats'
import { me, logout } from './auth'
import './App.css'

const USER_KEY = 'sutomi_user' // a display-name cache only; the session itself is an HttpOnly cookie

export default function App() {
  const [user, setUser] = useState(() => {
    try { const saved = sessionStorage.getItem(USER_KEY); return saved ? JSON.parse(saved) : null } catch { return null }
  })
  const [checked, setChecked] = useState(false)

  // Ask the server whether the cookie is still good; the cache only avoids a flash.
  useEffect(() => {
    let cancelled = false
    me().then((u) => { if (!cancelled) remember({ name: u.name }) })
      .catch(() => { if (!cancelled) remember(null) })
      .finally(() => { if (!cancelled) setChecked(true) })
    const forget = () => remember(null)
    const renamed = (e) => remember({ name: e.detail.name }) // the users page saved your own name
    window.addEventListener('sutomi:unauthorized', forget)
    window.addEventListener('sutomi:user', renamed)
    return () => { cancelled = true; window.removeEventListener('sutomi:unauthorized', forget); window.removeEventListener('sutomi:user', renamed) }
  }, [])

  function remember(u) {
    setUser(u)
    try {
      if (u) sessionStorage.setItem(USER_KEY, JSON.stringify(u))
      else sessionStorage.removeItem(USER_KEY)
    } catch { /* ignore */ }
  }

  function handleLogin(u) {
    remember({ name: u.name })
    setChecked(true)
  }

  async function handleLogout() {
    try { await logout() } catch { /* the cookie is gone either way */ }
    remember(null)
  }

  // Signed-in pages wait for the cookie check rather than bouncing to login on a fresh tab.
  const gate = (page) => (user ? page : checked ? <Navigate to="/login" /> : null)

  return (
    <BrowserRouter>
      <div className="app">
        <Header user={user} onLogout={handleLogout} />
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/article/:id" element={<Home />} />
          <Route path="/login" element={<Login user={user} onLogin={handleLogin} />} />
          <Route path="/join/:token" element={<Join onLogin={handleLogin} />} />
          <Route path="/dashboard" element={gate(<Dashboard />)} />
          <Route path="/articles" element={gate(<ManageArticles />)} />
          <Route path="/tools/qr" element={gate(<QrCreator />)} />
          <Route path="/tools/thinking" element={gate(<ThinkingMachine />)} />
          <Route path="/tools/thinking/:id" element={gate(<ThinkingMachine />)} />
          <Route path="/tools/eventhorizon/*" element={gate(<EventHorizon />)} />
          <Route path="/tools/users" element={gate(<Users />)} />
          <Route path="/tools/images" element={gate(<ManageImages />)} />
          <Route path="/tools/passkeys" element={<Navigate to="/tools/users" replace />} />
          <Route path="/tools/stats" element={gate(<Stats />)} />
          <Route path="/tools/tasklists" element={gate(<Tasklists />)} />
          <Route path="/tools/tasklists/:id" element={gate(<Tasklists />)} />
        </Routes>
        <Footer />
      </div>
    </BrowserRouter>
  )
}
