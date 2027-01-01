"""Macro values: final session closes, contract changes, ECB FX, what the report reads."""
import sys
from datetime import date, datetime, timedelta, timezone
from unittest.mock import MagicMock

import pytest

import src.integrations.openbb_service as obs
from src.integrations.market_calendar import session_is_final
from src.integrations.openbb_service import (
    OpenBBMarketService, contract_symbols, ecb_cross_rates, latest_session, roll_ratio, settle_decision,
)

pytestmark = pytest.mark.unit

TUE = date(2026, 6, 23)


def _service():
    svc = object.__new__(OpenBBMarketService)
    svc.db = MagicMock()
    return svc


# ---------------------------------------------------------------------------
# when a session close is final
# ---------------------------------------------------------------------------

EVENING = datetime(2026, 6, 24, 1, 30, tzinfo=timezone.utc)   # 21:30 in New York, still 23 June
MORNING = datetime(2026, 6, 24, 7, 20, tzinfo=timezone.utc)   # 03:20 in New York


def test_session_is_final_only_after_midnight_in_new_york():
    assert not session_is_final(TUE, EVENING)
    assert session_is_final(TUE, MORNING)
    winter = date(2026, 12, 30)
    assert not session_is_final(winter, datetime(2026, 12, 31, 4, 59, tzinfo=timezone.utc))
    assert session_is_final(winter, datetime(2026, 12, 31, 5, 0, tzinfo=timezone.utc))


def test_settle_decision():
    def action(*stored):
        change = settle_decision("COPPER", TUE, 5.9815, *stored)
        return change and change.action
    assert action() == "insert"
    assert action(5.35, EVENING) == "overwrite"      # +11.8%: the size plays no role
    assert action(5.35, None) == "overwrite"         # older row, unknown reading time
    assert action(5.9815, EVENING) == "confirm"
    assert action(5.9815, MORNING) is None
    assert action(5.35, MORNING) == "revised"


# ---------------------------------------------------------------------------
# contract changes
# ---------------------------------------------------------------------------

def test_contract_symbols_cross_the_year():
    assert contract_symbols("NG=F", date(2026, 12, 30)) == [
        "NGZ26.NYM", "NGF27.NYM", "NGG27.NYM", "NGH27.NYM", "NGJ27.NYM", "NGK27.NYM"]


def test_every_futures_key_has_an_exchange():
    for cfg in OpenBBMarketService.MACRO_INDICATORS.values():
        if cfg.get("symbol", "").endswith("=F"):
            assert contract_symbols(cfg["symbol"], TUE)


D29, D30, D31 = date(2026, 12, 29), date(2026, 12, 30), date(2026, 12, 31)
GAS = {D29: 3.080, D30: 2.748, D31: 2.689}
GAS_CONTRACTS = {"NGF27.NYM": {D29: 3.080}, "NGG27.NYM": {D29: 2.766, D30: 2.748, D31: 2.689}}


def test_roll_ratio_only_on_the_first_session_of_the_new_contract():
    def ratio(d):
        return roll_ratio("NG=F", GAS, d, lambda name: GAS_CONTRACTS.get(name, {}))
    assert ratio(D30) == pytest.approx(2.766 / 3.080)
    assert ratio(D31) is None
    assert ratio(D29) is None  # nothing before it


def test_equal_price_by_chance_is_not_a_contract_change():
    contracts = {"GCZ26.CMX": {D29: 100.0, D30: 101.0}, "GCF27.CMX": {D29: 99.0, D30: 101.0}}
    assert roll_ratio("GC=F", {D29: 100.0, D30: 101.0}, D30, lambda n: contracts.get(n, {})) is None
    only_later = {k: v for k, v in contracts.items() if k.startswith("GCF")}
    assert roll_ratio("GC=F", {D29: 100.0, D30: 101.0}, D30,
                      lambda n: only_later.get(n, {})) == pytest.approx(0.99)


# ---------------------------------------------------------------------------
# settle_sessions
# ---------------------------------------------------------------------------

def _settle_setup(monkeypatch, closes, stored, now=MORNING, key="VIX"):
    svc = _service()
    monkeypatch.setattr(svc, "_session_keys", lambda: [key])
    monkeypatch.setattr(OpenBBMarketService, "_yf_daily_closes", staticmethod(lambda sym, s, e: dict(closes)))
    monkeypatch.setattr(svc, "_stored_values", lambda k, dates: {d: v for d, v in stored.items() if d in dates})
    monkeypatch.setattr(svc, "_upsert_indicator_metadata", lambda **k: None)
    monkeypatch.setattr(obs, "session_is_final", lambda d, at=None: session_is_final(d, at or now))
    written, warnings = [], []
    monkeypatch.setattr(svc, "_upsert_rows_and_recompute", lambda k, rows, ratios=None: written.append((rows, ratios)))
    monkeypatch.setattr(obs, "report_run_warning", lambda title, message: warnings.append(message))
    return svc, written, warnings


