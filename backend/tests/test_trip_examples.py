from datetime import date, timedelta

from app import trip_examples as prices, weekend, weekend_page

DAY = date.fromisoformat(prices.DATA['as_of'])


def test_examples_match_catalogue_and_only_complete_baskets_get_totals():
    assert prices.DATA['cities'].keys() <= weekend.season.CITIES.keys()
    for code, row in prices.DATA['cities'].items():
        sample = prices.example(code, DAY)
        assert sample['sources']
        assert all(s['url'].startswith('https://') for s in sample['sources'])
        assert (sample['usd'] is not None) == (set(row) == {'room', 'meal', 'ride'})
        assert prices.example(code, DAY + timedelta(days=181)) is None
        assert prices.example(code, DAY - timedelta(days=1)) is None


def test_example_for_two_people_and_partial_data(monkeypatch):
    stamp = DAY.isoformat()
    room = dict(price=80, date=stamp, slug='los-angeles')
    meal = dict(price=12, date=stamp, slug='los-angeles')
    ride = dict(price=2, date=stamp, slug='los-angeles')
    row = dict(room=room, meal=meal, ride=ride)
    monkeypatch.setitem(prices.DATA['cities'], 'LAX', row)
    monkeypatch.setitem(prices.DATA, 'eur_usd', 1.1)
    sample = prices.example('LAX', DAY)
    assert sample['usd'] == 144
    assert len(sample['sources']) == 3
    ride['date'] = (DAY - timedelta(days=181)).isoformat()
    partial = prices.example('LAX', DAY)
    assert partial['usd'] is None and 'Поездка на транспорте' not in partial['text']


def test_examples_are_not_scores_and_sources_are_visible(monkeypatch):
    def overview(code):
        return weekend.overview(weekend.base.report(code, DAY.month, DAY.year, DAY), DAY)

    for code in ('LAX', 'IST'):
        result = overview(code)
        sample = prices.example(code, DAY)
        assert sample['text'] in result['components'][1]['fact']
        page = weekend_page.page(code, DAY.month, DAY.year, DAY, 'balanced', 'mild', {}, {})
        assert sample['text'] in page
        assert all(s['url'] in page for s in result['price_sources'])
        monkeypatch.delitem(prices.DATA['cities'], code)
        without = overview(code)
        assert result['components'][1]['score'] == without['components'][1]['score']
        assert result['coverage'] == without['coverage']
        assert result['score'] == without['score']
