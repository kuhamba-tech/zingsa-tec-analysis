from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field


# ── Space Weather ──────────────────────────────────────────────────────────────

class SpaceWeatherCurrent(BaseModel):
    kp: float | None = None
    kp_condition: str | None = None
    kp_color: str | None = None
    dst: float | None = None
    f107: float | None = None
    s4: float | None = None
    ap: float | None = None
    gnss_risk: str | None = None
    gnss_risk_color: str | None = None
    stations_online: int | None = None
    stations_total: int | None = None
    plasma_speed: float | None = None
    mean_vtec: float | None = None
    updated_utc: str | None = None


class SolarCycleIndexPoint(BaseModel):
    time_tag: str
    year_month: str
    year_frac: float
    f107: float | None = None
    ssn: float | None = None
    f107_source: str | None = None
    ssn_source: str | None = None


class SolarCycleIndicesResponse(BaseModel):
    mode: str = "unavailable"
    source: str = ""
    updated_utc: str | None = None
    start_year: int = 1965
    point_count: int = 0
    f107_from: str | None = None
    f107_to: str | None = None
    ssn_from: str | None = None
    ssn_to: str | None = None
    lisird_error: str | None = None
    points: list[SolarCycleIndexPoint] = []


class FlareFrequencyPoint(BaseModel):
    year: int
    c_count: int | None = None
    m_count: int | None = None
    x_count: int | None = None
    ssn: float | None = None
    flare_source: str | None = None
    ssn_source: str | None = None


class FlareFrequenciesResponse(BaseModel):
    mode: str = "unavailable"
    updated_utc: str | None = None
    start_year: int = 1997
    end_year: int | None = None
    point_count: int = 0
    source: str = ""
    note: str = ""
    points: list[FlareFrequencyPoint] = []


class FlareMonthDay(BaseModel):
    date: str
    label: str
    c_count: int | None = None
    m_count: int | None = None
    x_count: int | None = None
    ssn: int | None = None


class FlareMonthResponse(BaseModel):
    mode: str = "unavailable"
    updated_utc: str | None = None
    source: str = ""
    note: str = ""
    days: list[FlareMonthDay] = []


class StormYearPoint(BaseModel):
    year: int
    g1: int = 0
    g2: int = 0
    g3: int = 0
    g4: int = 0
    g5: int = 0


class StormDaysResponse(BaseModel):
    mode: str = "unavailable"
    updated_utc: str | None = None
    source: str = ""
    note: str = ""
    years: list[StormYearPoint] = []


class SolarDiskRegion(BaseModel):
    number: int
    location: str
    latitude_deg: float
    central_meridian_deg: float
    area_millionths: int
    spot_count: int
    magnetic_class: str
    on_disk: bool = True
    x: float | None = None
    y: float | None = None
    label_x: float | None = None
    label_y: float | None = None


class SolarDiskResponse(BaseModel):
    mode: str = "unavailable"
    image_url: str = ""
    image_time: str | None = None
    issued: str | None = None
    active_region_count: int | None = None
    sunspot_number: int | None = None
    regions: list[SolarDiskRegion] = []
    source: str = ""
    updated_utc: str | None = None
    error: str | None = None


class SolarBriefRegionChance(BaseModel):
    number: int
    c_percent: int
    m_percent: int
    x_percent: int


class SolarBriefFlareDay(BaseModel):
    date: str
    c_count: int = 0
    m_count: int = 0
    x_count: int = 0
    label: str = ""


class SolarBriefSunEvent(BaseModel):
    date: str
    region: int | None = None
    flare_class: str
    start: str | None = None
    maximum: str
    end: str | None = None
    duration_minutes: float | None = None


class SolarBriefImage(BaseModel):
    key: str
    title: str
    url: str
    fallback_url: str
    credit: str = "SolarHam"
    image_time: str | None = None


class SolarMonitorRegion(BaseModel):
    number: int
    kind: str = "spot"
    latitude: str = ""
    longitude: str = ""
    central_meridian_deg: float = 0
    spot_count: int | None = None
    area_millionths: int | None = None
    magnetic_class: str | None = None
    limb: bool = False
    draw_x: float | None = None
    draw_y: float | None = None
    label_x: float | None = None
    label_y: float | None = None
    flare_today: str | None = None
    flare_yesterday: str | None = None


class SolarBriefOutlookDay(BaseModel):
    date: str
    issued_utc: str | None = None
    geomag_issued_utc: str | None = None
    g1_percent: int | None = None
    g2_percent: int | None = None
    g3_g5_percent: int | None = None
    max_kp: float | None = None
    r1_r2_percent: int | None = None
    r3_percent: int | None = None
    s1_percent: int | None = None


class SolarBriefResponse(BaseModel):
    mode: str = "unavailable"
    issued: str | None = None
    source: str = ""
    source_url: str = ""
    solarham_url: str = "https://solarham.com/"
    region_count: int | None = None
    earth_facing_region_count: int | None = None
    sunspot_number: int | None = None
    visible_spot_count: int | None = None
    latest_flare_class: str | None = None
    sun_events: list[SolarBriefSunEvent] | None = None
    c_percent: int | None = None
    m_percent: int | None = None
    x_percent: int | None = None
    regions: list[SolarBriefRegionChance] = []
    flares_today: SolarBriefFlareDay | None = None
    flares_yesterday: SolarBriefFlareDay | None = None
    earth_directed_cme: bool | None = None
    coronal_hole_stream: bool | None = None
    stream_polarity: str | None = None
    expected_kp: float | None = None
    expected_kp_scale: str | None = None
    expected_kp_window: str | None = None
    storm_window: str | None = None
    daily_outlook: list[SolarBriefOutlookDay] = Field(default_factory=list)
    spotted_region_count: int | None = None
    plage_count: int | None = None
    monitor_issued: str | None = None
    monitor_images: list[SolarBriefImage] = []
    monitor_regions: list[SolarMonitorRegion] = []
    images: list[SolarBriefImage] = []
    updated_utc: str | None = None
    error: str | None = None


class HeliosphericSeriesPoint(BaseModel):
    """Generic labeled timeline payload used by heliospheric monitor panels."""

    labels: list[str] = []
    times: list[str] = []
    epoch_ms: list[int | None] = []
    unit: str = ""


class ProtonFluxSeries(HeliosphericSeriesPoint):
    series: dict[str, list[float | None]] = {}


class XrayFluxSeries(HeliosphericSeriesPoint):
    flux: list[float | None] = []
    short_flux: list[float | None] = []


class ImfSeries(HeliosphericSeriesPoint):
    bx: list[float | None] = []
    bt: list[float | None] = []
    by: list[float | None] = []
    bz: list[float | None] = []


