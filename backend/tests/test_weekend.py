from datetime import UTC, date, datetime

import pytest
from fastapi.testclient import TestClient

from app import weekend as w
from app.main import create_app

TODAY = date(2026, 12, 29)


def test_expired_events_leave_inventory_and_bounds():
    data = w.assess('KZN', 12, 2026, TODAY, 'balanced', 'mild', {}, {})
    assert not data['events'] and len(data['places']) == 8
    assert data['coverage'] == 80 and data['bounds'] == (5.1, 7.1)
    assert 0 < data['scores'][3] < 10
    jan = w.assess('KZN', 1, 2027, TODAY, 'budget', 'cool', {}, {})
    assert jan['scores'][1] is None and jan['coverage'] == 45
    assert jan['bounds'][1] - jan['bounds'][0] == pytest.approx(5.5)
    assert jan['events']
    assert all(sum(weights) == 80 for _, weights in w.PROFILES.values())


@pytest.mark.parametrize('advice,state', [
    ({}, 'unknown'), ({'status': 'review'}, 'unknown'),
    ({'status': 'warning', 'alerts': ['avoid_all_travel_to_parts']}, 'regional'),
    ({'status': 'warning', 'alerts': ['avoid_all_travel']}, 'blocked'),
])
def test_advisory_blocks_range_even_with_sufficient_weight(advice, state):
    data = w.assess('TBS', 12, 2026, TODAY, 'walk', 'cool', advice, {})
    assert data['coverage'] >= 40
    assert data['safety']['state'] == state and data['bounds'] is None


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
        assert 'Расходы, 35%' in response.text and 'Справочные цены' in response.text
        assert 'Архивная статистика' in response.text and 'МЧС России' in response.text
        assert client.get('/weekend/unknown').status_code == 404
        assert client.get('/weekend/KZN?profile=invalid').status_code == 422
