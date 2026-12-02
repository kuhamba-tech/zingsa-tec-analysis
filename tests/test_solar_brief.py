"""NOAA flare chances in the form SolarHam posts, plus the picture names."""

from datetime import datetime, timezone

from zgiis.space_weather.solar_brief import (
    assign_region_flares,
    choose_solarham_images,
    count_flare_days,
    latest_flare_class,
    recent_sun_events,
    monitor_region_rows,
    parse_daypre,
    parse_daily_outlook,
    parse_forecast_outlook,
    parse_geomagnetic_probabilities,
    solarham_images,
)
from zgiis.space_weather.solar_disk import newest_product_frame, parse_solar_region_summary

DAYPRE = """
:Issued: 2026 Oct 30 2200 UTC
:Whole_Disk_Flare_Prob:
Class_M                   1             1             1
Class_X                   1             1             1
Proton                    1             1             1
:Reg_Prob: 2026 Oct 30
  4563          5         1             1             1
  4564         10         1             1             1
  4565          5         1             1             1
"""

FORECAST = """
The greatest expected 3 hr Kp for Oct 31-Nov 02 2026 is 4.67 (NOAA Scale
G1).
"""

DISCUSSION = """
No Earth-directed CMEs were observed at the available coronagraph imagery.
.Forecast...
Enhanced solar wind conditions are likely on 31 Oct-02 Nov due to
positive polarity CH HSS influences.
The geomagnetic field is likely to reach G1 (Minor) geomagnetic storm
levels on 31 Oct-01 Nov due to influence from a positive polarity CH HSS.
"""


def test_daily_outlook_keeps_noaa_forecast_days_aligned_across_new_year():
    forecast = """:Issued: 2026 Dec 31 1230 UTC
NOAA Kp index breakdown Dec 31-Jan 02 2026

             Dec 31       Jan 01       Jan 02
00-03UT       4.00         2.33         1.67
03-06UT       2.67         5.00         2.00
S1 or greater    1%      2%      3%
R1-R2            5%     15%     25%
R3 or greater    1%      5%     10%
"""
    days = parse_daily_outlook(forecast.replace("\n", "\r\n"))
    assert [day["date"] for day in days] == ["2026-12-31", "2027-01-01", "2027-01-02"]
    assert days[1] == {
        "date": "2027-01-01", "issued_utc": "2026-12-31T12:30:00+00:00", "max_kp": 5.0, "s1_percent": 2,
        "r1_r2_percent": 15, "r3_percent": 5,
    }


def test_geomagnetic_probabilities_keep_categories_and_forecast_dates():
    forecast = """:Issued: 2026 Nov 28 2205 UTC
Minor storm           35/05/01
Moderate storm        20/01/01
Strong-Extreme storm  05/01/01
NOAA Kp index forecast 29 Nov - 01 Dec
             Nov 29    Nov 30    Dec 01
"""
    result = parse_geomagnetic_probabilities(forecast)
    assert result["2026-11-29"] == {
        "geomag_issued_utc": "2026-11-28T22:05:00+00:00",
        "g1_percent": 35, "g2_percent": 20, "g3_g5_percent": 5,
    }
    assert result["2026-12-01"]["g1_percent"] == 1
    assert parse_geomagnetic_probabilities("") == {}


def test_region_chances_sum_to_the_posted_c_flaring_figure():
    parsed = parse_daypre(DAYPRE)
    assert parsed["issued"] == "2026 Oct 30 2200 UTC"
    assert parsed["region_count"] == 3
    assert [row["number"] for row in parsed["regions"]] == [4563, 4564, 4565]
    assert parsed["c_percent"] == 20
    assert parsed["m_percent"] == 1
    assert parsed["x_percent"] == 1


def test_forecast_facts_are_structured_rather_than_copied_sentences():
    outlook = parse_forecast_outlook(FORECAST, DISCUSSION)
    assert outlook["earth_directed_cme"] is False
    assert outlook["coronal_hole_stream"] is True
    assert outlook["stream_polarity"] == "positive"
    assert outlook["expected_kp"] == 4.67
    assert outlook["expected_kp_scale"] == "G1"
    assert "Oct 31-Nov 02 2026" in outlook["expected_kp_window"]
    assert outlook["storm_window"] == "31 Oct-01 Nov"


