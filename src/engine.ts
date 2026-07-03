// The browsing engine. Runs entirely on the phone (inside the Even App
// WebView). It fetches a page's HTML — falling back through CORS proxies when
// a site blocks cross-origin reads — then loads that HTML into an offscreen
// sandboxed <iframe> so the page's OWN JavaScript actually executes. We then
// read the resulting live DOM to build the accessibility reading order, and a
// tap re-targets the live element so real event listeners fire.

import { buildTree, resolveUrl } from './a11y'
import type { A11yNode, Page } from './types'

const PROXIES: Array<(u: string) => string> = [
  (u) => u, // direct first
  (u) => `https://corsproxy.io/?url=${encodeURIComponent(u)}`,
  (u) => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}`,
]

export interface EngineOptions {
  /** Execute the page's inline scripts in the sandbox frame (default true). */
  runScripts: boolean
}

export class Engine {
  private frame: HTMLIFrameElement
  private refs: Element[] = []
  private history: string[] = []
  private forward: string[] = []
  page: Page | null = null
  options: EngineOptions = { runScripts: true }

  constructor(frame: HTMLIFrameElement) {
    this.frame = frame
  }

  get canGoBack(): boolean {
    return this.history.length > 1
  }

  /** Turn a raw address-bar string into a real URL (or a web search). */
  static normalizeInput(raw: string): string {
    const s = raw.trim()
    if (!s) return ''
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return s
    if (/^[a-z]+:/i.test(s)) return s // mailto:, tel:, about:
    const looksLikeHost = /^[^\s]+\.[^\s]{2,}(\/.*)?$/.test(s) && !s.includes(' ')
    if (looksLikeHost) return `https://${s}`
    return `https://duckduckgo.com/html/?q=${encodeURIComponent(s)}`
  }

  async navigate(url: string, opts: { record?: boolean } = {}): Promise<Page> {
    const record = opts.record ?? true
    const page = await this.load(url)
    if (record) {
      if (this.history[this.history.length - 1] !== page.url) this.history.push(page.url)
      this.forward = []
    }
    return page
  }

  async reload(): Promise<Page | null> {
    if (!this.page) return null
    return this.load(this.page.url)
  }

  async back(): Promise<Page | null> {
    if (!this.canGoBack) return null
    const current = this.history.pop()!
    this.forward.push(current)
    const prev = this.history[this.history.length - 1]
    return this.load(prev)
  }

  private async load(url: string): Promise<Page> {
    const { html, finalUrl } = await fetchHtml(url)
    await this.render(html, finalUrl)
    const page = this.scan(finalUrl)
    this.page = page
    return page
  }

  /** Drop the HTML into the sandbox frame and wait for its scripts to run. */
  private render(html: string, baseUrl: string): Promise<void> {
    const doc = withBase(html, baseUrl, this.options.runScripts)
    return new Promise((resolve) => {
      let settled = false
      const done = () => {
        if (settled) return
        settled = true
        // Give DOMContentLoaded handlers a beat to populate the DOM.
        setTimeout(resolve, this.options.runScripts ? 120 : 0)
      }
      this.frame.onload = done
      this.frame.srcdoc = doc
      // Fallback in case onload never fires (some srcdoc edge cases).
      setTimeout(done, 4000)
    })
  }

  /** Read the live frame DOM into an accessibility tree. */
  private scan(url: string): Page {
    this.refs = []
    const doc = this.doc
    if (!doc) return { url, title: url, nodes: [{ role: 'text', name: 'Unable to read page content.', action: 'none' }] }
    const nodes = buildTree(doc, {
      baseUrl: url,
      register: (el) => this.refs.push(el) - 1,
    })
    const title = (doc.title || '').trim() || hostOf(url)
    return { url, title, nodes: nodes.length ? nodes : [{ role: 'text', name: '(empty page)', action: 'none' }] }
  }

  /** Re-read the current frame DOM (after JS mutated it) without re-fetching. */
  rescan(): Page | null {
    if (!this.page) return null
    const page = this.scan(this.page.url)
    this.page = page
    return page
  }

  private get doc(): Document | null {
    try {
      return this.frame.contentDocument
    } catch {
      return null
    }
  }

  /** Activate a node's live element so its real click/submit handlers fire. */
  activate(node: A11yNode): void {
    const el = node.ref != null ? this.refs[node.ref] : undefined
    if (!el) return
    if (typeof (el as HTMLElement).click === 'function') {
      try { (el as HTMLElement).click() } catch { /* ignore */ }
    }
    // Also honor an inline onclick attribute in case listeners weren't bound.
    const onclick = el.getAttribute('onclick')
    if (onclick) this.evalInFrame(onclick, el)
  }

  /** Submit the form owning a node, following a GET form as a navigation. */
  submitTarget(node: A11yNode): string | null {
    const el = node.ref != null ? this.refs[node.ref] : undefined
    const form = el?.closest('form') as HTMLFormElement | null
    if (!form) { if (el) this.activate(node); return null }
    const method = (form.getAttribute('method') || 'get').toLowerCase()
    const action = resolveUrl(form.getAttribute('action') || this.page?.url || '', this.page?.url || '')
    if (method !== 'get') {
      // Let the page handle non-GET submits itself (its JS may intercept).
      try { form.requestSubmit?.() ?? form.submit() } catch { /* ignore */ }
      return null
    }
    const params = new URLSearchParams()
    for (const field of Array.from(form.elements) as HTMLInputElement[]) {
      if (!field.name || field.disabled) continue
      if ((field.type === 'checkbox' || field.type === 'radio') && !field.checked) continue
      if (field.value != null) params.append(field.name, field.value)
    }
    const q = params.toString()
    return q ? `${action}${action.includes('?') ? '&' : '?'}${q}` : action
  }

  /** Set a form field's value (from the phone keyboard). */
  setFieldValue(node: A11yNode, value: string): void {
    const el = node.ref != null ? this.refs[node.ref] : undefined
    if (!el) return
    const input = el as HTMLInputElement
    input.value = value
    input.dispatchEvent?.(new Event('input', { bubbles: true }))
    input.dispatchEvent?.(new Event('change', { bubbles: true }))
  }

  /** Run arbitrary JS against the live page — the "run JS phone-side" feature. */
  evalJs(code: string): string {
    return this.evalInFrame(code, null)
  }

  private evalInFrame(code: string, thisArg: Element | null): string {
    const win = this.frame.contentWindow as (Window & { eval: (c: string) => unknown }) | null
    if (!win) return 'no frame'
    try {
      const result = thisArg
        ? new (win as unknown as { Function: FunctionConstructor }).Function('event', code).call(thisArg, {})
        : win.eval(code)
      return stringify(result)
    } catch (err) {
      return `Error: ${(err as Error).message}`
    }
  }
}

