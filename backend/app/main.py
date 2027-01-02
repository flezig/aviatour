import asyncio
import os
import json
import math
import re
from urllib.parse import urlencode, urlsplit
from contextlib import asynccontextmanager, nullcontext
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo
import httpx
from fastapi import FastAPI, Query, Request
from fastapi.exceptions import RequestValidationError
from pydantic import ValidationError
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from . import safety_db
from .catalog import AIRPORTS, BY_IATA
from .errors import SearchError
from .models import SearchRequest, SearchResponse, BatchSearchRequest, BatchSearchItem, BatchSearchResponse
from .runtime import TTLCache, RateLimiter
from .settings import Settings
from .upstream import Travelpayouts
from .rules import matches, safe_search_url, safe_hotel_url, safe_stay_url, safe_tour_url, longer_stays
from .weekend_dimensions import CITY_TAGS
from . import city_pages, city_rating, destinations, scenario_pages, season_pages, showcase, weekend, weekend_page
from .regions import includes, REGION_CITIES
from .rating import evaluate, round_int
from .rating_sources import RatingSources, load_reviewed_data
from .hotel_source import AmadeusHotels
from .stay_maps import StayMaps, MapUnavailable
from .social_preview import city_metadata
from .trip_weather import TripWeather
from .city_insights import CityInsights, InsightRequest

WEB_DIR = Path(__file__).resolve().parents[2] / 'web'


