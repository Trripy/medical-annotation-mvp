<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { useI18n } from 'vue-i18n'
import { useJobsStore, type JobCard, type JobExportFormat, type JobExportRange } from '../stores/jobs'
import { apiUrl, resolveApiUrl } from '../utils/api'
import {
  cloneExportConfiguration, effectiveExportLabels, matchesExportConfiguration, setExportImageLabels,
  type ExportConfiguration, type ExportImage, type ExportLabel,
} from '../utils/configuredExport'

const props = defineProps<{
  job: JobCard; format: JobExportFormat; initialRange: JobExportRange
  initialSelectedIds: number[]; initialIncludeOriginals: boolean
}>()
const emit = defineEmits<{ back: []; close: []; completed: [] }>()
const { t } = useI18n()
const jobs = useJobsStore()
const loading = ref(true)
const error = ref('')
const exporting = ref(false)
const labels = ref<ExportLabel[]>([])
const images = ref<ExportImage[]>([])
const configs = ref<ExportConfiguration[]>([])
const activeIndex = ref(0)
const active = computed(() => configs.value[activeIndex.value])
const search = ref('')
const visibleLimit = ref(48)
const failedThumbnails = ref(new Set<number>())
const rows = computed(() => images.value.filter(image =>
  image.filename.toLowerCase().includes(search.value.trim().toLowerCase())
  && (active.value?.export_range !== 'annotated' || image.annotation_count > 0)))
const visibleRows = computed(() => rows.value.slice(0, visibleLimit.value))
const counts = computed(() => configs.value.map(config => images.value.filter(image => matchesExportConfiguration(config, image)).length))
const canExport = computed(() => !loading.value && !exporting.value && configs.value.length > 0
  && configs.value.every((config, index) => config.name.trim().length > 0 && config.label_ids.length > 0 && counts.value[index] > 0))

function freshConfig(): ExportConfiguration {
  return { name: t('detailedExport.defaultName', { number: configs.value.length + 1 }),
    export_range: props.initialRange, selected_image_ids: [...props.initialSelectedIds],
    label_ids: labels.value.filter(label => label.shape_type !== 'classification').map(label => label.id),
    match_mode: 'keep_selected', image_label_overrides: [], include_original_images: props.initialIncludeOriginals }
}
async function load() {
  loading.value = true
  error.value = ''
  try {
    const response = await fetch(apiUrl(`/api/jobs/${props.job.id}/export/configuration`))
    if (!response.ok) throw new Error(t('detailedExport.loadFailed'))
    const data: { labels: ExportLabel[]; images: ExportImage[] } = await response.json()
    labels.value = data.labels
    images.value = data.images
    configs.value = [freshConfig()]
    activeIndex.value = 0
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : t('detailedExport.loadFailed')
  } finally { loading.value = false }
}
function add(copy: boolean) {
  if (configs.value.length >= 20) return
  const name = t('detailedExport.defaultName', { number: configs.value.length + 1 })
  configs.value.push(copy && active.value ? cloneExportConfiguration(active.value, name) : freshConfig())
  activeIndex.value = configs.value.length - 1
}
function remove() {
  if (configs.value.length < 2) return
  configs.value.splice(activeIndex.value, 1)
  activeIndex.value = Math.min(activeIndex.value, configs.value.length - 1)
}
function toggleImage(id: number, checked: string | number | boolean) {
  if (!active.value) return
  const selected = new Set(active.value.selected_image_ids)
  if (checked) selected.add(id)
  else selected.delete(id)
  active.value.selected_image_ids = [...selected]
}
function selectFiltered(selected: boolean) {
  for (const image of rows.value) toggleImage(image.id, selected)
}
function hasOverride(id: number) {
  return active.value?.image_label_overrides.some(item => item.image_id === id) ?? false
}
function updateLabels(id: number, ids: number[] | null) {
  if (active.value) setExportImageLabels(active.value, id, ids)
}
async function submit() {
  if (!canExport.value) return
  exporting.value = true
  try {
    const exported = await jobs.exportJob(props.job, props.format, { configurations: configs.value })
    if (exported) {
      ElMessage.success(t('projects.exportCompleted'))
      emit('completed')
    } else error.value = jobs.error || t('projects.exportFailed')
  } finally { exporting.value = false }
}
function dismiss(type: 'back' | 'close') {
  if (!exporting.value) {
    if (type === 'back') emit('back')
    else emit('close')
  }
}
watch([search, activeIndex], () => { visibleLimit.value = 48 })
watch(configs, () => { if (!loading.value) error.value = '' }, { deep: true })
onMounted(load)
</script>

