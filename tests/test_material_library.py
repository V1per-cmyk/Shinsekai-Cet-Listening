from copy import deepcopy
from uuid import uuid4

import pytest

from core.storage.in_memory import InMemoryDocumentStore
from cet_listening.demo import demo_material
from cet_listening.learning_history import LearningHistory
from cet_listening.practice import ListeningPractice
from sdk.exception.types import AppError


def run(practice, action, **payload):
    snapshot = practice.snapshot()
    return practice.execute({
        "command_id": uuid4().hex, "expected_version": snapshot["version"], "action": action,
        "payload": {"attempt_id": (snapshot["attempt"] or {}).get("id"), **payload},
    })


@pytest.fixture
def practice():
    history = LearningHistory([InMemoryDocumentStore("archive", dict)])
    return ListeningPractice(InMemoryDocumentStore("practice", dict), demo_material(), history)


def import_material(practice, title="Local lesson"):
    material = demo_material().model_dump(mode="json")
    material.update(id="local", title=title)
    run(practice, "import", material=material)
    return next(row for row in practice.snapshot()["materials"] if row["id"] == "local")


def delete(practice, material, **payload):
    return run(practice, "delete_material", material_id=material["id"], material_revision=material["revision"], **payload)


def complete(practice):
    run(practice, "start", material_id="local", pace="exam")
    run(practice, "playback", state="playing", position=0)
    run(practice, "playback", state="paused", position=1)
    run(practice, "answer", question_id="q1", option="C")
    run(practice, "answer", question_id="q2", option="A")
    run(practice, "submit")
    run(practice, "reveal")
    run(practice, "annotate", segment_id="s1", start=4, end=11, kind="word")
    run(practice, "notes", text="Saved learning note")
    return run(practice, "complete")["attempt"]["id"]


def test_delete_imported_material_does_not_affect_another_active_attempt(practice):
    material = import_material(practice)
    run(practice, "start", material_id="campus_library")
    before = practice.snapshot()["attempt"]
    deleted = delete(practice, material)
    assert [row["id"] for row in deleted["materials"]] == ["campus_library"]
    assert deleted["materials"][0]["bundled"] is True
    assert deleted["attempt"] == before
    assert not practice.store.get()["materials"]
    import_material(practice)
    assert len(practice.snapshot()["materials"]) == 2


@pytest.mark.parametrize("material_id,revision,code", [
    ("campus_library", "", "bundled_material"),
    ("missing", "", "material_missing"),
    ("local", "stale", "material_changed"),
    ([], "", "invalid_command"),
])
def test_invalid_deletion_cannot_modify_storage(practice, material_id, revision, code):
    import_material(practice)
    before = practice.store.get()
    with pytest.raises(AppError, match=code):
        run(practice, "delete_material", material_id=material_id, material_revision=revision)
    assert practice.store.get() == before


def test_active_attempt_requires_its_exact_id_before_it_can_be_discarded(practice):
    material = import_material(practice)
    first = run(practice, "start", material_id="local")["attempt"]["id"]
    run(practice, "start", material_id="local")
    before = practice.snapshot()
    for discard in (None, first):
        with pytest.raises(AppError, match="material_in_use"):
            delete(practice, material, discard_attempt_id=discard)
        assert practice.snapshot() == before
    result = delete(practice, material, discard_attempt_id=before["attempt"]["id"])
    assert result["attempt"] is None
    assert result["completed_count"] == 0
    with pytest.raises(AppError, match="no_attempt"):
        run(practice, "playback", state="playing", position=1, attempt_id=before["attempt"]["id"])
    assert practice.snapshot() == result


