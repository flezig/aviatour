"""Personal weekend assessment. Read-only consumer of the published snapshots."""
import math
import calendar
from datetime import date
from statistics import median

from . import city_rating as base, season_pages as season
from . import safety_db
from .trip_examples import example
from . import weekend_factors as factors, weekend_dimensions as dims

PROFILES = {
    'balanced': ('Универсальный', (20, 12, 15, 5, 15, 8, 8, 5, 12)),
    'budget': ('Сэкономить', (15, 35, 10, 5, 8, 6, 6, 3, 12)),
    'walk': ('Больше гулять', (12, 10, 23, 15, 12, 4, 10, 2, 12)),
    'culture': ('Музеи и история', (35, 10, 10, 5, 15, 5, 5, 3, 12)),
}


def safety_context(code, advice, today=None):
    today = today or date.today()
    cc = season.CITIES[code]['country_code']
    status = advice.get('status')
    alerts = advice.get('alerts') or []
    if cc == 'RU':
        state = 'manual'
    elif status == 'published' and not alerts:
        state = 'published'
    elif status == 'warning' and alerts:
        state = 'regional' if all(a.endswith('_to_parts') for a in alerts) else 'blocked'
    else:
        state = 'unknown'
    note = factors.regional_exception(code, cc, advice, today) if state == 'regional' else None
    if note:
        state = 'outside'
    score, criteria = factors.safety_index(code, cc, today)
    return dict(state=state, region=note, score=score, criteria=criteria, updated=advice.get('updated_at'),
                **safety_db.record(code))


LEISURE_METHOD = ('70% базовой оценки даёт количество мест, 30% — разнообразие. '
                  'Учитываем до 10 мест каждого вида для разнообразия. Музей с проверенной премией даёт минимум 9/10 в категории музеев. Просмотры путеводителей учитываются только в популярности.')


def venues(code, month, year, today, culture):
    records = base.EVIDENCE.get(code, {}).get('activities', [])
    places, events = {}, set()
    for item in records:
        if item['category'] == 'stage' or 'weekend_dates' in item:
            if month in item['months'] and base.applicable(item, month, year, today):
                events.add(item['name'])
        elif item['checked'] <= today.isoformat() <= item['valid_until']:
            places[season.search_term(item['name'])] = item
    categories = {item['category'] for item in places.values()}
    # A thin inventory says little about the destination.
    score = None
    # Preserve the old inventory score only for historical reports before the OSM pilot.
    if today < date(2026, 12, 29) and len(categories) >= 3 and len(places) >= 5:
        count = len(places)
        if culture:
            count = 2 * sum(p['category'] in ('museums', 'history') for p in places.values())
        score = 1.25 * len(categories) + min(5, 5 * math.log1p(count) / math.log(17))
    data = factors.inventory(code, today)
    if data:
        awarded = (code in factors.LANDMARKS['museums'] and
                   factors.LANDMARKS['checked'] <= today.isoformat() <= factors.LANDMARKS['until'])
        score = factors.leisure(data, culture, awarded=awarded)
    return score, list(places.values()), sorted(events)


def mobility(routes, month, year, today, inventory=None):
    if not routes:
        return None, None
    scheduled = base.applicable(routes, month, year, today)
    walking = {k: v for k, v in routes.items() if k != 'weekend_dates'}
    if not scheduled and not base.applicable(walking, month, year, today):
        return None, None
    minutes = []
    for slot in routes['saturday_local_times']:
        transit = routes.get('transit_minutes', {}).get(slot) if scheduled else None
        for i, row in enumerate(routes['walk_minutes']):
            for j, walk in enumerate(row):
                times = [t for t in (walk, transit[i][j] if transit else None) if t is not None]
                if times:
                    minutes.append(min(times))
    if len(minutes) != 20:
        return None, None
    return factors.transport(minutes, inventory), median(minutes)


def weather_preference(code, profile, preference=None):
    if code not in dims.BEACH_RESORTS or profile == 'walk':
        return 'mild' if preference == 'beach' or preference is None else preference
    return preference or 'beach'


