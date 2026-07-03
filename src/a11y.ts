// Walks a live DOM into a linear list of accessibility nodes, in reading
// order — the same mental model a screen reader uses. Interactive elements
// become their own actionable nodes; runs of prose collapse into text nodes.

import type { A11yNode } from './types'

const BLOCK = new Set([
  'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DD', 'DIV', 'DL', 'DT',
  'FIELDSET', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2', 'H3',
  'H4', 'H5', 'H6', 'HEADER', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE',
  'SECTION', 'TABLE', 'TBODY', 'TD', 'TH', 'THEAD', 'TR', 'UL', 'CAPTION',
])
const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'SVG', 'PATH', 'IFRAME', 'CANVAS'])
const LANDMARK: Record<string, string> = {
  NAV: 'navigation', MAIN: 'main', HEADER: 'banner', FOOTER: 'footer',
  ASIDE: 'complementary', FORM: 'form', SECTION: 'section',
}

/** Options passed through from the engine (needed to resolve relative URLs). */
export interface WalkContext {
  baseUrl: string
  /** Registers a live element so a tap can later re-target it; returns a stable ref id. */
  register(el: Element): number
}

export function buildTree(doc: Document, ctx: WalkContext): A11yNode[] {
  const out: A11yNode[] = []
  const root = doc.body ?? doc.documentElement
  if (root) walk(root, out, ctx, { buf: '' })
  // Drop leading/trailing empties and collapse consecutive separators.
  return prune(out)
}

interface Buffer { buf: string }

function walk(el: Element, out: A11yNode[], ctx: WalkContext, state: Buffer): void {
  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === 3 /* TEXT */) {
      state.buf += child.textContent ?? ''
      continue
    }
    if (child.nodeType !== 1 /* ELEMENT */) continue
    const node = child as Element
    const tag = node.tagName.toUpperCase()

    if (SKIP.has(tag) || isHidden(node)) continue

    // Interactive elements terminate the current text run and stand alone.
    const interactive = classifyInteractive(node, ctx)
    if (interactive) {
      flush(out, state)
      out.push(interactive)
      continue
    }

    if (/^H[1-6]$/.test(tag)) {
      flush(out, state)
      const name = clean(node.textContent ?? '')
      if (name) out.push({ role: 'heading', name, level: Number(tag[1]), action: 'none' })
      continue
    }

    if (tag === 'IMG') {
      const alt = clean(node.getAttribute('alt') ?? '')
      if (alt) { flush(out, state); out.push({ role: 'image', name: alt, action: 'none' }) }
      continue
    }

    if (tag === 'BR') { flush(out, state); continue }
    if (tag === 'HR') { flush(out, state); out.push({ role: 'separator', name: '', action: 'none' }); continue }

    if (BLOCK.has(tag)) {
      flush(out, state)
      const landmark = LANDMARK[tag]
      const ariaLabel = clean(node.getAttribute('aria-label') ?? '')
      if (landmark && (ariaLabel || tag === 'NAV' || tag === 'MAIN')) {
        out.push({ role: 'region', name: ariaLabel || landmark, action: 'none' })
      }
      walk(node, out, ctx, state)
      flush(out, state)
      continue
    }

    // Inline element with no block/interactive descendants: fold its text in.
    if (!hasStructuralDescendant(node)) {
      state.buf += node.textContent ?? ''
    } else {
      walk(node, out, ctx, state)
    }
  }
}

