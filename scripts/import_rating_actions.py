"""Import monthly aggregates of consented view_city/save_trip events, without identifiers."""
import csv
from datetime import date, timedelta
import json
from pathlib import Path
import sys


def snapshot(rows, today):
    if set(rows.fieldnames) != {'city', 'month', 'views', 'saves'}:
        raise ValueError('Expected only city, month, views, saves')
    period = (today.replace(day=1) - timedelta(days=1)).isoformat()[:7]
    cities = {}
    for row in rows:
        code = row['city']
        views, saves = int(row['views']), int(row['saves'])
        if (len(code) != 3 or not code.isalpha() or code != code.upper() or code in cities
                or row['month'] != period or not 0 <= saves <= views or None in row):
            raise ValueError('Invalid aggregate')
        if views >= 100 and saves >= 5:
            cities[code] = dict(views=views, saves=saves)
    return {'period': period, 'from': today.isoformat(), 'until': (today + timedelta(days=31)).isoformat(),
            'cities': cities}


if __name__ == '__main__':
    with open(sys.argv[1], encoding='utf-8-sig', newline='') as source:
        data = snapshot(csv.DictReader(source), date.today())
    path = Path(__file__).resolve().parents[1] / 'backend/app/weekend_actions.json'
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n')
