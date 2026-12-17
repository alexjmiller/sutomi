// The article editor: the sutomi edition of Platen's RichEditor (~/Projects/letstalkux/src/components/RichEditor.jsx).
// Keep the two in step; only the tools-bar button class differs (editor-textbtn here, event-textbtn there).
import { useRef, useState, useEffect, useLayoutEffect, useCallback } from 'react'
import { markdownToHtml, htmlToMarkdown, looksLikeMarkdown } from './markdown'
import { describeImage, copyImage } from '../uploads'
import { imageClasses, imageFormat, withFormat, LAYOUTS, SIZES } from './imageformat'
import { isInternal, localiseHref } from '../../server/sitelinks.js'

/** The hosts a typed or pasted address may name and still mean this site (the one the editor is open on). */
const ownHosts = () => (typeof window !== 'undefined' && window.location ? [window.location.hostname] : [])

/** Points a link at `url`: an address on this site becomes a path and opens in the same tab, anything else opens a new tab. */
function setHref(a, url) {
  const href = localiseHref(url, ownHosts())
  a.setAttribute('href', href)
  if (isInternal(href)) { a.removeAttribute('target'); a.removeAttribute('rel') } else { a.target = '_blank'; a.rel = 'noopener' }
}

// What pasted HTML may keep: the article's own vocabulary, nothing else (no inline styles, no spans).
const KEEP = new Set(['P', 'BR', 'HR', 'H2', 'H3', 'B', 'STRONG', 'I', 'EM', 'A', 'IMG', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD'])
const CELL = new Set(['TD', 'TH'])
const IN_CELL_BLOCKS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'UL', 'OL', 'BLOCKQUOTE', 'TABLE', 'THEAD', 'TBODY', 'TR']) // a cell holds text only: blocks inside it become lines
const RENAME = { H1: 'H2', H4: 'H3', H5: 'H3', H6: 'H3', DIV: 'P' }

const attr = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

/** Rebuild pasted markup with only the tags and attributes the editor understands. */
export function cleanHtml(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const walk = (node, inCell = false) => {
    let out = ''
    for (const child of node.childNodes) {
      if (child.nodeType === 3) { out += child.textContent.replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c])); continue }
      if (child.nodeType !== 1) continue
      let tag = RENAME[child.tagName] || child.tagName
      if (inCell && IN_CELL_BLOCKS.has(tag)) { const inner = walk(child, true); if (inner.trim()) out += (out && !out.endsWith('<br>') ? '<br>' : '') + inner; continue }
      if (CELL.has(tag)) { const inner = walk(child, true).replace(/(<br>)+$/, ''); out += `<${tag.toLowerCase()}>${inner || '<br>'}</${tag.toLowerCase()}>`; continue } // an empty cell keeps a <br> so the caret can land in it
      if (tag === 'IMG') { const alt = child.getAttribute('alt'); const cls = imageClasses(child.getAttribute('class')); out += child.src ? `<img src="${attr(child.getAttribute('src'))}"${alt === null ? '' : ` alt="${attr(alt)}"`}${cls ? ` class="${cls}"` : ''}>` : ''; continue }
      if (tag === 'BR') { out += '<br>'; continue }
      if (tag === 'HR') { if (!inCell) out += '<hr>'; continue } // a separator (from Platen, 2026-12-17); none inside a table cell
      const inner = walk(child, inCell)
      if (!KEEP.has(tag)) { out += inner; continue }
      if (tag === 'A') { const btn = /\bbtn\b/.test(child.getAttribute('class') || '') ? ' class="btn"' : ''; const href = localiseHref(child.getAttribute('href') || '', ownHosts()); out += href ? `<a${btn} href="${href}"${isInternal(href) ? '' : ' target="_blank" rel="noopener"'}>${inner}</a>` : inner; continue } // class="btn" = a link shown as a button (from Platen, 2026-12-17); own-host links become same-tab paths (2026-12-14)
      if (!inner.trim() && tag !== 'LI') continue // drop empty blocks that pasting leaves behind
      out += `<${tag.toLowerCase()}>${inner}</${tag.toLowerCase()}>`
    }
    return out
  }
  return walk(doc.body)
}

/**
 * `onUpload(file)` (optional) turns on images and files: an "add image or file" button above the editor, and
 * pasting or dropping a file. It resolves { url, kind, name } (src/uploads.js); an image goes in as <img>, a file as a
 * link to download. Without it the editor is text and links only, as before.
 */
