from pathlib import Path
from types import SimpleNamespace

from core.storage.in_memory import InMemoryDocumentStore, NoopUnitOfWork
from sdk.session_behavior import SessionBehaviorInitContext, SessionLaunchContext
from sdk.session_setup import serialize_session_setup_spec
from sdk.ui_extensions import validate_frontend_action_contribution

from cet_listening.plugin import CetListeningPlugin


def registered_plugin():
    pages, actions, behaviors = [], [], []
    registry = SimpleNamespace(
        document_store=lambda name: InMemoryDocumentStore(name, dict),
        unit_of_work=NoopUnitOfWork,
        frontend_user_input=lambda: SimpleNamespace(submit_text=lambda text: None),
        register_frontend_config_page=lambda contribution: None,
        register_frontend_page=pages.append,
        register_frontend_chat_ui=actions.append,
        register_session_behavior=behaviors.append,
        register_init_chat_hook=lambda hook: None,
        register_before_chat_hook=lambda hook: None,
    )
    plugin = CetListeningPlugin()
    plugin.initialize(registry, Path(__file__).parents[1], SimpleNamespace(ui_language="en"))
    return pages, actions, behaviors


def test_no_extra_learning_entry_in_sidebar_or_session_behavior_picker():
    pages, _, behaviors = registered_plugin()
    assert not behaviors
    assert not any(page.show_in_sidebar for page in pages)
    assert {page.page_id for page in pages if page.show_in_plugin_detail} == {"settings"}


def test_toolbar_opens_a_registered_floating_layer_without_replacing_the_character():
    pages, actions, _ = registered_plugin()
    contribution = validate_frontend_action_contribution(actions[0], 128)
    assert contribution.action["page_id"] in {page.page_id for page in pages}
    assert contribution.slot == "chat-top-toolbar"
    assert contribution.action["mode"] == "layer"
    assert contribution.action["slot"] == "floating"
    assert not contribution.action.get("replaces")


def test_toolbar_is_the_single_learning_launcher_and_targets_current_selection():
    pages, actions, _ = registered_plugin()
    assert len(actions) == 1
    assert actions[0].action["page_id"] == "setup"
    assert next(page for page in pages if page.page_id == "settings").kind == "settings"
    assert not next(page for page in pages if page.page_id == "setup").show_in_plugin_detail
