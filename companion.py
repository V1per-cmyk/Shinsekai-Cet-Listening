"""Forward only disclosed learning facts through the ordinary character chat."""

import json

from sdk.exception.types import AppError


class ListeningCompanion:
    def __init__(self, practice, user_input):
        self.practice = practice
        self.user_input = user_input

    def ask(self, values):
        attempt = self.practice.snapshot().get("attempt")
        if not attempt:
            raise AppError("cet.no_attempt", http_status=409)
        if values.get("attempt_id") != attempt["id"]:
            raise AppError("cet.stale_version", http_status=409)
        if attempt["playing"]:
            raise AppError("cet.host_busy", http_status=409)
        if values.get("event") or values.get("annotation_id"):
            if not attempt.get("chat_enabled"):
                raise AppError("cet.chat_required", http_status=409)
            query = str(values.get("question") or "").strip()
            if values.get("annotation_id"):
                annotation = next((a for a in attempt.get("annotations", []) if a["id"] == values["annotation_id"]), None)
                if not annotation:
                    raise AppError("cet.invalid_command", http_status=400)
                _, material = self.practice._active(self.practice.store.get())
                segment = next(s for s in material.segments if s.id == annotation["segment_id"])
                query = segment.text[annotation["start"]:annotation["end"]] + ("\n" + query if query else "")
            elif values.get("event") not in {"start", "submit", "next_group", "complete"}:
                raise AppError("cet.invalid_command", http_status=400)
            if not query or len(query) > 4000:
                raise AppError("cet.invalid_command", http_status=400)
            try:
                self.user_input.submit_text(query)
            except RuntimeError as exc:
                raise AppError("cet.chat_required", http_status=409) from exc
            return {"submitted": True}
        question = next((q for q in attempt["questions"] if q["id"] == values.get("question_id")), None)
        if not question:
            raise AppError("cet.invalid_command", http_status=400)
        query = str(values.get("question") or "").strip()
        if len(query) > 2000:
            raise AppError("cet.invalid_command", http_status=400)
        # This is user-provided task data, not a system prompt. Hidden solutions
        # never leave the deterministic practice projection before submission.
        facts = {
            "request": "explain_listening_question" if not query else query,
            "material": attempt["title"], "phase": attempt["phase"],
            "question": question, "selected_option": attempt["answers"].get(question["id"]),
        }
        try:
            self.user_input.submit_text(json.dumps(facts, ensure_ascii=False))
        except RuntimeError as exc:
            raise AppError("cet.chat_required", http_status=409) from exc
        return {"submitted": True}
