"""Reviewed context for the personal score. Never infer absence of risk from missing observations."""
from datetime import date
from math import isfinite, log1p, log2
from statistics import mean

from . import city_rating as base

INTEREST = base.load_snapshot('weekend_interest.json')['cities']
INVENTORY = base.load_snapshot('weekend_inventory.json')
# Average traveller spending per person/day in USD, including accommodation.
DAILY = {
    'MOW': ('russia/moscow', 82), 'BEG': ('serbia/belgrade', 51),
    'DXB': ('united-arab-emirates/dubai', 289), 'PAR': ('france/paris', 290),
    'MAD': ('spain/madrid', 177), 'TLL': ('estonia/tallinn', 129),
    'IST': ('turkey/istanbul', 145), 'TBS': ('georgia/tbilisi', 36),
    'BCN': ('spain/barcelona', 191), 'VLC': ('spain/valencia', 163),
    'BKK': ('thailand/bangkok', 98), 'HKT': ('thailand/phuket', 130),
    'AYT': ('turkey/antalya', 105),
}
# Explicitly reviewed cities outside the areas named in a specific FCDO revision.
REVIEWS = {
    'TR': ('2026-11-18T16:36:28+00:00', {'IST', 'AYT'}, 'полоса 10 км вдоль границы с Сирией'),
    'GE': ('2026-12-21T10:46:01+00:00', {'TBS'}, 'Абхазия, Южная Осетия и прилегающие к линиям разграничения территории'),
    'AM': ('2026-03-01T17:29:01+00:00', {'EVN'}, 'восточная граница с Азербайджаном и участок М16/H26 Иджеван — Ноемберян'),
}
SAFETY_WEIGHTS = {'violence': 30, 'theft': 25, 'country': 20, 'night': 15, 'scams': 10}
SAFETY_NAMES = {'violence': 'Насильственные преступления', 'theft': 'Кражи и ограбления',
                'country': 'Обстановка в стране', 'night': 'Вечерние прогулки', 'scams': 'Мошенничество'}
# Only reviewed, comparable indices where 10 means lower risk. Raw homicide rates do not qualify.
RISK_INPUTS = {}


def safety_index(code, country, today):
    rows = []
    for key, weight in SAFETY_WEIGHTS.items():
        observation = RISK_INPUTS.get(country if key == 'country' else code, {}).get(key, {})
        score = observation.get('score')
        if not (type(score) in (float, int) and isfinite(score) and 0 <= score <= 10
                and observation.get('source', '').startswith('https://')
                and observation.get('checked', '9999') <= today.isoformat() <= observation.get('until', '')):
            score = None
        rows.append(dict(label=SAFETY_NAMES[key], weight=weight, score=score,
                         source=observation.get('source') if score is not None else None))
    total = None
    if all(row['score'] is not None for row in rows):
        total = sum(row['score'] * row['weight'] for row in rows) / 100
    return total, rows


def regional_exception(code, cc, advice, today):
    entry = REVIEWS.get(cc)
    if (entry and code in entry[1] and advice.get('updated_at') == entry[0]
            and advice.get('alerts') == ['avoid_all_travel_to_parts']
            and date(2026, 12, 29) <= today <= date(2027, 1, 28)):
        return 'Предупреждение FCDO для других районов — ' + entry[2] + '. Сверьте весь маршрут.'
    return None


def inventory(code, today):
    data = INVENTORY.get(code)
    if data and 0 <= (today - date.fromisoformat(data['date'])).days <= 180:
        return data


def scale(value, saturation):
    return min(1, log1p(value) / log1p(saturation))


def leisure(data, culture):
    keys = ('museums', 'galleries', 'theatres', 'sights', 'parks')
    caps = (250, 120, 200, 300, 300)
    weights = (35, 20, 25, 15, 5) if culture else (25, 10, 20, 25, 20)
    return sum(w * scale(data[k], cap) for k, cap, w in zip(keys, caps, weights)) / 10


def interest(code, today):
    if date(2026, 12, 29) <= today <= date(2027, 5, 31):
        return INTEREST.get(code)


def travel_appeal(code, today, density, culture):
    record = interest(code, today)
    if not record or density is None:
        return density
    # Reading a guide is an interest signal, not a count of visits.
    attention = 10 * scale(record['views'] / 1000, 60)
    share = .2 if culture else .5
    return share * attention + (1 - share) * density


def transport(times, data):
    walk = mean(10 / (1 + t / 30) for t in times)
    if not data:
        return walk
    stops = 5 * scale(data['bus'], 1500) + 2 * scale(data['tram'], 250) + 3 * scale(data['metro'], 100)
    return .55 * walk + .45 * stops


def affordability(code, cost, today, year, month):
    # Median of the Russian survey maps to 6.5. Doubling a basket costs two points.
    if cost['score'] is not None:
        return 6.5 + .4 * (cost['score'] - 5), cost['fact'], None
    if (code in DAILY and code != 'MOW' and date(2026, 12, 29) <= today <= date(2027, 3, 29)
            and (2026, 12) <= (year, month) <= (2027, 3)):
        path, amount = DAILY[code]
        # Moscow is present in both surveys. Calibrate relative spending, not exchange rates.
        reference = DAILY['MOW'][1] * 7286.28 / 11658.90
        score = max(0, min(10, 6.5 + 2 * log2(reference / amount)))
        return (score, f'Ориентир — {amount} $ на человека в день с проживанием. Среднее по поездкам, без привязки к датам.',
                'https://www.budgetyourtrip.com/' + path)
    return None, cost['fact'], None
