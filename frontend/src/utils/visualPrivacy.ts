export type VisualPrivacyKind = 'name' | 'media'

const classes: Record<VisualPrivacyKind, string> = {
  name: 'visual-privacy-name',
  media: 'visual-privacy-media',
}
const sensitiveAttributes = ['title', 'alt', 'aria-label'] as const
type AttributeSnapshot = { original: string; masked: string | null }

// Only DOM presentation is changed. Never write to inputs, URLs or source models.
export function createVisualPrivacyController(element: HTMLElement) {
  const snapshots = new Map<Element, Map<string, AttributeSnapshot>>()

  return (enabled: boolean, kind: VisualPrivacyKind, hiddenLabel: string) => {
    for (const [key, className] of Object.entries(classes)) {
      element.classList.toggle(className, enabled && key === kind)
    }
    const targets = new Set<Element>([
      element,
      ...element.querySelectorAll('[title], [alt], [aria-label]'),
      ...snapshots.keys(),
    ])
    for (const target of targets) {
      const attributes = snapshots.get(target) ?? new Map<string, AttributeSnapshot>()
      for (const name of sensitiveAttributes) {
        const current = target.getAttribute(name)
        const saved = attributes.get(name)
        if (enabled) {
          if (current === null && !saved) continue
          const original = saved && current === saved.masked ? saved.original : current
          if (original === null) {
            attributes.delete(name)
            continue
          }
          const masked = name === 'title' ? null : hiddenLabel
          attributes.set(name, { original, masked })
          if (masked === null) target.removeAttribute(name)
          else target.setAttribute(name, masked)
        } else if (saved) {
          // A Vue update may have supplied a newer attribute before this hook.
          if (current === saved.masked) target.setAttribute(name, saved.original)
          attributes.delete(name)
        }
      }
      if (attributes.size) snapshots.set(target, attributes)
      else snapshots.delete(target)
    }
  }
}
