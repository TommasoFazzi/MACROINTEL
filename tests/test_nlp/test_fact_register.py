import json
from datetime import date

import numpy as np
import pytest

from src.nlp import fact_register as fr


class Encoder:
    """Texts with the same first word point the same way."""
    def encode(self, texts, normalize_embeddings=True):
        return np.stack([vector(t) for t in texts])


def vector(text):
    v = np.zeros(8)
    v[sum(map(ord, text.split()[0].strip(':'))) % 8] = 1.0
    return v


class Client:
    def __init__(self, *replies):
        self.replies, self.prompts = list(replies), []

    def generate(self, prompt, **kwargs):
        self.prompts.append(prompt)
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply if isinstance(reply, str) else json.dumps({"items": reply})


def article(id, day, text="Cuba strike today"):
    return fr.Article(id, f"title {id}", text, date(2026, 12, day), "Source", vector(text))


def strike(**kw):
    return {"action": "new", "articles": ["A1"], "text": "Cuba: the US struck a shipyard.", "event_date": "2026-12-28"} | kw


@pytest.fixture
def register():
    return fr.Register(Encoder())


def test_several_articles_on_one_event_make_one_fact(register):
    register.update({1, 2}, [article(1, 28), article(2, 28)], Client([strike(articles=["A1", "A2"])]))
    register.update({1, 2, 3}, [article(3, 29)], Client([{"action": "same", "fact": "F1", "articles": ["A1"]}]))
    assert len(register.facts) == 1
    assert register.facts[1].article_ids == [1, 2, 3]
    assert register.facts[1].first_reported == date(2026, 12, 28)


def test_correction_keeps_the_old_fact(register):
    register.update({1}, [article(1, 28)], Client([strike(text="Cuba: no further strikes planned.")]))
    register.update({1, 2}, [article(2, 29)], Client([strike(action="correction", fact="F1", text="Cuba: more strikes possible.",
                                                            event_date="2026-12-29")]))
    assert register.facts[1].text == "Cuba: no further strikes planned."
    assert register.facts[2].corrects == 1


@pytest.mark.parametrize("value, expected", [
    ("2026-12-28", (date(2026, 12, 28), "day")),
    ("2026-11", (date(2026, 11, 1), "month")),
    ("2026-12-29", (None, None)),       # after publication
    ("2026-02-30", (None, None)),
    ("Monday", (None, None)),
    (None, (None, None)),
])
def test_event_date(value, expected):
    assert fr.parse_event_date(value, date(2026, 12, 28)) == expected


def test_unknown_date_reads_reported_on_and_is_filled_later(register):
    register.update({1}, [article(1, 28)], Client([strike(event_date="2026-12-30")]))
    assert register.facts[1].when == "reported on 2026-12-28"
    assert "date 2026-12-30" in register.rejected[0]
    register.update({1, 2}, [article(2, 29)], Client([{"action": "same", "fact": "F1", "articles": ["A1"], "event_date": "2026-12-27"}]))
    assert register.facts[1].when == "reported on 2026-12-28"       # article 2 does not name the day
    register.update({1, 2, 3}, [article(3, 29, "Cuba: struck on Sunday")], Client([{"action": "same", "fact": "F1", "articles": ["A1"], "event_date": "2026-12-27"}]))
    assert register.facts[1].when == "2026-12-27"


def test_invented_ids_are_rejected(register):
    register.update({1}, [article(1, 28)], Client([strike(articles=["A9"]), strike(action="same", fact="F7"), strike(text=" ")]))
    assert not register.facts
    assert len(register.rejected) == 3


def test_model_sees_similar_facts_of_other_stories_only(register):
    register.update({1}, [article(1, 28)], Client([strike(), strike(text="Serbia votes on Sunday.")]))
    client = Client([])
    register.update({50}, [article(50, 29)], client)
    assert "F1 | 2026-12-28" in client.prompts[0]
    assert "Serbia" not in client.prompts[0]


def test_news_of_another_affair_is_not_part_of_the_story(register):
    register.update({1}, [article(1, 28)], Client([strike(other_affair=True)]))
    assert register.facts[1].article_ids == [] and register.facts[1].side_article_ids == [1]


def test_bad_reply_is_retried_once_and_then_reported(register):
    assert register.update({1}, [article(1, 28)], Client("not json", [strike()]))
    assert not register.update({2}, [article(2, 28)], Client("not json", RuntimeError("down")))
    assert len(register.facts) == 1


def test_similar_stories_are_read_one_after_the_other():
    stories = {14: [article(1, 28)], 50: [article(2, 28)], 18: [article(3, 28, "Serbia votes")]}
    assert sorted(map(sorted, fr.chains(stories))) == [[14, 50], [18]]


def test_batches_follow_publication_order():
    result = fr.batches([article(i, 29 if i < 5 else 28) for i in range(12)])
    assert [len(b) for b in result] == [10, 2]
    assert result[0][0].id == 5


@pytest.mark.parametrize("text, days", [
    ("The strike on Monday hit Havana", {28}),
    ("28 декабря США нанесли удар", {28}),
    ("On Dec. 24 and December 26", {24, 26}),
    ("Накануне Минобороны заявило, сегодня ответили", {28, 29}),
    ("Удар в воскресенье", {27}),
    ("The ministry said at a regular briefing in May", set()),
])
def test_days_named_by_an_article(text, days):
    assert fr.days_in_text(text, date(2026, 12, 29)) == {date(2026, 12, d) for d in days}


def test_december_read_in_january_is_last_year():
    assert fr.days_in_text("on December 30", date(2027, 1, 2)) == {date(2026, 12, 30)}


def test_publication_day_is_not_accepted_when_the_article_names_none(register):
    register.update({1}, [article(1, 28, "Cuba strike")], Client([strike()]))
    assert register.facts[1].event_date is None
