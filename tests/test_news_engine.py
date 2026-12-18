import json
from datetime import datetime, timedelta, timezone

from zgiis.space_weather.news_engine import (
    DEFAULTS, MemoryNewsStore, PENDING, UNAVAILABLE, assess, policy, public_view, run_publication,
)
from zgiis.space_weather.public_news import DAY, build_news

NORTH = ("muto", "zinh", "cent", "karo", "kari")
CENTRAL = ("lupa", "kwek", "gokw", "chim", "chiv")
SOUTH = ("mata", "gsu", "chir", "beit")
BASE = {c: 20 for c in NORTH + CENTRAL + SOUTH}


def at(hour, minute=0, day=14):
    """UTC time; CAT is two hours ahead (day 14 is a Saturday)."""
    return datetime(2026, 11, day, hour, minute, tzinfo=timezone.utc)


def readings(t, values):
    return {c: dict(time=t.isoformat(), value=v, samples=3) for c, v in values.items()}


def history(now, base=BASE):
    return [dict(observed=(now - i * DAY).isoformat(),
                 stations=readings(now - i * DAY, {c: v + i % 3 - 1 for c, v in base.items()}), kp=2)
            for i in range(1, 16)]


def bulletin(now, shift=None, kp=2, base=BASE, solar=None, xray=None, forecast=None, past=None, stale=False):
    values = {c: v + (shift or {}).get(c, 0) for c, v in base.items()}
    when = now - timedelta(hours=1) if stale else now
    data = dict(
        metrics=dict(kp=dict(time=now.isoformat(), latest=kp), xray=dict(latest=xray)),
        station_tec=dict(observations=readings(when, values)),
        solar=solar or {}, forecast=forecast or [])
    data["public_news"] = build_news(data, past if past is not None else history(now, base), now)
    return data


def everywhere(amount):
    return {c: amount for c in BASE}


def templates(result):
    return [c["template"] for c in result["candidates"]]


def test_quiet_conditions_publish_no_event_story():
    now = at(10)
    result = assess(bulletin(now), now)
    assert set(templates(result)) <= {"daily_summary", "education"}
    assert result["today"]["items"][2]["status"] == "Within typical range"


def test_storm_with_enhancement_uses_measured_percent_and_region_names():
    now = at(10)
    shift = {**everywhere(0), **{c: 25 for c in NORTH + CENTRAL}, **{c: 8 for c in SOUTH}}
    data = bulletin(now, shift, kp=7)
    result = assess(data, now)
    story = next(c for c in result["candidates"] if c["template"] == "storm_tec_enhancement")
    percent = data["public_news"]["national"]["percent"]
    body = " ".join(story["body"])
    assert f"{abs(percent):.0f}% above" in body and "G3" in body
    assert story["headline"].startswith("Powerful Geomagnetic Storm")
    assert story["severity"] == 3 and story["category"] == "tec" and "gnss" in story["categories"]
    assert story["visual"]["type"] == "station_tec" and len(story["visual"]["points"]) == len(BASE)
    assert "45%" not in body


def test_moderate_storm_is_not_called_powerful():
    now = at(10)
    result = assess(bulletin(now, everywhere(20), kp=5), now)
    story = next(c for c in result["candidates"] if c["template"] == "storm_tec_enhancement")
    assert story["headline"].startswith("Geomagnetic Storm") and story["severity"] == 2
    assert "infrastructure_gic" in templates(result)


def test_stable_ionosphere_during_storm():
    now = at(10)
    result = assess(bulletin(now, kp=7), now)
    found = templates(result)
    assert "stable_during_storm" in found and "storm_tec_enhancement" not in found
    story = next(c for c in result["candidates"] if c["template"] == "stable_during_storm")
    assert story["headline"].endswith("Powerful Global Solar Storm")