def test_only_c_m_and_x_flares_are_counted_for_each_utc_day():
    now = datetime(2026, 10, 31, 15, 0, tzinfo=timezone.utc)
    counted = count_flare_days(
        [
            {"max_time": "2026-10-31T09:14:00Z", "max_class": "B6.3"},
            {"max_time": "2026-10-31T11:02:00Z", "max_class": "C1.4"},
            {"max_time": "2026-10-30T18:00:00Z", "max_class": "M1.1"},
            {"max_time": "2026-10-29T18:00:00Z", "max_class": "X1.0"},
        ],
        now,
    )
    assert counted["today"]["label"] == "1 C"
    assert counted["yesterday"]["label"] == "1 M"


def test_a_quiet_utc_day_is_not_reported_as_a_c_flare():
    now = datetime(2026, 10, 31, 15, 0, tzinfo=timezone.utc)
    counted = count_flare_days([{"max_time": "2026-10-31T06:13:00Z", "max_class": "B3.4"}], now)
    assert counted["today"]["label"] == "No C-flares or higher"
    assert counted["yesterday"]["label"] == "No C-flares or higher"


def test_past_day_events_keep_goes_times_and_the_matching_region():
    now = datetime(2026, 11, 12, 10, 0, tzinfo=timezone.utc)
    rows = recent_sun_events(
        [
            {
                "begin_time": "2026-11-12T02:37:00Z",
                "max_time": "2026-11-12T02:48:00Z",
                "end_time": "2026-11-12T02:53:00Z",
                "max_class": "C2.4",
            },
            {
                "begin_time": "2026-11-11T21:06:00Z",
                "max_time": "2026-11-11T21:21:00Z",
                "end_time": "2026-11-11T21:29:00Z",
                "max_class": "M1.7",
            },
            {
                "begin_time": "2026-11-11T09:00:00Z",
                "max_time": "2026-11-11T09:10:00Z",
                "end_time": "2026-11-11T09:20:00Z",
                "max_class": "C1.0",
            },
            {
                "max_time": "2026-11-12T02:48:00Z",
                "max_class": "B9.0",
            },
        ],
        [
            {"type": "XRA", "region": None, "particulars1": "C2.4", "max_datetime": "2026-11-12T02:48:00"},
            {"type": "XRA", "region": 4566, "particulars1": "M1.7", "max_datetime": "2026-11-11T21:21:00"},
            {"type": "XRA", "region": 4573, "particulars1": "C1.2", "max_datetime": "2026-11-11T21:22:00"},
        ],
        now,
    )
    assert [row["flare_class"] for row in rows] == ["C2.4", "M1.7"]
    assert rows[0]["date"] == "2026/11/12"
    assert rows[0]["region"] is None
    assert rows[0]["start"] == "02:37"
    assert rows[0]["maximum"] == "02:48"
    assert rows[0]["end"] == "02:53"
    assert rows[0]["duration_minutes"] == 16
    assert rows[1]["region"] == 4566
    assert rows[1]["start"] == "21:06"


def test_flare_duration_uses_full_utc_dates_and_does_not_invent_missing_end():
    now = datetime(2026, 11, 18, 2, 0, tzinfo=timezone.utc)
    rows = recent_sun_events([
        {"begin_time": "2026-11-17T23:55:00Z", "max_time": "2026-11-18T00:02:00Z",
         "end_time": "2026-11-18T00:12:00Z", "max_class": "M1.2"},
        {"begin_time": "2026-11-18T01:00:00Z", "max_time": "2026-11-18T01:10:00Z",
         "max_class": "C1.0"},
        {"begin_time": "2026-11-18T01:30:00Z", "max_time": "2026-11-18T01:40:00Z",
         "end_time": "2026-11-18T01:20:00Z", "max_class": "C2.0"},
    ], [], now)
    by_class = {row["flare_class"]: row for row in rows}
    assert by_class["M1.2"]["duration_minutes"] == 17
    assert by_class["M1.2"]["date"] == "2026/11/18"
    assert by_class["C1.0"]["duration_minutes"] is None
    assert by_class["C2.0"]["duration_minutes"] is None


