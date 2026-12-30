"""LLM Factory — tier-based client instantiation.

Usage:
    from src.llm.llm_factory import LLMFactory

    client = LLMFactory.get("t5")
    text = client.generate(prompt, max_tokens=100, json_mode=True)

Valid tiers: t1, t2, t3, t4a, t4b, t5
"""

from __future__ import annotations

import json
import logging
import os
import time
from abc import ABC, abstractmethod
from pathlib import Path
from typing import Any

import yaml

logger = logging.getLogger(__name__)

# Path to tier config
_ROUTING_YAML = Path(__file__).parent.parent.parent / "config" / "llm_routing.yaml"


# ---------------------------------------------------------------------------
# Abstract base
# ---------------------------------------------------------------------------

class BaseLLMClient(ABC):
    """Unified interface for all LLM providers."""

    @property
    def model_name(self) -> str | None:
        """Provider model id (e.g. 'gemini-3.1-pro-preview'); None if unknown."""
        return getattr(self, "_model_name", None)

    @abstractmethod
    def generate(
        self,
        prompt: str,
        system: str | None = None,
        temperature: float = 0.3,
        max_tokens: int = 2048,
        top_p: float | None = None,
        json_mode: bool = False,
        response_schema: type | dict | None = None,
        stop_sequences: list[str] | None = None,
    ) -> str:
        """Generate a text completion. Returns the response string."""

    def generate_with_tools(
        self,
        messages: list[dict],
        tools: list[dict],
        system: str | None = None,
        temperature: float = 0.3,
        top_p: float | None = None,
        max_tokens: int = 4096,
    ) -> Any:
        """Agentic multi-turn call with tool definitions. Returns raw provider response."""
        raise NotImplementedError(f"{self.__class__.__name__} does not support generate_with_tools()")


# ---------------------------------------------------------------------------
# Gemini client
# ---------------------------------------------------------------------------

class GeminiClient(BaseLLMClient):
    """Wraps google-generativeai SDK."""

    def __init__(self, model: str, timeout: int, fallback_model: str | None = None) -> None:
        import google.generativeai as genai
        api_key = os.environ.get("GEMINI_API_KEY", "").strip()
        if not api_key:
            raise ValueError("GEMINI_API_KEY is not set")
        genai.configure(api_key=api_key)
        self._model_name = model
        self._timeout = timeout
        self._fallback_model = fallback_model
        self._last_model = model
        self._genai = genai

    @property
    def model_name(self) -> str:
        """The model that served the last call (the fallback, if it had to step in)."""
        return self._last_model

    def _generate_content(self, prompt: str, request_options: dict, **model_kwargs: Any) -> Any:
        """Call the model; if Google reports it retired or unavailable, call the fallback model once."""
        from google.api_core import exceptions as gexc

        def call(name: str) -> Any:
            self._last_model = name
            model = self._genai.GenerativeModel(name, **model_kwargs)
            return model.generate_content(prompt, request_options=request_options)

        try:
            return call(self._model_name)
        except (gexc.NotFound, gexc.ServerError, gexc.ResourceExhausted, gexc.RetryError) as e:
            if not self._fallback_model:
                raise
            logger.error(f"{self._model_name} failed ({type(e).__name__}: {e}); using {self._fallback_model}")
            return call(self._fallback_model)

    def generate(
        self,
        prompt: str,
        system: str | None = None,
        temperature: float = 0.3,
        max_tokens: int = 2048,
        top_p: float | None = None,
        json_mode: bool = False,
        response_schema: type | dict | None = None,
        stop_sequences: list[str] | None = None,
    ) -> str:
        generation_config: dict[str, Any] = {
            "temperature": temperature,
            "max_output_tokens": max_tokens,
        }
        if top_p is not None:
            generation_config["top_p"] = top_p
        if stop_sequences:
            generation_config["stop_sequences"] = stop_sequences

        if response_schema is not None:
            generation_config["response_mime_type"] = "application/json"
            generation_config["response_schema"] = response_schema
        elif json_mode:
            generation_config["response_mime_type"] = "application/json"

        system_instruction = system or None
        response = self._generate_content(
            prompt,
            {"timeout": self._timeout},
            system_instruction=system_instruction,
            generation_config=generation_config,
        )
        # a reason newer than the SDK arrives as a plain int, without a name
        if response.candidates and getattr(response.candidates[0].finish_reason, "name", "") == "MAX_TOKENS":
            logger.error(f"{self.model_name} stopped at max_tokens={max_tokens}: the text is cut short")
        return response.text

    def generate_content_raw(
        self,
        prompt: str,
        generation_config: dict,
        request_options: dict | None = None,
        raise_on_truncation: bool = False,
    ) -> str:
        """Compatibility shim: passthrough to genai.GenerativeModel.generate_content().

        For gradual migration of report_generator.py call sites that pass complex
        generation_config dicts. Remove once all T1 call sites use generate().
        request_options overrides the default timeout when provided.

        raise_on_truncation: if True, raises RuntimeError when finish_reason is MAX_TOKENS
        so callers can preserve existing data instead of storing partial output.
        """
        opts = request_options if request_options is not None else {"timeout": self._timeout}
        response = self._generate_content(prompt, opts, generation_config=generation_config)
        if raise_on_truncation and response.candidates:
            finish_reason = response.candidates[0].finish_reason
            if finish_reason.name == "MAX_TOKENS":
                raise RuntimeError(
                    f"Gemini response truncated at max_output_tokens "
                    f"(model={self._model_name!r}, chars={len(response.text)})"
                )
        return response.text

    def __repr__(self) -> str:
        return f"GeminiClient(model={self._model_name!r})"


