"""Public historical observations. Country statistics never fill a city field."""
import json
from datetime import date, timedelta
from typing import Annotated
from pathlib import Path

import httpx
from pydantic import BaseModel, ConfigDict, Field

from .catalog import AIRPORTS
from .runtime import TTLCache

ROOT = Path(__file__).parent
ISO = json.loads((ROOT / 'country_iso3.json').read_text())
REGISTRY = {a['city_code']: a['country_code'] for a in AIRPORTS if a.get('city_code') and a.get('city')}
FILE = ROOT / 'weekend_safety.json'
REMOTE = 'https://raw.githubusercontent.com/flezig/aviatour/safety-data/weekend_safety.json'
SOURCES = {
    'earthquakes': 'https://earthquake.usgs.gov/fdsnws/event/1/',
    'city': 'https://data.unodc.org/api/dataset/reports/hom-victim-city',
    'country': 'https://data.worldbank.org/indicator/VC.IHR.PSRC.P5',
    'road': 'https://data.worldbank.org/indicator/SH.STA.TRAF.P5',
    'night': 'https://ec.europa.eu/regional_policy/information-sources/maps/quality-of-life_en',
}


class Strict(BaseModel):
    model_config = ConfigDict(strict=True, extra='forbid', allow_inf_nan=False)


class Rate(Strict):
    year: int = Field(ge=1990)
    rate: float = Field(ge=0, le=100000)


class Survey(Strict):
    year: int = Field(ge=1990)
    percent: float = Field(ge=0, le=100)
    respondents: int = Field(gt=0)


class Snapshot(Strict):
    checked: str
    registry: dict[str, str]
    earthquakes: dict[str, Annotated[int, Field(ge=0, lt=20000)]]
    cities: dict[str, Rate]
    countries: dict[str, Rate]
    road: dict[str, Rate]
    night: dict[str, Survey]


def validate(data, previous, today):
    snapshot = Snapshot.model_validate(data)
    checked = date.fromisoformat(snapshot.checked)
    if checked > today or snapshot.checked < previous.get('checked', '') or snapshot.registry != REGISTRY:
        raise ValueError('Некорректная дата или неполный каталог')
    if snapshot.earthquakes.keys() != REGISTRY.keys():
        raise ValueError('Неполное покрытие городов USGS')
    for key in ('cities', 'countries', 'road', 'night'):
        rows = data[key]
        allowed = set(ISO.values()) if key in ('countries', 'road') else REGISTRY.keys()
        if not rows or rows.keys() - allowed or any(row['year'] > checked.year for row in rows.values()):
            raise ValueError(f'Некорректная выборка {key}')
        for code, old in previous.get(key, {}).items():
            if key in ('cities', 'night') and code not in REGISTRY:
                continue  # Архивная запись за пределами текущего каталога.
            if code not in rows or rows[code]['year'] < old['year']:
                raise ValueError(f'Потеря наблюдения {key} {code}')


DATA = json.loads(FILE.read_text())


class Updates:
    def __init__(self, client):
        self.client = client
        self.cache = TTLCache(3600, 1)

    async def refresh(self):
        async def download():
            try:
                response = await self.client.get(REMOTE, timeout=2)
                response.raise_for_status()
                candidate = response.json()
                validate(candidate, DATA, date.today())
                DATA.update(candidate)
            except (httpx.HTTPError, ValueError):
                return False
            return True

        return await self.cache.get_or_create('safety', download)


def record(code):
    cc = REGISTRY[code]
    first = date.fromisoformat(DATA['checked']).replace(day=1)
    seismic = dict(start=first.replace(year=first.year - 1).isoformat(), end=(first - timedelta(days=1)).isoformat(),
                   count=DATA['earthquakes'][code], radius_km=100, min_magnitude=5)
    return dict(earthquakes=seismic, code=code, country_code=cc, checked=DATA['checked'], city=DATA['cities'].get(code),
                country=DATA['countries'].get(ISO.get(cc)), night=DATA['night'].get(code),
                road=DATA['road'].get(ISO.get(cc)), sources=SOURCES)


def statistics(info):
    def metric(key, label, source):
        item = info[key]
        value = f"{item['rate']:g}".replace('.', ',') if item else 'Нет данных'
        period = f" за {item['year']} год" if item else ''
        return (f'<div><dt>{label}</dt><dd><b>{value}</b>{period} '
                f'(<a href="{SOURCES[key]}">{source}</a>)</dd></div>')

    night = info['night']
    survey = ''
    if night:
        share = str(night['percent']).replace('.', ',')
        survey = (f'<p>В {night["year"]} году <b>{share}%</b> опрошенных жителей чувствовали себя в безопасности, '
                  f'гуляя ночью по городу в одиночку. Участников опроса — {night["respondents"]}. '
                  f'<a href="{SOURCES["night"]}">Еврокомиссия, DG REGIO</a></p>')
    checked = date.fromisoformat(info['checked']).strftime('%d.%m.%Y')
    quakes = info['earthquakes']
    start, end = [date.fromisoformat(quakes[k]).strftime('%d.%m.%Y') for k in ('start', 'end')]
    return f"""<div class="safety-data">{survey}
<p>Архивная статистика на 100 тысяч жителей за год</p>
<dl>{metric('city', 'Жертвы умышленных убийств в городе', 'UNODC')}
{metric('country', 'Жертвы умышленных убийств в стране', 'Всемирный банк')}
{metric('road', 'Погибшие в ДТП в стране', 'Всемирный банк')}</dl>
<p>По <a href="{SOURCES['earthquakes']}">каталогу USGS</a> за период {start}–{end} в радиусе 100 км от центра
города зарегистрировано землетрясений магнитудой от 5 — <b>{quakes['count']}</b>. Это история наблюдений.</p>
<small>Источники проверены {checked}. Эти данные не измеряют риск для туриста.</small></div>"""
