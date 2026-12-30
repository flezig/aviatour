"""Update aggregate OSM counts for an equal 6 km radius around the two hotel midpoint."""
import json
import sys
import time
from pathlib import Path
from statistics import mean

import httpx

APP = Path(__file__).resolve().parents[1] / 'backend/app'
TARGET = APP / 'weekend_inventory.json'
ENDPOINT = 'https://overpass-api.de/api/interpreter'
TAGS = {'museums': 'nwr[tourism=museum][name]', 'galleries': 'nwr[tourism=gallery][name]',
        'theatres': 'nwr[amenity=theatre][name]', 'sights': 'nwr[tourism=attraction][name]',
        'parks': 'nwr[leisure=park][name]', 'bus': 'node[highway=bus_stop][name]',
        'tram': 'node[railway=tram_stop][name]', 'metro': 'nwr[station=subway][name]'}


def collect(route):
    lat, lon = (round(mean(a[k] for a in route['starts']), 5) for k in ('lat', 'lon'))
    query = '[out:json][timeout:35];' + ''.join(
        f'{tag}(around:6000,{lat},{lon});out count;' for tag in TAGS.values())
    response = httpx.get(ENDPOINT, params={'data': query}, timeout=45,
                         headers={'User-Agent': 'Aviatour/1.0 (https://github.com/flezig/aviatour)'})
    response.raise_for_status()
    data = response.json()
    if data.get('remark') or len(data['elements']) != len(TAGS):
        raise ValueError('Incomplete inventory')
    return dict(lat=lat, lon=lon, date=data['osm3s']['timestamp_osm_base'][:10],
                **{k: int(e['tags']['total']) for k, e in zip(TAGS, data['elements'], strict=True)})


if __name__ == '__main__':
    routes = json.loads((APP / 'city_rating_routes.json').read_text())
    rows = json.loads(TARGET.read_text()) if TARGET.exists() else {}
    failed = []
    for code in sys.argv[1:] or routes:
        try:
            rows[code] = collect(routes[code])
            print(code, rows[code], flush=True)
            TARGET.write_text(json.dumps(rows, indent=2, sort_keys=True, ensure_ascii=False) + '\n')
        except (ValueError, httpx.HTTPError) as error:
            if isinstance(error, httpx.HTTPStatusError) and error.response.status_code == 429:
                sys.exit('Rate limited. Retry remaining cities later.')
            failed.append(code)
            print(code, str(error)[:100], flush=True)
        time.sleep(8)
    if failed:
        sys.exit(f'Incomplete refresh: {failed}')
