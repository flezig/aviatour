"""Synthetic prices only. No live HTTP or credentials, no workstation fixtures."""
from datetime import UTC, date, datetime, timedelta
import json
import sqlite3
import zlib

import httpx
import pytest

from fare_history.__main__ import main
from fare_history.analysis import Trip, drops, inspect_trip, report
from fare_history.archive import archive, available_days, load, save
from fare_history.collect import capture, import_files
from fare_history.replay import benchmark, select
from fare_history.source import PANEL, ROUTES, parameters, parse


NOW = datetime(2025, 1, 15, 11, 0, tzinfo=UTC)
DAY = NOW.date()
MONTH = "2025-01"
ROUTE = "MOW-KZN"
TRIP = Trip("SVO", "KZN", date(2025, 1, 20), date(2025, 1, 22), 0, 0)


def quote(price=500000, start=20, nights=2, **other):
    outbound = date(2025, 1, start)
    inbound = outbound + timedelta(days=nights)
    return dict(origin_city_code="MOW", city_code="KZN", origin_airport="SVO", destination_airport="KZN",
                departure_at=f"{outbound}T09:00:00+03:00", return_at=f"{inbound}T20:00:00+03:00",
                transfers=0, return_transfers=0, airline="DP", flight_number="101",
                price_minor=price, source="LIVE", currency="RUB", availability=None,
                partner_url="secret-never-persist", id="price-dependent", trip_rating={"score": 80}) | other


def response(*fares, at=NOW, **other):
    return json.dumps(dict(received_at=at.isoformat(), incomplete=False, longer={"url": "secret-hint"},
                           offers=[{"received_at": at.isoformat()} | f for f in fares]) | other).encode()


def record(db, *fares, route=ROUTE, at=NOW, **other):
    return save(db, parse(route, MONTH, response(*fares, at=at, **other), now=at))


@pytest.fixture
def path(tmp_path):
    return tmp_path / "nested" / "test.sqlite3"


@pytest.mark.parametrize("changes", [
    {"currency": "USD"}, {"source": "MOCK"}, {"price_minor": 0}, {"price_minor": True},
    {"price_minor": 3.14}, {"origin_city_code": "LED"}, {"origin_airport": "LED"},
    {"destination_airport": "LED"}, {"city_code": "LED"}, {"transfers": -1},
    {"return_at": "2025-01-01T22:00:00Z"}, {"departure_at": "2024-12-29T22:00:00Z"},
    {"departure_at": "2025-01-20T08:30:00"}, {"received_at": "2025-01-15T11:00:01Z"},
    {"received_at": "2025-01-14T11:00:00Z"}, {"availability": "maybe"},
])
def test_bad_row_invalidates_response_without_disclosing_fields(changes):
    with pytest.raises(ValueError) as error:
        parse(ROUTE, MONTH, response(quote(), quote(**changes)), now=NOW)
    assert "secret" not in str(error.value)


def test_filter_at_observation_time_and_moscow_day():
    at = NOW.replace(hour=21, minute=5)
    valid = quote()
    raw = response(valid, valid | {"id": "different"}, quote(start=12),
                   quote(expires_at=at.isoformat(), start=25), quote(availability="unavailable", start=21), at=at)
    data = parse(ROUTE, MONTH, raw, now=at + timedelta(days=40))
    assert data.day == date(2025, 1, 16)
    assert data.excluded == 4 and len(data.fares) == 1
    assert data.fares[0].availability is None
    with pytest.raises(ValueError):
        parse(ROUTE, MONTH, raw, now=NOW)
    # A cached quote from 23:55 Moscow cannot count toward day two.
    mixed = parse(ROUTE, MONTH, response(quote(received_at="2025-01-15T20:55:00Z"), at=at), now=at)
    assert mixed.incomplete


