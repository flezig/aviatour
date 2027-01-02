"""Country catalogue. Currency codes from Travelpayouts data/ru/countries.json,
continents from pycountry-convert (Americas combined, Russia separate)."""
import json
from pathlib import Path

from . import city_pages, city_rating, season_pages as season, weekend, weekend_dimensions as dimensions

# Travelpayouts data/ru/cities.json, fallback data/ru/airports.json by city_code and country_code.
POINTS = json.loads(Path(__file__).with_name('destination_points.json').read_text())
COUNTRIES = json.loads(Path(__file__).with_name('destination_countries.json').read_text())
# КД МИД РФ, 13.11.2026, общегражданские паспорта. Только явно подтверждённые
# направления, без групповых исключений. Отсутствие кода не означает запрета.
MFA = ('https://www.kdmid.ru/info-for-traveling-abroad/reference-information-for-traveling-abroad/'
       'list-of-countries-with-simplified-entry/')
VISA_FREE = set('''AZ AD AG AR AM BS BB BZ BY BO BA BW BR BN VU VE VN GY GT HN GD GE DM DO IL JO
CV KZ QA KG CN CO KR CR CU LA MY MV MA MH FM MD MN MM NA NR NI AE OM PW PA PY PE SV WS ST SC VC
KN LC RS SR TJ TH TO TT TN TR UZ UY FJ PH CL EC ZA JM'''.split())


def directory(catalog, photos, tags, today, period):
    year, month = map(int, period.split('-'))
    countries, cities = {}, []
    snapshot = city_rating.price_snapshot(year, month, today)
    for group in catalog.directory:
        for city in group:
            code = city.code
            cc = season.CITIES[code]['country_code']
            if cc not in countries:
                countries[cc] = dict(COUNTRIES.get(cc, {}), name=city.country, free=cc in VISA_FREE)
            normal = season.NORMALS.get(code, {})
            climate = season.monthly_scores(code)
            popularity, _ = dimensions.popularity(code, month, today)
            row = dict(code=code, name=city.name, cc=cc, terms=sorted(city.terms),
                       path=f'/city/{city.slug}' if city.slug else f'/season/{code}?month={month}',
                       guide=city.guide, photo=code in photos, main=bool(city.slug))
            if code in season.SEARCH_ONLY:
                row['searchOnly'] = True
            if climate:
                row.update(temp=normal['temperature'][month-1], climate=climate[month-1],
                           best=climate.index(max(climate)))
                if code in POINTS:
                    row['point'] = POINTS[code]
                elif 'lon' in normal:
                    row['point'] = [normal['lon'], normal['lat']]
            if terrain := dimensions.landscape_for(code, today):
                nature = dimensions.landscape_score(terrain)[0]
                row['nature'] = round(nature, 1)
                weather, _ = weekend.climate(code, month, year, 'mild')
                if weather is not None:
                    row['outdoor'] = weekend.outdoor_score(weather, nature)
                row.setdefault('point', [terrain['lon'], terrain['lat']])
            if popularity is not None:
                row['pop'] = round(popularity, 2)
            interests = dimensions.themes(code, None, today)
            if code in city_rating.SURVEY_CITIES or code in city_rating.EVIDENCE or code in weekend.factors.DAILY or code in weekend.factors.estimates.RUB:
                overview = weekend.overview(city_rating.report(code, month, year, today), today)
                interests = overview['themes']
                if overview['score'] is not None:
                    row.update(score=overview['score'], coverage=overview['coverage'])
                budget = overview['budget']
                if budget and budget['current']:
                    rates = budget['rates']
                    row['rub'] = round(2*rates['hotel'] + 4*rates['meal'] + 4*rates['bus'])
                elif weekend.factors.estimates.source(code) and weekend.factors.daily_available(code, today, year, month):
                    amount, anchor, _, _ = weekend.factors.estimates.estimate(code)
                    if cc == 'RU':
                        row.update(rub=2 * amount, referenceRub=2 * anchor)
                    else:
                        row.update(usd=2 * amount, referenceUsd=2 * anchor)
                    row['estimateSource'] = weekend.factors.price_source(code)
                elif weekend.factors.daily_available(code, today, year, month) and cc != 'RU':
                    row['usd'] = weekend.factors.DAILY[code][1] * 2
                    if code in weekend.factors.GUIDE_RANGES:
                        _, low, high = weekend.factors.GUIDE_RANGES[code]
                        row.update(rangeUsd=[2 * low, 2 * high], referenceUsd=2 * weekend.factors.GUIDE_MOSCOW_USD)
            for key, theme in [('sea', 'beach'), ('mountains', 'mountains'), ('food', 'food')]:
                if code in tags.get(key, []) and theme not in interests:
                    interests.append(theme)
            row['tags'] = interests
            cities.append(row)
    towns = [dict(code=c.code, name=c.name, terms=sorted(c.terms), tags=[], local=True,
                  walk=city_pages.WALKS.get(c.name), searchOnly=c.name in city_pages.SEARCH_TOWNS)
             for c in city_pages.local_towns()]
    return dict(period=period, towns=towns, cities=cities, countries=countries, months=city_pages.month_keys(today),
                observed=snapshot and snapshot['observed'], mfa=MFA, moscowUsd=2 * weekend.factors.DAILY['MOW'][1])
