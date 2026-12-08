"""Global plugin preferences, separate from the current learning session."""

from sdk.exception.types import AppError

DEFAULTS = {"companion_mode": "guided", "pace": "piece", "scope": "full", "level": "all", "mode": "practice"}
CHOICES = {"companion_mode": {"guided", "independent"}, "pace": {"exam", "piece"},
           "scope": {"full", "type", "skill", "wrong", "marked"}, "level": {"all", "CET4", "CET6"},
           "mode": {"practice", "intensive"}}


class LearningSettings:
    def __init__(self, store):
        self.store = store

    def load(self):
        document = self.store.get()
        return {key: document.get(key, default) for key, default in DEFAULTS.items()}

    def guide_dismissed(self):
        return self.store.get().get("setup_guide_dismissed") is True

    def dismiss_guide(self, _values):
        self.store.update(lambda document: {**document, "setup_guide_dismissed": True})
        return {"dismissed": True}

    def save(self, values):
        clean = {key: values.get(key, default) for key, default in DEFAULTS.items()}
        if any(not isinstance(value, str) or value not in CHOICES[key] for key, value in clean.items()):
            raise AppError("cet.invalid_command", http_status=400)
        self.store.update(lambda document: {**clean, "setup_guide_dismissed": document.get("setup_guide_dismissed") is True})
        return clean