def test_import_is_atomic_order_independent_and_private(tmp_path, path):
    f = tmp_path / "MOW-KZN.json"
    g = tmp_path / "LED-KZN.json"
    f.write_bytes(response(quote(), quote(start=23)))
    g.write_bytes(response(quote()))
    with pytest.raises(ValueError):
        import_files(path, MONTH, [f, g])
    assert import_files(path, MONTH, [f])["rows_added"] == 2
    f.write_bytes(response(quote(start=23), quote(id="other", partner_url="changed")))
    assert import_files(path, MONTH, [f])["repeated"] == 1
    f.write_bytes(response(quote(123)))
    with pytest.raises(ValueError):
        import_files(path, MONTH, [f])
    with archive(path) as db:
        assert db.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        payload = zlib.decompress(db.execute("SELECT fares FROM snapshots").fetchone()[0])
        assert all(text not in payload for text in (b"secret", b"partner_url", b"price-dependent", b"trip_rating"))
        assert len(load(db, MONTH, ROUTE, DAY).fares) == 2
        with pytest.raises(sqlite3.OperationalError):
            db.execute("DELETE FROM snapshots")
    assert path.stat().st_mode & 0o077 == 0


def test_reject_foreign_database_and_missing_reader(tmp_path):
    path = tmp_path / "other.sqlite3"
    with pytest.raises(sqlite3.OperationalError), archive(path):
        pass
    assert not path.exists()
    db = sqlite3.connect(path)
    db.execute("CREATE TABLE unrelated(a INTEGER)")
    db.close()
    with pytest.raises(ValueError), archive(path, write=True):
        pass


def test_original_snapshot_without_duration_reimports_without_rewriting_history(path):
    with archive(path, write=True) as db:
        record(db, quote(duration_to=95))
        current = db.execute("SELECT fares FROM snapshots").fetchone()[0]
        with pytest.raises(ValueError):
            record(db, quote(duration_to=96))
        old_fields = json.loads(zlib.decompress(current))
        del old_fields[0]["duration_to"]
        old = zlib.compress(json.dumps(old_fields, separators=(",", ":")).encode())
        db.execute("UPDATE snapshots SET fares=?", (old,))
        assert not record(db, quote(duration_to=95))
        assert load(db, MONTH, ROUTE, DAY).fares[0].duration_to is None
        assert db.execute("SELECT fares FROM snapshots").fetchone()[0] == old
        with pytest.raises(ValueError):
            record(db, quote(600000, duration_to=95))


def test_newest_response_wins_even_if_empty_or_incomplete(path):
    with archive(path, write=True) as db:
        record(db, quote(), at=NOW, incomplete=True)
        record(db, quote(30000), at=NOW - timedelta(minutes=5))
        assert inspect_trip(db, ROUTE, DAY, TRIP)["status"] == "incomplete"
        record(db, at=NOW + timedelta(minutes=5))
        assert inspect_trip(db, ROUTE, DAY, TRIP)["status"] == "empty"
        assert inspect_trip(db, ROUTE, DAY + timedelta(days=1), TRIP)["status"] == "missing"
        assert available_days(db, MONTH, DAY) == [DAY]
        assert report(db, MONTH, DAY)["counts"]["direct_short_trips"] == 0


def test_adjacent_dates_fix_airports_nights_and_stops_and_ignore_general_search(path):
    with archive(path, write=True) as db:
        record(db, quote(10000), route="MOW-ALL")
        record(db, quote(520000), quote(500000), quote(350000, 17), quote(350000, 22),
               quote(10000, 21, origin_airport="VKO"), quote(10000, 21, nights=3),
               quote(10000, 21, transfers=1), quote(10000, 21, return_transfers=1),
               quote(10000, 21, return_transfers=None), quote(10000, 24))
        result = inspect_trip(db, ROUTE, DAY, TRIP)
        assert result["current"]["price_minor"] == 500000
        assert result["prior_28_days"] == []
        assert result["change_from_last_minor"] is None
        assert result["cheaper_dates"]["shift_days"] == 2
        assert result["cheaper_dates"]["difference_minor"] == 150000
        assert result["availability_confirmed"] is False
        assert report(db, MONTH, DAY)["counts"]["general_rows"] == 1
        assert inspect_trip(db, ROUTE, DAY, TRIP.shifted(3))["status"] == "no_match"
        with pytest.raises(ValueError):
            inspect_trip(db, "MOW-ALL", DAY, TRIP)


