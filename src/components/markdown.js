import { marked } from 'marked'
import { imageClasses } from './imageformat.js'

// Markdown ⇄ the article's own vocabulary (heading, subheading, body text, bold, italic, links, images, lists,
// blockquote, line breaks). What the vocabulary lacks degrades to text: code becomes plain text (a block keeps its
// lines), a table one line per row, strikethrough loses its markers, task boxes become ☑ / ☐, a nested blockquote
// is flattened into its parent, a rule is dropped. Six heading levels fold to two in cleanHtml (h1 → h2, h4–h6 → h3).

const escape = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))

const renderer = {
  checkbox({ checked }) { return checked ? '☑ ' : '☐ ' },
  image({ href, text, title }) { const cls = imageClasses(title); return `<img src="${escape(href)}"${text ? ` alt="${escape(text)}"` : ''}${cls ? ` class="${cls}"` : ''}>` }, // the title slot carries the editor's layout/size classes
  hr() { return '' },
  code({ text }) { return `<p>${escape(text).replace(/\n/g, '<br>')}</p>\n` },
  codespan({ text }) { return text }, // already escaped by the tokenizer
  del({ tokens }) { return this.parser.parseInline(tokens) },
  blockquote({ tokens }) { return `<blockquote>${this.parser.parse(tokens).replace(/<\/?blockquote>/g, '')}</blockquote>\n` },
  table({ header, rows }) {
    const line = (cells) => cells.map((c) => this.parser.parseInline(c.tokens)).join(' · ')
    return `<p>${[line(header), ...rows.map(line)].join('<br>')}</p>\n`
  },
}

marked.use({ gfm: true, breaks: true, renderer })

/** Markdown → article HTML. `clean` (the editor's cleanHtml, which needs a DOM) folds the result to the vocabulary. */
export function markdownToHtml(md, clean = (h) => h) {
  return clean(marked.parse(md || ''))
}

/** Two or more markdown constructs — a heading, list, quote or fence line, **bold** or a [link](url) — and we treat pasted text as markdown. */
export function looksLikeMarkdown(text) {
  const lines = (text.match(/^(#{1,6} |[-*+] |\d+[.)] |> |```)/gm) || []).length
  const inline = (text.match(/\*\*[^*\n]+\*\*|\[[^\]\n]+\]\([^)\s]+\)/g) || []).length
  return lines + inline >= 2
}

/** Article HTML → markdown, for the "show as markdown" view. Text is kept as it is, not escaped. */
export function htmlToMarkdown(html) {
  const doc = new DOMParser().parseFromString(html || '', 'text/html')
  return blocks(doc.body).replace(/\n{3,}/g, '\n\n').trim() + '\n'
}

function inline(node, inList) {
  let out = ''
  for (const c of node.childNodes) {
    if (c.nodeType === 3) out += c.textContent
    else if (c.nodeType !== 1) continue
    else if (c.nodeName === 'B' || c.nodeName === 'STRONG') out += `**${inline(c, inList)}**`
    else if (c.nodeName === 'I' || c.nodeName === 'EM') out += `*${inline(c, inList)}*`
    else if (c.nodeName === 'A') out += `[${inline(c, inList)}](${c.getAttribute('href') || ''})`
    else if (c.nodeName === 'IMG') { const cls = imageClasses(c.getAttribute('class')); out += `![${c.getAttribute('alt') || ''}](${c.getAttribute('src') || ''}${cls ? ` "${cls}"` : ''})` }
    else if (c.nodeName === 'BR') out += inList ? ' ' : '\n'
    else if (c.nodeName === 'UL' || c.nodeName === 'OL') continue // a nested list is handled by list()
    else out += inline(c, inList)
  }
  return out
}

function blocks(node) {
  let out = ''
  for (const c of node.childNodes) {
    if (c.nodeType === 3) { if (c.textContent.trim()) out += c.textContent + '\n\n'; continue }
    if (c.nodeType !== 1) continue
    const tag = c.nodeName
    if (tag === 'H1' || tag === 'H2') out += `## ${inline(c)}\n\n`
    else if (tag === 'H3' || tag === 'H4' || tag === 'H5' || tag === 'H6') out += `### ${inline(c)}\n\n`
    else if (tag === 'P' || tag === 'DIV') out += `${inline(c)}\n\n`
    else if (tag === 'UL' || tag === 'OL') out += list(c, 0) + '\n'
    else if (tag === 'BLOCKQUOTE') out += blocks(c).trim().split('\n').map((l) => `> ${l}`).join('\n') + '\n\n'
    else if (tag === 'BR') out += '\n'
    else if (['B', 'STRONG', 'I', 'EM', 'A', 'IMG'].includes(tag)) out += inline({ childNodes: [c] }) + '\n\n'
    else out += blocks(c)
  }
  return out
}

function list(el, depth) {
  const indent = '  '.repeat(depth)
  let out = ''
  Array.from(el.children).forEach((li, i) => {
    if (li.nodeName !== 'LI') return
    const marker = el.nodeName === 'OL' ? `${i + 1}. ` : '- '
    out += `${indent}${marker}${inline(li, true).trim()}\n`
    for (const sub of li.children) if (sub.nodeName === 'UL' || sub.nodeName === 'OL') out += list(sub, depth + 1)
  })
  return out
}
