"""Reviewed context for the personal score. Never infer absence of risk from missing observations."""
from datetime import date
from math import isfinite, log1p, log2
from statistics import mean

from . import city_rating as base

INTEREST = base.load_snapshot('weekend_interest.json')['cities']
GEO = base.load_snapshot('weekend_geo_reviews.json')
PARIS = base.load_snapshot('weekend_paris_reviews.json')
VISITORS = base.load_snapshot('weekend_visitors.json') | GEO | PARIS
LANDMARKS = base.load_snapshot('weekend_landmarks.json')
INVENTORY = base.load_snapshot('weekend_inventory.json')
MONTHLY = base.load_snapshot('monthly_cities.json')
COLLECTED = date.fromisoformat(MONTHLY['collected'])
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
# Separate observation date keeps past reports reproducible.
JANUARY_DAILY = {
    'ROM': ('italy/rome', 221), 'LIS': ('portugal/lisbon', 178),
    'AMS': ('netherlands/amsterdam', 225), 'PRG': ('czech-republic/prague', 133),
    'UTP': ('thailand/pattaya', 87), 'HRG': ('egypt/hurghada', 190),
    'SGN': ('vietnam/ho-chi-minh-city', 88), 'TYO': ('japan/tokyo', 174),
    'VIE': ('austria/vienna', 189),
    'BUD': ('hungary/budapest/', 119),
    'ATH': ('greece/Athens', 168),
    'BER': ('germany/berlin', 191),
    'AUH': ('united-arab-emirates/abu-dhabi/', 197),
    'HAN': ('vietnam/hanoi/', 58),
    'KUL': ('Malaysia/Kuala-Lumpur', 85),
    'BJS': ('china/beijing', 97),
    'CNX': ('thailand/chiang-mai/', 57),
    'MIL': ('Italy/Milan', 208),
    'VCE': ('italy/venice', 295),
    'MUC': ('germany/munich', 187),
    'NCE': ('france/nice', 185),
    'SVQ': ('spain/seville', 161),
    'WAW': ('poland/warsaw', 109),
    'KRK': ('poland/krakow', 75),
    'KTM': ('nepal/kathmandu', 55),
    'IZM': ('turkey/izmir', 77),
    'DEL': ('india/delhi', 50),
    'JKT': ('indonesia/jakarta', 66),
    'HEL': ('finland/helsinki', 179),
    'STO': ('sweden/stockholm', 209),
    'CPH': ('denmark/copenhagen', 256),
    'OSL': ('norway/oslo', 150),
    'SHA': ('china/shanghai/', 141),
    'CAN': ('china/guangzhou', 111),
    'NHA': ('vietnam/nha-trang', 48),
    'DAD': ('vietnam/da-nang/', 56),
    'USM': ('thailand/koh-samui', 74),
    'OSA': ('japan/osaka', 101),
    'SIN': ('Singapore', 178),
    'JOG': ('indonesia/yogyakarta/', 58),
    'MNL': ('philippines/manila/', 94),
    'ANK': ('turkey/ankara', 90),
    'BJV': ('turkey/bodrum/', 72),
    'CAI': ('egypt/cairo', 29),
    'RAK': ('Morocco/marrakech', 92),
    'CMN': ('morocco/casablanca/', 83),
    'DOH': ('qatar/doha', 244),
    'BOM': ('india/mumbai', 78),
}
DAILY.update(JANUARY_DAILY)


def daily_available(code, today, year, month):
    checked = date(2027, 1, 2) if code in JANUARY_DAILY else date(2026, 12, 29)
    return (code in DAILY and code != 'MOW' and checked <= today <= date(2027, 3, 29)
            and (checked.year, checked.month) <= (year, month) <= (2027, 3))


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


def monthly(code, today):
    if 0 <= (today - COLLECTED).days <= 90:
        return MONTHLY['cities'].get(code)


def inventory(code, today):
    data = INVENTORY.get(code)
    row = monthly(code, today)
    if row and (not data or row['date'] > data['date']):
        if any(row[key] for key in ('museums', 'galleries', 'theatres', 'sights', 'parks')):
            return row
    if data and 0 <= (today - date.fromisoformat(data['date'])).days <= 180:
        return data


def scale(value, saturation):
    return min(1, log1p(value) / log1p(saturation))