@pytest.mark.parametrize("start_another", [False, True])
def test_completed_records_keep_references_and_notes_after_library_deletion(practice, start_another):
    material = import_material(practice)
    record_id = complete(practice)
    # Older archives retained progress without a copy of the source material.
    archive = practice.history._store(record_id)
    def legacy(document):
        record = document["records"][record_id]
        for key in ("questions", "segments", "title", "source"):
            record.pop(key, None)
        return document
    archive.update(legacy)
    if start_another:
        run(practice, "start", material_id="campus_library")
    history_before = deepcopy(practice.snapshot()["review"])
    result = delete(practice, material)
    assert result["review"] == history_before
    assert bool(result["attempt"]) == start_another
    saved = practice.history.get(record_id)
    assert saved["title"] == "Local lesson"
    assert saved["dictation"] == "Saved learning note"
    assert saved["questions"][0]["answer"] == "C"
    assert "Thursday" in saved["segments"][0]["text"]
    assert saved["annotations"][0]["segment_id"] == "s1"
    assert result["review"]["records"][0]["score"] == 1


def test_old_confirmation_cannot_delete_a_reimported_material(practice):
    old = import_material(practice)
    delete(practice, old)
    import_material(practice, title="Replacement lesson")
    before = practice.snapshot()
    with pytest.raises(AppError, match="material_changed"):
        delete(practice, old)
    assert practice.snapshot() == before


def test_repeated_delete_command_is_idempotent_and_stale_writes_are_rejected(practice):
    material = import_material(practice)
    command = {"command_id": uuid4().hex, "expected_version": practice.snapshot()["version"],
               "action": "delete_material", "payload": {"material_id": material["id"], "material_revision": material["revision"]}}
    first = practice.execute(command)
    assert practice.execute(command) == first
    with pytest.raises(AppError, match="stale_version"):
        practice.execute({**command, "command_id": uuid4().hex})
    assert practice.snapshot() == first


def test_archive_failure_rolls_back_library_and_archive_changes():
    from core.storage.sqlite_engine import SqliteEngine
    from core.storage.stores.plugin_document_store import PLUGIN_DOCUMENT_MIGRATIONS, SqlitePluginDocumentStore
    engine = SqliteEngine("library-rollback", ":memory:", migrations=PLUGIN_DOCUMENT_MIGRATIONS)
    engine.migrate()
    try:
        progress = SqlitePluginDocumentStore(engine, "test", "progress")
        archive = SqlitePluginDocumentStore(engine, "test", "archive")
        practice = ListeningPractice(progress, demo_material(), LearningHistory([archive]), engine)
        material = import_material(practice)
        complete(practice)
        before = progress.get(), archive.get()
        class FailingHistory(LearningHistory):
            def save(self, attempt, retained_ids):
                super().save(attempt, retained_ids)
                raise ValueError("Injected archive failure")
        practice.history = FailingHistory([archive])
        with pytest.raises(AppError, match="invalid_command"):
            delete(practice, material)
        assert (progress.get(), archive.get()) == before
    finally:
        engine.close()


def test_record_action_reads_the_archived_material_after_deletion_and_reimport():
    from pathlib import Path
    from types import SimpleNamespace
    from core.storage.in_memory import NoopUnitOfWork
    from cet_listening.plugin import CetListeningPlugin
    documents, config = {}, []
    register = SimpleNamespace(
        document_store=lambda name: documents.setdefault(name, InMemoryDocumentStore(name, dict)),
        unit_of_work=NoopUnitOfWork,
        frontend_user_input=lambda: SimpleNamespace(submit_text=lambda text: None),
        register_frontend_config_page=config.append,
        register_frontend_page=lambda page: None,
        register_frontend_chat_ui=lambda action: None,
        register_init_chat_hook=lambda hook: None,
        register_before_chat_hook=lambda hook: None,
    )
    plugin = CetListeningPlugin()
    plugin.initialize(register, Path(__file__).parents[1], SimpleNamespace(ui_language="en"))
    material = import_material(plugin.practice)
    record_id = complete(plugin.practice)
    delete(plugin.practice, material)
    record = next(action for action in config[0].actions if action.id == "record")
    saved = record.run({"record_id": record_id})
    assert saved["title"] == "Local lesson"
    assert saved["questions"][0]["answer"] == "C"
    assert "Thursday" in saved["segments"][0]["text"]
    import_material(plugin.practice, title="A new imported lesson")
    assert record.run({"record_id": record_id}) == saved
