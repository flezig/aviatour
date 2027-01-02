"""Additional city indicators. Missing evidence has no weight."""
import json
from datetime import date
from statistics import mean

from . import city_rating as base, season_pages as season, weekend_factors as factors

KEYS = ('activities', 'cost', 'climate', 'mobility', 'beauty', 'food', 'nature', 'popularity', 'safety')
LABELS = ('Достопримечательности и развлечения', 'Стоимость отдыха', 'Климат и сезонность',
          'Транспорт и удобство', 'Красота и атмосфера города', 'Гастрономия', 'Природа',
          'Популярность', 'Безопасность')
ACTIONS = base.load_snapshot('weekend_actions.json')

# Factual features for matching. A missing tag means no recommendation, not an exclusion.
_tags_path = season.HERE.parents[1] / 'web' / 'data' / 'city-tags.json'
CITY_TAGS = json.loads(_tags_path.read_text()) if _tags_path.exists() else {}
# The home selection only covers selected flight markets. Include guide tags
# and the existing river beach in Samara as well.
BEACH_RESORTS = (frozenset(CITY_TAGS.get('sea', ()))
                 | {code for code, guide in base.GUIDES.items() if 'sea' in guide.get('tags', ())}
                 | {'KUF'})
THEMES = {
    'history': 'AER BEG BKK DXB EVN GOJ IST KGD KLF KUF KZN LED MAD MOW PAR PKV SVX TBS TLL ВЛМ',
    'food': 'BKK EVN IST KZN MOW LED PAR MAD TBS AER',
    'mountains': 'AER EVN TBS SVX',
    'night': 'BEG BKK DXB IST LED MAD MOW PAR TBS',
    'romance': 'AER GOJ IST KGD LED MAD PAR TBS TLL',
    'family': 'AER BKK DXB GOJ KGD KLF KZN LED MAD MOW PAR SVX',
    'shopping': 'BKK DXB IST LED MAD MOW PAR',
    'walk': 'BEG EVN GOJ IST KGD KLF KUF KZN LED MAD MOW PAR PKV TBS TLL ВЛМ',
}


def themes(code, price, today=None):
    tags = [key for key, codes in THEMES.items() if code in codes.split()]
    if code in BEACH_RESORTS:
        tags.insert(0, 'beach')
    if today and 'mountains' not in tags and (terrain := landscape_for(code, today)):
        steep = 'high_m' in terrain and terrain['high_m'] - terrain['low_m'] >= 800
        nearby = any(terrain.get(k) is not None and terrain[k] <= 20 for k in ('park_km','falls_km'))
        if steep or nearby or terrain.get('forest_pct', 0) >= 60:
            tags.append('mountains')
    if price is not None and price >= 6.5:
        tags.append('budget')
    return tags


