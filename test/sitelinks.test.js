import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isInternal, localiseHref, localiseLinks } from '../server/sitelinks.js'

const hosts = ['sutomi.net', 'www.sutomi.net', 'localhost']

test('isInternal: paths and fragments stay on the site, schemes and protocol-relative addresses do not', () => {
  for (const h of ['/events', '#top', 'events', '/go/kofi?x=1']) assert.equal(isInternal(h), true, h)
  for (const h of ['https://luma.com/x', 'mailto:a@b.c', 'tel:123', '//cdn.example/x', '']) assert.equal(isInternal(h), false, h)
})

test('localiseHref turns an own-host address into a path and leaves others alone', () => {
  assert.equal(localiseHref('https://sutomi.net/article/first-one', hosts), '/article/first-one')
  assert.equal(localiseHref('http://LocalHost:3047/tools/qr?x=1#y', hosts), '/tools/qr?x=1#y')
  assert.equal(localiseHref('https://www.sutomi.net', hosts), '/')
  assert.equal(localiseHref('https://example.org/x', hosts), 'https://example.org/x')
  assert.equal(localiseHref('/already', hosts), '/already')
})

test('localiseLinks rewrites anchors: own hosts become paths without a new-tab target, external links keep theirs', () => {
  const html = '<p>Read our <a href="https://sutomi.net/article/first-one" target="_blank" rel="noopener">values</a>, '
    + '<a href="/tools/qr" target="_blank" rel="noopener noreferrer">join</a>, '
    + '<a class="btn" href="https://sutomi.net/dashboard" target="_blank" rel="noopener">support</a> or '
    + '<a href="https://example.org/x" target="_blank" rel="noopener noreferrer">Luma</a>, '
    + '<a href="mailto:x@y.z" target="_blank">mail</a> <a name="anchor">x</a></p>'
  assert.equal(localiseLinks(html, { hosts }),
    '<p>Read our <a href="/article/first-one">values</a>, '
    + '<a href="/tools/qr">join</a>, '
    + '<a class="btn" href="/dashboard">support</a> or '
    + '<a href="https://example.org/x" target="_blank" rel="noopener noreferrer">Luma</a>, '
    + '<a href="mailto:x@y.z" target="_blank">mail</a> <a name="anchor">x</a></p>')
  assert.equal(localiseLinks('', { hosts }), '')
  assert.equal(localiseLinks('<p>no links</p>'), '<p>no links</p>')
})
