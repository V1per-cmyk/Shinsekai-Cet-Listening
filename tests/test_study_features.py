from types import SimpleNamespace
from uuid import uuid4
import base64
import json

import pytest

from core.storage.in_memory import InMemoryDocumentStore
from sdk.exception.types import AppError
from sdk.hooks import BeforeChatContext
from cet_listening.practice import ListeningPractice
from cet_listening.demo import demo_material
from cet_listening.chat_context import ListeningChatContext
from cet_listening.document_import import DocumentImport
from cet_listening.import_draft import build_draft
from cet_listening.learning_history import LearningHistory
from cet_listening.material import Material
from cet_listening.settings import LearningSettings


def learner(**options):
    archive = LearningHistory([InMemoryDocumentStore(f"archive-{i}", dict) for i in range(4)])
    practice = ListeningPractice(InMemoryDocumentStore("learning", dict), demo_material(), archive)
    def run(action, **payload):
        snapshot = practice.snapshot()
        return practice.execute({"command_id": uuid4().hex, "expected_version": snapshot["version"], "action": action,
                                 "payload": {"attempt_id": (snapshot["attempt"] or {}).get("id"), **payload}})
    run("start", material_id="campus_library", **options)
    run("playback", state="playing", position=0)
    run("playback", state="paused", position=2)
    return practice, run, archive


def test_piece_pace_submits_only_current_piece_and_user_controls_next():
    practice, run, _ = learner(pace="piece", companion_mode="guided")
    assert [q["id"] for q in practice.snapshot()["attempt"]["questions"]] == ["q1"]
    run("answer", question_id="q1", option="A")
    first = run("submit")["attempt"]
    assert first["phase"] == "review" and first["has_next"]
    with pytest.raises(AppError, match="incomplete"):
        run("complete")
    second = run("next_group")["attempt"]
    assert second["phase"] == "answering" and second["group_index"] == 1
    assert [q["id"] for q in second["questions"]] == ["q2"]
    with pytest.raises(AppError):
        run("answer", question_id="q1", option="C")
    run("answer", question_id="q2", option="B")
    run("submit")
    complete = run("complete")
    assert complete["review"]["records"][0]["score"] == 1
    assert complete["review"]["records"][0]["wrong_ids"] == ["q1"]
    assert run("start", material_id="campus_library", scope="wrong")["attempt"]["question_ids"] == ["q1"]


def test_marks_dictation_and_archived_notes_survive_new_attempt():
    practice, run, archive = learner()
    run("sentence_dictation", segment_id="s1", text="The library was moved Thursday")
    assert practice.snapshot()["attempt"]["dictation_results"] == {}
    with pytest.raises(AppError, match="submit_first"):
        run("annotate", segment_id="s1", start=0, end=3)
    run("answer", question_id="q1", option="C")
    run("answer", question_id="q2", option="B")
    run("submit")
    assert practice.snapshot()["attempt"]["dictation_results"]["s1"]["accuracy"] < 100
    run("reveal")
    result = run("annotate", segment_id="s1", start=4, end=11, kind="word", note="Vocabulary")
    mark = result["attempt"]["annotations"][0]
    run("annotate", segment_id="s1", start=4, end=11, kind="word")
    assert len(practice.snapshot()["attempt"]["annotations"]) == 1
    with pytest.raises(AppError):
        run("annotate", segment_id="s1", start=4, end=10000, kind="word")
    run("notes", text="Keep this note")
    completed = run("complete")
    old_id = completed["attempt"]["id"]
    assert completed["review"]["records"][0]["marked_ids"] == ["q1"]
    run("start", material_id="campus_library", scope="marked")
    assert practice.snapshot()["attempt"]["question_ids"] == ["q1"]
    saved = archive.get(old_id)
    assert mark["text"] == "library"
    assert saved["dictation"] == "Keep this note" and saved["annotations"] == [{key: value for key, value in mark.items() if key != "text"}]
    assert saved["sentence_dictation"]["s1"].startswith("The library")


def test_specialty_filters_require_matching_material_metadata():
    practice, run, _ = learner()
    assert len(run("start", material_id="campus_library", scope="type", specialty="conversation")["attempt"]["questions"]) == 2
    before = practice.snapshot()
    with pytest.raises(AppError, match="no_matching_questions"):
        run("start", material_id="campus_library", scope="type", specialty="news")
    assert practice.snapshot() == before
    assert len(run("start", material_id="campus_library", scope="skill", specialty="location")["attempt"]["questions"]) == 2


def test_unsubmitted_reference_is_available_only_to_connected_character_with_hint_guidance():
    practice, run, _ = learner()
    run("connect_chat", history_path="D:/history/original")
    hook = ListeningChatContext(practice, "zh_CN")
    hook.init_chat(SimpleNamespace(metadata={"historyPath": "D:/history/original"}))
    context = BeforeChatContext(messages=[{"role": "user", "content": "Give me a hint"}], tools=None, generation_kwargs={}, stream=True)
    hook.before_chat(context)
    facts = json.loads(context.messages[0]["content"])["cet_listening"]
    assert facts["reference_questions"][0]["answer"] == "C"
    assert "Thursday" in facts["reference_segments"][0]["text"]
    assert "answer" not in practice.snapshot()["attempt"]["questions"][0]
    assert context.learning_guidance_locale == "zh_CN"
    run("disconnect_chat")
    other = BeforeChatContext(messages=[], tools=None, generation_kwargs={}, stream=True)
    hook.before_chat(other)
    assert other.learning_guidance_locale is None and other.messages == []


