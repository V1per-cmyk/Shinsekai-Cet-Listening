"""Conservative text-to-material draft builder, always confirmed by the user."""

import re
from uuid import uuid4


def build_draft(values):
    paper = str(values.get("paper", ""))[:250000]
    reference = str(values.get("reference", ""))[:250000]
    listening = re.search(r"Part\s*II\b.*?Listening", reference, re.I)
    if listening:
        reference = reference[listening.end():]
        reference = re.split(r"Part\s*III\b", reference, flags=re.I)[0]
    answer_key = str(values.get("answer_key", ""))
    answers = {int(n): answer for n, answer in re.findall(r"(?<!\d)(\d{1,2})\s*[.、:)）]?\s*([ABCD])(?=[\s.,，。:：)）]|$)", answer_key or reference)}
    start = re.search(r"Part\s*(?:II|2)\b.*?Listening", paper, re.I)
    if start:
        paper = paper[start.end():]
    stop = re.search(r"Part\s*(?:III|3)\b.*?Reading", paper, re.I)
    if stop:
        paper = paper[:stop.start()]
    matches = list(re.finditer(r"(?m)^\s*(\d{1,2})\s*[.、)）]\s*", paper))
    questions = []
    seen, conflicting = {}, set()
    group_markers = list(re.finditer(r"Questions?\s+(\d+)\s+(?:to|[-–])\s*(\d+).*?(?=\n|$)", paper, re.I))
    for index, match in enumerate(matches):
        number = int(match.group(1))
        if not 1 <= number <= 25:
            continue
        body = paper[match.end():matches[index + 1].start() if index + 1 < len(matches) else len(paper)]
        body = re.split(r"\n\s*(?:Questions?\s+\d|Section\s+[ABC]|Part\s+III|三[、.])", body)[0]
        choices = list(re.finditer(r"\b([ABCD])\s*[).．、]\s*", body))
        if {choice.group(1) for choice in choices} != set("ABCD"):
            continue
        options = {choice.group(1): re.sub(r"\s+", " ", body[choice.end():choices[i + 1].start() if i + 1 < len(choices) else len(body)]).strip()[:2000] for i, choice in enumerate(choices)}
        marker = next((m for m in group_markers if int(m[1]) <= number <= int(m[2])), None)
        group_id = f"g{marker[1]}" if marker else "g1"
        preceding = paper[:match.start()]
        headings = list(re.finditer(r"Section\s+[ABC]\s+([^\n]+)", preceding, re.I))
        heading = headings[-1][1].casefold() if headings else ""
        question_type = "lecture" if any(word in heading for word in ("lecture", "recording", "talk")) else "passage" if "passage" in heading else "news" if "news" in heading else values.get("question_type", "conversation")
        question = {"id": f"q{number}", "prompt": body[:choices[0].start()].strip() or f"Question {number}",
                          "options": options, "answer": answers.get(number), "evidence": "s1",
                          "question_type": question_type, "skills": ["location"],
                          "hints": [], "explanation": "", "group_id": group_id}
        if question["id"] in seen:
            if seen[question["id"]]["options"] != options:
                conflicting.add(question["id"])
            continue
        seen[question["id"]] = question
        questions.append(question)
    text = str(values.get("transcript", "")).strip()
    # OCR/answer-book text is retained separately, never mistaken for a transcript.
    pieces = [text[i:i + 2900] for i in range(0, len(text), 2900)] or [""]
    segments = [{"id": f"s{i + 1}", "start": i, "end": i + 1, "text": piece} for i, piece in enumerate(pieces)]
    return {"material": {"id": f"local_{uuid4().hex[:12]}", "title": values.get("title", ""), "level": values.get("level", "CET6"),
                         "source": values.get("source", "Local documents"), "audio_name": values.get("audio_name", ""),
                         "audio_sha256": values.get("audio_sha256", ""), "timing_verified": False,
                         "questions": questions, "segments": segments},
            "question_count": len(questions), "missing_answers": [q["id"] for q in questions if not q["answer"]],
            "conflicting_questions": sorted(conflicting),
            "needs_transcript": not text, "reference": reference}
