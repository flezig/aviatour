"""Collect OSM aggregates in sequential batches, resumable in a private staging directory."""
import json
import sys
import time
from datetime import date
from pathlib import Path

import httpx

from build_weekend_inventory import APP, ENDPOINT, TAGS

HEADERS = {'User-Agent': 'AviatourData/1.0 (https://github.com/flezig/aviatour)'}


FOOD = {'cafes': 'nwr[amenity=cafe][name]', 'restaurants': 'nwr[amenity=restaurant][name]'}


def collect(client, points, tags):
    query = '[out:json][timeout:90];' + ''.join(
        f"{tag}(around:6000,{point['lat']},{point['lon']});out count;"
        for point in points.values() for tag in tags.values())
    response = client.post(ENDPOINT, data={'data': query})
    response.raise_for_status()
    data = response.json()
    rows = data['elements']
    if data.get('remark') or len(rows) != len(points) * len(tags):
        raise ValueError('Incomplete OSM response')
    stamp = date.fromisoformat(data['osm3s']['timestamp_osm_base'][:10])
    if not 0 <= (date.today() - stamp).days <= 7:
        raise ValueError('Unexpected OSM timestamp')
    counts = iter(rows)
    result = {}
    for code, point in points.items():
        record = dict(lat=point['lat'], lon=point['lon'], date=stamp.isoformat())
        for key in tags:
            row = next(counts)
            value = int(row['tags']['total'])
            if row['type'] != 'count' or value < 0:
                raise ValueError('Invalid count')
            record[key] = value
        result[code] = record
    return result


def gather(client, batch, output, tags):
    for attempt in range(3):
        try:
            rows = collect(client, batch, tags)
            break
        except (ValueError, httpx.HTTPError, KeyError) as error:
            print(str(error)[:160], flush=True)
            if isinstance(error, httpx.HTTPStatusError) and error.response.status_code == 429:
                if attempt == 2:
                    raise
                time.sleep(max(90, int(error.response.headers.get("Retry-After", 0))))
                continue
            if attempt == 2:
                if len(batch) == 1:
                    raise
                items = list(batch.items())
                mid = len(items) // 2
                gather(client, dict(items[:mid]), output, tags)
                gather(client, dict(items[mid:]), output, tags)
                return
            time.sleep(5 * (attempt + 1))
    for code, record in rows.items():
        (output / (code + '.json')).write_text(json.dumps(record))
    print(next(iter(batch)), len(rows), flush=True)
    time.sleep(20 if tags == FOOD else 14)


if __name__ == '__main__':
    kind = sys.argv[2]
    tags, size = {'places': (TAGS, 140), 'food': (FOOD, 400)}[kind]
    output = Path(sys.argv[1]) / kind
    output.mkdir(parents=True, exist_ok=True)
    sites = json.loads((APP / 'weekend_landscape.json').read_text())
    todo = [k for k in sites if not (output / (k + '.json')).exists()]
    with httpx.Client(timeout=120, headers=HEADERS) as client:
        for i in range(0, len(todo), size):
            gather(client, {k: sites[k] for k in todo[i:i+size]}, output, tags)