def test_negative_disturbance_names_the_region_and_only_claims_recovery_when_supported():
    now = at(10)
    drop = {c: -14 for c in SOUTH}
    past = history(now)
    past[1]["kp"] = 7  # two days ago, inside the 72-hour recovery window
    after = assess(bulletin(now, drop, kp=2, past=past), now)
    story = next(c for c in after["candidates"] if c["template"] == "negative_disturbance")
    assert story["headline"] == "Electron Content Drops Across Southern Zimbabwe Following Solar Storm"
    assert "recovery phase" in " ".join(story["body"])
    plain = assess(bulletin(now, drop, kp=2), now)
    story = next(c for c in plain["candidates"] if c["template"] == "negative_disturbance")
    assert "Following Solar Storm" not in story["headline"]
    assert "recovery phase" not in " ".join(story["body"])


def test_regional_contrast_requires_daytime_quiet_sun_and_a_real_difference():
    now = at(10)
    base = {**BASE, **{c: 30 for c in NORTH}}
    assert "regional_contrast" in templates(assess(bulletin(now, base=base), now))
    assert "regional_contrast" not in templates(assess(bulletin(now), now))
    assert "regional_contrast" not in templates(assess(bulletin(now, base=base, kp=6), now))
    night = at(21)
    assert "regional_contrast" not in templates(assess(bulletin(night, base=base), night))


def test_nighttime_local_disturbance_only_in_quiet_conditions_after_sunset():
    night = at(21)
    shift = {c: 20 for c in NORTH}
    result = assess(bulletin(night, shift, kp=2), night)
    story = next(c for c in result["candidates"] if c["template"] == "local_disturbance_quiet")
    assert "northern Zimbabwe" in " ".join(story["body"])
    day = at(10)
    assert "local_disturbance_quiet" not in templates(assess(bulletin(day, shift, kp=2), day))
    assert "local_disturbance_quiet" not in templates(assess(bulletin(night, shift, kp=6), night))


def test_daytime_regional_increase_reports_only_supported_observations():
    now = at(10)
    data = bulletin(now, {c: 10 for c in NORTH}, kp=2)
    story = next(c for c in assess(data, now)["candidates"] if c["template"] == "regional_enhancement_quiet")
    assert "Northern Zimbabwe" in story["headline"]
    assert f"{data['public_news']['regions']['Northern']['percent']:.0f}%" in " ".join(story["body"])
    assert "cannot confirm" in " ".join(story["body"])
    assert "regional_enhancement_quiet" not in templates(assess(bulletin(now), now))
    assert "regional_enhancement_quiet" not in templates(assess(bulletin(now, {c: 10 for c in NORTH}, kp=None), now))
    assert "regional_enhancement_quiet" not in templates(assess(bulletin(now, {c: 10 for c in NORTH}, kp=6), now))
    assert "regional_enhancement_quiet" not in templates(assess(bulletin(now, {c: 10 for c in NORTH}, stale=True), now))
    night = at(21)
    assert "regional_enhancement_quiet" not in templates(assess(bulletin(night, {c: 10 for c in NORTH}), night))


def test_regional_decrease_does_not_claim_quiet_conditions_without_kp():
    now = at(10)
    story = next(c for c in assess(bulletin(now, {c: -10 for c in SOUTH}, kp=None), now)["candidates"]
                 if c["template"] == "negative_disturbance")
    assert "unavailable" in " ".join(story["body"]).lower()
    assert "No concurrent global geomagnetic storm" not in " ".join(story["body"])


def test_regional_stories_require_a_numeric_reference_percentage():
    now = at(10)
    data = bulletin(now, {c: 10 for c in NORTH})
    data["public_news"]["regions"]["Northern"]["percent"] = None
    result = assess(data, now)
    assert "regional_enhancement_quiet" not in templates(result)
    night = at(21)
    data = bulletin(night, {c: 10 for c in NORTH})
    data["public_news"]["regions"]["Northern"]["percent"] = None
    assert "local_disturbance_quiet" not in templates(assess(data, night))


def test_solar_story_needs_a_fresh_forecast_and_uses_the_real_sun_image():
    now = at(10)
    solar = dict(flare_issue=now.isoformat(), m_percent=60, x_percent=15, active_regions=4, flux_level="M1.2",
                 aia193=dict(url="https://sdo.example/aia.jpg", image_time="10:00 UTC", title="AIA 193"))
    result = assess(bulletin(now, solar=solar, xray=1.2e-5), now)
    story = next(c for c in result["candidates"] if c["template"] == "solar_flare_risk")
    assert story["visual"]["url"] == "https://sdo.example/aia.jpg" and story["visual"]["credit"] == "NASA SDO / GSFC"
    assert "60% chance" in story["body"][0] and "4 sunspot" in " ".join(story["body"])
    stale = {**solar, "flare_issue": (now - timedelta(hours=40)).isoformat()}
    assert "solar_flare_risk" not in templates(assess(bulletin(now, solar=stale), now))
    low = {**solar, "m_percent": 10, "x_percent": 1}
    assert "solar_flare_risk" not in templates(assess(bulletin(now, solar=low), now))


