import base64
import hashlib
from uuid import uuid4

import pytest

from core.storage.sqlite_engine import SqliteEngine
from core.storage.stores.plugin_blob_store import SqlitePluginBlobStore
from core.storage.stores.plugin_document_store import PLUGIN_DOCUMENT_MIGRATIONS, SqlitePluginDocumentStore
from cet_listening.audio_library import AudioLibrary
from cet_listening.demo import demo_material
from cet_listening.practice import ListeningPractice
from sdk.exception.types import AppError


@pytest.fixture
def library():
    engine = SqliteEngine("audio-test", ":memory:", migrations=PLUGIN_DOCUMENT_MIGRATIONS)
    engine.migrate()
    blobs = SqlitePluginBlobStore(engine, "cet.test", "audio")
    practice = ListeningPractice(SqlitePluginDocumentStore(engine, "cet.test", "progress"), demo_material(), unit_of_work=engine, audio_store=blobs)
    yield AudioLibrary(blobs, practice, engine)
    engine.close()


def staged(library):
    data = b"RIFF local audio fixture"
    token = library.execute({"action": "begin", "size": len(data), "media_type": "audio/wav"})["upload_id"]
    library.execute({"action": "chunk", "upload_id": token, "offset": 0, "data": base64.b64encode(data).decode()})
    return token, hashlib.sha256(data).hexdigest(), data


def command(library, token, sha, identity="cet6_2025_06"):
    material = demo_material().model_dump(mode="json")
    material.update(id=identity, exam_session="CET6-2025-06")
    return {"action": "import", "upload_id": token, "sha256": sha, "command_id": uuid4().hex,
            "material": material, "expected_version": library.practice.snapshot()["version"]}


def test_import_persists_owned_audio_and_retries_without_duplicate_lessons(library):
    token, sha, data = staged(library)
    values = command(library, token, sha)
    result = library.execute(values)
    assert len(result["materials"]) == 2
    assert library.execute(values) == result
    practice = library.practice
    view = practice.execute({"action": "start", "payload": {"material_id": "cet6_2025_06"},
                             "command_id": uuid4().hex, "expected_version": result["version"]})
    asset_id = view["attempt"]["audio_asset_id"]
    info = library.execute({"action": "info", "blob_id": asset_id})
    assert info["sha256"] == view["attempt"]["audio_sha256"] == sha
    assert base64.b64decode(library.execute({"action": "read", "blob_id": asset_id, "offset": 0, "length": 100})["data"]) == data
    resumed = ListeningPractice(practice.store, demo_material(), audio_store=library.blobs)
    assert resumed.snapshot()["attempt"]["audio_asset_id"] == asset_id


def test_duplicate_month_cannot_publish_an_orphan_audio_copy(library):
    token, sha, _ = staged(library)
    library.execute(command(library, token, sha))
    pending, sha, _ = staged(library)
    before = library.practice.snapshot()
    with pytest.raises(AppError, match="session_exists"):
        library.execute(command(library, pending, sha, identity="another_set"))
    assert library.practice.snapshot() == before
    assert library.blobs.info(pending) is None
    library.execute({"action": "cancel", "upload_id": pending})
    assert len(library.practice.store.get()["materials"]) == 1


def test_bad_digest_and_incomplete_upload_leave_materials_unchanged(library):
    token, sha, _ = staged(library)
    before = library.practice.snapshot()
    with pytest.raises(AppError, match="audio_storage_failed"):
        library.execute(command(library, token, "0" * 64))
    assert library.practice.snapshot() == before
    library.execute(command(library, token, sha))


def test_import_cannot_claim_another_owners_audio(library):
    token, sha, _ = staged(library)
    other = SqlitePluginBlobStore(library.blobs._engine, "other", "audio")
    assert other.info(token) is None
    material = demo_material().model_dump(mode="json")
    material.update(id="forged", audio_asset_id=token, audio_sha256=sha)
    with pytest.raises(AppError, match="audio_asset_missing"):
        library.practice.execute({"action": "import", "payload": {"material": material}, "command_id": uuid4().hex, "expected_version": 0})


def test_batch_pdf_read_stops_after_the_listening_section():
    fitz = pytest.importorskip("fitz")
    from cet_listening.document_import import DocumentImport
    document = fitz.open()
    for heading in ["Part II Listening Comprehension", "Part III Reading Comprehension", "Reading only"]:
        page = document.new_page()
        page.insert_text((40, 40), heading + "\n" + "Source text for extraction, not a transcript. " * 5)
    data = document.tobytes()
    document.close()
    importer = DocumentImport()
    assert importer.extract(data, {"page_start": 1, "page_end": 40, "listening_only": True})["pages"] == 2
    assert importer.extract(data, {"page_start": 1, "page_end": 40})["pages"] == 3
