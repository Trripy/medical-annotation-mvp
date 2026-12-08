import assert from 'node:assert/strict'
import test from 'node:test'
import { cloneExportConfiguration, effectiveExportLabels, matchesExportConfiguration, setExportImageLabels,
  type ExportConfiguration, type ExportImage } from '../src/utils/configuredExport.ts'

function config(): ExportConfiguration {
  return { name: 'A', export_range: 'all', label_ids: [1, 3], selected_image_ids: [],
    match_mode: 'keep_selected', image_label_overrides: [], include_original_images: false }
}
const image: ExportImage = { id: 10, filename: 'a.png', thumbnail_url: '', annotation_count: 1, label_ids: [1] }

test('keep selected labels preserves images missing a label; require all filters them', () => {
  const value = config()
  assert.equal(matchesExportConfiguration(value, image), true)
  value.match_mode = 'require_all'
  assert.equal(matchesExportConfiguration(value, image), false)
  assert.equal(matchesExportConfiguration(value, { ...image, label_ids: [1, 3] }), true)
})

test('image overrides replace global labels, support an empty mask and reset to inheritance', () => {
  const value = config()
  value.match_mode = 'require_all'
  setExportImageLabels(value, 10, [1])
  assert.equal(matchesExportConfiguration(value, image), true)
  setExportImageLabels(value, 10, [])
  assert.deepEqual(effectiveExportLabels(value, 10), [])
  assert.equal(matchesExportConfiguration(value, image), false)
  value.match_mode = 'keep_selected'
  assert.equal(matchesExportConfiguration(value, image), true)
  setExportImageLabels(value, 10, null)
  assert.deepEqual(effectiveExportLabels(value, 10), [1, 3])
  assert.equal(value.image_label_overrides.length, 0)
})

test('duplicated configurations have independent image and label selections', () => {
  const first = config()
  first.selected_image_ids = [10]
  setExportImageLabels(first, 10, [1])
  const second = cloneExportConfiguration(first, 'B')
  second.label_ids.push(5)
  second.selected_image_ids.push(11)
  second.image_label_overrides[0].label_ids.push(3)
  assert.deepEqual(first.label_ids, [1, 3])
  assert.deepEqual(first.selected_image_ids, [10])
  assert.deepEqual(first.image_label_overrides[0].label_ids, [1])
})

test('manual and annotated ranges restrict candidates before label matching', () => {
  const value = config()
  value.export_range = 'selected'
  assert.equal(matchesExportConfiguration(value, image), false)
  value.selected_image_ids = [10]
  assert.equal(matchesExportConfiguration(value, image), true)
  value.export_range = 'annotated'
  assert.equal(matchesExportConfiguration(value, { ...image, annotation_count: 0 }), false)
})
