"""NOAA D-RAP / radio-blackout helpers."""
from __future__ import annotations

from zgiis.space_weather.radio_blackout import (
    _nearest_haf,
    _parse_grid,
    r_scale_from_xray_flux,
)


SAMPLE = """
# DRAP Tabular Values
# Product Valid At : 2026-12-04 21:06 UTC
#
# Estimated Recovery Time : No Estimate
#
#  X-RAY Message : Normal X-ray Background
#
#  Proton Message : Normal Proton Background
#
# Frequency (MHz) as a function of Latitude and Longitude
#
      -178 -174 -170 -166 -162 -158 -154 -150 -146 -142 -138 -134 -130 -126 -122 -118 -114 -110 -106 -102  -98  -94  -90  -86  -82  -78  -74  -70  -66  -62  -58  -54  -50  -46  -42  -38  -34  -30  -26  -22  -18  -14  -10   -6   -2    2    6   10   14   18   22   26   30   34   38   42   46   50   54   58   62   66   70   74   78   82   86   90   94   98  102  106  110  114  118  122  126  130  134  138  142  146  150  154  158  162  166  170  174  178
------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
 -20 |  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  4.5  4.6  4.7  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0  0.0
"""


def test_r_scale_thresholds():
    assert r_scale_from_xray_flux(1e-6)["r_level"] == "R0"
    assert r_scale_from_xray_flux(1e-5)["r_level"] == "R1"
    assert r_scale_from_xray_flux(5e-5)["r_level"] == "R2"
    assert r_scale_from_xray_flux(1e-4)["r_level"] == "R3"
    assert r_scale_from_xray_flux(None)["r_level"] is None


def test_parse_grid_and_zimbabwe_haf():
    lons, lats, grid = _parse_grid(SAMPLE)
    assert len(lons) == 90
    assert -20.0 in lats
    haf = _nearest_haf(lons, lats, grid, -19.0, 30.0)
    assert haf == 4.6