class SolarWindSpeedSeries(HeliosphericSeriesPoint):
    speed: list[float | None] = []
    density: list[float | None] = []
    temperature: list[float | None] = []


class KpForecastSeries(HeliosphericSeriesPoint):
    kinds: list[str] = []
    observed: list[float | None] = []
    estimated: list[float | None] = []
    predicted: list[float | None] = []


class DstSeries(HeliosphericSeriesPoint):
    dst: list[float | None] = []


class HeliosphericMonitorResponse(BaseModel):
    mode: str = "unavailable"
    source: str = ""
    updated_utc: str | None = None
    xray: XrayFluxSeries = XrayFluxSeries()
    protons: ProtonFluxSeries = ProtonFluxSeries()
    imf: ImfSeries = ImfSeries()
    solar_wind: SolarWindSpeedSeries = SolarWindSpeedSeries()
    kp: KpForecastSeries = KpForecastSeries()
    dst: DstSeries = DstSeries()
    errors: dict[str, str | None] = {}


class ObservatoryMetric(BaseModel):
    value: float | None = None
    unit: str = ""
    observed_at: str | None = None
    age_seconds: float | None = None
    quality: str = "Unavailable"
    source: str = ""


class SunEarthObservatoryResponse(BaseModel):
    mode: str = "unavailable"
    updated_utc: str | None = None
    disclaimer: str = ""
    solar_wind: dict[str, ObservatoryMetric] = {}
    imf: dict[str, ObservatoryMetric] = {}
    geomagnetic: dict[str, ObservatoryMetric] = {}
    xray: ObservatoryMetric = ObservatoryMetric()
    magnetopause: dict[str, Any] = {}
    sdo_frames: list[dict[str, Any]] = []
    earth_epic: dict[str, Any] | None = None
    zimbabwe_vtec: ObservatoryMetric = ObservatoryMetric()
    errors: dict[str, str | None] = {}
    source: str = ""


class RadioBlackoutResponse(BaseModel):
    mode: str = "unavailable"
    updated_utc: str | None = None
    product_valid_at: str | None = None
    xray_message: str | None = None
    proton_message: str | None = None
    estimated_recovery: str | None = None
    zimbabwe_haf_mhz: float | None = None
    zimbabwe_lat: float = -19.0
    zimbabwe_lon: float = 30.0
    goes_r_scale: dict[str, Any] = {}
    images: dict[str, str] = {}
    source: str = "NOAA SWPC D-RAP"
    source_url: str = ""
    disclaimer: str = ""
    error: str | None = None


class EquatorialElectricFieldPoint(BaseModel):
    time: str
    prompt_penetration_mvm: float | None = None
    climatological_mvm: float | None = None


class EquatorialElectricFieldResponse(BaseModel):
    mode: str = "unavailable"
    source: str = ""
    source_url: str = ""
    longitude_deg: float
    updated_utc: str | None = None
    average_solar_wind_velocity_km_s: float | None = None
    points: list[EquatorialElectricFieldPoint] = []
    note: str | None = None


class SolarActivity(BaseModel):
    flare_count: int | None = None
    cme_count: int | None = None
    xray_low: float | None = None
    xray_high: float | None = None
    plasma_speed: float | None = None
    radio_bursts: list[dict[str, Any]] = []
    active_regions: list[dict[str, Any]] = []
    cme_list: list[dict[str, Any]] = []


class SolarWindDetail(BaseModel):
    speed: float | None = None
    density: float | None = None
    temperature: float | None = None
    bt: float | None = None
    bz: float | None = None
    dynamic_pressure: float | None = None
    southward_duration_minutes: int | None = None


class GoesXrayTimelinePoint(BaseModel):
    t: str
    long: float | None = None
    short: float | None = None


class SolarActivityFull(BaseModel):
    mode: str = "unavailable"
    updated: str = ""
    flare_class: str = "Unavailable"
    flux: float | None = None
    xray_series: list[float] = []
    xray_timeline: list[GoesXrayTimelinePoint] = []
    solar_wind: SolarWindDetail = SolarWindDetail()
    alerts: list[dict[str, Any]] = []
    donki_flares: list[dict[str, Any]] = []
    donki_cmes: list[dict[str, Any]] = []
    donki_storms: list[dict[str, Any]] = []
    donki_date_start: str | None = None
    donki_date_end: str | None = None
    donki_status: str = "unavailable"
    donki_note: str = ""
    event_feed_source: str = "unavailable"
    activity_label: str = "Low"
    activity_color: str = "#22c55e"
    activity_gnss: str = "Minimal impact"
    api_routes: list[str] = []
    feed_status: dict[str, Any] = {}
    error: str | None = None
    active_regions: list[dict[str, Any]] = []
    cme_rows: list[dict[str, Any]] = []
    radio_burst_rows: list[dict[str, Any]] = []


class TimelinePoint(BaseModel):
    t: str
    v: float | None


class SpaceWeatherTimelines(BaseModel):
    kp: list[TimelinePoint] = []
    dst: list[TimelinePoint] = []
    f107: list[TimelinePoint] = []
    solar_wind: list[TimelinePoint] = []
    s4: list[TimelinePoint] = []
    gnss_risk: list[TimelinePoint] = []
    stations_online: list[TimelinePoint] = []
    mean_vtec: list[TimelinePoint] = []
    gic: list[TimelinePoint] = []


class SpaceWeatherHistoryRow(BaseModel):
    time: str
    kp: float | None = None
    kp_condition: str | None = None
    dst: float | None = None
    f107: float | None = None
    plasma_speed: float | None = None
    s4: float | None = None
    gnss_risk: str | None = None
    gnss_risk_score: float | None = None
    stations_online: int | None = None
    stations_total: int | None = None
    mean_vtec: float | None = None


class SpaceWeatherHistoryResponse(BaseModel):
    hours: float
    resample: str | None = None
    count: int
    rows: list[SpaceWeatherHistoryRow]


class CorrelationPair(BaseModel):
    a: str
    b: str
    r: float


class SpaceWeatherCorrelationResponse(BaseModel):
    hours: float
    resample: str
    sample_count: int
    from_time: str | None = None
    to_time: str | None = None
    matrix: dict[str, dict[str, float | None]]
    pairs: list[CorrelationPair]


class SpaceWeatherLogStatus(BaseModel):
    logging: bool
    interval_sec: float
    record_count: int
    latest_time: str | None = None
    db_backend: str


class SpaceWeatherReportParameter(BaseModel):
    name: str
    current: float | None = None
    unit: str | None = None
    trend: str = "stable"
    interpretation: str = ""


