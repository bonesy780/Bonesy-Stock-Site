"""Watch the live site from the outside and repair it when its data goes stale.

The build checks its own data (check_site.py), but that check only runs when a build runs. If the update
chain stops (GitHub's scheduler skips runs, a run hangs, a deploy fails quietly), nothing would notice. This
runs on its own schedule, reads the live site the way a visitor does, and:
- if the news or the status page is older than it should be, starts a quick refresh (unless one is already
  running or waiting), waits for it, and checks the live site again;
- if it is still stale after that, opens a GitHub issue (assigned to the owner, so GitHub emails them) and
  fails the run, so the problem is visible;
- closes that issue once the live site is fresh again.

Standard library only, so the workflow needs no setup. Run from the repo root:
    GITHUB_TOKEN=... GITHUB_REPOSITORY=owner/repo python scripts/watchdog.py
"""
from __future__ import annotations

import json
import os
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone

SITE = os.environ.get("SITE_URL") or "https://topticker.ca"
TITLE = "Site watchdog: the live site is out of date"
# Quick refreshes run about every 15 minutes, so news older than this means several were missed
MAX_NEWS_MIN = int(os.environ.get("MAX_NEWS_MIN") or 75)
# How long to wait for a refresh this started (or one already running) to reach the live site
WAIT_MIN = int(os.environ.get("WAIT_MIN") or 35)
# A build that has been going longer than this is treated as stuck (full refreshes take about 20-40 minutes)
STUCK_MIN = 150
# A run still waiting to start after this long was stranded (a GitHub outage can leave one queued for hours);
# it is ignored, so it can't stop a fresh refresh from being started
STRANDED_MIN = 30
WORKFLOW = "update.yml"


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def get(url: str, token: str | None = None, method: str = "GET", body: dict | None = None):
    req = urllib.request.Request(url, method=method, data=json.dumps(body).encode() if body is not None else None,
                                 headers={"User-Agent": "site-watchdog", "Cache-Control": "no-cache",
                                          **({"Authorization": f"Bearer {token}",
                                              "Accept": "application/vnd.github+json"} if token else {})})
    with urllib.request.urlopen(req, timeout=30) as r:
        raw = r.read()
    return json.loads(raw) if raw else None


def github(method: str, path: str, body: dict | None = None):
    repo = os.environ["GITHUB_REPOSITORY"]
    return get(f"https://api.github.com/repos/{repo}{path}", os.environ["GITHUB_TOKEN"], method, body)


def when(v) -> datetime | None:
    try:
        d = datetime.fromisoformat(str(v).replace("Z", "+00:00"))
        return d if d.tzinfo else d.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def live_problems() -> list[str]:
    """What is wrong with the live site right now, in plain words (empty when it is fresh)."""
    now = datetime.now(timezone.utc)
    bust = int(time.time())
    problems = []
    try:
        news = get(f"{SITE}/news.json?watchdog={bust}")
        at = when(news.get("generated"))
        stories = sum(len(m.get("stories") or []) for m in news.get("markets") or [])
        if not at:
            problems.append("The market news file has no timestamp")
        else:
            age = (now - at).total_seconds() / 60
            log(f"news.json: built {age:.0f} minutes ago, {stories} stories")
            if age > MAX_NEWS_MIN:
                problems.append(f"Market news on the live site was last updated {age / 60:.1f} hours ago")
        if stories < 20:
            problems.append(f"Market news on the live site has only {stories} stories")
    except (urllib.error.URLError, ValueError, OSError) as e:
        problems.append(f"Could not read the live market news ({e})")
    try:
        status = get(f"{SITE}/status.json?watchdog={bust}")
        at = when(status.get("checked"))
        age = (now - at).total_seconds() / 60 if at else None
        log(f"status.json: checked {age:.0f} minutes ago" if age is not None else "status.json: no time")
        if age is None or age > MAX_NEWS_MIN:
            problems.append("The site's own health check has not run recently, so updates have stopped reaching the site")
        # The build's own check lists data that is stale or missing; pass those on as well
        for p in status.get("problems") or []:
            log(f"build check reports: {p}")
    except (urllib.error.URLError, ValueError, OSError) as e:
        problems.append(f"Could not read the live status page ({e})")
    return problems


