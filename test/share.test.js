import { test } from 'node:test'
import assert from 'node:assert/strict'
import { summarise } from '../server/share.js'

test('summarise: plain text, tables left out, a space where a tag was, cut at a word', () => {
  assert.equal(summarise('<p>Here is a table</p><table><thead><tr><th>this</th><th>that</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table><ul><li>one</li><li>two</li></ul>'), 'Here is a table one two')
  assert.equal(summarise('<p>short</p>'), 'short')
})
