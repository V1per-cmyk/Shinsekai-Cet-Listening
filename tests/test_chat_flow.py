"""Exercise the registered SDK hooks with the host's actual init metadata shape."""

from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import json

from core.storage.in_memory import InMemoryDocumentStore, NoopUnitOfWork
from sdk.chat_init import ChatInitService, InitChatContext
from sdk.hooks import BeforeChatContext
from sdk.register import PluginCapabilityRegistry
import sdk.register.storage as storage_registration

from cet_listening.plugin import CetListeningPlugin


def test_toolbar_launch_connects_study_to_existing_chat_through_registered_hooks(monkeypatch):
    store = InMemoryDocumentStore("listening", dict)
    monkeypatch.setattr(storage_registration, "_document_for_plugin", lambda *_: store)
    monkeypatch.setattr(storage_registration, "_unit_of_work_for_plugin", lambda *_: NoopUnitOfWork())
    monkeypatch.setattr(storage_registration, "_blobs_for_plugin", lambda *_: None)
    registry = PluginCapabilityRegistry()
    registry.set_settings_ui_plugin_context(CetListeningPlugin.plugin_id, CetListeningPlugin.plugin_version)
    plugin = CetListeningPlugin()
    plugin.initialize(registry, Path(__file__).parents[1], SimpleNamespace(ui_language="en"))
    registry.clear_settings_ui_plugin_context()
    assert not any(page.show_in_sidebar for page in registry.frontend_page_contributions)
    assert registry.frontend_chat_ui_contributions[0].slot == "chat-top-toolbar"
    actions = {action.id: action.run for action in registry.frontend_config_contributions[0].actions}

    def command(action, **payload):
        snapshot = actions["snapshot"]({})
        return actions["command"]({
            "command_id": uuid4().hex, "expected_version": snapshot["version"], "action": action,
            "payload": {"attempt_id": (snapshot["attempt"] or {}).get("id"), **payload},
        })

    # main currently supplies historyPath metadata, without InitChatContext.session_id.
    registry.hook_dispatcher.dispatch_init_chat(InitChatContext(
        service=ChatInitService(), metadata={"historyPath": "D:/chats/original"},
    ))
    command("start", material_id="campus_library")
    command("connect_chat", history_path="D:\\chats\\original")
    command("focus_question", question_id="q2")
    original = {"role": "user", "content": "Can you help me with this question?"}
    context = BeforeChatContext(messages=[original.copy()], tools=None, generation_kwargs={}, stream=True)
    registry.hook_dispatcher.dispatch_before_chat(context)
    assert context.messages[-1] == original
    facts = json.loads(context.messages[0]["content"])["cet_listening"]
    assert facts["discussion_question_id"] == "q2"
    assert facts["material"] == plugin.practice.bundled.title
    assert all("answer" not in question for question in facts["questions"])
    command("disconnect_chat")
    context = BeforeChatContext(messages=[original.copy()], tools=None, generation_kwargs={}, stream=True)
    registry.hook_dispatcher.dispatch_before_chat(context)
    assert context.messages == [original]
