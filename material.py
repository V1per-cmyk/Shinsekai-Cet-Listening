"""Validated, immutable learning content; never used as format templates."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class Segment(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    id: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,60}$")
    start: float = Field(ge=0, allow_inf_nan=False)
    end: float = Field(gt=0, allow_inf_nan=False)
    text: str = Field(default="", max_length=3000)
    translation: str = Field(default="", max_length=3000)

    @model_validator(mode="after")
    def ordered(self):
        if self.end <= self.start:
            raise ValueError("Segment end must follow start")
        return self


class Question(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    id: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,60}$")
    prompt: str = Field(min_length=1, max_length=2000)
    options: dict[str, str]
    answer: Literal["A", "B", "C", "D"] | None = None
    evidence: str
    hints: list[str] = Field(default_factory=list, max_length=2)
    explanation: str = Field(default="", max_length=4000)
    question_type: Literal["conversation", "news", "passage", "lecture"] = "conversation"
    group_id: str = Field(default="", max_length=80)
    skills: list[Literal["vocabulary", "connected", "structure", "location", "distractor"]] = Field(default_factory=lambda: ["location"], max_length=5)

    @model_validator(mode="after")
    def choices(self):
        if set(self.options) != set("ABCD") or any(not v or len(v) > 2000 for v in self.options.values()):
            raise ValueError("Exactly four non-empty options A-D are required")
        return self


class Material(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    id: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,80}$")
    title: str = Field(min_length=1, max_length=200)
    level: Literal["CET4", "CET6"]
    source: str = Field(min_length=1, max_length=1000)
    audio_name: str = Field(min_length=1, max_length=200)
    audio_sha256: str = Field(default="", pattern=r"^([0-9a-f]{64})?$")
    audio_asset_id: str = Field(default="", pattern=r"^([0-9a-f]{32})?$")
    exam_session: str = Field(default="", pattern=r"^$|^CET[46]-20\d{2}-(?:0[1-9]|1[0-2])$")
    timing_verified: bool = False
    answers_verified: bool = False
    segments: list[Segment] = Field(min_length=1, max_length=300)
    questions: list[Question] = Field(min_length=1, max_length=50)

    @model_validator(mode="after")
    def references(self):
        if self.exam_session and not self.exam_session.startswith(self.level + "-"):
            raise ValueError("Exam session level mismatch")
        segment_ids = {s.id for s in self.segments}
        if len(segment_ids) != len(self.segments) or len({q.id for q in self.questions}) != len(self.questions):
            raise ValueError("Duplicate material identifiers")
        if any(q.evidence not in segment_ids for q in self.questions):
            raise ValueError("Unknown evidence segment")
        if self.answers_verified and any(q.answer is None for q in self.questions):
            raise ValueError("Verified material cannot contain missing answers")
        return self
