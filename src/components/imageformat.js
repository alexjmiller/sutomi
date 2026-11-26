// Image formatting in article text: layout (where the text goes) and size, as classes on the <img>. The defaults
// — text above and below, medium — carry no class, so an untouched image renders exactly as before. Pure: no DOM,
// shared by the editor, cleanHtml and the markdown round trip (the classes travel in the image title there).
export const LAYOUTS = [
  { id: '', name: 'text above and below', hint: 'the image sits on its own line' },
  { id: 'img-left', name: 'image left, text right', hint: 'text wraps round the image' },
  { id: 'img-right', name: 'image right, text left', hint: 'text wraps round the image' },
]
export const SIZES = [
  { id: 'img-small', name: 'small' },
  { id: '', name: 'medium' },
  { id: 'img-large', name: 'large' },
  { id: 'img-full', name: 'full width', hint: 'fills the width of the text' },
]
const LAYOUT_IDS = LAYOUTS.map((l) => l.id).filter(Boolean)
const SIZE_IDS = SIZES.map((s) => s.id).filter(Boolean)
export const IMAGE_CLASSES = new Set([...LAYOUT_IDS, ...SIZE_IDS])

/** Only the formatting classes, in a fixed order (layout, then size); anything else is dropped. '' when none. */
export function imageClasses(classString) {
  const have = new Set(String(classString || '').split(/\s+/).filter(Boolean))
  return [...LAYOUT_IDS, ...SIZE_IDS].filter((c) => have.has(c)).join(' ')
}

/** What an image currently has: { layout, size } as ids ('' = the default). */
export function imageFormat(classString) {
  const have = imageClasses(classString).split(' ')
  return { layout: LAYOUT_IDS.find((c) => have.includes(c)) || '', size: SIZE_IDS.find((c) => have.includes(c)) || '' }
}

/** The class string after choosing one option: `group` is 'layout' | 'size', `id` one of that group's ids. */
export function withFormat(classString, group, id) {
  const f = { ...imageFormat(classString), [group]: id }
  return [f.layout, f.size].filter(Boolean).join(' ')
}
