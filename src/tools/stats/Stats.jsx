import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { getStats } from './api'
import './stats.css'

// The sutomi edition of Platen's stats page (~/Projects/letstalkux/src/tools/stats/Stats.jsx): the same totals,
// chart and tables, without the click-throughs and the sponsors block, which sutomi has no use for.
const SPANS = [[7, 'last 7 days'], [30, 'last 30 days'], [90, 'last 90 days'], [365, 'last year']]
const DEVICE = { phone: 'phones', tablet: 'tablets', desktop: 'desktops and laptops' }
const n = (v) => new Intl.NumberFormat('en-GB').format(v || 0)
const countryName = (code) => { try { return new Intl.DisplayNames(['en-GB'], { type: 'region' }).of(code) } catch { return code } }
/** 'Tue 1 Dec 2026' from YYYY-MM-DD */
const dayText = (date) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).replace(',', '')

/** Views per day as bars, with the day's visitors drawn inside each bar. Pure SVG, the site's colours. */
function Chart({ series }) {
  const max = Math.max(1, ...series.map((d) => d.views))
  const w = 720, h = 160, pad = 24, bw = (w - pad) / series.length
  const y = (v) => h - 20 - (v / max) * (h - 28)
  const label = (d, i) => (series.length <= 14 || i % Math.ceil(series.length / 12) === 0 ? d.date.slice(5).replace('-', '/') : '')
  return (
    <svg className="st-chart" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`Views per day: ${series.map((d) => `${d.date} ${d.views} views, ${d.visitors} visitors`).join('; ')}`}>
      <text x={0} y={12} className="st-axis">{n(max)}</text>
      <line x1={pad} x2={w} y1={h - 20} y2={h - 20} className="st-base" />
      {series.map((d, i) => (
        <g key={d.date}>
          <rect x={pad + i * bw + 1} width={Math.max(1, bw - 2)} y={y(d.views)} height={h - 20 - y(d.views)} className="st-views"><title>{`${dayText(d.date)}: ${d.views} views, ${d.visitors} visitors`}</title></rect>
          <rect x={pad + i * bw + 1} width={Math.max(1, bw - 2)} y={y(d.visitors)} height={h - 20 - y(d.visitors)} className="st-visitors" />
          {label(d, i) && <text x={pad + i * bw + bw / 2} y={h - 6} textAnchor="middle" className="st-axis">{label(d, i)}</text>}
        </g>
      ))}
    </svg>
  )
}

function Table({ caption, rows, head, render }) {
  if (!rows.length) return <p className="st-muted">nothing yet</p>
  return (
    <table className="st-table" aria-label={caption}>
      <thead><tr>{head.map((h, i) => <th key={i} className={i ? 'st-num' : ''}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}>{render(r).map((c, j) => <td key={j} className={j ? 'st-num' : ''}>{c}</td>)}</tr>)}</tbody>
    </table>
  )
}

/** The stats page: what the server has counted, nothing from the browser — see server/stats.js. */
export default function Stats() {
  const [days, setDays] = useState(30)
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  useEffect(() => { setData(null); getStats(days).then(setData).catch((e) => setError(e.message)) }, [days])

  return (
    <main className="page st" id="main">
      <Link to="/dashboard" className="back-link">&lt; dashboard</Link>
      <h1 className="article-heading">stats</h1>
      <div className="st-intro">
        <p>Counted on the server as pages are served, and nothing in the browser: no cookie, no script, no third party. A <b>view</b> is a page someone loaded — the home page, or an article opened by its own address; an article opened from the list is an animation inside the page, so it is not seen separately. A <b>visitor</b> is a different person on a given day, told apart by a code made from their address and browser that is thrown away at midnight — so someone back the next day counts again, and the totals here are visitor-days. Your own visits while signed in, and crawlers, are left out.</p>
      </div>

      <div className="st-spans" role="group" aria-label="period">
        {SPANS.map(([d, label]) => <button key={d} className={`st-span ${d === days ? 'on' : ''}`} onClick={() => setDays(d)} aria-pressed={d === days}>{label}</button>)}
      </div>
      {error && <p className="st-problem">couldn't load the stats: {error}</p>}
      {data && (
        <>
          <p className="st-range">{dayText(data.from)} – {dayText(data.to)}</p>
          <dl className="st-totals">
            <div><dt>views</dt><dd>{n(data.totals.views)}</dd></div>
            <div><dt>visitors</dt><dd>{n(data.totals.visitors)}</dd></div>
            <div><dt>crawler loads</dt><dd className="st-dim">{n(data.totals.bots)}</dd></div>
          </dl>
          <Chart series={data.series} />
          <p className="st-legend"><span className="st-key views" /> views <span className="st-key visitors" /> visitors</p>

          <div className="st-grid">
            <section>
              <h2 className="st-h2">pages</h2>
              <Table caption="pages" head={['page', 'views']} rows={data.pages} render={(p) => [<>{p.title || p.path}<span className="st-sub">{p.path}</span></>, n(p.views)]} />
            </section>
            <section>
              <h2 className="st-h2">came from</h2>
              <p className="st-muted st-hint">Other sites that linked here, when the browser said so. Direct visits, apps and most email clients send nothing.</p>
              <Table caption="referrers" head={['site', 'visits']} rows={data.referrers} render={(r) => [r.host, n(r.n)]} />
            </section>
            <section>
              <h2 className="st-h2">visitors by device</h2>
              <Table caption="devices" head={['device', 'visitors']} rows={data.devices} render={(d) => [DEVICE[d.kind] || d.kind, n(d.n)]} />
            </section>
            <section>
              <h2 className="st-h2">by country</h2>
              <p className="st-muted st-hint">From the country Cloudflare attaches to each request — nothing more precise than that.</p>
              <Table caption="countries" head={['country', 'visitors']} rows={data.countries} render={(c) => [countryName(c.code), n(c.n)]} />
            </section>
          </div>
        </>
      )}
    </main>
  )
}
