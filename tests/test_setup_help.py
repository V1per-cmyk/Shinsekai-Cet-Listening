import pytest

from core.storage.in_memory import InMemoryDocumentStore
from cet_listening.settings import DEFAULTS, LearningSettings
from sdk.exception.types import AppError


def test_first_use_guide_dismissal_preserves_preferences_and_survives_reload():
    store = InMemoryDocumentStore("settings", dict)
    settings = LearningSettings(store)
    assert not settings.guide_dismissed()
    settings.save({"pace": "exam", "mode": "intensive", "companion_mode": "independent"})
    before = settings.load()
    assert settings.dismiss_guide({}) == {"dismissed": True}
    assert settings.load() == before
    reloaded = LearningSettings(store)
    assert reloaded.guide_dismissed()
    assert reloaded.load() == before
    assert set(reloaded.load()) == set(DEFAULTS)


def test_changing_defaults_cannot_reenable_a_dismissed_guide():
    settings = LearningSettings(InMemoryDocumentStore("settings", dict))
    settings.dismiss_guide({})
    settings.save({"pace": "exam", "setup_guide_dismissed": False})
    assert settings.guide_dismissed()
    assert settings.load()["pace"] == "exam"
    assert settings.dismiss_guide({}) == {"dismissed": True}


def test_invalid_defaults_do_not_change_guide_state_or_existing_preferences():
    settings = LearningSettings(InMemoryDocumentStore("settings", dict))
    settings.save({"mode": "intensive"})
    settings.dismiss_guide({})
    before = settings.store.get()
    with pytest.raises(AppError, match="invalid_command"):
        settings.save({"pace": "unsupported"})
    assert settings.store.get() == before
