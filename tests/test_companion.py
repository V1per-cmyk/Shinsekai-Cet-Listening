import json
from types import SimpleNamespace
from uuid import uuid4

import pytest

from core.storage.in_memory import InMemoryDocumentStore
from sdk.exception.types import AppError
from cet_listening.behavior import ListeningBehavior
from cet_listening.companion import ListeningCompanion
from cet_listening.chat_context import ListeningChatContext
from sdk.hooks import BeforeChatContext
from cet_listening.demo import demo_material
from cet_listening.practice import ListeningPractice


@pytest.fixture
def learning():
    practice = ListeningPractice(InMemoryDocumentStore("companion", dict), demo_material())

    def command(action, **payload):
        payload.setdefault("attempt_id", (practice.snapshot()["attempt"] or {}).get("id"))
        return practice.execute({"command_id": uuid4().hex, "expected_version": practice.snapshot()["version"], "action": action, "payload": payload})

    command("start", material_id="campus_library")
    calls = []
    companion = ListeningCompanion(practice, SimpleNamespace(submit_text=calls.append))
    values = {"attempt_id": practice.snapshot()["attempt"]["id"], "question_id": "q1"}
    return practice, command, companion, values, calls


def test_question_forwarding_does_not_disclose_unsubmitted_solutions(learning):
    practice, command, companion, values, calls = learning
    values["question"] = "{question.__class__}"
    companion.ask(values)
    facts = json.loads(calls[0])
    assert facts["request"] == "{question.__class__}"
    assert "answer" not in facts["question"]
    assert "explanation" not in facts["question"]
    assert "evidence_text" not in facts["question"]
    assert practice.snapshot()["attempt"]["phase"] == "answering"


def test_character_can_discuss_disclosed_solution_after_submission(learning):
    _, command, companion, values, calls = learning
    command("playback", state="playing", position=0)
    command("playback", state="paused", position=20)
    command("answer", question_id="q1", option="C")
    command("answer", question_id="q2", option="B")
    command("submit")
    companion.ask(values)
    assert json.loads(calls[0])["question"]["answer"] == "C"
    assert "Thursday" in json.loads(calls[0])["question"]["explanation"]


def test_rejects_playing_and_stale_attempt_requests(learning):
    _, command, companion, values, calls = learning
    command("playback", state="playing", position=1)
    with pytest.raises(AppError, match="host_busy"):
        companion.ask(values)
    command("start", material_id="campus_library")
    with pytest.raises(AppError, match="stale_version"):
        companion.ask(values)
    assert not calls


def test_no_chat_produces_localizable_error(learning):
    practice, _, _, values, _ = learning
    def unavailable(text):
        raise RuntimeError("No active runtime")
    with pytest.raises(AppError, match="chat_required"):
        ListeningCompanion(practice, SimpleNamespace(submit_text=unavailable)).ask(values)


def test_legacy_behavior_keeps_normal_chat_available(learning):
    practice, *_ = learning
    behavior = ListeningBehavior(practice, lambda key: key)
    assert behavior.describe_state({}, 0).stage_policy.allow_free_text_interject
    assert behavior.on_user_input("hello", state={}, state_version=0, branch_id="main", runtime=None) is None


def chat_turn(hook, text="What should I listen for?"):
    context = BeforeChatContext(messages=[{"role": "user", "content": text}], tools=None, generation_kwargs={}, stream=True)
    hook.before_chat(context)
    return context.messages


def connected_chat(learning):
    practice, command, *_ = learning
    hook = ListeningChatContext(practice)
    hook.init_chat(SimpleNamespace(metadata={"historyPath": "D:/chats/original"}))
    command("connect_chat", history_path="D:/chats/original")
    return hook


def test_direct_chat_receives_live_public_study_data_without_rewriting_user_text(learning):
    hook = connected_chat(learning)
    _, command, *_ = learning
    command("notes", text="Thursday {keep literal}")
    command("answer", question_id="q1", option="A")
    command("focus_question", question_id="q2")
    messages = chat_turn(hook, "Why am I confused?")
    facts = json.loads(messages[0]["content"])["cet_listening"]
    assert facts["notes"] == "Thursday {keep literal}"
    assert facts["selected_options"] == {"q1": "A"}
    assert facts["discussion_question_id"] == "q2"
    assert facts["phase"] == "answering"
    assert all("answer" not in question and "explanation" not in question for question in facts["questions"])
    assert facts["disclosed_segments"] == []
    assert messages[-1] == {"role": "user", "content": "Why am I confused?"}


def test_chat_context_follows_submission_instead_of_caching_hidden_or_old_answers(learning):
    hook = connected_chat(learning)
    _, command, *_ = learning
    command("playback", state="playing", position=0)
    command("playback", state="paused", position=20)
    command("answer", question_id="q1", option="C")
    command("answer", question_id="q2", option="B")
    command("submit")
    facts = json.loads(chat_turn(hook)[0]["content"])["cet_listening"]
    assert facts["phase"] == "review"
    assert facts["questions"][0]["answer"] == "C"
    assert "Thursday" in facts["questions"][0]["explanation"]


def test_study_context_does_not_leak_to_another_chat_or_after_disconnecting(learning):
    hook = connected_chat(learning)
    _, command, *_ = learning
    hook.init_chat(SimpleNamespace(metadata={"historyPath": "D:/chats/another"}))
    assert len(chat_turn(hook)) == 1
    hook.init_chat(SimpleNamespace(metadata={"historyPath": "D:/chats/original"}))
    command("disconnect_chat")
    assert len(chat_turn(hook)) == 1
    command("connect_chat", history_path="D:/chats/original")
    assert len(chat_turn(hook)) == 2
    command("start", material_id="campus_library")
    assert len(chat_turn(hook)) == 1


def test_chat_context_requires_explicit_launch_and_valid_topic(learning):
    practice, command, *_ = learning
    hook = ListeningChatContext(practice)
    hook.init_chat(SimpleNamespace(metadata={"historyPath": "D:/chats/original"}))
    assert len(chat_turn(hook)) == 1
    with pytest.raises(AppError, match="chat_required"):
        command("connect_chat", history_path="")
    with pytest.raises(AppError, match="invalid_command"):
        command("focus_question", question_id="missing")
