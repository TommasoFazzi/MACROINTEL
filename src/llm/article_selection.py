"""Rule-based choice of the articles for the global daily report. No model calls.

Each article belongs to the focus area it is closest to. Every area first gets a few places
in turn, then the best remaining articles follow whatever their area, so a day dominated by
one event can show it. No publisher may exceed its share, and an area with nothing relevant
gets nothing.
"""

import math
from collections import Counter, defaultdict
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Tuple

import numpy as np
import yaml

_CONFIG_DIR = Path(__file__).resolve().parents[2] / "config"
FOCUS_AREAS_PATH = _CONFIG_DIR / "focus_areas.yaml"
SELECTION_PATH = _CONFIG_DIR / "report_selection.yaml"

_MAX_COVERAGE = 4
_NEUTRAL_AUTHORITY = 3.5
_SHORT_TEXT_CHARS = 600


@dataclass(frozen=True)
class SelectionConfig:
    mode: str
    writer_articles: int
    max_articles: int
    max_publisher_share: float
    area_reserve: int
    min_area_similarity: float
    coverage_similarity: float
    weights: Dict[str, float]

    def __post_init__(self):
        if self.mode not in ("embedding", "balanced"):
            raise ValueError(f"report_selection.yaml: unknown mode {self.mode!r}")
        if self.writer_articles < 1 or not 0 < self.max_publisher_share <= 1:
            raise ValueError("report_selection.yaml: writer_articles or max_publisher_share out of range")


@dataclass(frozen=True)
class Publisher:
    name: str
    authority: float


@dataclass
class Selection:
    articles: List[Dict[str, Any]]
    area_of: Dict[Any, str]       # article id -> focus area id
    coverage_of: Dict[Any, int]   # article id -> other publishers on the same event
    cap_relaxed: bool = False


def load_selection_config(path: Path = SELECTION_PATH) -> SelectionConfig:
    with open(path, encoding="utf-8") as f:
        return SelectionConfig(**yaml.safe_load(f))


def load_focus_areas(path: Path = FOCUS_AREAS_PATH) -> List[Dict[str, Any]]:
    """Every area of the file. A missing or empty file is an error, never a silent default."""
    with open(path, encoding="utf-8") as f:
        areas = (yaml.safe_load(f) or {}).get("areas")
    if not areas or any(not a.get("id") or not a.get("text") for a in areas):
        raise ValueError(f"No valid focus areas in {path}")
    return areas


def live_filter_areas(areas: List[Dict[str, Any]]) -> List[str]:
    return [a["text"] for a in areas if a.get("live_filter")]


def balanced_areas(areas: List[Dict[str, Any]]) -> Dict[str, str]:
    return {a["id"]: a["text"] for a in areas if a.get("balanced", True)}


def _unit(vectors: Any) -> np.ndarray:
    m = np.asarray(vectors, dtype=float)
    norms = np.linalg.norm(m, axis=1, keepdims=True)
    return m / np.where(norms == 0, 1, norms)


def select_articles(
    articles: List[Dict[str, Any]],
    area_vectors: Dict[str, Any],
    publishers: Dict[str, Publisher],
    config: SelectionConfig,
) -> Selection:
    """Choose up to ``max_articles``, best first.

    The publisher cap is applied to blocks of ``writer_articles``, so it holds for what the
    writer reads and not only for the whole list. It is relaxed only when the other
    publishers cannot fill the first block.
    """
    pool = [a for a in articles if a.get("full_text_embedding") is not None]
    if not pool:
        return Selection([], {}, {})

    vectors = _unit([a["full_text_embedding"] for a in pool])
    area_ids = list(area_vectors)
    similarity = vectors @ _unit(list(area_vectors.values())).T
    best, relevance = similarity.argmax(axis=1), similarity.max(axis=1)

    owners = [publishers.get(a.get("source"), Publisher(a.get("source") or "?", _NEUTRAL_AUTHORITY))
              for a in pool]
    same_event = vectors @ vectors.T >= config.coverage_similarity
    coverage = [len({owners[j].name for j in np.flatnonzero(same_event[i])} - {owners[i].name})
                for i in range(len(pool))]

    w = config.weights
    scores = [
        relevance[i]
        + w["coverage"] * min(coverage[i], _MAX_COVERAGE)
        + w["authority"] * (owners[i].authority - _NEUTRAL_AUTHORITY)
        - w["short_text"] * (len(pool[i].get("full_text") or "") < _SHORT_TEXT_CHARS)
        for i in range(len(pool))
    ]

    ranked = _rank(best, relevance, scores, config)
    order, relaxed = _apply_publisher_cap(ranked, [o.name for o in owners], config)

    return Selection(
        articles=[pool[i] for i in order],
        area_of={a.get("id"): area_ids[best[i]] for i, a in enumerate(pool)},
        coverage_of={a.get("id"): coverage[i] for i, a in enumerate(pool)},
        cap_relaxed=relaxed,
    )


