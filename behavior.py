"""Optional character-stage attachment; practice records live outside chat branches."""

from sdk.session_behavior import (
    BaseSessionBehavior, BehaviorStateEnvelope, BehaviorTransition,
    InteractionPolicy,
)
from sdk.exception.types import AppError


class ListeningBehavior(BaseSessionBehavior):
    behavior_id = "cet_listening.practice"

    def __init__(self, practice, translate, character_names=()):
        self.practice = practice
        self.translate = translate
        self.character_names = character_names
        self.runtime = None

    def on_runtime_bound(self, runtime):
        self.runtime = runtime

    def describe_state(self, state, state_version):
        attempt = self.practice.snapshot().get("attempt") or {}
        return BehaviorStateEnvelope(
            behavior_id=self.behavior_id,
            state_version=state_version,
            stage_policy=InteractionPolicy(
                playback_end_action="idle", allow_free_text_interject=True, window_topbar="show",
            ),
            hud={"phase": attempt.get("phase", "ready"), "title": attempt.get("title", "")},
        )

    def on_session_ready(self, *, state, state_version, branch_id, runtime):
        runtime.present_plugin_page(
            "setup", title=self.translate("setupTitle"), mode="layer", slot="floating",
        )
        return None

    def on_user_input(self, text, *, attachments=(), state, state_version, branch_id, runtime):
        return None

    def handle_command(self, command, *, state, state_version, branch_id):
        # This behavior deliberately has no independent mutable practice state.
        # A chat rollback cannot erase or duplicate a learning record.
        if command.action != "explain":
            return super().handle_command(command, state=state, state_version=state_version, branch_id=branch_id)
        attempt = self.practice.snapshot().get("attempt")
        if not attempt or attempt["phase"] == "answering":
            raise AppError("cet.submit_first", http_status=409)
        if attempt["playing"]:
            raise AppError("cet.host_busy", http_status=409)
        question = next((q for q in attempt["questions"] if q["id"] == command.payload.get("question_id")), None)
        if question is None or not self.runtime or not self.character_names:
            raise AppError("cet.invalid_command", http_status=400)
        self.runtime.deliver_dialogs([{"name": self.character_names[0], "text": question["explanation"]}])
        return BehaviorTransition(next_state={"last_explanation": command.command_id})