# ---------------------------------------------------------------------------
# Claude client (Anthropic)
# ---------------------------------------------------------------------------

class ClaudeClient(BaseLLMClient):
    """Wraps anthropic SDK."""

    def __init__(self, model: str, timeout: int) -> None:
        import anthropic
        api_key = os.environ.get("ANTHROPIC_API_KEY", "").strip()
        if not api_key:
            raise ValueError("ANTHROPIC_API_KEY is not set")
        self._client = anthropic.Anthropic(api_key=api_key)
        self._model_name = model
        self._timeout = timeout

    @staticmethod
    def _sampling_body(temperature: float, top_p: float | None) -> dict[str, Any]:
        # anthropic SDK 1.x dropped temperature/top_p from messages.create() (TypeError).
        # The API still honours them on Claude 4.6-era models, so send them raw.
        body: dict[str, Any] = {"temperature": temperature}
        if top_p is not None:
            body["top_p"] = top_p
        return body

    def generate(
        self,
        prompt: str,
        system: str | list | None = None,
        temperature: float = 0.3,
        max_tokens: int = 2048,
        top_p: float | None = None,
        json_mode: bool = False,
        response_schema: type | dict | None = None,
        stop_sequences: list[str] | None = None,
    ) -> str:
        kwargs: dict[str, Any] = {
            "model": self._model_name,
            "max_tokens": max_tokens,
            "messages": [{"role": "user", "content": prompt}],
            "extra_body": self._sampling_body(temperature, top_p),
        }
        if system:
            kwargs["system"] = system
        if stop_sequences:
            kwargs["stop_sequences"] = stop_sequences
        # Prompt caching: list-form system triggers the beta header
        if isinstance(system, list):
            kwargs["extra_headers"] = {"anthropic-beta": "prompt-caching-2024-07-31"}

        response = self._client.messages.create(
            **kwargs,
            timeout=self._timeout,
        )
        return response.content[0].text

    def generate_with_tools(
        self,
        messages: list[dict],
        tools: list[dict],
        system: str | list | None = None,
        temperature: float = 0.3,
        top_p: float | None = None,
        max_tokens: int = 4096,
    ) -> Any:
        import anthropic

        kwargs: dict[str, Any] = {
            "model": self._model_name,
            "max_tokens": max_tokens,
            "tools": tools,
            "messages": messages,
            "extra_body": self._sampling_body(temperature, top_p),
        }
        if system:
            kwargs["system"] = system
        # Prompt caching: beta header required when system prompt OR tool definitions
        # carry cache_control blocks (both are static prefixes cached across calls).
        has_cached_system = isinstance(system, list) and any(
            isinstance(block, dict) and block.get("cache_control") for block in system
        )
        has_cached_tools = any(
            isinstance(t, dict) and t.get("cache_control") for t in tools
        )
        if has_cached_system or has_cached_tools:
            kwargs["extra_headers"] = {"anthropic-beta": "prompt-caching-2024-07-31"}

        # Retry with exponential backoff on rate limit and timeout errors
        for attempt in range(3):
            try:
                return self._client.messages.create(
                    **kwargs,
                    timeout=self._timeout,
                )
            except anthropic.RateLimitError as e:
                if attempt == 2:
                    raise
                wait_time = 2 ** attempt  # 1s, 2s
                logger.warning(f"Rate limit on attempt {attempt + 1}/3, backing off {wait_time}s: {e}")
                time.sleep(wait_time)
            except anthropic.APITimeoutError as e:
                if attempt == 2:
                    raise
                logger.warning(f"Timeout on attempt {attempt + 1}/3, backing off 1s: {e}")
                time.sleep(1)

    def __repr__(self) -> str:
        return f"ClaudeClient(model={self._model_name!r})"