def test_default_preferences_reject_bad_values_without_modifying_storage():
    settings = LearningSettings(InMemoryDocumentStore("settings", dict))
    assert settings.load()["companion_mode"] == "guided"
    settings.save({"pace": "exam", "companion_mode": "independent"})
    before = settings.load()
    with pytest.raises(AppError):
        settings.save({"pace": []})
    assert settings.load() == before


def test_import_upload_checks_order_size_and_cleans_completed_buffers(monkeypatch):
    importer = DocumentImport()
    token = importer.execute({"action": "begin", "size": 3})["upload_id"]
    with pytest.raises(AppError):
        importer.execute({"action": "chunk", "upload_id": token, "offset": 1, "data": "YWJj"})
    importer.execute({"action": "chunk", "upload_id": token, "offset": 0, "data": "YWJj"})
    monkeypatch.setattr(importer, "extract", lambda data, values: {"text": data.decode()})
    assert importer.execute({"action": "extract", "upload_id": token}) == {"text": "abc"}
    with pytest.raises(AppError, match="document_expired"):
        importer.execute({"action": "extract", "upload_id": token})
    with pytest.raises(AppError, match="document_limit"):
        importer.execute({"action": "begin", "size": 65 * 1024 * 1024})


def test_document_text_extraction_and_conservative_draft_do_not_invent_transcripts():
    fitz = pytest.importorskip("fitz")
    document = fitz.open()
    page = document.new_page()
    text = "Part II Listening Comprehension\nSection A Long Conversations\nQuestions 1 to 2 are based on the conversation.\n1. A) alpha\nB) beta\nC) gamma\nD) delta\n2. A) one\nB) two\nC) three\nD) four\nPart III Reading"
    page.insert_text((40, 40), text)
    result = DocumentImport().extract(document.tobytes(), {"page_start": 1, "page_end": 2})
    assert result["pages"] == 1 and result["ocr_pages"] == []
    draft = build_draft({"paper": result["text"], "reference": "1 A 2 B", "title": "Fixture", "audio_name": "test.mp3"})
    assert draft["question_count"] == 2 and draft["needs_transcript"]
    assert draft["material"]["segments"][0]["text"] == ""
    material = Material.model_validate(draft["material"])
    assert [q.answer for q in material.questions] == ["A", "B"]
    assert not material.timing_verified and not material.answers_verified
    assert all(q.group_id == "g1" for q in material.questions)


def test_missing_source_answers_are_not_counted_as_wrong_or_fabricated():
    practice, run, _ = learner()
    data = demo_material().model_dump(mode="json")
    data.update(id="unknown-answer", answers_verified=False)
    data["questions"][1]["answer"] = None
    run("import", material=data)
    run("start", material_id=data["id"])
    run("playback", state="playing", position=0)
    run("playback", state="paused", position=1)
    run("answer", question_id="q1", option="C")
    run("answer", question_id="q2", option="A")
    submitted = run("submit")["attempt"]
    assert submitted["score"] == 1 and submitted["graded_count"] == 1
    assert submitted["questions"][1]["answer"] is None
    assert submitted["questions"][1]["correct"] is None
    complete = run("complete")["review"]["records"][0]
    assert complete["wrong_ids"] == [] and complete["total"] == 1 and complete["question_count"] == 2


def test_legacy_review_attempt_can_complete_without_losing_saved_answers():
    practice, run, _ = learner()
    run("answer", question_id="q1", option="C")
    run("answer", question_id="q2", option="B")
    run("submit")
    practice.store.update(lambda data: {**data, "attempt": {key: value for key, value in data["attempt"].items() if key != "submitted_ids"}})
    assert run("complete")["attempt"]["phase"] == "completed"


def test_archive_failure_rolls_back_completion_and_summary_in_one_transaction(tmp_path):
    from core.storage.sqlite_engine import SqliteEngine
    from core.storage.stores.plugin_document_store import SqlitePluginDocumentStore, PLUGIN_DOCUMENT_MIGRATIONS
    engine = SqliteEngine("plugin-atomic-test", tmp_path / "plugin.db", migrations=PLUGIN_DOCUMENT_MIGRATIONS)
    engine.migrate()
    class FailingArchive:
        def save(self, attempt, retained_ids):
            raise ValueError("Archive write failed")
    try:
        practice = ListeningPractice(SqlitePluginDocumentStore(engine, "test.listening", "progress"), demo_material(), FailingArchive(), engine)
        def run(action, **payload):
            snapshot = practice.snapshot()
            return practice.execute({"command_id": uuid4().hex, "expected_version": snapshot["version"], "action": action,
                                     "payload": {"attempt_id": (snapshot["attempt"] or {}).get("id"), **payload}})
        run("start", material_id="campus_library")
        run("playback", state="playing", position=0)
        run("playback", state="paused", position=1)
        run("answer", question_id="q1", option="C")
        run("answer", question_id="q2", option="B")
        run("submit")
        before = practice.snapshot()
        with pytest.raises(AppError, match="invalid_command"):
            run("complete")
        assert practice.snapshot() == before
        assert practice.snapshot()["completed_count"] == 0
    finally:
        engine.close()