def test_missing_measurements_are_never_assumed_normal():
    now = at(10)
    data = bulletin(now, stale=True, kp=2)
    data["metrics"]["kp"]["time"] = (now - timedelta(hours=9)).isoformat()
    data["public_news"] = build_news(data, history(now), now)
    result = assess(data, now)
    status = {item["key"]: item["status"] for item in result["today"]["items"]}
    assert status["ionosphere"] == PENDING and status["tec_deviation"] == PENDING
    assert status["solar"] == UNAVAILABLE and status["geomagnetic"] == UNAVAILABLE
    assert status["regional"] == PENDING and status["gnss"] == PENDING
    assert set(templates(result)) <= {"daily_summary", "education"}
    assert assess(dict(metrics={}, forecast=[]), now)["candidates"] == []


def test_outlook_keeps_the_four_evidence_classes_apart():
    now = at(10)
    issued = (now - timedelta(hours=3)).isoformat()
    days = [dict(date=(now + timedelta(days=i)).date().isoformat(), issued_utc=issued, geomag_issued_utc=issued,
                 max_kp=6 if i == 1 else 3, g1_percent=40 if i == 1 else 5) for i in range(5)]
    outlook = assess(bulletin(now, forecast=days), now)["outlook"]
    international = outlook["verified_international"]
    assert international["source"].startswith("NOAA") and len(international["days"]) == 3
    assert international["days"][1]["level"] == "Storm level possible"
    assert international["days"][1]["probabilities"]["g1_percent"] == 40
    assert outlook["current_zimbabwe"]["status"] == "Within typical range"
    assert "cannot be predicted" in outlook["conditional_local"]["statements"][0]
    assert outlook["zimbabwe_forecast"]["available"] is False
    assert outlook["zimbabwe_forecast"]["status"] == PENDING
    stale = assess(bulletin(now, forecast=[{**d, "issued_utc": (now - timedelta(days=3)).isoformat(),
                                            "geomag_issued_utc": None} for d in days]), now)["outlook"]
    assert stale["verified_international"]["days"] == []
    assert stale["conditional_local"]["status"] == PENDING


def test_forecast_story_only_for_storm_level_forecast():
    now = at(10)
    issued = (now - timedelta(hours=3)).isoformat()
    days = [dict(date=now.date().isoformat(), issued_utc=issued, geomag_issued_utc=issued, max_kp=6, g1_percent=35)]
    story = next(c for c in assess(bulletin(now, forecast=days), now)["candidates"] if c["template"] == "forecast_storm_watch")
    assert "G1 probability 35%" in story["body"][0] and story["category"] == "forecast"
    days[0]["max_kp"] = 3
    assert "forecast_storm_watch" not in templates(assess(bulletin(now, forecast=days), now))


# ------------------------------------------------------------------ policy

def cycle(store, now, **kwargs):
    return run_publication(bulletin(now, **kwargs), store, now)


def event_stories(store, template):
    return [s for s in store.list() if s["template"] == template]


def test_repeated_runs_do_not_duplicate_and_small_changes_do_not_update():
    store, now = MemoryNewsStore(), at(10)
    first = cycle(store, now, kp=5, shift=everywhere(20))
    assert len(event_stories(store, "storm_tec_enhancement")) == 1 and first["published"]
    again = cycle(store, now + timedelta(minutes=30), kp=5, shift=everywhere(20))
    assert not again["published"] and not again["updated"]
    assert len(event_stories(store, "storm_tec_enhancement")) == 1


