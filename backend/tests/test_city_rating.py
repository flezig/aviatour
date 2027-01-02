from copy import deepcopy
from datetime import UTC, date, datetime

import pytest
from fastapi.testclient import TestClient

from app import city_rating as rating
from app.main import create_app

TODAY = date(2026, 11, 18)


def test_real_components_explicit_gaps_and_time_limits():
    november = rating.report("KZN", 11, None, TODAY)
    activities, costs, climate, routes = november["components"]
    assert [c["weight"] for c in november["components"]] == [35, 25, 25, 15]
    assert november["available"] == 4 and november["score"] == 7.4
    assert activities["score"] == 10 and len(activities["sources"]) == 10
    assert climate["score"] == 5.2 and "45,3 мм" in climate["detail"]
    assert routes["score"] == 10 and "20" in routes["detail"]
    assert costs["score"] == 4.3 and "184 ₽" in costs["trip_detail"]
    assert len(costs["comparison"]) == 42 and not costs["missing"]
    assert "8 034,98 ₽" in costs["detail"] and "7 286,28 ₽" in costs["detail"]
    december = rating.report("KZN", 12, 2026, TODAY)
    assert december["score"] == 7.0 and "10 784 ₽" in december["components"][1]["trip_detail"]
    assert rating.survey_cost("Казань", 2026, 11, date(2027, 1, 1)) is None
    assert rating.survey_cost("Казань", 2026, 12, date(2027, 1, 1))["comparison_period"] == "21.12.2026"
    assert rating.survey_cost("Казань", 2027, 2, date(2027, 3, 1)) is None
    assert rating.survey_cost("Казань", 2026, 8, TODAY) is None
    january = rating.report("KZN", 1, None, TODAY)
    assert january["year"] == 2027 and january["available"] == 3
    assert "46 ₽" not in january["components"][1]["detail"]
    assert any("тариф" in m for m in january["components"][1]["missing"])
    assert rating.report("KZN", 6, 2027, TODAY)["available"] == 1
    assert rating.report("KZN", 11, 2027, TODAY)["available"] == 1


@pytest.mark.parametrize("code", ["KZN", "LED"])
def test_december_rating_expires_after_the_last_confirmed_weekend(code):
    sunday = rating.report(code, 12, 2026, date(2026, 12, 27))
    monday = rating.report(code, 12, 2026, date(2026, 12, 28))
    assert sunday["available"] == 4 and sunday["score"] is not None
    assert monday["available"] == 3 and monday["score"] is None
    assert monday["components"][0]["key"] == "activities"
    assert monday["components"][0]["score"] is None


def test_basket_uses_medians_and_requires_all_samples(monkeypatch):
    city = deepcopy(rating.EVIDENCE["KZN"])
    monkeypatch.delitem(rating.SURVEY_CITIES, "KZN")
    # Test fixture only. All amounts include fees and are in the fare currency.
    city["baskets"] = {"2026-11": {
        "hotel_weekends": {str(w): {str(i): 816 for i in range(10)} for w in range(3)},
        "meal_prices": {str(i): 250 for i in range(5)},
        "cohort_baskets": {str(i): 2000 for i in range(20)},
        "currency": "₽", "as_of": TODAY.isoformat(), "valid_until": "2026-11-30",
        "sources": [{"label": "Test sample", "url": "https://example.test"}],
    }}
    monkeypatch.setitem(rating.EVIDENCE, "KZN", city)
    complete = rating.report("KZN", 11, 2026, TODAY)
    assert complete["available"] == 4 and complete["score"] == 7.5
    assert complete["components"][1]["score"] == 5
    city["baskets"]["2026-11"]["cohort_baskets"] = {"one": 2000}
    assert rating.report("KZN", 11, 2026, TODAY)["score"] is None


def test_activity_deduplication_and_unknown_transport_are_not_zero():
    observations = rating.EVIDENCE["KZN"]["activities"]
    counts, _ = rating.activity_observations([observations[0]] * 10, 11, 2026, TODAY)
    assert sum(counts.values()) == 1
    routes = deepcopy(rating.ROUTES["KZN"])
    routes["walk_minutes"][0][0] = 50
    part = rating.mobility(routes, 11, 2026, TODAY)
    assert part["score"] is None and "2 из 20" in part["missing"][0]
    routes["transit_minutes"] = {t: [[45] * 5, [45] * 5] for t in routes["saturday_local_times"]}
    assert rating.mobility(routes, 11, 2026, TODAY)["score"] == 9