def test_latest_flare_is_the_newest_peak_not_the_largest_class():
    label = latest_flare_class(
        [
            {"max_time": "2026-10-31T09:14:00Z", "max_class": "B6.3"},
            {"max_time": "2026-10-31T11:02:00Z", "max_class": "C1.4"},
            {"max_time": "2026-10-30T18:00:00Z", "max_class": "M1.1"},
        ]
    )
    assert label == "C1.4"


def test_solarham_picture_names_follow_the_site_dates():
    images = solarham_images(datetime(2026, 10, 31, 12, tzinfo=timezone.utc))
    assert images[0]["url"] == "https://solarham.com/pictures/2026/oct31_2026_disk.jpg"
    assert images[2]["url"].endswith("oct31_2026_ch.jpg")
    july = solarham_images(datetime(2026, 7, 7, 12, tzinfo=timezone.utc))
    assert "jul7_2026_disk.jpg" in july[0]["url"]


def test_limb_region_stays_in_the_table_and_the_strongest_flare_is_kept():
    parsed = parse_solar_region_summary(
        """
I. Regions with Sunspots
4564 N04E56 203 0030 Cro 05 04 Beta
IA. H-alpha Plages without Spots.
4562 S17W01 263
"""
    )
    now = datetime(2026, 10, 31, 15, tzinfo=timezone.utc)
    rows = monitor_region_rows(
        parsed,
        [
            {"type": "XRA", "region": 4564, "particulars1": "B7.3", "max_datetime": "2026-10-30T12:22:00"},
            {"type": "XRA", "region": 4564, "particulars1": "C2.0", "max_datetime": "2026-10-30T18:00:00"},
            {"type": "XRA", "region": None, "particulars1": "M1.0", "max_datetime": "2026-10-30T19:00:00"},
            {"type": "FLA", "region": 4564, "particulars1": "X9.0", "max_datetime": "2026-10-30T20:00:00"},
        ],
        now,
    )
    by_number = {row["number"]: row for row in rows}
    assert by_number[4564]["flare_yesterday"] == "C2.0 (18:00 UTC)"
    assert by_number[4564]["flare_today"] is None
    assert by_number[4564]["magnetic_class"] == "beta"
    assert by_number[4562]["kind"] == "plage"
    assert by_number[4562]["spot_count"] is None
    peaks = assign_region_flares(
        [{"type": "XRA", "region": "4565", "particulars1": "B1.2", "max_datetime": "2026-10-31T04:00:00"}],
        now,
    )
    assert peaks[4565]["today"] == "B1.2 (04:00 UTC)"


def test_newest_aia_frame_is_not_tied_to_the_quarter_hour():
    listing = """
    <a href="20261031_151500_1024_HMIB.jpg">hmib</a>
    <a href="20261031_151753_1024_0193.jpg">early</a>
    <a href="20261031_152817_1024_0193.jpg">later</a>
    <a href="20261031_152817_1024_HMIBC.jpg">color magnetogram</a>
    """
    name, label = newest_product_frame(listing, "0193")
    assert name == "20261031_152817_1024_0193.jpg"
    assert label == "2026-10-31 15:28 UTC"
    magnetogram, _ = newest_product_frame(listing, "HMIB")
    assert magnetogram == "20261031_151500_1024_HMIB.jpg"


def test_a_slow_picture_check_keeps_today():
    def head(_url: str):
        raise TimeoutError("slow")

    images = choose_solarham_images(head, datetime(2026, 10, 31, 12, tzinfo=timezone.utc))
    assert images[0]["url"].endswith("oct31_2026_disk.jpg")


def test_missing_today_picture_steps_back_one_day():
    class Response:
        def __init__(self, code: int) -> None:
            self.status_code = code

    def head(url: str) -> Response:
        return Response(200 if "oct30_2026_disk" in url else 404)

    images = choose_solarham_images(head, datetime(2026, 10, 31, 12, tzinfo=timezone.utc))
    assert images[0]["url"].endswith("oct30_2026_disk.jpg")
    assert images[1]["fallback_url"].endswith("latest_1024_HMIB.jpg")