def test_material_change_updates_the_original_story_after_the_update_interval():
    store, now = MemoryNewsStore(), at(10)
    cycle(store, now, kp=5, shift=everywhere(10))
    soon = cycle(store, now + timedelta(minutes=30), kp=5, shift=everywhere(30))
    assert not soon["updated"]
    later = cycle(store, now + timedelta(minutes=70), kp=5, shift=everywhere(30))
    story = event_stories(store, "storm_tec_enhancement")[0]
    assert len(event_stories(store, "storm_tec_enhancement")) == 1 and story["id"] in later["updated"]
    assert story["version"] == 2 and story["updates"][0]["note"].startswith("Updated")


def test_escalation_publishes_a_follow_up_that_supersedes_the_original():
    store, now = MemoryNewsStore(), at(10)
    cycle(store, now, kp=5, shift=everywhere(20))
    original = event_stories(store, "storm_tec_enhancement")[0]
    cycle(store, now + timedelta(minutes=30), kp=7, shift=everywhere(20))
    stories = event_stories(store, "storm_tec_enhancement")
    follow = next(s for s in stories if s["parent_id"] == original["id"])
    assert follow["severity"] == 3 and follow["status"] == "open" and follow["headline"].startswith("Powerful")
    assert next(s for s in stories if s["id"] == original["id"])["status"] == "superseded"


def test_condition_ending_resolves_the_story_and_publishes_one_recovery():
    store, now = MemoryNewsStore(), at(10)
    cycle(store, now, kp=5, shift=everywhere(20))
    parent = event_stories(store, "storm_tec_enhancement")[0]
    early = cycle(store, now + timedelta(minutes=30), kp=2)
    assert store.get_by_key(f"recovery:{parent['id']}") is None  # one quiet reading is not a recovery
    assert not event_stories(store, "recovery")
    later = cycle(store, now + timedelta(hours=3), kp=2)
    recovery = event_stories(store, "recovery")
    assert len(recovery) == 1 and recovery[0]["parent_id"] == parent["id"]
    assert recovery[0]["headline"] == "Zimbabwe's Upper Atmosphere Returns to Normal After Solar Storm"
    assert next(s for s in store.list() if s["id"] == parent["id"])["status"] == "resolved"
    cycle(store, now + timedelta(hours=4), kp=2)
    assert len(event_stories(store, "recovery")) == 1 and early is not None and later["ok"]


def test_minimum_interval_applies_between_new_stories_of_a_category():
    store, night = MemoryNewsStore(), at(21)
    cycle(store, night, shift={c: 20 for c in NORTH})
    assert len(event_stories(store, "local_disturbance_quiet")) == 1
    cycle(store, night + timedelta(hours=2))
    assert event_stories(store, "local_disturbance_quiet")[0]["status"] == "resolved"
    blocked = cycle(store, night + timedelta(hours=2, minutes=45), shift={c: 20 for c in NORTH})
    assert len(event_stories(store, "local_disturbance_quiet")) == 1
    assert {"template": "local_disturbance_quiet", "reason": "minimum_interval"} in blocked["suppressed"]
    cycle(store, night + timedelta(hours=3, minutes=30), shift={c: 20 for c in NORTH})
    assert len(event_stories(store, "local_disturbance_quiet")) == 2


def test_breaking_events_bypass_the_minimum_interval():
    store, now = MemoryNewsStore(), at(10)
    cycle(store, now, kp=5, shift=everywhere(20))
    cycle(store, now + timedelta(hours=2), kp=2)
    cycle(store, now + timedelta(hours=2, minutes=40), kp=7, shift=everywhere(20))
    open_now = [s for s in event_stories(store, "storm_tec_enhancement") if s["status"] == "open"]
    assert len(open_now) == 1 and open_now[0]["severity"] == 3


def test_daily_summary_is_published_once_per_cat_day_and_reports_pending_data():
    store = MemoryNewsStore()
    assert not [s for s in store.list() if s["template"] == "daily_summary"]
    cycle(store, at(4))
    assert not event_stories(store, "daily_summary")
    cycle(store, at(5, 30))
    cycle(store, at(9))
    cycle(store, at(5, 30, day=15))
    daily = event_stories(store, "daily_summary")
    assert sorted(s["key"] for s in daily) == ["daily:2026-11-14", "daily:2026-11-15"]
    assert daily[0]["headline"].startswith("Zimbabwe Space Weather Today:")
    assert [s["key"] for s in daily[0]["sections"]] == ["what", "why", "now", "affects", "next"]