class SpaceWeatherReportGnssStation(BaseModel):
    station_code: str | None = None
    station_name: str | None = None
    availability_pct: float | None = None
    rtk_note: str = ""


class SpaceWeatherReportCharts(BaseModel):
    labels: list[str] = []
    kp: list[float | None] = []
    dst: list[float | None] = []
    tec: list[float | None] = []
    wind: list[float | None] = []
    f107: list[float | None] = []
    s4: list[float | None] = []
    gnss_risk: list[float | None] = []
    stations_online: list[float | None] = []


class SpaceWeatherReportSection(BaseModel):
    id: str
    title: str
    paragraphs: list[str] = []


class SpaceWeatherReportReference(BaseModel):
    title: str
    url: str


class SpaceWeatherReportDiurnalCard(BaseModel):
    id: str
    label: str
    value: float | None = None
    unit: str = "TECU"
    status: str
    status_label: str
    value_color: str
    expected_low: float
    expected_high: float
    sample_count: int = 0
    hours_cat: list[int] = []
    note: str = ""


class SpaceWeatherReportSolarFlare(BaseModel):
    time: str
    flare_class: str
    region: int | None = None
    noticeable: bool = False
    detailed: bool = False
    coronal_hole_count: int | None = None
    coronal_hole_time: str | None = None
    coronal_hole_gap_minutes: float | None = None
    largest_place: str | None = None
    source: str | None = None


class SpaceWeatherReportHoleSample(BaseModel):
    time: str
    count: int | None = None
    area_percent: float | None = None
    largest_place: str | None = None


class SpaceWeatherReportSolarEvents(BaseModel):
    flare_source: str | None = None
    hole_source: str | None = None
    noticeable_flare_count: int = 0
    flare_count: int = 0
    flares: list[SpaceWeatherReportSolarFlare] = []
    hole_samples: list[SpaceWeatherReportHoleSample] = []


class SpaceWeatherReportDriverSample(BaseModel):
    time: str
    speed: float | None = None
    density: float | None = None
    bz: float | None = None
    kp: float | None = None
    dst: float | None = None


class SpaceWeatherReportDriverCharts(BaseModel):
    labels: list[str] = []
    speed: list[float | None] = []
    density: list[float | None] = []
    bz: list[float | None] = []
    kp: list[float | None] = []
    dst: list[float | None] = []


class SpaceWeatherReportDriverCross(BaseModel):
    coverage: dict[str, int] = {}
    samples: list[SpaceWeatherReportDriverSample] = []
    extremes: list[dict[str, Any]] = []
    charts: SpaceWeatherReportDriverCharts = SpaceWeatherReportDriverCharts()


class SpaceWeatherReportTecHour(BaseModel):
    hour_cat: int
    mean: float
    min: float
    max: float
    samples: int


class SpaceWeatherReportTecDay(BaseModel):
    day: str
    mean: float
    min: float
    max: float
    samples: int


class SpaceWeatherReportTecVariation(BaseModel):
    lead: str = ""
    insights: list[str] = []
    bullets: list[str] = []
    sections: dict[str, str] = {}
    hourly: list[SpaceWeatherReportTecHour] = []
    daily: list[SpaceWeatherReportTecDay] = []
    paragraphs: list[str] = []
    sample_count: int = 0
    source: str = "unavailable"
    peak_tecu: float | None = None
    trough_tecu: float | None = None
    mean_tecu: float | None = None


class SpaceWeatherReportResponse(BaseModel):
    period: str
    period_label: str
    window_start: str
    window_end: str
    generated_utc: str
    sample_count: int = 0
    impact: dict[str, str]
    executive_summary: str
    sections: list[SpaceWeatherReportSection] = []
    diurnal_cards: list[SpaceWeatherReportDiurnalCard] = []
    references: list[SpaceWeatherReportReference] = []
    parameters: list[SpaceWeatherReportParameter] = []
    gnss_stations: list[SpaceWeatherReportGnssStation] = []
    overall_availability_pct: float | None = None
    risk_score: float | None = None
    risk_message: str = ""
    charts: SpaceWeatherReportCharts = SpaceWeatherReportCharts()
    solar_events: SpaceWeatherReportSolarEvents | None = None
    driver_cross: SpaceWeatherReportDriverCross | None = None
    tec_variation: SpaceWeatherReportTecVariation | None = None
    literature_available: bool | None = None
    literature_evidence: list[dict] = []


# ── Extended Kalman Filter (EKF) ──────────────────────────────────────────────

class EkfPointOut(BaseModel):
    t: str
    observed: float | None = None
    predicted: float | None = None
    error: float | None = None
    confidence: float | None = None


class EkfSeriesOut(BaseModel):
    parameter: str
    points: list[EkfPointOut] = []


class EkfAlertOut(BaseModel):
    alert_id: str
    timestamp: str
    parameter: str
    parameter_label: str
    observed_value: float | None = None
    ekf_predicted_value: float | None = None
    prediction_error: float | None = None
    threshold: float | None = None
    severity: str
    related_indicators: list[str] = []
    alert_message: str
    acknowledged_status: bool = False


class EkfStatusOut(BaseModel):
    series: dict[str, EkfSeriesOut] = {}
    alerts: list[EkfAlertOut] = []
    banner: str | None = None
    active_alert_count: int = 0
    kp_storm_level: str | None = None
    notification_channels: dict[str, bool] = {}


class StormAlertDispatchResult(BaseModel):
    channel: str
    ok: bool
    detail: str = ""


class StormAlertStatus(BaseModel):
    active: bool
    active_count: int = 0
    banner: str | None = None
    kp_storm_level: str | None = None
    geomagnetic_level: str = "none"
    geomagnetic_reasons: list[str] = []
    alert_rules: list[str] = []
    ekf_alert_count: int = 0
    notification_channels: dict[str, bool] = {}
    dry_run: bool = True


class AlertIntelligenceEvidenceOut(BaseModel):
    label: str
    value: float | str | None = None
    display: str
    unit: str | None = None
    available: bool
    source: str
    observed_at: str | None = None


class AlertIntelligenceActionOut(BaseModel):
    audience: str
    risk: str
    steps: list[str] = []


class AlertIntelligenceOut(BaseModel):
    generated_at: str
    level: str
    headline: str
    explanation: str
    confidence: str
    requires_operator_review: bool
    evidence: list[AlertIntelligenceEvidenceOut] = []
    trigger_evidence: list[dict] = []
    ekf_evidence: list[dict] = []
    data_gaps: list[str] = []
    actions: list[AlertIntelligenceActionOut] = []
    source_policy: str


