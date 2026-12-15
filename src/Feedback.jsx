import { FeedbackProvider } from '@magicowls/feedbakkr-react'

// The Feedbakkr widget (feedbakkr.io, Alexander's own product): feedback pinned to page elements. Loaded lazily from
// main.jsx only when the server put a site key in the page (FEEDBAKKR_SITE_ID), so without the key the bundle never
// fetches it. It talks to api.feedbakkr.io and nothing else. Rendered beside the app with no children (the SDK's
// recommended way since 0.5.2): the provider portals its launcher and panels into document.body and nothing in the
// app calls useFeedback(), so the app need not be inside it. Mirrors ~/Projects/letstalkux/src/Feedback.jsx.
export const FEEDBAKKR_API = 'https://api.feedbakkr.io'

export default function Feedback({ siteId }) {
  return <FeedbackProvider siteId={siteId} apiBase={FEEDBAKKR_API} />
}
