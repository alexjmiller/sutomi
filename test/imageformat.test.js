import { test } from 'node:test'
import assert from 'node:assert/strict'
import { imageClasses, imageFormat, withFormat, LAYOUTS, SIZES } from '../src/components/imageformat.js'

test('imageClasses keeps only the formatting classes, in layout-then-size order', () => {
  assert.equal(imageClasses('fancy img-small img-left other'), 'img-left img-small')
  assert.equal(imageClasses(''), '')
  assert.equal(imageClasses(undefined), '')
  assert.equal(imageClasses('img-full'), 'img-full')
})

test('imageFormat and withFormat: the defaults carry no class', () => {
  assert.deepEqual(imageFormat(''), { layout: '', size: '' })
  assert.deepEqual(imageFormat('img-right img-large'), { layout: 'img-right', size: 'img-large' })
  assert.equal(withFormat('', 'layout', 'img-left'), 'img-left')
  assert.equal(withFormat('img-left', 'size', 'img-small'), 'img-left img-small')
  assert.equal(withFormat('img-left img-small', 'layout', ''), 'img-small')
  assert.equal(withFormat('img-left img-small', 'size', ''), 'img-left')
  assert.equal(LAYOUTS[0].id, ''); assert.equal(SIZES[1].name, 'medium')
})
