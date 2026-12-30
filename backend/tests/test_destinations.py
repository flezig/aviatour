from datetime import date

from app import city_pages, destinations, season_pages


def test_directory_coverage_and_sources():
    catalog = city_pages.load()
    data = destinations.directory(catalog, {'IST'}, {'sea': ['AYT']}, date(2026, 12, 30), '2026-12')
    cities = {c['code']: c for c in data['cities']}
    assert len(cities) == len(data['cities']) == sum(map(len, catalog.directory))
    assert all(c['cc'] in data['countries'] for c in cities.values())
    assert all(c['area'] for c in data['countries'].values())
    assert data['countries']['TR']['free'] and data['countries']['TR']['currency'] == 'TRY'
    assert not data['countries']['FR']['free']
    assert 'svo' in cities['MOW']['terms']
    assert cities['IST']['photo'] and cities['IST']['point'] and 'score' not in cities['IST']
    assert cities['AYT']['usd'] == 210 and 'beach' in cities['AYT']['tags']
    assert cities['KZN']['rub'] == 8035 and cities['KZN']['coverage'] >= 40
    assert cities['KZN']['temp'] == season_pages.NORMALS['KZN']['temperature'][11]


def test_country_and_region_fallback():
    catalog = city_pages.load()
    page = city_pages.index_page(catalog, photos=set(), region='EU')
    assert 'country=FR' in page and 'country=TH' not in page
    page = city_pages.index_page(catalog, photos=set(), country='TR')
    assert 'data-city="IST"' in page and 'data-city="MOW"' not in page
    assert 'country=TR' in page