# 2026-06-19 is a NYSE holiday (Juneteenth)
CLOSES = {date(2026, 6, 18): 61.0, date(2026, 6, 19): 61.5, date(2026, 6, 22): 61.8, date(2026, 6, 23): 62.02}


def test_evening_run_does_not_store_the_session_still_open_in_new_york(monkeypatch):
    svc, written, _ = _settle_setup(monkeypatch, CLOSES, {date(2026, 6, 18): (61.0, MORNING)}, now=EVENING)
    result = svc.settle_sessions(TUE, lookback=2)
    assert written == [({date(2026, 6, 22): 61.8}, {})]
    assert result.missing == []


def test_morning_run_stores_it_and_skips_the_holiday(monkeypatch):
    svc, written, _ = _settle_setup(monkeypatch, CLOSES, {date(2026, 6, 22): (55.0, EVENING - timedelta(days=1))})
    result = svc.settle_sessions(TUE, lookback=3)
    assert written == [({date(2026, 6, 18): 61.0, date(2026, 6, 22): 61.8, TUE: 62.02}, {})]
    assert [c.action for c in result.changes] == ["insert", "overwrite", "insert"]


def test_revised_final_value_is_reported_not_written(monkeypatch):
    svc, written, warnings = _settle_setup(monkeypatch, {TUE: 62.02}, {TUE: (61.0, MORNING)})
    assert [c.action for c in svc.settle_sessions(TUE, lookback=1).changes] == ["revised"]
    assert written == [] and "61.0" in warnings[0] and "62.02" in warnings[0]


def test_missing_last_session_is_reported(monkeypatch):
    svc, written, _ = _settle_setup(monkeypatch, {date(2026, 6, 22): 61.8}, {})
    assert svc.settle_sessions(TUE).missing == ["VIX"]
    assert written  # what Yahoo has is stored anyway


def test_dry_run_writes_nothing(monkeypatch):
    svc, written, _ = _settle_setup(monkeypatch, CLOSES, {})
    assert svc.settle_sessions(TUE, dry_run=True).changes and written == []


def test_settle_passes_contract_changes(monkeypatch):
    svc, written, _ = _settle_setup(monkeypatch, {}, {}, key="NATURAL_GAS",
                                    now=datetime(2027, 1, 1, 7, tzinfo=timezone.utc))
    bars = {"NG=F": GAS, **GAS_CONTRACTS}
    monkeypatch.setattr(OpenBBMarketService, "_yf_daily_closes", staticmethod(lambda sym, s, e: bars.get(sym, {})))
    svc.settle_sessions(D31, lookback=3)
    assert written == [(GAS, {D30: pytest.approx(0.898052, abs=1e-6)})]


def test_session_keys_scope():
    keys = _service()._session_keys()
    assert {"SILVER", "GOLD", "WTI_OIL", "TTF_GAS", "VIX", "DOLLAR_INDEX", "SP500"} <= set(keys)
    for excluded in ("BITCOIN", "URANIUM", "USD_CNH", "EUR_USD", "US_10Y_YIELD", "EUR_RON"):
        assert excluded not in keys


# ---------------------------------------------------------------------------
# what the report reads
# ---------------------------------------------------------------------------

def _row(key, d, value, previous, unit="USD", category="COMMODITIES"):
    return {"indicator_key": key, "date": d, "value": value, "previous_value": previous, "unit": unit,
            "category": category}


def test_context_text_uses_the_session_before_and_dates_older_values():
    svc = _service()
    svc.db.get_latest_macro_rows.return_value = [
        _row("WTI_OIL", date(2026, 12, 28), 79.89, 78.00), _row("GOLD", date(2026, 12, 28), 3603.1, 3600.0),
        _row("US_10Y_YIELD", date(2026, 12, 24), 4.20, 4.10, "%", "RATES")]
    text = svc.get_macro_context_text(date(2026, 12, 29))
    wti, rate = (next(l for l in text.split("\n") if name in l) for name in ("WTI OIL", "US 10Y YIELD"))
    assert "28/12/2026" in text.split("\n")[0]
    assert "+2.4%" in wti and "[28/12]" not in wti   # Monday against the Thursday before the holiday
    assert "[24/12]" in rate


