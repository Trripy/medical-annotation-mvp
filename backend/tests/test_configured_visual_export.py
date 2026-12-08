from io import BytesIO
import json
from zipfile import ZipFile

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image as PILImage
from pydantic import ValidationError
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.api.v1 import jobs as jobs_api
from app.core.config import settings
from app.db.base import Base
from app.db.session import get_db
from app.models import Annotation, Image, Job, Label, Project, User
from app.schemas.job import JobExportRequest, VisualExportConfiguration
from app.services.configured_visual_export import build_configured_visual_zip, visual_export_options
from app.services.export_scope import ExportSelectionError, OriginalImageExportError


@pytest.fixture()
def export_context(tmp_path, monkeypatch):
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    monkeypatch.setattr(settings, "local_storage_root", str(tmp_path))
    with Session(engine) as db:
        owner = User(username="export-owner", email="export@example.com")
        project = Project(name="Export tests", owner=owner)
        job = Job(name="Detailed export", project=project)
        job.labels = [Label(name=f"label-{i}", color=color, shape_type="rectangle", sort_order=i)
                      for i, color in enumerate(["#ff0000", "#00ff00", "#0000ff"])]
        db.add(job)
        db.flush()
        images = []
        for i in range(3):
            path = tmp_path / f"{i}.png"
            PILImage.new("RGB", (24, 16), (80, 80, 80)).save(path)
            image = Image(project_id=project.id, job_id=job.id, filename="duplicate.png",
                          file_path=str(path), thumbnail_path=str(path), width=24, height=16, frame_index=i)
            db.add(image)
            db.flush()
            images.append(image)
        for image_index, label_indices in [(0, [0, 2]), (1, [0]), (2, [])]:
            for label_index in label_indices:
                x = 1 if label_index == 0 else 12
                db.add(Annotation(job_id=job.id, image_id=images[image_index].id,
                                  label_id=job.labels[label_index].id, shape_type="rectangle",
                                  points=[[x, 2], [x + 5, 7]], z_order=label_index))
        db.commit()
        yield db, job, images, job.labels
    engine.dispose()


def config(labels, **kwargs):
    return VisualExportConfiguration(name="Selection", label_ids=[item.id for item in labels], **kwargs)


def manifest_and_mask(archive, config_index=0, image_index=0):
    manifest = json.loads(archive.read("manifest.json"))
    selected = manifest["configurations"][config_index]
    path = f"{selected['folder']}/{selected['images'][image_index]['output']}"
    return manifest, PILImage.open(BytesIO(archive.read(path)))


@pytest.mark.parametrize("export_format", ["overlay", "indexed-mask", "color-mask"])
def test_two_configurations_render_only_requested_labels_and_keep_indices(export_context, export_format):
    db, job, images, labels = export_context
    before = [(a.id, a.label_id, a.points, a.z_order) for a in db.scalars(select(Annotation))]
    with ZipFile(build_configured_visual_zip(job, db, export_format, [config([labels[0]]), config([labels[2]])])) as archive:
        manifest, first = manifest_and_mask(archive)
        _, second = manifest_and_mask(archive, 1)
        assert len(manifest["configurations"]) == 2
        assert len(set(archive.namelist())) == len(archive.namelist())
        assert len(manifest["configurations"][0]["images"]) == 3
        assert first.getpixel((14, 4)) == ((80, 80, 80) if export_format == "overlay" else 0 if export_format == "indexed-mask" else (0, 0, 0))
        assert second.getpixel((3, 4)) == ((80, 80, 80) if export_format == "overlay" else 0 if export_format == "indexed-mask" else (0, 0, 0))
        if export_format == "indexed-mask":
            assert first.getpixel((3, 4)) == 1
            assert second.getpixel((14, 4)) == 3  # not renumbered to 1
        elif export_format == "color-mask":
            assert first.getpixel((3, 4)) == (255, 0, 0)
            assert second.getpixel((14, 4)) == (0, 0, 255)
        else:
            assert first.getpixel((3, 4)) != (80, 80, 80)
            assert second.getpixel((14, 4)) != (80, 80, 80)
    assert not db.dirty and not db.new and not db.deleted
    after = [(a.id, a.label_id, a.points, a.z_order) for a in db.scalars(select(Annotation))]
    assert before == after


