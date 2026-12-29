"""Public Wikimedia Pageviews, user traffic to travel guides. No personal data."""
import json
import time
from pathlib import Path
from urllib.parse import quote

import httpx

APP = Path(__file__).resolve().parents[1] / 'backend/app'
PAGES = {
    'MOW': 'Moscow', 'KLF': 'Kaluga', 'DXB': 'Dubai', 'TLL': 'Tallinn', 'KZN': 'Kazan',
    'LED': 'Saint_Petersburg', 'EVN': 'Yerevan', 'TBS': 'Tbilisi', 'IST': 'Istanbul',
    'PAR': 'Paris', 'MAD': 'Madrid', 'BEG': 'Belgrade', 'GOJ': 'Nizhny_Novgorod',
    'SVX': 'Yekaterinburg', 'KUF': 'Samara', 'AER': 'Sochi', 'KGD': 'Kaliningrad',
    'PKV': 'Pskov', 'ARH': 'Arkhangelsk', 'IKT': 'Irkutsk', 'BKK': 'Bangkok',
    'HKT': 'Phuket', 'ВЛМ': 'Vladimir', 'VGD': 'Vologda', 'AYT': 'Antalya',
    'KMW': 'Kostroma', 'MMK': 'Murmansk', 'BZK': 'Bryansk', 'REN': 'Orenburg',
    'BCN': 'Barcelona', 'VLC': 'Valencia', 'VOG': 'Volgograd', 'VOZ': 'Voronezh',
    'PKC': 'Petropavlovsk-Kamchatsky', 'URS': 'Kursk', 'BQS': 'Blagoveshchensk',
    'MQF': 'Magnitogorsk', 'SCW': 'Syktyvkar',
}
START, END = '20251201', '20261130'


def count(client, lang, name):
    url = ('https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/'
           f'{lang}.wikivoyage/all-access/user/{quote(name)}/monthly/{START}/{END}')
    response = client.get(url)
    response.raise_for_status()
    rows = response.json()['items']
    if len({r['timestamp'] for r in rows}) != 12:
        raise ValueError('Incomplete year')
    return sum(r['views'] for r in rows)


if __name__ == '__main__':
    cities = {a['city_code']: a['city'] for a in json.loads((APP / 'airports.json').read_text())}
    output = {}
    with httpx.Client(timeout=12, headers={'User-Agent': 'Aviatour/1.0 (https://github.com/flezig/aviatour)'}) as client:
        for code, name in PAGES.items():
            try:
                ru = cities[code].replace(' ', '_')
                output[code] = dict(en=name, ru=ru, views=count(client, 'en', name) + count(client, 'ru', ru))
                print(code, output[code]['views'], flush=True)
            except (ValueError, httpx.HTTPError) as err:
                print(code, str(err)[:110], flush=True)
                if isinstance(err, httpx.HTTPStatusError) and err.response.status_code == 429:
                    raise
            time.sleep(.6)
    if len(output) < 20:
        raise ValueError('Incomplete import')
    (APP / 'weekend_interest.json').write_text(json.dumps(dict(start=START, end=END, cities=output),
                                                        ensure_ascii=False, indent=2) + '\n')
