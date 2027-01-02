from datetime import UTC, date, datetime

import pytest
from fastapi.testclient import TestClient

from app import weekend as w
from app.main import create_app

TODAY = date(2026, 12, 29)


def test_expired_events_leave_inventory_and_score():
    data = w.assess('KZN', 12, 2026, TODAY, 'balanced', 'mild', {}, {})
    assert not data['events'] and len(data['places']) == 8
    assert data['coverage'] == 80 and data['score'] == 7.2
    assert 0 < data['scores'][3] < 10
    jan = w.assess('KZN', 1, 2027, TODAY, 'budget', 'cool', {}, {})
    assert jan['scores'][1] is None and jan['coverage'] == 47
    assert jan['score'] is None
    assert jan['events']
    assert all(sum(weights) == 100 for _, weights in w.PROFILES.values())


@pytest.mark.parametrize('advice,state', [
    ({}, 'unknown'), ({'status': 'review'}, 'unknown'),
    ({'status': 'warning', 'alerts': ['avoid_all_travel_to_parts']}, 'regional'),
    ({'status': 'warning', 'alerts': ['avoid_all_travel']}, 'blocked'),
])
def test_advisory_blocks_score_even_with_sufficient_weight(advice, state):
    data = w.assess('TBS', 12, 2026, TODAY, 'walk', 'cool', advice, {})
    assert data['coverage'] >= 40
    assert data['safety']['state'] == state and data['score'] is None


def test_city_country_separate_and_climate():
    assert w.safety_context('KZN', {})['city'] is None
    info = w.safety_context('MOW', {})
    assert info['city']['year'] == 2020 and info['country']['year'] == 2021
    assert w.safety_context('VIE', {'status': 'published', 'alerts': []})['state'] == 'published'
    assert w.climate('KZN', 12, 2026, 'cool')[0] > w.climate('KZN', 12, 2026, 'warm')[0]
    assert w.climate('LED', 6, 2027, 'mild')[1] > w.climate('LED', 12, 2026, 'mild')[1]


def test_catalogue_expiry_and_profile_page():
    catalog = {'observed': '2026-12-01', 'hotels': [{'city': 'KZN', 'nightRub': 1000}]}
    assert w.lodging(catalog, 'KZN', TODAY)['price'] == 1000
    assert w.lodging(catalog, 'KZN', date(2026, 12, 31)) is None
    with TestClient(create_app(now=lambda: datetime(2026, 12, 29, tzinfo=UTC))) as client:
        response = client.get('/weekend/KZN?month=1&profile=budget&temperature=cool')
        assert response.status_code == 200 and 'январь 2027' in response.text
        assert "Просмотры путеводителей учитываются только в популярности" in response.text
        assert 'Вес — 35%' in response.text and 'Справочные цены' in response.text
        assert 'Архивная статистика' in response.text and 'МЧС России' in response.text
        for url, heading in [('/weekend/KZN?month=12', 'Как рассчитан рейтинг?'),
                             ('/season/KZN?month=12', 'Источники и расчёт')]:
            before, details = client.get(url).text.split(heading, 1)
            assert 'Учтено' not in before
            assert 'Учтено 80% веса' in details.split('</details>', 1)[0]
        assert client.get('/weekend/unknown').status_code == 404
        assert client.get('/weekend/KZN?profile=invalid').status_code == 422


def test_common_inventory_prices_and_routes_after_last_saturday():
    def city(code, advice=None):
        return w.assess(code, 12, 2026, TODAY, 'balanced', 'mild', advice or {}, {})
    moscow, kaluga = city('MOW'), city('KLF')
    assert moscow['scores'][0] > kaluga['scores'][0]
    assert 4 < moscow['scores'][1] < kaluga['scores'][1]
    assert 0 < kaluga['scores'][3] < moscow['scores'][3] < 10
    dubai = city('DXB', {'status': 'published'})
    assert dubai['scores'][1] < moscow['scores'][1] and dubai['price_url']
    assert dubai['score'] > kaluga['score']
    assert dubai['interest']['views'] > kaluga['interest']['views']
    reviewed = dict(status='warning', alerts=['avoid_all_travel_to_parts'], updated_at='2026-11-18T16:36:28+00:00')
    assert city('IST', reviewed)['score'] is not None
    assert city('IST', dict(reviewed, updated_at='2026-12-29'))['score'] is None
    assert city('IST', dict(reviewed, alerts=['avoid_all_travel']))['score'] is None
    assert city('EVN', {'status': 'published'})['score'] is None


