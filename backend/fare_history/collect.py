"""Explicit one-shot acquisition. The network path is only reached via capture()."""
from datetime import UTC, datetime, timedelta
from pathlib import Path
import time

import httpx

from .archive import archive, load, save
from .source import MSK, parameters, parse


ENDPOINT = "https://aviatour.vercel.app/api/v1/search/web"


def import_files(path: Path, month: str, files: list[Path]) -> dict:
    """Import trusted, unfiltered monthly web responses named ORG-DST.json atomically."""
    now = datetime.now(UTC)
    inserted = rows = excluded = partial = 0
    with archive(path, write=True) as db:
        for file in files:
            snapshot = parse(file.stem, month, file.read_bytes(), now=now)
            if save(db, snapshot):
                inserted += 1
                rows += len(snapshot.fares)
                excluded += snapshot.excluded
                partial += snapshot.incomplete
    return dict(inserted=inserted, repeated=len(files) - inserted, rows_added=rows,
                excluded=excluded, incomplete=partial)


def capture(path: Path, month: str, routes: list[str], client: httpx.Client, *,
            refresh: bool = False, clock=lambda: datetime.now(UTC), pause=time.sleep) -> dict:
    """Resume a day without re-requesting complete searches. Never hold a lock across HTTP."""
    queries = {route: parameters(route, month) for route in routes}
    if refresh and (len(queries) != 1 or routes[0].endswith("-ALL")):
        raise ValueError("Повторный замер доступен для одного конкретного маршрута")
    day = clock().astimezone(MSK).date()
    if month < day.strftime("%Y-%m"):
        raise ValueError("Для прошедшего месяца доступен только импорт")
    with archive(path, write=True):
        pass
    results = {}
    calls = 0
    for route, params in queries.items():
        with archive(path) as db:
            previous = load(db, month, route, day)
        if previous and refresh and clock() - previous.received < timedelta(hours=1):
            results[route] = "too_soon"
            continue
        if previous and not refresh and not previous.incomplete:
            results[route] = "already_collected"
            continue
        if calls:
            pause(7.5)
        if clock().astimezone(MSK).date() != day:
            results[route] = "day_changed"
            break
        calls += 1
        try:
            response = client.get(ENDPOINT, params=params, follow_redirects=False)
            if response.status_code != 200:
                results[route] = f"http_{response.status_code}"
                if response.status_code in {401, 403, 429} or response.status_code >= 500:
                    break
                continue
            now = clock()
            snapshot = parse(route, month, response.content, now=now)
            if now.astimezone(MSK).date() != day:
                results[route] = "day_changed"
                break
            if (snapshot.day != day or now - snapshot.received > timedelta(hours=1)
                    or any(now - fare.received_at > timedelta(hours=1) for fare in snapshot.fares)):
                results[route] = "stale"
                continue
            if previous and snapshot.received <= previous.received:
                results[route] = "not_newer"
                continue
            with archive(path, write=True) as db:
                save(db, snapshot)
            results[route] = "incomplete" if snapshot.incomplete else "collected"
        except httpx.HTTPError:
            results[route] = "network_error"
            break
        except ValueError:
            results[route] = "invalid_response"
    pending = [r for r in queries if results.get(r) not in {"already_collected", "collected"}]
    return dict(day=day.isoformat(), month=month, requests=calls, status=results, pending=pending)