def climate(code, month, year, preference):
    normal = season.NORMALS.get(code)
    if not normal:
        return None, None
    temp = normal['temperature'][month - 1]
    rain = normal['precipitation'][month - 1]
    rain *= 30 / calendar.monthrange(year, month)[1]
    if preference == 'beach':
        # Editorial air comfort range, independent of water temperature.
        thermal = max(0, 10 - max(0, 28 - temp) / 2 - max(0, temp - 32) / 2)
        result = .8 * thermal + .2 * max(0, 10 - rain / 18)
    else:
        shift = {'cool': -6, 'mild': 0, 'warm': 4}[preference]
        result = season.walk_score(temp - shift, rain)
    routes = base.ROUTES.get(code)
    lat = routes['starts'][0]['lat'] if routes else base.GUIDES.get(code, {}).get('latitude')
    if lat is None:
        return result, None
    day = date(year, month, 15).timetuple().tm_yday
    declination = math.radians(23.44 * math.sin(2 * math.pi * (day - 81) / 365.25))
    hour_angle = -math.tan(math.radians(lat)) * math.tan(declination)
    hours = 24 * math.acos(max(-1, min(1, hour_angle))) / math.pi
    return .9 * result + min(1, hours / 12), hours


def outdoor_score(weather, nature, profile='balanced'):
    """Independent of trip costs and travel advisories. Never a trip recommendation."""
    if weather is None or nature is None:
        return None
    weights = PROFILES[profile][1]
    climate_weight = weights[dims.KEYS.index('climate')]
    nature_weight = weights[dims.KEYS.index('nature')]
    value = (weather * climate_weight + nature * nature_weight) / (climate_weight + nature_weight)
    return math.floor(value * 10 + 0.5) / 10


def lodging(catalog, code, today):
    if not catalog.get('observed'):
        return None
    age = (today - date.fromisoformat(catalog['observed'])).days
    hotels = [h for h in catalog['hotels'] if h['city'] == code and (h.get('nightRub') or 0) > 0]
    if not hotels or not 0 <= age < 30:
        return None
    return dict(price=median(h['nightRub'] for h in hotels), count=len(hotels), date=catalog['observed'])


def assess(code, month, year, today, profile, preference, advice, catalog, report=None):
    safety = safety_context(code, advice, today)
    inventory = factors.inventory(code, today)
    weights = PROFILES[profile][1]
    activity, places, events = venues(code, month, year, today, profile == 'culture')
    recognition = factors.recognition(code, today, activity) if inventory else None
    if recognition:
        activity += recognition['bonus']
    visitors = factors.visitor_ratings(code, today, activity) if inventory else None
    if visitors:
        activity += visitors['delta']
    movement, minutes = mobility(base.ROUTES.get(code), month, year, today, inventory)
    cost = (report or base.report(code, month, year, today))['components'][1]
    weather, light = climate(code, month, year, preference)
    price, price_fact, price_url = factors.affordability(code, cost, today, year, month)
    sample = example(code, today)
    if sample and price is None:
        price_fact = sample['text']
    extra, details = dims.extra(code, month, today, inventory, safety)
    scores = (activity, price, weather, movement, *extra)
    covered = sum(w for w, s in zip(weights, scores) if s is not None)
    partial = sum(w * s for w, s in zip(weights, scores) if s is not None)
    # Normalise known weights only. Safety warnings still override the score.
    score = None
    if price is not None and covered >= 40 and safety['state'] not in ('unknown', 'blocked', 'regional'):
        score = math.floor(partial / covered * 10 + 0.5) / 10
    known = [label.lower() for label, value in zip(dims.LABELS, scores) if value is not None]
    explanation = f'Учтено {covered}% веса. ' + ('Показатели с данными — ' + ', '.join(known) + '. ' if known else '')
    explanation += 'Показатели без оценки исключены из расчёта.'
    months = [round(climate(code, m, year, preference)[0], 1) for m in range(1, 13)] if code in season.NORMALS else []
    return dict(details=details, price_example=sample, themes=dims.themes(code, price, today), months=months,
                budget=dims.budget(code, year, month, today), visitors=visitors, recognition=recognition, scores=scores, weights=weights, coverage=covered, score=score, explanation=explanation,
                safety=safety, places=places, events=events, minutes=minutes,
                light=light, inventory=inventory, interest=factors.interest(code, today), cost=price_fact, price_url=price_url, lodging=lodging(catalog, code, today))


