/**
 * Runs in the page: the text that a box cuts off at its side, the worst first. The value per share
 * of the Valuation tab stood in such a box: a phone did not show it, and the page still fitted.
 * Also a sign on another line than its number: "−" above "$2,500" made a loss look like a gain.
 */
export function cutOff() {
  const cut = []
  const report = (px, text, box) => cut.push({ px, line: `${px} px of "${text.trim().slice(0, 40)}" in <${box.tagName.toLowerCase()} class="${box.getAttribute('class') ?? ''}">` })
  const isShown = (e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  /** Such a row comes past by itself. What moves once, as it appears, does not. */
  const isMoving = (e) => e.getAnimations().some(({ effect }) => effect.getTiming().iterations === Infinity && effect.getKeyframes().some(({ transform }) => transform))

  /** Texts of the same lines, although in several elements: `<b>−</b><b>$2,500</b>`. */
  let line = { box: null, nodes: [] }
  const boxOfLines = (e) => (getComputedStyle(e).display === 'inline' ? boxOfLines(e.parentElement) : e)
  // Not the dash of a name, a date or a range: 10%–20%. A dash with a space behind it can be either, so it is left out.
  const SIGN = /(?<![\p{L}\d%)])[−+±–-](?=\d|\p{Lu}{0,3}\p{Sc}|\p{Lu}{3}\s\d)/gu
  const reportTorn = ({ box, nodes }) => {
    const text = nodes.map((node) => node.data).join('')
    const placeOf = (i) => {
      const node = nodes.find(({ data }) => i < data.length || ((i -= data.length), false))
      const range = document.createRange()
      range.setStart(node, i)
      range.setEnd(node, i + 1)
      return range.getBoundingClientRect()
    }
    const isInSight = (y) => {
      for (let e = box; e !== document.body; e = e.parentElement) {
        const { width, bottom } = e.getBoundingClientRect()
        if (/hidden|clip/.test(getComputedStyle(e).overflowY) && (width <= 1 || y > bottom)) return false
      }
      return true
    }
    for (const { index } of text.matchAll(SIGN)) {
      const { top, bottom } = placeOf(index + 1)
      const middle = (top + bottom) / 2 // The letters of tight lines overlap, their middles do not.
      if (middle > placeOf(index).bottom && isInSight(middle)) cut.push({ px: Infinity, line: `the sign of "${text.trim().slice(0, 40)}" stands on another line than its number` })
    }
  }

  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let node; (node = texts.nextNode());) {
    // The text of a <textarea> is what it starts with; the browser shows it in a place of its own.
    if (!node.data.trim() || !isShown(node.parentElement) || node.parentElement.tagName === 'TEXTAREA') continue
    const linesOf = boxOfLines(node.parentElement)
    if (linesOf !== line.box) {
      reportTorn(line)
      line = { box: linesOf, nodes: [] }
    }
    line.nodes.push(node)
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
  reportTorn(line)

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
    div, input { width: 60px; white-space: nowrap } .hidden { overflow: hidden } .dots { text-overflow: ellipsis } .scrolls { overflow: auto } .wraps { width: 45px; white-space: normal }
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
  <div class="wraps"><i>cut −$2,500</i></div>
  <div class="wraps"><i>cut ±₺2,500</i></div>
  <div class="wraps"><i>cut -HK$2,500</i></div>
  <div class="wraps"><i>cut -CHF 2,500</i></div>
  <div class="wraps"><i>cut –£2,500</i></div>
  <div class="wraps" style="line-height: 1"><i>cut −¥2,500</i></div>
  <div class="wraps"><i>cut <b>−</b><b>₩2,500</b></i></div>
  <div class="wraps"><i>minus −2,500</i></div>
  <div class="wraps"><i>10%–2,500%</i></div>
  <div class="wraps"><i>300–2,500</i></div>
  <div class="wraps"><i>a US-HK$2,500</i></div>
  <div><i>big <b style="font-size: 36px">−</b><b style="font-size: 9px">$5</b></i></div>
  <div class="wraps hidden" style="width: 1px"><i>read out −$2,500</i></div>
  <div class="wraps hidden" style="height: 0"><i>closed −$2,500</i></div>
  <div class="wraps hidden" style="height: 18px"><i>one line −$2,500</i></div>
  <textarea class="wraps" cols="4">typed −$2,500</textarea>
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
  <input placeholder="fits beside its padding" style="width: 260px; padding: 0 40px">
  <div class="wraps"><i>cut (+€2,500)</i></div>`
