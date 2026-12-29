"""Personal weekend assessment. Read-only consumer of the published snapshots."""
import math
import calendar
from datetime import date
from statistics import mean, median

from . import city_rating as base, season_pages as season
from .city_insights import ISO3

SAFETY = base.load_snapshot('weekend_safety.json')
PROFILES = {
    'balanced': ('Универсальный', (30, 20, 20, 10)),
    'budget': ('Сэкономить', (20, 35, 15, 10)),
    'walk': ('Больше гулять', (20, 10, 30, 20)),
    'culture': ('Музеи и история', (40, 15, 15, 10)),
}


def safety_context(code, advice):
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
    return dict(state=state, city=SAFETY['cities'].get(code),
                country=SAFETY['countries'].get(ISO3.get(cc)), updated=advice.get('updated_at'))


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
    if len(categories) >= 3 and len(places) >= 5:
        count = len(places)
        if culture:
            count = 2 * sum(p['category'] in ('museums', 'history') for p in places.values())
        score = 1.25 * len(categories) + min(5, 5 * math.log1p(count) / math.log(17))
    return score, list(places.values()), sorted(events)


def mobility(routes, month, year, today):
    if not routes or not base.applicable(routes, month, year, today):
        return None, None
    minutes = []
    for slot in routes['saturday_local_times']:
        transit = routes.get('transit_minutes', {}).get(slot)
        for i, row in enumerate(routes['walk_minutes']):
            for j, walk in enumerate(row):
                times = [t for t in (walk, transit[i][j] if transit else None) if t is not None]
                if times:
                    minutes.append(min(times))
    if len(minutes) != 20:
        return None, None
    return mean(max(0, min(10, (60 - t) / 5)) for t in minutes), median(minutes)


def climate(code, month, year, preference):
    normal = season.NORMALS.get(code)
    if not normal:
        return None, None
    temp = normal['temperature'][month - 1]
    rain = normal['precipitation'][month - 1]
    shift = {'cool': -6, 'mild': 0, 'warm': 4}[preference]
    days = calendar.monthrange(year, month)[1]
    result = season.walk_score(temp - shift, rain * 30 / days)
    routes = base.ROUTES.get(code)
    lat = routes['starts'][0]['lat'] if routes else base.GUIDES.get(code, {}).get('latitude')
    if lat is None:
        return result, None
    day = date(year, month, 15).timetuple().tm_yday
    declination = math.radians(23.44 * math.sin(2 * math.pi * (day - 81) / 365.25))
    hour_angle = -math.tan(math.radians(lat)) * math.tan(declination)
    hours = 24 * math.acos(max(-1, min(1, hour_angle))) / math.pi
    return .9 * result + min(1, hours / 12), hours


def lodging(catalog, code, today):
    if not catalog.get('observed'):
        return None
    age = (today - date.fromisoformat(catalog['observed'])).days
    hotels = [h for h in catalog['hotels'] if h['city'] == code and (h.get('nightRub') or 0) > 0]
    if not hotels or not 0 <= age < 30:
        return None
    return dict(price=median(h['nightRub'] for h in hotels), count=len(hotels), date=catalog['observed'])


def assess(code, month, year, today, profile, preference, advice, catalog):
    safety = safety_context(code, advice)
    weights = PROFILES[profile][1]
    activity, places, events = venues(code, month, year, today, profile == 'culture')
    movement, minutes = mobility(base.ROUTES.get(code), month, year, today)
    cost = base.report(code, month, year, today)['components'][1]
    weather, light = climate(code, month, year, preference)
    scores = (activity, cost['score'], weather, movement)
    covered = sum(w for w, s in zip(weights, scores) if s is not None)
    partial = sum(w * s for w, s in zip(weights, scores) if s is not None)
    # No synthetic safety points. Missing criteria retain their full possible range.
    bounds = None
    if covered >= 40 and safety['state'] not in ('unknown', 'blocked', 'regional'):
        bounds = (round(partial / 100, 1), round(partial / 100 + (100 - covered) / 10, 1))
    return dict(scores=scores, weights=weights, coverage=covered, bounds=bounds,
                safety=safety, places=places, events=events, minutes=minutes,
                light=light, cost=cost['fact'], lodging=lodging(catalog, code, today))
