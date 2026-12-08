from cet_listening.import_draft import build_draft
from cet_listening.material import Material


PAPER = "1. When is the meeting?\nA) Monday\nB) Tuesday\nC) Wednesday\nD) Thursday\n"


def test_repeated_shared_questions_generate_one_question_without_inventing_answers():
    result = build_draft({"paper": PAPER + PAPER, "title": "Shared listening", "audio_name": "audio.mp3"})
    assert result["question_count"] == 1
    assert result["conflicting_questions"] == []
    material = Material.model_validate(result["material"])
    assert material.questions[0].answer is None
    assert material.segments[0].text == ""


def test_conflicting_duplicate_options_require_human_review():
    result = build_draft({"paper": PAPER + PAPER.replace("Monday", "Friday"), "title": "Needs review", "audio_name": "audio.mp3"})
    assert result["question_count"] == 1
    assert result["conflicting_questions"] == ["q1"]
    assert result["material"]["questions"][0]["options"]["A"] == "Monday"
