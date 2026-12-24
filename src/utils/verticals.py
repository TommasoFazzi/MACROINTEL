"""On/off switch for report verticals (`enabled` in config/verticals.yaml)."""

from functools import lru_cache
from pathlib import Path

import yaml

CONFIG_PATH = Path(__file__).resolve().parents[2] / "config" / "verticals.yaml"


@lru_cache(maxsize=None)
def is_vertical_enabled(name: str) -> bool:
    """False when the vertical is missing or `enabled: false`; `enabled` defaults to true."""
    with open(CONFIG_PATH, encoding="utf-8") as f:
        verticals = (yaml.safe_load(f) or {}).get("verticals", {})
    return name in verticals and bool(verticals[name].get("enabled", True))