def leisure(data, culture, *, awarded=False):
    keys = ('museums', 'galleries', 'theatres', 'sights', 'parks')
    caps = (250, 120, 200, 300, 300)
    weights = (35, 20, 25, 15, 5) if culture else (25, 10, 20, 25, 20)
    # Reward a choice of places across categories, even in smaller cities.
    def category(count, cap):
        return .7 * scale(count, cap) + .3 * min(count / 10, 1)

    scores = [category(data[k], cap) for k, cap in zip(keys, caps)]
    # An awarded museum can anchor a weekend even if few other museums are mapped.
    if awarded:
        scores[0] = max(.9, scores[0])
    return sum(w * score for w, score in zip(weights, scores)) / 10


def visitor_ratings(code, today, score):
    survey = VISITORS.get(code)
    if (not survey or score is None
            or not survey['checked'] <= today.isoformat() <= survey['until']):
        return None
    if not survey['places']:
        return None
    for item in survey['places']:
        n, total = item['count'], item['total']
        if type(n) is not int or n <= 0 or type(total) is not int or not 0 <= total <= 10 * n:
            return None
    count = sum(p['count'] for p in survey['places'])
    average = sum(p['total'] for p in survey['places']) / count
    places = []
    for item in survey['places']:
        n = item['count']
        # Rank small samples conservatively against the survey mean, independent of profile.
        adjusted = (item['total'] + 100 * average) / (n + 100)
        places.append(dict(name=item['name'], count=n, rating=item['total'] / n, adjusted=adjusted))
    weight = .25 * min(1, count / 500) * min(1, len(places) / 3)
    if code in GEO or code in PARIS:
        weight *= .5
    delta = max(-.5, min(.5, weight * (mean(p['adjusted'] for p in places) - score)))
    label = "Архив отзывов Яндекс Карт за январь — июль 2023 года" if code in GEO else f"Опрос посетителей за {survey['year']} год"
    if code in PARIS:
        label = 'Архив оценок посетителей музеев за 2024 год'
    detail = (f"{label}. Оценок — {count}, мест — {len(places)}. "
              f"Балл досуга с учётом отзывов — {base.number(round(score + delta, 2))} "
              f"вместо {base.number(round(score, 2))}.")
    return dict({k: v for k, v in survey.items() if k not in ("food", "parks")}, places=sorted(places, key=lambda p: -p['adjusted']), count=count,
                delta=delta, detail=detail)


def recognition(code, today, score):
    """One example per institution, independent of the number of listings."""
    if score is None or not LANDMARKS['checked'] <= today.isoformat() <= LANDMARKS['until']:
        return None
    items = []
    if code in LANDMARKS['heritage']:
        name, ref = LANDMARKS['heritage'][code]
        items.append(dict(name=name, label='Всемирное наследие ЮНЕСКО',
                          url=f'https://whc.unesco.org/en/list/{ref}/'))
    elif code in LANDMARKS['memory']:
        name, slug = LANDMARKS['memory'][code]
        items.append(dict(name=name, label='Программа ЮНЕСКО «Память мира»',
                          url=f'https://www.unesco.org/en/memory-world/{slug}'))
    if code in LANDMARKS['museums']:
        name, award = LANDMARKS['museums'][code]
        if not items or items[0]['name'] != name:
            items.append(dict(name=name, label=award, url='https://europeanforum.museum/editions/winners'))
    if not items:
        return None
    share = .2 if len(items) == 1 else .3
    bonus = min(.8, (10 - score) * share)
    return dict(items=items, bonus=bonus, checked=LANDMARKS['checked'],
                detail=(f'За культурную ценность или музейную награду добавляем '
                        f'{base.number(round(bonus, 2))} к баллу досуга '
                        f'({int(share * 100)}% разницы до 10, максимум 0,8).'))


def interest(code, today):
    row = monthly(code, today)
    if row and 'guide' in row:
        return dict(row['guide'], start=MONTHLY['start'], end=MONTHLY['end'])
    if date(2026, 12, 29) <= today <= date(2027, 5, 31):
        return INTEREST.get(code)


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
    if daily_available(code, today, year, month):
        path, amount = DAILY[code]
        # Moscow is present in both surveys. Calibrate relative spending, not exchange rates.
        reference = DAILY['MOW'][1] * 7286.28 / 11658.90
        score = max(0, min(10, 6.5 + 2 * log2(reference / amount)))
        return (score, f'Ориентир — {amount} $ на человека в день с проживанием. Среднее по поездкам, без привязки к датам.',
                'https://www.budgetyourtrip.com/' + path)
    return None, cost['fact'], None
