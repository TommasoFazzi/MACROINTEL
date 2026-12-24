"""Outage recovery: page parsing, date checks and what gets recorded."""

from datetime import date, datetime

import pytest

from scripts import backfill_outage as bo
from scripts import fetch_daily_market_data as market

WINDOW = (datetime(2026, 12, 10), datetime(2026, 12, 10, 23, 59, 59))


def _article(**kw):
    return {**bo.make_item('S', 'https://x.org/news/some-long-slug', 'Title', datetime(2026, 12, 10, 9)), **kw}


@pytest.mark.unit
def test_kommersant_times_are_converted_from_moscow(monkeypatch):
    block = ('<article class="uho rubric_lenta__item js-article" data-article-docsid="42" '
             'data-article-title="A &quot;B&quot;"><p>10.12.2026, 23:31</p>')
    monkeypatch.setattr(bo, 'fetch', lambda url: block)
    monkeypatch.setattr(bo.time, 'sleep', lambda s: None)
    items = bo.collect_kommersant(WINDOW)
    assert len(items) == 3  # one per section
    assert items[0]['link'] == 'https://www.kommersant.ru/doc/42'
    assert items[0]['title'] == 'A "B"'
    assert items[0]['published'] == datetime(2026, 12, 10, 20, 31)


@pytest.mark.unit
def test_aljazeera_keeps_text_sections_and_rss_link_form(monkeypatch):
    row = '<url><loc>https://www.aljazeera.com{}</loc><lastmod>2026-12-10T05:00:00+00:00</lastmod></url>'
    body = ''.join(row.format(p) for p in ('/news/2026/12/10/a-b', '/video/2026/12/10/c', '/news/liveblog/2026/12/10/d'))
    monkeypatch.setattr(bo, 'fetch', lambda url: body)
    assert [i['link'] for i in bo.collect_aljazeera(WINDOW)] == [
        'https://www.aljazeera.com/news/2026/12/10/a-b?traffic_source=rss']


@pytest.mark.unit
@pytest.mark.parametrize("page,kept", [
    ({'date': '2026-12-10'}, True), ({'date': '2026-12-09'}, False), ({'date': None}, False), (None, False),
])
def test_undated_archive_items_follow_the_page_date(page, kept):
    article = _article(published=None, date_from_page=True, full_content=page)
    assert bo.settle_page_metadata(article, WINDOW) is kept


@pytest.mark.unit
@pytest.mark.parametrize("link", ['https://x.org/news/some-long-slug', 'https://x.org/2026/12/some-long-slug/417984/'])
def test_slug_title_is_replaced_by_the_page_title(link):
    article = _article(link=link, title=bo.title_from_slug(link), full_content={'title': 'Real title'})
    assert bo.settle_page_metadata(article, WINDOW)
    assert article['title'] == 'Real title'


@pytest.mark.unit
def test_isw_day_without_assessment_is_dropped():
    assert not bo.settle_page_metadata(_article(source='ISW - Iran Update', full_content=None), WINDOW)


@pytest.mark.unit
def test_market_range_runs_oldest_first(monkeypatch):
    days = []
    monkeypatch.setattr(market, 'fetch_macro_data', lambda d, *a: days.append(d) or True)
    monkeypatch.setattr('sys.argv', ['x', '--date', '2026-12-07', '--end-date', '2026-12-09'])
    assert market.main() == 0
    assert days == [date(2026, 12, 7), date(2026, 12, 8), date(2026, 12, 9)]
