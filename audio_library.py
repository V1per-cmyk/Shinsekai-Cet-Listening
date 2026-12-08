"""Scoped binary audio transfers and atomic attachment to imported lessons."""

import base64
from dataclasses import asdict

from pydantic import ValidationError

from sdk.exception.types import AppError
from .material import Material

AUDIO_TYPES = {"audio/mpeg", "audio/wav", "audio/x-wav", "audio/mp4", "audio/ogg", "audio/flac", "audio/aac", "audio/webm"}


class AudioLibrary:
    def __init__(self, blobs, practice, unit_of_work):
        self.blobs = blobs
        self.practice = practice
        self.unit_of_work = unit_of_work

    def execute(self, values):
        if self.blobs is None:
            raise AppError("cet.audio_storage_unavailable", http_status=409)
        try:
            action = values.get("action")
            if action == "begin":
                if values.get("media_type") not in AUDIO_TYPES:
                    raise ValueError("Invalid audio type")
                return {"upload_id": self.blobs.begin(values.get("size"), values["media_type"])}
            if action == "chunk":
                data = base64.b64decode(values.get("data", ""), validate=True)
                return {"received": self.blobs.append(values.get("upload_id"), values.get("offset"), data)}
            if action == "cancel":
                self.blobs.abort(values.get("upload_id"))
                return {}
            if action == "info":
                info = self.blobs.info(values.get("blob_id"))
                if info is None:
                    raise AppError("cet.audio_asset_missing", http_status=404)
                return asdict(info)
            if action == "read":
                data = self.blobs.read(values.get("blob_id"), values.get("offset"), values.get("length"))
                return {"data": base64.b64encode(data).decode("ascii")}
            if action == "import":
                command_id = values.get("command_id")
                if command_id in self.practice.store.get().get("commands", []):
                    return self.practice.snapshot()
                material = Material.model_validate(values.get("material"))
                with self.unit_of_work.atomic():
                    asset = self.blobs.commit(values.get("upload_id"), values.get("sha256"))
                    material = material.model_copy(update={"audio_asset_id": asset.blob_id, "audio_sha256": asset.sha256})
                    return self.practice.execute({
                        "command_id": command_id, "expected_version": values.get("expected_version"),
                        "action": "import", "payload": {"material": material.model_dump(mode="json")},
                    })
            raise ValueError("Invalid audio action")
        except ValidationError as error:
            raise AppError("cet.invalid_material", http_status=400) from error
        except (KeyError, TypeError, ValueError) as error:
            raise AppError("cet.audio_storage_failed", http_status=400) from error
