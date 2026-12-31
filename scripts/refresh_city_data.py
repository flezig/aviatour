"""Rebuild the local city database with no partial publication on upstream errors."""
import json
import subprocess
import sys
import tempfile
from datetime import date
from pathlib import Path

from monthly_guides import period
from monthly_places import APP, FOOD, TAGS

TARGET = APP / 'monthly_cities.json'


def read(path):
    return json.loads(path.read_text(encoding='utf-8'))


def validate(record, point, fields, today):
    if any(record[k] != point[k] for k in ('lat', 'lon')):
        raise ValueError('Coordinates changed during collection')
    if not 0 <= (today - date.fromisoformat(record['date'])).days <= 7:
        raise ValueError('Stale staging data')
    if any(type(record[k]) is not int or record[k] < 0 for k in fields):
        raise ValueError('Bad counts')


def assemble(folder, today):
    start, end = period(today)
    sites = read(APP / 'weekend_landscape.json')
    cities = {}
    for code, point in sites.items():
        name = code + '.json'
        row = read(folder / 'places' / name)
        food = read(folder / 'food' / name)
        validate(row, point, TAGS, today)
        validate(food, point, FOOD, today)
        row.update({key: food[key] for key in FOOD})
        row['food_date'] = food['date']
        guide = folder / f'guides-{end}' / name
        if guide.exists():
            g = read(guide)
            if not (g['en'] and g['ru'] and type(g['views']) is int and g['views'] >= 0):
                raise ValueError(f'Bad guide for {code}')
            row['guide'] = g
        cities[code] = row
    return dict(collected=today.isoformat(), start=start.isoformat(), end=end.isoformat(), cities=cities)


def coverage(data):
    rows = data['cities'].values()
    return dict(cities=len(rows), guides=sum('guide' in row for row in rows),
                leisure=sum(any(row[k] for k in ('museums', 'galleries', 'theatres', 'sights', 'parks')) for row in rows),
                food=sum(bool(row['cafes'] or row['restaurants']) for row in rows),
                stops=sum(bool(row['bus'] or row['tram'] or row['metro']) for row in rows))


def publish(data, target=TARGET):
    counts = coverage(data)
    print(counts)
    previous = coverage(read(target)) if target.exists() else {}
    if (counts['cities'] < previous.get('cities', 0) or not all(counts.values())
            or any(counts[key] < n * .95 for key, n in previous.items())):
        raise ValueError('Coverage dropped, keeping the previous snapshot')
    # One city per line so reviewers can compare changes in git.
    def dump(value):
        return json.dumps(value, ensure_ascii=False, sort_keys=True)

    lines = [f'  {dump(k)}: {dump(v)}' for k, v in sorted(data['cities'].items())]
    header = {k: v for k, v in data.items() if k != 'cities'}
    temp = target.with_suffix('.tmp')
    temp.write_text(dump(header)[:-1] + ', "cities": {\n' + ',\n'.join(lines) + '\n}}\n', encoding='utf-8')
    if read(temp) != data:
        raise ValueError('Failed serialization')
    temp.replace(target)


def refresh(folder):
    for script, args in [('monthly_places.py', ['places']), ('monthly_places.py', ['food']),
                         ('monthly_guides.py', [])]:
        subprocess.run([sys.executable, Path(__file__).with_name(script), folder, *args], check=True)
    publish(assemble(folder, date.today()))


if __name__ == '__main__':
    if len(sys.argv) > 1:
        refresh(Path(sys.argv[1]))
    else:
        with tempfile.TemporaryDirectory() as tmp:
            refresh(Path(tmp))
