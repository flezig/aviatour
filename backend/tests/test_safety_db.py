from copy import deepcopy
from datetime import date

import httpx
import pytest
from fastapi.testclient import TestClient

from app import safety_db as db, season_pages, weekend
from app.main import create_app


def test_all_destinations_and_separate_geographies():
    db.validate(db.DATA, {}, date.fromisoformat(db.DATA['checked']))
    assert db.REGISTRY.keys() == season_pages.CITIES.keys()
    for code, city in season_pages.CITIES.items():
        row = db.record(code)
        assert row['country_code'] == city['country_code']
        assert row['earthquakes']['count'] >= 0
        assert row['city'] == db.DATA['cities'].get(code)
        assert row['country'] == db.DATA['countries'].get(db.ISO.get(city['country_code']))
    assert len(db.DATA['cities']) >= 148
    assert len(db.DATA['night']) >= 74
    assert db.record('LAX')['city']['year'] >= 2022
    assert db.record('LON')['night']['percent'] == 58.5
    assert db.record('KZN')['country'] and db.record('KZN')['city'] is None
    assert weekend.safety_context('LAX', {'status':'published'})['score'] is None


def test_safety_pages_and_api(monkeypatch):
    monkeypatch.delenv('VERCEL', raising=False)
    monkeypatch.delenv('AVIATOR_SAFETY_UPDATES', raising=False)
    with TestClient(create_app(transport=httpx.MockTransport(lambda req: httpx.Response(503)))) as client:
        assert client.get('/api/v1/safety/LAX').json() == db.record('LAX')
        assert client.get('/api/v1/safety/UNKNOWN').status_code == 404
        for path in ('/season/LON', '/weekend/LON'):
            html = client.get(path).text
            assert '58,5%' in html and 'DG REGIO' in html and 'USGS' in html
            assert 'в городе</dt><dd><b>Нет данных' in html and 'Погибшие в ДТП в стране' in html


@pytest.mark.parametrize('bad', ['partial', 'negative', 'rollback', 'wrong_country', 'missing_zero', 'invalid'])
def test_bad_update_is_not_published(bad):
    candidate = deepcopy(db.DATA)
    if bad == 'partial':
        del candidate['cities']['LAX']
    elif bad == 'negative':
        candidate['road']['USA']['rate'] = -1
    elif bad == 'rollback':
        candidate['cities']['LAX']['year'] -= 1
    elif bad == 'wrong_country':
        candidate['registry']['LAX'] = 'RU'
    elif bad == 'missing_zero':
        del candidate['earthquakes']['LAX']
    else:
        candidate['night']['LON']['percent'] = 101
    with pytest.raises(ValueError):
        db.validate(candidate, db.DATA, date.fromisoformat(db.DATA['checked']))


@pytest.mark.asyncio
async def test_remote_updates_cached_and_last_good_survives(monkeypatch):
    monkeypatch.setattr(db, 'DATA', deepcopy(db.DATA))
    candidate = deepcopy(db.DATA)
    candidate['cities']['LAX']['rate'] = 1.25
    calls = []

    def handler(request):
        calls.append(str(request.url))
        return httpx.Response(200, json=candidate) if len(calls) == 1 else httpx.Response(503)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        updates = db.Updates(client)
        assert await updates.refresh() and await updates.refresh()
        assert calls == [db.REMOTE]
        assert not await db.Updates(client).refresh()
        assert db.record('LAX')['city']['rate'] == 1.25
