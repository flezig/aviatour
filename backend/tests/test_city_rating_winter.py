import json
from collections import Counter
from copy import deepcopy
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from urllib.parse import urlsplit

import pytest
from fastapi.testclient import TestClient

from app import city_rating as rating
from app.main import create_app

CHECKED = date(2026, 12, 26)
NEW_CITIES = {"BQS": 6.5, "MQF": 6.6, "SCW": 7.0}
RESTORED = {"SVX": 7.0, "GOJ": 6.9, "KUF": 7.2}


def test_dates_and_coverage_across_year_end():
    cities = {c for c, v in rating.season.CITIES.items() if v["country_code"] == "RU"}
    before = CHECKED - timedelta(days=1)
    for code in NEW_CITIES:
        assert rating.report(code, 12, 2026, before)["available"] == 2
    for code in RESTORED:
        assert rating.report(code, 12, 2026, before)["available"] == 3
    with TestClient(create_app(now=lambda: datetime(2026, 12, 26, 12, tzinfo=UTC))) as client:
        dec = client.get("/api/v1/city-rating-index?year=2026").json()
        jan = client.get("/api/v1/city-rating-index?year=2027").json()
        assert Counter(dec[c][11] for c in cities) == {"4": 25, "2": 68, "1": 150}
        assert Counter(jan[c][0] for c in cities) == {"3": 4, "2": 21, "1": 218}
        assert {c for c in cities if jan[c][0] == "3"} == {*NEW_CITIES, "KZN"}
        for code, expected in (NEW_CITIES | RESTORED).items():
            data = client.get(f"/api/v1/city-rating/{code}?month=12&year=2026").json()
            assert dec[code][11] == str(data["available"]) == "4"
            assert data["score"] == expected
            assert len(data["components"][0]["sources"]) == 10
            assert rating.report(code, 12, 2026, date(2026, 12, 27))["score"] == expected
            assert rating.report(code, 12, 2026, date(2026, 12, 28))["score"] is None
            if code not in NEW_CITIES:
                continue
            page = client.get(f"/season/{code}?month=12&year=2026").text
            formatted = f'{data["weekend"]["score"]:.1f}'.replace(".", ",")
            assert formatted + "<small>/10</small>" in page
            assert "Посмотреть время пешком по маршрутам" in page
            data = client.get(f"/api/v1/city-rating/{code}?month=1&year=2027").json()
            assert jan[code][0] == str(data["available"]) == "3"
            assert data["score"] is None
            activity, cost, _, mobility = data["components"]
            assert activity["score"] == mobility["score"] == 10
            assert "26.10.2026" in cost["fact"] and "устарели" in cost["fact"]
            assert "comparison" not in cost and "budget_label" not in cost
            page = client.get(f"/season/{code}?month=1&year=2027").text
            assert cost["fact"] in page and "Сравнить расходы в" not in page
            final = rating.report(code, 1, 2027, date(2027, 1, 31))
            assert final["components"][0]["score"] == 10
            assert rating.report(code, 2, 2027, date(2027, 2, 1))["components"][0]["score"] is None


def test_scheduled_events_require_a_weekend_inside_the_reviewed_dates():
    record = dict(checked="2026-12-26", valid_from="2027-01-03", valid_until="2027-01-10",
                  weekend_dates=["2027-01-02", "2027-01-05", "2027-01-16"])
    assert not rating.applicable(record, 1, 2027, CHECKED)
    record["weekend_dates"].append("2027-01-09")
    assert rating.applicable(record, 1, 2027, CHECKED)
    assert not rating.applicable(record, 1, 2027, date(2027, 1, 10))
    assert not rating.applicable(record, 1, 2028, CHECKED)


@pytest.mark.parametrize("code", NEW_CITIES)
def test_walk_measurements_and_sources(code):
    routes = rating.ROUTES[code]
    assert routes["city_validation"] == dict(city=rating.season.CITIES[code]["city"], city_code=code, points_in_city=7)
    assert date.fromisoformat(routes["valid_until"]) - CHECKED == timedelta(days=routes["review_interval_days"])
    assert len(routes["starts"]) == len(set(routes["selection_urls"])) == 2
    assert len(routes["places"]) == 5
    points = routes["starts"] + routes["places"]
    assert len({point["url"] for point in points}) == 7
    path = urlsplit(routes["url"]).path
    assert path.endswith("/" + ";".join(f"{p['lon']},{p['lat']}" for p in points))
    assert routes["snap_metres"] == [0] * 7
    assert routes["saturday_local_times"] == ["10:00", "15:00"]
    assert routes["time_zone"] == {"BQS": "Asia/Yakutsk", "MQF": "Asia/Yekaterinburg", "SCW": "Europe/Moscow"}[code]
    for i in range(2):
        for j in range(5):
            seconds = routes["walk_seconds"][i][j]
            minutes = routes["walk_minutes"][i][j]
            assert 0 < seconds / 60 <= minutes + 1e-10 <= seconds / 60 + 0.01
            assert minutes <= 30 and routes["walk_metres"][i][j] > 0
    assert rating.mobility(routes, 3, 2027, CHECKED)["score"] is None


