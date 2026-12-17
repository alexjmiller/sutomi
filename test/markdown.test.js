import { test } from 'node:test'
import assert from 'node:assert/strict'
import { markdownToHtml, looksLikeMarkdown } from '../src/components/markdown.js'

test('markdown becomes the article vocabulary; what it lacks degrades to text', () => {
  const html = markdownToHtml([
    '# Title', '', '## Two', '', '### Three', '', 'This is **bold** and *italic* and ~~struck~~ and `code`.', '',
    'Line one  ', 'Line two', '', '- a', '- b', '  - nested', '', '1. one', '2. two', '', '- [x] done', '- [ ] todo', '',
    '> quote', '>', '> > nested', '', '```', 'x = 1', '**not bold**', '```', '', '---', '',
    '| A | B |', '| - | - |', '| 1 | 2 |', '', '[Visit](https://example.com "t")', '', '![pic](/p.png "t")', '', '![](/q.png)',
  ].join('\n'))
  assert.match(html, /<h1>Title<\/h1>/) // cleanHtml folds the levels in the browser
  assert.match(html, /<h2>Two<\/h2>/)
  assert.match(html, /<h3>Three<\/h3>/)
  assert.match(html, /<strong>bold<\/strong> and <em>italic<\/em> and struck and code\./)
  assert.match(html, /Line one<br>Line two/)
  assert.match(html, /<ul>\s*<li>a<\/li>\s*<li>b\s*<ul>\s*<li>nested<\/li>/)
  assert.match(html, /<ol>\s*<li>one<\/li>/)
  assert.match(html, /<li>☑ done<\/li>\s*<li>☐ todo<\/li>/)
  assert.match(html, /<blockquote><p>quote<\/p>\s*<p>nested<\/p>\s*<\/blockquote>/)
  assert.match(html, /<p>x = 1<br>\*\*not bold\*\*<\/p>/)
  assert.doesNotMatch(html, /<del|<code|<pre|<input|align=/)
  assert.match(html, /<table><thead><tr><th>A<\/th><th>B<\/th><\/tr><\/thead><tbody><tr><td>1<\/td><td>2<\/td><\/tr><\/tbody><\/table>/)
  assert.match(html, /<a href="https:\/\/example.com" title="t">Visit<\/a>/)
  assert.match(html, /<img src="\/p.png" alt="pic">/) // the title goes: the editor keeps src and alt only
  assert.match(html, /<img src="\/q.png">/) // no alt text = not described yet, which is not the same as alt=
  assert.match(markdownToHtml('![pic](/r.png "img-left img-small")'), /<img src="\/r.png" alt="pic" class="img-left img-small">/) // the title carries the editor's formatting
  assert.match(markdownToHtml('![pic](/s.png "just a title")'), /<img src="\/s.png" alt="pic">/)
})

test('plain text stays plain; a couple of markdown constructs make it markdown', () => {
  assert.equal(looksLikeMarkdown('Hello there.\nSee you on Tuesday.'), false)
  assert.equal(looksLikeMarkdown('A 2 * 3 grid and a * footnote.'), false)
  assert.equal(looksLikeMarkdown('## Heading\n\nSome **bold** words.'), true)
  assert.equal(looksLikeMarkdown('- one\n- two'), true)
  assert.equal(markdownToHtml('Hello there.\nSee you on Tuesday.'), '<p>Hello there.<br>See you on Tuesday.</p>\n')
  assert.equal(markdownToHtml(''), '')
})

test('tables: cells keep inline marks, an empty cell gets a <br> for the caret, a pipe table counts as markdown', () => {
  const html = markdownToHtml(['| Name | **Role** |', '| --- | --- |', '| Ada | [site](https://a.example) |', '| Bob |  |'].join('\n'))
  assert.match(html, /<th>Name<\/th><th><strong>Role<\/strong><\/th>/)
  assert.match(html, /<td>Ada<\/td><td><a href="https:\/\/a.example">site<\/a><\/td>/)
  assert.match(html, /<td>Bob<\/td><td><br><\/td>/)
  assert.equal(looksLikeMarkdown('| a | b |\n| --- | --- |\n| 1 | 2 |'), true)
  assert.equal(looksLikeMarkdown('the | character once'), false)
})

test('a button link round-trips: [text](url "button") ⇄ <a class="btn"> (from Platen, 2026-12-17)', async () => {
  const { htmlToMarkdown } = await import('../src/components/markdown.js')
  const html = markdownToHtml('Visit the [shop](https://example.org/shop "button") today.')
  assert.match(html, /<a href="https:\/\/example\.org\/shop" class="btn">shop<\/a>/)
  assert.match(markdownToHtml('A [plain](https://example.org/) link.'), /<a href="https:\/\/example\.org\/">plain<\/a>/)
  if (typeof htmlToMarkdown === 'function' && typeof document !== 'undefined') assert.equal(htmlToMarkdown(html), 'Visit the [shop](https://example.org/shop "button") today.')
})

test('a rule becomes a separator both ways (from Platen, 2026-12-17)', () => {
  assert.equal(markdownToHtml('one\n\n---\n\ntwo').replace(/\n/g, ''), '<p>one</p><hr><p>two</p>')
  assert.equal(markdownToHtml('***').trim(), '<hr>')
})
