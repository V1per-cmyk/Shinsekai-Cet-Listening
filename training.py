"""Selection and grouping independent of playback, chat and persistence."""

from sdk.exception.types import AppError


def selected_questions(attempt, material):
    ids = attempt.get("question_ids")
    return [q for q in material.questions if ids is None or q.id in ids]


def groups(attempt, material):
    result = {}
    for q in selected_questions(attempt, material):
        result.setdefault(q.group_id or q.evidence, []).append(q.id)
    return list(result.values())


def current_ids(attempt, material):
    parts = groups(attempt, material)
    if attempt.get("pace") != "piece":
        return [q.id for q in selected_questions(attempt, material)]
    return parts[min(attempt.get("group_index", 0), len(parts) - 1)]


def select(material, payload):
    scope = payload.get("scope", "full")
    pace = payload.get("pace", "exam")
    companion_mode = payload.get("companion_mode", "independent")
    if scope not in {"full", "type", "skill", "wrong", "marked"} or pace not in {"exam", "piece"} or companion_mode not in {"guided", "independent"}:
        raise AppError("cet.invalid_command", http_status=400)
    questions = list(material.questions)
    if scope == "type":
        questions = [q for q in questions if q.question_type == payload.get("specialty")]
    elif scope == "skill":
        questions = [q for q in questions if payload.get("specialty") in q.skills]
    elif scope in {"wrong", "marked"}:
        ids = payload.get("review_question_ids", [])
        questions = [q for q in questions if q.id in ids]
    if not questions:
        raise AppError("cet.no_matching_questions", http_status=409)
    return {"scope": scope, "pace": pace, "companion_mode": companion_mode,
            "question_ids": [q.id for q in questions], "group_index": 0, "submitted_ids": []}