class EarlyWarningAlertOut(BaseModel):
    alert_id: str
    rule_id: str
    authority: str
    category: str
    severity: str
    status: str
    title: str
    message: str
    observed_value: float | None = None
    threshold: float | None = None
    unit: str | None = None
    duration_minutes: float | None = None
    observation_time: str | None = None
    data_age_minutes: float | None = None
    source: str
    first_detected: str
    last_updated: str
    resolved_at: str | None = None
    related: dict = {}
    acknowledged_status: bool = False


class EarlyWarningSummaryOut(BaseModel):
    highest_severity: str = "none"
    active_count: int = 0
    by_authority: dict[str, int] = {}
    cooldown_minutes: int = 30
    sustain_minutes: int = 10


class EarlyWarningSnapshotOut(BaseModel):
    summary: EarlyWarningSummaryOut
    active: list[EarlyWarningAlertOut] = []
    history: list[EarlyWarningAlertOut] = []
    diagnostics: dict = {}
    authority_legend: dict[str, str] = {}
    notification_settings: dict = {
        "dashboard": True,
        "email": False,
        "whatsapp": False,
        "slack": False,
        "note": "Dashboard notifications are enabled. Email, WhatsApp, and Slack send when their credentials are set.",
    }

class StationOut(BaseModel):
    code: str
    name: str
    lat: float
    lon: float
    status: str
    status_source: str = "unknown"  # "spider" | "ntrip" | "catalog" | "unknown"
    constellations: list[str] = []
    current_tec: float | None = None
    height_m: float | None = None
    mountpoint: str | None = None
    marker_name: str | None = None
    marker_number: str | None = None
    rtcm_id: str | None = None
    site_server: str | None = None
    last_update: str | None = None
    site_status_label: str | None = None
    catalog_status: str | None = None
    ntrip_verdict: str | None = None
    ntrip_probed_at: str | None = None
    sourcetable_identifier: str | None = None
    sourcetable_mismatch: bool = False
    sourcetable_note: str | None = None
    connected_rovers: int | None = None
    rover_peak_24h: int | None = None
    rover_share_pct: float | None = None
    rover_rank: int | None = None


class RoverClientStationOut(BaseModel):
    code: str
    mountpoint: str
    name: str = ""
    connected_rovers: int = 0
    peak_24h: int | None = None
    share_pct: float | None = None
    rank: int | None = None


class RoverClientsOut(BaseModel):
    available: bool
    updated_at: str | None = None
    source: str | None = None
    message: str | None = None
    total_rovers: int = 0
    stations_with_rovers: int = 0
    busiest_code: str | None = None
    busiest_count: int = 0
    stations: list[RoverClientStationOut] = []


class CorsHealthOut(BaseModel):
    online: int
    degraded: int = 0  # retained for API compat; always 0 (no-stream ⇒ offline)
    offline: int
    total: int


class StationStatusLogStatus(BaseModel):
    logging: bool
    poll_interval_sec: float
    api_reachable: bool
    event_count: int
    snapshot_count: int
    tracked_stations: int
    db_backend: str


class StationStatusEventOut(BaseModel):
    time: str
    station_code: str | None = None
    status: str
    previous_status: str | None = None
    event_type: str
    online_count: int | None = None
    degraded_count: int | None = None
    offline_count: int | None = None
    unknown_count: int | None = None
    api_reachable: bool = True
    message: str | None = None
    source: str | None = None


class StationUptimeRow(BaseModel):
    station_code: str
    station_name: str
    samples: int
    online_pct: float
    degraded_pct: float
    offline_pct: float
    unknown_pct: float


class StationUptimeTimelinePoint(BaseModel):
    time: str
    online_pct: float
    online_count: int
    offline_count: int
    unknown_count: int
    samples: int


class StationOutageInterval(BaseModel):
    station_code: str
    station_name: str
    started_at: str
    ended_at: str | None = None
    duration_min: float
    ongoing: bool = False
    start_exact: bool = True


class StationActivityStrip(BaseModel):
    station_code: str
    station_name: str
    online_pct: float
    activity: str
    surveyor: bool = False
    cells: str


class StationActivityBoard(BaseModel):
    hours: float
    bucket_minutes: int
    start: str
    end: str
    stations: list[StationActivityStrip]


class StationUptimeAnalysis(BaseModel):
    hours: float
    bucket_minutes: int
    station_code: str | None = None
    station_name: str | None = None
    samples: int
    online_pct: float
    offline_pct: float
    unknown_pct: float
    outage_events: int
    short_drops: int = 0
    outage_min_minutes: float = 10.0
    network_online_pct: float
    stations: list[StationUptimeRow]
    timeline: list[StationUptimeTimelinePoint]
    outage_intervals: list[StationOutageInterval] = []


# ── Processing ─────────────────────────────────────────────────────────────────

class ProcessingSession(BaseModel):
    session_id: str
    status: str  # queued | running | done | error
    message: str = ""
    rows: int = 0
    stage: str | None = None


class TecSummaryRow(BaseModel):
    date: str
    mean_vtec: float | None = None
    max_vtec: float | None = None
    min_vtec: float | None = None
    daytime_mean_vtec: float | None = None
    samples: int | None = None
    storm_flag: bool | None = None
    kp_index: float | None = None


class TecHourlyRow(BaseModel):
    ut_hour: float
    mean_vtec: float | None = None
    max_vtec: float | None = None
    min_vtec: float | None = None
    days_used: int | None = None


class BiasRow(BaseModel):
    station: str
    mean_stec: float | None = None
    mean_vtec: float | None = None
    dcb_folder: str


class TecPlotPoint(BaseModel):
    x: float | None = None
    y: float | None = None


class TecPlotDataset(BaseModel):
    label: str
    points: list[TecPlotPoint]


class TecPlotSeries(BaseModel):
    datasets: list[TecPlotDataset] = []
    mean: list[TecPlotPoint] = []
    xlabel: str = "UT (hrs)"
    ylabel: str = "VTEC (TECU)"
    y_min: float = -25.0
    y_max: float = 75.0


# ── TEC Analysis ───────────────────────────────────────────────────────────────

class ArchiveMeta(BaseModel):
    available: bool = False
    stations: list[str] = []
    first_date: str | None = None
    last_date: str | None = None
    observations: int = 0
    source_files: int = 0
    total_rows: int = 0


class TecObservation(BaseModel):
    timestamp: str
    station: str
    vtec: float | None = None
    stec: float | None = None
    constellation: str | None = None
    prn: str | None = None
    elevation_deg: float | None = None