@pytest.mark.parametrize(("status", "alerts", "allowed"), [
    ("published", [], True), ("warning", ["avoid_all_travel_to_parts"], True),
    ("unavailable", [], False), ("review", [], False),
    ("warning", ["avoid_all_travel_to_whole_country"], False),
])
@pytest.mark.anyio
async def test_foreign_advisory_applies_to_complete_ratings(status, alerts, allowed):
    class Insights:
        async def safety(self, guide):
            return {"status": status, "alerts": alerts}
    data = await rating.check_advice({"code": "IST", "score": 7.2, "notice": None}, Insights())
    assert (data["score"] is not None) is allowed
    assert bool(data["notice"]) is (status != "published")


def test_api_directory_and_fallback_match():
    with TestClient(create_app(now=lambda: datetime(2026, 11, 18, tzinfo=UTC))) as client:
        index = client.get("/api/v1/city-rating-index").json()
        assert len(index) == len(rating.season.CITIES)
        assert index["KZN"][0] == "3" and index["KZN"][5] == "1"
        response = client.get("/api/v1/city-rating/KZN?month=11")
        assert response.status_code == 200 and response.json()["available"] == 4
        assert client.get("/api/v1/city-rating/БНГ?month=6").json()["available"] == 1
        assert client.get("/api/v1/city-rating/QQ0?month=6").status_code == 404
        assert client.get("/api/v1/city-rating/KZN?month=13").status_code == 422
        page = client.get("/season/KZN?month=11&year=2026&from=SVO&fc=MOW").text
        assert 'id="city-rating"' in page and "184 ₽" in page and "Сравнить расходы в 42 городах" in page
        assert "<p>Казань</p>" in page and '<time datetime="2026-11">Ноябрь 2026</time>' in page
        assert "Номера на 20–22 ноября 2026 года" in page
        assert 'data-rating-city="KZN"' in client.get("/season/?q=Казань&month=11").text
        assert page.count('src="/photos/KZN.jpg"') == 1
        assert page.count('class="rating-scale"') == 5
        for component in response.json()["weekend"]["components"]:
            if component["score"] is None:
                continue
            assert f'<rect width="{round(component["score"] * 10)}%"' in page
        january = client.get("/season/KZN?month=1&year=2027").text
        assert january.count('class="rating-scale is-missing"') == 5
        assert january.count('class="rating-scale"') == 4


def test_missing_photo_and_zero_score_do_not_look_like_missing_scores():
    data = rating.report("KZN", 1, 2027, TODAY)
    next(c for c in data["components"] if c["key"] == "climate")["score"] = 0.0
    html = rating.report_html(data, TODAY, None, None, photo=False)
    assert '<img' not in html and '<rect width="0%"' in html
    assert html.count('class="rating-scale is-missing"') == 1


def test_petersburg_and_kazan_pilot_comparison():
    with TestClient(create_app(now=lambda: datetime(2026, 11, 18, tzinfo=UTC))) as client:
        for month, score in [(11, 7.7), (12, 7.5)]:
            report = client.get(f"/api/v1/city-rating/LED?month={month}&year=2026").json()
            assert (report["available"], report["score"]) == (4, score)
            assert report["components"][1]["score"] == 4.9
            assert report["components"][3]["score"] == 10
            assert "3,6–25,1 мин" in report["components"][3]["detail"]
        page = client.get("/season/LED?month=11&year=2026").text
        assert 'id="city-weekend-comparison"' in page and "Спас на Крови" in page
        assert all(s in page for s in ("7,7/10", "7,5/10", "7,4/10", "7,0/10"))
        assert 'id="city-weekend-comparison"' not in client.get("/season/LED?month=11&year=2027").text


@pytest.mark.parametrize(("month", "score"), [(11, 6.8), (12, 6.5)])
def test_moscow_weekends_with_scheduled_bus(month, score):
    report = rating.report("MOW", month, 2026, TODAY)
    assert (report["available"], report["score"]) == (4, score)
    activities, cost, _, mobility = report["components"]
    assert activities["score"] == mobility["score"] == 10
    assert cost["score"] == 1.6 and "11 658,90 ₽" in cost["detail"]
    assert "17 мин 37 с" in mobility["detail"] and "20 мин 37 с" in mobility["detail"]
    assert any("transport.mos.ru" in src["url"] for src in mobility["sources"])
    assert rating.report("MOW", month, 2027, TODAY)["score"] is None


def test_national_price_coverage_and_fixed_reference():
    costs = [rating.survey_cost(city, 2026, 11, TODAY) for city in rating.SURVEY_CITIES.values()]
    assert sum(cost["score"] is not None for cost in costs) == 93
    assert sum(cost["score"] is None for cost in costs) == 15
    assert not {"KVK", "NBC", "ЖЕЗ", "YAE", "IST"}.intersection(rating.SURVEY_CITIES)
    abakan = rating.report("ABA", 11, 2026, TODAY)["components"][1]
    assert abakan["score"] is not None and len(abakan["comparison"]) == 43
    anadyr = rating.report("DYR", 11, 2026, TODAY)["components"][1]
    assert anadyr["score"] is None and "8 750 ₽" in anadyr["detail"]
    assert anadyr["missing"] == ["Нет цены в обследовании: поездка на городском автобусе."]