# ---------------------------------------------------------------------------
# OpenAI-compatible client (DeepSeek, Mistral, etc.)
# ---------------------------------------------------------------------------

class OpenAICompatibleClient(BaseLLMClient):
    """Wraps openai SDK with base_url override for OpenAI-compatible providers."""

    def __init__(self, model: str, base_url: str, timeout: int, api_key_env: str,
                 request_params: dict | None = None) -> None:
        from openai import OpenAI
        api_key = os.environ.get(api_key_env, "").strip()
        if not api_key:
            raise ValueError(f"{api_key_env} is not set")
        self._client = OpenAI(api_key=api_key, base_url=base_url)
        self._model_name = model
        self._timeout = timeout
        self._request_params = request_params

    def generate(
        self,
        prompt: str,
        system: str | None = None,
        temperature: float = 0.3,
        max_tokens: int = 2048,
        top_p: float | None = None,
        json_mode: bool = False,
        response_schema: type | dict | None = None,
        stop_sequences: list[str] | None = None,
    ) -> str:
        messages: list[dict] = []
        if system:
            messages.append({"role": "system", "content": system})

        user_content = prompt
        if response_schema is not None:
            # Schema-in-prompt: inject JSON example for validation guidance
            schema_hint = self._build_schema_hint(response_schema)
            user_content = f"{prompt}\n\nRespond with valid JSON matching this schema:\n{schema_hint}"
            json_mode = True

        messages.append({"role": "user", "content": user_content})

        kwargs: dict[str, Any] = {
            "model": self._model_name,
            "messages": messages,
            "timeout": self._timeout,
        }
        if self._request_params:
            # OpenAI reasoning models: no sampling params, and a different name for the limit
            kwargs |= {"max_completion_tokens": max_tokens, **self._request_params}
        else:
            kwargs |= {"temperature": temperature, "max_tokens": max_tokens}
            if top_p is not None:
                kwargs["top_p"] = top_p
        if stop_sequences:
            kwargs["stop"] = stop_sequences
        if json_mode or response_schema is not None:
            kwargs["response_format"] = {"type": "json_object"}

        return self._create(kwargs).choices[0].message.content

    def _create(self, kwargs: dict[str, Any]):
        """Send the request; when OpenAI's cheap `flex` tier has no capacity, repeat it at the standard price."""
        from openai import RateLimitError
        try:
            return self._client.chat.completions.create(**kwargs)
        except RateLimitError:
            if kwargs.get("service_tier") != "flex":
                raise
            return self._client.chat.completions.create(**kwargs | {"service_tier": "default"})

    def generate_with_schema_retry(
        self,
        prompt: str,
        response_schema: type,
        system: str | None = None,
        temperature: float = 0.3,
        max_tokens: int = 2048,
    ) -> str:
        """Generate with one retry on Pydantic validation failure.

        Returns the raw JSON string on success; raises ValidationError if both
        attempts fail.
        """
        import pydantic

        first_result = self.generate(
            prompt=prompt,
            system=system,
            temperature=temperature,
            max_tokens=max_tokens,
            response_schema=response_schema,
        )
        try:
            response_schema.model_validate_json(first_result)
            return first_result
        except (pydantic.ValidationError, Exception):
            logger.warning("T3 first attempt failed Pydantic validation — retrying with schema reminder")

        schema_json = json.dumps(response_schema.model_json_schema(), indent=2)
        retry_prompt = (
            f"{prompt}\n\n"
            f"IMPORTANT: Your previous response failed JSON schema validation. "
            f"You MUST return valid JSON matching exactly this Pydantic schema:\n"
            f"```json\n{schema_json}\n```"
        )
        retry_result = self.generate(
            prompt=retry_prompt,
            system=system,
            temperature=temperature,
            max_tokens=max_tokens,
            response_schema=response_schema,
        )
        # Let ValidationError propagate if retry also fails
        response_schema.model_validate_json(retry_result)
        return retry_result

    @staticmethod
    def _build_schema_hint(response_schema: type | dict) -> str:
        """Build a JSON schema example string for prompt injection."""
        if isinstance(response_schema, dict):
            return json.dumps(response_schema, indent=2)
        try:
            return json.dumps(response_schema.model_json_schema(), indent=2)
        except AttributeError:
            return str(response_schema)

    def __repr__(self) -> str:
        return f"OpenAICompatibleClient(model={self._model_name!r})"