def test_past_only_history_latest_each_day_and_no_fill(path):
    with archive(path, write=True) as db:
        record(db, quote(10), at=NOW + timedelta(days=1))
        record(db, quote(20), at=NOW - timedelta(days=29))
        record(db, quote(30), at=NOW - timedelta(days=3), warnings=["not complete"])
        for offset, price in ((28, 500001), (14, 600000), (7, 400000), (2, 500000)):
            record(db, quote(price), at=NOW - timedelta(days=offset))
        record(db, quote(399999), at=NOW)
        first = inspect_trip(db, ROUTE, DAY, TRIP)
        assert first["prior_median_minor"] is None
        assert first["change_from_last_minor"] == -100001
        assert report(db, MONTH, DAY)["counts"]["comparable_yesterday"] == 0
        record(db, quote(700000), at=NOW - timedelta(days=1))
        record(db, quote(1), at=NOW - timedelta(days=1, hours=2))
        result = inspect_trip(db, ROUTE, DAY, TRIP)
        assert [x["price_minor"] for x in result["prior_28_days"]] == [500001, 600000, 400000, 500000, 700000]
        assert result["prior_median_minor"] == 500001
        assert result["change_from_median_minor"] == -100002
        assert result["change_from_last_schedule_minor"] == -300001
        assert report(db, MONTH, DAY)["counts"]["down"] == 1


@pytest.mark.parametrize("changed", [
    {"airline": "SU"}, {"flight_number": "102"}, {"return_at": "2025-01-22T21:00:00+03:00"},
    {"departure_at": "2025-01-20T08:00:00+03:00"}, {"flight_number": None}, {"return_transfers": 1},
    {"origin_airport": "VKO"}, {"transfers": 1},
])
def test_do_not_call_a_different_schedule_a_price_drop(path, changed):
    with archive(path, write=True) as db:
        record(db, quote(600000), at=NOW - timedelta(days=1))
        record(db, quote(400000, **changed))
        result = drops(db, MONTH, DAY, 0, 0)
        assert result["status"] == "no_comparable_schedules"
        assert result["matches"] == []
        inspected = inspect_trip(db, ROUTE, DAY, TRIP)
        if inspected["status"] == "ok":
            assert inspected["change_from_last_minor"] == -200000
            assert inspected["change_from_last_schedule_minor"] is None


def test_thresholds_use_exact_money_and_consecutive_days(path):
    with archive(path, write=True) as db:
        record(db, quote(500000), quote(450000, flight_number="202"), at=NOW - timedelta(days=1))
        record(db, quote(400000, id="new"), quote(410000))
        for rubles, percent, expected in ((1000, 20, 1), (1001, 0, 0), (0, 21, 0)):
            result = drops(db, MONTH, DAY, rubles, percent)
            assert result["compared_schedules"] == 1
            assert len(result["matches"]) == expected
        check = inspect_trip(db, ROUTE, DAY, TRIP)
        assert check["change_from_last_schedule_minor"] == -100000
        assert check["change_from_last_minor"] == -50000
        assert drops(db, MONTH, DAY + timedelta(days=1), 0, 0)["matches"] == []
        with pytest.raises(ValueError):
            drops(db, MONTH, DAY, 0, -1)


def test_no_interpolated_declines_after_a_gap_or_partial_day(path):
    with archive(path, write=True) as db:
        record(db, quote(600000), at=NOW - timedelta(days=2))
        record(db, quote(500000))
        assert not drops(db, MONTH, DAY, 0, 0)["matches"]
        record(db, quote(700000), at=NOW - timedelta(days=1), incomplete=True)
        assert not drops(db, MONTH, DAY, 0, 0)["matches"]