def test_latest_session_is_the_date_of_most_rows():
    rows = [_row("BITCOIN", date(2026, 12, 27), 1, 1), _row("GOLD", date(2026, 12, 24), 1, 1),
            _row("SILVER", date(2026, 12, 24), 1, 1)]
    assert latest_session(rows) == date(2026, 12, 24)


# ---------------------------------------------------------------------------
# ECB FX
# ---------------------------------------------------------------------------

def test_ecb_cross_rates():
    out = ecb_cross_rates({"USD": 1.16, "JPY": 185.0, "GBP": 0.86, "CNY": 8.0})
    assert out["EUR_USD"] == 1.16
    assert round(out["USD_JPY"], 4) == 159.4828
    assert round(out["USD_GBP"], 4) == round(1.16 / 0.86, 4)  # USD per GBP
    assert round(out["USD_CNY"], 4) == round(8.0 / 1.16, 4)
    assert ecb_cross_rates({"JPY": 185.0}) == {}


def test_save_ecb_fx_writes_last_sessions_only(monkeypatch):
    svc = _service()
    data = {date(2026, 3, 30): {"EUR_USD": 1.05}, date(2026, 3, 31): {"EUR_USD": 1.06},
            date(2026, 4, 1): {"EUR_USD": 1.07}, date(2026, 4, 2): {"EUR_USD": 1.08},
            date(2026, 4, 7): {"EUR_USD": 1.09}, date(2026, 4, 8): {"EUR_USD": 1.10}}
    monkeypatch.setattr(obs, "fetch_ecb_fx", lambda s, e: data)
    monkeypatch.setattr(svc, "_upsert_indicator_metadata", lambda **kw: None)
    written = {}
    monkeypatch.setattr(svc, "_upsert_rows_and_recompute", lambda key, rows: written.__setitem__(key, rows))
    assert svc._save_ecb_fx(date(2026, 4, 8)) is False  # JPY/GBP/CNY missing in this stub
    assert written["EUR_USD"] == {date(2026, 3, 31): 1.06, date(2026, 4, 1): 1.07, date(2026, 4, 2): 1.08,
                                  date(2026, 4, 7): 1.09, date(2026, 4, 8): 1.10}  # a trading week


@pytest.mark.parametrize("timeouts,ok", [(0, True), (2, True), (3, False)])
def test_fetch_ecb_fx_retries_timeouts(monkeypatch, timeouts, ok):
    import requests
    calls = []

    class Response:
        text = "CURRENCY,TIME_PERIOD,OBS_VALUE\nUSD,2026-12-21,1.0707\n"

        def raise_for_status(self):
            pass

    def get(*a, **kw):
        calls.append(1)
        if len(calls) <= timeouts:
            raise requests.ReadTimeout("slow")
        return Response()

    monkeypatch.setattr(requests, "get", get)
    monkeypatch.setattr(obs.time, "sleep", lambda s: None)
    if ok:
        assert obs.fetch_ecb_fx(date(2026, 12, 21), date(2026, 12, 21))[date(2026, 12, 21)]["EUR_USD"] == 1.0707
    else:
        with pytest.raises(requests.ReadTimeout):
            obs.fetch_ecb_fx(date(2026, 12, 21), date(2026, 12, 21))
    assert len(calls) == min(timeouts + 1, 3)


def test_save_ecb_fx_api_failure(monkeypatch):
    svc = _service()

    def boom(s, e):
        raise ConnectionError("down")

    monkeypatch.setattr(obs, "fetch_ecb_fx", boom)
    assert svc._save_ecb_fx(date(2026, 4, 8)) is False


# ---------------------------------------------------------------------------
# ensure_daily_macro_data: holiday rule, ECB keys, no fallback
# ---------------------------------------------------------------------------