function classifyInteractive(el: Element, ctx: WalkContext): A11yNode | null {
  const tag = el.tagName.toUpperCase()
  const role = (el.getAttribute('role') ?? '').toLowerCase()

  // Links.
  const href = el.getAttribute('href')
  if ((tag === 'A' && href) || role === 'link') {
    const abs = href ? resolveUrl(href, ctx.baseUrl) : ''
    const name = accessibleName(el) || abs
    const isJs = !abs || abs.startsWith('javascript:') || href === '#' || href?.startsWith('#')
    return {
      role: 'link', name: name || '(link)',
      href: isJs ? undefined : abs,
      action: isJs ? 'activate' : 'navigate',
      ref: ctx.register(el),
    }
  }

  if (tag === 'BUTTON' || role === 'button' ||
      (tag === 'INPUT' && /^(button|submit|reset|image)$/i.test(el.getAttribute('type') ?? ''))) {
    const submit = (tag === 'BUTTON' && (el.getAttribute('type') ?? 'submit') === 'submit') ||
      /^(submit|image)$/i.test(el.getAttribute('type') ?? '')
    return {
      role: 'button',
      name: accessibleName(el) || (el.getAttribute('value') ?? '') || '(button)',
      action: submit ? 'submit' : 'activate',
      ref: ctx.register(el),
    }
  }

  if (tag === 'TEXTAREA' ||
      (tag === 'INPUT' && /^(text|search|url|email|tel|password|number|)$/i.test(el.getAttribute('type') ?? ''))) {
    const input = el as HTMLInputElement
    return {
      role: 'textbox',
      name: accessibleName(el) || input.placeholder || 'text field',
      hint: input.value ? `“${clean(input.value).slice(0, 40)}”` : 'empty',
      action: 'edit',
      ref: ctx.register(el),
    }
  }

  if (tag === 'INPUT' && /^(checkbox|radio)$/i.test(el.getAttribute('type') ?? '')) {
    const input = el as HTMLInputElement
    return {
      role: 'checkbox',
      name: accessibleName(el) || (el.getAttribute('value') ?? 'option'),
      hint: input.checked ? 'checked' : 'unchecked',
      action: 'activate',
      ref: ctx.register(el),
    }
  }

  if (tag === 'SELECT') {
    const sel = el as HTMLSelectElement
    return {
      role: 'button', name: accessibleName(el) || 'menu',
      hint: sel.selectedOptions?.[0]?.textContent?.trim() || undefined,
      action: 'activate', ref: ctx.register(el),
    }
  }

  return null
}

/** aria-label / aria-labelledby / title / alt / text content, in priority order. */
function accessibleName(el: Element): string {
  const aria = el.getAttribute('aria-label')
  if (aria) return clean(aria)
  const labelledby = el.getAttribute('aria-labelledby')
  if (labelledby) {
    const doc = el.ownerDocument
    const text = labelledby.split(/\s+/).map((id) => doc?.getElementById(id)?.textContent ?? '').join(' ')
    if (clean(text)) return clean(text)
  }
  const title = el.getAttribute('title')
  const text = clean(el.textContent ?? '')
  if (text) return text
  if (title) return clean(title)
  const img = el.querySelector?.('img[alt]')
  if (img) return clean(img.getAttribute('alt') ?? '')
  return ''
}

function hasStructuralDescendant(el: Element): boolean {
  return !!el.querySelector?.(
    'a[href],button,input,select,textarea,[role=link],[role=button],p,div,li,ul,ol,table,section,article,h1,h2,h3,h4,h5,h6,br,img,hr',
  )
}

function isHidden(el: Element): boolean {
  if (el.getAttribute('hidden') !== null) return true
  if (el.getAttribute('aria-hidden') === 'true') return true
  const style = el.getAttribute('style') ?? ''
  if (/display\s*:\s*none/i.test(style) || /visibility\s*:\s*hidden/i.test(style)) return true
  // Only trust a computed style when the element is actually in a rendered doc.
  const win = el.ownerDocument?.defaultView
  if (win && el.isConnected) {
    try {
      const cs = win.getComputedStyle(el as HTMLElement)
      if (cs.display === 'none' || cs.visibility === 'hidden') return true
    } catch { /* detached / cross-origin — ignore */ }
  }
  return false
}

function flush(out: A11yNode[], state: Buffer): void {
  const text = clean(state.buf)
  state.buf = ''
  if (text) out.push({ role: 'text', name: text, action: 'none' })
}

function prune(nodes: A11yNode[]): A11yNode[] {
  const res: A11yNode[] = []
  for (const n of nodes) {
    if (n.role === 'separator' && (res.length === 0 || res[res.length - 1].role === 'separator')) continue
    if (n.role === 'text' && !n.name) continue
    res.push(n)
  }
  while (res.length && res[res.length - 1].role === 'separator') res.pop()
  return res
}

export function clean(s: string): string {
  return s.replace(/\s+/g, ' ').trim()
}

export function resolveUrl(href: string, base: string): string {
  try {
    return new URL(href, base).toString()
  } catch {
    return href
  }
}