def test_explicit_interval_does_not_change_the_strict_daily_result(path):
    start = DAY - timedelta(days=2)
    with archive(path, write=True) as db:
        record(db, quote(500000), quote(600000, 21), quote(400000, 22), quote(700000, 23),
               quote(800000, 14), at=NOW - timedelta(days=2))
        record(db, quote(400000), quote(650000, 21), quote(400000, 22), quote(300000, 25))
        daily = drops(db, MONTH, DAY, 0, 0)
        assert daily["status"] == "no_comparable_schedules" and daily["calendar_days"] == 1
        assert daily["skipped"][ROUTE] == dict(previous="missing", current="ok")
        pair = drops(db, MONTH, DAY, 1000, 20, since=start)
        assert pair["mode"] == "interval" and pair["calendar_days"] == 2
        assert pair["previous_day"] == start.isoformat()
        assert len(pair["matches"]) == 1 and pair["matches"][0]["decrease_minor"] == 100000
        window = pair["windows"][ROUTE]
        assert window["previous_schedules"] == window["current_schedules"] == 4
        assert window["checked"] == pair["compared_schedules"] == 3
        assert all(pair[k] == window[k] == 1 for k in ("unchanged", "up", "down"))
        assert len(pair["skipped"]) == 29
        # A partial intervening day must not influence the endpoints or silently replace one.
        record(db, quote(900000), at=NOW - timedelta(days=1), incomplete=True)
        assert drops(db, MONTH, DAY, 1000, 20, since=start) == pair
        assert drops(db, MONTH, DAY, 0, 0)["skipped"][ROUTE]["previous"] == "incomplete"
        assert not drops(db, MONTH, DAY, 0, 0, since=start - timedelta(days=1))["matches"]


def test_interval_requires_a_distinct_earlier_date_and_is_not_intraday(path, capsys):
    with archive(path, write=True) as db:
        record(db, quote(), at=NOW)
        for since in (DAY, DAY + timedelta(days=1)):
            with pytest.raises(ValueError):
                drops(db, MONTH, DAY, 0, 0, since=since)
        with pytest.raises(ValueError):
            drops(db, MONTH, DAY, 0, 0, intraday=True, since=DAY - timedelta(days=1))
    args = ["--db", str(path), "drops", "--month", MONTH, "--day", str(DAY), "--since", "2025-01-13"]
    assert main(args) == 0
    data = json.loads(capsys.readouterr().out)
    assert data["mode"] == "interval" and data["status"] == "no_comparable_schedules"
    with pytest.raises(SystemExit) as exc:
        main([*args, "--intraday"])
    assert exc.value.code == 2


def test_stay_counts_from_arrival_including_timezone_and_excludes_unknown_duration(path):
    with archive(path, write=True) as db:
        # 09:00 Moscow -> 13:00 Ufa next day is 26 hours between departures.
        fields = dict(city_code="UFA", destination_airport="UFA", return_at="2025-01-21T13:00:00+05:00")
        for day, price in ((NOW - timedelta(days=1), 600000), (NOW, 400000)):
            fares = [quote(price, **fields, flight_number=str(i), duration_to=duration)
                     for i, duration in enumerate((120, 121, None, 0, 1560))]
            record(db, *fares, at=day, route="MOW-UFA")
        all_fares = drops(db, MONTH, DAY, 1000, 10)
        assert len(all_fares["matches"]) == 5
        assert all_fares["unknown_stay"] == 3
        filtered = drops(db, MONTH, DAY, 1000, 10, min_stay_hours=24)
        assert filtered["compared_schedules"] == filtered["price_matches"] == filtered["down"] == 5
        assert len(filtered["matches"]) == 1
        assert filtered["matches"][0]["between_departures_minutes"] == 26 * 60
        assert filtered["matches"][0]["stay_minutes"] == 24 * 60
        with pytest.raises(ValueError):
            drops(db, MONTH, DAY, 0, 0, min_stay_hours=-1)


def test_capture_resumes_and_stops_at_rate_limit(path):
    assert len(set(ROUTES)) == 33
    assert parameters("LED-MOW", MONTH) == {
        "from": "LED", "fc": "LED", "to": "SVO", "tc": "MOW", "month": MONTH, "weekend": "0",
    }
    requests, pauses = [], []

    def serve(request):
        assert request.url.host == "aviatour.vercel.app"
        assert request.url.path == "/api/v1/search/web"
        requests.append(dict(request.url.params))
        if len(requests) == 1:
            return httpx.Response(200, content=response(quote()))
        return httpx.Response(429, text="raw provider message")

    with httpx.Client(transport=httpx.MockTransport(serve)) as client:
        routes = [ROUTE, ROUTE, "MOW-LED", "SVX-ALL"]
        result = capture(path, MONTH, routes, client, clock=lambda: NOW, pause=pauses.append)
        assert result["requests"] == 2 and result["status"]["MOW-LED"] == "http_429"
        assert result["pending"] == ["MOW-LED", "SVX-ALL"] and pauses == [7.5]
        assert "raw provider" not in str(result)
        assert requests[0] == {"from": "SVO", "fc": "MOW", "to": "KZN", "tc": "KZN",
                               "month": MONTH, "weekend": "0"}
        resume = capture(path, MONTH, [ROUTE], client, clock=lambda: NOW)
        assert resume["requests"] == 0 and not resume["pending"]
        with pytest.raises(ValueError):
            capture(path, MONTH, ["MOW-ALL", "bad"], client, clock=lambda: NOW)
        assert len(requests) == 2


