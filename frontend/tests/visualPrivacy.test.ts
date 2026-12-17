import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'

import { parse } from '@vue/compiler-sfc'
import { createPinia, setActivePinia } from 'pinia'

import { visualPrivacy } from '../src/directives/visualPrivacy.ts'
import { usePrivacyStore, VISUAL_PRIVACY_STORAGE_KEY, RESEARCH_VIDEO_NAME_PRIVACY_STORAGE_KEY } from '../src/stores/privacy.ts'
import { createVisualPrivacyController } from '../src/utils/visualPrivacy.ts'
import enUS from '../src/i18n/locales/en-US.ts'
import zhCN from '../src/i18n/locales/zh-CN.ts'

class DisplayElement {
  attributes = new Map<string, string>()
  classes = new Set<string>()
  children: DisplayElement[] = []
  textContent = 'private-project-name'
  value = 'original-input-value'
  classList = {
    toggle: (name: string, active: boolean) => active ? this.classes.add(name) : this.classes.delete(name),
  }
  getAttribute(name: string) { return this.attributes.get(name) ?? null }
  setAttribute(name: string, value: string) { this.attributes.set(name, value) }
  removeAttribute(name: string) { this.attributes.delete(name) }
  querySelectorAll() { return this.children.flatMap((child) => [child, ...child.querySelectorAll()]) }
  asElement() { return this as unknown as HTMLElement }
}

function source(path: string) {
  return readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
}

function withStorage(callback: (values: Record<string, string>) => void, initial: Record<string, string> = {}, blocked = false) {
  const originalWindow = globalThis.window
  const values = { ...initial }
  Object.defineProperty(globalThis, 'window', {
    value: { localStorage: {
      getItem(key: string) { if (blocked) throw new Error('blocked'); return values[key] ?? null },
      setItem(key: string, value: string) { if (blocked) throw new Error('full'); values[key] = value },
    } },
    configurable: true,
  })
  try { setActivePinia(createPinia()); callback(values) } finally {
    Object.defineProperty(globalThis, 'window', { value: originalWindow, configurable: true })
  }
}

test('visual privacy starts disabled and remembers only a local boolean', () => {
  withStorage((values) => {
    const store = usePrivacyStore()
    assert.equal(store.visualPrivacyEnabled, false)
    store.toggleVisualPrivacy()
    assert.equal(store.visualPrivacyEnabled, true)
    assert.deepEqual(values, { [VISUAL_PRIVACY_STORAGE_KEY]: 'true' })
    store.toggleVisualPrivacy()
    assert.deepEqual(values, { [VISUAL_PRIVACY_STORAGE_KEY]: 'false' })
  })
})

test('saved preference survives a new store without changing video-name preference', () => {
  withStorage((values) => {
    const store = usePrivacyStore()
    assert.equal(store.visualPrivacyEnabled, true)
    assert.equal(store.hideResearchVideoNames, true)
    store.setVisualPrivacy(false)
    assert.equal(values[RESEARCH_VIDEO_NAME_PRIVACY_STORAGE_KEY], 'true')
    setActivePinia(createPinia())
    assert.equal(usePrivacyStore().visualPrivacyEnabled, false)
    assert.equal(usePrivacyStore().hideResearchVideoNames, true)
  }, { [VISUAL_PRIVACY_STORAGE_KEY]: 'true', [RESEARCH_VIDEO_NAME_PRIVACY_STORAGE_KEY]: 'true' })
})

test('malformed stored preferences default to off', () => {
  withStorage(() => assert.equal(usePrivacyStore().visualPrivacyEnabled, false), { [VISUAL_PRIVACY_STORAGE_KEY]: 'patient-name' })
})

test('storage failures do not stop privacy toggles or leave state half-updated', () => {
  withStorage(() => {
    const store = usePrivacyStore()
    assert.equal(store.visualPrivacyEnabled, false)
    store.setVisualPrivacy(true)
    assert.equal(store.visualPrivacyEnabled, true)
    store.setVisualPrivacy(false)
    assert.equal(store.visualPrivacyEnabled, false)
  }, {}, true)
})

test('blocked access to window.localStorage is safe', () => {
  const originalWindow = globalThis.window
  Object.defineProperty(globalThis, 'window', { value: { get localStorage() { throw new Error('denied') } }, configurable: true })
  try {
    setActivePinia(createPinia())
    usePrivacyStore().setVisualPrivacy(true)
    assert.equal(usePrivacyStore().visualPrivacyEnabled, true)
  } finally { Object.defineProperty(globalThis, 'window', { value: originalWindow, configurable: true }) }
})