def active_runs() -> list[dict]:
    """Runs that are going or about to start. A run queued for over STRANDED_MIN minutes never got a runner
    and is left out (an outage on Dec 7 left one queued while nothing else started)."""
    now = datetime.now(timezone.utc)
    runs = github("GET", f"/actions/workflows/{WORKFLOW}/runs?per_page=20").get("workflow_runs") or []
    active = []
    for r in runs:
        if r.get("status") == "completed":
            continue
        made = when(r.get("created_at"))
        if r.get("status") != "in_progress" and made and (now - made).total_seconds() > STRANDED_MIN * 60:
            log(f"run {r['id']} has been waiting {(now - made).total_seconds() / 60:.0f} minutes without starting; ignoring it")
            continue
        active.append(r)
    return active


def kick() -> None:
    """Start a quick refresh unless one is already going; cancel a run that looks stuck."""
    now = datetime.now(timezone.utc)
    active = active_runs()
    for r in active:
        started = when(r.get("run_started_at") or r.get("created_at"))
        if r.get("status") == "in_progress" and started and (now - started).total_seconds() > STUCK_MIN * 60:
            log(f"run {r['id']} has been going {(now - started).total_seconds() / 60:.0f} minutes, cancelling it")
            try:
                github("POST", f"/actions/runs/{r['id']}/cancel")
            except urllib.error.HTTPError as e:
                log(f"::warning::could not cancel run {r['id']} ({e})")
            active = [a for a in active if a["id"] != r["id"]]
    if active:
        log(f"{len(active)} refresh run(s) already running or waiting; waiting for them instead of starting another")
        return
    # GitHub sometimes answers a dispatch with a server error (HTTP 500 on Dec 8), so try a few times
    for i in range(1, 6):
        try:
            github("POST", f"/actions/workflows/{WORKFLOW}/dispatches", {"ref": "main", "inputs": {"mode": "quick"}})
            log("started a quick refresh")
            return
        except urllib.error.HTTPError as e:
            log(f"::warning::starting a refresh failed ({e}), try {i} of 5")
            time.sleep(i * 20)


def issue(problems: list[str], run_url: str) -> None:
    owner = os.environ.get("GITHUB_REPOSITORY_OWNER")
    issues = github("GET", "/issues?state=open&creator=github-actions%5Bbot%5D&per_page=50") or []
    open_issue = next((i for i in issues if i.get("title") == TITLE and "pull_request" not in i), None)
    if problems:
        text = "\n".join(f"- {p}" for p in problems)
        body = ("The watchdog found the live site out of date, started a refresh, and the site was still out of "
                f"date {WAIT_MIN} minutes later.\n\n{text}\n\nWatchdog run: {run_url}\n\n"
                "This issue closes itself once the live site is fresh again.")
        if open_issue:
            github("POST", f"/issues/{open_issue['number']}/comments", {"body": f"Still out of date:\n\n{text}\n\nRun: {run_url}"})
        else:
            github("POST", "/issues", {"title": TITLE, "body": body, **({"assignees": [owner]} if owner else {})})
            log("opened a watchdog issue")
    elif open_issue:
        github("POST", f"/issues/{open_issue['number']}/comments", {"body": f"The live site is fresh again ({run_url}). Closing."})
        github("PATCH", f"/issues/{open_issue['number']}", {"state": "closed", "state_reason": "completed"})
        log("closed the watchdog issue")


def main() -> int:
    run_url = (f"{os.environ.get('GITHUB_SERVER_URL', 'https://github.com')}/{os.environ.get('GITHUB_REPOSITORY', '')}"
               f"/actions/runs/{os.environ.get('GITHUB_RUN_ID', '')}")
    problems = live_problems()
    if problems:
        for p in problems:
            log(f"::warning::{p}")
        kick()
        deadline = time.time() + WAIT_MIN * 60
        while problems and time.time() < deadline:
            time.sleep(120)
            problems = live_problems()
            if problems and not active_runs():
                # The refresh finished but the site is still stale: try once more, then keep waiting
                kick()
        log("fixed: the live site is fresh again" if not problems else "still out of date after the refresh")
    else:
        log("live site is fresh")
    try:
        issue(problems, run_url)
    except (urllib.error.URLError, OSError) as e:
        log(f"::warning::could not update the watchdog issue ({e})")
    for p in problems:
        log(f"::error::{p}")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
