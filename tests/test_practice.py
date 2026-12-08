from pathlib import Path
import json
from types import SimpleNamespace
from uuid import uuid4

import pytest

from core.storage.in_memory import InMemoryDocumentStore
from sdk.exception.types import AppError
from sdk.session_behavior import BehaviorCommand
from cet_listening.behavior import ListeningBehavior
from cet_listening.demo import demo_material
from cet_listening.material import Material
from cet_listening.practice import ListeningPractice


@pytest.fixture
def practice():
    return ListeningPractice(InMemoryDocumentStore("practice", dict), demo_material())


def run(practice, action, **payload):
    if action not in {"start", "import"}:
        payload.setdefault("attempt_id", (practice.snapshot().get("attempt") or {}).get("id"))
    return practice.execute({"command_id": uuid4().hex, "expected_version": practice.snapshot()["version"], "action": action, "payload": payload})


def start(practice):
    return run(practice, "start", material_id="campus_library")


def submitted(practice):
    start(practice)
    run(practice, "playback", state="playing", position=0)
    run(practice, "playback", state="paused", position=20)
    run(practice, "answer", question_id="q1", option="C", confidence="sure")
    run(practice, "answer", question_id="q2", option="A")
    return run(practice, "submit")


def test_hidden_answers_transcript_and_gradual_hints(practice):
    view = start(practice)["attempt"]
    assert all("answer" not in q and "explanation" not in q for q in view["questions"])
    assert all("text" not in segment for segment in view["segments"])
    assert "score" not in view
    view["questions"][0]["options"]["A"] = "A modified snapshot"
    assert practice.snapshot()["attempt"]["questions"][0]["options"]["A"] == "Tuesday morning"
    first = run(practice, "hint", question_id="q1")["attempt"]["questions"][0]
    assert len(first["hints"]) == 1 and "evidence_text" not in first
    run(practice, "hint", question_id="q1")
    third = run(practice, "hint", question_id="q1")["attempt"]["questions"][0]
    assert len(third["hints"]) == 2 and third["evidence_text"]
    assert "answer" not in third
    assert "text" not in practice.snapshot()["attempt"]["segments"][1]


def test_submit_and_self_assessed_verification(practice):
    view = submitted(practice)["attempt"]
    assert view["score"] == 1
    assert view["questions"][0]["answer"] == "C"
    with pytest.raises(AppError, match="relisten_first"):
        run(practice, "verify")
    run(practice, "reveal")
    assert practice.snapshot()["attempt"]["segments"][0]["text"]
    with pytest.raises(AppError, match="hide_transcript"):
        run(practice, "verify")
    run(practice, "reveal")
    run(practice, "playback", state="playing", position=0)
    run(practice, "playback", state="ended", position=20.5)
    run(practice, "verify")
    result = run(practice, "complete", error_tags=["distractor"])
    assert result["attempt"]["phase"] == "completed" and result["completed_count"] == 1
    with pytest.raises(AppError):
        run(practice, "complete")
    assert practice.snapshot()["completed_count"] == 1


def test_idempotency_stale_commands_and_resumption(practice):
    start(practice)
    command = {"command_id": "retry", "expected_version": practice.snapshot()["version"], "action": "hint", "payload": {"question_id": "q1", "attempt_id": practice.snapshot()["attempt"]["id"]}}
    first = practice.execute(command)
    assert practice.execute(command) == first
    with pytest.raises(AppError, match="stale_version"):
        practice.execute({**command, "command_id": "stale"})
    run(practice, "notes", text="{untrusted} <script>not executed</script>")
    run(practice, "playback", state="paused", position=8.5)
    resumed = ListeningPractice(practice.store, demo_material()).snapshot()["attempt"]
    assert resumed["position"] == 8.5 and resumed["dictation"].startswith("{untrusted}")
    assert resumed["hints"]["q1"] == 1


@pytest.mark.parametrize("action,payload,code", [
    ("reveal", {}, "submit_first"),
    ("submit", {}, "incomplete"),
    ("answer", {"question_id": "bad", "option": "A"}, "invalid_command"),
    ("answer", {"question_id": "q1", "option": "AA"}, "invalid_command"),
    ("answer", {"question_id": "q1", "option": None}, "invalid_command"),
    ("playback", {"state": "playing", "position": float("nan")}, "invalid_command"),
    ("bookmark", {"start": 5, "end": 2}, "invalid_command"),
    ("notes", {"text": "x" * 10001}, "invalid_command"),
    ("hint", {"question_id": "bad"}, "invalid_command"),
    ("unknown", {}, "unsupported"),
])
def test_invalid_commands_do_not_change_state(practice, action, payload, code):
    start(practice)
    before = practice.snapshot()
    with pytest.raises(AppError, match=code):
        run(practice, action, **payload)
    assert practice.snapshot() == before


def test_audio_identity_and_import(practice):
    material = demo_material().model_dump()
    material.update(id="private", audio_sha256="a" * 64, timing_verified=False)
    run(practice, "import", material=material)
    with pytest.raises(AppError, match="material_exists"):
        run(practice, "import", material=material)
    run(practice, "start", material_id="private")
    with pytest.raises(AppError, match="audio_mismatch"):
        run(practice, "bind_audio", sha256="b" * 64)
    run(practice, "bind_audio", sha256="a" * 64)
    assert not practice.snapshot()["attempt"]["timing_verified"]
    assert practice.snapshot()["attempt"]["audio_fingerprint"] == "a" * 64


def test_material_validation_rejects_missing_evidence_and_bad_ranges():
    material = demo_material().model_dump()
    material["questions"][0]["evidence"] = "missing"
    with pytest.raises(ValueError):
        Material.model_validate(material)
    material = demo_material().model_dump()
    material["segments"][0]["end"] = -1
    with pytest.raises(ValueError):
        Material.model_validate(material)


def test_character_explanations_require_submission_and_stopped_audio(practice):
    calls = []
    behavior = ListeningBehavior(practice, lambda key: key, ("Study partner",))
    behavior.on_runtime_bound(SimpleNamespace(deliver_dialogs=calls.append))
    command = BehaviorCommand("explain-1", "explain", 0, {"question_id": "q1"})
    start(practice)
    with pytest.raises(AppError, match="submit_first"):
        behavior.handle_command(command, state={}, state_version=0, branch_id="main")
    submitted(practice)
    run(practice, "playback", state="playing", position=0)
    with pytest.raises(AppError, match="host_busy"):
        behavior.handle_command(command, state={}, state_version=0, branch_id="main")
    run(practice, "playback", state="paused", position=2)
    behavior.handle_command(command, state={}, state_version=0, branch_id="main")
    assert calls[0][0]["name"] == "Study partner"
    assert "Thursday" in calls[0][0]["text"]


def test_locale_keys_match():
    folder = Path(__file__).parents[1] / "frontend" / "locales"
    dictionaries = [json.loads(path.read_text(encoding="utf-8")) for path in folder.glob("*.json")]
    assert len(dictionaries) == 3
    assert all(set(d) == set(dictionaries[0]) for d in dictionaries)


def test_late_audio_checkpoint_cannot_modify_a_replacement_attempt(practice):
    old_id = start(practice)["attempt"]["id"]
    start(practice)
    before = practice.snapshot()
    with pytest.raises(AppError, match="attempt_changed"):
        run(practice, "playback", state="playing", position=30, attempt_id=old_id)
    assert practice.snapshot() == before
