"""Ask Nasdaq's public calendar API, directly or through the site's live price service.

From Dec 17 2026 every request from GitHub's build machines to api.nasdaq.com timed out (Nasdaq appears to turn
away their addresses). So each request is tried directly once, briefly, and then through the live price service
(worker/index.js, /nasdaq), whose address the workflow puts in LIVE_API. Once the direct route has failed, the
rest of the run goes straight to the service.
"""
from __future__ import annotations

import os

import requests

HEADERS = {
    # Nasdaq's API turns away requests that don't look like a browser
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "en-US,en;q=0.9",
    "Origin": "https://www.nasdaq.com",
    "Referer": "https://www.nasdaq.com/",
}
PATHS = {"econ": "calendar/economicevents", "ipo": "ipo/calendar"}
_direct_ok = True


def get(kind: str, date: str) -> dict:
    """The JSON for one day (econ) or month (ipo). Raises when neither route answers."""
    global _direct_ok
    errors = []
    if _direct_ok:
        try:
            r = requests.get(f"https://api.nasdaq.com/api/{PATHS[kind]}", params={"date": date}, headers=HEADERS, timeout=(5, 10))
            r.raise_for_status()
            return r.json()
        except Exception as e:  # noqa: BLE001
            _direct_ok = False
            errors.append(f"direct: {e}")
    live = (os.environ.get("LIVE_API") or "").rstrip("/")
    if live:
        try:
            r = requests.get(f"{live}/nasdaq", params={"kind": kind, "date": date}, timeout=(5, 25))
            r.raise_for_status()
            return r.json()
        except Exception as e:  # noqa: BLE001
            errors.append(f"via live service: {e}")
    raise RuntimeError("; ".join(errors) or "no route to Nasdaq")
