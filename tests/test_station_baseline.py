"""The same-hour station baseline lets the national TEC comparison work from stored measurements."""
from datetime import datetime, timedelta, timezone

from zgiis.cors.stations import is_surveyor_general, zingsa_cors_stations
from zgiis.space_weather.news_engine import assess
from zgiis.space_weather.public_news import build_news

NOW = datetime(2026, 12, 17, 10, 45, tzinfo=timezone.utc)
CODES = [s.code.lower().rstrip("_") for s in zingsa_cors_stations() if not is_surveyor_general(s.code.lower().rstrip("_"))][:8]


def baseline(days, value, codes=CODES):
    """Archive-shaped records, as built from stored vtec_obs readings."""
    out = []
    for n in range(1, days + 1):
        t = NOW - timedelta(days=n)
        out.append(dict(observed=t.isoformat(), regions=None, event=None, kp=None,
                        stations={c: dict(value=value + (n % 3), time=t.isoformat(), samples=4) for c in codes}))
    return out


def bulletin(value):
    obs = {c: dict(value=value, time=NOW.isoformat(), samples=4) for c in CODES}
    return dict(station_tec=dict(observations=obs),
                metrics=dict(kp=dict(latest=1.0, time=NOW.isoformat())))


def test_stored_history_provides_the_reference_immediately():
    news = build_news(bulletin(20), baseline(20, 20), NOW)
    assert news["national"]["matched"] == len(CODES)
    assert all(row["days"] == 20 for row in news["stations"].values())


def test_fewer_than_ten_comparable_days_is_not_a_comparison():
    news = build_news(bulletin(20), baseline(9, 20), NOW)
    assert news["national"]["matched"] == 0
    assert news["national"].get("percent") is None


def test_baseline_records_never_look_like_a_storm_or_an_event():
    news = build_news(bulletin(20), baseline(20, 20), NOW)
    assert news["event"]["storm"] == 0
    assert news["recent_storm"] is None


def _summary(value, kp=1.0, flux="B4.2"):
    data = bulletin(value)
    data["metrics"]["kp"]["latest"] = kp
    data["solar"] = dict(flux_level=flux)
    data["metrics"]["xray"] = dict(latest=4.2e-7)
    data["public_news"] = build_news(data, baseline(20, 20), NOW)
    return assess(data, NOW)


def test_summary_explains_what_the_readings_mean_instead_of_listing_numbers():
    result = _summary(20)
    answers = result["today"]["answers"]
    assert "no flare is disturbing" in answers["international"]
    assert "storms begin at Kp 5" in answers["international"]
    assert "behaving normally" in answers["zimbabwe"]
    daily = next(c for c in result["candidates"] if c["template"] == "daily_summary")
    assert [s["key"] for s in daily["sections"]] == ["what", "why", "now", "affects", "next"]


def test_a_storm_is_linked_to_the_atmosphere_without_claiming_causation():
    answers = _summary(20, kp=7)["today"]["answers"]
    assert "G3 storm" in answers["international"] and "electron content" in answers["international"]


def test_large_but_normal_variation_is_not_flagged_and_says_so():
    # Every station is far below its average, but the past days vary widely, so no disturbance is flagged.
    past = []
    for n in range(1, 21):
        t = NOW - timedelta(days=n)
        value = 10 + (n * 7) % 30  # 10 to 39 TECU day to day
        past.append(dict(observed=t.isoformat(), regions=None, event=None, kp=None,
                         stations={c: dict(value=value, time=t.isoformat(), samples=4) for c in CODES}))
    data = bulletin(12)
    data["public_news"] = build_news(data, past, NOW)
    today = assess(data, NOW)["today"]
    items = {i["key"]: i for i in today["items"]}
    assert items["ionosphere"]["status"] == "Within typical range"
    deviation = items["tec_deviation"]
    assert deviation["status"].startswith("-")
    assert "normal day-to-day variation" in deviation["detail"]
