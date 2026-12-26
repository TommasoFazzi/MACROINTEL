"""Affair cards: parsing, one failed article does not lose the others, provider parameters."""

import json
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from src.llm.llm_factory import LLMFactory
from src.nlp import affair_cards as ac

CARD = {"case": "Romania: presidential election", "object_of_dispute": "Who becomes president.", "stable_actors": ["A"]}


class Client:
    def __init__(self):
        self.calls = 0

    def generate(self, prompt, **_):
        self.calls += 1
        if "BROKEN" in prompt:
            return "{not json"
        if "EMPTY" in prompt:
            return json.dumps(CARD | {"case": ""})
        return json.dumps(CARD | {"object_of_dispute": "Who\x00 wins."})


def test_failed_articles_are_left_out():
    client = Client()
    cards = ac.make_cards([(1, "ok", "text"), (2, "BROKEN", ""), (3, "EMPTY", None)], client)
    assert list(cards) == [1] and client.calls == 1 + 2 * ac.ATTEMPTS
    assert cards[1].text == "Romania: presidential election. Who wins."


def test_prompt_is_cut_and_keeps_literal_braces():
    prompt = ac.build_prompt("Title {x}", "word  \n" * 1000)
    assert prompt.endswith("Title {x}\n\n" + " ".join(["word"] * ac.MAX_WORDS))
    assert '{"article_type":"report|analysis|roundup|opinion"' in prompt


@pytest.mark.parametrize("tier, env, sent, not_sent", [
    ("t6", "OPENAI_API_KEY", {"max_completion_tokens": 50, "service_tier": "flex", "reasoning_effort": "low"},
     {"temperature", "max_tokens", "top_p"}),
    ("t3", "DEEPSEEK_API_KEY", {"max_tokens": 50, "temperature": 0.3, "top_p": 0.9}, {"max_completion_tokens"}),
])
def test_request_parameters_per_provider(monkeypatch, tier, env, sent, not_sent):
    monkeypatch.setenv(env, " key\n")
    client = LLMFactory.get(tier)
    reply = SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content="{}"))])
    client._client = MagicMock()
    client._client.chat.completions.create.return_value = reply
    client.generate("q", max_tokens=50, top_p=0.9, json_mode=True)
    kwargs = client._client.chat.completions.create.call_args.kwargs
    assert sent.items() <= kwargs.items() and not not_sent & set(kwargs)