@pytest.mark.parametrize("body,expected", [
    (response(quote(), at=NOW - timedelta(hours=2)), "stale"),
    (response(quote(), at=NOW - timedelta(days=1)), "stale"),
    (response(quote(), incomplete=True), "incomplete"),
    (b"secret no json", "invalid_response"),
])
def test_bad_capture_never_fakes_a_fresh_price(path, body, expected):
    transport = httpx.MockTransport(lambda request: httpx.Response(200, content=body))
    with httpx.Client(transport=transport) as client:
        result = capture(path, MONTH, [ROUTE], client, clock=lambda: NOW)
        assert result["pending"] == [ROUTE] and result["status"][ROUTE] == expected
    with archive(path) as db:
        assert inspect_trip(db, ROUTE, DAY, TRIP)["status"] in {"missing", "incomplete"}


def test_cli_outputs_json_and_fails_if_reader_missing(path, capsys):
    with archive(path, write=True) as db:
        record(db, quote(), quote(300000, 21))
    args = ["--db", str(path)]
    assert main(args + ["trip", "svo", "kzn", "2025-01-20", "2025-01-22", "--day", str(DAY)]) == 0
    assert json.loads(capsys.readouterr().out)["cheaper_dates"]["difference_minor"] == 200000
    with pytest.raises(SystemExit) as exc:
        main(["--db", str(path.with_name("absent")), "report", "--month", MONTH, "--day", str(DAY)])
    assert exc.value.code == 2


def panel(db, at, hot="KZN"):
    general = [quote(210000 + i * 10000, city_code=city, destination_airport=city)
               for i, city in enumerate(("KZN", "LED", "AER", "KGD"))]
    record(db, *general, route="MOW-ALL", at=at)
    for city in PANEL["MOW"]:
        rows = [quote(200000 if i == 0 and city == hot else 500000, start=17 + i,
                      city_code=city, destination_airport=city) for i in range(8)]
        record(db, *rows, at=at, route="MOW-" + city)


def test_reference_prices_do_not_leak_into_selection_or_previous_days(path):
    with archive(path, write=True) as db:
        panel(db, NOW)
        general = load(db, MONTH, "MOW-ALL", DAY)
        original = benchmark(db, MONTH, DAY)
        assert original["capacity"] == 1
        case = original["cases"][0]
        assert case["expected"] == ["KZN"]
        assert case["selected"] == select(list(general.fares), DAY)
        assert case["selected"]["simple"] == ["KZN", "LED", "AER"]
        assert all(len(ids) <= 3 and len(set(ids)) == len(ids) for ids in case["selected"].values())
        panel(db, NOW + timedelta(days=1), hot="KGD")
        assert original == benchmark(db, MONTH, DAY)
        next_case = benchmark(db, MONTH, DAY + timedelta(days=1))["cases"][1]
        assert next_case["expected"] == ["KGD"]
        assert next_case["selected"] == case["selected"]
        record(db, quote(), incomplete=True, at=NOW + timedelta(minutes=5))
        assert not benchmark(db, MONTH, DAY)["cases"]


def test_late_refresh_does_not_rewrite_the_earlier_round(path):
    with archive(path, write=True) as db:
        panel(db, NOW)
        original = benchmark(db, MONTH, DAY)
        record(db, quote(), at=NOW + timedelta(minutes=61))
        assert benchmark(db, MONTH, DAY) == original
        record(db, quote(), route="MOW-ALL", at=NOW + timedelta(hours=2))
        data = benchmark(db, MONTH, DAY)
        assert not data["cases"]
        assert data["skipped"][0]["problems"]["window"] == "over_one_hour"