def test_safety_weights_require_a_full_reviewed_set(monkeypatch):
    def item(score):
        return dict(score=score, checked='2026-12-01', until='2026-12-31', source='https://example.org')
    sample = {'MOW': dict(violence=item(0), theft=item(4), night=item(8), scams=item(10)),
              'RU': dict(country=item(5))}
    monkeypatch.setattr(w.factors, 'RISK_INPUTS', sample)
    assert w.factors.safety_index('MOW', 'RU', TODAY)[0] == 4.2
    assert w.factors.safety_index('MOW', 'RU', date(2027, 1, 1))[0] is None
    del sample['MOW']['theft']
    assert w.factors.safety_index('MOW', 'RU', TODAY)[0] is None


@pytest.mark.parametrize('profile', w.PROFILES)
def test_guide_views_only_change_popularity(monkeypatch, profile):
    def assess():
        return w.assess('KZN', 12, 2026, TODAY, profile, 'mild', {}, {})

    monkeypatch.setattr(w.factors, 'INTEREST', {})
    baseline = assess()
    for views in (0, 10**9):
        monkeypatch.setitem(w.factors.INTEREST, 'KZN', {'views': views})
        result = assess()
        assert result['interest']['views'] == views
        assert result['scores'][:7] == baseline['scores'][:7]
        assert result['scores'][7] != baseline['scores'][7]
        assert result['scores'][8] == baseline['scores'][8]
    monkeypatch.setattr(w.factors, 'INVENTORY', {})
    assert assess()['scores'][0] is None


@pytest.mark.parametrize('culture', [True, False])
def test_leisure_rewards_variety_and_caps_each_category(culture):
    def score(*counts):
        keys = ('museums', 'galleries', 'theatres', 'sights', 'parks')
        return w.factors.leisure(dict(zip(keys, counts, strict=True)), culture)

    assert score(0, 0, 0, 0, 0) == 0
    assert score(10, 10, 10, 10, 10) > score(50, 0, 0, 0, 0)
    assert score(250, 120, 200, 300, 300) == score(*([1000] * 5)) == 10
    assert score(10, 0, 0, 0, 0) - score(9, 0, 0, 0, 0) > (
        score(11, 0, 0, 0, 0) - score(10, 0, 0, 0, 0))


def test_recognition_limits_dates_and_independent_examples(monkeypatch):
    day = date(2026, 12, 30)
    bonus = w.factors.recognition
    assert bonus('KZN', TODAY, 7) is None
    assert bonus('KZN', date(2027, 7, 1), 7) is None
    assert bonus('KZN', day, None) is None
    assert bonus('KLF', day, 7) is None
    assert bonus('KZN', day, 7)['bonus'] == pytest.approx(.6)
    assert bonus('BKK', day, 7)['bonus'] == pytest.approx(.6)
    assert bonus('SVX', day, 7)['bonus'] == pytest.approx(.6)
    assert bonus('IST', day, 8)['bonus'] == pytest.approx(.6)
    assert bonus('IST', day, 4)['bonus'] == .8
    assert bonus('IST', day, 10)['bonus'] == 0
    rows = w.factors.LANDMARKS
    monkeypatch.setitem(rows['museums'], 'KZN', ['Казанский кремль', 'Дубль'])
    assert len(bonus('KZN', day, 7)['items']) == 1


def test_landmark_explanation_and_coverage(monkeypatch):
    day = date(2026, 12, 30)
    report = w.base.report('KZN', 12, 2026, day)
    result = w.overview(report, day)
    assert result['score'] == 7.1 and result['coverage'] == 88
    assert 'Казанский кремль' in result['components'][0]['fact']
    assert result['components'][0]['score'] == 8.2
    with TestClient(create_app(now=lambda: datetime(2026, 12, 30, tzinfo=UTC))) as client:
        page = client.get('/weekend/KZN?month=12&year=2026')
        assert 'https://whc.unesco.org/en/list/980/' in page.text
        assert result['recognition']['detail'] in page.text
    monkeypatch.setattr(w.factors, 'INVENTORY', {})
    missing = w.overview(report, day)
    assert missing['recognition'] is None and missing['components'][0]['score'] is None