class AnomalyDay(BaseModel):
    date: str
    mean_vtec: float
    anomaly: bool
    threshold: float
    max_vtec: float | None = None
    min_vtec: float | None = None
    low_threshold: float | None = None
    anomaly_polarity: str | None = None
    positive_anomaly: bool = False
    negative_anomaly: bool = False
    quiet_baseline_tecu: float | None = None
    tec_anomaly_flag: bool = False
    storm_flag: bool = False
    kp_storm_flag: bool = False
    geomagnetic_coincidence: bool = False
    kp: float | None = None
    dst: float | None = None
    kp_severity: str | None = None
    tec_response: str | None = None
    tec_response_z: float | None = None
    tec_deviation_tecu: float | None = None
    samples: int | None = None


class StormComparisonDoy(BaseModel):
    doy: int
    quiet_mean_vtec: float | None = None
    storm_mean_vtec: float | None = None


class EiaSummary(BaseModel):
    peak_hour_utc: int | None = None
    post_sunset_peak_hour_utc: int | None = None
    post_sunset_mean_vtec: float | None = None
    daytime_mean_vtec: float | None = None
    peak_season: str | None = None
    anomaly_day_count: int = 0
    storm_confirmed_count: int = 0


class GeomagneticDailyPoint(BaseModel):
    date: str
    kp: float | None = None
    dst: float | None = None


class AnomalyAnalysisResponse(BaseModel):
    days: list[AnomalyDay]
    storm_comparison: list[StormComparisonDoy]
    eia: EiaSummary
    stations: list[str]
    kp_available: bool
    dst_available: bool = False
    geomagnetic_daily: list[GeomagneticDailyPoint] = []
    diurnal: list["DiurnalPoint"] = []
    seasonal: list["SeasonalRow"] = []
    solar_cycle: list["SolarCycleRow"] = []
    archive: dict | None = None
    completeness: dict | None = None
    roti: dict | None = None
    method: dict | None = None


class DiurnalPoint(BaseModel):
    hour: int
    mean_vtec: float
    std_vtec: float


class SeasonalRow(BaseModel):
    season: str
    mean: float
    max: float
    min: float
    std: float


class SolarCycleRow(BaseModel):
    year: int
    mean_vtec: float
    max_vtec: float
    min_vtec: float


class OmniDailyPoint(BaseModel):
    date: str
    ssn: float | None = None
    kp: float | None = None
    kp_mean: float | None = None
    dst: float | None = None
    f107: float | None = None
    storm_flag: bool = False
    storm_class: str = "Quiet"
    mean_vtec: float | None = None


class OmniStormDay(BaseModel):
    date: str
    kp: float | None = None
    dst: float | None = None
    f107: float | None = None
    ssn: float | None = None
    storm_class: str
    mean_vtec: float | None = None


class OmniAnalysisResponse(BaseModel):
    source: str
    start_date: str | None = None
    end_date: str | None = None
    days: int = 0
    storm_days: int = 0
    max_kp: float | None = None
    min_dst: float | None = None
    mean_f107: float | None = None
    mean_vtec_storm: float | None = None
    mean_vtec_quiet: float | None = None
    series: list[OmniDailyPoint] = []
    storms: list[OmniStormDay] = []
    fetched_at: str | None = None


class CelestrakDailyPoint(BaseModel):
    date: str
    ssn: float | None = None
    kp: float | None = None
    kp_mean: float | None = None
    ap: float | None = None
    f107: float | None = None
    data_type: str | None = None
    storm_flag: bool = False
    storm_class: str = "Quiet"
    mean_vtec: float | None = None


class CelestrakStormDay(BaseModel):
    date: str
    kp: float | None = None
    ap: float | None = None
    f107: float | None = None
    ssn: float | None = None
    storm_class: str
    mean_vtec: float | None = None


class CelestrakAnalysisResponse(BaseModel):
    source: str
    start_date: str | None = None
    end_date: str | None = None
    days: int = 0
    storm_days: int = 0
    max_kp: float | None = None
    max_ap: float | None = None
    mean_f107: float | None = None
    mean_vtec_storm: float | None = None
    mean_vtec_quiet: float | None = None
    series: list[CelestrakDailyPoint] = []
    storms: list[CelestrakStormDay] = []
    fetched_at: str | None = None


class GfzKpDailyPoint(BaseModel):
    kp_peak: float | None = None
    date: str
    kp: float | None = None
    kp_mean: float | None = None
    ap: float | None = None
    ap_daily: float | None = None
    cp: float | None = None
    sn: int | None = None
    f107: float | None = None
    f107_adj: float | None = None
    definitive: int | None = None
    storm_flag: bool = False
    storm_class: str = "Quiet"
    mean_vtec: float | None = None


class GfzKpStormDay(BaseModel):
    date: str
    kp: float | None = None
    ap: float | None = None
    cp: float | None = None
    sn: int | None = None
    f107: float | None = None
    storm_class: str
    mean_vtec: float | None = None


class GfzKpAnalysisResponse(BaseModel):
    source: str
    files: list[str] = []
    start_date: str | None = None
    end_date: str | None = None
    days: int = 0
    storm_days: int = 0
    max_kp: float | None = None
    max_ap: float | None = None
    mean_cp: float | None = None
    max_sn: int | None = None
    max_f107: float | None = None
    mean_vtec_storm: float | None = None
    mean_vtec_quiet: float | None = None
    series: list[GfzKpDailyPoint] = []
    storms: list[GfzKpStormDay] = []
    fetched_at: str | None = None


class WdcKyotoDailyPoint(BaseModel):
    date: str
    kp: float | None = None
    kp_mean: float | None = None
    ap: float | None = None
    ap_daily: float | None = None
    dst: float | None = None
    storm_flag: bool = False
    storm_class: str = "Quiet"
    mean_vtec: float | None = None


class WdcKyotoStormDay(BaseModel):
    date: str
    kp: float | None = None
    dst: float | None = None
    ap: float | None = None
    storm_class: str
    mean_vtec: float | None = None


class WdcKyotoAnalysisResponse(BaseModel):
    source: str
    start_date: str | None = None
    end_date: str | None = None
    days: int = 0
    storm_days: int = 0
    max_kp: float | None = None
    min_dst: float | None = None
    max_ap: float | None = None
    mean_vtec_storm: float | None = None
    mean_vtec_quiet: float | None = None
    series: list[WdcKyotoDailyPoint] = []
    storms: list[WdcKyotoStormDay] = []
    fetched_at: str | None = None


class IntermagnetDailyPoint(BaseModel):
    date: str
    mean_h: float | None = None
    range_h: float | None = None
    max_dbdt: float | None = None
    gic_est_a: float | None = None
    samples: int = 0
    storm_flag: bool = False
    storm_class: str = "Quiet"
    mean_vtec: float | None = None


