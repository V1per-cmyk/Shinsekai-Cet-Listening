"""Public SDK registration for a self-contained listening practice page."""

from pathlib import Path

from sdk.plugin import PluginBase
from sdk.types import FrontendChatUIContribution, FrontendConfigAction, FrontendConfigContribution, FrontendPageContribution
from sdk.ui_extensions import load_plugin_locales

from .demo import demo_material
from .practice import ListeningPractice
from .companion import ListeningCompanion
from .chat_context import ListeningChatContext
from .learning_history import LearningHistory
from .settings import LearningSettings
from .document_import import DocumentImport
from .import_draft import build_draft
from .audio_library import AudioLibrary


class CetListeningPlugin(PluginBase):
    plugin_id = "studio.shinsekai.cet-listening"
    plugin_version = "0.5.1"
    plugin_name = "CET Listening Companion"
    plugin_author = "V1per-cmyk"
    plugin_description = "Listening practice, evidence replay, graduated hints and persistent progress."

    def initialize(self, register, plugin_root, host):
        frontend = Path(__file__).parent / "frontend"
        locales = load_plugin_locales(frontend / "locales")
        history = LearningHistory([register.document_store(f"archive_{i}") for i in range(64)])
        unit = register.unit_of_work()
        blobs = register.blob_store("listening_audio") if hasattr(register, "blob_store") else None
        self.practice = ListeningPractice(register.document_store("listening"), demo_material(), history, unit, blobs)
        audio = AudioLibrary(blobs, self.practice, unit)
        settings = LearningSettings(register.document_store("settings"))
        importer = DocumentImport()
        self.chat_context = ListeningChatContext(self.practice, host.ui_language)
        register.register_init_chat_hook(self.chat_context.init_chat)
        register.register_before_chat_hook(self.chat_context.before_chat)
        companion = ListeningCompanion(self.practice, register.frontend_user_input())
        def snapshot(_values):
            return {**self.practice.snapshot(), "settings": settings.load(), "setup_guide_dismissed": settings.guide_dismissed()}
        def record(values):
            stored = history.get(values.get("record_id"))
            if "questions" in stored and "segments" in stored:
                return stored
            return self.practice.project({**self.practice.store.get(), "attempt": {**stored, "pace": "exam", "reveal": True}})["attempt"]
        register.register_frontend_config_page(FrontendConfigContribution(
            page_id="settings", title="CET Listening Companion", kind="settings", schema=[],
            load_values=settings.load, save_values=settings.save, i18n=locales,
            actions=[
                FrontendConfigAction(id="snapshot", label="Refresh", run=snapshot),
                FrontendConfigAction(id="command", label="Practice", run=lambda values: self.practice.execute(values)),
                FrontendConfigAction(id="companion", label="Ask character", run=companion.ask),
                FrontendConfigAction(id="settings", label="Settings", run=settings.save),
                FrontendConfigAction(id="dismiss_guide", label="Dismiss guide", run=settings.dismiss_guide),
                FrontendConfigAction(id="document", label="Document", run=importer.execute),
                FrontendConfigAction(id="audio", label="Audio", run=audio.execute),
                FrontendConfigAction(id="record", label="Record", run=record),
                FrontendConfigAction(id="draft", label="Draft", run=build_draft),
            ],
        ))
        register.register_frontend_page(FrontendPageContribution(
            page_id="practice", title="CET Listening Companion", kind="tools",
            entry=(frontend / "index.html").as_posix(), show_in_sidebar=False,
            nav_icon="book", i18n=locales, show_in_plugin_detail=False,
        ))
        register.register_frontend_page(FrontendPageContribution(
            page_id="setup", title="CET Listening Companion", kind="tools",
            entry=(frontend / "setup.html").as_posix(), show_in_sidebar=False,
            nav_icon="book", i18n=locales, show_in_plugin_detail=False,
        ))
        register.register_frontend_page(FrontendPageContribution(
            page_id="settings", title="CET Listening Companion", kind="settings",
            entry=(frontend / "settings.html").as_posix(), show_in_sidebar=False,
            nav_icon="book", i18n=locales,
        ))
        register.register_frontend_chat_ui(FrontendChatUIContribution(
            contribution_id="start-listening", slot="chat-top-toolbar", title="CET Listening Companion",
            action={"type": "open-plugin-page", "page_id": "setup", "mode": "layer", "slot": "floating"},
            icon="book", presentation="icon-only", order=25, i18n=locales,
        ))