def _ensure_setup(monkeypatch, nyse_open, yf_result):
    svc = _service()
    monkeypatch.setattr(svc, "_has_macro_data", lambda d, country_code=None: False)
    monkeypatch.setattr(svc, "_save_ecb_fx", lambda d: True)
    monkeypatch.setattr(svc, "_fetch_indicator_openbb_fixed", lambda series, d: None)
    monkeypatch.setattr(svc, "_upsert_indicator_metadata", lambda **kw: None)
    monkeypatch.setattr(obs.time, "sleep", lambda s: None)
    quotes = []
    monkeypatch.setattr(svc, "_fetch_indicator_openbb", lambda obb, key, cfg, d: quotes.append(key) or 6.7)
    monkeypatch.setattr(obs, "get_obb", lambda: object())
    yf_calls = []
    monkeypatch.setattr(svc, "_fetch_indicator_yfinance",
                        lambda sym, target_date=None: yf_calls.append(sym) or yf_result(sym, target_date))
    saved = []
    monkeypatch.setattr(svc, "_save_macro_indicator", lambda d, key, *a, **k: saved.append((key, d)) or True)
    monkeypatch.setattr(obs, "is_nyse_open", lambda d: nyse_open)
    return svc, saved, yf_calls, quotes


def test_daily_fetch_leaves_session_closes_to_settle_sessions(monkeypatch):
    svc, saved, _, _ = _ensure_setup(monkeypatch, nyse_open=True, yf_result=lambda s, d: (1.0, d))
    svc.ensure_daily_macro_data(TUE)
    keys = {k for k, _ in saved}
    assert not keys & set(svc._session_keys())
    assert {"BITCOIN", "URANIUM"} <= keys


def test_holiday_skips_the_uranium_fund(monkeypatch):
    svc, saved, yf_calls, quotes = _ensure_setup(monkeypatch, nyse_open=False,
                                                 yf_result=lambda s, d: (1.0, d))
    svc.ensure_daily_macro_data(date(2026, 6, 19))
    keys = {k for k, _ in saved}
    assert "URANIUM" not in keys
    assert "BITCOIN" in keys  # crypto still written
    assert "EUR_RON" not in keys  # Romania vertical disabled in config/verticals.yaml
    assert not {"EURUSD=X", "JPY=X", "GBPUSD=X", "CNY=X"} & set(yf_calls)  # ECB keys not read from Yahoo


def _set_today(monkeypatch, today):
    class FakeDate(date):
        @classmethod
        def today(cls):
            return today
    monkeypatch.setattr(obs, "date", FakeDate)


def test_no_fallback_save_when_yahoo_fails(monkeypatch):
    svc, saved, yf_calls, quotes = _ensure_setup(monkeypatch, nyse_open=True, yf_result=lambda s, d: None)
    _set_today(monkeypatch, TUE)
    svc.ensure_daily_macro_data(TUE)
    assert quotes == ["USD_CNH"]  # only the declared quote series uses the live quote
    assert [k for k, _ in saved] == ["USD_CNH"]
    assert saved[0][1] == TUE


def test_live_quote_is_not_saved_under_a_past_date(monkeypatch):
    svc, saved, _, quotes = _ensure_setup(monkeypatch, nyse_open=True, yf_result=lambda s, d: (1.0, d))
    _set_today(monkeypatch, TUE + timedelta(days=5))
    svc.ensure_daily_macro_data(TUE)
    assert quotes == [] and "USD_CNH" not in {k for k, _ in saved}
    assert "BITCOIN" in {k for k, _ in saved}


# ---------------------------------------------------------------------------
# fetch_daily_market_data
# ---------------------------------------------------------------------------

def _script(monkeypatch, missing=()):
    import scripts.fetch_daily_market_data as fd
    svc = MagicMock()
    svc.ensure_daily_macro_data.return_value = True
    svc.get_macro_context_text.return_value = ""
    svc.settle_sessions.return_value = obs.SettleResult(missing=list(missing))
    monkeypatch.setattr(obs, "OpenBBMarketService", MagicMock(return_value=svc))
    monkeypatch.setattr(fd, "DatabaseManager", MagicMock())
    return fd, svc


def test_every_fetch_settles_the_sessions(monkeypatch):
    fd, svc = _script(monkeypatch)
    assert fd.fetch_macro_data(TUE) is True
    svc.settle_sessions.assert_called_once_with(TUE, 3)


@pytest.mark.parametrize("missing, code", [((), 0), (("COPPER",), 3)])
def test_settle_only(monkeypatch, missing, code):
    fd, svc = _script(monkeypatch, missing)
    monkeypatch.setattr(sys, "argv", ["x", "--date", "2026-06-23", "--settle-only", "--lookback", "60"])
    assert fd.main() == code
    svc.settle_sessions.assert_called_once_with(TUE, 60, False)
    svc.ensure_daily_macro_data.assert_not_called()


def test_closes_are_settled_right_before_the_report():
    from scripts.daily_pipeline import DEFAULT_STEPS
    names = [s.name for s in DEFAULT_STEPS]
    assert names[names.index("market_close") + 1] == "generate_report"