class IntermagnetStormDay(BaseModel):
    date: str
    max_dbdt: float | None = None
    range_h: float | None = None
    gic_est_a: float | None = None
    storm_class: str
    mean_vtec: float | None = None


class DidbaseIonosondeResponse(BaseModel):
    code: str
    name: str
    lat: float | None = None
    lon: float | None = None
    country: str | None = None
    source: str
    source_url: str
    public_endpoint: str
    availability_years: list[int] = []
    latest_available_year: int | None = None
    has_near_realtime_public_tec: bool = False
    status: str
    error: str | None = None
    checked_utc: str | None = None
    note: str
    requested_year: int | None = None
    year_has_data: bool | None = None


class IntermagnetLatestObservatory(BaseModel):
    code: str
    name: str
    lat: float
    lon: float
    status: str
    time: str | None = None
    age_minutes: float | None = None
    x_nt: float | None = None
    y_nt: float | None = None
    z_nt: float | None = None
    f_nt: float | None = None
    h_nt: float | None = None
    dhdt_nt_per_min: float | None = None
    max_abs_dhdt_1h: float | None = None
    samples: int = 0


class IntermagnetLatestResponse(BaseModel):
    source: str
    source_url: str
    fetched_at: str
    note: str
    observatories: list[IntermagnetLatestObservatory] = []
    error: str | None = None


class IntermagnetAnalysisResponse(BaseModel):
    source: str
    observatory: str
    observatory_name: str | None = None
    start_date: str | None = None
    end_date: str | None = None
    days: int = 0
    storm_days: int = 0
    max_dbdt: float | None = None
    max_range_h: float | None = None
    max_gic_est_a: float | None = None
    mean_vtec_storm: float | None = None
    mean_vtec_quiet: float | None = None
    series: list[IntermagnetDailyPoint] = []
    storms: list[IntermagnetStormDay] = []
    fetched_at: str | None = None


class GuviOn2Point(BaseModel):
    date: str
    overpass_ut: str
    region: str = "Africa"
    ratio: float | None = None
    status: str = "metadata_only"
    note: str = ""


class GuviOn2Response(BaseModel):
    source: str
    source_url: str
    mission_url: str
    instrument: str
    altitude_range_km: list[int] = []
    region: str = "Africa"
    status: str = "metadata_only"
    message: str = ""
    series: list[GuviOn2Point] = []
    fetched_at: str | None = None


class Cosmic2DailyPoint(BaseModel):
    date: str
    year: int
    doy: int
    file_name: str
    file_url: str
    available: bool = False
    size_bytes: int | None = None
    status: str = "missing"
    note: str = ""


class Cosmic2AnalysisResponse(BaseModel):
    source: str
    source_url: str
    level2_url: str
    mission_url: str
    product: str
    start_date: str | None = None
    end_date: str | None = None
    days: int = 0
    available_days: int = 0
    missing_days: int = 0
    total_size_bytes: int | None = None
    status: str = "unavailable"
    message: str = ""
    series: list[Cosmic2DailyPoint] = []
    fetched_at: str | None = None


# ── COSMIC-2 Zimbabwe research module (Phase 1) — real ionPrf profile,
# CORS-matching, and calibration pipeline. Distinct from Cosmic2DailyPoint/
# Cosmic2AnalysisResponse above, which stay unchanged and keep backing the
# archive-coverage-check endpoint. ──

class Cosmic2Profile(BaseModel):
    profile_id: str
    day: str
    occ_time: str | None = None
    tangent_lat: float | None = None
    tangent_lon: float | None = None
    source_file: str | None = None
    quality_status: str
    quality_reasons: str | None = None
    valid_sample_count: int | None = None
    nmf2_el_m3: float | None = None
    hmf2_km: float | None = None
    fof2_mhz: float | None = None
    partial_tec_tecu: float | None = None
    tec_integration_min_km: float | None = None
    tec_integration_max_km: float | None = None


class Cosmic2ProfileListResponse(BaseModel):
    start: str
    end: str
    quality_status: str | None = None
    profiles: list[Cosmic2Profile] = []


class Cosmic2Match(BaseModel):
    profile_id: str
    day: str
    station_code: str | None = None
    station_distance_km: float | None = None
    cors_timestamp: str | None = None
    cors_vtec_tecu: float | None = None
    time_delta_minutes: float | None = None
    match_valid: bool = False
    match_quality: str
    match_reason: str


class Cosmic2MatchListResponse(BaseModel):
    start: str
    end: str
    match_quality: str | None = None
    matches: list[Cosmic2Match] = []


class Cosmic2CalibrationResult(BaseModel):
    start_date: str
    end_date: str
    slope: float | None = None
    intercept: float | None = None
    r_squared: float | None = None
    pearson_r: float | None = None
    rmse_tecu: float | None = None
    mae_tecu: float | None = None
    mean_bias_tecu: float | None = None
    sample_count: int = 0
    status: str
    message: str = ""


class Cosmic2CalibrationResponse(BaseModel):
    calibration: Cosmic2CalibrationResult | None = None


class Cosmic2AnalyseRequest(BaseModel):
    start: str
    end: str
    force_redownload: bool = False


class Cosmic2AnalyseResponse(BaseModel):
    start: str
    end: str
    files_checked: int = 0
    files_downloaded: int = 0
    profiles_found: int = 0
    profiles_valid: int = 0
    profiles_matched: int = 0
    cors_stations_used: int = 0
    cors_observation_source: str = "none"
    calibration: Cosmic2CalibrationResult | None = None
    warnings: list[str] = []
    status: str = "complete"


class Cosmic2StatusResponse(BaseModel):
    source: str
    level2_url: str
    total_profiles: int = 0
    total_ok_profiles: int = 0
    total_valid_matches: int = 0
    latest_profile_day: str | None = None


class PrnRow(BaseModel):
    prn: str
    constellation: str
    mean_vtec: float | None = None
    max_vtec: float | None = None
    mean_stec: float | None = None
    mean_elevation: float | None = None
    mean_qual: float | None = None
    mean_roti: float | None = None
    max_roti: float | None = None
    roti_level: str | None = None
    cycle_slip_count: int | None = None
    mean_s4: float | None = None
    max_s4: float | None = None
    cnr_std_dbhz: float | None = None
    integrity_score: float | None = None
    position_error_cm: float | None = None
    ppp_convergence_min: float | None = None
    samples: int | None = None


