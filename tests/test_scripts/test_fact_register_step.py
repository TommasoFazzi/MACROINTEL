import json
from datetime import date

import numpy as np
import pytest

from scripts import daily_pipeline, fact_register as step
from src.nlp import fact_register as fr


class Encoder:
    def encode(self, texts, normalize_embeddings=True):
        return np.stack([np.eye(4)[0] for _ in texts])


class Client:
    """One new fact per call; calls whose prompt holds 'broken' fail."""
    def generate(self, prompt, **kwargs):
        if "broken" in prompt:
            raise RuntimeError("down")
        return json.dumps({"items": [{"action": "new", "articles": ["A1"], "text": "Something happened."}]})


def article(id, title="news", axis=0):
    return fr.Article(id, title, "text", date(2026, 12, 28), "Source", np.eye(4)[axis])


def test_failed_batch_is_not_marked_as_read():
    register = fr.Register(Encoder(), next_id=7)
    stories = {1: [article(1)], 2: [article(2, "broken", axis=1)]}
    assert step.read_stories(register, stories, {1: {1}, 2: {2}}, Client()) == ([1], 1, 0)
    assert list(register.facts) == [7] and register.changed == {7}


def test_no_call_starts_after_the_deadline(monkeypatch):
    monkeypatch.setattr(step, "MAX_SECONDS", -1)
    register = fr.Register(Encoder())
    assert step.read_stories(register, {1: [article(1)]}, {1: {1}}, Client()) == ([], 0, 1)


def test_register_runs_after_the_shadow_storylines_and_never_stops_the_pipeline():
    names = [s.name for s in daily_pipeline.DEFAULT_STEPS]
    assert names.index("fact_register") > names.index("storyline_shadow") > names.index("generate_report")
    assert next(s for s in daily_pipeline.DEFAULT_STEPS if s.name == "fact_register").continue_on_failure