def _rank(best, relevance, scores, config: SelectionConfig) -> List[int]:
    """The first ``area_reserve`` articles of every area in turn, then all the others by score."""
    queues = defaultdict(list)
    for i in sorted(range(len(scores)), key=lambda i: -scores[i]):
        if relevance[i] >= config.min_area_similarity:
            queues[best[i]].append(i)
    ranked = [(min(turn, config.area_reserve), -scores[i], i) for queue in queues.values() for turn, i in enumerate(queue)]
    return [i for _, _, i in sorted(ranked)]


def _apply_publisher_cap(ranked: List[int], owner: List[str], config: SelectionConfig) -> Tuple[List[int], bool]:
    chosen: List[int] = []
    waiting = list(ranked)
    relaxed = False
    while waiting and len(chosen) < config.max_articles:
        size = min(config.writer_articles, config.max_articles - len(chosen))
        cap = max(1, math.floor(size * config.max_publisher_share))
        block, rest, used = [], [], Counter()
        for i in waiting:
            if len(block) < size and used[owner[i]] < cap:
                block.append(i)
                used[owner[i]] += 1
            else:
                rest.append(i)
        if len(block) < size and rest:
            if chosen:            # later blocks are never read by the writer: stop here
                chosen += block
                break
            missing = size - len(block)
            relaxed = True
            block, rest = block + rest[:missing], rest[missing:]
        chosen += block
        waiting = rest
    return chosen, relaxed


def compare_selections(live: List[Dict], balanced: Selection, publishers: Dict[str, Publisher],
                       writer_articles: int) -> str:
    """Markdown comparison of what the writer would read. Titles and counts only, no text."""
    def owner(a):
        known = publishers.get(a.get("source"))
        return known.name if known else a.get("source") or "?"

    def cell(text):
        return str(text).replace("|", "/").replace("\n", " ")

    lists = {"live filter": live[:writer_articles], "balanced": balanced.articles[:writer_articles]}
    lines = ["| | articles | publishers | largest publisher | areas | on events covered by 3+ others |",
             "|---|---|---|---|---|---|"]
    for name, chosen in lists.items():
        if not chosen:
            lines.append(f"| {name} | 0 | | | | |")
            continue
        by_owner = Counter(map(owner, chosen))
        top, count = by_owner.most_common(1)[0]
        areas = {balanced.area_of.get(a.get("id")) for a in chosen} - {None}
        wide = sum(balanced.coverage_of.get(a.get("id"), 0) >= 3 for a in chosen)
        lines.append(f"| {name} | {len(chosen)} | {len(by_owner)} | {cell(top)} {count / len(chosen):.0%} "
                     f"| {len(areas)} | {wide} |")
    if balanced.cap_relaxed:
        lines.append("\nPublisher cap relaxed: too few articles from other publishers.")
    for name, chosen in lists.items():
        lines.append(f"\n<details><summary>{name}</summary>\n")
        lines += [f"{n}. {cell(owner(a))} · {balanced.area_of.get(a.get('id'), '-')} · {cell(a.get('title', ''))}"
                  for n, a in enumerate(chosen, 1)]
        lines.append("\n</details>")
    return "\n".join(lines)
