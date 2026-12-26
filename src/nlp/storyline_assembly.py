"""
Articles -> storylines, new assembly (shadow since migration 050).

Confirmed by openspec/changes/clustering-reference-benchmark (design.md, 2026-12-26)
against the live method in `narrative_processor.py`. Differences:

- an article is its text vector and its affair-card vector side by side, so a cosine is
  the mean of the two cosines;
- an event is compared with the 10 most recent articles of a storyline, not with a
  drifting centroid, which sits between two affairs once a storyline mixes them;
- articles still waiting are grouped with each other across days, not only within a day;
- the time penalty is capped, so a storyline can wake up after a silence;
- average linkage replaces HDBSCAN, and there is no entity bonus.

Pure state and decisions: no database, no clock, no LLM. `scripts/storyline_shadow.py`
loads and saves the state. The values below were chosen and tested together: changing
one is a new experiment.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Dict, List, Sequence, Set

import numpy as np
from scipy.cluster.hierarchy import fcluster, linkage
from scipy.spatial.distance import squareform

from . import storyline_decisions as sd
from . import storyline_replay as lifecycle

THRESHOLD = 0.62                # mean cosine an event needs to join, and a group to form
NEAR_DUPLICATE = 0.9024         # articles this close are one event
RECENT_MEMBERS = 10
PENALTY_PER_DAY, PENALTY_CAP = 0.05, 0.10
WAITING_DAYS = lifecycle.ORPHAN_TTL_DAYS


def combine(text_vector: np.ndarray, card_vector: np.ndarray) -> np.ndarray:
    """Unit vector whose dot product is the mean of the text and card cosines."""
    parts = [np.asarray(v, dtype=np.float64) for v in (text_vector, card_vector)]
    return np.concatenate([v / max(np.linalg.norm(v), 1e-10) for v in parts]) / np.sqrt(2)


@dataclass
class Article:
    id: int
    title: str
    vector: np.ndarray          # from `combine`


@dataclass
class Event:
    """One article, or several near-duplicates."""
    articles: List[Article]
    since: datetime

    @property
    def mean(self) -> np.ndarray:
        return np.mean([a.vector for a in self.articles], axis=0)


@dataclass
class Storyline:
    id: int
    title: str
    status: str
    momentum: float
    article_count: int
    created_at: datetime
    last_update: datetime
    recent: List[np.ndarray] = field(default_factory=list)      # newest last, at most RECENT_MEMBERS


@dataclass
class State:
    storylines: Dict[int, Storyline] = field(default_factory=dict)      # archived ones may be left out
    waiting: List[Event] = field(default_factory=list)
    next_id: int = 1


@dataclass
class RunResult:
    links: Dict[int, int] = field(default_factory=dict)         # article id -> storyline id, new in this run
    joined: int = 0             # events that joined an existing storyline
    created: int = 0            # storylines
    expired: int = 0            # waiting events given up


def groups(vectors: np.ndarray, threshold: float) -> List[List[int]]:
    """Average-linkage clusters of 2 or more rows with mean cosine >= threshold."""
    if len(vectors) < 2:
        return []
    unit = vectors / np.maximum(np.linalg.norm(vectors, axis=1, keepdims=True), 1e-10)
    distance = np.clip(1 - unit @ unit.T, 0, 2)
    distance = (distance + distance.T) / 2
    np.fill_diagonal(distance, 0)
    labels = fcluster(linkage(squareform(distance, checks=False), "average"), 1 - threshold, "distance")
    members: Dict[int, List[int]] = {}
    for i, label in enumerate(labels):
        members.setdefault(int(label), []).append(i)
    return [m for m in members.values() if len(m) > 1]


class _Run:
    def __init__(self, state: State, now: datetime):
        self.state, self.now, self.result = state, now, RunResult()
        self.touched: Set[int] = set()

    def _link(self, storyline: Storyline, event: Event) -> None:
        for a in event.articles:
            self.result.links[a.id] = storyline.id
        storyline.recent = (storyline.recent + [a.vector for a in event.articles])[-RECENT_MEMBERS:]
        self.touched.add(storyline.id)

    def _join(self, storyline: Storyline, event: Event) -> None:
        self._link(storyline, event)
        storyline.article_count += len(event.articles)
        storyline.momentum = min(1.0, storyline.momentum + sd.momentum_bump(len(event.articles)))
        storyline.status = sd.promote_status(storyline.status, storyline.article_count)
        storyline.last_update = self.now
        self.result.joined += 1

    def _create(self, events: Sequence[Event]) -> None:
        largest = max(events, key=lambda e: len(e.articles))
        s = Storyline(self.state.next_id, largest.articles[0].title[:100], "emerging", lifecycle.INITIAL_MOMENTUM,
                      sum(len(e.articles) for e in events), self.now, self.now)
        self.state.next_id += 1
        self.state.storylines[s.id] = s
        for e in events:
            self._link(s, e)
        self.result.created += 1

    def _best(self, events: Sequence[Event]) -> List[int | None]:
        """Best storyline id per event, or None below the threshold. Decided on the state as it is now."""
        open_ = [s for s in self.state.storylines.values() if s.status in ("emerging", "active") and s.recent]
        if not open_ or not events:
            return [None] * len(events)
        cosines = np.stack([e.mean for e in events]) @ np.stack([np.mean(s.recent, axis=0) for s in open_]).T
        silence = np.array([max(0.0, (self.now - s.last_update).total_seconds() / 86400) for s in open_])
        scores = cosines - np.minimum(PENALTY_PER_DAY * silence, PENALTY_CAP)
        best = scores.argmax(axis=1)
        return [open_[j].id if scores[i, j] >= THRESHOLD else None for i, j in enumerate(best)]

    def _assign(self, events: List[Event]) -> List[Event]:
        """Joins what matches; returns the rest."""
        rest = []
        for event, sid in zip(events, self._best(events)):
            if sid is None:
                rest.append(event)
            else:
                self._join(self.state.storylines[sid], event)
        return rest

    def _group(self, events: List[Event]) -> List[Event]:
        """Creates storylines from events that belong together; returns the rest."""
        used: Set[int] = set()
        for members in groups(np.stack([e.mean for e in events]), THRESHOLD) if len(events) > 1 else []:
            self._create([events[i] for i in members])
            used.update(members)
        return [e for i, e in enumerate(events) if i not in used]

    def _decay(self) -> None:
        """Same lifecycle as prod (DECAY_RULE_*_SQL), on the constants pinned in storyline_replay."""
        def silent(s: Storyline, days: int) -> bool:
            return s.last_update < self.now - timedelta(days=days)

        for s in self.state.storylines.values():
            if s.status in ("emerging", "active") and silent(s, lifecycle.RULE_1_STALE_DAYS):
                s.momentum *= lifecycle.MOMENTUM_DECAY_FACTOR
            if s.status == "active" and s.momentum < lifecycle.RULE_2_MOMENTUM_BELOW:
                s.status = "stabilized"
            if s.status in ("emerging", "stabilized") and silent(s, lifecycle.RULE_3_STABILIZED_DAYS):
                s.status = "archived"
            if (s.status == "emerging" and s.article_count < lifecycle.RULE_4_MIN_ARTICLES
                    and s.created_at < self.now - timedelta(days=lifecycle.RULE_4_DAYS)):
                s.status = "archived"

    def execute(self, articles: Sequence[Article]) -> RunResult:
        events = [Event([articles[i] for i in members], self.now)
                  for members in sd.micro_cluster_indices(np.stack([a.vector for a in articles]), NEAR_DUPLICATE)]

        oldest = self.now - timedelta(days=WAITING_DAYS)
        waiting = [e for e in self.state.waiting if e.since >= oldest]
        self.result.expired = len(self.state.waiting) - len(waiting)
        waiting = self._assign(waiting)

        rest = self._group(self._assign(events))        # today's articles first ...
        self.state.waiting = self._group(waiting + rest)    # ... then with those of other days

        for sid in self.touched:
            if sd.is_off_topic(self.state.storylines[sid].title, None):
                self.state.storylines[sid].status = "archived"
        self._decay()
        return self.result


def run(state: State, articles: Sequence[Article], now: datetime) -> RunResult:
    """Place `articles` (new, neither linked nor waiting) and update `state` in place."""
    return _Run(state, now).execute(articles) if articles else RunResult()
