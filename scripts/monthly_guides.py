"""Match Wikivoyage titles by name and location. Count complete bilingual years only."""
import gzip
import json
import math
import re
import sys
import time
from datetime import date, timedelta
from pathlib import Path
from urllib.parse import quote

import httpx

from monthly_places import APP, HEADERS


def download(client, path, url):
    if not path.exists():
        response = client.get(url)
        response.raise_for_status()
        path.write_bytes(response.content)
    return path


def titles(client, folder, lang):
    root = f'https://dumps.wikimedia.org/{lang}wikivoyage/latest/{lang}wikivoyage-latest-'
    coords = {}
    with gzip.open(download(client, folder / f'{lang}.gz', root + 'geo_tags.sql.gz'), 'rt', encoding='utf-8', errors='replace') as f:
        for line in f:
            for page, lat, lon in re.findall(r"\(\d+,(\d+),'earth',1,([-\d.]+),([-\d.]+),", line):
                coords[page] = float(lat), float(lon)
    index = {}
    with gzip.open(download(client, folder / f'{lang}-page.gz', root + 'page.sql.gz'), 'rt', encoding='utf-8', errors='replace') as f:
        for line in f:
            for page, name in re.findall(r"\((\d+),0,'([^'\\]+)',0,", line):
                if page in coords:
                    index[name] = coords[page]
    if len(index) < 500:
        raise ValueError('Missing Wikivoyage coordinates')
    return index


def near(point, center):
    lat, lon = center
    return math.hypot(lat - point['lat'], (lon - point['lon']) * math.cos(math.radians(lat))) * 111 <= 15


def match(client, folder):
    points = json.loads((APP / 'weekend_landscape.json').read_text())
    airports = json.loads((APP / 'airports.json').read_text())
    ru = {row['city_code']: row['city'] for row in airports if row.get('city')}
    names = download(client, folder / 'cities.json', 'https://api.travelpayouts.com/data/en/cities.json')
    en = {row['code']: row['name'] for row in json.loads(names.read_text())}
    known = json.loads((APP / 'weekend_interest.json').read_text())['cities']
    guides = {lang: titles(client, folder, lang) for lang in ('ru', 'en')}
    result = {}
    for code, point in points.items():
        pair = {}
        for lang, source in [('en', en), ('ru', ru)]:
            name = (known.get(code, {}).get(lang) or source.get(code) or '').replace(' ', '_')
            if name in guides[lang] and near(point, guides[lang][name]):
                pair[lang] = name
        if len(pair) == 2:
            result[code] = pair
    return result


def period(today):
    last = today.replace(day=1) - timedelta(days=1)
    first = today.replace(year=today.year - 1, day=1)
    return first, last


def views(client, lang, name, start, end):
    url = ('https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/'
           f'{lang}.wikivoyage/all-access/user/{quote(name, safe="")}/monthly/{start:%Y%m%d}/{end:%Y%m%d}')
    for attempt in range(4):
        try:
            response = client.get(url)
        except httpx.TransportError:
            if attempt == 3:
                raise
            time.sleep(10)
            continue
        if response.status_code == 404:
            return None
        if response.status_code not in (429, 502, 503, 504):
            break
        time.sleep(max(15 * (attempt+1), int(response.headers.get('Retry-After', 0))))
    response.raise_for_status()
    rows = response.json()['items']
    months = {end.year * 12 + end.month - 1 - i for i in range(12)}
    actual = {int(r['timestamp'][:4]) * 12 + int(r['timestamp'][4:6]) - 1 for r in rows}
    if len(rows) == 12 and actual == months and all(r['views'] >= 0 for r in rows):
        return sum(r['views'] for r in rows)


if __name__ == '__main__':
    folder = Path(sys.argv[1])
    folder.mkdir(exist_ok=True, parents=True)
    start, end = period(date.today())
    output = folder / f'guides-{end}'
    output.mkdir(exist_ok=True)
    with httpx.Client(timeout=90, headers=HEADERS, follow_redirects=True) as client:
        pairs = match(client, folder)
        print(len(pairs), start, end, flush=True)
        for code, pair in pairs.items():
            path = output / (code + '.json')
            if path.exists():
                continue
            counts = [views(client, lang, name, start, end) for lang, name in pair.items()]
            if None not in counts:
                path.write_text(json.dumps(dict(**pair, views=sum(counts)), ensure_ascii=False))
