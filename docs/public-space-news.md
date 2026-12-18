# Public News implementation

The existing SpaceWeatherNews component polls hourly-science, NOAA's daily outlook and the published archive. The Engineers view holds the observatory and detailed bulletin. The Python hourly_bulletin module already aligns NOAA, Kyoto, solar brief, CORS, ROTI and gradient observations in UTC. Its station reference compares yesterday only. The advisory database stores published hourly JSON under a unique UTC key. Scheduled publication uses the existing opt-in cron and CAT slots. Scientific retrieval is available separately.

Extend the bulletin JSON in place. Keep historical calculations separate from editorial text. Treat missing archive hours as gaps. Retain the technical reports, external notifications and publishing permissions unchanged.

## Local implementation report

- frontend/components/spaceWeather/SpaceWeatherNews.tsx selects PublicNews.tsx and PublicNews.module.css for the public audience. Engineers retains the observatory, archive and full analysis. frontend/lib/hourlyScience.ts defines the optional response extension.
- backend/routers/space_weather.py enriches GET /space-weather/hourly-science. The client also uses /space-weather/daily-outlook and the existing solar and current snapshots. No new endpoint or database migration is required.
- zgiis/space_weather/hourly_bulletin.py retains hourly station means with observations within 20 minutes. zgiis/db/advisory_centre_db.py reads published JSON from space_weather_advisory_log. Older records lacking per-station fields cannot support paired comparisons.
- zgiis/space_weather/public_news.py calculates station-weighted mean, median, range, paired change and regional statistics. ZGIIS_NEWS_DAYS chooses 15 or 27 days (default 27). The comparison uses at least ten separate days within 30 minutes of the same UTC time, with two or more samples each. The screen uses 1.4826 times median absolute deviation and ZGIIS_NEWS_MAD (default 3.5). It requires agreement by at least 75% of matched stations, at least 60% coverage of reporting stations, and two matched stations regionally or five nationally across all three latitude bands. Very small dispersion suppresses flags. Percentages require a reference of at least 1 TECU.
- The archive supplies the rolling weekly table, recent storm context and event keys. A continuing event can reuse its first observation time. The existing hourly publication key and CAT slots remain in effect. The public view shows one evolving edition with an assessment time. It does not create a separate publication timestamp or issue alerts.
- The default narrative uses constrained templates. With ZGIIS_PUBLIC_NEWS_AI=1 and a configured model, the scheduled path retrieves scientific background and asks the existing AI client to choose one approved educational example by index. Extra fields and fabricated text are rejected. No model or outbound publication was invoked during verification.
- Regional news uses fresh station observations and matching historical references; quiet-condition daytime increases, nighttime increases and regional decreases are reported only when supported. TEC alone does not establish rapid irregularities, province-level impacts or GPS performance.

## Verification and remaining work

Tests in tests/test_public_news.py and tests/test_hourly_bulletin.py passed (21). frontend/tests/publicNews.test.cjs passed (2). The frontend suite passed 35 of 37. Both failures in annotatedSolarDisk.test.cjs reject an existing @/lib/api import. The local Next.js production build including TypeScript passed. No standalone lint script or installed Python linter was found. Git whitespace checks passed. Edge rendered the summary, regional section and outlook. The live API returned twelve stations during verification.

Validate rolling windows, band boundaries, sampling density, day/night effects and thresholds against Zimbabwean history before treating signals as operational. A station fraction cannot establish geographic coverage. Missing observations, unsupported provinces and local impact claims remain unclassified. Regional means and the weekly table are descriptive. The weekly view requires new archive records. No validated national forecast, causal lag model, anomaly maps, independent weekly publisher, breaking-news escalation worker, full AI article generator, research discovery feed or high-impact editorial approval workflow was added. Infrastructure and confirmed impact advisories remain outside automatic public copy. Production deployment and scheduler changes were not performed.

## Zimbabwe daily and operational reporting

The Today panel refreshes with the bulletin. The scheduled daily story captures the assessment at publication time. The article archive follows the existing publication intervals.

Morning covers 05:00–10:59 CAT, midday 11:00–13:59, afternoon 14:00–17:59 and nighttime 18:00–04:59. These are editorial clock periods. They do not estimate sunrise or sunset. For each region, the panel averages hourly percentage departures from the corresponding recent same-hour baselines over the preceding 24 hours. Each clock hour contributes once. At least two hours with two or more matched stations per hour are required. Counts indicate coverage. Eastern and western groups overlap the latitude bands, so the five percentages cannot be added together.

An opposing regional story requires independently flagged northern and southern departures in opposite directions. The fast solar wind story requires a speed of at least 500 km/s measured within an hour, a current Kp below 5, national TEC within 10% of typical, and no flagged regional departures or provincial findings. These are provisional editorial screens.

The mining panel gives forecast context for survey planning. Local magnetic records are needed to assess individual lines. The farming panel flags peak ROTI at 1 TECU/min or more. Positioning reports depend on receiver measurements supplied separately in the bulletin. The radio panel uses fresh solar X-ray readings. These indicators cannot establish an outage, an operational clearance or a causal link to space weather.
