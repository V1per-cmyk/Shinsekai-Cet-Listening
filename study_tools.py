"""Validated transcript annotations and sentence dictation without model calls."""

import difflib
import re
from uuid import uuid4

from sdk.exception.types import AppError


def reject():
    raise AppError("cet.invalid_command", http_status=400)


def compare(reference, typed):
    expected = re.findall(r"[\w]+(?:['’][\w]+)*", reference.casefold())
    actual = re.findall(r"[\w]+(?:['’][\w]+)*", typed.casefold())
    matcher = difflib.SequenceMatcher(a=expected, b=actual, autojunk=False)
    return {"accuracy": round(matcher.ratio() * 100), "parts": [
        {"kind": kind, "expected": " ".join(expected[a:b]), "actual": " ".join(actual[c:d])}
        for kind, a, b, c, d in matcher.get_opcodes()
    ]}


def apply_study_tool(attempt, material, action, payload):
    if action not in {"annotate", "remove_annotation", "sentence_dictation"}:
        return False
    segments = {s.id: s for s in material.segments}
    if action == "remove_annotation":
        attempt["annotations"] = [a for a in attempt.get("annotations", []) if a["id"] != payload.get("annotation_id")]
        return True
    segment = segments.get(payload.get("segment_id"))
    if segment is None:
        reject()
    if action == "sentence_dictation":
        text = payload.get("text", "")
        if not isinstance(text, str) or len(text) > 2000:
            reject()
        entries = {**attempt.get("sentence_dictation", {}), segment.id: text}
        if sum(map(len, entries.values())) > 20000:
            reject()
        attempt["sentence_dictation"] = entries
        return True
    if attempt["phase"] == "answering" or not attempt.get("reveal"):
        raise AppError("cet.submit_first", http_status=409)
    start, end = payload.get("start"), payload.get("end")
    if any(type(v) is not int for v in (start, end)) or not 0 <= start < end <= len(segment.text):
        reject()
    kind = payload.get("kind", "sentence")
    note = payload.get("note", "")
    if kind not in {"word", "sentence"} or not isinstance(note, str) or len(note) > 500:
        reject()
    annotations = attempt.setdefault("annotations", [])
    if len(annotations) >= 64:
        raise AppError("cet.annotation_limit", http_status=409)
    if not any(a["segment_id"] == segment.id and a["start"] == start and a["end"] == end for a in annotations):
        annotations.append({"id": uuid4().hex, "segment_id": segment.id, "start": start, "end": end, "kind": kind, "note": note})
    return True
