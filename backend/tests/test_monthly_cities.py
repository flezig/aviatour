import json
import sys
from datetime import date, timedelta
from pathlib import Path

import httpx
import pytest

from app import city_pages, weekend, weekend_factors as factors, weekend_page

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scripts'))
import monthly_guides as guides
import monthly_places as places
import refresh_city_data as refresh


def test_catalogue_complete_and_current():
    codes = {city.code for group in city_pages.load().directory for city in group}
    data = factors.MONTHLY
    assert set(data['cities']) == codes
    assert guides.period(factors.COLLECTED) == (date.fromisoformat(data['start']), date.fromisoformat(data['end']))
    for code, row in data['cities'].items():
        point = weekend.dims.LANDSCAPES[code]
        refresh.validate(row, point, places.TAGS, factors.COLLECTED)
        refresh.validate(dict(row, date=row['food_date']), point, places.FOOD, factors.COLLECTED)
    assert factors.monthly('LAX', factors.COLLECTED - timedelta(days=1)) is None
    assert factors.monthly('LAX', factors.COLLECTED + timedelta(days=91)) is None


def test_los_angeles_counts_in_both_views():
    day = factors.COLLECTED
    row = factors.monthly('LAX', day)
    report = weekend.base.report('LAX', day.month, day.year, day)
    result = weekend.overview(report, day)
    scores = {r['key']: r['score'] for r in result['components']}
    for key in ('activities', 'beauty', 'popularity'):
        assert scores[key] is not None
    assert result['coverage'] >= 63
    assert row['guide']['en'] == 'Los_Angeles'
    page = weekend_page.page('LAX', day.month, day.year, day, 'balanced', 'mild', {}, {})
    assert 'В справочнике 0 мест' not in page
    assert 'точки города' in page
    for index, key in [(0, 'museums'), (3, 'bus'), (5, 'restaurants')]:
        assert str(row[key]) in result['components'][index]['fact']
        assert str(row[key]) in page
    assert f"{row['guide']['views']:,}".replace(',', ' ') in page


def test_empty_map_has_no_rating(monkeypatch):
    row = dict.fromkeys(places.TAGS | places.FOOD, 0)
    monkeypatch.setitem(factors.MONTHLY['cities'], 'LAX', row)
    day = factors.COLLECTED
    result = weekend.assess('LAX', day.month, day.year, day, 'balanced', 'mild', {}, {})
    for index in (0, 3, 4, 5):
        assert result['scores'][index] is None
    assert not result['inventory']


def test_period_and_partial_year():
    assert guides.period(date(2024, 3, 5)) == (date(2023, 3, 1), date(2024, 2, 29))
    start, end = guides.period(date(2027, 1, 5))
    assert (start, end) == (date(2026, 1, 1), date(2026, 12, 31))
    rows = [dict(timestamp=f'2026{m:02}0100', views=m) for m in range(1, 13)]
    with httpx.Client(transport=httpx.MockTransport(lambda req: httpx.Response(200, json={'items': rows}))) as client:
        assert guides.views(client, 'en', 'Los_Angeles', start, end) == 78
        rows[-1] = rows[0]
        assert guides.views(client, 'en', 'Los_Angeles', start, end) is None
    assert not guides.near({'lat': 34, 'lon': -118}, (38, -118))


def test_incomplete_overpass_response_rejected():
    with httpx.Client(transport=httpx.MockTransport(lambda req: httpx.Response(200, json={'elements': []}))) as client:
        with pytest.raises(ValueError, match='Incomplete'):
            places.collect(client, {'LAX': dict(lat=34, lon=-118)}, places.TAGS)


def test_failed_refresh_leaves_previous_database(tmp_path):
    target = tmp_path / 'monthly.json'
    refresh.publish(factors.MONTHLY, target)
    before = target.read_bytes()
    with pytest.raises(ValueError, match='Coverage'):
        refresh.publish({'cities': {}}, target)
    assert target.read_bytes() == before
    assert json.loads(before) == factors.MONTHLY
