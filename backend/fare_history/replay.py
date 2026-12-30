"""Replay frozen selectors on actual general searches. No training, network or model calls."""
from collections import defaultdict
from datetime import date, timedelta
from sqlite3 import Connection
from statistics import median

from app import showcase

from .analysis import status
from .archive import available_days, load
from .source import PANEL, Fare


LIMIT = 3
# The solo, notes and swarm experiments all retained their starting formula.
FORMULAS = {"simple": ("solo", "notes", "swarm"), "relay": ("relay",)}
RULES = ("site", "filled", *FORMULAS)


def _eligible(fare: Fare, day: date) -> bool:
    return showcase.row_trip(fare) and 1 <= (fare.departure_at.date() - day).days <= showcase.HOT_DAYS


def select(general: list[Fare], day: date) -> dict[str, list[str]]:
    """Only the general sample is visible to the selectors, never the detailed searches."""
    site = [f.city_code for f in showcase.hot_candidates(general, day, limit=LIMIT)]
    cheap = [f.city_code for f in showcase.one_per_city(f for f in general if _eligible(f, day))]
    groups, cities = defaultdict(list), defaultdict(list)
    for fare in showcase.cheapest_per_dates(f for f in general if showcase.row_trip(f)):
        groups[showcase.usual_key(fare)].append(fare)
        cities[fare.city_code].append(fare.price_minor)
    scores = {name: {} for name in FORMULAS}
    for (city, _, _), fares in groups.items():
        valid = [f.price_minor for f in fares if _eligible(f, day)]
        if not valid:
            continue
        low = min(valid)
        prices = sorted(f.price_minor for f in fares)
        n = len(prices)

        def relative(reference):
            return -showcase.price_level(low, showcase.js_round(reference))[1]

        base = 10 * relative(median(prices))
        upper = prices[(3 * n - 1) // 4]
        repeat = min(8, sum(p <= low * 1.05 for p in valid) - 1)
        relay = (base + 3 * relative(upper) - 2 * relative(median(cities[city]))
                 - 2 * relative(prices[0]) + 2 * min(16, n) + repeat)
        for name, score in (("simple", base), ("relay", relay)):
            key = (-score, low, city)
            scores[name][city] = min(key, scores[name].get(city, key))
    return dict(site=site, filled=list(dict.fromkeys(site + cheap))[:LIMIT],
                **{name: sorted(values, key=values.get)[:LIMIT] for name, values in scores.items()})


def benchmark(db: Connection, month: str, until: date, *, since: date | None = None, limit: int = LIMIT) -> dict:
    if since is not None and since > until:
        raise ValueError("Начало проверки позже её окончания")
    if not 1 <= limit <= LIMIT:
        raise ValueError(f"Допустимо от 1 до {LIMIT} проверок на город")
    totals = {name: dict(hits=0, checks=0) for name in RULES}
    capacity = 0
    cases, skipped = [], []
    for day in available_days(db, month, until):
        if since is not None and day < since:
            continue
        for origin, cities in PANEL.items():
            # A later single-route refresh should not replace the original comparison sample.
            general_sample = load(db, month, f"{origin}-ALL", day)
            cutoff = general_sample.received + timedelta(hours=1) if general_sample else None
            samples = {"ALL": general_sample}
            samples.update({city: load(db, month, f"{origin}-{city}", day, until=cutoff) for city in cities})
            problems = {city: status(s) for city, s in samples.items() if status(s) != "ok"}
            if not problems:
                stamps = [s.received for s in samples.values()]
                if max(stamps) - min(stamps) > timedelta(hours=1):
                    problems["window"] = "over_one_hour"
            if problems:
                skipped.append(dict(origin=origin, day=day.isoformat(), problems=problems))
                continue
            general = [fare for fare in samples["ALL"].fares if fare.city_code in cities]
            predictions = {name: choices[:limit] for name, choices in select(general, day).items()}
            # Detailed responses only define the comparison set after selection.
            reference = [fare for city in cities for fare in samples[city].fares]
            hot = showcase.hot_tickets(reference, showcase.usual_prices(reference), day)
            visible = {f.city_code for f in general if _eligible(f, day)}
            expected = visible.intersection(f.city_code for f in hot)
            if not visible:
                skipped.append(dict(origin=origin, day=day.isoformat(), problems={"ALL": "no_candidates"}))
                continue
            capacity += min(limit, len(expected))
            for name, selected in predictions.items():
                totals[name]["hits"] += len(expected.intersection(selected))
                totals[name]["checks"] += len(selected)
            cases.append(dict(origin=origin, day=day.isoformat(), candidates=len(visible),
                              window_start=min(stamps).isoformat(), window_end=max(stamps).isoformat(),
                              expected=sorted(expected), selected=predictions))
    return dict(month=month, since=since.isoformat() if since else None, through=until.isoformat(),
                checks_limit=limit, formulas=FORMULAS,
                capacity=capacity, totals=totals, cases=cases, skipped=skipped)
