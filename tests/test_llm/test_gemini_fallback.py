"""T1 is a preview model: when Google withdraws it, the report must still be written."""
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from google.api_core import exceptions as gexc

from src.llm import llm_factory
from src.llm.llm_factory import GeminiClient, LLMFactory


def _client(monkeypatch, errors, fallback="spare"):
    monkeypatch.setenv("GEMINI_API_KEY", "x")
    client = GeminiClient("main", timeout=5, fallback_model=fallback)
    calls = []

    def model(name, **kwargs):
        def generate_content(prompt, request_options):
            calls.append(name)
            if name in errors:
                raise errors[name]
            return MagicMock(text=f"from {name}")
        return MagicMock(generate_content=generate_content)

    client._genai = MagicMock(GenerativeModel=model)
    return client, calls


@pytest.mark.parametrize("error", [gexc.NotFound("gone"), gexc.ServiceUnavailable("busy"),
                                   gexc.DeadlineExceeded("slow"), gexc.ResourceExhausted("quota")])
def test_fallback_serves_when_main_is_unavailable(monkeypatch, error):
    client, calls = _client(monkeypatch, {"main": error})
    assert client.generate("p") == "from spare"
    assert client.generate_content_raw("p", {}) == "from spare"
    assert calls == ["main", "spare"] * 2
    assert client.model_name == "spare"  # reports store the model that really wrote them


def test_main_model_is_used_when_it_works(monkeypatch):
    client, calls = _client(monkeypatch, {})
    assert client.generate("p") == "from main"
    assert calls == ["main"] and client.model_name == "main"


def test_our_own_mistakes_are_not_hidden(monkeypatch):
    client, calls = _client(monkeypatch, {"main": gexc.InvalidArgument("bad prompt")})
    with pytest.raises(gexc.InvalidArgument):
        client.generate("p")
    assert calls == ["main"]


def test_without_fallback_the_error_surfaces(monkeypatch):
    client, _ = _client(monkeypatch, {"main": gexc.NotFound("gone")}, fallback=None)
    with pytest.raises(gexc.NotFound):
        client.generate("p")


def test_t1_has_a_fallback(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "x")
    client = LLMFactory.get("t1")
    assert client._fallback_model and client._fallback_model != client.model_name


@pytest.mark.parametrize("finish_reason, logged", [("MAX_TOKENS", True), ("STOP", False)])
def test_a_text_cut_at_the_limit_is_logged(monkeypatch, finish_reason, logged):
    monkeypatch.setenv("GEMINI_API_KEY", "k")
    log = MagicMock()
    monkeypatch.setattr(llm_factory, "logger", log)
    client = GeminiClient("main", timeout=5)
    reason = SimpleNamespace(name=finish_reason)
    monkeypatch.setattr(client, "_generate_content", lambda *a, **k: SimpleNamespace(
        text="half a brief", candidates=[SimpleNamespace(finish_reason=reason)]))
    assert client.generate("p", max_tokens=10) == "half a brief"
    assert log.error.called is logged
