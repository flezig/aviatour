"""Build the safety database from the repo root. Only the importer needs openpyxl."""
import json
import os
import sys
import time
from datetime import UTC, date, datetime, timedelta
from math import cos, radians, sin
from io import BytesIO
from pathlib import Path

import httpx
from openpyxl import load_workbook

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))
from app import safety_db as db

CITY = 'https://data.unodc.org/api/dataset/v1/reports/hom-victim-city/data'
WORLD = 'https://api.worldbank.org/v2/country/all/indicator/{}?format=json&date=2016:{}&per_page=10000'
EU = ('https://ec.europa.eu/regional_policy/sources/reports/qol2023/'
      'quality_of_life_european_cities_2023_aggregated_data.xlsx')
MATCH = json.loads(Path(__file__).with_name('safety_matches.json').read_text())


def get(url):
    for attempt in range(3):
        try:
            print(f'Получение {url}, попытка {attempt + 1}', flush=True)
            response = httpx.get(url, timeout=60, follow_redirects=True)
            response.raise_for_status()
            return response.content if url == EU else response.json()
        except (httpx.HTTPError, ValueError):
            if attempt == 2:
                raise
            time.sleep(3 * (attempt + 1))


def latest(rows):
    result = {}
    for key, year, value in rows:
        if key and value is not None and (key not in result or year > result[key]['year']):
            result[key] = dict(year=year, rate=round(value, 2))
    return result


def night_survey(raw):
    book = load_workbook(BytesIO(raw), read_only=True, data_only=True)
    rows = iter(book['QoL in European cities 2023_V2'].values)
    next(rows)
    columns = next(rows)
    for row in rows:
        if str(row[0]).startswith('TB_Q2_3 ') and 'walking alone at night in my city' in row[0]:
            agree, _, total = next(rows), next(rows), next(rows)
            if agree[1:3] != ('1 Top2', 'Column N %') or total[1:3] != ('Total', 'Unweighted Count'):
                raise ValueError('Изменилась структура опроса')
            return {code: dict(year=2023, percent=round(100 * agree[columns.index(label)], 1),
                               respondents=total[columns.index(label)]) for label, code in MATCH['eu'].items()}
    raise ValueError('Нет вопроса о вечерних прогулках')


def country_rates(indicator, today):
    meta, rows = get(WORLD.format(indicator, today.year))
    if meta['pages'] != 1 or len(rows) != meta['total']:
        raise ValueError('Неполный ответ Всемирного банка')
    return latest((r['countryiso3code'], int(r['date']), r['value']) for r in rows
                  if r['countryiso3code'] in db.ISO.values() and r['indicator']['id'] == indicator)


def nearby(lat, lon, epicentres):
    # Haversine distance. sin² also handles neighbours across the dateline.
    limit = sin(100 / (2 * 6371.0088)) ** 2
    return sum(sin(radians(y - lat) / 2) ** 2 +
               cos(radians(lat)) * cos(radians(y)) * sin(radians(x - lon) / 2) ** 2 <= limit
               for x, y in epicentres if abs(y - lat) < 1)


def earthquakes(today):
    end = today.replace(day=1) - timedelta(days=1)
    start = today.replace(day=1, year=today.year - 1)
    url = (db.SOURCES['earthquakes'] + 'query?format=geojson&eventtype=earthquake&minmagnitude=5'
           f'&starttime={start}&endtime={end}T23:59:59.999')
    report = get(url)
    events = report['features']
    if (len(events) != report['metadata']['count'] or not 500 <= len(events) < 20000
            or len({e['id'] for e in events}) != len(events)):
        raise ValueError('Проверьте полноту каталога USGS')
    points, months = [], set()
    for event in events:
        props = event['properties']
        day = datetime.fromtimestamp(props['time'] / 1000, UTC).date()
        x, y, _ = event['geometry']['coordinates']
        if not (start <= day <= end and props['mag'] >= 5 and -180 <= x <= 180 and -90 <= y <= 90):
            raise ValueError('Некорректное событие USGS')
        months.add(day.month)
        points.append((x, y))
    if len(months) != 12:
        raise ValueError('Пропущены месяцы USGS')
    centres = json.loads((db.ROOT / 'weekend_landscape.json').read_text())
    return {code: nearby(centres[code]['lat'], centres[code]['lon'], points) for code in db.REGISTRY}


def build(today):
    rows = []
    page = get(f'{CITY}?limit=5000')
    total = page['meta']['total']
    while True:
        if page['meta']['offset'] != len(rows) or not page['data'] or total != page['meta']['total']:
            raise ValueError('Неполный ответ UNODC')
        rows.extend(page['data'])
        if len(rows) >= total:
            break
        page = get(f'{CITY}?limit=5000&offset={len(rows)}')
    if len(rows) != total:
        raise ValueError('Неполный ответ источника')
    for label, code in MATCH['unodc'].items():
        if db.ISO[db.REGISTRY[code]] != label.split(':')[0]:
            raise ValueError(f'Проверьте страну для {code}')
    cities = latest((MATCH['unodc'].get(r['iso3_code'] + ':' + r['category'].strip()), r['year'], r['value'])
                    for r in rows if r['unitofmeasurement'] == 'Rate per 100,000 of city population')
    countries = country_rates('VC.IHR.PSRC.P5', today)
    road = country_rates('SH.STA.TRAF.P5', today)
    if set(cities) != set(MATCH['unodc'].values()) or len(countries) < 119:
        raise ValueError('Сократилось покрытие')
    return dict(checked=today.isoformat(), registry=db.REGISTRY, cities=cities,
                countries=countries, road=road, earthquakes=earthquakes(today),
                night=night_survey(get(EU)))


def publish(target, today):
    data = build(today)
    db.validate(data, db.DATA, today)
    if target.exists():
        db.validate(data, json.loads(target.read_text()), today)
    temp = target.with_suffix('.tmp')
    temp.write_text(json.dumps(data, ensure_ascii=False, sort_keys=True, indent=1) + '\n')
    temp.replace(target)
    print({k: len(v) for k, v in data.items() if isinstance(v, dict)})


if __name__ == '__main__':
    publish(Path(os.environ.get('SAFETY_OUTPUT', db.FILE)), date.today())