def test_education_is_capped_spaced_and_rotates_topics():
    store, start = MemoryNewsStore(), at(7, day=9)
    for hours in range(0, 24 * 7, 3):
        cycle(store, start + timedelta(hours=hours))
    stories = sorted(event_stories(store, "education"), key=lambda s: s["published_at"])
    assert 2 <= len(stories) <= DEFAULTS["education_per_week"]
    times = [datetime.fromisoformat(s["published_at"]) for s in stories]
    assert all(b - a >= timedelta(hours=40) for a, b in zip(times, times[1:]))
    assert len({s["evidence"]["topic"] for s in stories}) == len(stories)
    assert all(8 <= t.astimezone(timezone(timedelta(hours=2))).hour < 17 for t in times)


def test_weekly_review_needs_real_history_and_runs_once_per_week():
    now = at(8, day=16)  # Monday 10:00 CAT
    data = bulletin(now)
    data["public_news"]["weekly"] = [dict(date=f"2026-11-{9 + i:02d}", Northern=1.5, Central=None, Southern=-0.5)
                                     for i in range(7)]
    store = MemoryNewsStore()
    assert run_publication(data, store, now)["ok"]
    run_publication(data, store, now + timedelta(hours=1))
    weekly = event_stories(store, "weekly_review")
    assert len(weekly) == 1 and weekly[0]["key"] == "week:2026-W47"
    now_text = next(s["text"] for s in weekly[0]["sections"] if s["key"] == "now")
    assert "Northern stations averaged +1.5 TECU" in now_text
    assert "Central" not in now_text
    sparse = bulletin(at(8, day=23))
    assert "weekly_review" not in templates(assess(sparse, at(8, day=23)))
    early = assess(data, at(5, day=16))  # Monday 07:00 CAT, before the configured publication hour
    assert "weekly_review" not in templates(early)


def test_no_assessment_means_no_publication_and_policy_overrides_are_validated():
    store = MemoryNewsStore()
    assert run_publication(dict(metrics={}), store, at(10)) == dict(ok=False, reason="assessment_unavailable")
    cfg = policy('{"resolve_after_min": 30, "min_interval_h": {"tec": 1, "bogus": "x"}, "unknown": 1, '
                 '"education_per_week": -4, "daily_hour_cat": "late"}')
    assert cfg["resolve_after_min"] == 30 and cfg["min_interval_h"]["tec"] == 1
    assert cfg["education_per_week"] == DEFAULTS["education_per_week"] and "unknown" not in cfg
    assert cfg["daily_hour_cat"] == DEFAULTS["daily_hour_cat"] and "bogus" not in cfg["min_interval_h"]
    assert policy("not json") == policy("{}") == DEFAULTS


def test_public_view_is_json_safe_and_hides_internal_fields():
    store, now = MemoryNewsStore(), at(10)
    cycle(store, now, kp=7, shift=everywhere(20))
    view = [public_view(s) for s in store.list()]
    json.dumps(view)
    assert all("fingerprint" not in item and "evidence" not in item for item in view)


FIVE = ["what", "why", "now", "affects", "next"]