export default function RichEditor({ value, onChange, placeholder, onUpload }) {
  const editorRef = useRef(null)
  const fileRef = useRef(null)
  const [uploading, setUploading] = useState(null) // a message while a file goes up, or an error
  const [menu, setMenu] = useState(null)
  const [undescribed, setUndescribed] = useState(0) // images in the text without an alt attribute
  const [inputMode, setInputMode] = useState(null) // 'link' | 'image'
  const [inputUrl, setInputUrl] = useState('')
  const [asButton, setAsButton] = useState(false) // the link being added is a button (class="btn")
  const [md, setMd] = useState(null) // the markdown view's text while it is open, else null
  const savedSelection = useRef(null)
  const menuRef = useRef(null) // the open context menu, measured after each render to keep it on screen
  const emitted = useRef(null) // the last HTML we sent up, so a value change from outside can be told apart

  useEffect(() => {
    // Enter makes a new <p>, like every existing article, rather than the browser's <div>
    try { document.execCommand('defaultParagraphSeparator', false, 'p') } catch { /* older engines */ }
  }, [])

  useEffect(() => {
    if (editorRef.current && editorRef.current.innerHTML !== value) {
      editorRef.current.innerHTML = value || ''
      setUndescribed(editorRef.current.querySelectorAll('img:not([alt])').length)
    }
    if (md !== null && value !== emitted.current) setMd(htmlToMarkdown(value)) // another article opened while in the markdown view
  }, [value, md])

  function emit(html) {
    emitted.current = html
    onChange(html)
    setUndescribed(editorRef.current?.querySelectorAll('img:not([alt])').length || 0)
  }

  function handleInput() {
    typedMarkdown()
    plainSpaces(editorRef.current)
    emit(editorRef.current.innerHTML)
  }

  /** Chrome types a space as nbsp and only sometimes turns it back; one followed by a word is a plain space. replaceData keeps the caret. */
  function plainSpaces(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      let i
      while ((i = t.data.search(/\u00a0(?=[^\s\u00a0])/)) !== -1) t.replaceData(i, 1, ' ')
    }
  }

  /** Typed markdown becomes the article style as you go: a marker and a space at the start of a line, or a closed **bold** / *italic* run followed by a space. */
  function typedMarkdown() {
    const sel = window.getSelection()
    if (!sel?.rangeCount || !sel.isCollapsed) return
    const node = sel.anchorNode
    if (node?.nodeType !== 3 || !editorRef.current.contains(node)) return
    const before = node.textContent.slice(0, sel.anchorOffset).replace(/\u00a0/g, ' ') // Chrome types a trailing space as nbsp
    let block = node.parentNode
    while (block !== editorRef.current && !['P', 'DIV', 'H2', 'H3', 'LI', 'BLOCKQUOTE'].includes(block.nodeName)) block = block.parentNode
    const marker = /^(#{1,6}|[-*+]|1[.)]|>|---) $/.exec(before) // "--- " on a line of its own = a separator (from Platen, 2026-12-17)
    if (block === editorRef.current && node.parentNode === editorRef.current) block = node // the first line of an empty editor has no <p> yet: the text node is the block
    if (marker && block !== editorRef.current && block.nodeName !== 'LI' && block.textContent.replace(/\u00a0/g, ' ') === before) {
      // swap the block for the new one ourselves — execCommand leaves the caret somewhere else
      const m = marker[1]
      if (m === '---') {
        const hr = document.createElement('hr'), p = document.createElement('p'); p.append(document.createElement('br'))
        block.replaceWith(hr, p)
        const caret = document.createRange(); caret.setStart(p, 0); caret.collapse(true); sel.removeAllRanges(); sel.addRange(caret)
        return
      }
      const made = document.createElement(m[0] === '#' ? (m.length <= 2 ? 'h2' : 'h3') : m === '>' ? 'blockquote' : m[0] === '1' ? 'ol' : 'ul')
      const target = made.nodeName === 'UL' || made.nodeName === 'OL' ? made.appendChild(document.createElement('li')) : made
      target.append(document.createElement('br'))
      block.replaceWith(made)
      const caret = document.createRange()
      caret.setStart(target, 0)
      caret.collapse(true)
      sel.removeAllRanges()
      sel.addRange(caret)
      return
    }
    const run = /(?:(\*\*|__)(?!\s)(.+?)(?<!\s)\1|(?<![*\w])(\*|_)(?!\s)([^*_]+?)(?<!\s)\3)( )$/.exec(before)
    if (!run) return
    const el = document.createElement(run[1] ? 'b' : 'i')
    el.textContent = run[1] ? run[2] : run[4]
    const range = document.createRange()
    range.setStart(node, sel.anchorOffset - run[0].length)
    range.setEnd(node, sel.anchorOffset)
    range.deleteContents()
    const space = document.createTextNode('\u00a0') // a plain trailing space would collapse and the caret would stay inside the bold; plainSpaces() fixes it once a word follows
    range.insertNode(space)
    range.insertNode(el)
    const caret = document.createRange()
    caret.setStart(space, 1)
    caret.collapse(true)
    sel.removeAllRanges()
    sel.addRange(caret)
  }

  /** The markdown view: a textarea over the same article, converted both ways on the toggle and as you type. */
  function toggleMarkdown() {
    if (md === null) { setMd(htmlToMarkdown(editorRef.current.innerHTML)); return }
    const html = markdownToHtml(md, cleanHtml)
    setMd(null)
    emit(html)
  }

  function handleMarkdownChange(e) {
    setMd(e.target.value)
    emit(markdownToHtml(e.target.value, cleanHtml))
  }

  /** Put uploaded files in at the caret (or the end): an <img> for an image, a download link for anything else. */
  async function insertFiles(files) {
    if (!onUpload || !files?.length) return
    for (const file of files) {
      setUploading(`uploading ${file.name}…`)
      try {
        const r = await onUpload(file)
        editorRef.current.focus()
        restoreSelection()
        const html = r.kind === 'image'
          ? `<img src="${r.url}">`
          : `<a href="${r.url}" download>${r.name}</a>`
        document.execCommand('insertHTML', false, html)
        handleInput()
        setUploading(null)
        if (r.kind === 'image') {
          const img = [...editorRef.current.querySelectorAll('img')].find((i) => i.getAttribute('src') === r.url)
          if (img) openDescribe(img)
        }
      } catch (err) {
        setUploading(err.message || 'upload failed')
      }
    }
  }

  function handleDrop(e) {
    if (!onUpload || !e.dataTransfer?.files?.length) return
    e.preventDefault()
    saveSelection()
    insertFiles([...e.dataTransfer.files])
  }

  function handlePaste(e) {
    const files = onUpload ? [...(e.clipboardData.files || [])] : []
    if (files.length) { e.preventDefault(); saveSelection(); insertFiles(files); return }
    const html = e.clipboardData.getData('text/html')
    const text = e.clipboardData.getData('text/plain')
    if (!html && !text) return
    e.preventDefault()
    // Plain text is read as markdown (plain prose comes through unchanged: paragraphs and line breaks); so is rich
    // text whose words look like markdown, as when a .md file is copied out of an editor that colours it.
    const isMarkdown = looksLikeMarkdown(text)
    const clean = !html || isMarkdown ? markdownToHtml(text, cleanHtml) : cleanHtml(html)
    document.execCommand('insertHTML', false, clean)
    tidy(editorRef.current)
    emit(editorRef.current.innerHTML)
    if (isMarkdown) setMd(htmlToMarkdown(editorRef.current.innerHTML)) // pasted markdown opens the markdown view, so it can be checked where it landed
    absorbOutsideImages()
  }

  /** execCommand leaves debris (a list inside a <p>, styled spans, a <p> in a <p>): back to the article vocabulary. */
  function tidy(root) {
    root.querySelectorAll('span').forEach((s) => s.replaceWith(...s.childNodes))
    root.querySelectorAll('[style]').forEach((e) => e.removeAttribute('style'))
    const BLOCKS = ['P', 'UL', 'OL', 'H1', 'H2', 'H3', 'BLOCKQUOTE', 'DIV', 'TABLE', 'HR']
    const isBlock = (n) => n.nodeType === 1 && BLOCKS.includes(n.nodeName)
    let p
    while ((p = [...root.querySelectorAll('p')].find((x) => [...x.childNodes].some(isBlock)))) p.replaceWith(...p.childNodes)
    let run = []
    const flush = () => {
      if (run.length && run.some((n) => n.nodeName !== 'BR' && n.textContent.trim())) {
        const np = document.createElement('p')
        run[0].before(np)
        run.forEach((n) => np.append(n))
        if (np.lastChild?.nodeName === 'BR' && np.childNodes.length > 1) np.lastChild.remove()
      } else run.forEach((n) => n.remove())
      run = []
    }
    for (const n of Array.from(root.childNodes)) { if (isBlock(n)) flush(); else run.push(n) }
    flush()
  }

  /** The lists (ul | ol) the selection sits in or spans. */
  function listsInSelection() {
    const sel = window.getSelection()
    if (!sel || !sel.rangeCount) return []
    const range = sel.getRangeAt(0)
    let node = range.commonAncestorContainer
    while (node && node !== editorRef.current) {
      if (node.nodeName === 'UL' || node.nodeName === 'OL') return [node]
      node = node.parentNode
    }
    const el = range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement
    return el ? [...el.querySelectorAll('ul, ol')].filter((l) => range.intersectsNode(l) && !l.parentElement.closest('ul, ol')) : []
  }

  /** Each item of the lists becomes its own block of the given tag (p, h2, h3); `plain` also drops bold and italic. */
  function unlist(lists, tag, plain) {
    const made = []
    for (const list of lists) {
      for (const li of Array.from(list.children)) {
        const block = document.createElement(tag)
        block.append(...li.childNodes)
        if (plain) block.querySelectorAll('b, strong, i, em').forEach((e) => e.replaceWith(...e.childNodes))
        list.before(block)
        made.push(block)
      }
      list.remove()
    }
    if (made.length) {
      const range = document.createRange()
      range.setStartBefore(made[0])
      range.setEndAfter(made[made.length - 1])
      const sel = window.getSelection()
      sel.removeAllRanges()
      sel.addRange(range)
    }
  }

  /** Block styles for the selected lines, lists, and bold / italic for the selected words. Inside a table cell only the inline styles apply. */
  function applyFormat(kind) {
    restoreSelection()
    editorRef.current.focus()
    const lists = listsInSelection()
    const inCell = Boolean(currentCell())
    if (kind === 'bold') document.execCommand('bold') // toggles, like italic; the browser makes <b>, which tidy() keeps
    else if (kind === 'italic') document.execCommand('italic')
    else if (inCell) { if (kind === 'clear') document.execCommand('removeFormat') } // no blocks inside a cell
    else if (kind === 'ul') document.execCommand('insertUnorderedList') // toggles: a second time takes the list off
    else if (kind === 'ol') document.execCommand('insertOrderedList')
    else if (lists.length) unlist(lists, kind === 'clear' ? 'p' : kind, kind === 'clear') // the browser would merge the items into one block
    else if (kind === 'clear') { document.execCommand('removeFormat'); document.execCommand('formatBlock', false, 'p') }
    else document.execCommand('formatBlock', false, kind)
    tidy(editorRef.current)
    handleInput()
    closeMenu()
  }

  function saveSelection() {
    const sel = window.getSelection()
    if (sel.rangeCount > 0) {
      savedSelection.current = sel.getRangeAt(0).cloneRange()
    }
  }

  function restoreSelection() {
    if (savedSelection.current) {
      const sel = window.getSelection()
      sel.removeAllRanges()
      sel.addRange(savedSelection.current)
    }
  }

  /** The link at the selection: the <a> around the caret, or — when a whole link is selected (a double-click, a drag that
   *  starts outside it, the format button's block selection) so the anchor node sits outside the <a> — the one link the
   *  selection covers. A selection that takes in more text than the link is not "on" it (from Platen, 2026-12-17). */
  function getParentLink() {
    const sel = window.getSelection()
    if (!sel.rangeCount) return null
    const up = (node) => {
      while (node && node !== editorRef.current) {
        if (node.tagName === 'A') return node
        node = node.parentNode
      }
      return null
    }
    const around = up(sel.anchorNode) || up(sel.focusNode)
    if (around) return around
    const range = sel.getRangeAt(0)
    if (range.collapsed || !editorRef.current) return null
    const links = [...editorRef.current.querySelectorAll('a')].filter((a) => range.intersectsNode(a))
    if (links.length !== 1) return null
    const selected = sel.toString().trim()
    return selected && links[0].textContent.trim().includes(selected) ? links[0] : null
  }

  function getParentImage() {
    const sel = window.getSelection()
    if (!sel.rangeCount) return null
    const node = sel.anchorNode
    if (node.tagName === 'IMG') return node
    if (node.nodeType === 1) {
      const img = node.querySelector('img')
      if (img) return img
    }
    if (node.parentNode) {
      const prev = sel.getRangeAt(0).startContainer
      if (prev.tagName === 'IMG') return prev
    }
    return null
  }

  // --- Simple tables: a header row and plain cells, no spans or widths. The menu inserts one and, inside it, adds or
  // removes rows and columns; Tab / Enter move between cells (see handleKeyDown). The markdown view shows a pipe table.
  const cellOf = (node) => { const el = node && (node.nodeType === 1 ? node : node.parentElement); const cell = el?.closest('td, th'); return cell && editorRef.current?.contains(cell) ? cell : null }
  function currentCell() { const sel = window.getSelection(); return sel && sel.rangeCount ? cellOf(sel.getRangeAt(0).startContainer) : null }
  function caretIn(el, atEnd = false) {
    const range = document.createRange(); range.selectNodeContents(el); range.collapse(!atEnd)
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range)
  }
  const newCell = (tag) => { const c = document.createElement(tag); c.innerHTML = '<br>'; return c }
  const tableRows = (table) => [...table.querySelectorAll('tr')].filter((r) => r.closest('table') === table)
  function tableHtml(cols = 2, rows = 2) {
    const line = (tag) => `<tr>${Array.from({ length: cols }, () => `<${tag}><br></${tag}>`).join('')}</tr>`
    return `<table><thead>${line('th')}</thead><tbody>${Array.from({ length: rows }, () => line('td')).join('')}</tbody></table>`
  }
  /** A 2-column table (a header row and two rows) after the paragraph the selection is in; the caret goes into the first header cell. */
  function insertTable() {
    restoreSelection()
    editorRef.current.focus()
    const sel = window.getSelection()
    let block = sel && sel.rangeCount ? sel.getRangeAt(0).startContainer : null
    while (block && block.parentNode !== editorRef.current) block = block.parentNode
    const tpl = document.createElement('template'); tpl.innerHTML = tableHtml()
    const table = tpl.content.firstChild
    if (block && block.parentNode === editorRef.current) block.after(table); else editorRef.current.append(table)
    if (!table.nextSibling) { const p = document.createElement('p'); p.innerHTML = '<br>'; table.after(p) } // somewhere to type after it
    tidy(editorRef.current)
    caretIn(table.querySelector('th'))
    closeMenu()
    handleInput()
  }
  /** A separator (<hr>) after the block the selection is in, with a paragraph after it to type in (from Platen, 2026-12-17). */
  function insertSeparator() {
    restoreSelection()
    editorRef.current.focus()
    const sel = window.getSelection()
    let block = sel && sel.rangeCount ? sel.getRangeAt(0).startContainer : null
    while (block && block.parentNode !== editorRef.current) block = block.parentNode
    const hr = document.createElement('hr')
    if (block && block.parentNode === editorRef.current) block.after(hr); else editorRef.current.append(hr)
    let next = hr.nextSibling
    if (!next || next.nodeName !== 'P') { next = document.createElement('p'); next.innerHTML = '<br>'; hr.after(next) }
    tidy(editorRef.current)
    caretIn(next)
    closeMenu()
    handleInput()
  }
  function tableAction(action) {
    restoreSelection()
    editorRef.current.focus()
    const cell = currentCell()
    if (!cell) return closeMenu()
    const table = cell.closest('table'), row = cell.parentElement, index = cell.cellIndex
    const rows = tableRows(table)
    let goTo = null
    if (action === 'row') { // a row below this one (below the header: the first body row)
      const tr = document.createElement('tr'); for (let i = 0; i < row.cells.length; i++) tr.append(newCell('td'))
      if (row.parentElement.nodeName === 'THEAD') (table.querySelector('tbody') || table).prepend(tr); else row.after(tr)
      goTo = tr.cells[Math.min(index, tr.cells.length - 1)]
    } else if (action === 'column') { // a column to the right of this one
      for (const r of rows) { const c = newCell(r.cells[0]?.nodeName === 'TH' ? 'th' : 'td'); const at = r.cells[Math.min(index, r.cells.length - 1)]; if (at) at.after(c); else r.append(c) }
      goTo = row.cells[index + 1]
    } else if (action === 'delete-row') {
      const i = rows.indexOf(row); row.remove()
      const left = tableRows(table); goTo = left[Math.min(i, left.length - 1)]?.cells[Math.min(index, (left[Math.min(i, left.length - 1)]?.cells.length || 1) - 1)]
    } else if (action === 'delete-column') {
      for (const r of rows) r.cells[index]?.remove()
      goTo = row.cells[Math.min(index, row.cells.length - 1)]
    } else if (action === 'delete-table') goTo = null
    if (action === 'delete-table' || !tableRows(table).some((r) => r.cells.length)) { // nothing left: the table goes, the caret to what follows
      const next = table.nextElementSibling || table.previousElementSibling; table.remove(); if (next) caretIn(next, !table.nextElementSibling)
    } else if (goTo) caretIn(goTo)
    tidy(editorRef.current)
    closeMenu()
    handleInput()
  }
  /** Inside a table: Tab / Shift+Tab move between cells (a Tab at the end adds a row), Enter moves down a row (adding one at the bottom); Shift+Enter still breaks a line. */
  function handleKeyDown(e) {
    // ⌘B / ⌘I (Ctrl on Windows and Linux) are the menu's bold / italic (2026-12-15): left to the browser, Safari answered
    // with a styled span that the clean-up strips, so the shortcut seemed dead; this way every browser gives <b> / <i>
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && ['b', 'i'].includes(e.key.toLowerCase())) {
      e.preventDefault(); saveSelection(); applyFormat(e.key.toLowerCase() === 'b' ? 'bold' : 'italic'); return
    }
    if (e.key !== 'Tab' && e.key !== 'Enter') return
    if (e.key === 'Enter' && e.shiftKey) return
    const cell = currentCell()
    if (!cell) return
    e.preventDefault()
    const table = cell.closest('table'), rows = tableRows(table), row = cell.parentElement, r = rows.indexOf(row), index = cell.cellIndex
    let goTo
    if (e.key === 'Tab' && e.shiftKey) goTo = cell.previousElementSibling || rows[r - 1]?.cells[rows[r - 1].cells.length - 1]
    else if (e.key === 'Tab') goTo = cell.nextElementSibling || rows[r + 1]?.cells[0]
    else goTo = rows[r + 1]?.cells[Math.min(index, rows[r + 1].cells.length - 1)]
    if (!goTo && !(e.key === 'Tab' && e.shiftKey)) { // past the last cell: a new row
      const tr = document.createElement('tr'); for (let i = 0; i < row.cells.length; i++) tr.append(newCell('td'))
      ;(table.querySelector('tbody') || table).append(tr)
      goTo = tr.cells[e.key === 'Tab' ? 0 : Math.min(index, tr.cells.length - 1)]
      handleInput()
    }
    if (goTo) caretIn(goTo, true)
  }

  function handleContextMenu(e) {
    saveSelection()

    const sel = window.getSelection()
    const hasSelection = sel.toString().trim().length > 0
    const existingLink = getParentLink()
    const existingImage = e.target.tagName === 'IMG' ? e.target : getParentImage()
    const existingCell = cellOf(e.target) || currentCell()

    // Only show custom menu when relevant — otherwise let browser menu through for spellcheck
    if (!hasSelection && !existingLink && !existingImage && !existingCell) return

    e.preventDefault()

    setMenu({
      x: e.clientX,
      y: e.clientY,
      hasSelection,
      existingLink,
      existingImage,
      existingCell,
    })
    setInputMode(null)
    setInputUrl('')
  }

  /** The tools bar's "format…" button (from Platen, 2026-12-14): the same menu as a right-click, for what is selected or
   *  for the link, image or table cell at the caret — for anyone who hasn't found the right-click, and for phones and
   *  tablets, which have no right-click and whose long press selects words instead. With the caret in plain text and
   *  nothing selected, the block around it is selected first, so the block styles have something to work on. */
  function openMenuFromBar(e) {
    const el = editorRef.current
    if (!el) return
    const button = e.currentTarget.getBoundingClientRect() // the menu opens under the button, where the eye is
    if (!el.contains(document.activeElement)) { el.focus(); restoreSelection() }
    const sel = window.getSelection()
    if (!sel.rangeCount || !el.contains(sel.anchorNode)) {
      const r = document.createRange(); r.selectNodeContents(el); r.collapse(true); sel.removeAllRanges(); sel.addRange(r)
    }
    if (sel.toString().trim() === '' && !getParentLink() && !getParentImage() && !currentCell()) {
      let node = sel.anchorNode
      while (node && node !== el && !(node.nodeType === 1 && ['P', 'H2', 'H3', 'LI', 'BLOCKQUOTE'].includes(node.tagName))) node = node.parentNode
      if (!node || node === el) node = el.firstElementChild
      if (!node || !node.textContent.trim()) return
      const r = document.createRange(); r.selectNodeContents(node); sel.removeAllRanges(); sel.addRange(r)
    }
    saveSelection()
    const existingImage = getParentImage()
    const existingLink = getParentLink()
    const existingCell = currentCell()
    setMenu({
      x: Math.min(Math.max(button.left, 8), window.innerWidth - 340),
      y: Math.min(button.bottom + 4, window.innerHeight - 120),
      hasSelection: sel.toString().trim().length > 0,
      existingLink,
      existingImage,
      existingCell,
    })
    setInputMode(null)
    setInputUrl('')
  }

  // The menu opens where it was asked for (the pointer, the format button, an image) and is then pulled back inside the
  // window once its real size is known: near the bottom of the window the lower items were cut off (from Platen,
  // 2026-12-17). Runs again when the box inside it changes (a link field, the image panel), since those are taller.
  useLayoutEffect(() => {
    const el = menuRef.current
    if (!menu || !el) return
    const margin = 8
    const { width, height } = el.getBoundingClientRect()
    el.style.left = `${Math.max(margin, Math.min(menu.x, window.innerWidth - width - margin))}px`
    el.style.top = `${Math.max(margin, Math.min(menu.y, window.innerHeight - height - margin))}px`
  }, [menu, inputMode])

  function closeMenu() {
    setMenu(null)
    setInputMode(null)
    setInputUrl('')
  }

  function handleAddLink(button = false) {
    setInputUrl(menu.existingLink ? menu.existingLink.getAttribute('href') || '' : '') // as written, not the browser's absolute form
    setAsButton(button === true)
    setInputMode('link')
  }

  /** A link shown as a button (class="btn", styled like the site's buttons) ⇄ a plain link. In markdown: [text](url "button"). */
  function toggleButton() {
    const a = menu.existingLink
    a.classList.toggle('btn')
    if (!a.getAttribute('class')) a.removeAttribute('class')
    handleInput()
    closeMenu()
  }

  function handleAddImage() {
    setInputUrl(menu.existingImage ? menu.existingImage.src : '')
    setInputMode('image')
  }

  function handleRemoveLink() {
    if (menu.existingLink) {
      const text = menu.existingLink.textContent
      menu.existingLink.replaceWith(document.createTextNode(text))
      handleInput()
    }
    closeMenu()
  }

  /**
   * An image given by address goes through our storage first (copyImage), so the page never depends on another
   * site; then it is placed (or replaces the chosen one) and the describe box opens on it unless it has alt text.
   */
  async function placeImage(url, existing) {
    let src = url
    if (onUpload && /^https?:\/\//i.test(url)) {
      setUploading('copying the image into our storage…')
      try { src = (await copyImage(url)).url } catch (err) { setUploading(`couldn't use that image: ${err.message}`); return }
      setUploading(null)
    }
    let img = existing
    if (img) {
      img.src = src
    } else {
      img = document.createElement('img')
      img.src = src
      editorRef.current.focus()
      restoreSelection()
      const sel = window.getSelection()
      if (sel.rangeCount > 0 && editorRef.current.contains(sel.anchorNode)) sel.getRangeAt(0).insertNode(img)
      else editorRef.current.appendChild(img)
    }
    handleInput()
    if (!img.hasAttribute('alt')) openDescribe(img)
  }

  /** Pictures pasted from elsewhere on the web are copied into our storage; one that can't be is left and said so. */
  async function absorbOutsideImages() {
    if (!onUpload) return
    const outside = [...editorRef.current.querySelectorAll('img')].filter((i) => { const s = i.getAttribute('src') || ''; return /^https?:\/\//i.test(s) && !s.startsWith(window.location.origin + '/') })
    if (!outside.length) return
    setUploading(`copying ${outside.length} image${outside.length === 1 ? '' : 's'} into our storage…`)
    let failed = 0
    for (const img of outside) {
      try { img.src = (await copyImage(img.getAttribute('src'))).url } catch { failed++ }
    }
    emit(editorRef.current.innerHTML)
    setUploading(failed ? `${failed} image${failed === 1 ? '' : 's'} couldn't be copied and still point${failed === 1 ? 's' : ''} at another site` : null)
  }

  /** The "describe image" box: alt text for one image, opened from the menu or right after an upload. */
  function openDescribe(img) {
    const rect = img.getBoundingClientRect()
    setMenu({ x: Math.min(rect.left + 16, window.innerWidth - 340), y: Math.min(rect.top + 16, window.innerHeight - 120), hasSelection: false, existingLink: null, existingImage: img })
    setInputUrl(img.getAttribute('alt') || '')
    setInputMode('alt')
  }

  function handleDescribeImage() {
    openDescribe(menu.existingImage)
  }

  /** The image settings panel: layout (where the text goes) and size, applied as you click. */
  function handleFormatImage() {
    setMenu((m) => ({ ...m, x: Math.max(0, Math.min(m.x, window.innerWidth - 330)), y: Math.max(0, Math.min(m.y, window.innerHeight - 360)) })) // the panel is taller than the menu: keep it on screen
    setInputMode('format')
  }
  function applyImageFormat(group, id) {
    const img = menu.existingImage
    const cls = withFormat(img.getAttribute('class'), group, id)
    if (cls) img.setAttribute('class', cls); else img.removeAttribute('class')
    // a floated image only wraps the text that follows it, so put it at the start of its paragraph
    if (group === 'layout' && id) {
      tidy(editorRef.current) // loose text at the root gets its <p> first, so the rules below see paragraphs
      const p = img.parentElement
      if (p?.tagName === 'P' && p.firstChild !== img) p.prepend(img)
      else if (p?.tagName === 'P' && !p.textContent.trim() && p.nextElementSibling?.tagName === 'P') { p.nextElementSibling.prepend(img); p.remove() } // alone on its line: join the next paragraph
    }
    handleInput()
    setMenu((m) => ({ ...m })) // re-render the panel's pressed state
  }

  function handleRemoveImage() {
    if (menu.existingImage) {
      menu.existingImage.remove()
      handleInput()
    }
    closeMenu()
  }

  function handleSubmit(e) {
    e.preventDefault()
    const url = inputUrl.trim()
    if (!url && inputMode !== 'alt') return

    restoreSelection()

    if (inputMode === 'alt') {
      const img = menu.existingImage
      const alt = inputUrl.replace(/\s+/g, ' ').trim().slice(0, 250)
      img.setAttribute('alt', alt) // '' = decorative: screen readers skip it
      handleInput()
      if (onUpload) describeImage(img.getAttribute('src'), alt).catch(() => {}) // the library keeps it too, for its own images
      closeMenu()
      return
    }

    if (inputMode === 'image') {
      const existing = menu.existingImage
      closeMenu()
      placeImage(url, existing)
      return
    } else {
      if (menu.existingLink) {
        setHref(menu.existingLink, url)
      } else {
        const sel = window.getSelection()
        if (sel.rangeCount > 0) {
          const range = sel.getRangeAt(0)
          const selectedText = range.toString()
          const a = document.createElement('a')
          setHref(a, url)
          if (asButton) a.className = 'btn'
          a.textContent = selectedText || url
          range.deleteContents()
          range.insertNode(a)
        }
      }
    }

    handleInput()
    closeMenu()
  }

  const handleClickOutside = useCallback((e) => {
    if (menu && !e.target.closest('.context-menu')) {
      closeMenu()
    }
  }, [menu])

  useEffect(() => {
    if (menu) {
      document.addEventListener('mousedown', handleClickOutside)
      return () => document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [menu, handleClickOutside])

  return (
    <div className="rich-editor-wrap">
      <div className="editor-tools">
        {md === null && <button type="button" className="editor-textbtn" onPointerDown={(e) => e.preventDefault()} onClick={openMenuFromBar}>format…</button>}
        {onUpload && md === null && (
          <>
            <button type="button" className="editor-textbtn" onClick={() => { saveSelection(); fileRef.current?.click() }}>add image or file</button>
            <input ref={fileRef} type="file" accept="image/*,.pdf,.fig,.zip,.pptx,.key,.txt,.csv,.ics,.md,.docx,.xlsx,.sketch" multiple hidden onChange={(e) => { insertFiles([...e.target.files]); e.target.value = '' }} />
            <span className="editor-tools-note">{uploading || (undescribed ? `${undescribed} image${undescribed === 1 ? ' has' : 's have'} no description for screen readers yet — right-click it and choose describe image` : 'headings, lists, bold and links: select text and right-click, or press format (⌘B / ⌘I for bold and italic) — images can be pasted or dropped in too')}</span>
          </>
        )}
        {md !== null && <span className="editor-tools-note">headings are ## and ###, lists - and 1., **bold**, *italic*, [links](url), tables with | cells |</span>}
        <button type="button" className="editor-textbtn editor-md-toggle" onClick={toggleMarkdown}>{md === null ? 'show as markdown' : 'show as text'}</button>
      </div>
      {md !== null ? (
        <textarea className="editor-body editor-markdown" value={md} onChange={handleMarkdownChange} placeholder={placeholder} spellCheck={false} />
      ) : (
        <div
          ref={editorRef}
          className="editor-body"
          contentEditable
          onInput={handleInput}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          onDrop={handleDrop}
          onDragOver={(e) => { if (onUpload) e.preventDefault() }}
          onContextMenu={handleContextMenu}
          data-placeholder={placeholder}
          suppressContentEditableWarning
        />
      )}
      {menu && (
        <div
          ref={menuRef}
          className="context-menu"
          style={{ left: menu.x, top: menu.y }}
        >
          {inputMode === 'format' ? (
            <div className="context-format" role="group" aria-label="image settings">
              {[['layout', 'Layout', LAYOUTS], ['size', 'Size', SIZES]].map(([group, label, options]) => {
                const current = imageFormat(menu.existingImage?.getAttribute('class'))[group]
                return (
                  <div key={group} className="context-format-group">
                    <span className="context-format-label">{label}</span>
                    {options.map((o) => (
                      <button key={o.id || 'default'} type="button" className="context-format-opt" aria-pressed={current === o.id} onClick={() => applyImageFormat(group, o.id)}>
                        <FormatIcon group={group} id={o.id} />
                        <span>{o.name}{o.hint ? <span className="context-format-hint"> — {o.hint}</span> : ''}</span>
                      </button>
                    ))}
                  </div>
                )
              })}
              <button type="button" className="context-link-btn" onClick={closeMenu}>done</button>
            </div>
          ) : inputMode ? (
            <form onSubmit={handleSubmit} className="context-link-form">
              <input
                type="text"
                value={inputUrl}
                onChange={(e) => setInputUrl(e.target.value)}
                placeholder={inputMode === 'alt' ? 'what the image shows, in a sentence' : inputMode === 'image' ? '/image.svg' : 'https://'}
                aria-label={inputMode === 'alt' ? 'description for screen readers' : inputMode === 'image' ? 'image address' : asButton ? 'button address' : 'link address'}
                className={`context-link-input ${inputMode === 'alt' ? 'wide' : ''}`}
                autoFocus
              />
              <button type="submit" className="context-link-btn">ok</button>
              {inputMode === 'alt' && <span className="context-hint">Say what it shows and why it's here; include any words on it. Leave it empty only if it's decorative — screen readers then skip it.</span>}
            </form>
          ) : (
            <>
              {menu.hasSelection && !menu.existingCell && (
                <>
                  <button className="context-menu-item" onClick={() => applyFormat('h2')}>heading</button>
                  <button className="context-menu-item" onClick={() => applyFormat('h3')}>subheading</button>
                  <button className="context-menu-item" onClick={() => applyFormat('p')}>body text</button>
                  <button className="context-menu-item" onClick={() => applyFormat('ul')}>bulleted list</button>
                  <button className="context-menu-item" onClick={() => applyFormat('ol')}>numbered list</button>
                </>
              )}
              {menu.hasSelection && (
                <>
                  <button className="context-menu-item" onClick={() => applyFormat('bold')}>bold</button>
                  <button className="context-menu-item" onClick={() => applyFormat('italic')}>italic</button>
                  <button className="context-menu-item" onClick={() => applyFormat('clear')}>clear formatting</button>
                </>
              )}
              {menu.hasSelection && !menu.existingCell && (
                <>
                  <button className="context-menu-item" onClick={insertTable}>add a table below</button>
                  <button className="context-menu-item" onClick={insertSeparator}>add a separator below</button>
                </>
              )}
              {menu.hasSelection && <hr className="context-menu-rule" />}
              {menu.existingCell && (
                <>
                  <button className="context-menu-item" onClick={() => tableAction('row')}>add a row below</button>
                  <button className="context-menu-item" onClick={() => tableAction('column')}>add a column to the right</button>
                  <button className="context-menu-item" onClick={() => tableAction('delete-row')}>delete this row</button>
                  <button className="context-menu-item" onClick={() => tableAction('delete-column')}>delete this column</button>
                  <button className="context-menu-item" onClick={() => tableAction('delete-table')}>delete the table</button>
                  {(menu.existingLink || menu.hasSelection) && <hr className="context-menu-rule" />}
                </>
              )}
              {(menu.hasSelection || menu.existingLink) && (
                <button className="context-menu-item" onClick={() => handleAddLink(false)}>
                  {menu.existingLink ? 'edit link' : 'add link'}
                </button>
              )}
              {menu.hasSelection && !menu.existingLink && (
                <button className="context-menu-item" onClick={() => handleAddLink(true)}>add button</button>
              )}
              {menu.existingLink && (
                <button className="context-menu-item" onClick={toggleButton}>{menu.existingLink.classList.contains('btn') ? 'make it a plain link' : 'make it a button'}</button>
              )}
              {menu.existingLink && (
                <button className="context-menu-item" onClick={handleRemoveLink}>
                  remove link
                </button>
              )}
              {menu.existingImage ? (
                <>
                  <button className="context-menu-item" onClick={handleDescribeImage}>
                    {menu.existingImage.hasAttribute('alt') ? 'describe image' : 'describe image — none yet'}
                  </button>
                  <button className="context-menu-item" onClick={handleFormatImage}>
                    image settings
                  </button>
                  <button className="context-menu-item" onClick={handleAddImage}>
                    edit image
                  </button>
                  <button className="context-menu-item" onClick={handleRemoveImage}>
                    remove image
                  </button>
                </>
              ) : (
                <button className="context-menu-item" onClick={handleAddImage}>
                  add image
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}

/** A small picture of each option: a grey block for the image, lines for the text (28 × 20, in the text colour). */
function FormatIcon({ group, id }) {
  const line = (x, y, w) => <rect key={`${x}-${y}`} x={x} y={y} width={w} height="2" rx="1" />
  let parts
  if (group === 'layout') {
    if (id === 'img-left') parts = [<rect key="i" x="1" y="3" width="11" height="14" rx="1" opacity="0.45" />, line(15, 4, 12), line(15, 9, 12), line(15, 14, 12)]
    else if (id === 'img-right') parts = [<rect key="i" x="16" y="3" width="11" height="14" rx="1" opacity="0.45" />, line(1, 4, 12), line(1, 9, 12), line(1, 14, 12)]
    else parts = [line(1, 1, 26), <rect key="i" x="6" y="5" width="16" height="10" rx="1" opacity="0.45" />, line(1, 17, 26)]
  } else {
    const w = { 'img-small': 8, '': 14, 'img-large': 20, 'img-full': 26 }[id] ?? 14
    parts = [<rect key="i" x={(28 - w) / 2} y="4" width={w} height="12" rx="1" opacity="0.45" />, line(1, 1, 26), line(1, 17, 26)]
  }
  return <svg className="context-format-icon" viewBox="0 0 28 20" width="28" height="20" aria-hidden="true" fill="currentColor">{parts}</svg>
}
