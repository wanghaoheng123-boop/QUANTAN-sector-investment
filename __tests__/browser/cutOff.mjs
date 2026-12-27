/**
 * Runs in the page: the text that a box cuts off at its side, the worst first. The value per share
 * of the Valuation tab stood in such a box: a phone did not show it, and the page still fitted.
 */
export function cutOff() {
  const cut = []
  const report = (px, text, box) => cut.push({ px, line: `${px} px of "${text.trim().slice(0, 40)}" in <${box.tagName.toLowerCase()} class="${box.getAttribute('class') ?? ''}">` })
  const isShown = (e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  /** Such a row comes past by itself. What moves once, as it appears, does not. */
  const isMoving = (e) => e.getAnimations().some(({ effect }) => effect.getTiming().iterations === Infinity && effect.getKeyframes().some(({ transform }) => transform))

  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let node; (node = texts.nextNode());) {
    if (!node.data.trim() || !isShown(node.parentElement)) continue
    const range = document.createRange()
    range.selectNodeContents(node)
    let { left, right } = range.getBoundingClientRect()
    let isInline = true
    let isAbsolute = false
    for (let box = node.parentElement; box !== document.body; box = box.parentElement) {
      const { display, overflowX, position, textOverflow } = getComputedStyle(box)
      const edge = box.getBoundingClientRect()
      const holds = !isAbsolute || position !== 'static'
      if (holds && overflowX !== 'visible') {
        // Nobody can scroll to what stands before the start of a row.
        const px = Math.round(/auto|scroll/.test(overflowX) ? edge.left - box.scrollLeft - left : Math.max(right - edge.right, edge.left - left))
        // The browser writes "…" only for what stands in the line of that box itself.
        const hasDots = textOverflow === 'ellipsis' && isInline && !/flex|grid/.test(display)
        // A box without a size is closed, or for screen readers.
        if (px > 1 && !hasDots && edge.width > 1 && edge.height > 1) {
          report(px, node.data, box)
          break
        }
        left = Math.max(left, edge.left) // A box further out can cut off what this one leaves.
        right = Math.min(right, edge.right)
      }
      if (position === 'fixed' || isMoving(box)) break
      if (holds) isAbsolute = position === 'absolute'
      isInline &&= display.startsWith('inline')
    }
  }

  const ruler = document.createElement('canvas').getContext('2d')
  for (const field of document.querySelectorAll('input[placeholder]:placeholder-shown')) {
    const { font, paddingLeft, paddingRight, borderLeftWidth, borderRightWidth } = getComputedStyle(field)
    ruler.font = font
    // Not from `clientWidth`: Chrome 153 counts the padding of a field in it, Chrome 159 does not.
    const room = [paddingLeft, paddingRight, borderLeftWidth, borderRightWidth].reduce((rest, side) => rest - parseFloat(side), field.offsetWidth)
    const px = Math.round(ruler.measureText(field.placeholder).width - room)
    if (px > 1 && isShown(field)) report(px, field.placeholder, field)
  }
  return cut.sort((a, b) => b.px - a.px).map(({ line }) => line)
}

/** `cutOff` must find each text here that starts with "cut", and no other. */
export const SAMPLE = `
  <style>
    div, input { width: 60px; white-space: nowrap } .hidden { overflow: hidden } .dots { text-overflow: ellipsis } .scrolls { overflow: auto }
    @keyframes pass { to { transform: translateX(-50%) } } @keyframes pulse { to { opacity: 0.5 } }
  </style>
  <div class="hidden"><i>cut on the right</i></div>
  <div class="hidden"><i style="margin-left: -20px">cut left</i></div>
  <div style="overflow: clip"><i>cut by a box that clips</i></div>
  <div class="hidden"><div class="hidden" style="width: 300px"><i>cut by the outer box</i></div></div>
  <div class="hidden"><div class="scrolls" style="width: 90px"><i>cut with the row that scrolls</i></div></div>
  <div class="scrolls"><i style="margin-left: -30px">cut before the start of its row</i></div>
  <div class="hidden" style="position: relative"><i style="position: absolute; left: 50px">cut where it was put</i><br></div>
  <div class="hidden"><div style="position: relative"><i style="position: absolute">cut further out</i><br></div></div>
  <div class="hidden"><div style="animation: pulse 9s infinite"><i>cut while it pulses</i></div></div>
  <div class="hidden"><div style="animation: pass 1ms forwards"><i>cut after it has come in</i></div></div>
  <div class="hidden dots"><div><i>cut without three dots</i></div></div>
  <div><i class="hidden dots" style="display: flex">cut without dots in a row</i></div>
  <svg width="60" height="20"><foreignObject width="300" height="20"><i>cut by a drawing</i></foreignObject></svg>
  <input placeholder="cut hint of a field">
  <input placeholder="cut by its padding" style="padding: 0 80px">
  <div class="hidden"><i>fits</i></div>
  <div><i>stands out of a box that hides nothing</i></div>
  <div class="hidden dots"><b><i>ends in three dots</i></b></div>
  <div class="hidden"><div class="scrolls"><i>can be scrolled to</i></div></div>
  <div class="hidden" style="width: 1px"><i>is for screen readers</i></div>
  <div class="hidden" style="height: 0"><i>is in a box that is closed</i></div>
  <div class="hidden"><div style="animation: pass 9s infinite"><i>comes past by itself</i></div></div>
  <div class="hidden"><i style="position: absolute">is not held by this box</i><br></div>
  <div class="hidden"><i style="position: fixed">stands above the page</i><br></div>
  <div class="hidden"><i style="opacity: 0">is not shown at all</i></div>
  <div class="hidden"><i style="visibility: hidden">is hidden as well</i></div>
  <input placeholder="fits beside its padding" style="width: 260px; padding: 0 40px">`