// ── fetching ──────────────────────────────────────────────────────────────

async function fetchHtml(url: string): Promise<{ html: string; finalUrl: string }> {
  let lastErr: unknown
  for (const proxy of PROXIES) {
    try {
      const res = await fetch(proxy(url), { redirect: 'follow', headers: { Accept: 'text/html,*/*' } })
      if (!res.ok) { lastErr = new Error(`HTTP ${res.status}`); continue }
      const html = await res.text()
      if (!html.trim()) { lastErr = new Error('empty'); continue }
      // res.url is the proxy URL; keep the requested URL as the logical base.
      return { html, finalUrl: url }
    } catch (err) {
      lastErr = err
    }
  }
  const message = lastErr instanceof Error ? lastErr.message : String(lastErr)
  return {
    html: `<title>Can't load page</title><body><h1>Couldn't load page</h1><p>${escapeHtml(url)}</p><p>${escapeHtml(message)}</p></body>`,
    finalUrl: url,
  }
}

// ── html helpers ────────────────────────────────────────────────────────────

/** Inject <base> so the page resolves resources, and optionally strip scripts. */
function withBase(html: string, baseUrl: string, runScripts: boolean): string {
  let out = html
  if (!runScripts) out = out.replace(/<script[\s\S]*?<\/script>/gi, '')
  const baseTag = `<base href="${escapeAttr(baseUrl)}">`
  if (/<head[^>]*>/i.test(out)) {
    return out.replace(/<head[^>]*>/i, (m) => `${m}${baseTag}`)
  }
  if (/<html[^>]*>/i.test(out)) {
    return out.replace(/<html[^>]*>/i, (m) => `${m}<head>${baseTag}</head>`)
  }
  return `${baseTag}${out}`
}

function hostOf(url: string): string {
  try { return new URL(url).host } catch { return url }
}

function stringify(v: unknown): string {
  if (v === undefined) return 'undefined'
  if (v === null) return 'null'
  if (typeof v === 'string') return v
  try { return JSON.stringify(v) ?? String(v) } catch { return String(v) }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!))
}
function escapeAttr(s: string): string {
  return s.replace(/"/g, '&quot;')
}