def test_nine_city_dimensions_and_incomplete_sources():
    today = date(2026, 12, 30)
    report = w.overview(w.base.report('KZN', 12, 2026, today), today)
    parts = {p['key']: p for p in report['components']}
    assert {k: v['weight'] for k, v in parts.items()} == dict(
        activities=20, beauty=15, climate=15, cost=12, safety=12, food=8, nature=8, mobility=5, popularity=5)
    assert parts['safety']['score'] is None and report['coverage'] == 88
    assert len(report['months']) == 12 and 'food' in report['themes']
    assert report['budget']['ticket']['price'] == 250
    assert '2023' in parts['food']['fact'] and '2025' in parts['popularity']['fact']
    assert w.dims.budget('KZN', 2027, 1, today)['current'] is False


def test_action_import_uses_only_aggregates(monkeypatch):
    import csv
    from pathlib import Path
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[2] / 'scripts'))
    import import_rating_actions as importer
    rows = csv.DictReader(['city,month,views,saves', 'MOW,2026-11,200,15', 'LED,2026-11,25,5'])
    result = importer.snapshot(rows, TODAY)
    assert result['cities'] == {'MOW': dict(views=200, saves=15)}
    monkeypatch.setattr(w.dims, 'ACTIONS', result)
    assert 'Aviatour' in w.dims.popularity('MOW', 12, TODAY)[1]
    assert 'Aviatour' not in w.dims.popularity('MOW', 12, date(2027, 2, 3))[1]
    with pytest.raises(ValueError):
        importer.snapshot(csv.DictReader(['city,month,views,saves,identifier']), TODAY)


def test_award_can_outweigh_a_large_inventory():
    data = dict(museums=1, parks=3, galleries=1, theatres=2, sights=6)
    for culture in (True, False):
        small = w.factors.leisure(data, culture, awarded=True)
        assert small > w.factors.leisure(dict(data, museums=20), culture)
        assert small <= 10


def test_relief_coast_and_inland_water():
    def nature(relief, sea=None, desert=False, river=None, lake=None):
        row = dict(low_m=0, high_m=relief, sea_km=sea, desert_source=desert, river_km=river, lake_km=lake)
        return w.dims.landscape_score(row)[0]

    assert nature(80) < nature(220) < nature(550) < nature(1000)
    assert nature(80, 5) > nature(80, 25) > nature(80, 40) == nature(80)
    assert nature(80, desert=True) == nature(250, desert=True) < nature(80)
    assert nature(80, 5, True) > nature(80, desert=True)
    assert nature(1200, 1, river=1) == 10
    assert nature(80, river=3) == nature(80, lake=3) == nature(80, river=3, lake=3)
    assert nature(80, river=4) > nature(80, river=25) > nature(80)
    assert nature(80) == 2.5


def test_landscape_coverage_and_missing_snapshot(monkeypatch):
    day = date(2026, 12, 30)
    for code, inventory in w.factors.INVENTORY.items():
        row = w.dims.landscape_for(code, day)
        assert row and row['low_m'] <= row['high_m']
        assert row['sea_km'] is None or 0 <= row['sea_km'] <= 40
        assert all(row[k] == inventory[k] for k in ('lat','lon'))
    assert not w.dims.landscape_for('AER', TODAY)
    report = w.base.report('AER', 12, 2026, day)
    result = w.overview(report, day)
    nature = result['components'][6]
    assert nature['weight'] == 8 and nature['score'] == 10
    assert 'Горный рельеф' in nature['fact'] and 'морского берега' in nature['fact']
    dubai = w.overview(w.base.report('DXB', 12, 2026, day), day)['components'][6]
    assert 'Пустынный' in dubai['fact'] and 'морского берега' in dubai['fact']
    monkeypatch.setattr(w.dims, 'LANDSCAPES', {})
    previous = w.overview(report, day)
    assert previous['components'][6]['score'] is None
    assert previous['coverage'] == result['coverage'] - 8
    assert previous['components'][:6] + previous['components'][7:] == result['components'][:6] + result['components'][7:]