# ---------------------------------------------------------------------------
# Factory
# ---------------------------------------------------------------------------

_VALID_TIERS = {"t1", "t2", "t3", "t4a", "t4b", "t5", "t6"}

# API key env var per provider
_PROVIDER_KEY_ENV = {
    "gemini": "GEMINI_API_KEY",
    "anthropic": "ANTHROPIC_API_KEY",
    "openai_compatible_deepseek": "DEEPSEEK_API_KEY",
    "openai_compatible_mistral": "MISTRAL_API_KEY",
}

# Map base_url → env var name for OpenAI-compatible providers
_BASE_URL_KEY_ENV = {
    "https://api.deepseek.com": "DEEPSEEK_API_KEY",
    "https://api.mistral.ai/v1": "MISTRAL_API_KEY",
    "https://api.openai.com/v1": "OPENAI_API_KEY",
}


class LLMFactory:
    """Creates LLM client instances based on tier config in llm_routing.yaml."""

    _config: dict | None = None

    @classmethod
    def _load_config(cls) -> dict:
        if cls._config is None:
            with open(_ROUTING_YAML) as f:
                data = yaml.safe_load(f)
            cls._config = data["tiers"]
        return cls._config

    @classmethod
    def get(cls, tier: str, timeout: int | None = None) -> BaseLLMClient:
        """Return the LLM client for the given tier.

        Args:
            tier: One of t1, t2, t3, t4a, t4b, t5, t6
            timeout: Override the tier's configured timeout (seconds), for callers
                with long outputs (e.g. the citation verifier's claim extraction).

        Raises:
            ValueError: If tier is invalid or required API key is missing.
        """
        if tier not in _VALID_TIERS:
            raise ValueError(
                f"Invalid LLM tier {tier!r}. Valid tiers: {sorted(_VALID_TIERS)}"
            )

        config = cls._load_config()
        tier_cfg = config[tier]
        provider = tier_cfg["provider"]
        model = tier_cfg["model"]
        timeout = timeout or tier_cfg.get("timeout", 60)

        if provider == "gemini":
            return GeminiClient(model=model, timeout=timeout, fallback_model=tier_cfg.get("fallback_model"))

        if provider == "anthropic":
            return ClaudeClient(model=model, timeout=timeout)

        if provider == "openai_compatible":
            base_url = tier_cfg["base_url"]
            api_key_env = _BASE_URL_KEY_ENV.get(base_url)
            if api_key_env is None:
                raise ValueError(
                    f"No API key env var mapped for base_url {base_url!r}. "
                    f"Add it to _BASE_URL_KEY_ENV in llm_factory.py."
                )
            return OpenAICompatibleClient(
                model=model,
                base_url=base_url,
                timeout=timeout,
                api_key_env=api_key_env,
                request_params=tier_cfg.get("request_params"),
            )

        raise ValueError(f"Unknown provider {provider!r} for tier {tier!r}")
