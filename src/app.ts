// The state machine. Translates gestures (from glasses or the phone) into
// engine actions, then paints the result to both the glasses and the phone
// mirror. Three modes: browse (read/navigate), menu (double-tap menu), and
// message (transient full-screen text like loading / view-URL / errors).

import { Engine } from './engine'
import { Glasses } from './glasses'
import { Phone } from './phone'
import { renderBrowse, renderMenu, renderMessage } from './render'
import type { A11yNode, Frame, Gesture } from './types'

const HOME = 'https://text.npr.org/'

type Mode = 'browse' | 'menu' | 'message'

interface MenuItem { label: string; run: () => void | Promise<void> }

export class App {
  private mode: Mode = 'message'
  private focus = 0
  private menuIndex = 0
  private menu: MenuItem[] = []
  private message: Frame = renderMessage('Even Browser', 'Loading…', 'starting up')
  private busy = false

  constructor(
    private engine: Engine,
    private glasses: Glasses,
    private phone: Phone,
  ) {}

  async start(): Promise<void> {
    this.phone.bind({
      onGo: (url) => void this.go(Engine.normalizeInput(url)),
      onBack: () => void this.doBack(),
      onReload: () => void this.reload(),
      onMenu: () => this.openMenu(),
      onEvalJs: (code) => this.engine.evalJs(code),
    })

    const connected = await this.glasses.connect((g) => void this.onGesture(g), this.message)
    this.phone.setStatus(connected
      ? 'Glasses <b>connected</b> · scroll = move · tap = click · double-tap = menu'
      : 'Phone-only mode (no glasses bridge). The mirror below shows the G2 view.')

    await this.go(HOME)
  }

  // ── gesture handling ──────────────────────────────────────────────────────

  private async onGesture(g: Gesture): Promise<void> {
    if (g === 'foreground') { this.paint(); return }
    if (g === 'exit') { await this.glasses.exit(); return }
    if (this.busy) return

    if (this.mode === 'menu') return this.menuGesture(g)
    if (this.mode === 'message') {
      // Any tap dismisses a message screen back to reading.
      if (g === 'tap' || g === 'doubleTap') this.toBrowse()
      return
    }
    // browse
    switch (g) {
      case 'scrollUp': this.moveFocus(-1); break
      case 'scrollDown': this.moveFocus(+1); break
      case 'tap': await this.activate(); break
      case 'doubleTap': this.openMenu(); break
    }
  }

  private menuGesture(g: Gesture): void {
    switch (g) {
      case 'scrollUp': this.menuIndex = wrapIndex(this.menuIndex - 1, this.menu.length); this.paint(); break
      case 'scrollDown': this.menuIndex = wrapIndex(this.menuIndex + 1, this.menu.length); this.paint(); break
      case 'tap': void this.menu[this.menuIndex]?.run(); break
      case 'doubleTap': this.toBrowse(); break
    }
  }

  // ── browse actions ────────────────────────────────────────────────────────

  private moveFocus(dir: number): void {
    const nodes = this.engine.page?.nodes ?? []
    let i = this.focus
    for (let step = 0; step < nodes.length; step++) {
      i += dir
      if (i < 0 || i >= nodes.length) { i = clamp(i, 0, nodes.length - 1); break }
      if (nodes[i].role !== 'separator') break // land on real content
    }
    this.focus = clamp(i, 0, Math.max(0, nodes.length - 1))
    this.paint()
  }

  private async activate(): Promise<void> {
    const node = this.engine.page?.nodes[this.focus]
    if (!node) return
    switch (node.action) {
      case 'navigate':
        if (node.href) await this.go(node.href)
        break
      case 'edit':
        this.editField(node)
        break
      case 'submit': {
        const url = this.engine.submitTarget(node)
        if (url) await this.go(url)
        else await this.afterInteraction('submitted')
        break
      }
      case 'activate':
        this.engine.activate(node)
        await this.afterInteraction('activated')
        break
      default:
        this.flashTicker('not actionable')
    }
  }

  private editField(node: A11yNode): void {
    const value = this.phone.promptText(`Edit "${node.name}"`, '')
    if (value == null) return
    this.engine.setFieldValue(node, value)
    const updated = this.engine.rescan()
    if (updated) this.phone.log(`typed into ${node.name}`)
    this.paint()
  }

