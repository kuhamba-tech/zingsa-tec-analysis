"""Independent station-status worker. Run: python scripts/uptime_monitor.py."""
import logging
from pathlib import Path
import sys
import time
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from backend.env_bootstrap import load_runtime_env
load_runtime_env()
from backend.uptime_monitor import poll_once


def main():
    logging.basicConfig(level=logging.INFO)
    owner = str(uuid.uuid4())
    while True:
        try:
            poll_once(owner=owner)
        except Exception:
            logging.exception('Uptime monitor check failed')
        time.sleep(30)


if __name__ == '__main__':
    main()
