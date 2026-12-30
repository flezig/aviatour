"""Refresh the reviewed city matches and country context. Run from repository root."""
import json
import math
from pathlib import Path
import httpx

APP = Path(__file__).resolve().parents[1] / 'backend/app'
CITY = 'https://data.unodc.org/api/dataset/v1/reports/hom-victim-city/data'
WORLD = 'https://api.worldbank.org/v2/country/all/indicator/VC.IHR.PSRC.P5?format=json&date=2021:2026&per_page=2000'
# Match the jurisdiction as well as the name. Never substitute Krasnodar Krai for Krasnodar.
MATCH = {
    'RUS:Moscow': 'MOW', 'RUS:Saint Petersburg': 'LED', 'AUT:Vienna': 'VIE',
    'CHE:Zurich': 'ZRH', 'NLD:Amsterdam': 'AMS', 'DEU:Berlin': 'BER',
    'HUN:Budapest': 'BUD', 'SRB:Belgrade': 'BEG', 'ESP:Madrid': 'MAD',
    'ESP:Barcelona': 'BCN', 'FRA:Paris': 'PAR', 'ITA:Rome': 'ROM',
    'ITA:Milan': 'MIL', 'POL:Warsaw': 'WAW', 'CZE:Prague': 'PRG',
    'GRC:Athens': 'ATH', 'FRA:Lyon': 'LYS', 'CHE:Geneva': 'GVA',
    'BGR:Sofia': 'SOF', 'DNK:Copenhagen': 'CPH', 'LVA:Riga': 'RIX',
    'LTU:Vilnius': 'VNO', 'NOR:Oslo': 'OSL', 'HRV:Zagreb': 'ZAG',
}


def get(url):
    response = httpx.get(url, timeout=40, follow_redirects=True)
    response.raise_for_status()
    return response.json()


def latest(rows):
    result = {}
    for key, year, value in rows:
        if key and value is not None and math.isfinite(value) and value >= 0:
            if key not in result or year > result[key]['year']:
                result[key] = dict(year=year, rate=round(value, 2))
    return result


def build():
    rows = []
    page = get(CITY)
    while True:
        if page['meta']['offset'] != len(rows) or not page['data']:
            raise ValueError('Incomplete city data')
        rows.extend(page['data'])
        if len(rows) >= page['meta']['total']:
            break
        page = get(f'{CITY}?offset={len(rows)}')
    meta, world = get(WORLD)
    if meta['pages'] != 1 or len(world) != meta['total']:
        raise ValueError('Incomplete country data')
    iso = json.loads((APP / 'country_iso3.json').read_text())
    cities = latest((MATCH.get(r['iso3_code'] + ':' + r['category']), r['year'], r['value'])
                    for r in rows if r['unitofmeasurement'] == 'Rate per 100,000 of city population')
    countries = latest((r['countryiso3code'], int(r['date']), r['value']) for r in world
                       if r['countryiso3code'] in iso.values())
    if set(cities) != set(MATCH.values()) or len(countries) < 100:
        raise ValueError('Review source coverage before replacing snapshot')
    return dict(cities=cities, countries=countries)


if __name__ == '__main__':
    data = build()
    (APP / 'weekend_safety.json').write_text(json.dumps(data, sort_keys=True, indent=2) + '\n')