  /** After a JS-driven click, the DOM may have changed — re-read it. */
  private async afterInteraction(what: string): Promise<void> {
    await delay(150)
    const page = this.engine.rescan()
    if (page) {
      this.focus = clamp(this.focus, 0, Math.max(0, page.nodes.length - 1))
      this.phone.log(`${what}: ${page.nodes.length} elements`)
    }
    this.toBrowse()
  }

  // ── navigation ────────────────────────────────────────────────────────────

  private async go(url: string): Promise<void> {
    if (!url) return
    this.busy = true
    this.showMessage('Loading', url, 'fetching page…')
    this.phone.log(`→ ${url}`)
    try {
      const page = await this.engine.navigate(url)
      this.focus = firstMeaningful(page.nodes)
      this.phone.setAddress(page.url)
      this.phone.log(`✓ ${page.title} (${page.nodes.length} elements)`)
      this.toBrowse()
    } catch (err) {
      this.showMessage('Error', String((err as Error).message ?? err), 'double-tap to go back')
    } finally {
      this.busy = false
    }
  }

  private async reload(): Promise<void> {
    this.busy = true
    this.showMessage('Reloading', this.engine.page?.url ?? '', 'please wait…')
    try {
      const page = await this.engine.reload()
      if (page) this.focus = clamp(this.focus, 0, page.nodes.length - 1)
      this.toBrowse()
    } finally { this.busy = false }
  }

  private async doBack(): Promise<void> {
    if (!this.engine.canGoBack) { this.flashTicker('no history'); return }
    this.busy = true
    this.showMessage('Back', '', 'going back…')
    try {
      const page = await this.engine.back()
      if (page) { this.focus = firstMeaningful(page.nodes); this.phone.setAddress(page.url) }
      this.toBrowse()
    } finally { this.busy = false }
  }

  // ── menu ──────────────────────────────────────────────────────────────────

  private openMenu(): void {
    const jsOn = this.engine.options.runScripts
    this.menu = [
      { label: 'View URL', run: () => this.viewUrl() },
      { label: 'Change URL…', run: () => this.changeUrl() },
      { label: 'Reload', run: () => void this.reload() },
      { label: `Back${this.engine.canGoBack ? '' : ' (none)'}`, run: () => void this.doBack() },
      { label: 'Home', run: () => void this.go(HOME) },
      { label: `Run JS: ${jsOn ? 'ON' : 'OFF'}`, run: () => void this.toggleJs() },
      { label: 'Exit plugin', run: () => void this.glasses.exit() },
    ]
    this.menuIndex = 0
    this.mode = 'menu'
    this.paint()
  }

  private viewUrl(): void {
    this.showMessage('Current URL', this.engine.page?.url ?? '(none)', 'tap to close')
  }

  private changeUrl(): void {
    this.phone.focusAddress(this.engine.page?.url ?? '')
    this.showMessage('Change URL', 'Type the new address on your phone, then press Go.', 'waiting for phone…')
  }

  private async toggleJs(): Promise<void> {
    this.engine.options.runScripts = !this.engine.options.runScripts
    this.phone.log(`Run JS = ${this.engine.options.runScripts}`)
    await this.reload()
  }

  // ── rendering ─────────────────────────────────────────────────────────────

  private toBrowse(): void {
    this.mode = 'browse'
    this.paint()
  }

  private showMessage(title: string, body: string, ticker: string): void {
    this.message = renderMessage(title, body, ticker)
    this.mode = 'message'
    this.paint()
  }

  private flashTicker(text: string): void {
    const frame = this.currentFrame()
    this.push({ view: frame.view, ticker: text })
  }

  private paint(): void {
    this.push(this.currentFrame())
  }

  private currentFrame(): Frame {
    if (this.mode === 'menu') {
      return renderMenu('Menu', this.menu.map((m) => m.label), this.menuIndex, this.menu[this.menuIndex]?.label)
    }
    if (this.mode === 'message') return this.message
    const page = this.engine.page
    if (!page) return this.message
    return renderBrowse(page, this.focus)
  }

  private push(frame: Frame): void {
    this.phone.mirror(frame)
    void this.glasses.render(frame)
  }
}

// ── helpers ───────────────────────────────────────────────────────────────

function firstMeaningful(nodes: A11yNode[]): number {
  const i = nodes.findIndex((n) => n.role === 'heading' || n.role === 'link' || n.role === 'text')
  return i < 0 ? 0 : i
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

function wrapIndex(i: number, len: number): number {
  if (len === 0) return 0
  return ((i % len) + len) % len
}

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}