def test_catalogue_comparison_search_pagination_and_partial_city():
    with TestClient(create_app(now=lambda: datetime(2026, 11, 18, tzinfo=UTC))) as client:
        directory = client.get("/season/compare/").text
        assert all(label in directory for label in ("6,8/10", "6,5/10", "7,7/10", "7,0/10", "Дальше"))
        assert "Назад" in client.get("/season/compare/?page=2").text
        partial = client.get("/season/compare/?q=Абакан").text
        assert "направлений: 1" in partial and partial.count("Данные: 2 из 4") == 2
        assert "/season/ABA?month=12&amp;year=2026#city-rating" in partial
        foreign = client.get("/season/DXB?month=12&year=2026").text
        panel = foreign.split('id="city-weekend-comparison"', 1)[1].split("</section>", 1)[0]
        assert panel.count('<th scope="row">') == 4
        assert "Дубай" in panel and panel.count("Данные: 1 из 4") == 2

def test_international_prices_have_sources_and_expire():
    part = rating.report("PAR", 12, 2026, TODAY)["components"][1]
    assert part["score"] is None and "20 городов" in " ".join(part["missing"])
    assert any("2,05 €" in item["note"] and "ratp.fr" in item["url"] for item in part["sources"])
    expired = rating.report("PAR", 12, 2027, TODAY)["components"][1]
    assert all("ratp.fr" not in item["url"] for item in expired["sources"])


@pytest.mark.parametrize(("code", "november", "december"), [("GOJ", 7.2, 6.9), ("KUF", 7.6, 7.2), ("SVX", 7.3, 7.0)])
def test_new_complete_weekend_ratings(code, november, december):
    for month, expected in [(11, november), (12, december)]:
        result = rating.report(code, month, 2026, TODAY)
        assert (result["available"], result["score"]) == (4, expected)
        assert len(result["components"][0]["sources"]) == 10


def test_world_directory_region_uses_catalogue_country():
    with TestClient(create_app(now=lambda: datetime(2026, 11, 18, tzinfo=UTC))) as client:
        page = client.get("/season/compare/?region=world").text
        foreign_count = sum(city["country_code"] != "RU" and code not in rating.season.SEARCH_ONLY
                            for code, city in rating.season.CITIES.items())
        assert f"направлений: {foreign_count}" in page and "region=world" in page
        assert "Городов на этой странице нет" in client.get("/season/compare/?q=Казань&region=world").text
        assert client.get("/season/compare/?region=unknown").status_code == 422


def test_published_observations_match_catalogue_dates_and_source_links():
    places = rating.load_snapshot("city_rating_places.json")
    assert set(places) <= rating.season.CITIES.keys()
    for records in places.values():
        for venue in records:
            assert venue["category"] in rating.CATEGORIES
            assert venue["note"] and venue["url"].startswith("https://")
            assert venue["checked"] <= venue["valid_until"]
            for day in venue.get("weekend_dates", []):
                assert date.fromisoformat(day).weekday() in (5, 6)
                assert int(day[5:7]) in venue["months"]
                assert venue["valid_from"] <= day <= venue["valid_until"]
    for code in rating.WORLD_PRICES["cities"]:
        assert rating.season.CITIES[code]["country_code"] != "RU"
    for month in (11, 12):
        istanbul = rating.report("IST", month, 2026, TODAY)
        assert (istanbul["available"], istanbul["score"]) == (3, None)
        assert [c["key"] for c in istanbul["components"] if c["score"] is None] == ["cost"]


