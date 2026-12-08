"""Read-only, multi-configuration visual exports. No annotation objects are modified."""

from io import BytesIO
import json
from zipfile import ZIP_DEFLATED, ZipFile

from PIL import Image as PILImage, ImageDraw
from sqlalchemy.orm import Session

from app.models import Job
from app.schemas.job import VisualExportConfiguration
from app.services.download_filenames import sanitize_filename
from app.services.export_scope import (
    ExportSelectionError,
    add_original_images_to_archive,
    load_job_export_bundle,
)
from app.services.export_visual import (
    _draw_mask_annotation,
    _draw_overlay_annotation,
    _hex_to_rgb,
    _image_size,
    _job_labels,
    _ordered_annotations,
    _png_bytes,
)


def visual_export_options(job: Job, db: Session) -> dict:
    images, annotations = load_job_export_bundle(job, db)
    labels = _job_labels(job, db)
    return {
        "labels": [
            {"id": label.id, "name": label.name, "color": label.color,
             "shape_type": label.shape_type, "index": index + 1}
            for index, label in enumerate(labels)
        ],
        "images": [
            {"id": image.id, "filename": image.filename,
             "thumbnail_url": f"/api/images/{image.id}/thumbnail",
             "annotation_count": len(annotations.get(image.id, [])),
             "label_ids": sorted({item.label_id for item in annotations.get(image.id, [])})}
            for image in images
        ],
    }


def build_configured_visual_zip(
    job: Job, db: Session, export_format: str, configurations: list[VisualExportConfiguration],
) -> BytesIO:
    if export_format not in {"overlay", "indexed-mask", "color-mask"}:
        raise ExportSelectionError("Detailed configuration is available only for visual exports.")
    images, annotations = load_job_export_bundle(job, db)
    labels = _job_labels(job, db)
    label_ids = {label.id for label in labels}
    label_to_index = {label.id: index + 1 for index, label in enumerate(labels)}
    label_colors = {label.id: _hex_to_rgb(label.color) for label in labels}
    if export_format == "indexed-mask" and len(labels) > 255:
        raise ExportSelectionError("Indexed mask export supports up to 255 labels.")
    image_ids = {image.id for image in images}
    buffer = BytesIO()
    manifest = {"schema_version": 1, "job_id": job.id, "format": export_format,
                "background_index": 0, "labels": visual_export_options(job, db)["labels"],
                "configurations": []}

    with ZipFile(buffer, "w", compression=ZIP_DEFLATED) as archive:
        for number, config in enumerate(configurations, 1):
            if not config.name.strip():
                raise ExportSelectionError("Configuration names cannot be blank.")
            requested_labels = set(config.label_ids)
            overrides = {}
            for override in config.image_label_overrides:
                if override.image_id in overrides:
                    raise ExportSelectionError("An image can have only one label override per configuration.")
                overrides[override.image_id] = set(override.label_ids)
            if (requested_labels | {label_id for ids in overrides.values() for label_id in ids}) - label_ids:
                raise ExportSelectionError("Selected labels must belong to this job.")
            if (set(config.selected_image_ids) | set(overrides)) - image_ids:
                raise ExportSelectionError("Selected images must belong to this job.")
            if config.export_range == "selected" and not config.selected_image_ids:
                raise ExportSelectionError("At least one image must be selected for manual export.")

            selected_ids = set(config.selected_image_ids)
            matched = []
            for image in images:
                image_annotations = annotations.get(image.id, [])
                if config.export_range == "annotated" and not image_annotations:
                    continue
                if config.export_range == "selected" and image.id not in selected_ids:
                    continue
                effective_labels = overrides.get(image.id, requested_labels)
                present = {item.label_id for item in image_annotations}
                if config.match_mode == "require_all" and (not effective_labels or not effective_labels <= present):
                    continue
                matched.append((image, [item for item in image_annotations if item.label_id in effective_labels]))
            if not matched:
                raise ExportSelectionError(f"No images match configuration '{config.name}'.")

            folder = f"{number:02d}_{sanitize_filename(config.name, fallback='configuration')}"
            entries = []
            for image, filtered_annotations in matched:
                if export_format == "overlay":
                    with PILImage.open(image.file_path) as source:
                        base = source.convert("RGBA")
                    overlay = PILImage.new("RGBA", base.size, (0, 0, 0, 0))
                    draw = ImageDraw.Draw(overlay)
                    for annotation in _ordered_annotations(filtered_annotations):
                        _draw_overlay_annotation(draw, annotation)
                    rendered = PILImage.alpha_composite(base, overlay).convert("RGB")
                else:
                    indexed = export_format == "indexed-mask"
                    rendered = PILImage.new("L" if indexed else "RGB", _image_size(image), 0 if indexed else (0, 0, 0))
                    draw = ImageDraw.Draw(rendered)
                    for annotation in _ordered_annotations(filtered_annotations):
                        fill = label_to_index[annotation.label_id] if indexed else label_colors[annotation.label_id]
                        _draw_mask_annotation(draw, annotation, fill)
                # Stable image IDs avoid collisions for duplicate basenames and unsafe filenames.
                filename = sanitize_filename(image.filename, fallback=f"image_{image.id}")
                output_name = f"{image.id}__{filename}.png"
                archive.writestr(f"{folder}/{output_name}", _png_bytes(rendered))
                entries.append({"image_id": image.id, "source_filename": image.filename,
                                "output": output_name, "label_ids": sorted(overrides.get(image.id, requested_labels))})
            if config.include_original_images:
                # Reuse the existing path validation and stable original-image naming.
                originals = BytesIO()
                with ZipFile(originals, "w", ZIP_DEFLATED) as inner:
                    add_original_images_to_archive(inner, [image for image, _ in matched], [image.id for image, _ in matched])
                with ZipFile(originals) as inner:
                    for member in inner.infolist():
                        archive.writestr(f"{folder}/{member.filename}", inner.read(member))
            manifest["configurations"].append({**config.model_dump(), "folder": folder, "images": entries})
        archive.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2))
    buffer.seek(0)
    return buffer
