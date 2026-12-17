from datetime import datetime, timezone

import pytest

from zgiis.space_weather.public_news import DAY, HOUR, build_news, reference, validated_choice

NOW = datetime(2026, 11, 14, 21, tzinfo=timezone.utc)
CODES = ("muto", "zinh", "kwek", "lupa", "mata", "beit")


def readings(t, value):
    return {c: dict(time=t.isoformat(), value=value, samples=3) for c in CODES}


def report(value=20, kp=2):
    return dict(metrics={"kp": dict(time=NOW.isoformat(), latest=kp), "speed": {"latest": 850}},
                station_tec={"observations": readings(NOW, value)})


def history():
    return [dict(observed=(NOW - i*DAY).isoformat(), stations=readings(NOW - i*DAY, 20+i%3-1), kp=2)
            for i in range(1, 16)]


@pytest.mark.parametrize("value,kp,kind,direction", [
    (20, 2, "daily", 0), (20, 7, "storm", 0), (40, 2, "change", 1), (8, 2, "change", -1)])
def test_independent_signals(value, kp, kind, direction):
    news = build_news(report(value, kp), history(), NOW)
    assert news["event"]["kind"] == kind
    assert news["national"]["direction"] == direction
    assert news["national"]["delta"] == value - 20
    assert news["event"]["storm"] == (3 if kp == 7 else 0)
    assert len(news["weekly"]) == 7


def test_regional_change_does_not_imply_national_or_confirmed_impacts():
    data = report()
    data["station_tec"]["observations"]["muto"]["value"] = 50
    data["station_tec"]["observations"]["zinh"]["value"] = 50
    data["local"] = dict(roti_max=9, confirmed_outage=True)
    result = build_news(data, history(), NOW)
    assert result["event"]["area"] == "Northern"
    assert result["national"]["direction"] == 0
    assert "outage" not in str(result)


def test_stale_missing_and_incomplete():
    data = report()
    data["metrics"]["kp"]["time"] = (NOW - 8*HOUR).isoformat()
    data["station_tec"]["observations"] = readings(NOW - HOUR, 40)
    result = build_news(data, history(), NOW)
    assert result["national"]["count"] == 0 and result["kp"] is None
    assert "delta" not in build_news(report(), history()[:5], NOW)["national"]
    assert reference(9, [0.5]*12)["percent"] is None
    assert reference(80, [20]*12)["direction"] == 0


def test_delayed_change_and_recovery_and_dedup():
    past = history()
    past[0]["kp"] = 7
    assert build_news(report(), past, NOW)["event"]["kind"] == "recovery"
    result = build_news(report(40), past, NOW)
    assert result["recent_storm"] and result["event"]["kind"] == "change"
    first = (NOW-HOUR).isoformat()
    past.append(dict(observed=first, kp=2, event={**result["event"], "first": first}))
    assert build_news(report(40), past, NOW)["event"]["first"] == first


def test_editor_cannot_add_claims():
    assert validated_choice('{"lesson":1}') == 1
    for bad in ('{"lesson":true}', '{"lesson":0,"outage":true}', '{"lesson":-1}', 'GPS failed'):
        with pytest.raises(ValueError):
            validated_choice(bad)
