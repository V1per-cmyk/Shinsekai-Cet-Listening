"""Deterministic practice commands over a narrow atomic DocumentStore."""

from __future__ import annotations

from copy import deepcopy
from contextlib import nullcontext
import json
import hashlib
import time
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from sdk.adapters.storage import DocumentStore
from sdk.exception.types import AppError
from .material import Material
from .training import select, selected_questions, groups, current_ids
from .study_tools import apply_study_tool, compare
from .learning_history import archive_attempt, archive_summary, summary


def material_revision(material):
    return hashlib.sha256(material.model_dump_json().encode("utf-8")).hexdigest()


class PracticeCommand(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    command_id: str = Field(min_length=1, max_length=100)
    expected_version: int = Field(ge=0)
    action: str = Field(min_length=1, max_length=40)
    payload: dict = Field(default_factory=dict)


def fail(code: str, status: int = 400):
    raise AppError(f"cet.{code}", http_status=status)


class ListeningPractice:
    def __init__(self, store: DocumentStore[dict], bundled: Material, history=None, unit_of_work=None, audio_store=None):
        self.store = store
        self.bundled = bundled
        self.history = history
        self.unit_of_work = unit_of_work
        self.audio_store = audio_store

    def _material(self, document, material_id):
        if material_id == self.bundled.id:
            return self.bundled
        raw = document.get("materials", {}).get(material_id)
        if raw is None:
            fail("material_missing", 404)
        return Material.model_validate(raw)

    def _active(self, document):
        attempt = document.get("attempt")
        if not attempt:
            fail("no_attempt", 409)
        material = self._material(document, attempt["material_id"])
        attempt.setdefault("submitted_ids", [q.id for q in material.questions] if attempt["phase"] != "answering" else [])
        return attempt, material

    def snapshot(self):
        return self.project(self.store.get())

    def project(self, document):
        materials = [self.bundled, *[Material.model_validate(m) for m in document.get("materials", {}).values()]]
        result = {
            "version": document.get("version", 0),
            "materials": [{"id": m.id, "title": m.title, "level": m.level, "source": m.source,
                           "bundled": m.id == self.bundled.id, "revision": material_revision(m),
                           "exam_session": m.exam_session,
                           "types": sorted({q.question_type for q in m.questions}),
                           "skills": sorted({tag for q in m.questions for tag in q.skills})} for m in materials],
            "completed_count": len(document.get("history", [])),
            "review": summary(document),
            "attempt": None,
        }
        if not document.get("attempt"):
            return result
        attempt, material = self._active(document)
        reviewed = attempt["phase"] != "answering"
        view = deepcopy(attempt)
        view["playing"] = bool(attempt.get("playing") and time.time() - attempt.get("last_tick", 0) < 10)
        view["title"] = material.title
        view["source"] = material.source
        view["audio_name"] = material.audio_name
        view["audio_sha256"] = material.audio_sha256
        view["audio_asset_id"] = material.audio_asset_id
        view["timing_verified"] = material.timing_verified
        view["answers_verified"] = material.answers_verified
        view["bundled"] = material.id == self.bundled.id
        segments_by_id = {segment.id: segment for segment in material.segments}
        view["annotations"] = [{**annotation, "text": segments_by_id[annotation["segment_id"]].text[annotation["start"]:annotation["end"]]}
                               for annotation in attempt.get("annotations", []) if annotation["segment_id"] in segments_by_id]
        chosen = selected_questions(attempt, material)
        ids = set(current_ids(attempt, material))
        parts = groups(attempt, material)
        view["group_count"] = len(parts)
        view["has_next"] = attempt.get("pace") == "piece" and attempt.get("group_index", 0) + 1 < len(parts)
        view["total_questions"] = len(chosen)
        evidence = {q.evidence for q in chosen if q.id in ids}
        view["dictation_segments"] = [{"id": s.id, "start": s.start, "end": s.end} for s in material.segments if s.id in evidence]
        view["dictation_results"] = {
            s.id: compare(s.text, attempt.get("sentence_dictation", {}).get(s.id, ""))
            for s in material.segments if reviewed and s.text.strip() and s.id in evidence and s.id in attempt.get("sentence_dictation", {})
        }
        view["segments"] = [
            {"id": s.id, "start": s.start, "end": s.end, **({"text": s.text, "translation": s.translation} if attempt.get("reveal") else {})}
            for s in material.segments if attempt.get("pace") != "piece" or s.id in evidence
        ]
        view["questions"] = []
        for question in chosen:
            if question.id not in ids:
                continue
            hint_level = attempt["hints"].get(question.id, 0)
            item = {"id": question.id, "prompt": question.prompt, "options": dict(question.options), "evidence": question.evidence}
            item["number"] = next(index + 1 for index, entry in enumerate(material.questions) if entry.id == question.id)
            item["hints"] = question.hints[:min(hint_level, 2)]
            item["hint_limit"] = len(question.hints)
            if hint_level >= 3:
                item["evidence_text"] = next(s.text for s in material.segments if s.id == question.evidence)
            if reviewed:
                item.update(answer=question.answer, explanation=question.explanation,
                            correct=attempt["answers"].get(question.id) == question.answer if question.answer else None)
            view["questions"].append(item)
        if reviewed:
            view["score"] = sum(q["correct"] is True for q in view["questions"])
            view["graded_count"] = sum(q["answer"] is not None for q in view["questions"])
        result["attempt"] = view
        return result

    def execute(self, raw):
        try:
            command = PracticeCommand.model_validate(raw)
        except ValidationError:
            fail("invalid_command")

        def mutate(document):
            if command.command_id in document.get("commands", []):
                return document
            if command.expected_version != document.get("version", 0):
                fail("stale_version", 409)
            self._apply(document, command.action, command.payload)
            document["version"] = document.get("version", 0) + 1
            document["commands"] = [*document.get("commands", []), command.command_id][-128:]
            return document

        try:
            with self.unit_of_work.atomic() if self.unit_of_work else nullcontext():
                document = self.store.update(mutate)
                if self.history and document.get("attempt", {}).get("phase") == "completed":
                    record = archive_attempt(document["attempt"], self._material(document, document["attempt"]["material_id"]))
                    self.history.save(record, {row["id"] for row in document.get("history", [])})
            return self.project(document)
        except (ValidationError, KeyError, TypeError, ValueError, OverflowError):
            fail("invalid_command")

    def _delete_material(self, document, payload):
        material_id = payload.get("material_id")
        if not isinstance(material_id, str) or not material_id:
            fail("invalid_command")
        if material_id == self.bundled.id:
            fail("bundled_material", 409)
        material = self._material(document, material_id)
        if payload.get("material_revision") != material_revision(material):
            fail("material_changed", 409)
        attempt = document.get("attempt")
        current = attempt if attempt and attempt["material_id"] == material_id else None
        if current and current["phase"] != "completed" and payload.get("discard_attempt_id") != current["id"]:
            fail("material_in_use", 409)
        if self.history:
            retained = {row["id"] for row in document.get("history", [])}
            for row in document.get("history", []):
                if row["material_id"] != material_id:
                    continue
                if current and current["id"] == row["id"]:
                    record = current
                else:
                    try:
                        record = self.history.get(row["id"])
                    except AppError as error:
                        if error.error_code != "cet.record_missing":
                            raise
                        continue
                self.history.save(archive_attempt(record, material), retained)
        if current:
            document.pop("attempt")
        del document["materials"][material_id]

    def _apply(self, document, action, payload):
        if action == "delete_material":
            self._delete_material(document, payload)
            return
        if action == "import":
            material = Material.model_validate(payload.get("material"))
            library = document.setdefault("materials", {})
            if material.id == self.bundled.id or material.id in library:
                fail("material_exists", 409)
            if material.exam_session and any(row.get("exam_session") == material.exam_session for row in library.values()):
                fail("session_exists", 409)
            if material.audio_asset_id:
                asset = self.audio_store.info(material.audio_asset_id) if self.audio_store else None
                if asset is None or asset.sha256 != material.audio_sha256:
                    fail("audio_asset_missing")
            if len(library) >= 32 or len(json.dumps(document, ensure_ascii=False).encode("utf-8")) + len(material.model_dump_json().encode("utf-8")) > 800000:
                fail("library_full")
            library[material.id] = material.model_dump(mode="json")
            return
        if action == "start":
            material = self._material(document, payload.get("material_id"))
            if payload.get("scope") in {"wrong", "marked"}:
                key = "wrong_ids" if payload["scope"] == "wrong" else "marked_ids"
                payload = {**payload, "review_question_ids": list({qid for row in document.get("history", []) if row["material_id"] == material.id for qid in row.get(key, [])})}
            mode = payload.get("mode", "practice")
            if mode not in {"practice", "intensive"}:
                fail("invalid_command")
            document["attempt"] = {
                "id": uuid4().hex, "material_id": material.id, "mode": mode,
                "phase": "answering", "answers": {}, "confidence": {}, "hints": {},
                "position": 0, "play_count": 0, "playing": False, "last_tick": 0,
                "bookmarks": [], "dictation": "", "reveal": False, "verified": False,
                "audio_fingerprint": "", "error_tags": [],
                **select(material, payload), "annotations": [], "sentence_dictation": {},
            }
            return
        attempt, material = self._active(document)
        if payload.get("attempt_id") != attempt["id"]:
            fail("attempt_changed", 409)
        question_ids = {q.id for q in material.questions}
        if apply_study_tool(attempt, material, action, payload):
            if attempt["phase"] == "completed":
                for row in document.get("history", []):
                    if row["id"] == attempt["id"]:
                        row.update(archive_summary(attempt, material))
            return
        if action == "connect_chat":
            history_path = payload.get("history_path")
            if not isinstance(history_path, str) or not history_path.strip() or len(history_path) > 2048:
                fail("chat_required", 409)
            attempt.update(
                chat_history_path=history_path, chat_enabled=True,
                discussion_question_id=attempt.get("discussion_question_id") or current_ids(attempt, material)[0],
            )
        elif action == "focus_question":
            question_id = payload.get("question_id")
            if question_id not in {q.id for q in selected_questions(attempt, material)}:
                fail("invalid_command")
            attempt["discussion_question_id"] = question_id
        elif action == "disconnect_chat":
            attempt["chat_enabled"] = False
        elif action == "next_group":
            if attempt["phase"] != "review" or attempt.get("pace") != "piece" or attempt.get("group_index", 0) + 1 >= len(groups(attempt, material)):
                fail("invalid_command")
            attempt.update(group_index=attempt.get("group_index", 0) + 1, phase="answering", reveal=False, verified=False)
            attempt["discussion_question_id"] = current_ids(attempt, material)[0]
        elif action == "answer":
            if attempt["phase"] != "answering":
                fail("already_submitted", 409)
            question_id, option = payload.get("question_id"), payload.get("option")
            if question_id not in current_ids(attempt, material) or question_id in attempt.get("submitted_ids", []) or option not in "ABCD" or len(option) != 1:
                fail("invalid_command")
            confidence = payload.get("confidence", "unsure")
            if confidence not in {"sure", "unsure", "guess"}:
                fail("invalid_command")
            attempt["answers"][question_id] = option
            attempt["confidence"][question_id] = confidence
        elif action == "hint":
            question_id = payload.get("question_id")
            if question_id not in question_ids:
                fail("invalid_command")
            attempt["hints"][question_id] = min(3, attempt["hints"].get(question_id, 0) + 1)
        elif action == "submit":
            if attempt["phase"] != "answering":
                fail("already_submitted", 409)
            if not set(current_ids(attempt, material)) <= set(attempt["answers"]):
                fail("incomplete")
            if not attempt["play_count"]:
                fail("listen_first")
            attempt.update(phase="review", playing=False)
            attempt["submitted_ids"] = list(dict.fromkeys([*attempt.get("submitted_ids", []), *current_ids(attempt, material)]))
            attempt["verification_baseline"] = attempt["play_count"]
        elif action == "playback":
            state = payload.get("state")
            if state not in {"playing", "paused", "ended"}:
                fail("invalid_command")
            position = payload.get("position", 0)
            if isinstance(position, bool) or not isinstance(position, (float, int)) or not 0 <= position < 86400:
                fail("invalid_command")
            if state == "playing" and not attempt["playing"]:
                attempt["play_count"] += 1
            attempt.update(playing=state == "playing", position=position, last_tick=time.time())
        elif action == "bind_audio":
            fingerprint = payload.get("sha256", "")
            import re
            if not isinstance(fingerprint, str) or not re.fullmatch(r"[0-9a-f]{64}", fingerprint):
                fail("invalid_command")
            expected = material.audio_sha256 or attempt["audio_fingerprint"]
            if expected and fingerprint != expected:
                fail("audio_mismatch")
            attempt["audio_fingerprint"] = fingerprint
        elif action == "bookmark":
            start, end = payload.get("start"), payload.get("end")
            if any(isinstance(v, bool) or not isinstance(v, (float, int)) for v in (start, end)) or not 0 <= start < end < 86400:
                fail("invalid_command")
            attempt["bookmarks"] = [*attempt["bookmarks"], {"start": start, "end": end}][-20:]
        elif action == "notes":
            text = payload.get("text", "")
            if not isinstance(text, str) or len(text) > 10000:
                fail("invalid_command")
            attempt["dictation"] = text
        elif action == "reveal":
            if attempt["phase"] == "answering":
                fail("submit_first", 409)
            attempt["reveal"] = not attempt["reveal"]
            attempt["verified"] = False
            attempt["verification_baseline"] = attempt["play_count"]
        elif action == "verify":
            if attempt["phase"] != "review" or attempt["reveal"]:
                fail("hide_transcript", 409)
            if attempt["play_count"] <= attempt.get("verification_baseline", attempt["play_count"]):
                fail("relisten_first", 409)
            attempt["verified"] = True
        elif action == "complete":
            if attempt["phase"] != "review":
                fail("submit_first", 409)
            if set(attempt.get("submitted_ids", [])) != {q.id for q in selected_questions(attempt, material)}:
                fail("incomplete", 409)
            tags = payload.get("error_tags", [])
            if not isinstance(tags, list) or any(tag not in {"vocabulary", "connected", "structure", "location", "distractor"} for tag in tags):
                fail("invalid_command")
            attempt.update(phase="completed", playing=False, error_tags=list(dict.fromkeys(tags)))
            result = self.project(document)["attempt"]
            record = {"id": attempt["id"], "material_id": material.id, "title": material.title,
                      "score": sum(attempt["answers"].get(q.id) == q.answer for q in selected_questions(attempt, material)),
                      "total": sum(q.answer is not None for q in selected_questions(attempt, material)),
                      "question_count": len(selected_questions(attempt, material)), "assisted": any(attempt["hints"].values()),
                      "completed_at": time.time(), "review_at": time.time() + 86400, "error_tags": tags}
            record.update(archive_summary(attempt, material))
            document["history"] = [*document.get("history", []), record][-100:]
        else:
            fail("unsupported")
