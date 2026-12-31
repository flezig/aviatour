"""Build comparable city examples from CC BY 4.0 sources. No credentials required."""
import csv
import json
import math
import re
import sys
import unicodedata
from collections import defaultdict
from datetime import date, datetime
from pathlib import Path
from xml.etree import ElementTree

import httpx

APP = Path(__file__).resolve().parents[1] / 'backend/app'
SOURCES = {
    'cities.json': 'https://api.travelpayouts.com/data/en/cities.json',
    'countries.json': 'https://api.travelpayouts.com/data/en/countries.json',
    'hotel.json': 'https://www.top3hotels.com/data/top3hotels.json',
    'cc.json': 'https://costcompass.net/data/cities.json',
    'prices.csv': 'https://costcompass.net/data/prices.csv',
    'ecb.xml': 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml',
}
COUNTRIES = {'Cabo Verde': 'CV', 'Czechia': 'CZ', 'Macao': 'MO', 'The Netherlands': 'NL',
             'Türkiye': 'TR', 'US Virgin Islands': 'VI'}
ALIASES = {('US', 'New York City'): 'New York', ('US', 'Washington DC'): 'Washington',
           ('ES', 'Seville'): 'Sevilla', ('IN', 'Bangalore'): 'Bengaluru', ('IN', 'Delhi'): 'New Delhi',
           ('IL', 'Tel Aviv'): 'Tel Aviv Yafo', ('GR', 'Mykonos'): 'Mikonos', ('PH', 'Cebu'): 'Cebu City'}

# Reviewed homonyms. Never pick an airport by order in the data file.
REVIEWED = {('FR', 'paris'): 'PAR', ('US', 'washington'): 'WAS', ('US', 'miami'): 'MIA',
            ('US', 'austin'): 'AUS', ('US', 'lasvegas'): 'LAS', ('CR', 'sanjose'): 'SJO',
            ('DO', 'santodomingo'): 'SDQ', ('IT', 'naples'): 'NAP', ('CU', 'havana'): 'HAV'}


def key(cc, name):
    text = unicodedata.normalize('NFKD', ALIASES.get((cc, name), name).casefold())
    return cc, ''.join(c for c in text if c.isalnum())


def load(path):
    return json.loads(path.read_text(encoding='utf-8'))


def checked(value):
    if re.fullmatch(r'\d{4}-\d{2}-\d{2}', value):
        return date.fromisoformat(value)
    return datetime.strptime(value, '%d %b %Y').date()


def build(folder, today):
    catalog = {r['city_code']: r['country_code'] for r in load(APP/'airports.json') if r.get('city_code') and r.get('city')}
    names = defaultdict(set)
    for r in load(folder/'cities.json'):
        if r.get('name'):
            names[key(r['country_code'], r['name'])].add(r['code'])
    countries = {r['name']: r['code'] for r in load(folder/'countries.json')} | COUNTRIES
    rows = defaultdict(lambda: defaultdict(list))
    hotels = load(folder/'hotel.json')
    if hotels['license'] != 'CC BY 4.0':
        raise ValueError('Check hotel licence')
    for r in hotels['rows']:
        if r['cat'] != 'Budget':
            continue
        cc = countries.get(r['country'])
        if not cc or r.get('cc', cc) != cc:
            continue
        rows[key(cc, r['city'])]['room'].append((r['nightly'], checked(r['checked']), r['slug']))
    meta = load(folder/'cc.json')
    if meta['license']['id'] != 'CC-BY-4.0' or meta['currency'] != 'USD':
        raise ValueError('Check CostCompass licence and currency')
    fields = {'restaurant_inexpensive': ('meal', 'meal'), 'transport_oneway_ticket': ('ride', 'trip')}
    with (folder/'prices.csv').open(encoding='utf-8-sig', newline='') as f:
        for r in csv.DictReader(f):
            if r['field'] not in fields:
                continue
            field, unit = fields[r['field']]
            if r['unit'] != unit or int(r['observations']) < 1:
                continue
            rows[key(r['country_code'], r['city'])][field].append(
                (float(r['price_usd']), checked(r['last_observed']), r['city_slug']))
    fx = ElementTree.parse(folder/'ecb.xml').find('.//*[@time]')
    rate = float(fx.find("./*[@currency='USD']").get('rate'))
    if not 0 < rate < 3 or not 0 <= (today - checked(fx.get('time'))).days <= 7:
        raise ValueError('Check ECB exchange rate')
    result = {}
    for city, values in rows.items():
        codes = names.get(city, set())
        if city in REVIEWED:
            codes = codes & {REVIEWED[city]}
        if len(codes) != 1:
            continue
        code = next(iter(codes))
        if catalog.get(code) != city[0]:
            continue
        record = {}
        for field, candidates in values.items():
            if len(candidates) != 1:
                continue
            price, stamp, slug = candidates[0]
            if (not math.isfinite(price) or price <= 0 or not 0 <= (today - stamp).days <= 180
                    or not re.fullmatch('[a-z0-9-]+', slug)):
                continue
            record[field] = dict(price=price, date=stamp.isoformat(), slug=slug)
        if record:
            if code in result:
                raise ValueError(f'Ambiguous city {code}')
            result[code] = record
    return dict(as_of=today.isoformat(), eur_usd=rate, fx_date=fx.get('time'), cities=result)


if __name__ == '__main__':
    folder = Path(sys.argv[1])
    folder.mkdir(exist_ok=True, parents=True)
    for name, url in SOURCES.items():
        if not (folder/name).exists():
            response = httpx.get(url, timeout=90, follow_redirects=True)
            response.raise_for_status()
            (folder/name).write_bytes(response.content)
    data = build(folder, date.today())
    cities = data['cities']
    print(len(cities), {k: sum(k in r for r in cities.values()) for k in ('room', 'meal', 'ride')},
          'complete', sum(len(r) == 3 for r in cities.values()))
    if not cities or not any(len(r) == 3 for r in cities.values()):
        raise ValueError('Missing source data')
    target = APP/'trip_examples.json'
    if target.exists() and len(cities) < len(load(target)['cities']) * .9:
        raise ValueError('City coverage fell by more than 10%, review before replacing')
    lines = [json.dumps(k, ensure_ascii=False) + ': ' + json.dumps(v, sort_keys=True)
             for k, v in sorted(cities.items())]
    header = {k: v for k, v in data.items() if k != 'cities'}
    text = json.dumps(header)[:-1] + ', "cities": {\n  ' + ',\n  '.join(lines) + '\n}}\n'
    tmp = target.with_suffix('.tmp')
    tmp.write_text(text, encoding='utf-8')
    tmp.replace(target)
