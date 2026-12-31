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


def test_nature_without_prices_and_expired_budgets():
    catalog = city_pages.load()
    for period, day in [('2026-12', date(2026,12,31)), ('2027-01', date(2027,1,1)),
                        ('2027-02', date(2027,2,28)), ('2027-03', date(2027,3,1))]:
        rows = destinations.directory(catalog, set(), {}, day, period)['cities']
        assert all(0 <= c['nature'] <= 10 for c in rows)
        ru = {c['code']: c for c in rows if c['cc'] == 'RU'}
        assert len(ru) >= 243
        assert all('forest_pct' in destinations.dimensions.LANDSCAPES[k] for k in ru)
        assert ru['AER']['nature'] == 10
        assert 'mountains' in ru['KJA']['tags']
        badge = destinations.city_rating.badge('FTA', 1, year=2027, today=day)
        assert 'Природа' in badge and 'year=2027#nature' in badge
        assert any('score' not in c for c in ru.values())
        if period != '2027-03':
            assert sum('score' in c for c in ru.values()) >= 93
            # The original 40% gains leisure (20%) and atmosphere (15%) with the monthly map.
            expected = 75 if destinations.weekend.factors.monthly('KJA', day) else 40
            assert ru['KJA']['coverage'] == expected
        else:
            assert 'rub' not in ru['KJA'] and 'score' not in ru['KJA']


def test_outdoor_scores_without_trip_rating():
    from app import weekend, weekend_page

    day = date(2026, 12, 31)
    rows = destinations.directory(city_pages.load(), set(), {}, day, '2026-12')['cities']
    cities = {c['code']: c for c in rows}
    assert all(0 <= c['outdoor'] <= 10 for c in rows)
    for code in 'DUS ZAG LEJ LYS LON MIL TGD SOF'.split():
        city = cities[code]
        assert 'score' not in city
        page = weekend_page.page(code, 12, 2026, day, 'balanced', 'mild', {}, {})
        value = f"{city['outdoor']:.1f}".replace('.', ',')
        assert f'Климат и природа — {value}/10' in page
    assert weekend.outdoor_score(10, 0) == 6.5
    assert weekend.outdoor_score(None, 5) is None
    assert weekend.outdoor_score(5, None) is None