def test_require_all_and_per_image_overrides_with_matching_originals(export_context):
    db, job, images, labels = export_context
    selection = config([labels[0], labels[2]], match_mode="require_all", include_original_images=True,
                       image_label_overrides=[{"image_id": images[1].id, "label_ids": [labels[0].id]}])
    with ZipFile(build_configured_visual_zip(job, db, "indexed-mask", [selection])) as archive:
        manifest, mask = manifest_and_mask(archive)
        assert mask.getpixel((3, 4)) == 1 and mask.getpixel((14, 4)) == 3
        assert [item["image_id"] for item in manifest["configurations"][0]["images"]] == [images[0].id, images[1].id]
        originals = [name for name in archive.namelist() if "/images/" in name]
        assert len(originals) == 2
        assert len(set(originals)) == 2


def test_selected_range_and_empty_per_image_override(export_context):
    db, job, images, labels = export_context
    selection = config([labels[0]], export_range="selected", selected_image_ids=[images[0].id],
                       image_label_overrides=[{"image_id": images[0].id, "label_ids": []}])
    with ZipFile(build_configured_visual_zip(job, db, "indexed-mask", [selection])) as archive:
        manifest, mask = manifest_and_mask(archive)
        assert len(manifest["configurations"][0]["images"]) == 1
        assert mask.getextrema() == (0, 0)


@pytest.mark.parametrize("kwargs", [
    {"label_ids": [99999]}, {"selected_image_ids": [99999]},
    {"export_range": "selected", "selected_image_ids": []},
    {"image_label_overrides": [{"image_id": 99999, "label_ids": []}]},
    {"image_label_overrides": [{"image_id": 1, "label_ids": [99999]}]},
    {"image_label_overrides": [{"image_id": 1, "label_ids": []}, {"image_id": 1, "label_ids": []}]},
    {"name": "   "},
])
def test_invalid_selections_rejected(export_context, kwargs):
    db, job, images, labels = export_context
    values = {"name": "Safe", "label_ids": [labels[0].id], **kwargs}
    with pytest.raises(ExportSelectionError):
        build_configured_visual_zip(job, db, "color-mask", [VisualExportConfiguration(**values)])


def test_no_matching_images_and_invalid_formats_rejected(export_context):
    db, job, images, labels = export_context
    with pytest.raises(ExportSelectionError, match="No images match"):
        build_configured_visual_zip(job, db, "color-mask", [config([labels[1]], match_mode="require_all")])
    with pytest.raises(ExportSelectionError, match="only for visual"):
        build_configured_visual_zip(job, db, "labelme", [config([labels[0]])])


def test_original_path_validation_and_safe_archive_names(export_context, tmp_path):
    db, job, images, labels = export_context
    selection = VisualExportConfiguration(name="../../unsafe/name", label_ids=[labels[0].id], include_original_images=True)
    with ZipFile(build_configured_visual_zip(job, db, "color-mask", [selection])) as archive:
        assert all(not name.startswith("/") and ".." not in name.split("/") for name in archive.namelist())
    outside = tmp_path.parent / f"outside-{tmp_path.name}.png"
    PILImage.new("RGB", (24, 16)).save(outside)
    images[0].file_path = str(outside)
    with pytest.raises(OriginalImageExportError):
        build_configured_visual_zip(job, db, "color-mask", [selection])


def test_read_only_options_and_http_exports(export_context):
    db, job, images, labels = export_context
    options = visual_export_options(job, db)
    assert options["images"][0]["label_ids"] == [labels[0].id, labels[2].id]
    assert [item["index"] for item in options["labels"]] == [1, 2, 3]
    app = FastAPI()
    app.include_router(jobs_api.router, prefix="/api/jobs")
    app.dependency_overrides[get_db] = lambda: db
    with TestClient(app) as client:
        assert client.get(f"/api/jobs/{job.id}/export/configuration").status_code == 200
        body = {"configurations": [config([labels[0]]).model_dump()]}
        for endpoint in ["overlay", "indexed-mask", "color-mask"]:
            response = client.post(f"/api/jobs/{job.id}/export/{endpoint}", json=body)
            assert response.status_code == 200
            with ZipFile(BytesIO(response.content)) as archive:
                assert "manifest.json" in archive.namelist()
        assert client.post(f"/api/jobs/{job.id}/export/labelme", json=body).status_code == 422
        assert client.post(f"/api/jobs/{job.id}/export/overlay", json={"configurations": []}).status_code == 422
    assert not db.dirty and not db.new and not db.deleted


def test_configuration_request_limits():
    for values in [{"configurations": []}, {"configurations": [{"name": "A", "label_ids": []}]}]:
        with pytest.raises(ValidationError):
            JobExportRequest(**values)
    with pytest.raises(ValidationError):
        JobExportRequest(configurations=[{"name": "A", "label_ids": [1]}] * 21)
