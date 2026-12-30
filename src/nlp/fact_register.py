"""
Register of dated facts: what happened in each story, when, and who says so.

Once a day the new articles of a story are read next to the facts already known (one T6 call
per batch). The model says which news is new, already known or a correction; code checks its
answer and applies it. Facts are linked to articles, never to storylines, so regrouping
storylines loses nothing. Design: openspec/changes/dated-fact-memory.
"""

from __future__ import annotations

import re
import threading
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Dict, List, Literal, Optional, Set, Tuple

import numpy as np
from pydantic import BaseModel, Field

from ..utils.logger import get_logger

logger = get_logger(__name__)

PROMPT_VERSION = "2026-12-30"

# The input is appended, never formatted in: the prompt holds literal JSON braces.
PROMPT = """You keep the register of dated facts of a news story. You will read the facts already known and the new articles of the day, and say what the articles add.

A FACT is one thing that happened, was decided, was stated by someone who matters to the affair, or was measured. One sentence, at most 30 words, understandable on its own: full names, place, no "yesterday", "today" or weekday.

FOR EACH PIECE OF NEWS choose one action:
- "same": a known fact (F…) already tells it. Different wording, another source or an extra detail is still the same fact. Never skip these: every article that retells a known fact, even in passing, is listed under that fact.
- "correction": it changes what a known fact says about that same event: a revised figure, a denial, a reversed decision. Write the new version in "text". A similar event in another place or on another day, a count for another period, or a statement made again is not a correction.
- "new": no known fact tells it.

RULES
1. One event is one item, with every article (A…) that reports it. Never write two items for the same event.
2. At most 3 new items per article, only what someone following this affair would need next week. Leave out colour, opinions of commentators and background.
3. Exception: if the known facts do not say how the affair began and an article does, add that event as one item.
4. "event_date" is the day it happened, as YYYY-MM-DD, or YYYY-MM if only the month is known. Work it out from the text and the publication day: in an article published Tuesday 2026-12-29, "on Monday" is 2026-12-28. If the article does not say when, write null. Never use the publication day as a guess: "today", "on Monday" or a written date gives a day; "said", "announced" or "at a regular briefing" does not.
5. For a statement, the date is the day it was made, under the same rule. For a plan or a future meeting, it is the day it was announced, and the planned day goes in "text".
6. "claimed_by": who says it, when it is a claim, an accusation or a figure from one side; otherwise null. Write claims as claims in "text" too.
7. "milestone": true only if it changes the course of the affair: a first strike, a ceasefire, a resignation, a signed deal, a vote result. Most facts are false.
8. "other_affair": true if the news belongs to a different affair from the rest.
9. Use only what the articles state. Do not add knowledge of your own.

Return only JSON, in English. If the articles add nothing, return {"items":[]}.
{"items":[{"action":"new|same|correction","fact":"F12 or null","articles":["A1","A3"],"text":"one sentence, null for same","event_date":"YYYY-MM-DD, YYYY-MM or null","claimed_by":"name or null","milestone":false,"other_affair":false}]}
"""

MAX_WORDS = 400
BATCH_ARTICLES = 10         # a later batch sees the facts of the earlier ones
STORY_FACTS = 60            # most recent known facts of the story shown to the model
NEARBY_FACTS = 10           # similar facts of other stories: one affair can be split over two stories
NEARBY_SIMILARITY = 0.6
ATTEMPTS = 2


@dataclass
class Article:
    id: int
    title: str
    text: str
    published: date
    source: str
    vector: np.ndarray      # normalised embedding of the card's `development`


@dataclass
class Fact:
    id: int
    text: str
    first_reported: date
    vector: np.ndarray
    event_date: Optional[date] = None
    precision: Optional[Literal["day", "month"]] = None
    claimed_by: Optional[str] = None
    milestone: bool = False
    corrects: Optional[int] = None
    article_ids: List[int] = field(default_factory=list)
    side_article_ids: List[int] = field(default_factory=list)   # sources in which it is another affair's news

    @property
    def when(self) -> str:
        if self.event_date is None:
            return f"reported on {self.first_reported}"
        return self.event_date.strftime("%Y-%m-%d" if self.precision == "day" else "%Y-%m")


class Item(BaseModel):
    """One piece of news as the model returns it. Ids are the short labels used in the prompt."""
    action: Literal["new", "same", "correction"]
    fact: Optional[str] = None
    articles: List[str] = Field(min_length=1)
    text: Optional[str] = None
    event_date: Optional[str] = None
    claimed_by: Optional[str] = None
    milestone: bool = False
    other_affair: bool = False