<template>
  <div class="app-modal-backdrop" @click.self="dismiss('close')">
    <section class="app-modal detailed-export" role="dialog" aria-modal="true" :aria-label="t('detailedExport.title')" :aria-busy="exporting">
      <header class="detailed-header">
        <div><p v-visual-privacy="'name'" class="eyebrow">{{ job.name }}</p><h2>{{ t('detailedExport.title') }}</h2>
          <p>{{ t(`detailedExport.formats.${format}`) }}</p></div>
        <el-button :disabled="exporting" @click="dismiss('back')">{{ t('detailedExport.back') }}</el-button>
      </header>
      <p class="detailed-help">{{ t('detailedExport.help') }}</p>
      <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon />
      <div v-if="loading" class="detailed-empty">{{ t('common.loading') }}</div>
      <el-button v-else-if="!configs.length" @click="load">{{ t('common.refresh') }}</el-button>
      <div v-else-if="active" class="detailed-body">
        <aside class="detailed-plans">
          <button v-for="(config, index) in configs" :key="index" type="button" :class="{ active: index === activeIndex }"
            :disabled="exporting" @click="activeIndex = index">
            <strong>{{ config.name || t('detailedExport.defaultName', { number: index + 1 }) }}</strong>
            <span>{{ t('detailedExport.imageCount', { count: counts[index] }) }}</span>
          </button>
          <el-button :disabled="exporting || configs.length >= 20" @click="add(false)">{{ t('detailedExport.add') }}</el-button>
          <el-button :disabled="exporting || configs.length >= 20" @click="add(true)">{{ t('detailedExport.copy') }}</el-button>
        </aside>
        <div class="detailed-editor">
          <fieldset :disabled="exporting">
            <el-form label-position="top" :disabled="exporting">
              <div class="detailed-fields">
                <el-form-item :label="t('detailedExport.name')"><el-input v-model="active.name" :maxlength="80" /></el-form-item>
                <el-form-item :label="t('export.rangeLabel')">
                  <el-select v-model="active.export_range">
                    <el-option v-for="range in (['all', 'annotated', 'selected'] as const)" :key="range" :value="range" :label="t(`export.range.${range}`)" />
                  </el-select>
                </el-form-item>
              </div>
              <el-form-item :label="t('detailedExport.labels')">
                <el-checkbox-group v-model="active.label_ids" class="detailed-labels">
                  <el-checkbox v-for="label in labels.filter(item => item.shape_type !== 'classification')" :key="label.id" :value="label.id">
                    <span class="label-dot" :style="{ background: label.color }"></span>{{ label.name }}
                  </el-checkbox>
                </el-checkbox-group>
              </el-form-item>
              <p class="detailed-help">{{ t('detailedExport.labelHelp') }}</p>
              <el-form-item :label="t('detailedExport.rule')">
                <el-radio-group v-model="active.match_mode">
                  <el-radio value="keep_selected">{{ t('detailedExport.keepSelected') }}</el-radio>
                  <el-radio value="require_all">{{ t('detailedExport.requireAll') }}</el-radio>
                </el-radio-group>
              </el-form-item>
              <p class="detailed-help">{{ t(active.match_mode === 'require_all' ? 'detailedExport.requireHelp' : 'detailedExport.keepHelp') }}</p>
              <el-checkbox v-model="active.include_original_images">{{ t('export.includeOriginalImages') }}</el-checkbox>
              <p v-if="format === 'indexed-mask'" class="detailed-help">{{ t('detailedExport.indexHelp') }}</p>
            </el-form>
            <div class="detailed-toolbar">
              <el-input v-model="search" clearable :disabled="exporting" :placeholder="t('export.imageSelector.searchPlaceholder')" />
              <template v-if="active.export_range === 'selected'">
                <el-button :disabled="exporting" @click="selectFiltered(true)">{{ t('export.imageSelector.selectFilteredResults') }}</el-button>
                <el-button :disabled="exporting" @click="selectFiltered(false)">{{ t('export.imageSelector.clearFilteredSelection') }}</el-button>
              </template>
            </div>
            <p class="detailed-help">{{ t('detailedExport.overrideHelp') }}</p>
            <div class="detailed-images">
              <article v-for="image in visibleRows" :key="image.id" class="detailed-image-row">
                <el-checkbox v-visual-privacy="'name'" v-if="active.export_range === 'selected'" :model-value="active.selected_image_ids.includes(image.id)"
                  :disabled="exporting" :aria-label="image.filename" @change="toggleImage(image.id, $event)" />
                <img v-visual-privacy="'media'" v-if="!failedThumbnails.has(image.id)" :src="resolveApiUrl(image.thumbnail_url)" :alt="image.filename" loading="lazy"
                  @error="failedThumbnails.add(image.id)" />
                <div class="detailed-image-title"><strong v-visual-privacy="'name'" :title="image.filename">{{ image.filename }}</strong>
                  <small>{{ t('export.annotationCount', { count: image.annotation_count }) }}</small>
                  <small :class="{ 'export-warning-text': !matchesExportConfiguration(active, image) }">
                    {{ t(matchesExportConfiguration(active, image) ? 'detailedExport.included' : 'detailedExport.excluded') }}
                  </small>
                </div>
                <div class="detailed-image-labels">
                  <el-select :model-value="effectiveExportLabels(active, image.id)" multiple collapse-tags collapse-tags-tooltip
                    :disabled="exporting" :aria-label="t('detailedExport.labels')" @update:model-value="updateLabels(image.id, $event)">
                    <el-option v-for="label in labels.filter(item => item.shape_type !== 'classification')" :key="label.id" :value="label.id" :label="label.name" />
                  </el-select>
                  <el-button v-if="hasOverride(image.id)" link :disabled="exporting" @click="updateLabels(image.id, null)">{{ t('detailedExport.reset') }}</el-button>
                  <small v-else>{{ t('detailedExport.inherited') }}</small>
                </div>
              </article>
            </div>
            <el-button v-if="visibleLimit < rows.length" :disabled="exporting" @click="visibleLimit += 48">{{ t('detailedExport.showMore') }}</el-button>
            <p v-if="!rows.length" class="detailed-empty">{{ t('export.imageSelector.noResults') }}</p>
          </fieldset>
        </div>
      </div>
      <footer class="detailed-footer">
        <div><strong>{{ t('detailedExport.summary', { count: configs.length, images: counts.reduce((sum, count) => sum + count, 0) }) }}</strong>
          <p v-if="!canExport && !exporting && !loading" class="export-warning-text">{{ t('detailedExport.validation') }}</p></div>
        <el-button :disabled="exporting || configs.length < 2" @click="remove">{{ t('detailedExport.remove') }}</el-button>
        <el-button :disabled="exporting" @click="dismiss('close')">{{ t('common.cancel') }}</el-button>
        <el-button type="primary" :disabled="!canExport" :loading="exporting" @click="submit">{{ t('detailedExport.submit') }}</el-button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.detailed-export { width: min(1200px, calc(100vw - 32px)); max-height: 94vh; display: flex; flex-direction: column; padding: 24px; overflow: hidden; }