class PrnObservation(BaseModel):
    timestamp: str
    station: str
    prn: str
    constellation: str | None = None
    vtec: float | None = None
    stec: float | None = None
    elevation_deg: float | None = None
    azimuth_deg: float | None = None
    quality: float | None = None
    rot_tecu_per_min: float | None = None
    roti_tecu_per_min: float | None = None
    s4: float | None = None
    cnr_dbhz: float | None = None
    cnr_std_dbhz_5min: float | None = None
    scintillation_proxy: float | None = None
    cycle_slip_flag: bool = False
    gnss_integrity_score: float | None = None
    position_error_cm: float | None = None
    ppp_convergence_min: float | None = None


class PrnMeta(BaseModel):
    source: str
    record_count: int = 0
    stations: list[str] = []
    prns: list[str] = []
    has_azimuth: bool = False
    has_elevation: bool = False
    has_quality: bool = False
    has_roti: bool = False
    has_s4: bool = False
    time_start: str | None = None
    time_end: str | None = None
    message: str | None = None


class PrnExplorerResponse(BaseModel):
    meta: PrnMeta
    summary: list[PrnRow]
    observations: list[PrnObservation]


class TecHeatmapStation(BaseModel):
    code: str
    name: str
    lat: float
    lon: float
    vtec: float
    obs_count: int = 0
    source: str = "live"


class TecHeatmapPoint(BaseModel):
    lon: float
    lat: float
    vtec: float
    weight: float
    code: str | None = None


class TecHeatmapGrid(BaseModel):
    lons: list[list[float]]
    lats: list[list[float]]
    vtec: list[list[float | None]]
    method: str | None = None
    resolution_deg: float | None = None


class TecHeatmapDiagnostics(BaseModel):
    matamba: dict[str, Any] = Field(default_factory=dict)
    fit: dict[str, Any] = Field(default_factory=dict)
    gradients: dict[str, Any] = Field(default_factory=dict)
    ionosonde_comparison: dict[str, Any] = Field(default_factory=dict)
    evaluation: dict[str, Any] = Field(default_factory=dict)
    frequency_recommendations: list[str] = Field(default_factory=list)


class TecHeatmapResponse(BaseModel):
    available: bool
    stations: list[TecHeatmapStation]
    heat_points: list[TecHeatmapPoint]
    grid: TecHeatmapGrid | None = None
    bounds: list[float]
    tec_min: float | None = None
    tec_max: float | None = None
    station_count: int = 0
    updated_at: str | None = None
    message: str | None = None
    data_quality: str = "none"
    icao_mod_tecu: float = 125.0
    icao_sev_tecu: float = 175.0
    diagnostics: TecHeatmapDiagnostics | None = None


# ── Live Pipeline ──────────────────────────────────────────────────────────────

class LiveObservation(BaseModel):
    time: str
    station: str
    vtec_tecu: float | None = None
    stec_tecu: float | None = None
    elevation_deg: float | None = None
    azimuth_deg: float | None = None
    constellation: str | None = None
    prn: str | None = None
    tec_method: str | None = None
    bias_method: str | None = None
    arc_bias_tecu: float | None = None


class TecMethodInfo(BaseModel):
    id: str
    label: str
    short: str
    calibration: str
    color: str
    engine: str | None = None


class TecMethodReference(BaseModel):
    cite: str
    title: str
    doi: str


class TecMethodStationCompare(BaseModel):
    """Per-station live VTEC summary for GOPI vs Gg (notebook) comparison."""

    station: str
    gopi_latest: float | None = None
    gg_latest: float | None = None
    gopi_mean: float | None = None
    gg_mean: float | None = None
    delta_latest: float | None = None  # Gg − GOPI (latest)
    delta_mean: float | None = None  # Gg − GOPI (window mean)
    gopi_samples: int = 0
    gg_samples: int = 0
    gopi_time: str | None = None
    gg_time: str | None = None
    gg_engine: str | None = None
    gg_version: str | None = None
    gg_status: str | None = None
    gg_veq: float | None = None
    gg_batch_cutoff: str | None = None


class TecMethodComparisonResponse(BaseModel):
    available: bool = True
    hours: float
    sample_limit: int
    gopi: list[LiveObservation] = []
    gg: list[LiveObservation] = []
    stations: list[TecMethodStationCompare] = []
    methods: list[TecMethodInfo] = []
    references: list[TecMethodReference] = []
    note: str | None = None
    summary: dict[str, Any] | None = None


class LiveStationVtecPoint(BaseModel):
    time: str
    vtec_tecu: float
    obs_count: int = 0


class LiveStationVtecSeries(BaseModel):
    station: str
    name: str
    points: list[LiveStationVtecPoint] = []
    latest_vtec: float | None = None
    mean_vtec: float | None = None


class GlobalTecStationPoint(BaseModel):
    time: str
    vtec_tecu: float


class GlobalTecStationSeries(BaseModel):
    station: str
    points: list[GlobalTecStationPoint] = []
    latest_vtec: float | None = None


class GlobalTecByStationResponse(BaseModel):
    available: bool = False
    epoch: str | None = None
    source: str | None = None
    inserted: int = 0
    stations: list[GlobalTecStationSeries] = []
    latest: list[dict] = []
    message: str | None = None


class StationLiveStatus(BaseModel):
    code: str
    name: str
    lat: float
    lon: float
    latency_ms: float | None = None
    msg_rate: float | None = None
    stale: bool = True
    last_vtec: float | None = None


class LivePipelineStatus(BaseModel):
    ntrip_configured: bool = False
    active_streams: int = 0
    streams: dict[str, Any] = {}
    db_backend: str = "supabase"
    db_env_key: str | None = None
    db_host_kind: str = "supabase"
    record_count: int = 0
    recent_record_count_1h: int = 0
    diagnostics: dict[str, Any] = {}
    runtime_mode: str = "persistent-process"
    ingest_enabled: bool = True
    message: str | None = None


class LiveVtecStationHealth(BaseModel):
    station: str
    name: str
    vtec: float | None = None
    source: str = "none"
    obs_age_s: float | None = None
    blocker: str | None = None


class LiveVtecHealth(BaseModel):
    live_available: bool = False
    degraded: bool = True
    db_backend: str = "unknown"
    collector_running: bool = False
    collector_expected: bool = False
    stations_with_fresh_vtec: int = 0
    stations_measured_live: int = 0
    stations_interpolated: int = 0
    newest_obs_age_s: float | None = None
    degraded_reason: str | None = None
    blockers: list[str] = Field(default_factory=list)
    stations: list[LiveVtecStationHealth] = Field(default_factory=list)
    ephemeris_svs: int | None = None
    heatmap_available: bool = False
    message: str | None = None


