"""Compare observed minima, never an inferred fare class, booking or available seat."""
from dataclasses import dataclass, replace
from datetime import UTC, date, timedelta
from sqlite3 import Connection

from .archive import load
from .source import ROUTES, Fare, Snapshot


@dataclass(frozen=True, order=True)
class Trip:
    origin_airport: str
    destination_airport: str
    outbound: date
    inbound: date
    transfers: int
    return_transfers: int

    def shifted(self, days: int):
        delta = timedelta(days=days)
        return replace(self, outbound=self.outbound + delta, inbound=self.inbound + delta)


def status(snapshot: Snapshot | None) -> str:
    if snapshot is None:
        return "missing"
    if snapshot.incomplete:
        return "incomplete"
    if not snapshot.fares:
        return "empty"
    return "ok"


def minima(snapshot: Snapshot | None) -> dict[Trip, Fare]:
    if not snapshot or snapshot.incomplete or snapshot.route.endswith("-ALL"):
        return {}
    best = {}
    for fare in snapshot.fares:
        if fare.transfers is None or fare.return_transfers is None:
            continue
        key = Trip(fare.origin_airport, fare.destination_airport, fare.departure_at.date(),
                   fare.return_at.date(), fare.transfers, fare.return_transfers)
        if key.inbound <= key.outbound or key.outbound <= snapshot.day:
            continue
        if key not in best or fare.price_minor < best[key].price_minor:
            best[key] = fare
    return best


def _quote(fare: Fare) -> dict:
    return fare.model_dump(mode="json", exclude_none=True)


def _schedule(fare: Fare) -> tuple | None:
    # The source does not identify the return carrier or include fare rules.
    if not fare.airline or not fare.flight_number or fare.transfers is None or fare.return_transfers is None:
        return None
    return (fare.origin_airport, fare.destination_airport, fare.departure_at, fare.return_at,
            fare.transfers, fare.return_transfers, fare.airline, fare.flight_number)


def _schedule_prices(snapshot: Snapshot | None, *, after: date | None = None) -> dict[tuple, Fare]:
    result = {}
    if snapshot and not snapshot.incomplete and not snapshot.route.endswith("-ALL"):
        for fare in snapshot.fares:
            if after is not None and fare.departure_at.date() <= after:
                continue
            key = _schedule(fare)
            if key and (key not in result or fare.price_minor < result[key].price_minor):
                result[key] = fare
    return result


def _travel_window(fare: Fare) -> tuple[int, int | None]:
    # As in web/js/lib/flight-results.js, stay starts at arrival, not at departure.
    interval = fare.return_at.astimezone(UTC) - fare.departure_at.astimezone(UTC)
    minutes = interval // timedelta(minutes=1)
    stay = minutes - fare.duration_to if fare.duration_to else None
    return minutes, stay if stay is not None and stay > 0 else None


def drops(db: Connection, month: str, day: date, min_rubles: int, min_percent: int, *,
          intraday: bool = False, since: date | None = None, min_stay_hours: int = 0) -> dict:
    """Compare two snapshots. Never silently replace a missing day with a different day."""
    if min_rubles < 0 or not 0 <= min_percent <= 100:
        raise ValueError("Порог в рублях от нуля, процент от 0 до 100")
    if min_stay_hours < 0:
        raise ValueError("Время на месте не может быть отрицательным")
    if since is not None and (intraday or since >= day):
        raise ValueError("Для сравнения по датам укажите более ранний день без --intraday")
    if not intraday and day == date.min:
        raise ValueError("Для сравнения нужен предыдущий день")
    earlier_day = day if intraday else (since or day - timedelta(days=1))
    mode = "intraday" if intraday else ("interval" if since else "daily")
    matches, compared, skipped = [], {}, {}
    counts = dict(up=0, down=0, unchanged=0)
    price_matches = unknown_stay = 0
    for route in ROUTES:
        if route.endswith("-ALL"):
            continue
        latest = load(db, month, route, day)
        earlier = load(db, month, route, earlier_day, offset=int(intraday))
        if status(latest) != "ok" or status(earlier) != "ok":
            skipped[route] = dict(previous=status(earlier), current=status(latest))
            continue
        # Both denominators exclude departures that are no longer in scope on the second day.
        current = _schedule_prices(latest, after=day)
        previous = _schedule_prices(earlier, after=day)
        window = dict(start=earlier.received.isoformat(), end=latest.received.isoformat(),
                      previous_schedules=len(previous), current_schedules=len(current),
                      checked=0, up=0, down=0, unchanged=0)
        compared[route] = window
        for key, fare in current.items():
            if key not in previous:
                continue
            before = previous[key]
            if before.received_at >= fare.received_at:
                continue
            window["checked"] += 1
            reduction = before.price_minor - fare.price_minor
            direction = "down" if reduction > 0 else "up" if reduction < 0 else "unchanged"
            window[direction] += 1
            counts[direction] += 1
            if reduction <= 0 or reduction < min_rubles * 100 or reduction * 100 < min_percent * before.price_minor:
                continue
            price_matches += 1
            interval, stay = _travel_window(fare)
            if stay is None:
                unknown_stay += 1
            if min_stay_hours and (stay is None or stay < min_stay_hours * 60):
                continue
            matches.append(dict(route=route, current=_quote(fare), previous=_quote(before),
                                decrease_minor=reduction, between_departures_minutes=interval, stay_minutes=stay))
    checked = sum(counts.values())
    return dict(day=day.isoformat(), previous_day=earlier_day.isoformat(), month=month,
                mode=mode, calendar_days=(day - earlier_day).days, windows=compared, skipped=skipped, **counts,
                min_rubles=min_rubles, min_percent=min_percent, currency="RUB", availability_confirmed=False,
                min_stay_hours=min_stay_hours, price_matches=price_matches, unknown_stay=unknown_stay,
                compared_schedules=checked, status="ok" if checked else "no_comparable_schedules",
                matches=sorted(matches, key=lambda x: -x["decrease_minor"]))