.detailed-header, .detailed-toolbar, .detailed-footer { display: flex; align-items: center; gap: 12px; }
.detailed-header { justify-content: space-between; } .detailed-header h2, .detailed-header p { margin: 0 0 6px; }
.detailed-help { color: var(--text-muted, #64748b); font-size: 13px; margin: 8px 0 14px; line-height: 1.6; }
.detailed-body { display: grid; grid-template-columns: 200px minmax(0, 1fr); gap: 24px; min-height: 0; flex: 1; }
.detailed-plans { overflow-y: auto; display: flex; flex-direction: column; gap: 10px; }
.detailed-plans > button { white-space: normal; text-align: left; padding: 12px; border: 1px solid #dce5e5; border-radius: 8px; background: white; cursor: pointer; margin: 0; }
.detailed-plans > button.active { border-color: #21645f; background: #edf6f4; } .detailed-plans strong, .detailed-plans span { display: block; overflow-wrap: anywhere; }
.detailed-plans span { font-size: 12px; margin-top: 6px; color: #64748b; }
.detailed-editor { overflow-y: auto; padding-right: 8px; } fieldset { border: 0; margin: 0; padding: 0; min-width: 0; }
.detailed-fields { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; } .detailed-fields .el-select { width: 100%; }
.detailed-labels { display: flex; flex-wrap: wrap; gap: 8px; } .label-dot { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 6px; }
.detailed-toolbar { margin: 16px 0; flex-wrap: wrap; } .detailed-toolbar > .el-input { flex: 1; min-width: 160px; }
.detailed-image-row { display: flex; gap: 12px; align-items: center; border-top: 1px solid #e2e8f0; padding: 12px 0; }
.detailed-image-row img { width: 64px; height: 48px; object-fit: contain; background: #edf2f2; border-radius: 4px; }
.detailed-image-title { flex: 1; min-width: 80px; } .detailed-image-title strong { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.detailed-image-title small, .detailed-image-labels small { display: block; color: #64748b; margin-top: 4px; }
.detailed-image-labels { width: 220px; } .detailed-image-labels .el-select { width: 100%; }
.detailed-footer { padding-top: 16px; border-top: 1px solid #dce5e5; margin-top: 16px; flex-wrap: wrap; } .detailed-footer > div { flex: 1; }
.detailed-footer p { font-size: 12px; margin: 6px 0 0; } .detailed-empty { padding: 24px; }
@media (max-width: 760px) { .detailed-body { grid-template-columns: 1fr; overflow-y: auto; } .detailed-plans { max-height: 150px; } .detailed-fields { grid-template-columns: 1fr; gap: 0; } .detailed-image-labels { width: 150px; } .detailed-export { padding: 16px; } }
</style>