def popularity(code, month, today):
    signals, notes = [], []
    guide = factors.interest(code, today)
    if guide:
        signals.append(10 * factors.scale(guide['views'] / 1000, 60))
        views = f"{guide['views']:,}".replace(',', ' ')
        notes.append(f"Просмотры путеводителей за год — {views}.")
    region, counts = season.traffic(code)
    if counts and max(counts) > 0:
        visits = counts[(month - 1) // 3]
        signals.append(10 * visits / max(counts))
        notes.append(f'Турпоток за квартал 2025 года ({region}) — {visits} поездок. Сравнение с пиковым кварталом.')
    if ACTIONS and ACTIONS['from'] <= today.isoformat() <= ACTIONS['until']:
        row = ACTIONS['cities'].get(code)
        if row:
            signals.append(10 * min(1, row['saves'] / row['views']))
            notes.append(f"Сохранения и просмотры Aviatour за {ACTIONS['period']} — {row['saves']} из {row['views']}.")
    return (mean(signals), ' '.join(notes)) if signals else (None, 'Нет данных о спросе.')


LANDSCAPES = base.load_snapshot('weekend_landscape.json')


def landscape_for(code, today):
    # The terrain survey is independent of the shorter-lived OSM inventory.
    if today.isoformat() >= '2026-12-30':
        return LANDSCAPES.get(code)
    return None


def landscape_score(terrain):
    """Editorial landscape diversity scale. No urban amenities enter this score."""
    def proximity(km):
        return 0 if km is None else min(1, max(0, (40 - km) / 30))

    distance = terrain['sea_km']
    coast = 1 if terrain.get('island') else proximity(distance)
    score = 3.5
    notes = ['Базовая оценка — 3,5 из 10. Радиус оценки — 40 км.']

    def bonus(label, points):
        nonlocal score
        score += points
        notes.append(f'{label} (+{base.number(round(points, 2))}).')

    if coast:
        bonus('Остров в море' if distance is None else
              f'До морского берега по прямой {base.number(distance)} км', 2.5 * coast)
    for key, label, limit in (('park_km', 'Национальный парк', 1), ('falls_km', 'Водопад', 1)):
        km = terrain.get(key)
        if proximity(km):
            bonus(f'{label} в {base.number(km)} км', limit * proximity(km))
    # Count only the closest inland water body, even at a river mouth.
    water = [(terrain[key], label) for key, label in (('river_km','Река'), ('lake_km','Озеро'))
             if proximity(terrain[key])]
    if water:
        km, label = min(water)
        bonus(f'{label} в {base.number(km)} км', 1.5 * proximity(km))
    forest = terrain.get('forest_pct')
    if forest is None:
        notes.append('Мало данных о лесах.')
    elif forest:
        bonus(f'Леса занимают около {forest}% суши', 2 * min(1, forest / 60))
    else:
        notes.append('По спутниковым данным лесов менее 1% суши.')
    spread = None
    if 'high_m' in terrain:
        spread = terrain['high_m'] - terrain['low_m']
        notes.append(f'Перепад высот — {spread} м.')
        if spread > 300:
            bonus('Горный рельеф', 2.5 * min(1, (spread - 300) / 500))
    else:
        notes.append('Недостаточно точек суши для оценки рельефа.')
    if terrain.get('desert_source'):
        score -= 1.8
        notes.append('Пустынный ландшафт (−1,8).')
    elif coast < 1 and spread is not None and spread < 150:
        penalty = min(1, (150 - spread) / 50) * (1 - coast)
        score -= penalty
        notes.append(f'Преимущественно равнинная местность (−{base.number(round(penalty, 2))}).')
    return max(0, min(10, score)), ' '.join(notes)


def review_mean(group):
    # Weigh venues by sqrt(sample): one review carries less evidence than
    # a hundred, but a single busy venue cannot count as a hundred venues.
    weights = [p['count'] ** .5 for p in group]
    return sum(w * p['total'] / p['count'] for w, p in zip(weights, group)) / sum(weights)


def extra(code, month, today, inventory, safety):
    beauty = food = nature = None
    atmosphere = 'Нет сопоставимой выборки мест.'
    cuisine = 'Нет выборки оценок кафе и ресторанов.'
    landscape = 'Нет данных о ландшафте.'
    historical = today.isoformat() < '2026-12-30'
    if inventory and (inventory["sights"] or inventory["parks"]):
        # Saturate early: a short stay needs only a few distinct options.
        sights, parks = inventory['sights'], inventory['parks']
        beauty = 6 * factors.scale(sights, 60) + 4 * factors.scale(parks, 40)
        atmosphere = (f'Ориентир для прогулок по карте OSM. Достопримечательностей — {sights}, '
                      f'парков — {parks}. Личные впечатления могут отличаться.')
        if historical:
            nature = 10 * factors.scale(parks, 60)
            landscape = f'Парки в радиусе 6 км по OSM — {parks}.'
    geo = factors.GEO.get(code)
    if geo and geo['checked'] <= today.isoformat() <= geo['until']:
        for key in ('food', 'parks'):
            group = geo.get(key, [])
            count = sum(p['count'] for p in group)
            if len(group) < 3 or count < 20:
                continue
            rating = review_mean(group) if today >= date(2027, 1, 2) else mean(p['total'] / p['count'] for p in group)
            description = f'Яндекс Карты, 2023 год. Мест — {len(group)}, оценок — {count}.'
            if today >= date(2027, 1, 2):
                description += ' Вес места пропорционален квадратному корню из числа оценок.'
            if key == 'food':
                food, cuisine = rating, 'Среднее по кафе и ресторанам. ' + description
            elif historical and nature is not None:
                nature = .75 * nature + .25 * rating
                landscape += ' ' + description
            elif beauty is not None:
                # Reviews account for a quarter of the four urban greenery points.
                beauty += .1 * rating - factors.scale(parks, 40)
                atmosphere += ' Учтены оценки городских парков. ' + description
    row = factors.monthly(code, today)
    if row and (row['cafes'] or row['restaurants']):
        cuisine = (f"В радиусе 6 км на карте OpenStreetMap отмечено кафе — {row['cafes']}, "
                   f"ресторанов — {row['restaurants']} ({row['food_date']}). " + cuisine)
    terrain = landscape_for(code, today)
    if terrain:
        nature, landscape = landscape_score(terrain)
    pop, demand = popularity(code, month, today)
    return (beauty, food, nature, pop, safety['score']), (
        atmosphere, cuisine, landscape, demand,
        'Для балла нужны сопоставимые данные по пяти рискам.' if safety['score'] is None else 'Учтены пять показателей риска.')


def budget(code, year, month, today):
    snapshot = base.price_snapshot(year, month, today)
    if not snapshot:
        return None
    rates = snapshot['rates'].get(base.SURVEY_CITIES.get(code), {})
    if not all(rates.get(key) for key in ('hotel', 'meal', 'bus')):
        return None
    ticket = None
    if code == 'KZN' and '2026-12-30' <= today.isoformat() <= '2027-03-31':
        ticket = dict(name='Музей исламской культуры', price=250,
                      url='https://kazan-kremlin.ru/prices-and-benefits')
    return dict(rates=rates, date=snapshot['observed'], source=snapshot['source'], ticket=ticket,
                current=base.survey_current(snapshot, year, month, today))