test('name blur suppresses native hover and accessibility attributes then restores them', () => {
  const el = new DisplayElement()
  el.setAttribute('title', 'sensitive-image.png')
  el.setAttribute('aria-label', 'sensitive-image.png')
  const apply = createVisualPrivacyController(el.asElement())
  apply(true, 'name', 'Redacted')
  assert.equal(el.classes.has('visual-privacy-name'), true)
  assert.equal(el.getAttribute('title'), null)
  assert.equal(el.getAttribute('aria-label'), 'Redacted')
  apply(false, 'name', 'Redacted')
  assert.equal(el.classes.size, 0)
  assert.equal(el.getAttribute('title'), 'sensitive-image.png')
  assert.equal(el.getAttribute('aria-label'), 'sensitive-image.png')
})

test('media blur does not rewrite image URLs, input values, geometry or text', () => {
  const el = new DisplayElement()
  el.setAttribute('src', '/original-image.png')
  el.setAttribute('alt', 'sensitive-image.png')
  el.setAttribute('style', 'width:512px;transform:translate(20px,30px)')
  const apply = createVisualPrivacyController(el.asElement())
  apply(true, 'media', 'Redacted')
  assert.equal(el.classes.has('visual-privacy-media'), true)
  assert.equal(el.getAttribute('alt'), 'Redacted')
  assert.equal(el.getAttribute('src'), '/original-image.png')
  assert.equal(el.getAttribute('style'), 'width:512px;transform:translate(20px,30px)')
  assert.equal(el.value, 'original-input-value')
  assert.equal(el.textContent, 'private-project-name')
  apply(false, 'media', 'Redacted')
  assert.equal(el.getAttribute('alt'), 'sensitive-image.png')
})

test('component input wrappers also suppress descendant hover names without changing values', () => {
  const wrapper = new DisplayElement()
  const child = new DisplayElement()
  child.setAttribute('title', 'original-value')
  wrapper.children.push(child)
  const apply = createVisualPrivacyController(wrapper.asElement())
  apply(true, 'name', 'Redacted')
  assert.equal(child.getAttribute('title'), null)
  assert.equal(child.value, 'original-input-value')
  apply(false, 'name', 'Redacted')
  assert.equal(child.getAttribute('title'), 'original-value')
})

test('changing images while privacy is active restores the latest rather than stale name', () => {
  const el = new DisplayElement()
  el.setAttribute('title', 'first.png')
  const apply = createVisualPrivacyController(el.asElement())
  apply(true, 'name', 'Redacted')
  el.setAttribute('title', 'second.png')
  apply(true, 'name', 'Redacted')
  apply(false, 'name', 'Redacted')
  assert.equal(el.getAttribute('title'), 'second.png')
})

test('repeated updates and language switches never replace the original with a mask', () => {
  const el = new DisplayElement()
  el.setAttribute('alt', 'original.png')
  const apply = createVisualPrivacyController(el.asElement())
  for (let i = 0; i < 5; i++) apply(true, 'media', 'Redacted')
  apply(true, 'media', '已脱敏')
  assert.equal(el.getAttribute('alt'), '已脱敏')
  apply(false, 'media', '已脱敏')
  assert.equal(el.getAttribute('alt'), 'original.png')
})

test('new unmasked Vue attributes are not overwritten when privacy is disabled', () => {
  const el = new DisplayElement()
  el.setAttribute('alt', 'first.png')
  const apply = createVisualPrivacyController(el.asElement())
  apply(true, 'media', 'Redacted')
  el.setAttribute('alt', 'new.png')
  apply(false, 'media', 'Redacted')
  assert.equal(el.getAttribute('alt'), 'new.png')
})

test('the Vue directive reacts immediately, handles newly mounted dialogs, and stops on unmount', () => {
  withStorage(() => {
    const store = usePrivacyStore()
    store.setVisualPrivacy(true)
    const el = new DisplayElement()
    const binding = { value: 'name', instance: { $t: () => 'Redacted' } }
    const mount = visualPrivacy.beforeMount as Function
    const update = visualPrivacy.updated as Function
    const unmount = visualPrivacy.unmounted as Function
    mount(el.asElement(), binding)
    assert.equal(el.classes.has('visual-privacy-name'), true)
    store.setVisualPrivacy(false)
    assert.equal(el.classes.size, 0)
    store.setVisualPrivacy(true)
    el.setAttribute('title', 'new-dialog-name')
    update(el.asElement(), binding)
    assert.equal(el.getAttribute('title'), null)
    unmount(el.asElement())
    store.setVisualPrivacy(false)
    assert.equal(el.classes.has('visual-privacy-name'), true)
  })
})

