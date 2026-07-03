// Thin wrapper over the Even Hub SDK bridge. Owns the two-container G2 layout
// (web view on top, one-line accessibility ticker beneath it), pushes flicker-
// free text updates, and normalizes raw SDK events into simple Gestures.

import {
  waitForEvenAppBridge,
  CreateStartUpPageContainer,
  TextContainerProperty,
  TextContainerUpgrade,
  OsEventTypeList,
  type EvenAppBridge,
  type EvenHubEvent,
} from '@evenrealities/even_hub_sdk'
import type { Frame, Gesture } from './types'

const VIEW_ID = 1
const VIEW_NAME = 'view'
const TICKER_ID = 2
const TICKER_NAME = 'ticker'

// 576 x 288 display. Reserve the bottom strip for the ticker.
const VIEW = { x: 0, y: 0, w: 576, h: 232 }
const TICKER = { x: 0, y: 236, w: 576, h: 52 }

const VIEW_MAX = 1900 // stay under the 2000-char textContainerUpgrade cap
const SCROLL_COOLDOWN_MS = 260

export class Glasses {
  private bridge: EvenAppBridge | null = null
  private onGesture: (g: Gesture) => void = () => {}
  private lastScroll = 0
  connected = false

  /** Wait (briefly) for the Even App bridge. Returns false in phone-only dev. */
  async connect(onGesture: (g: Gesture) => void, initial: Frame, timeoutMs = 2500): Promise<boolean> {
    this.onGesture = onGesture
    const bridge = await withTimeout(waitForEvenAppBridge(), timeoutMs)
    if (!bridge) return false
    this.bridge = bridge
    bridge.onEvenHubEvent((e) => this.handle(e))
    await this.start(initial)
    this.connected = true
    return true
  }

  private async start(frame: Frame): Promise<void> {
    if (!this.bridge) return
    await this.bridge.createStartUpPageContainer(
      new CreateStartUpPageContainer({
        containerTotalNum: 2,
        textObject: [
          new TextContainerProperty({
            containerID: VIEW_ID, containerName: VIEW_NAME,
            content: clamp(frame.view, VIEW_MAX),
            xPosition: VIEW.x, yPosition: VIEW.y, width: VIEW.w, height: VIEW.h,
            borderWidth: 0, paddingLength: 6,
            isEventCapture: 1, // exactly one container must capture input
          }),
          new TextContainerProperty({
            containerID: TICKER_ID, containerName: TICKER_NAME,
            content: clamp(frame.ticker, 200),
            xPosition: TICKER.x, yPosition: TICKER.y, width: TICKER.w, height: TICKER.h,
            borderWidth: 1, borderColor: 6, paddingLength: 6,
            isEventCapture: 0,
          }),
        ],
      }),
    )
  }

  /** Flicker-free update of both containers. */
  async render(frame: Frame): Promise<void> {
    if (!this.bridge) return
    await this.bridge.textContainerUpgrade(
      new TextContainerUpgrade({ containerID: VIEW_ID, containerName: VIEW_NAME, content: clamp(frame.view, VIEW_MAX) }),
    )
    await this.bridge.textContainerUpgrade(
      new TextContainerUpgrade({ containerID: TICKER_ID, containerName: TICKER_NAME, content: clamp(frame.ticker, 200) }),
    )
  }

  async exit(): Promise<void> {
    try { await this.bridge?.shutDownPageContainer(0) } catch { /* ignore */ }
  }

  private handle(e: EvenHubEvent): void {
    const type = e.textEvent?.eventType ?? e.sysEvent?.eventType ?? e.listEvent?.eventType
    switch (type) {
      case OsEventTypeList.CLICK_EVENT:
      case undefined: // SDK normalizes CLICK (0) to undefined
        this.onGesture('tap'); break
      case OsEventTypeList.DOUBLE_CLICK_EVENT:
        this.onGesture('doubleTap'); break
      case OsEventTypeList.SCROLL_TOP_EVENT:
        if (this.throttleScroll()) this.onGesture('scrollUp'); break
      case OsEventTypeList.SCROLL_BOTTOM_EVENT:
        if (this.throttleScroll()) this.onGesture('scrollDown'); break
      case OsEventTypeList.FOREGROUND_ENTER_EVENT:
        this.onGesture('foreground'); break
      case OsEventTypeList.FOREGROUND_EXIT_EVENT:
      case OsEventTypeList.ABNORMAL_EXIT_EVENT:
      case OsEventTypeList.SYSTEM_EXIT_EVENT:
        this.onGesture('exit'); break
      default: break
    }
  }

  private throttleScroll(): boolean {
    const now = performance.now()
    if (now - this.lastScroll < SCROLL_COOLDOWN_MS) return false
    this.lastScroll = now
    return true
  }
}

function clamp(s: string, max: number): string {
  return s.length > max ? s.slice(0, max - 1) + '…' : s
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    let done = false
    const t = setTimeout(() => { if (!done) { done = true; resolve(null) } }, ms)
    p.then((v) => { if (!done) { done = true; clearTimeout(t); resolve(v) } })
     .catch(() => { if (!done) { done = true; clearTimeout(t); resolve(null) } })
  })
}
