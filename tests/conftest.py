from pathlib import Path

import pytest

import custom_components

# The test plugin ships its own custom_components package. Add ours to it.
custom_components.__path__ = [str(Path(__file__).parent.parent / "custom_components"), *custom_components.__path__]


@pytest.fixture(autouse=True)
def _isolated(enable_custom_integrations, monkeypatch, tmp_path):
    monkeypatch.setattr("custom_components.nodered2homeassistant.hub.DATABASE", str(tmp_path / "audit.db"))


@pytest.fixture
def expected_lingering_timers():
    """The simulated MQTT client of the test plugin keeps its own periodic timer."""
    return True
