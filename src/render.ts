// Turns app state into a Frame (the top "web view" block + the one-line
// accessibility ticker). All of the screen-reader "announcing" lives here.

import type { A11yNode, Frame, Page } from './types'

// Layout metrics for the built-in G2 font. The SDK exposes no font-metrics
// API, so these are tuned estimates — adjust if text clips on-device.
export const CHARS_PER_LINE = 46
export const VIEW_LINES = 12
export const TICKER_CHARS = 46

interface Line { text: string; node: number }

/** Reading view: the focused node is highlighted and kept on screen. */
export function renderBrowse(page: Page, focus: number): Frame {
  const lines: Line[] = []
  page.nodes.forEach((n, i) => {
    for (const w of wrap(nodeLabel(n), CHARS_PER_LINE - 2)) lines.push({ text: w, node: i })
  })
  if (lines.length === 0) lines.push({ text: '(empty page)', node: -1 })

  const first = lines.findIndex((l) => l.node === focus)
  const last = lastIndex(lines, (l) => l.node === focus)
  let start = clamp((first < 0 ? 0 : first) - 2, 0, Math.max(0, lines.length - VIEW_LINES))
  if (last >= start + VIEW_LINES) start = clamp(last - VIEW_LINES + 1, 0, lines.length)

  const view = lines
    .slice(start, start + VIEW_LINES)
    .map((l) => (l.node === focus ? '▸ ' : '  ') + l.text)
    .join('\n')

  return { view, ticker: browseTicker(page, focus) }
}

function browseTicker(page: Page, focus: number): Frame['ticker'] {
  const total = page.nodes.length
  const n = page.nodes[focus]
  const counter = `${focus + 1}/${total}`
  if (!n) return `${counter}  ${trimHost(page.url)}`
  const body = truncate(announce(n), TICKER_CHARS - counter.length - 2)
  return `${counter}  ${body}`
}

/** Full screen-reader announcement for a node. */
function announce(n: A11yNode): string {
  switch (n.role) {
    case 'heading': return `Heading ${n.level ?? ''}: ${n.name}`.replace('  ', ' ')
    case 'link': return `Link: ${n.name}`
    case 'button': return `Button: ${n.name}`
    case 'textbox': return `Field: ${n.name}${n.hint ? ` — ${n.hint}` : ''}`
    case 'checkbox': return `${n.hint === 'checked' ? '☑' : '☐'} ${n.name}`
    case 'image': return `Image: ${n.name}`
    case 'region': return `— ${n.name} —`
    case 'separator': return '— divider —'
    default: return n.name
  }
}

function nodeLabel(n: A11yNode): string {
  switch (n.role) {
    case 'heading': return `${'#'.repeat(Math.min(n.level ?? 1, 3))} ${n.name}`
    case 'link': return `» ${n.name}`
    case 'button': return `» ${n.name} [btn]`
    case 'textbox': return `▮ ${n.name}${n.hint ? ` (${n.hint})` : ''}`
    case 'checkbox': return `${n.hint === 'checked' ? '[x]' : '[ ]'} ${n.name}`
    case 'image': return `◺ ${n.name}`
    case 'region': return `‹ ${n.name} ›`
    case 'separator': return '─'.repeat(CHARS_PER_LINE - 4)
    default: return n.name
  }
}

/** A simple list menu (double-tap menu, bookmarks, etc). */
export function renderMenu(title: string, items: string[], index: number, hint = ''): Frame {
  const header = `── ${title} ──`
  const rows = items.map((it, i) => (i === index ? '▸ ' : '  ') + it)
  // Window the list if it's tall.
  let start = clamp(index - Math.floor((VIEW_LINES - 2) / 2), 0, Math.max(0, rows.length - (VIEW_LINES - 1)))
  const visible = rows.slice(start, start + VIEW_LINES - 1)
  return {
    view: [header, ...visible].join('\n'),
    ticker: truncate(hint || items[index] || '', TICKER_CHARS),
  }
}

/** A full-screen message (loading, URL view, errors). */
export function renderMessage(title: string, body: string, ticker: string): Frame {
  const lines = [`── ${title} ──`, '', ...wrap(body, CHARS_PER_LINE)]
  return { view: lines.slice(0, VIEW_LINES).join('\n'), ticker: truncate(ticker, TICKER_CHARS) }
}

// ── text utilities ──────────────────────────────────────────────────────────

export function wrap(text: string, width: number): string[] {
  const words = text.split(/\s+/).filter(Boolean)
  if (words.length === 0) return ['']
  const out: string[] = []
  let line = ''
  for (let word of words) {
    while (word.length > width) {
      if (line) { out.push(line); line = '' }
      out.push(word.slice(0, width))
      word = word.slice(width)
    }
    if (!line) line = word
    else if (line.length + 1 + word.length <= width) line += ' ' + word
    else { out.push(line); line = word }
  }
  if (line) out.push(line)
  return out
}

function truncate(s: string, max: number): string {
  return s.length > max ? s.slice(0, max - 1) + '…' : s
}

function trimHost(url: string): string {
  try { return new URL(url).host } catch { return url }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

function lastIndex<T>(arr: T[], pred: (x: T) => boolean): number {
  for (let i = arr.length - 1; i >= 0; i--) if (pred(arr[i])) return i
  return -1
}
