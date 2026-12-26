import json
import logging
from datetime import datetime, timedelta, timezone

import httpx
import pytest
from fastapi.testclient import TestClient

from app.main import WEB_DIR, create_app
from app.settings import Settings
from app.stay_maps import StayMaps


HOTELS = json.loads((WEB_DIR / 'data/stay-catalog.json').read_text())['hotels']
PNG = (WEB_DIR / 'airlines/UT.png').read_bytes()
SETTINGS = Settings(static_maps_key='fixture-only', static_maps_domain='example.org')
URL = '/api/v1/stays/kzn1/map.png'


def image():
    return httpx.Response(200, content=PNG, headers={'content-type': 'image/png', 'X-Provider-Only': 'private'})


def test_yandex_thumbnails_are_scoped_to_the_hotel_and_cached(caplog):
    seen = []

    def provider(request):
        seen.append(request)
        return image()

    caplog.set_level(logging.INFO)
    with TestClient(create_app(SETTINGS, transport=httpx.MockTransport(provider))) as client:
        assert len(client.app.state.stay_maps.points) == len(HOTELS)
        for hotel in HOTELS:
            assert client.app.state.stay_maps.points[hotel['id']] == f"{hotel['lon']},{hotel['lat']}"
        result = client.get(URL, headers={'Referer': 'https://example.org/?adults=2', 'Cookie': 'private=1'})
        assert result.status_code == 200 and result.content == PNG
        assert result.headers['content-type'] == 'image/png'
        assert 's-maxage=604800' in result.headers['cache-control']
        assert 'x-provider-only' not in result.headers
        assert result.headers['cross-origin-resource-policy'] == 'same-origin'
        assert client.get(URL).content == PNG
        assert client.get(URL + '?lon=0&lat=0').status_code == 404
        assert client.get('/api/v1/stays/unknown/map.png').status_code == 404
        assert client.get(URL, headers={'Sec-Fetch-Site': 'cross-site'}).status_code == 404
    assert len(seen) == 1
    request = seen[0]
    assert str(request.url.copy_with(query=None)) == 'https://static-maps.yandex.ru/v1'
    assert dict(request.url.params) == {
        'lang': 'ru_RU', 'll': '49.10433,55.78876', 'pt': '49.10433,55.78876,pm2rdm',
        'z': '15', 'size': '256,256', 'scale': '1.5', 'apikey': SETTINGS.static_maps_key,
    }
    assert request.headers['referer'] == 'https://example.org/'
    assert 'cookie' not in request.headers
    assert SETTINGS.static_maps_key not in caplog.text + str(result.headers) + repr(SETTINGS)


def test_no_key_never_contacts_yandex():
    with TestClient(create_app(Settings(), transport=httpx.MockTransport(lambda r: pytest.fail('upstream')))) as client:
        assert client.get(URL).status_code == 204
        assert client.get('/maps/stays/kzn1.webp').status_code == 404


def test_map_catalog_rejects_incorrect_coordinates():
    points = [None, True, 181, float('nan'), '49,0&z=2']
    hotels = [{'id': str(i), 'lon': x, 'lat': 55} for i, x in enumerate(points)]
    hotels.append({'id': 'outside', 'lon': 10, 'lat': -91})
    assert not StayMaps(hotels, SETTINGS, None, None).points


@pytest.mark.parametrize('bad', [
    httpx.Response(403, text='Invalid api key: fixture-only'), httpx.Response(429),
    httpx.Response(302, headers={'location': 'https://example.org/'}),
    httpx.Response(200, content=b'not an image', headers={'content-type': 'image/png'}),
    httpx.Response(200, text='<html>error</html>'), httpx.ConnectError('offline'),
])
def test_map_errors_are_private_and_not_cached(bad, caplog):
    responses = iter([bad, image()])

    def provider(request):
        response = next(responses)
        if isinstance(response, Exception):
            raise response
        return response

    with TestClient(create_app(SETTINGS, transport=httpx.MockTransport(provider))) as client:
        result = client.get(URL)
        assert result.status_code == 204 and result.content == b''
        assert result.headers['cache-control'] == 'no-store'
        assert SETTINGS.static_maps_key not in caplog.text
        if getattr(bad, 'status_code', 0) == 403:
            assert 'provider returned 403 invalid api key' in caplog.text
        if getattr(bad, 'status_code', 0) in (403, 429):
            assert client.get(URL).status_code == 204
            client.app.state.stay_maps.retry_after = 0
        assert client.get(URL).content == PNG


def test_daily_budget_counts_only_provider_calls_and_resets_at_moscow_midnight():
    now = datetime(2026, 12, 26, 20, 59, tzinfo=timezone.utc)
    requests = []

    def provider(request):
        requests.append(request)
        return image()

    with TestClient(create_app(SETTINGS, transport=httpx.MockTransport(provider), now=lambda: now)) as client:
        for hotel in HOTELS[:100]:
            assert client.get(f"/api/v1/stays/{hotel['id']}/map.png").content == PNG
        new = f"/api/v1/stays/{HOTELS[100]['id']}/map.png"
        assert client.get(new).status_code == 204
        assert client.get(URL).content == PNG
        assert len(requests) == 100
        now += timedelta(minutes=1)
        assert client.get(new).content == PNG
        assert len(requests) == 101