@pytest.mark.parametrize(("code", "available", "score"), [
    ("AER", 4, 7.8),
    ("KGD", 4, 7.6),
    ("PKV", 4, 7.8),
    ("PAR", 3, None),
    ("TLL", 3, None),
    ("ARH", 4, 7.1),
    ("IKT", 4, 7.0),
    ("DXB", 3, None),
    ("BKK", 3, None),
    ("ВЛМ", 4, 6.8),
    ("VGD", 4, 7.4),
    ("BEG", 3, None),
    ("AYT", 3, None),
    ("KMW", 4, 7.4),
    ("MMK", 4, 6.7),
    ("MAD", 3, None),
    ("BZK", 4, 7.8),
    ("REN", 4, 7.5),
    ("BCN", 3, None),
    ("VLC", 3, None),
    ("VOG", 4, 7.6),
    ("VOZ", 4, 7.4),
    ("KLF", 4, 7.9),
    ("PKC", 4, 6.4),
    ("URS", 4, 7.5),
])
def test_verified_december_expansion_matches_public_rating(code, available, score):
    checked = date(2026, 11, 26)
    with TestClient(create_app(now=lambda: datetime(2026, 11, 26, 12, tzinfo=UTC))) as client:
        index = client.get("/api/v1/city-rating-index?year=2026").json()
        data = client.get(f"/api/v1/city-rating/{code}?month=12&year=2026").json()
        page = client.get(f"/season/{code}?month=12&year=2026").text
    assert (data["available"], data["score"]) == (available, score)
    assert index[code][11] == str(available)
    activities, cost, _, mobility = data["components"]
    assert activities["score"] == 10 and len(activities["sources"]) == 10
    assert mobility["score"] == 10 and "20 из 20" in mobility["fact"]
    assert rating.ROUTES[code]["url"] in {link["url"] for link in mobility["sources"]}
    assert "Посмотреть время пешком по маршрутам" in page
    if score is None:
        assert cost["score"] is None and cost["missing"]
        assert rating.badge(code, 12, year=2026, today=checked) == ""
    else:
        total = data["weekend"]["score"]
        assert 0 <= total <= 10
        formatted = f"{total:.1f}".replace(".", ",")
        assert f"{formatted}<small>/10</small>" in page
        assert f"{formatted}<small>/10</small>" in rating.badge(code, 12, year=2026, today=checked)
    assert rating.report(code, 12, 2027, date(2027, 11, 26))["available"] == 1


def test_december_expansion_still_has_activities_on_the_final_weekend():
    cities = ("BZK", "REN", "BCN", "VLC", "VOG", "VOZ", "KLF", "PKC", "URS")
    for code in cities:
        activity = rating.report(code, 12, 2026, date(2026, 12, 26))["components"][0]
        assert activity["score"] == 10, code


def test_belgrade_free_transit_is_reported_without_a_cost_score():
    cost = rating.report("BEG", 12, 2026, date(2026, 11, 26))["components"][1]
    assert cost["score"] is None
    assert "0 RSD за поездку" in cost["detail"]
    assert "20 городов" in " ".join(cost["missing"])
    assert any("tob.rs" in item["url"] for item in cost["sources"])


def test_spanish_hotel_statistics_keep_their_own_date_and_madrid_fare():
    today = date(2026, 11, 26)
    spanish = [code for code in rating.WORLD_PRICES["cities"] if rating.season.CITIES[code]["country_code"] == "ES"]
    assert len(spanish) == 31
    for code in spanish:
        cost = rating.report(code, 12, 2026, today)["components"][1]
        assert cost["score"] is None
        assert "2026-11-26" in cost["detail"]
        assert any("t=46298" in item["url"] and "Октябрь 2026" in item["note"] for item in cost["sources"])
    madrid = rating.report("MAD", 12, 2026, today)["components"][1]
    assert any("229,40 €" in item.get("note", "") for item in madrid["sources"])
    assert "1,5 EUR за поездку" in madrid["detail"]
    assert not any("городской тариф" in item for item in madrid["missing"])
    assert "20 городов" in " ".join(madrid["missing"])
    earlier = date(2026, 11, 25)
    assert rating.report("MAD", 12, 2026, earlier)["components"][1]["sources"] == []
    assert "2026-11-18" in rating.report("ALA", 12, 2026, earlier)["components"][1]["detail"]
    assert rating.report("MAD", 1, 2027, today)["components"][1]["sources"] == []


@pytest.mark.parametrize(("code", "fare", "domain"), [("EVN", "150 AMD", "telcell.am"), ("TBS", "1 GEL", "ttc.com.ge")])
def test_yerevan_and_tbilisi_report_fare_without_scoring_cost(code, fare, domain):
    report = rating.report(code, 12, 2026, date(2026, 11, 26))
    cost = report["components"][1]
    assert (report["available"], report["score"]) == (3, None)
    assert cost["score"] is None and f"{fare} за поездку" in cost["detail"]
    assert any(domain in source["url"] for source in cost["sources"])


def test_phuket_city_routes_and_partial_weekend_observations():
    today = date(2026, 11, 26)
    data = rating.report("HKT", 12, 2026, today)
    assert (data["available"], data["score"]) == (2, None)
    activities, costs, climate, mobility = data["components"]
    assert activities["score"] is None and any("Лад-Яй" in link["label"] for link in activities["sources"])
    assert costs["score"] is None and climate["score"] is not None
    assert mobility["score"] == 10 and "20 из 20" in mobility["fact"]
    assert rating.coverage_index(2026, today)["HKT"][11] == "2"
    assert rating.badge("HKT", 12, year=2026, today=today) == ""