def test_city_parks_do_not_affect_nature(monkeypatch):
    day = date(2026, 12, 30)
    inventory = w.factors.INVENTORY['KZN']

    def components(parks):
        data = None if parks is None else {**inventory, 'parks': parks}
        return w.dims.extra('KZN', 12, day, data, {'score': None})[0]

    assert components(0)[0] < components(100)[0]
    assert components(None)[2] == components(0)[2] == components(100)[2]
    original = components(20)
    monkeypatch.setattr(w.factors, 'GEO', {})
    assert components(20)[2] == original[2]
    assert components(20)[0] != original[0]


def test_forests_protected_land_and_waterfalls():
    def score(**changes):
        terrain = dict(low_m=0, high_m=200, sea_km=None, river_km=None, lake_km=None)
        return w.dims.landscape_score({**terrain, **changes})[0]

    assert score() == score(forest_pct=0)
    assert score(forest_pct=30) == score()+1
    assert score(forest_pct=90) == score(forest_pct=60) == score()+2
    assert score(park_km=5, falls_km=10) == score()+2
    assert score(park_km=25) == score(falls_km=25) == score()+.5
    assert score(park_km=40, falls_km=None) == score()
    assert score(forest_pct=80, high_m=1100, sea_km=2, falls_km=3, park_km=3) == 10
    assert w.dims.LANDSCAPES['MOW']['river_km'] < 2
    assert w.dims.LANDSCAPES['KJA']['river_km'] < 2
    assert w.dims.LANDSCAPES['KJA']['park_km'] < 20
    assert w.dims.LANDSCAPES['AER']['falls_km'] < 10
    value, note = w.dims.landscape_score(w.dims.LANDSCAPES['FTA'])
    assert value == 6 and 'равнинная' not in note


@pytest.mark.parametrize('code', ['AYT', 'BJV', 'GZP'])
def test_resort_calendar_matches_catalogue(code):
    report = w.base.report(code, 7, 2026, TODAY)
    overview = w.overview(report, TODAY)
    months = overview['months']
    assert overview['weatherMode'] == 'beach' and 'beach' in overview['themes']
    assert min(months[5:8]) > months[3] > months[0]
    assert overview['components'][2]['score'] == months[6]
    assert w.weather_preference(code, 'walk', 'beach') == 'mild'
    assert w.weather_preference('IST', 'balanced', 'beach') == 'mild'


def test_antalya_weather_modes(monkeypatch):
    async def safety(guide):
        return {}

    with TestClient(create_app(now=lambda: datetime(2026, 7, 1, tzinfo=UTC))) as client:
        monkeypatch.setattr(client.app.state.city_insights, 'safety', safety)
        url = '/weekend/AYT?month=7&year=2026'
        beach = client.get(url).text
        assert 'Лучший месяц для пляжа — июнь' in beach
        assert 'Температура воды не учитывается' in beach
        assert 'Июл<b>8,9</b>' in beach
        assert 'temperature=mild' in beach
        for query in ('&temperature=mild', '&profile=walk'):
            walks = client.get(url + query).text
            assert 'Лучший месяц для прогулок — апрель' in walks
            assert 'Июл<b>5,8</b>' in walks
        explicit = client.get(url + '&temperature=beach').text
        assert 'month=8&amp;year=2026&amp;profile=balanced&amp;temperature=beach' in explicit


def test_beach_weather_covers_the_whole_selection():
    resorts = w.dims.BEACH_RESORTS
    assert {'AYT', 'DXB', 'HKT', 'AER', 'MLE', 'LAX', 'LIS', 'KUF'} <= resorts
    assert set(w.dims.CITY_TAGS['sea']) <= resorts
    for code in resorts:
        summary = w.overview(w.base.report(code, 7, 2026, TODAY), TODAY)
        assert summary['weatherMode'] == 'beach', code
        assert summary['themes'].count('beach') == 1, code
        assert len(summary['months']) == 12, code
        assert summary['months'][6] == summary['components'][2]['score'], code
        assert w.weather_preference(code, 'walk') == 'mild'
        assert w.weather_preference(code, 'balanced', 'cool') == 'cool'
    assert w.weather_preference('MOW', 'balanced') == 'mild'


