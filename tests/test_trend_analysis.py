from zgiis.ai.trend_analysis import compare_windows, pearson, summarise_series


def test_summarise_series_basic():
    stats = summarise_series([10, 12, 11, 13, 50], unit="TECU", label="vtec")
    assert stats["available"] is True
    assert stats["sample_count"] == 5
    assert stats["latest"] == 50
    assert stats["max"] == 50
    assert stats["min"] == 10


def test_compare_windows_flags_unusual_spike():
    baseline = [20.0] * 40
    recent = [20.0, 21.0, 45.0, 46.0, 47.0]
    result = compare_windows(recent, baseline, unit="TECU", label="vtec", z_threshold=3.0)
    assert result["available"] is True
    assert result["significance"] in {"unusual", "elevated"}
    assert result["delta_mean"] > 0


def test_pearson_requires_pairs():
    assert pearson([1, 2], [1, None])["available"] is False
    aligned = pearson(list(range(10)), [2 * i for i in range(10)])
    assert aligned["available"] is True
    assert abs(aligned["r"] - 1.0) < 1e-9
