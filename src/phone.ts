// The phone-side UI shown inside the Even App WebView. It's the keyboard for a
// keyboardless device: URL entry, quick links, a live mirror of the glasses
// display, and a JS console. Every action here has a glasses-gesture twin.

import type { Frame } from './types'

export interface PhoneHandlers {
  onGo(url: string): void
  onBack(): void
  onReload(): void
  onMenu(): void
  onEvalJs(code: string): string
}

export class Phone {
  private view = el<HTMLDivElement>('mirrorView')
  private ticker = el<HTMLDivElement>('mirrorTicker')
  private status = el<HTMLDivElement>('status')
  private urlInput = el<HTMLInputElement>('url')
  private logBox = el<HTMLDivElement>('log')

  bind(h: PhoneHandlers): void {
    el<HTMLFormElement>('addrForm').addEventListener('submit', (e) => {
      e.preventDefault()
      const v = this.urlInput.value.trim()
      if (v) h.onGo(v)
      this.urlInput.blur()
    })
    el('back').addEventListener('click', () => h.onBack())
    el('reload').addEventListener('click', () => h.onReload())
    el('menuBtn').addEventListener('click', () => h.onMenu())
    for (const b of document.querySelectorAll<HTMLElement>('[data-url]')) {
      b.addEventListener('click', () => h.onGo(b.dataset.url!))
    }
    el<HTMLFormElement>('jsForm').addEventListener('submit', (e) => {
      e.preventDefault()
      const code = el<HTMLInputElement>('jsInput').value
      el<HTMLPreElement>('jsOut').textContent = h.onEvalJs(code)
    })
  }

  /** Mirror the exact glasses frame on the phone. */
  mirror(frame: Frame): void {
    this.view.textContent = frame.view || '—'
    this.ticker.textContent = frame.ticker || ' '
  }

  setStatus(text: string): void {
    this.status.innerHTML = text
  }

  setAddress(url: string): void {
    // Don't stomp what the user is typing.
    if (document.activeElement !== this.urlInput) this.urlInput.value = url
  }

  log(line: string): void {
    const row = document.createElement('div')
    row.textContent = line
    this.logBox.prepend(row)
    while (this.logBox.childElementCount > 40) this.logBox.lastElementChild?.remove()
  }

  /** Blocking text prompt — the phone keyboard for editing fields / URLs. */
  promptText(label: string, initial = ''): string | null {
    return window.prompt(label, initial)
  }

  /** Focus the address bar so the phone keyboard pops for a new URL. */
  focusAddress(initial?: string): void {
    if (initial != null) this.urlInput.value = initial
    this.urlInput.focus()
    this.urlInput.select()
  }
}

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id)
  if (!node) throw new Error(`missing #${id}`)
  return node as T
}