def test_beach_calendar_uses_local_seasons():
    def score(code, month):
        return w.climate(code, month, 2026, 'beach')[0]

    assert score('AER', 8) > score('AER', 1)
    assert score('DXB', 3) > score('DXB', 8)
    assert score('HKT', 1) > score('HKT', 7)


def test_january_budgets_are_dated_and_need_advice():
    today = date(2027, 1, 2)
    daily = w.factors.JANUARY_DAILY
    assert len({path.lower().strip('/') for path, _ in daily.values()}) == len(daily)
    for code, (path, usd) in daily.items():
        assert usd > 0 and path
        assert not w.factors.daily_available(code, date(2027, 1, 1), 2027, 1)
        assert not w.factors.daily_available(code, today, 2027, 4)
        assert not w.factors.daily_available(code, date(2027, 3, 30), 2027, 3)
        report = w.base.report(code, 1, 2027, today)
        assert w.overview(report, today)['score'] is None
        assert w.overview(report, today, {'status': 'warning', 'alerts': ['avoid']})['score'] is None
        full = w.overview(report, today, {'status': 'published'})
        assert full['score'] is not None and full['price_url'] == 'https://www.budgetyourtrip.com/' + path
    with TestClient(create_app(now=lambda: datetime(2027, 1, 2, tzinfo=UTC))) as client:
        url = '/api/v1/city-rating-index?year=2027'
        assert client.get(url + '&badges=true').json()['ROM'][:4] == '2221'
        assert client.get(url).json()['ROM'][:4] == '1111'


def test_reviews_balance_busy_and_little_reviewed_places():
    group = [{'count': 1, 'total': 10}, {'count': 100, 'total': 500}]
    assert 510 / 101 < w.dims.review_mean(group) < 7.5


def test_guide_budgets_are_dated_and_attributed():
    today = date(2027, 1, 2)
    for code, (path, low, high) in w.factors.GUIDE_RANGES.items():
        assert 0 < low <= high
        assert code in w.season.CITIES
        assert code not in w.factors.JANUARY_DAILY
        assert not w.factors.daily_available(code, date(2027, 1, 1), 2027, 1)
        assert not w.factors.daily_available(code, today, 2027, 4)
        report = w.base.report(code, 1, 2027, today)
        assert w.overview(report, today)['score'] is None
        result = w.overview(report, today, {'status': 'published'})
        assert result['price_source'] == 'Open Travel Guide'
        assert result['price_url'] == f'https://opentravelguide.com/{path}/budget/'
        assert str(low) in result['components'][1]['fact']
        assert str(high) in result['components'][1]['fact']


def test_shortlist_matches_sources_and_catalogue():
    import runpy
    from pathlib import Path
    root = Path(__file__).resolve().parents[2]
    builder = runpy.run_path(str(root / 'scripts/build_discovery.py'))
    assert builder['render']() == (root / 'web/js/lib/discovery-data.js').read_text()
    assert set(builder['shortlist']()).isdisjoint(w.season.SEARCH_ONLY)


def test_daily_estimates_use_matching_baskets_and_expire():
    f = w.factors
    costs = {'score': None, 'fact': 'нет данных'}
    cities = f.estimates.USD | f.estimates.RUB
    assert len(cities) == 15
    for code in cities:
        amount, anchor, note, url = f.estimates.estimate(code)
        assert amount > 0 and anchor > 0 and url.startswith('https://')
        assert f.affordability(code, costs, date(2027, 1, 2), 2027, 1) == (
            f.spending_score(amount, anchor), note, url)
        assert not f.daily_available(code, date(2027, 1, 1), 2027, 1)
        assert not f.daily_available(code, date(2027, 3, 30), 2027, 3)
        assert not f.daily_available(code, date(2027, 1, 2), 2027, 4)
    assert f.estimates.estimate('TGK')[:2] == (4450, 9845)
    assert f.estimates.estimate('ALA')[:2] == (46, 62)
    assert f.price_source('KSN') == 'Hostelz'
    assert f.affordability('MRV', {'score': 5, 'fact': 'обследование'}, date(2027, 1, 2), 2027, 1) == (
        6.5, 'обследование', None)
