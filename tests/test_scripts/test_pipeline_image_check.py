"""The image check must cover every daily step, or a broken one is published."""
from scripts.check_pipeline_image import STEP_MODULES
from scripts.daily_pipeline import DEFAULT_STEPS


def _module(command: str) -> str:
    parts = command.split()
    return parts[2] if parts[1] == "-m" else parts[1].removesuffix(".py").replace("/", ".")


def test_every_step_is_checked():
    assert {_module(s.command) for s in DEFAULT_STEPS} <= set(STEP_MODULES)