def test_every_event_story_answers_the_five_questions_in_order():
    """What happened, why, what is happening now, how it affects Zimbabwe, what happens next."""
    night, day = at(21), at(10)
    forecast = [dict(date=day.date().isoformat(), issued_utc=day.isoformat(), geomag_issued_utc=day.isoformat(),
                     max_kp=6, g1_percent=35)]
    solar = dict(flare_issue=day.isoformat(), m_percent=60, x_percent=15, active_regions=4, flux_level="M1.2")
    north_high = {**BASE, **{c: 30 for c in NORTH}}
    past = history(day)
    past[1]["kp"] = 7
    scenarios = [
        (assess(bulletin(day, {**everywhere(0), **{c: 25 for c in NORTH + CENTRAL}, **{c: 8 for c in SOUTH}}, kp=7), day),
         "storm_tec_enhancement"),
        (assess(bulletin(day, kp=7), day), "stable_during_storm"),
        (assess(bulletin(day, kp=7), day), "infrastructure_gic"),
        (assess(bulletin(day, {c: -14 for c in SOUTH}, kp=2, past=past), day), "negative_disturbance"),
        (assess(bulletin(day, base=north_high), day), "regional_contrast"),
        (assess(bulletin(night, {c: 20 for c in NORTH}, kp=2), night), "local_disturbance_quiet"),
        (assess(bulletin(day, {c: 10 for c in NORTH}, kp=2), day), "regional_enhancement_quiet"),
        (assess(bulletin(day, solar=solar), day), "solar_flare_risk"),
        (assess(bulletin(day, forecast=forecast), day), "forecast_storm_watch"),
    ]
    for result, template in scenarios:
        story = next(c for c in result["candidates"] if c["template"] == template)
        assert [s["key"] for s in story["sections"]] == FIVE, template
        assert [s["title"] for s in story["sections"]][:2] == ["What happened", "Why it happened"], template
        assert all(len(s["text"].split()) >= 12 for s in story["sections"]), template
        assert story["preview"] == story["sections"][0]["text"], template
        assert story["body"] == [s["text"] for s in story["sections"]], template
        # the mechanism is explained in words, not just numbers
        assert len(story["sections"][1]["text"].split()) >= 25, template
        assert "sections" in public_view({**story, "id": "x", "status": "open", "version": 1, "updates": []})


def test_opposing_regions_use_separate_baselines_and_one_regional_headline():
    now = at(21)
    data = bulletin(now, {**dict.fromkeys(NORTH, 10), **dict.fromkeys(SOUTH, -8)})
    result = assess(data, now)
    story = next(c for c in result["candidates"] if c["template"] == "opposing_regions")
    assert story["evidence"] == dict(north=50, south=-40, kp=2)
    assert "negative_disturbance" not in templates(result)
    assert "local_disturbance_quiet" not in templates(result)


def test_wind_story_requires_fresh_wind_and_typical_tec():
    now = at(11)
    data = bulletin(now)
    data["metrics"]["speed"] = dict(latest=610, time=now.isoformat())
    assert "fast_wind_typical_tec" in templates(assess(data, now))
    data["metrics"]["speed"]["time"] = (now - timedelta(hours=2)).isoformat()
    assert "fast_wind_typical_tec" not in templates(assess(data, now))
    data = bulletin(now, everywhere(10))
    data["metrics"]["speed"] = dict(latest=610, time=now.isoformat())
    assert "fast_wind_typical_tec" not in templates(assess(data, now))


def test_periods_compare_like_hours_and_sector_reports_require_measurements():
    now = at(10)
    past = history(now)
    for hour in (9, 18, 19):
        when = at(hour, day=13 if hour > 10 else 14)
        past.append(dict(observed=when.isoformat(), kp=2, regions={
            "Northern": dict(matched=3, percent=20, delta=4),
            "Southern": dict(matched=1, percent=35, delta=7)}))
    data = bulletin(now, past=past)
    data["local"] = dict(roti_max=1.3)
    items = {row["key"]: row for row in assess(data, now)["today"]["items"]}
    assert "Midday" in items["daytime"]["detail"] and "+10.0%" in items["daytime"]["detail"]
    assert "Northern +20.0%" in items["nighttime"]["detail"]
    assert "Southern" not in items["nighttime"]["detail"]
    assert items["mining"]["status"] == PENDING
    assert "unverified" in items["surveying"]["status"]
    assert items["agriculture"]["tone"] == "watch"
    data["local"].update(positioning_quality="degraded", rtk_fix_availability_percent=65)
    items = {row["key"]: row for row in assess(data, now)["today"]["items"]}
    assert "65%" in items["surveying"]["status"] and "uncertain" in items["surveying"]["status"]


def test_national_depletion_uses_network_percentage():
    now = at(10)
    data = bulletin(now, {**everywhere(-7), **dict.fromkeys(NORTH, -10)}, kp=6)
    story = next(c for c in assess(data, now)["candidates"] if c["template"] == "negative_disturbance")
    assert story["evidence"]["percent"] == data["public_news"]["national"]["percent"]
    assert story["evidence"]["region"] == "Zimbabwe"