test('all displayed media in the application opt into the shared presentation directive', () => {
  const files = (folder: string): string[] => readdirSync(new URL(`../src/${folder}`, import.meta.url), { withFileTypes: true })
    .flatMap((entry) => entry.isDirectory() ? files(`${folder}/${entry.name}`) : entry.name.endsWith('.vue') ? [`${folder}/${entry.name}`] : [])
  let count = 0
  for (const file of [...files('views'), ...files('components')]) {
    const template = parse(source(file)).descriptor.template
    if (!template) continue
    const walk = (node: any) => {
      if (node.type === 1 && ['img', 'video'].includes(node.tag)) {
        count++
        assert.ok(node.props.some((p: any) => p.type === 7 && p.name === 'visual-privacy' && p.exp?.content === "'media'"), file)
      }
      for (const child of node.children ?? []) walk(child)
    }
    walk(template.ast)
  }
  assert.ok(count >= 9)
})

test('name coverage includes project cards, task headers, uploads, tracking dialogs and export image lists', () => {
  for (const [file, patterns] of [
    ['views/JobsPage.vue', ['project.name', 'projectTitle', 'job.name', 'image.filename', 'selectedImportJob?.name']],
    ['views/AnnotatePage.vue', ['job?.name', 'image.filename', 'currentImage?.filename', 'result.filename', 'jobLayerOrder.currentJob']],
    ['views/DatasetsPage.vue', ['displayPath(file)', 'lastUpload.name', 'newProjectName', 'form.jobName']],
    ['components/VirtualFrameList.vue', ['frameDisplayName']],
    ['components/ConfiguredExportDialog.vue', ['job.name', 'image.filename']],
  ] as const) {
    const markup = source(file).split('<template>')[1]
    for (const pattern of patterns) {
      assert.ok(markup.includes(pattern), `${file}: ${pattern}`)
    }
    assert.match(markup, /v-visual-privacy="'name'"/)
  }
})

test('display blur leaves annotation overlays and export request generation unchanged', () => {
  const canvas = source('components/AnnotationCanvas.vue')
  assert.match(canvas, /:src="loadedImageUrl"/)
  assert.match(canvas, /:style="imageStyle"/)
  assert.match(canvas, /<svg class="annotation-overlay">/)
  assert.doesNotMatch(canvas, /<svg[^>]*v-visual-privacy/)
  assert.match(source('views/JobsPage.vue'), /buildJobExportPayload/)
  assert.doesNotMatch(source('utils/visualPrivacy.ts'), /fetch\(|\.value\s*=|setAttribute\(['"](?:src|value|style)/)
  assert.doesNotMatch(source('stores/privacy.ts'), /fetch\(|apiUrl|axios/)
})

test('configured exports redact displayed names and thumbnails without masking export configuration', () => {
  const markup = source('components/ConfiguredExportDialog.vue').split('<template>')[1]
  assert.match(markup, /<p v-visual-privacy="'name'"[^>]*>\{\{ job\.name \}\}/)
  assert.match(markup, /<strong v-visual-privacy="'name'" :title="image\.filename"/)
  assert.match(markup, /<el-checkbox v-visual-privacy="'name'"[^>]*:aria-label="image\.filename"/s)
  assert.match(markup, /<img v-visual-privacy="'media'"/)
  assert.doesNotMatch(source('utils/configuredExport.ts'), /visualPrivacy|visual-privacy/)
})

test('privacy is available in ordinary navigation, the image workspace, and research workspaces', () => {
  for (const file of ['components/AppSidebar.vue', 'views/AnnotatePage.vue', 'components/research/ResearchVideoWorkspaceHeader.vue']) {
    assert.match(source(file), /<VisualPrivacyToggle(?:\s|\/|>)/)
  }
  assert.match(source('main.ts'), /app.directive\('visual-privacy', visualPrivacy\)/)
})

test('blur persists on hover/focus and never changes geometric dimensions', () => {
  const css = source('styles.css')
  assert.match(css, /\.visual-privacy-name\s*\{[^}]*filter:\s*blur\(7px\)\s*!important/s)
  assert.match(css, /\.visual-privacy-media\s*\{[^}]*filter:\s*blur\(28px\)\s*!important/s)
  for (const body of css.matchAll(/\.visual-privacy-(?:name|media)\s*\{([^}]*)\}/g)) {
    assert.doesNotMatch(body[1], /(?:width|height|transform|position|pointer-events):/)
  }
  assert.doesNotMatch(css, /\.visual-privacy-(?:name|media):(?:hover|focus)/)
})

test('Chinese and English privacy translations agree and disclose export boundaries', () => {
  assert.deepEqual(Object.keys(zhCN.privacy.visual).sort(), Object.keys(enUS.privacy.visual).sort())
  assert.match(zhCN.privacy.visual.description, /导出内容不变/)
  assert.match(enUS.privacy.visual.description, /exports are unchanged/)
})
