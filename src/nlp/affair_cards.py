"""
Affair cards: one LLM call per article names the ongoing affair it belongs to.

The card's `case` and `object_of_dispute` are embedded and used next to the article's own
vector by `storyline_assembly.py`. The prompt was tested as a whole
(openspec/changes/clustering-reference-benchmark): after any change bump PROMPT_VERSION
and repeat the test, because old and new cards would no longer be comparable.
"""

from __future__ import annotations

import re
from concurrent.futures import ThreadPoolExecutor
from typing import Dict, List, Optional, Tuple

from pydantic import BaseModel, Field, field_validator

from ..utils.logger import get_logger

logger = get_logger(__name__)

PROMPT_VERSION = "2026-12-25"
MAX_WORDS = 400
WORKERS = 16
ATTEMPTS = 2                # on top of the SDK's own retries for 429/5xx

# The article is appended, never formatted in: the prompt holds literal JSON braces.
PROMPT = """You will read one news article (title and up to 400 words) and identify the ongoing affair it belongs to.

THREE LEVELS
- theater: the broad area, shared by many affairs. Example: "Russia-Ukraine war".
- case: one specific negotiation, campaign, investigation, crisis or dispute that lasts weeks or months and goes through several phases.
- development: what is new in this article. It changes from article to article; the case does not.

GOAL: name the case so that every article about the same case gets the same name, even weeks apart and in another language.

RULES
1. Format of "case": "<main parties or country>: <what is at stake>", at most 10 words.
2. Name the stake, never a state the affair reaches (crisis, scandal, annulled, collapsed), and never dates, numbers, today's action or venue.
3. The name must be right for every article from the first one about this affair onward, and wrong for a different case in the same theater.
4. Repeated actions of one side in the same conflict with the same aim are one case, whatever the target of the day.
5. If the same parties are deciding whether to fight or negotiate with each other, that is one case.
6. Use the most common English form of names. Read the whole text: later paragraphs often say which affair the news belongs to.
7. Use only what the article states. If it covers several affairs, describe the main one and set article_type accordingly.

Return only JSON, in English:
{"article_type":"report|analysis|roundup|opinion","theater":"...","case":"...","object_of_dispute":"one sentence, no dates, no news of the day","stable_actors":["2 to 4 names"],"development":"one sentence","confidence":"high|medium|low"}

EXAMPLE. Article: "Romania's Constitutional Court annulled the first round of the presidential election, citing irregularities in the campaign of Calin Georgescu."
{"article_type":"report","theater":"Romanian politics","case":"Romania: presidential election","object_of_dispute":"Who becomes president of Romania and who is allowed to run.","stable_actors":["Calin Georgescu","Constitutional Court of Romania"],"development":"The court annulled the first round.","confidence":"high"}

ARTICLE
"""


class AffairCard(BaseModel):
    case: str = Field(min_length=1)
    object_of_dispute: str = Field(min_length=1)
    article_type: Optional[str] = None
    theater: Optional[str] = None
    stable_actors: List[str] = []
    development: Optional[str] = None
    confidence: Optional[str] = None

    @field_validator("*", mode="before")
    @classmethod
    def _no_nul(cls, v):
        return v.replace("\x00", "") if isinstance(v, str) else v     # PostgreSQL rejects NUL

    @property
    def text(self) -> str:
        """What is embedded."""
        return f"{self.case}. {self.object_of_dispute}"


def build_prompt(title: str, full_text: str) -> str:
    words = re.sub(r"\s+", " ", full_text or "").split(" ")[:MAX_WORDS]
    return PROMPT + (title or "") + "\n\n" + " ".join(words)


def make_cards(articles: List[Tuple[int, str, str]], client) -> Dict[int, AffairCard]:
    """Cards by article id for `(id, title, full_text)` rows. An article whose call fails is
    left out; the caller retries it on a later run."""
    def one(row):
        article_id, title, full_text = row
        for attempt in range(ATTEMPTS):
            try:
                raw = client.generate(build_prompt(title, full_text), json_mode=True, max_tokens=4000)
                return article_id, AffairCard.model_validate_json(raw)
            except Exception as e:      # network, quota or invalid JSON: same answer, try once more
                error = e
        return article_id, error

    with ThreadPoolExecutor(WORKERS) as pool:
        results = dict(pool.map(one, articles))
    failed = {k: v for k, v in results.items() if isinstance(v, Exception)}
    if failed:      # one line: a provider outage fails every article for the same reason
        article_id, error = next(iter(failed.items()))
        logger.warning(f"No affair card for {len(failed)} articles, e.g. {article_id}: "
                       f"{type(error).__name__}: {str(error)[:200]}")
    return {k: v for k, v in results.items() if k not in failed}
