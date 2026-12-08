"""Original synthetic listening content, distributed with the plugin."""

from .material import Material


def demo_material():
    return Material.model_validate({
        "id": "campus_library", "title": "A change of plans", "level": "CET6",
        "source": "Original synthetic practice. Not an official CET examination recording.",
        "audio_name": "demo.wav",
        "audio_sha256": "7dd63dba4e9d98e318f8d962d72e2f446ec99aa0933bafac48dc33582abcb7bc",
        "timing_verified": True,
        "answers_verified": True,
        "segments": [
            {"id": "s1", "start": 0, "end": 6.368,
             "text": "The library workshop was originally planned for Tuesday, but it has been moved to Thursday afternoon."},
            {"id": "s2", "start": 6.368, "end": 14.217,
             "text": "Students do not need to pay for the workshop. However, they must reserve a seat online before Wednesday evening."},
            {"id": "s3", "start": 14.217, "end": 20.5,
             "text": "Please bring your student card and a notebook. Laptops will be provided by the library."},
        ],
        "questions": [
            {"id": "q1", "prompt": "When will the workshop take place?",
             "options": {"A": "Tuesday morning", "B": "Wednesday evening", "C": "Thursday afternoon", "D": "Friday afternoon"},
             "answer": "C", "evidence": "s1",
             "hints": ["Listen for a change from the original plan.", "The word 'but' introduces the updated day."],
             "explanation": "Tuesday is the original plan. The final arrangement is Thursday afternoon. Wednesday evening is the reservation deadline."},
            {"id": "q2", "prompt": "What must students do before attending?",
             "options": {"A": "Pay a workshop fee", "B": "Book a seat online", "C": "Bring their own laptop", "D": "Call the library"},
             "answer": "B", "evidence": "s2",
             "hints": ["Distinguish an optional item from a requirement.", "Listen to the instruction following 'However'."],
             "explanation": "Students must reserve a seat online. The workshop is free, and laptops are provided."},
        ],
    })