class Reply(BaseModel):
    items: List[Item]


def parse_event_date(value: Optional[str], published: date) -> Tuple[Optional[date], Optional[str]]:
    """Date and precision; unknown when malformed or later than the publication of the source."""
    match = re.fullmatch(r"(\d{4})-(\d{2})(?:-(\d{2}))?", value or "")
    if not match:
        return None, None
    year, month, day = match.groups()
    try:
        parsed = date(int(year), int(month), int(day or 1))
    except ValueError:
        return None, None
    return (None, None) if parsed > published else (parsed, "day" if day else "month")


_MONTHS = {name: i for names in (
    "january february march april may june july august september october november december",
    "jan feb mar apr may jun jul aug sep oct nov dec",
    "января февраля марта апреля мая июня июля августа сентября октября ноября декабря",
) for i, name in enumerate(names.split(), 1)}
_WEEKDAYS = {**{name: i for i, name in enumerate("monday tuesday wednesday thursday friday saturday sunday".split())},
             "понедельник": 0, "вторник": 1, "среду": 2, "четверг": 3, "пятницу": 4, "субботу": 5, "воскресенье": 6}
_RELATIVE = {"today": 0, "tonight": 0, "сегодня": 0, "yesterday": 1, "вчера": 1, "накануне": 1}
_MONTH = "|".join(_MONTHS)
_WRITTEN_DATE = re.compile(rf"\b(?:({_MONTH})\.? (\d{{1,2}})|(\d{{1,2}}) ({_MONTH}))\b")
_WORD = re.compile(r"[a-zа-яё]+")


def days_in_text(text: str, published: date) -> Set[date]:
    """Every day an English or Russian article names: written dates, weekdays, today, yesterday."""
    text = text.lower()
    days = set()
    for month1, day1, day2, month2 in _WRITTEN_DATE.findall(text):
        try:
            named = date(published.year, _MONTHS[month1 or month2], int(day1 or day2))
        except ValueError:
            continue
        # "December 30" in January is last year's
        days.add(named if named <= published + timedelta(days=60) else named.replace(year=published.year - 1))
    for word in set(_WORD.findall(text)):
        if word in _WEEKDAYS:
            days.add(published - timedelta(days=(published.weekday() - _WEEKDAYS[word]) % 7))
        elif word in _RELATIVE:
            days.add(published - timedelta(days=_RELATIVE[word]))
    return days


def date_is_stated(day: date, sources: List["Article"]) -> bool:
    """The model tends to give the publication day when the article states none: ask the text."""
    return any(day in days_in_text(f"{a.title} {shown_text(a)}", a.published) for a in sources)


def shown_text(article: "Article") -> str:
    """The part of the article the model reads."""
    return " ".join(re.sub(r"\s+", " ", article.text or "").split(" ")[:MAX_WORDS])