def test_benchmark_separates_new_days_from_the_original_sample(path):
    tomorrow = DAY + timedelta(days=1)
    with archive(path, write=True) as db:
        panel(db, NOW)
        panel(db, NOW + timedelta(days=1), hot="KGD")
        joint = benchmark(db, MONTH, tomorrow)
        new = benchmark(db, MONTH, tomorrow, since=tomorrow)
        assert new["cases"] == joint["cases"][1:]
        assert new["cases"][0]["expected"] == ["KGD"]
        assert new["capacity"] == 1 and joint["capacity"] == 2
        assert all(row["day"] == str(tomorrow) for row in new["skipped"])
        assert new["totals"]["simple"]["hits"] == 0 and joint["totals"]["simple"]["hits"] == 1
        with pytest.raises(ValueError):
            benchmark(db, MONTH, DAY, since=tomorrow)


def test_smaller_budget_keeps_the_same_order_and_caps_the_target(path):
    with archive(path, write=True) as db:
        panel(db, NOW)
        record(db, *[quote(200000 if n == 0 else 500000, start=17 + n, city_code="LED",
                           destination_airport="LED") for n in range(8)],
               route="MOW-LED", at=NOW + timedelta(minutes=5))
        full = benchmark(db, MONTH, DAY)
        one = benchmark(db, MONTH, DAY, limit=1)
        assert full["capacity"] == 2 and one["capacity"] == one["checks_limit"] == 1
        for rule, chosen in full["cases"][0]["selected"].items():
            assert one["cases"][0]["selected"][rule] == chosen[:1]
            assert one["totals"][rule]["checks"] == min(len(chosen), 1)
        for invalid in (0, 4):
            with pytest.raises(ValueError):
                benchmark(db, MONTH, DAY, limit=invalid)


def test_explicit_refresh_separate_from_daily_history(path):
    with archive(path, write=True) as db:
        record(db, quote(400000), quote(500000, 21), quote(600000, 22))
    later = NOW + timedelta(hours=3)
    body = response(quote(500000), quote(400000, 21), quote(600000, 22), at=later)
    with httpx.Client(transport=httpx.MockTransport(lambda req: httpx.Response(200, content=body))) as client:
        with pytest.raises(ValueError):
            capture(path, MONTH, [ROUTE, "LED-MOW"], client, refresh=True, clock=lambda: later)
        assert capture(path, MONTH, [ROUTE], client, refresh=True, clock=lambda: NOW)["requests"] == 0
        assert capture(path, MONTH, [ROUTE], client, refresh=True, clock=lambda: later)["requests"] == 1
        assert capture(path, MONTH, [ROUTE], client, clock=lambda: later)["requests"] == 0
    with archive(path) as db:
        assert not drops(db, MONTH, DAY, 0, 0)["matches"]
        data = drops(db, MONTH, DAY, 0, 0, intraday=True)
        assert data["up"] == data["down"] == data["unchanged"] == 1
        assert data["matches"][0]["decrease_minor"] == 100000
        assert inspect_trip(db, ROUTE, DAY, TRIP)["prior_28_days"] == []


def test_adjacent_month_uses_local_dates_and_a_close_measurement(path):
    trip = Trip("SVO", "KZN", date(2025, 1, 31), date(2025, 2, 2), 0, 0)
    # Both UTC timestamps lie on the previous day, so canonical airport time matters.
    next_month = quote(350000, departure_at="2025-01-31T22:00:00Z", return_at="2025-02-02T22:00:00Z")
    with archive(path, write=True) as db:
        record(db, quote(500000, start=31))
        for minutes, expected in ((10, True), (65, False)):
            stamp = NOW + timedelta(minutes=minutes)
            save(db, parse(ROUTE, "2025-02", response(next_month, at=stamp), now=stamp))
            result = inspect_trip(db, ROUTE, DAY, trip)
            assert bool(result["cheaper_dates"]) is expected
            if expected:
                assert result["cheaper_dates"]["shift_days"] == 1
            counts = report(db, MONTH, DAY)["counts"]
            assert counts["direct_short_trips"] == 1 and counts["with_cheaper_dates"] == int(expected)
