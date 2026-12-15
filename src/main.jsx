import { StrictMode, Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'

// The server puts a Feedbakkr site key in the page when FEEDBAKKR_SITE_ID is set (2026-12-15, from Platen); then the
// widget's own chunk is fetched and its launcher is added beside the app. Without the key, nothing extra is loaded.
// The widget sits next to the app, not around it: with the app as the Suspense fallback and again as the widget's
// child, the arrival of the chunk would replace one tree with the other — a visible repaint on every page load.
const feedbackSiteId = document.querySelector('meta[name="sutomi-feedbakkr"]')?.content || ''
const Feedback = lazy(() => import('./Feedback'))

function Root() {
  return (
    <>
      <App />
      {feedbackSiteId && (
        <Suspense fallback={null}>
          <Feedback siteId={feedbackSiteId} />
        </Suspense>
      )}
    </>
  )
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Root />
  </StrictMode>,
)