class Register:
    def __init__(self, encoder, facts: Tuple[Fact, ...] = (), next_id: int = 1):
        self.facts: Dict[int, Fact] = {f.id: f for f in facts}
        self.next_id = next_id
        self.changed: Set[int] = set()      # facts to save
        self.rejected: List[str] = []       # why the code refused part of a reply
        self._encoder = encoder
        self._lock = threading.Lock()       # unrelated stories are read in parallel

    def known_facts(self, story_article_ids: set, batch: List[Article]) -> List[Fact]:
        """The story's latest facts, then the facts of other stories closest to the new articles."""
        story = [f for f in self.facts.values() if story_article_ids & set(f.article_ids)]
        story = sorted(story, key=lambda f: (f.first_reported, f.id))[-STORY_FACTS:]
        shown = {f.id for f in story}
        others = [f for f in self.facts.values() if f.id not in shown]
        if others:
            similarity = (np.stack([f.vector for f in others]) @ np.stack([a.vector for a in batch]).T).max(axis=1)
            best = np.argsort(-similarity)[:NEARBY_FACTS]
            story += [others[i] for i in best if similarity[i] >= NEARBY_SIMILARITY]
        return story

    def update(self, story_article_ids: set, batch: List[Article], client) -> bool:
        """Reads one batch and applies the reply. False when the call failed twice."""
        with self._lock:
            known = self.known_facts(story_article_ids, batch)
        prompt = build_prompt(known, batch)
        for attempt in range(ATTEMPTS):
            try:
                reply = Reply.model_validate_json(client.generate(prompt, json_mode=True, max_tokens=8000))
                break
            except Exception as e:      # network, quota or invalid JSON: same answer, try once more
                error = e
        else:
            logger.warning(f"Fact update failed for {len(batch)} articles: {type(error).__name__}: {str(error)[:200]}")
            return False
        with self._lock:
            self._apply(reply, {f"F{f.id}": f for f in known}, {f"A{i}": a for i, a in enumerate(batch, 1)})
        return True

    def _apply(self, reply: Reply, known: Dict[str, Fact], articles: Dict[str, Article]) -> None:
        for item in reply.items:
            sources = [articles[label] for label in dict.fromkeys(item.articles) if label in articles]
            target = known.get(item.fact or "")
            if not sources:
                self.rejected.append(f"unknown article {item.articles}")
            elif item.action != "new" and target is None:
                self.rejected.append(f"{item.action} of unknown fact {item.fact}")
            elif item.action == "same":
                self._add_sources(target, item, sources)
            elif not (item.text or "").strip():
                self.rejected.append(f"{item.action} without text")
            else:
                self._add_fact(item, sources, corrects=target.id if target else None)

    def _add_fact(self, item: Item, sources: List[Article], corrects: Optional[int]) -> None:
        text = item.text.strip()
        first = min(a.published for a in sources)
        when, precision = self._checked_date(item, sources, text)
        fact = Fact(id=self.next_id, text=text, first_reported=first,
                    vector=self._encoder.encode([text], normalize_embeddings=True)[0],
                    event_date=when, precision=precision, claimed_by=item.claimed_by or None,
                    milestone=item.milestone, corrects=corrects)
        self.next_id += 1
        self.facts[fact.id] = fact
        self._link(fact, item, sources)

    def _checked_date(self, item: Item, sources: List[Article], text: str) -> Tuple[Optional[date], Optional[str]]:
        first = min(a.published for a in sources)
        when, precision = parse_event_date(item.event_date, first)
        if precision == "day" and not date_is_stated(when, sources):
            when, precision = None, None
        if item.event_date and when is None:
            self.rejected.append(f"date {item.event_date}, published {first}: {text[:80]}")
        return when, precision

    def _add_sources(self, fact: Fact, item: Item, sources: List[Article]) -> None:
        """The text never changes. A date is only filled in where there was none."""
        if fact.event_date is None:
            fact.event_date, fact.precision = self._checked_date(item, sources, fact.text)
        fact.first_reported = min([fact.first_reported] + [a.published for a in sources])
        self._link(fact, item, sources)

    def _link(self, fact: Fact, item: Item, sources: List[Article]) -> None:
        self.changed.add(fact.id)
        target = fact.side_article_ids if item.other_affair else fact.article_ids
        target.extend(a.id for a in sources if a.id not in fact.article_ids + fact.side_article_ids)


def build_prompt(known: List[Fact], batch: List[Article]) -> str:
    facts = "\n".join(f"F{f.id} | {f.when} | {f.text}" for f in known) or "none"
    articles = "\n\n".join(
        f"A{i} | {a.source} | published {a.published:%A %Y-%m-%d}\n{a.title}\n"
        + shown_text(a)
        for i, a in enumerate(batch, 1))
    return f"{PROMPT}\nKNOWN FACTS\n{facts}\n\nNEW ARTICLES\n{articles}\n"


def batches(articles: List[Article]) -> List[List[Article]]:
    ordered = sorted(articles, key=lambda a: (a.published, a.id))
    return [ordered[i:i + BATCH_ARTICLES] for i in range(0, len(ordered), BATCH_ARTICLES)]


def chains(stories: Dict[int, List[Article]]) -> List[List[int]]:
    """Story ids grouped so that similar stories are read one after the other: two stories about
    one affair, read at the same time, would each record the same event."""
    ids = list(stories)
    centres = np.stack([np.mean([a.vector for a in stories[s]], axis=0) for s in ids])
    centres /= np.linalg.norm(centres, axis=1, keepdims=True)
    linked = centres @ centres.T >= NEARBY_SIMILARITY
    groups, left = [], set(range(len(ids)))
    while left:
        group, frontier = [], [left.pop()]
        while frontier:
            i = frontier.pop()
            group.append(ids[i])
            near = {j for j in left if linked[i, j]}
            left -= near
            frontier.extend(near)
        groups.append(group)
    return groups
