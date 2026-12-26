"""Миниатюры Яндекс Карт только для известных отелей."""
import asyncio
import logging
import re
import time
from zoneinfo import ZoneInfo

import httpx

from .runtime import TTLCache

logger = logging.getLogger(__name__)


def _point(hotel):
    lon, lat = hotel.get('lon'), hotel.get('lat')
    if type(lon) in (float, int) and type(lat) in (float, int) and -180 <= lon <= 180 and -90 <= lat <= 90:
        return f'{lon},{lat}'
    return None


class MapUnavailable(Exception):
    """Ответы с ошибками не попадают в кеш изображений."""


async def _failure_reason(response):
    # В тексте ошибки Яндекс может повторить ключ. Записываем только категорию.
    if response.status_code != 403:
        return 'http'
    message = (await response.aread())[:2048].lower()
    for reason in ('referer', 'domain', 'invalid api key', 'missing apikey', 'limit', 'blocked', 'html'):
        if reason.encode() in message:
            return reason
    return 'access'


class StayMaps:
    def __init__(self, hotels, settings, transport, now):
        self.points = {h['id']: point for h in hotels if (point := _point(h))}
        self.key = settings.static_maps_key
        domain = settings.static_maps_domain
        self.referer = f'https://{domain}/' if re.fullmatch(r'[a-zA-Z0-9.-]+', domain) else None
        self.transport = transport
        self.now = now
        self.cache = TTLCache(ttl=86400, capacity=len(self.points))
        self.day = None
        self.calls = 0
        self.retry_after = 0
        if self.key and not self.referer:
            logger.warning('stay-maps: missing site domain')

    async def thumbnail(self, hotel_id):
        point = self.points[hotel_id]
        return await self.cache.get_or_create(point, lambda: self._fetch(point))

    async def _fetch(self, point):
        if not self.key or not self.referer or time.monotonic() < self.retry_after:
            raise MapUnavailable
        # Дополнительный предел на один процесс. Общую квоту ключа контролирует Яндекс.
        today = self.now().astimezone(ZoneInfo('Europe/Moscow')).date()
        if today != self.day:
            self.day, self.calls = today, 0
        if self.calls >= 100:
            raise MapUnavailable
        self.calls += 1
        # Обращаемся к транспорту напрямую, чтобы httpx не писал URL с ключом в INFO.
        request = httpx.Request('GET', 'https://static-maps.yandex.ru/v1',
            params={'lang': 'ru_RU', 'll': point, 'pt': point + ',pm2rdm', 'z': 15,
                    'size': '256,256', 'scale': 1.5, 'apikey': self.key},
            headers={'Referer': self.referer, 'Accept': 'image/png', 'User-Agent': f'Aviator/1.0 (+{self.referer})'})
        try:
            async with asyncio.timeout(5):
                result = await self.transport.handle_async_request(request)
                try:
                    if result.status_code != 200:
                        logger.warning('stay-maps: provider returned %d %s', result.status_code, await _failure_reason(result))
                        if result.status_code in (403, 429):
                            self.retry_after = time.monotonic() + 60
                        raise MapUnavailable
                    if result.headers.get('content-type', '').split(';')[0].strip().lower() != 'image/png':
                        logger.warning('stay-maps: response was not a PNG')
                        raise MapUnavailable
                    image = await result.aread()
                finally:
                    await result.aclose()
        except (httpx.HTTPError, TimeoutError) as error:
            logger.warning('stay-maps: %s', type(error).__name__)
            raise MapUnavailable from None
        if not image.startswith(b'\x89PNG\r\n\x1a\n') or len(image) > 512_000:
            logger.warning('stay-maps: invalid image')
            raise MapUnavailable
        return image
