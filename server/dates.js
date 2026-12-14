// One date format for the whole site (from Platen, 2026-12-14). Pure, no dependencies; in server/ like listops.js so the
// client bundle imports it too. Days are calendar days in Europe/London.

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** Today's calendar date in London, YYYY-MM-DD. */
export function todayLondon(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

const noon = (date) => new Date(`${date}T12:00:00Z`) // a UTC instant on that day: formats to the same date in any zone

/** 'Thu 20 Nov 2026' */
export function dayText(date, { year = true } = {}) {
  if (!DATE_RE.test(date || '')) return ''
  return noon(date).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' }).replace(',', '')
}

/** 'Tue 9 Dec 2026', or with `time` 'Sun 1 Nov 2026, 11:00' in London time. Takes dd/mm/yyyy (article dates),
 *  YYYY-MM-DD, or an ISO instant; '' for nothing or nonsense. */
export function dateText(value, { time = false } = {}) {
  if (!value) return ''
  const dmy = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value)
  if (dmy) return dayText(`${dmy[3]}-${dmy[2]}-${dmy[1]}`)
  if (DATE_RE.test(value)) return dayText(value)
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  const day = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London' }).replace(',', '')
  return time ? `${day}, ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' })}` : day
}