def alternative(best: dict[Trip, Fare], trip: Trip) -> dict | None:
    """Shift both dates by the same amount, keeping both airports and each stop count."""
    base = best[trip].price_minor
    options = []
    for shift in (-3, -2, -1, 1, 2, 3):
        other = best.get(trip.shifted(shift))
        if other and other.price_minor < base:
            options.append((other.price_minor, abs(shift), shift, other))
    if not options:
        return None
    price, _, shift, fare = min(options)
    return dict(shift_days=shift, difference_minor=base - price, quote=_quote(fare))


def _with_nearby_months(db: Connection, snapshot: Snapshot, best: dict[Trip, Fare]) -> dict[Trip, Fare]:
    # Do not lose a Jan 31 -> Feb 1 alternative or mix measurements taken many hours apart.
    first = date.fromisoformat(snapshot.month + "-01")
    dates = (first - timedelta(days=1), first + timedelta(days=31))
    nearby = best.copy()
    for boundary in dates:
        other = load(db, boundary.strftime("%Y-%m"), snapshot.route, snapshot.day)
        if other and abs(snapshot.received - other.received) <= timedelta(hours=1):
            nearby.update(minima(other))
    return nearby


def _prior_median(prices: list[int]) -> int | None:
    # Exclude today. For even samples round up to the nearest kopeck.
    if len(prices) < 5:
        return None
    prices = sorted(prices)
    return (prices[(len(prices) - 1) // 2] + prices[len(prices) // 2] + 1) // 2


def inspect_trip(db: Connection, route: str, day: date, trip: Trip) -> dict:
    if route not in ROUTES or route.endswith("-ALL") or trip.inbound <= trip.outbound:
        raise ValueError("Нужны конкретный маршрут и даты с ночёвкой")
    month = trip.outbound.strftime("%Y-%m")
    snapshot = load(db, month, route, day)
    best = minima(snapshot)
    current = best.get(trip)
    result = dict(route=route, day=day.isoformat(), currency="RUB", availability_confirmed=False,
                  status=status(snapshot))
    if not current:
        if result["status"] == "ok":
            result["status"] = "no_match"
        return result
    history = []
    for offset in range(28, 0, -1):
        previous_day = day - timedelta(days=offset)
        previous = load(db, month, route, previous_day)
        fare = minima(previous).get(trip)
        if fare:
            same = _schedule_prices(previous).get(_schedule(current))
            history.append(dict(day=previous_day.isoformat(), price_minor=fare.price_minor,
                                received_at=fare.received_at.isoformat(),
                                matched_schedule_minor=same.price_minor if same else None))
    median = _prior_median([entry["price_minor"] for entry in history])
    matched = history[-1]["matched_schedule_minor"] if history else None
    return dict(result, current=_quote(current), prior_28_days=history, prior_median_minor=median,
                change_from_median_minor=current.price_minor - median if median is not None else None,
                change_from_last_minor=current.price_minor - history[-1]["price_minor"] if history else None,
                change_from_last_schedule_minor=current.price_minor - matched if matched else None,
                cheaper_dates=alternative(_with_nearby_months(db, snapshot, best), trip))


def report(db: Connection, month: str, day: date) -> dict:
    """A cross-section with one example per route. Never interpret a nearby date as a price drop."""
    coverage = {}
    examples = []
    counts = dict(observations=0, general_rows=0, route_rows=0, excluded=0,
                  direct_short_trips=0, with_cheaper_dates=0,
                  comparable_yesterday=0, down=0, up=0, unchanged=0)
    for route in ROUTES:
        snapshot = load(db, month, route, day)
        coverage[route] = {"status": status(snapshot)}
        if not snapshot:
            continue
        coverage[route].update(received_at=snapshot.received.isoformat(), rows=len(snapshot.fares))
        counts["observations"] += len(snapshot.fares)
        counts["excluded"] += snapshot.excluded
        if status(snapshot) != "ok":
            continue
        if route.endswith("-ALL"):
            counts["general_rows"] += len(snapshot.fares)
            continue
        counts["route_rows"] += len(snapshot.fares)
        best = minima(snapshot)
        nearby = _with_nearby_months(db, snapshot, best)
        yesterday = minima(load(db, month, route, day - timedelta(days=1)))
        options = []
        for trip, current in sorted(best.items()):
            if trip.transfers or trip.return_transfers or (trip.inbound - trip.outbound).days > 7:
                continue
            counts["direct_short_trips"] += 1
            if trip in yesterday:
                counts["comparable_yesterday"] += 1
                delta = current.price_minor - yesterday[trip].price_minor
                counts["down" if delta < 0 else "up" if delta > 0 else "unchanged"] += 1
            other = alternative(nearby, trip)
            if other:
                counts["with_cheaper_dates"] += 1
                options.append(dict(route=route, current=_quote(current), cheaper_dates=other))
        if options:
            examples.append(max(options, key=lambda x: x["cheaper_dates"]["difference_minor"]))
    return dict(day=day.isoformat(), month=month, currency="RUB", availability_confirmed=False,
                counts=counts, coverage=coverage, examples=examples)
