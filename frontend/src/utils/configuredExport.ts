export type ExportLabel = { id: number; name: string; color: string; shape_type: string; index: number }
export type ExportImage = {
  id: number; filename: string; thumbnail_url: string; annotation_count: number; label_ids: number[]
}
export type ExportConfiguration = {
  name: string
  export_range: 'all' | 'annotated' | 'selected'
  selected_image_ids: number[]
  label_ids: number[]
  match_mode: 'keep_selected' | 'require_all'
  image_label_overrides: { image_id: number; label_ids: number[] }[]
  include_original_images: boolean
}

export function cloneExportConfiguration(config: ExportConfiguration, name: string): ExportConfiguration {
  return {
    ...config, name, selected_image_ids: [...config.selected_image_ids], label_ids: [...config.label_ids],
    image_label_overrides: config.image_label_overrides.map(item => ({ ...item, label_ids: [...item.label_ids] })),
  }
}

export function effectiveExportLabels(config: ExportConfiguration, imageId: number): number[] {
  return config.image_label_overrides.find(item => item.image_id === imageId)?.label_ids ?? config.label_ids
}

export function matchesExportConfiguration(config: ExportConfiguration, image: ExportImage): boolean {
  if (config.export_range === 'selected' && !config.selected_image_ids.includes(image.id)) return false
  if (config.export_range === 'annotated' && image.annotation_count === 0) return false
  const labels = effectiveExportLabels(config, image.id)
  return config.match_mode === 'keep_selected' || (labels.length > 0 && labels.every(id => image.label_ids.includes(id)))
}

export function setExportImageLabels(config: ExportConfiguration, imageId: number, labelIds: number[] | null): void {
  config.image_label_overrides = config.image_label_overrides.filter(item => item.image_id !== imageId)
  if (labelIds !== null) config.image_label_overrides.push({ image_id: imageId, label_ids: [...labelIds] })
}
