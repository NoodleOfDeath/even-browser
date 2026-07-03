// Shared types for the Even Browser plugin.

/** A single readable/actionable unit in the accessibility reading order. */
export interface A11yNode {
  /** Screen-reader style role: heading, link, button, text, image, textbox, region, separator, list. */
  role: A11yRole
  /** The accessible name / spoken text for this node. */
  name: string
  /** Heading level 1-6, when role === 'heading'. */
  level?: number
  /** Absolute, resolved URL for links. */
  href?: string
  /** What a single tap does on this node. */
  action: NodeAction
  /** Index of the live DOM element backing this node (into Browser's element table). */
  ref?: number
  /** Extra hint shown after the name (input type, form field name, etc). */
  hint?: string
}

export type A11yRole =
  | 'heading'
  | 'link'
  | 'button'
  | 'textbox'
  | 'checkbox'
  | 'image'
  | 'text'
  | 'region'
  | 'separator'
  | 'list'
  | 'listitem'

export type NodeAction = 'navigate' | 'activate' | 'edit' | 'submit' | 'none'

/** A fully parsed page ready for reading. */
export interface Page {
  url: string
  title: string
  nodes: A11yNode[]
}

/** Normalized glasses gesture, decoupled from raw SDK event shapes. */
export type Gesture = 'tap' | 'doubleTap' | 'scrollUp' | 'scrollDown' | 'exit' | 'foreground'

/** What the renderer needs to paint the two-container G2 layout. */
export interface Frame {
  /** Multi-line body for the top "web view" container. */
  view: string
  /** Single-line accessibility ticker under the web view. */
  ticker: string
}