def create_app(settings=None, transport=None, now=lambda: datetime.now(timezone.utc)):
    settings = settings or Settings.env()
    cache, limiter = TTLCache(settings.ttl, settings.capacity), RateLimiter(settings.rate)
    # Страницы городов читают поисковики: свой предел обращений к источнику, чтобы не отнимать его у посетителей.
    catalog, pages_limiter = city_pages.load(), RateLimiter(120)
    @asynccontextmanager
    async def lifespan(app):
        maps_transport = httpx.AsyncHTTPTransport() if settings.static_maps_key and transport is None else nullcontext(transport)
        async with (httpx.AsyncClient(transport=transport, follow_redirects=False, timeout=5, headers={'Accept-Encoding': 'gzip, deflate'}) as client,
                    maps_transport as maps_client):
            app.state.stay_maps = StayMaps(data_file('stay-catalog.json', {}).get('hotels', []), settings,
                                           maps_client, now)
            app.state.safety_updates = safety_db.Updates(client)
            app.state.upstream = Travelpayouts(client, settings, now)
            app.state.hotel_source = AmadeusHotels(client, settings.amadeus_client_id, settings.amadeus_client_secret)
            app.state.rating_sources = RatingSources(client, settings.gpm_key)
            app.state.city_insights = CityInsights(client, now)
            app.state.trip_weather = TripWeather(client, catalog.origins)
            data, app.state.rating_data_status = load_reviewed_data(settings.rating_data_file)
            app.state.rating_data = {}
            for item in data:
                app.state.rating_data.setdefault(item.city_code, []).append(item)
            yield
    app = FastAPI(title='Aviator', lifespan=lifespan)
    # Сжатие — только вне Vercel. На Vercel ответы сжимает его CDN; если сжимать здесь, ответ получает «Vary: Accept-Encoding»
    # и CDN хранит отдельную копию на каждую строку Accept-Encoding (у Chrome, Safari и curl они разные) — прогретая копия
    # не достаётся другим браузерам, и они ждут сборку главной заново.
    if not os.getenv('VERCEL'):
        app.add_middleware(GZipMiddleware, minimum_size=1024)
    @app.exception_handler(SearchError)
    async def search_error(_, error):
        return JSONResponse(status_code=error.status, content={'error': {'code': error.code, 'message': error.message}}, headers={'Retry-After': str(error.retry_after)} if error.retry_after else None)
    @app.exception_handler(RequestValidationError)
    async def validation_error(_, error):
        return JSONResponse(status_code=422, content={'error': {'code': 'validation', 'message': 'Проверьте аэропорты, даты и бюджет.'}})
    @app.get('/health')
    async def health():
        return {'status': 'ok', 'live_configured': bool(settings.token)}
    @app.get('/api/v1/airports')
    async def airports():
        return JSONResponse(AIRPORTS, headers={'Cache-Control': 'public, max-age=3600, s-maxage=86400'})
    async def source(request: SearchRequest, check=None):
        """Проверенный запрос → кешированный ответ источника без фильтров посетителя (бюджет, прямые, выходные)."""
        airport = BY_IATA.get(request.origin)
        if not airport or not airport['timezone']:
            raise SearchError('validation', 'Выберите аэропорт из справочника.', 422)
        if request.origin_city_code and request.origin_city_code != airport['city_code']:
            raise SearchError('validation', 'Город не соответствует выбранному аэропорту.', 422)
        if request.destination:
            destination = BY_IATA.get(request.destination)
            if not destination or (request.destination_city_code and request.destination_city_code != destination['city_code']):
                raise SearchError('validation', 'Выберите направление из справочника.', 422)
            if not includes(request.region, destination['country_code']):
                raise SearchError('validation', 'Выберите город в выбранном регионе или измените регион.', 422)
            if destination['city_code'] == airport['city_code']:
                raise SearchError('validation', 'Города вылета и назначения должны различаться.', 422)
        local_now = now().astimezone(ZoneInfo(airport['timezone']))
        year, month = map(int, request.month.split('-'))
        distance = year * 12 + month - (local_now.year * 12 + local_now.month)
        if not 0 <= distance <= 5:
            raise SearchError('validation', 'Выберите текущий месяц или один из следующих пяти.', 422)
        if request.departure_date and request.departure_date < local_now.date().isoformat():
            raise SearchError('validation', 'Дата вылета уже прошла.', 422)
        # Share source data across budgets/direct/weekend toggles; filter after cache.
        key = (request.origin, request.origin_city_code, request.month, request.departure_date,
               request.return_date, request.destination, request.destination_city_code, request.region, settings.market, 'rub')
        broad = request.model_copy(update={'max_budget_minor': None, 'direct_only': False, 'weekend_only': False})
        def load():
            # check is the rate limit: only a cache miss reaches Travelpayouts, so a cached answer costs nothing.
            if check:
                check()
            # Russia is one ordinary search filtered by country; Europe and the USA go city by city.
            return app.state.upstream.search_region(broad) if request.region in REGION_CITIES and not request.destination else app.state.upstream.search(broad)
        return await cache.get_or_create(key, load, refresh=request.force_refresh)

    async def search(request: SearchRequest, check=None, pool=None, *, weekend_only=False, friday=None):
        result = await source(request, check)
        trips = result.offers if request.destination else [
            offer for offer in result.offers if offer.city_code not in season_pages.SEARCH_ONLY
        ]
        if pool is not None:
            # Unfiltered trips of this search (any budget, length or transfers), for hints beyond the visitor's filters.
            pool.extend(trips)
        # A valid cached response can become stale before TTL expires.
        offers = []
        candidates_for_dates = showcase.weekend_trips(trips, friday) if weekend_only or friday else trips
        for offer in candidates_for_dates:
            if not matches(offer, request, now()):
                continue
            candidates = app.state.rating_data.get(offer.city_code, [])
            values = [evaluate(offer, request.trip_preferences, now())]
            values.extend(evaluate(offer, request.trip_preferences, now(), candidate) for candidate in candidates)
            rating = min(values, key=lambda value: len(value.missing))
            # A cheaper/more complete quote must not erase a serious active warning.
            warnings = [value for value in values if value.suitability in ('avoid', 'warning')]
            if warnings:
                strongest = min(warnings, key=lambda value: 0 if value.suitability == 'avoid' else 1)
                rating.suitability = strongest.suitability
                rating.reasons = list(dict.fromkeys(strongest.reasons[:1] + rating.reasons))
                rating.evidence.extend(e for e in strongest.evidence if e not in rating.evidence)
                if rating.suitability == 'avoid':
                    rating.score = None
                    rating.preliminary_score = None
                elif rating.safety_score is not None:
                    rating.safety_score = min(50, rating.safety_score)
                    if rating.score is not None:
                        rating.score = round_int(.45 * rating.budget_score + .25 * rating.road_score + .2 * rating.safety_score + .1 * rating.conditions_score)
            offers.append(offer.model_copy(update={'trip_rating': rating}))
        return result.model_copy(update={'offers': offers})
    @app.get('/api/v1/rating/status')
    async def rating_status():
        return {'version': 'trip-v1.0', 'evidence_feed': app.state.rating_data_status,
                'gpm_city_configured': bool(settings.gpm_key),
                'entry_status': 'Условия въезда не проверены'}

    @app.get('/api/v1/trip-weather/{code}')
    async def trip_weather(code: str):
        forecast = await app.state.trip_weather.forecast(code)
        return JSONResponse(forecast, headers={'Cache-Control': 'public, max-age=900, s-maxage=10800' if forecast else 'public, max-age=60'})

    @app.post('/api/v1/cities/insights')
    async def city_insights(request: InsightRequest):
        limiter.check()
        # Separate from airfare search; partial source failures remain visible.
        return await app.state.city_insights.build(request)

    @app.post('/api/v1/search', response_model=SearchResponse)
    async def search_endpoint(request: SearchRequest):
        return await search(request, limiter.check)

    async def search_weekend(request, friday):
        """В месячной выдаче и в поиске по датам встречаются разные рейсы. Используем тот же кеш, что и на главной."""
        if request.departure_date or friday.weekday() != 4 or friday.isoformat()[:7] != request.month:
            raise SearchError('validation', 'Выберите пятницу в месяце поиска.', 422)
        queries = [request]
        # Поиск по региону сам опрашивает несколько десятков городов. Для него оставляем один запрос.
        if request.destination or request.region not in REGION_CITIES:
            for start, end in showcase.weekend_pairs(friday):
                queries.append(request.model_copy(update={
                    'month': start.isoformat()[:7], 'departure_date': start.isoformat(), 'return_date': end.isoformat(),
                }))
        async def fetch(query):
            try:
                return await search(query, limiter.check, friday=friday)
            except SearchError as error:
                return error

        results = await asyncio.gather(*(fetch(query) for query in queries))
        found = [result for result in results if isinstance(result, SearchResponse)]
        if not found:
            raise results[0]
        by_id = {}
        for result in found:
            for offer in result.offers:
                if offer.id not in by_id or offer.price_minor < by_id[offer.id].price_minor:
                    by_id[offer.id] = offer
        warnings = list(dict.fromkeys(warning for result in found for warning in result.warnings))
        if len(found) < len(results):
            warnings.append('Удалось проверить только часть рейсов на эти выходные.')
        return SearchResponse(offers=list(by_id.values()), received_at=min(result.received_at for result in found),
                              incomplete=len(found) < len(results) or any(result.incomplete for result in found), warnings=warnings)

    @app.get('/api/v1/search/web')
    async def web_search_endpoint(budget: int | None = None, month: str = '', dep: str | None = None, ret: str | None = None, region: str = 'any',
                                  weekend: str = '1', direct: str = '0', fc: str | None = None, to: str | None = None, tc: str | None = None,
                                  origin: str = Query(alias='from'), friday: date | None = None):
        # The site's search: the page's own URL parameters, a GET so the CDN shares one answer per query among visitors,
        # and only the rating fields the page shows (the full rating is ~80% of an offer).
        try:
            request = SearchRequest(origin=origin, origin_city_code=fc, destination=to, destination_city_code=tc, region=region,
                month=dep[:7] if dep else month, departure_date=dep, return_date=ret, max_budget_minor=budget * 100 if budget is not None else None,
                weekend_only=False, direct_only=direct == '1')
        except ValidationError:
            raise SearchError('validation', 'Проверьте аэропорты, даты и бюджет.', 422) from None
        pool = []
        # У сайта и главной одно правило по прилёту домой. Мобильное API сохраняет фильтр по датам вылетов.
        if friday:
            result = await search_weekend(request, friday)
        else:
            result = await search(request, limiter.check, pool, weekend_only=not dep and weekend != '0')
        compact = {'outbound_segments', 'inbound_segments'}
        body = result.model_dump(mode='json', exclude={'offers': {'__all__': compact}})
        for offer in body['offers']:
            if offer['trip_rating']:
                offer['trip_rating'] = {key: offer['trip_rating'][key] for key in ('score', 'preliminary_score')}
        # Hint «back later, cheaper»: offer id → the longer, cheaper trip. Not tied to the weekend filter on purpose.
        body['longer'] = {offer_id: trip.model_dump(mode='json', exclude=compact) for offer_id, trip in longer_stays(result.offers, pool, request, now()).items()}
        return JSONResponse(body, headers={'Cache-Control': 'public, max-age=60, s-maxage=600, stale-while-revalidate=600'})

    @app.post('/api/v1/search/batch', response_model=BatchSearchResponse)
    async def batch_endpoint(request: BatchSearchRequest):
        # One bounded user action: up to seven route/date pairs, two in parallel.
        limiter.check()
        slots = asyncio.Semaphore(2)
        async def one(query):
            async with slots:
                try:
                    return BatchSearchItem(result=await search(query))
                except SearchError as error:
                    return BatchSearchItem(error=error.message)
        return BatchSearchResponse(results=await asyncio.gather(*(one(query) for query in request.queries)))

    @app.get('/go')
    async def go(u: str = '', s: str = ''):
        # The only outbound redirect: an exact Aviasales flight or hotel search URL, or its Travelpayouts partner link.
        # s is an optional click label for partner reports; anything but a short slug is dropped.
        try:
            if len(u) > 1000:
                raise ValueError('link')
            ticket = False
            try:
                url = safe_search_url(u)
                ticket = True
            except ValueError:
                try:
                    url = safe_hotel_url(u)
                except ValueError:
                    if u.startswith('https://experience.tripster.ru/'):
                        url = safe_tour_url(u, tour_paths)
                    else:
                        url = safe_stay_url(u, catalog.ostrovok_urls)
        except ValueError:
            raise SearchError('validation', 'Эта партнёрская ссылка не поддерживается.', 422) from None
        label = s if re.fullmatch(r'[a-z0-9-]{1,32}', s) else ''
        target = await app.state.upstream.partner_link(url, label) or url
        # The converter returns success even when tp.media rejects the subsequent
        # browser request with 403. Preserve the validated search, including fare details.
        if ticket and urlsplit(target).hostname == 'tp.media':
            target = url
        return RedirectResponse(target, status_code=302, headers={'Cache-Control': 'no-store'})

    # --- Главная-витрина (этап 3): один адрес на город вылета, кешируется как поиск ---
    def data_file(name, default):
        path = WEB_DIR / 'data' / name
        return json.loads(path.read_text()) if path.exists() else default
    tour_paths = frozenset(f'/experience/{slug}/' for slug in data_file('tripster-cities.json', {}).values())
    holidays = data_file('holidays.json', None)
    calendar_ru = showcase.load_calendar(holidays) if holidays else showcase.Calendar()
    guides = data_file('city-guides.json', {})
    compact = {'outbound_segments', 'inbound_segments', 'trip_rating', 'partner_url', 'source', 'currency', 'availability'}

    def live_ticket(offer, moment):
        return (offer.city_code not in season_pages.SEARCH_ONLY
                and offer.departure_at > moment and offer.availability != 'unavailable'
                and (offer.expires_at is None or offer.expires_at > moment))

    def departure_row(items):
        return dict(key='hot', title='Ближайшие вылеты', hint='', kind='pass', items=items)

    def web_query(origin, request, price_minor):
        """Параметры поиска сайта, который находит эту поездку: для «Поделиться» и открытия по ссылке."""
        params = {'from': origin['iata']}
        if origin['all']:
            params['fc'] = origin['code']
        if request.destination:
            params.update(to=request.destination, tc=request.destination_city_code)
        if request.departure_date:
            params.update(dep=request.departure_date, ret=request.return_date)
        else:
            params.update(month=request.month, weekend='0')
        params['budget'] = min(500000, max(5000, math.ceil(price_minor / 100000) * 1000))
        return urlencode(params)

    # До выбора города у всех одна лента. Не запускаем полную сборку витрины для каждого города.
    departure_cache = TTLCache(ttl=600, capacity=12)

    @app.get('/api/v1/departures')
    async def departures(origin: str | None = Query(None, alias='from'), fc: str | None = None):
        moment = now()
        chosen = origin_for(origin, fc) if origin else None
        if (origin is not None or fc is not None) and not chosen:
            raise SearchError('validation', 'Выберите город вылета из справочника.', 422)
        origins = [chosen] if chosen else [catalog.origin_by_code[code] for code in ('MOW', 'LED', 'SVX')]

        async def sample(origin, month):
            query = SearchRequest(origin=origin['iata'], origin_city_code=origin['code'] if origin['all'] else None,
                                  month=month, weekend_only=False, max_budget_minor=50000000)
            async def load():
                pages_limiter.check()
                async with asyncio.timeout(5):
                    return await app.state.upstream.search(query, page_limit=1, row_limit=500)
            try:
                result = await departure_cache.get_or_create((origin['iata'], origin['all'], month), load)
            except (SearchError, TimeoutError):
                return []
            return [(offer, query) for offer in result.offers if live_ticket(offer, moment)]

        async def per_origin(origin):
            today = moment.astimezone(ZoneInfo(BY_IATA[origin['iata']]['timezone'])).date()
            months = sorted({(today + timedelta(days=n)).strftime('%Y-%m') for n in (1, showcase.HOT_DAYS)})
            batches = await asyncio.gather(*(sample(origin, month) for month in months))
            found = {offer.id: (offer, query) for batch in batches for offer, query in batch}
            best = showcase.nearby_departures((offer for offer, _ in found.values()), today)
            return [(offer, origin, found[offer.id][1]) for offer in best[:showcase.ROW_MAX]]

        groups = await asyncio.gather(*(per_origin(origin) for origin in origins))
        # Чередуем города вылета, без повторных фотографий одного направления.
        offers, seen = {}, set()
        queues = [iter(group) for group in groups]
        for _ in range(max(map(len, groups))):
            for queue in queues:
                entry = next((item for item in queue if item[0].city_code not in seen), None)
                if not entry or len(offers) >= showcase.ROW_MAX:
                    continue
                offer, origin, query = entry
                seen.add(offer.city_code)
                offers[offer.id] = offer.model_dump(mode='json', exclude=compact) | {'q': web_query(origin, query, offer.price_minor)}
        rows = [departure_row(list(offers))] if len(offers) >= showcase.ROW_MIN else []
        ttl = 600 if rows and all(groups) else 60
        return JSONResponse({'origin': city_pages.origin_public(chosen) if chosen else None,
                             'rows': rows, 'offers': offers if rows else {}, 'notes': {}, 'usual': {}},
                            headers={'Cache-Control': f'public, max-age=30, s-maxage={ttl}, stale-while-revalidate=60'})

    async def build_home(origin):
        moment = now()
        airport = BY_IATA[origin['iata']]
        today = moment.astimezone(ZoneInfo(airport['timezone'])).date()
        calendar = calendar_ru if airport['country_code'] == 'RU' else showcase.Calendar()
        base = dict(origin=origin['iata'], origin_city_code=origin['code'] if origin['all'] else None, max_budget_minor=50000000, weekend_only=False)
        horizon = today.year * 12 + today.month + 5
        def exact(start, end):
            if start < today or start.year * 12 + start.month > horizon:
                return None
            return SearchRequest(month=start.strftime('%Y-%m'), departure_date=start.isoformat(), return_date=end.isoformat(), **base)
        fridays = showcase.upcoming_fridays(today)
        window = showcase.next_window(calendar, today) if calendar.period else None
        requests = [SearchRequest(month=month, **base) for month in city_pages.month_keys(today)[:2]]
        requests += [exact(a, b) for friday in fridays for a, b in showcase.weekend_pairs(friday)]
        requests += [exact(a, b) for a, b in (showcase.window_pairs(window, calendar) if window else [])]
        slots = asyncio.Semaphore(6)
        async def fetch(request):
            async with slots:
                try:
                    return request, await source(request)
                except SearchError:
                    return request, None
        async def run(batch, timeout):
            done, pending = await asyncio.wait([asyncio.create_task(fetch(request)) for request in batch if request], timeout=timeout)
            return [task.result() for task in done], bool(pending)
        found, late = await run(requests, 15)
        if not any(result for _, result in found):
            raise SearchError('upstream_http', 'Не удалось собрать подборки. Попробуйте позже.', 503)
        pool, origin_of, received = {}, {}, []
        def collect(results):
            for request, result in results:
                if not result:
                    continue
                received.append(result.received_at)
                for offer in result.offers:
                    if live_ticket(offer, moment) and (offer.id not in pool or offer.price_minor < pool[offer.id].price_minor):
                        pool[offer.id], origin_of[offer.id] = offer, request
        collect(found)
        offers = list(pool.values())
        rows, notes = [], {}
        for number, friday in enumerate(fridays):
            title = ('На эти выходные' if today.weekday() < 5 else 'На ближайшие выходные') if number == 0 else 'На следующие выходные'
            rows.append(dict(key=f'weekend{number + 1}', title=title, friday=friday.isoformat(), hint=f'{showcase.date_span(friday, friday + timedelta(days=2))}',
                             items=showcase.one_per_city(showcase.weekend_trips(offers, friday))))
        if window:
            trips = showcase.window_trips(offers, window, calendar)
            leave = {offer.id: days for offer, days in trips}
            items = showcase.one_per_city([offer for offer, _ in trips])
            notes.update({offer.id: {'leave': leave[offer.id], 'trip': showcase.nights(offer) + 1} for offer in items})
            length = (window[1] - window[0]).days + 1
            title = 'Новогодние каникулы' if any(day.month == 1 and day.day == 1 for day in (window[0] + timedelta(days=n) for n in range(length))) else 'Длинные выходные'
            rows.append(dict(key='holidays', title=title, hint=f'{showcase.date_span(*window)}: {length} {showcase.plural(length, "день", "дня", "дней")} отдыха подряд', items=items))
        tiers = showcase.budget_tiers(offers)
        budget = [dict(key=f'budget{upper}', title=f'До {upper:,} ₽'.replace(',', '\u00a0'),
                       hint='Туда и обратно на одного' if not lower else f'От {lower:,} до {upper:,} ₽ туда и обратно'.replace(',', '\u00a0'), items=items)
                  for lower, upper, items in tiers]
        goals = {key: dict(key=key, title=title, hint=hint, items=showcase.tagged(offers, set(CITY_TAGS.get(key, []))))
                 for key, title, hint in (('sea', 'К морю', 'Города на морском побережье'), ('mountains', 'Горы и природа', 'Горы, озёра, заповедная природа рядом'),
                                          ('food', 'Гастрономия', 'Где стоит попробовать местную кухню'))}
        city_break = dict(key='city2', title='Город на два дня', hint='1–2 ночи, перелёт до 4 часов, есть наши заметки о городе', items=showcase.city_break(offers, guides))
        rows += [budget[0], goals['sea'], budget[1], goals['mountains'], city_break, goals['food'], budget[2], budget[3]]
        # Страницам «Куда улететь» нужны и короткие подборки (честно с пометкой «мало вариантов») — до отбора по порогу.
        scenario_rows = {row['key']: row for row in rows if row['key'] in ('weekend1', 'weekend2', 'holidays')}
        rows = [row for row in rows if len(row['items']) >= showcase.ROW_MIN]
        # Вторая ступень: поиск маршрута на месяц — для кандидатов в «Горячие билеты» и первых карточек подборок.
        targets = {}
        for offer in showcase.hot_candidates(offers, today) + [offer for depth in range(6) for row in rows for offer in row['items'][depth:depth + 1]]:
            key = (offer.city_code, offer.departure_at.strftime('%Y-%m'))
            if key not in targets and len(targets) < 24:
                targets[key] = SearchRequest(month=key[1], destination=offer.destination_airport, destination_city_code=offer.city_code, **base)
        routes, late_routes = await run(list(targets.values()), 6)
        route_offers = [offer for _, result in routes if result for offer in result.offers if live_ticket(offer, moment)]
        usual = showcase.usual_prices(route_offers)
        collect(routes)
        hot = showcase.hot_tickets(list(pool.values()), usual, today)
        if len(hot) < 6:
            # Сначала подтверждённые выгодные рейсы. Для остальных скидку не заявляем.
            cities = {offer.city_code for offer in hot}
            hot.extend(offer for offer in showcase.nearby_departures(pool.values(), today) if offer.city_code not in cities)
        if len(hot) >= showcase.ROW_MIN:
            rows.insert(0, departure_row(hot))
        shown = {offer.id: offer for row in rows for offer in row['items'][:showcase.ROW_MAX]}
        body = {
            'origin': city_pages.origin_public(origin), 'today': today.isoformat(), 'complete': not late and not late_routes,
            'received_at': min(received).isoformat(),
            'rows': [{'key': row['key'], 'title': row['title'], 'hint': row['hint'], 'kind': row.get('kind', 'stamp'), 'friday': row.get('friday'),
                      'items': [offer.id for offer in row['items'][:showcase.ROW_MAX]]} for row in rows],
            'offers': {offer_id: offer.model_dump(mode='json', exclude=compact) | {'q': web_query(origin, origin_of[offer_id], offer.price_minor)} for offer_id, offer in shown.items()},
            'notes': {offer_id: note for offer_id, note in notes.items() if offer_id in shown},
            'usual': {f'{city}|{month}|{part}': list(value) for (city, month, part), value in usual.items()},
        }
        prices = {offer.id: (offer.price_minor, offer.received_at.isoformat()) for offer in pool.values()}
        # Страницы «Куда улететь до N ₽»: все города, где лучшая поездка на 1–7 ночей укладывается в бюджет (до 40, дешевле — выше).
        best = showcase.one_per_city([offer for offer in pool.values() if showcase.row_trip(offer)])
        dump = lambda offer: offer.model_dump(mode='json', exclude=compact) | {'q': web_query(origin, origin_of[offer.id], offer.price_minor)}
        pages = {'budget': {upper: [dump(offer) for offer in best if offer.price_minor <= upper * 100][:40] for upper in showcase.BUDGET_TIERS},
                 'rows': {key: {'title': row['title'], 'hint': row['hint'], 'items': [dump(offer) for offer in row['items'][:showcase.ROW_MAX]]} for key, row in scenario_rows.items()},
                 'notes': notes}
        return body, prices, pages

    # Готовая главная живёт дольше, чем считается свежей: первые 10 минут — свежая; до 6 часов (в пределах тех же суток)
    # её отдают сразу, а новую собирают в фоне. Сборка без кеша — 4–8 секунд; ждёт её только первый посетитель
    # после перезапуска сервера (после выкладки сайт прогревается: scripts/warm_home.sh).
    HOME_FRESH, HOME_KEEP, HOME_ORIGINS = timedelta(minutes=10), timedelta(hours=6), 20
    # Свой предел сборок: их запрашивают и посетители, и страницы «Куда улететь» (поисковики обходят их пачками).
    # Одна сборка — до ~40 обращений к источнику, 20 сборок в минуту укладываются в его предел вместе с поиском.
    home_limiter = RateLimiter(20)
    home_store, home_builds = {}, {}

    def rebuild_home(origin, key, today):
        if key not in home_builds:
            async def run():
                try:
                    home_limiter.check()
                    body, prices, pages = await build_home(origin)
                    home_store.pop(key, None)
                    home_store[key] = (now(), today, body, prices, pages)
                    while len(home_store) > HOME_ORIGINS:
                        home_store.pop(next(iter(home_store)))
                finally:
                    home_builds.pop(key, None)
            task = asyncio.create_task(run())
            # Фоновую сборку никто не ждёт: её ошибка не должна теряться молча в журнале как «не прочитанная».
            task.add_done_callback(lambda done: done.cancelled() or done.exception())
            home_builds[key] = task
        return home_builds[key]

    async def home_for(origin):
        key = (origin['iata'], origin['all'])
        today = now().astimezone(ZoneInfo(BY_IATA[origin['iata']]['timezone'])).date().isoformat()
        entry = home_store.get(key)
        usable = entry is not None and entry[1] == today and now() - entry[0] < HOME_KEEP
        # Неполная сборка (источник не успел ответить) свежа только минуту — потом пересобираем в фоне.
        fresh = HOME_FRESH if usable and entry[2]['complete'] else timedelta(minutes=1)
        if usable and now() - entry[0] < fresh:
            return entry[2:]
        task = rebuild_home(origin, key, today)
        if usable:
            return entry[2:]  # устаревшая, но сегодняшняя — сразу; дата цен в ней своя и показывается
        await asyncio.shield(task)
        return home_store[key][2:]

    @app.get('/api/v1/home')
    async def home_endpoint(origin: str = Query(alias='from'), fc: str | None = None):
        chosen = origin_for(origin, fc)
        if not chosen:
            raise SearchError('validation', 'Выберите город вылета из справочника.', 422)
        body, _, _ = await home_for(chosen)
        # CDN: 10 минут свежая, потом сутки отдаёт прежнюю и сам обновляет её в фоне.
        cache_control = 'public, max-age=60, s-maxage=600, stale-while-revalidate=86400' if body['complete'] else 'public, max-age=30, s-maxage=60, stale-while-revalidate=600'
        return JSONResponse(body, headers={'Cache-Control': cache_control})

    @app.get('/api/v1/home/prices')
    async def home_prices(origin: str = Query(alias='from'), fc: str | None = None, ids: str = ''):
        """Цены тех же самых поездок сейчас — для «Продолжить планирование». Не найдена — значит, её нет в свежих находках."""
        chosen, wanted = origin_for(origin, fc), [value for value in ids.split(',') if value][:8]
        if not chosen or not wanted or not all(re.fullmatch(r'[0-9a-f]{32}', value) for value in wanted):
            raise SearchError('validation', 'Проверьте список поездок.', 422)
        _, prices, _ = await home_for(chosen)
        found = {value: {'price_minor': prices[value][0], 'received_at': prices[value][1]} for value in wanted if value in prices}
        return JSONResponse({'prices': found}, headers={'Cache-Control': 'private, max-age=300'})

    # --- Страницы городов и маршрутов: готовый HTML (этап 4) ---
    page_cache = 'public, max-age=60, s-maxage=600, stale-while-revalidate=86400'
    def not_found():
        missing = WEB_DIR / '404.html'
        return HTMLResponse(missing.read_text() if missing.exists() else 'Не найдено', status_code=404)

    def origin_for(iata, fc=None):
        airport = BY_IATA.get(iata or '')
        if not airport or not airport['timezone'] or (fc and fc != airport['city_code']):
            return None
        known = catalog.origin_by_code.get(airport['city_code'])
        if known and known['iata'] == iata and known['all'] == bool(fc):
            return known
        return {'code': airport['city_code'], 'iata': iata, 'all': bool(fc), 'name': airport['city'], 'from': (known or {}).get('from') or f'города {airport["city"]}'}

    async def city_quotes(city, origin):
        moment = now()
        months = city_pages.month_keys(moment.astimezone(ZoneInfo(BY_IATA[origin['iata']]['timezone'])))
        async def one(month):
            request = SearchRequest(origin=origin['iata'], origin_city_code=origin['code'] if origin['all'] else None, destination=city['airport'],
                                    destination_city_code=city['code'], month=month, weekend_only=False, max_budget_minor=50000000)
            try:
                return month, await source(request, pages_limiter.check)
            except SearchError:
                return month, None
        done, pending = await asyncio.wait([asyncio.create_task(one(month)) for month in months], timeout=8)
        results = dict(task.result() for task in done)
        found = {month: result.offers for month, result in results.items() if result}
        received = [result.received_at for result in results.values() if result]
        cheapest = city_pages.cheapest_by_month(found, moment)
        # Не все месяцы ответили — короткий кеш, чтобы недостающее появилось быстро.
        complete = len(found) == len(months) and not any(r.incomplete for r in results.values())
        cache = page_cache if complete else 'public, max-age=30, s-maxage=60'
        return cheapest, min(received) if received else moment, cache, complete, months

    async def city_fares(city, origin, fixed=False):
        cheapest, received, cache, complete, months = await city_quotes(city, origin)
        return city_pages.fares(catalog, city, origin, cheapest, received, months, complete, fixed), cache

    weekend_hotels = data_file('stay-catalog.json', {})

    async def refresh_safety():
        if os.getenv('VERCEL') or os.getenv('AVIATOR_SAFETY_UPDATES') == '1':
            await app.state.safety_updates.refresh()

    @app.get('/api/v1/safety/{code}')
    async def safety_record(code: str):
        if code not in safety_db.REGISTRY:
            raise SearchError('validation', 'Такого города в справочнике пока нет.', 404)
        await refresh_safety()
        return JSONResponse(safety_db.record(code), headers={'Cache-Control': page_cache})

    @app.get('/weekend/{code}', response_class=HTMLResponse)
    async def personal_weekend(code: str, month: int | None = Query(None, ge=1, le=12),
                               year: int | None = Query(None, ge=2000, le=2100),
                               profile: str = Query('balanced', pattern='^(balanced|budget|culture|walk)$'),
                               temperature: str | None = Query(None, pattern='^(cool|mild|warm|beach)$')):
        city = season_pages.CITIES.get(code)
        if not city:
            return not_found()
        await refresh_safety()
        today = now().astimezone(ZoneInfo(city['timezone'] or 'UTC')).date()
        month = month or today.month
        year = city_rating.target_year(month, year, today)
        cc = city['country_code']
        slug = season_pages.ADVICE.get(cc, {}).get('fcdo')
        advice = {}
        if cc != 'RU' and slug:
            advice = await app.state.city_insights.safety({'advice_slug': slug})
        return HTMLResponse(weekend_page.page(code, month, year, today, profile, temperature,
                                              advice, weekend_hotels, photo=code in photos),
                            headers={'Cache-Control': 'no-store'})

    @app.get('/season/', response_class=HTMLResponse)
    async def season_index(month: int | None = Query(None, ge=1, le=12), q: str = Query('', max_length=100),
                           full: bool = False, page: int = Query(1, ge=1, le=10000)):
        moment = now()
        today = moment.date()
        current = month or moment.astimezone(ZoneInfo('Europe/Moscow')).month
        checked = {}
        if full:
            year = city_rating.target_year(current, None, today)
            counts = city_rating.coverage_index(year, today)
            for code in season_pages.matching_codes(q):
                if (counts[code][current - 1] == "4" or weekend.factors.daily_available(code, today, year, current)) and season_pages.CITIES[code]["country_code"] != "RU":
                    checked[code] = monthly_city_rating(code, current, year)
            if checked:
                checked = dict(zip(checked, await asyncio.gather(*checked.values())))
        return HTMLResponse(season_pages.directory(catalog, current, q, today, photos, full, page, checked),
                            headers={'Cache-Control': page_cache})

    async def monthly_city_rating(code, month, year):
        await refresh_safety()
        today = now().date()
        data = city_rating.report(code, month, year, today)
        cc = season_pages.CITIES[code]['country_code']
        slug = season_pages.ADVICE.get(cc, {}).get('fcdo')
        advice = {}
        if cc != 'RU' and slug and (data['available'] >= 2 or code in city_rating.EVIDENCE
                                    or weekend.factors.daily_available(code, today, data['year'], month)):
            advice = await app.state.city_insights.safety({'advice_slug': slug})
        data['weekend'] = weekend.overview(data, today, advice)
        return await city_rating.check_advice(data, app.state.city_insights, advice)

    @app.get('/api/v1/city-rating-index')
    async def rating_index(year: int | None = Query(None, ge=2000, le=2100), badges: bool = False):
        today = now().date()
        counts = city_rating.coverage_index(year, today)
        # Card eligibility includes independently sourced daily costs. Keep the
        # original four-component index and its cached object unchanged.
        if badges:
            counts = counts.copy()
            for code in weekend.factors.DAILY.keys() & season_pages.NORMALS.keys():
                counts[code] = ''.join(
                    '2' if value == '1' and weekend.factors.daily_available(
                        code, today, city_rating.target_year(month, year, today), month) else value
                    for month, value in enumerate(counts[code], 1))
        return JSONResponse(counts, headers={'Cache-Control': page_cache})

    @app.get('/api/v1/city-rating/{code}')
    async def city_rating_details(code: str, month: int = Query(ge=1, le=12),
                                  year: int | None = Query(None, ge=2000, le=2100)):
        if code not in season_pages.CITIES:
            raise SearchError('validation', 'Такого города в справочнике пока нет.', 404)
        return JSONResponse(await monthly_city_rating(code, month, year),
                            headers={'Cache-Control': 'public, max-age=60, s-maxage=600'})

    @app.get('/season/compare/', response_class=HTMLResponse)
    async def city_comparison(q: str = Query('', max_length=100), page: int = Query(1, ge=1, le=10000),
                              region: str = Query('all', pattern='^(all|ru|world)$')):
        return HTMLResponse(city_rating.comparison_directory(q, page, now().date(), region), headers={'Cache-Control': page_cache})

    @app.get('/season/{code}', response_class=HTMLResponse)
    async def season_city(code: str, month: int | None = Query(None, ge=1, le=12), mode: str = '',
                          year: int | None = Query(None, ge=2000, le=2100),
                          departure: str | None = Query(None, alias='from'), fc: str | None = None):
        city = season_pages.CITIES.get(code)
        if not city:
            return not_found()
        origin = origin_for(departure, fc)
        if origin and origin['code'] == code:
            origin = None
        current = month or now().astimezone(ZoneInfo(city['timezone'] or 'UTC')).month
        rating = await monthly_city_rating(code, current, year)
        other_month = None
        if rating["year"] == 2026 and current in (11, 12):
            other_month = await monthly_city_rating(code, 12 if current == 11 else 11, 2026)
        return HTMLResponse(season_pages.city_page(catalog, code, current, mode, origin, rating, year, now().date(), other_month, photo=code in photos),
                            headers={'Cache-Control': page_cache})

    @app.get('/api/v1/season/{code}/fares')
    async def season_fares(code: str, origin: str = Query(alias='from'), fc: str | None = None):
        airport, chosen = season_pages.CITIES.get(code), origin_for(origin, fc)
        if not airport or not chosen or code == chosen['code']:
            raise SearchError('validation', 'Выберите два разных города.', 422)
        # The last airport in the directory can be a secondary one (VNY for LAX).
        iata = code if BY_IATA.get(code, {}).get('city_code') == code else airport['iata']
        city = catalog.by_code.get(code) or {'code': code, 'airport': iata}
        if not all(re.fullmatch('[A-Z]{3}', value) for value in (city['airport'], code, chosen['iata'], chosen['code'])):
            return JSONResponse({'origin': city_pages.origin_public(chosen), 'month_fares': {}, 'unsupported': True}, headers={'Cache-Control': page_cache})
        cheapest, _, cache, complete, months = await city_quotes(city, chosen)
        rows = {month: {'minor': o.price_minor, 'url': city_pages.search_link(chosen, city, month, o.price_minor),
                        'received': o.received_at.isoformat()} for month, o in cheapest.items()}
        return JSONResponse({'origin': city_pages.origin_public(chosen), 'month_fares': rows,
                             'complete': complete, 'search_urls': {
                                 m: city_pages.search_link(chosen, city, m) for m in months
                             }}, headers={'Cache-Control': cache})

    @app.get('/api/v1/season-scores')
    async def season_scores():
        return JSONResponse(season_pages.score_index(), headers={'Cache-Control': 'public, max-age=86400'})

    @app.get('/api/v1/season/{code}/advice')
    async def season_advice(code: str):
        city = season_pages.CITIES.get(code)
        slug = season_pages.ADVICE.get((city or {}).get('country_code'), {}).get('fcdo')
        if not slug:
            return JSONResponse({'status': 'unavailable'})
        result = await app.state.city_insights.safety({'advice_slug': slug})
        return JSONResponse(result, headers={'Cache-Control': 'public, max-age=60, s-maxage=600'})

    @app.get('/api/v1/destinations')
    def destinations_index(month: str = ''):
        today = now().astimezone(ZoneInfo('Europe/Moscow')).date()
        months = city_pages.month_keys(today)
        data = destinations.directory(catalog, photos, CITY_TAGS, today, month if month in months else months[0])
        return JSONResponse(data, headers={'Cache-Control': page_cache})

    @app.get('/api/v1/destinations/ratings')
    async def destination_ratings(month: str):
        months = city_pages.month_keys(now().astimezone(ZoneInfo('Europe/Moscow')).date())
        year, current = map(int, (month if month in months else months[0]).split('-'))
        today = now().date()
        codes = sorted(c for c in weekend.factors.DAILY if weekend.factors.daily_available(c, today, year, current))
        reports = await asyncio.gather(*(monthly_city_rating(c, current, year) for c in codes), return_exceptions=True)
        return JSONResponse({c: {k: report['weekend'][k] for k in ('score', 'coverage')}
                             for c, report in zip(codes, reports)
                             if isinstance(report, dict) and report['weekend']['score'] is not None},
                            headers={'Cache-Control': page_cache})

    @app.get('/city/', response_class=HTMLResponse)
    async def city_index(q: str = Query('', max_length=100), region: str = Query('all', pattern='^(all|ru|abroad|EU|AS|AM|AF|OC)$'),
                         guide: bool = False, page: int = Query(1, ge=1, le=10000), country: str = ''):
        return HTMLResponse(city_pages.index_page(catalog, q, region, guide, page, photos=photos, country=country), headers={'Cache-Control': page_cache})

    @app.get('/city/{name}', response_class=HTMLResponse)
    async def city_page(name: str, departure: str | None = Query(None, alias='from'), fc: str | None = None, month: str = ''):
        city = catalog.by_slug.get(name)
        if not city:
            return not_found()
        origin = origin_for(departure, fc)
        today = now().astimezone(ZoneInfo('Europe/Moscow')).date()
        periods = city_pages.month_keys(today)
        period = month if month in periods else periods[0]
        if not origin or origin['code'] == city['code']:
            return HTMLResponse(city_pages.page(catalog, city, period=period, today=today), headers={'Cache-Control': page_cache})
        parts, cache_control = await city_fares(city, origin)
        return HTMLResponse(city_pages.page(catalog, city, origin, parts, period=period, today=today), headers={'Cache-Control': cache_control})

    @app.get('/api/v1/stays/{hotel_id}/map.png')
    async def stay_map(hotel_id: str, request: Request):
        maps = app.state.stay_maps
        if hotel_id not in maps.points or request.url.query or request.headers.get('sec-fetch-site') == 'cross-site':
            return Response(status_code=404, headers={'Cache-Control': 'no-store'})
        try:
            image = await maps.thumbnail(hotel_id)
        except MapUnavailable:
            return Response(status_code=204, headers={'Cache-Control': 'no-store'})
        return Response(image, media_type='image/png', headers={
            'Cache-Control': 'public, max-age=86400, s-maxage=604800',
            'Cross-Origin-Resource-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff',
        })

    @app.get('/stays/{name}/weekend')
    async def weekend_stays(name: str):
        city = catalog.by_slug.get(name)
        if not city or city['code'] not in catalog.hotels:
            return not_found()
        today = now().astimezone(ZoneInfo(city['timezone'])).date()
        friday = today + timedelta(days=(4 - today.weekday()) % 7 or 7)
        query = urlencode({
            'service': 'stays', 'stay-city': city['code'], 'checkin': friday,
            'checkout': friday + timedelta(days=2), 'adults': 2,
        })
        return RedirectResponse(f'/?{query}', status_code=302, headers={'Cache-Control': 'no-store'})

    @app.get('/route/{path}', response_class=HTMLResponse)
    async def route_page(path: str):
        found = catalog.route(path)
        if not found:
            return not_found()
        origin, city = found
        parts, cache_control = await city_fares(city, origin, fixed=True)
        return HTMLResponse(city_pages.page(catalog, city, origin, parts, route=True), headers={'Cache-Control': cache_control})

    @app.get('/api/v1/city/{code}')
    async def city_fares_endpoint(code: str, origin: str = Query(alias='from'), fc: str | None = None):
        city, chosen = catalog.by_code.get(code), origin_for(origin, fc)
        if not city or not chosen:
            raise SearchError('validation', 'Выберите город из списка.', 422)
        if chosen['code'] == city['code']:
            raise SearchError('validation', 'Города вылета и назначения должны различаться.', 422)
        parts, cache_control = await city_fares(city, chosen)
        return JSONResponse({'origin': city_pages.origin_public(chosen), **{key: parts[key] for key in ('price', 'months', 'stay', 'has_prices')}},
                            headers={'Cache-Control': cache_control})

    # --- Страницы-сценарии: «Куда улететь из Москвы до 10 000 ₽», «на выходные», «на праздники» ---
    manifest = WEB_DIR / 'photos' / 'manifest.json'
    photos = frozenset(json.loads(manifest.read_text())) if manifest.exists() else frozenset()
    scenario_origins = [catalog.origin_by_code[code] for code in scenario_pages.ORIGINS if code in catalog.origin_by_code]

    @app.get('/kuda/', response_class=HTMLResponse)
    async def scenario_index():
        return HTMLResponse(scenario_pages.index_page(scenario_origins), headers={'Cache-Control': page_cache})

    @app.get('/kuda/{place}')
    async def scenario_origin(place: str):
        origin = catalog.origin_by_slug.get(place)
        return RedirectResponse(f'/kuda/#{place}', status_code=301) if origin and origin in scenario_origins else not_found()

    @app.get('/kuda/{place}/{scenario}', response_class=HTMLResponse)
    async def scenario_page(place: str, scenario: str):
        origin = catalog.origin_by_slug.get(place)
        if not origin or origin not in scenario_origins or scenario not in scenario_pages.SCENARIOS:
            return not_found()
        try:
            body, _, pages = await home_for(origin)
        except SearchError:
            return HTMLResponse('<!doctype html><meta charset="utf-8"><title>Подборки временно недоступны — Aviator</title><p>Подборки временно недоступны. Попробуйте через минуту или <a href="/">поиск на главной</a>.</p>',
                                status_code=503, headers={'Cache-Control': 'no-store', 'Retry-After': '60'})
        kind, upper = scenario_pages.SCENARIOS[scenario]
        html, _ = scenario_pages.page(kind, upper, origin, body, pages, photos, catalog.by_code)
        return HTMLResponse(html, headers={'Cache-Control': page_cache if body['complete'] else 'public, max-age=30, s-maxage=60, stale-while-revalidate=600'})

    @app.get('/api/v1/origin')
    async def visitor_origin(request: Request):
        # Город по IP определяет хостинг (заголовки Vercel); мы берём только ближайший город вылета и ничего не храним.
        origin, detected = city_pages.nearest_origin(request.headers.get('x-vercel-ip-latitude'), request.headers.get('x-vercel-ip-longitude'),
                                                     catalog.origins, catalog.radius_km, catalog.default_origin)
        # located — пришло ли местоположение от хостинга вообще (без координат): так видно, работает ли подсказка на тарифе.
        located = bool(request.headers.get('x-vercel-ip-latitude'))
        return JSONResponse(city_pages.origin_public(origin) | {'detected': detected, 'located': located}, headers={'Cache-Control': 'private, no-store'})

    @app.get('/favicon.ico', include_in_schema=False)
    async def favicon():
        # Браузеры сами спрашивают /favicon.ico; значок сайта — SVG.
        return RedirectResponse('/favicon.svg', status_code=301)

    # Registered last so the site never shadows API routes.
    if WEB_DIR.is_dir():
        templates = {path: (WEB_DIR / filename) for path, filename in [('/', 'index.html'), ('/trip.html', 'trip.html')]}
        preview_templates = {path: file.read_text(encoding='utf-8') for path, file in templates.items()}

        @app.api_route('/', methods=['GET', 'HEAD'], include_in_schema=False)
        @app.api_route('/trip.html', methods=['GET', 'HEAD'], include_in_schema=False)
        async def shareable_page(request: Request):
            path, params = request.url.path, request.query_params
            city = season_pages.CITIES.get(params.get('city'))
            if path == '/' and not city:
                city = season_pages.CITIES.get(params.get('tc')) or BY_IATA.get(params.get('to'))
            if not city:
                return FileResponse(templates[path])
            markup = city_metadata(preview_templates[path], path, params, city, city['city_code'] in photos)
            return HTMLResponse(markup, headers={'Cache-Control': 'public, max-age=300'})

        app.mount('/', StaticFiles(directory=WEB_DIR, html=True), name='web')

    return app

app = create_app()
