from __future__ import annotations

import logging
import os
import threading
import uuid

log = logging.getLogger(__name__)

_stop = threading.Event()
_thread: threading.Thread | None = None


def poll_once(*, owner: str) -> bool:
    from zgiis.cors.stations import zingsa_cors_stations
    from zgiis.db.uptime_monitor import UptimeMonitorDB
    from zgiis.live.spider_site_status import fetch_spider_site_statuses

    codes = {station.code.lower().rstrip("_") for station in zingsa_cors_stations()}
    payload = fetch_spider_site_statuses(timeout=10)
    rows = {
        code: row["status"]
        for code, row in payload.get("by_station", {}).items()
        if code in codes and row.get("spider_status") in (2, 3)
    }
    error = (
        "Station-status service unavailable; station outages are unconfirmed."
        if payload.get("error")
        else None
    )
    if len(rows) != len(codes):
        error = error or "Incomplete station-status observation; confirmation paused."

    db = UptimeMonitorDB()
    try:
        return bool(db.observe(rows, owner=owner, error=error))
    finally:
        db.close()


def _loop() -> None:
    interval = max(30.0, float(os.getenv("UPTIME_MONITOR_POLL_SEC", "30")))
    owner = f"api-{uuid.uuid4()}"
    log.info("Station uptime fallback monitor started (every %.0fs)", interval)
    while not _stop.is_set():
        try:
            poll_once(owner=owner)
        except Exception as exc:
            log.warning("Station uptime fallback check failed: %s", exc)
        _stop.wait(interval)


def start() -> None:
    global _thread
    if _thread and _thread.is_alive():
        return
    _stop.clear()
    _thread = threading.Thread(
        target=_loop,
        name="station-uptime-monitor",
        daemon=True,
    )
    _thread.start()


def stop() -> None:
    _stop.set()
    global _thread
    if _thread:
        _thread.join(timeout=3.0)
        _thread = None
