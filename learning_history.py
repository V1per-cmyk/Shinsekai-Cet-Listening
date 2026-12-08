"""Full attempt archives and cross-session practice summaries over SDK documents."""

from copy import deepcopy
import hashlib

from sdk.exception.types import AppError
from .training import selected_questions


def archive_attempt(attempt, material):
    """Retain reference content independently of the removable local library."""
    record = deepcopy(attempt)
    record.setdefault("title", material.title)
    record.setdefault("source", material.source)
    record.setdefault("questions", [q.model_dump(mode="json") for q in selected_questions(attempt, material)])
    record.setdefault("segments", [s.model_dump(mode="json") for s in material.segments])
    return record


class LearningHistory:
    def __init__(self, stores):
        self.stores = stores

    def _store(self, attempt_id):
        return self.stores[int(hashlib.sha256(attempt_id.encode()).hexdigest()[:8], 16) % len(self.stores)]

    def save(self, attempt, retained_ids):
        if not self.stores:
            return
        record = deepcopy(attempt)
        def update(document):
            rows = {key: value for key, value in document.get("records", {}).items() if key in retained_ids}
            rows[record["id"]] = record
            return {"records": rows}
        self._store(record["id"]).update(update)

    def get(self, record_id):
        if not isinstance(record_id, str) or not self.stores:
            raise AppError("cet.record_missing", http_status=404)
        record = self._store(record_id).get().get("records", {}).get(record_id)
        if record is None:
            raise AppError("cet.record_missing", http_status=404)
        return deepcopy(record)


def summary(document):
    rows = document.get("history", [])
    skills = {}
    for row in rows:
        for key in row.get("error_tags", []):
            skills[key] = skills.get(key, 0) + 1
    return {"records": list(reversed(rows)), "weaknesses": sorted(skills, key=lambda key: -skills[key]),
            "skill_counts": skills, "completed": len(rows)}


def archive_summary(attempt, material):
    questions = selected_questions(attempt, material)
    wrong = [q.id for q in questions if q.answer is not None and attempt["answers"].get(q.id) != q.answer]
    tags = list(dict.fromkeys([*attempt.get("error_tags", []), *[tag for q in questions if q.id in wrong for tag in q.skills]]))
    marked_segments = {a["segment_id"] for a in attempt.get("annotations", [])}
    marked = [q.id for q in questions if q.evidence in marked_segments]
    if marked_segments and not marked:
        marked = [q.id for q in questions]
    return {"wrong_ids": wrong, "marked_ids": marked, "error_tags": tags,
            "annotation_count": len(attempt.get("annotations", [])),
            "dictation_count": len(attempt.get("sentence_dictation", {}))}
