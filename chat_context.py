"""Live disclosed study data for turns typed in the existing character chat."""

import json
import os.path


class ListeningChatContext:
    def __init__(self, practice, language="en"):
        self.practice = practice
        self.history_path = ""
        self.language = language

    def init_chat(self, context):
        self.history_path = self._key(context.metadata.get("historyPath"))

    @staticmethod
    def _key(path):
        return os.path.normcase(os.path.normpath(path)) if isinstance(path, str) and path.strip() else ""

    def before_chat(self, context):
        attempt = self.practice.snapshot().get("attempt")
        if not attempt or not self.history_path:
            return
        if self._key(attempt.get("chat_history_path")) != self.history_path or not attempt.get("chat_enabled"):
            return
        context.learning_guidance_locale = self.language
        _, material = self.practice._active(self.practice.store.get())
        # Only the deterministic public projection is used. This is dynamic task
        # data, not a system instruction, and is never added to saved chat history.
        facts = {
            "material": attempt["title"],
            "phase": attempt["phase"],
            "position_seconds": attempt["position"],
            "discussion_question_id": attempt.get("discussion_question_id"),
            "questions": attempt["questions"],
            "selected_options": attempt["answers"],
            "notes": attempt["dictation"],
            "disclosed_segments": [segment for segment in attempt["segments"] if "text" in segment],
            "reference_questions": [q.model_dump(mode="json") for q in material.questions if q.id in attempt.get("question_ids", [q.id for q in material.questions])],
            "reference_segments": [segment.model_dump(mode="json") for segment in material.segments],
            "companion_mode": attempt.get("companion_mode", "independent"),
            "pace": attempt.get("pace", "exam"),
            "answers_verified": material.answers_verified,
            "timing_verified": material.timing_verified,
            "annotations": attempt.get("annotations", []),
        }
        # Keep the user's own words last; answers follow the normal character
        # pipeline, including its formatting, playback and conversation history.
        index = next(
            (i for i in range(len(context.messages) - 1, -1, -1) if context.messages[i].get("role") == "user"),
            len(context.messages),
        )
        context.messages.insert(index, {"role": "user", "content": json.dumps({"cet_listening": facts}, ensure_ascii=False)})
