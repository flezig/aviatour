"""Additional city indicators. Missing evidence has no weight."""
from statistics import mean

from . import city_rating as base, season_pages as season, weekend_factors as factors

KEYS = ('activities', 'cost', 'climate', 'mobility', 'beauty', 'food', 'nature', 'popularity', 'safety')
LABELS = ('Достопримечательности и развлечения', 'Стоимость отдыха', 'Климат и сезонность',
          'Транспорт и удобство', 'Красота и атмосфера города', 'Гастрономия', 'Природа',
          'Популярность', 'Безопасность')
ACTIONS = base.load_snapshot('weekend_actions.json')

# Factual features for matching. A missing tag means no recommendation, not an exclusion.
THEMES = {
    'beach': 'AER DXB KUF',
    'history': 'AER BEG BKK DXB EVN GOJ IST KGD KLF KUF KZN LED MAD MOW PAR PKV SVX TBS TLL ВЛМ',
    'food': 'BKK EVN IST KZN MOW LED PAR MAD TBS AER',
    'mountains': 'AER EVN TBS SVX',
    'night': 'BEG BKK DXB IST LED MAD MOW PAR TBS',
    'romance': 'AER GOJ IST KGD LED MAD PAR TBS TLL',
    'family': 'AER BKK DXB GOJ KGD KLF KZN LED MAD MOW PAR SVX',
    'shopping': 'BKK DXB IST LED MAD MOW PAR',
    'walk': 'BEG EVN GOJ IST KGD KLF KUF KZN LED MAD MOW PAR PKV TBS TLL ВЛМ',
}


def themes(code, price):
    tags = [key for key, codes in THEMES.items() if code in codes.split()]
    if price is not None and price >= 6.5:
        tags.append('budget')
    return tags


def popularity(code, month, today):
    signals, notes = [], []
    guide = factors.interest(code, today)
    if guide:
        signals.append(10 * factors.scale(guide['views'] / 1000, 60))
        notes.append(f"Просмотры путеводителей за год — {guide['views']}.")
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
    spread = terrain['high_m'] - terrain['low_m']
    coast = proximity(distance)
    sea = 3 * coast
    mountains = 3 * min(1, max(0, (spread - 300) / 500))
    # Do not stack an inlet, lake and river belonging to the same drainage.
    inland = 1.5 * max(proximity(terrain['river_km']), proximity(terrain['lake_km']))
    penalty = 0
    notes = ['Базовая оценка ландшафта — 4 из 10.',
             f'Перепад высот в радиусе 40 км — {spread} м.']
    if sea:
        notes.append(f'До морского берега по прямой {base.number(distance)} км (+{base.number(round(sea, 2))}).')
    if inland:
        kind = 'река' if proximity(terrain['river_km']) >= proximity(terrain['lake_km']) else 'озеро'
        notes.append(f'На карте рядом есть {kind} (+{base.number(round(inland, 2))}).')
    if mountains:
        notes.append(f'Горный рельеф (+{base.number(round(mountains, 2))}).')
    if terrain.get('desert_source'):
        penalty = 1.8
        notes.append('Пустынный ландшафт (−1,8).')
    elif coast < 1 and spread < 150:
        penalty = min(1, (150 - spread) / 50) * (1 - coast)
        notes.append(f'Преимущественно равнинная местность (−{base.number(round(penalty, 2))}).')
    score = 4 + sea + inland + mountains - penalty
    return max(0, min(10, score)), ' '.join(notes)


def extra(code, month, today, inventory, safety):
    beauty = food = nature = None
    atmosphere = 'Нет сопоставимой выборки мест.'
    cuisine = 'Нет выборки оценок кафе и ресторанов.'
    landscape = 'Нет данных о ландшафте.'
    historical = today.isoformat() < '2026-12-30'
    if inventory:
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
            rating = mean(p['total'] / p['count'] for p in group)
            description = f'Яндекс Карты, 2023 год. Мест — {len(group)}, оценок — {count}.'
            if key == 'food':
                food, cuisine = rating, 'Среднее по кафе и ресторанам. ' + description
            elif historical and nature is not None:
                nature = .75 * nature + .25 * rating
                landscape += ' ' + description
            elif beauty is not None:
                # Reviews account for a quarter of the four urban greenery points.
                beauty += .1 * rating - factors.scale(parks, 40)
                atmosphere += ' Учтены оценки городских парков. ' + description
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