def stop_info(code, today):
    row = factors.monthly(code, today) or factors.inventory(code, today)
    if row and (row['bus'] or row['tram'] or row['metro']):
        return (f" В радиусе 6 км на карте OpenStreetMap отмечено автобусных остановок — {row['bus']}, "
                f"трамвайных — {row['tram']}, объектов метро — {row['metro']} ({row['date']}). "
                "Частота движения не учитывается.")
    return ''


def overview(report, today, advice=None):
    """Small public projection for catalogue badges and the monthly breakdown."""
    code, month, year = report['code'], report['month'], report['year']
    preference = weather_preference(code, 'balanced')
    data = assess(code, month, year, today, 'balanced', preference, advice or {}, {}, report)
    state = data['safety']['state']
    message = {
        'outside': data['safety']['region'],
        'manual': 'Сверьте предупреждения МЧС.',
        'unknown': 'Не удалось проверить предупреждения.',
        'regional': 'Есть региональное предупреждение FCDO.',
        'blocked': 'Есть предупреждение FCDO о поездках.',
        'published': 'Безопасность города не оценена.',
    }[state]
    places = (f"В справочнике мест — {len(data['places'])}. Афиша учитывается отдельно."
              if data['places'] else 'Для оценки досуга пока мало данных о местах.')
    facts = [places,
             data['cost'], report['components'][2]['fact'],
             f"Медиана пути — {base.number(round(data['minutes'], 1))} мин." if data['minutes'] is not None
             else 'Нет полной выборки маршрутов.']
    inventory = data['inventory']
    if inventory:
        facts[0] = (f"В радиусе 6 км по OpenStreetMap ({inventory['date']}) — музеев {inventory['museums']}, театров {inventory['theatres']}, "
                    f"парков {inventory['parks']}, галерей {inventory['galleries']}, "
                    f"достопримечательностей {inventory['sights']}. {LEISURE_METHOD}")
        if recognition := data['recognition']:
            facts[0] += ' ' + recognition['detail'] + ' ' + '. '.join(
                f"{item['name']} — {item['label']}" for item in recognition['items']) + '.'
        if data['visitors']:
            facts[0] += ' ' + data['visitors']['detail']
    facts[3] += stop_info(code, today)
    if data['scores'][1] is None:
        message = ('Для итога нужны сопоставимые цены по городу. ' if data['price_example']
                   else 'Для итога нужны цены. ') + message
    if data['light'] is not None:
        facts[2] += f" Световой день около {base.number(round(data['light'], 1))} ч."
    if data['price_example'] and data['scores'][1] is not None:
        facts[1] += ' ' + data['price_example']['text']
    rows = [dict(key=key, label=label, weight=weight, fact=fact,
                 score=round(score, 1) if score is not None else None)
            for key, label, weight, fact, score in zip(dims.KEYS, dims.LABELS, data['weights'],
                                                         [*facts, *data['details']], data['scores'], strict=True)]
    cheaper = bool(data['price_url'] and factors.price_source(code) == "Budget Your Trip" and factors.DAILY[code][1] < factors.DAILY['PAR'][1])
    return dict(weatherMode=preference, cheaperParis=cheaper, themes=data['themes'], months=data['months'], budget=data['budget'],
                price_sources=(data['price_example'] or {}).get('sources', []),
                visitors=data['visitors'], recognition=data['recognition'], price_url=data['price_url'], price_source=factors.price_source(code) if data['price_url'] else None, score=data['score'], coverage=data['coverage'], components=rows,
                safety=data['safety'], note=message, explanation=data['explanation'],
                url=f'/weekend/{code}?month={month}&year={year}')


def domestic_score(code, month, year, today):
    if season.CITIES[code]['country_code'] != 'RU':
        return None
    if code not in base.EVIDENCE and code not in base.SURVEY_CITIES and code not in factors.estimates.RUB:
        return None
    return overview(base.report(code, month, year, today), today)['score']