class NtripProbeRow(BaseModel):
    station: str
    mountpoint: str
    tcp_ok: bool = False
    caster_ok: bool = False
    http_status: str | None = None
    bytes_received: int = 0
    rtcm_total: int = 0
    msm_count: int = 0
    rtcm_frames: int = 0
    msg_types: dict[str, int] = {}
    msm_types: dict[str, int] = {}
    first_msgs: list[int] = []
    verdict: str
    note: str = ""
    error: str | None = None


class NtripProbeSummary(BaseModel):
    total: int = 0
    msm_streaming: int = 0
    rtcm_no_msm: int = 0
    connected_no_data: int = 0
    offline: int = 0


class NtripProbeResponse(BaseModel):
    host: str | None = None
    port: int = 2101
    listen_sec: float = 6.0
    probed_at: str
    stations: list[NtripProbeRow] = []
    summary: NtripProbeSummary
    error: str | None = None


# ── Forecast ───────────────────────────────────────────────────────────────────

class ForecastStatus(BaseModel):
    torch_ok: bool
    model_exists: bool
    forecast_h: int
    seq_len: int
    path: str | None = None


class ForecastPoint(BaseModel):
    t: str
    predicted_vtec: float
    upper: float | None = None
    lower: float | None = None


class CnnGruTrainStatus(BaseModel):
    running: bool = False
    started_at: str | None = None
    epoch: int = 0
    total_epochs: int = 30
    last_loss: float | None = None
    error: str | None = None
    result: dict | None = None


# ── Navigation News ────────────────────────────────────────────────────────────

class NavigationNewsBriefOut(BaseModel):
    id: str
    icon: str
    title: str
    audience: str
    headline: str
    summary: str
    space_weather_today: str
    space_weather_bullets: list[str]
    bullets: list[str]
    action: str
    status_tone: str
    broadcast_script: str
    social_script: str
    channels: list[str]
    data_observed_at: str | None = None
    brief_generated_at: str | None = None
    data_checked_at: str | None = None
    advisory: dict | None = None


class NavigationNewsBundleOut(BaseModel):
    computed_at: str
    last_updated_at: str
    next_update_at: str
    update_interval_hours: int = 4
    update_history: list[str] = []
    input_summary: str
    sources: dict[str, bool]
    briefs: list[NavigationNewsBriefOut]
    assessment: dict | None = None
    assessments: list[dict] = []


class AiAudienceRecommendationOut(BaseModel):
    id: str
    label: str
    icon: str
    headline: str
    detail: str | None = None
    tone: str


class AiRecommendationsOut(BaseModel):
    recommendations: list[AiAudienceRecommendationOut]
    tone: str
    computed_at: str | None = None


class NavigationNewsScheduleOut(BaseModel):
    last_updated_at: str
    next_update_at: str
    update_interval_hours: int = 4
    updates_per_day: int = 6
    update_history: list[str] = []


class BroadcastRecipientOut(BaseModel):
    recipient_id: str
    recipient_type: str
    whatsapp_to: str
    member_count: int = 1
    display_name: str
    audience: str
    audience_role: str | None = None
    audience_title: str | None = None
    audience_description: str | None = None
    audience_icon: str | None = None
    script_kind: str = "broadcast"
    language: str = "en"
    language_label: str | None = None
    accessibility: str = "standard"
    accessibility_label: str | None = None
    active: bool = True
    notes: str | None = None
    created_at: str
    updated_at: str


class NavigationNewsAudienceRoleOut(BaseModel):
    id: str
    role: str
    title: str
    description: str
    icon: str


class DeliveryOptionOut(BaseModel):
    id: str
    label: str


class NavigationDeliveryOptionsOut(BaseModel):
    languages: list[DeliveryOptionOut]
    accessibility: list[DeliveryOptionOut]


class BroadcastRecipientCreate(BaseModel):
    recipient_type: str = Field(..., description="phone or group")
    whatsapp_to: str = Field(
        ...,
        description="E.164 digits; for recipient_type=group, comma-separated member numbers",
    )
    display_name: str = Field(..., min_length=2, description="Contact name on the platform")
    audience: str = "citizen"
    script_kind: str = "broadcast"
    language: str = "en"
    accessibility: str = "standard"
    notes: str | None = None
    active: bool = True


class BroadcastRecipientUpdate(BaseModel):
    recipient_type: str | None = None
    whatsapp_to: str | None = None
    display_name: str | None = Field(None, min_length=2)
    audience: str | None = None
    script_kind: str | None = None
    language: str | None = None
    accessibility: str | None = None
    notes: str | None = None
    active: bool | None = None


class BroadcastDeliveryOut(BaseModel):
    delivery_id: str
    recipient_id: str | None = None
    display_name: str | None = None
    whatsapp_to: str | None = None
    audience: str | None = None
    ok: bool
    detail: str | None = None
    dry_run: bool = False
    sent_at: str


class NavigationFacebookStatusOut(BaseModel):
    enabled: bool
    configured: bool
    dry_run: bool
    page_id: str
    page_url: str


class NavigationBroadcastStatusOut(BaseModel):
    enabled: bool
    running: bool
    interval_hours: float
    last_broadcast_at: str | None = None
    next_broadcast_at: str | None = None
    active_recipient_count: int
    whatsapp_configured: bool
    dry_run: bool
    recent_deliveries: list[BroadcastDeliveryOut] = []
    facebook: NavigationFacebookStatusOut | None = None


class NavigationBroadcastOverviewOut(BaseModel):
    recipients: list[BroadcastRecipientOut]
    status: NavigationBroadcastStatusOut


class NavigationBroadcastRunOut(BaseModel):
    ok: bool
    skipped: bool = False
    reason: str | None = None
    recipient_count: int = 0
    dry_run: bool = False
    headline: str | None = None
    computed_at: str | None = None
    deliveries: list[dict] = []
    facebook: dict | None = None


class NavigationFacebookPostOut(BaseModel):
    ok: bool
    skipped: bool = False
    reason: str | None = None
    dry_run: bool = False
    page_id: str
    page_url: str
    detail: str | None = None
    message_preview: str | None = None
    message_length: int | None = None
    computed_at: str | None = None


# ── Chat ───────────────────────────────────────────────────────────────────────

class ChatMessage(BaseModel):
    role: str  # "user" | "assistant"
    content: str


class ChatContextSummary(BaseModel):
    lines: list[str] = []
    tec: dict | None = None
    space_weather: dict | None = None
    ekf_alerts: dict | None = None
    live_pipeline: dict | None = None


class ChatRequest(BaseModel):
    messages: list[ChatMessage]
    station: str | None = None
    mode: Literal["public", "operational", "research"] = "operational"


class ChatResponse(BaseModel):
    reply: str
    context_injected: bool = False
    context: ChatContextSummary | None = None
    mode: str = "operational"
    policy_version: str | None = None
