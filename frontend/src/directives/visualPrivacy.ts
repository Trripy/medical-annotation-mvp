import { watch, type Directive, type WatchStopHandle } from 'vue'

import { usePrivacyStore } from '../stores/privacy.ts'
import { createVisualPrivacyController, type VisualPrivacyKind } from '../utils/visualPrivacy.ts'

type PrivacyBinding = {
  stop: WatchStopHandle
  sync: (kind: VisualPrivacyKind) => void
}
const bindings = new WeakMap<HTMLElement, PrivacyBinding>()

export const visualPrivacy: Directive<HTMLElement, VisualPrivacyKind> = {
  beforeMount(element, binding) {
    const privacy = usePrivacyStore()
    const apply = createVisualPrivacyController(element)
    let kind = binding.value
    const hiddenLabel = () => binding.instance?.$t('privacy.visual.hidden') ?? '[hidden]'
    const sync = (nextKind: VisualPrivacyKind) => {
      kind = nextKind
      apply(privacy.visualPrivacyEnabled, kind, hiddenLabel())
    }
    const stop = watch(
      () => [privacy.visualPrivacyEnabled, hiddenLabel()],
      () => sync(kind),
      { immediate: true, flush: 'sync' },
    )
    bindings.set(element, { stop, sync })
  },
  updated(element, binding) {
    bindings.get(element)?.sync(binding.value)
  },
  unmounted(element) {
    bindings.get(element)?.stop()
    bindings.delete(element)
  },
}