@pytest.fixture
def importer(monkeypatch):
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[2] / "scripts"))
    import build_city_rating_prices
    return build_city_rating_prices


def test_price_import_archives_the_whole_week_and_does_not_fill_new_gaps(importer, monkeypatch):
    prior = deepcopy(rating.PRICES["history"][0])
    old = rating.survey_cost("Казань", 2026, 12, CHECKED)
    rows = {importer.ALIASES.get(name, name): rates.copy() for name, rates in prior["cities"].items()}
    rows["Казань"]["hotel"] += 50
    rows["Абакан"] = {"bus": 10}
    current = importer.build_snapshot(prior, {"Абакан"}, rows, "dim2026_9999999", date(2026, 12, 21),
                                      CHECKED, date(2027, 2, 28))
    assert current["history"] == [prior] and prior == rating.PRICES["history"][0]
    monkeypatch.setattr(rating, "PRICE_SNAPSHOTS", rating.price_series(current))
    assert rating.survey_cost("Казань", 2026, 12, CHECKED - timedelta(days=1)) == old
    assert rating.survey_cost("Казань", 2026, 11, CHECKED) == old
    assert rating.survey_cost("Казань", 2027, 1, CHECKED)["comparison_period"] == "21.12.2026"
    assert rating.survey_cost("Казань", 2027, 3, CHECKED) is None
    assert rating.survey_cost("Абакан", 2027, 1, CHECKED)["score"] is None
    second = importer.build_snapshot(current, {"Абакан"}, rows, "dim2026_9999998", date(2026, 12, 28),
                                     date(2026, 12, 30), date(2027, 2, 28))
    assert len(second["history"]) == 2 and all("history" not in s for s in second["history"])


def test_incomplete_or_redated_week_is_rejected(importer):
    prior = rating.PRICES["history"][0]
    rates = {importer.ALIASES.get(name, name): row.copy() for name, row in prior["cities"].items()}
    def build(week_key, observed):
        return importer.build_snapshot(prior, set(), rates, week_key, observed, CHECKED, date(2027, 1, 31))
    with pytest.raises(ValueError, match="год и ключ"):
        build("dim2025_1234", date(2026, 12, 21))
    with pytest.raises(ValueError, match="Ключ недели"):
        build(prior["week_key"], date(2026, 12, 21))
    with pytest.raises(ValueError, match="той же недели"):
        build(prior["week_key"], date(2026, 10, 26))
    del rates["Казань"]["bus"]
    with pytest.raises(ValueError, match="фиксированной группы"):
        build("dim2026_1234", date(2026, 12, 21))


def test_grid_requires_rubles_finite_prices_and_a_complete_unique_week(tmp_path, importer):
    path = tmp_path / "week.json"
    key = "dim2026_123"
    row = dict(dim58273=next(iter(importer.LABELS)), dim30611="рубль", dim57831="Казань", dim2026_123_1="3021,45")
    def read(items, count=None):
        path.write_text(json.dumps({"__count": len(items) if count is None else count, "results": items}))
        return importer.read_rates([path], key)
    assert read([row]) == {"Казань": {"hotel": 3021.45}}
    assert read([{**row, "dim2026_123_1": "…"}]) == {}
    with pytest.raises(ValueError, match="Неполная"):
        read([row], 2)
    with pytest.raises(ValueError, match="Повтор"):
        read([row, row])
    with pytest.raises(ValueError, match="рублях"):
        read([{**row, "dim30611": "тысяча рублей"}])
    with pytest.raises(ValueError, match="ключ недели"):
        read([{**row, "dim2026_123_2": 3}])
    for invalid in ("0", "-1", "abc", "inf", "NaN", "1e500"):
        with pytest.raises(ValueError, match="Некорректная цена"):
            read([{**row, "dim2026_123_1": invalid}])
