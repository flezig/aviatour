from datetime import date
from io import StringIO
from pathlib import Path

import pytest

from app import weekend, weekend_page
from app.weekend_factors import VISITORS, visitor_ratings

DAY = date(2026, 12, 30)


def test_import_only_completed_overall_ratings(monkeypatch):
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[2] / 'scripts'))
    import build_visitor_ratings as importer
    monkeypatch.setattr(importer, 'MUSEUMS', {'Museo': 'Музей'})
    header = 'id;start_date;status;1_¿Qué museo;6_valoración global;7_comments\n'
    rows = ('1;2025-01-01;Completa;Museo;0;private\n'
            '2;2025-01-01;Completa;Museo;9;private\n'
            '3;2025-01-01;Parcial;Museo;10;skip\n'
            '4;2025-01-01;Completa;Museo;;skip\n')
    assert importer.aggregate(StringIO(header + rows)) == [dict(name='Музей', count=2, total=9)]
    for invalid in [rows + rows, rows.replace(';9;', ';11;'), rows.replace('Museo', 'Unknown')]:
        with pytest.raises(ValueError):
            importer.aggregate(StringIO(header + invalid))


def test_snapshot_and_shrinkage():
    result = visitor_ratings('MAD', DAY, 9)
    assert result['count'] == 5008 and len(result['places']) == 9
    assert result['places'][0]['name'] == 'Часовня Сан-Антонио-де-ла-Флорида'
    castle = next(p for p in result['places'] if p['name'] == 'Замок Аламеда')
    assert castle['rating'] == pytest.approx(104 / 11)
    assert castle['adjusted'] == pytest.approx((104 + 100 * 44971 / 5008) / 111)
    assert visitor_ratings('MAD', DAY, 0)['delta'] == .5
    assert visitor_ratings('MAD', DAY, 10)['delta'] < 0
    assert visitor_ratings('MAD', DAY, None) is None
    assert visitor_ratings('XXX', DAY, 6) is None
    assert visitor_ratings('MAD', date(2026, 12, 29), 8) is None
    assert visitor_ratings('MAD', date(2027, 7, 1), 8) is None


def test_sparse_samples_and_invalid_data(monkeypatch):
    places = [dict(name='Музей', count=1, total=10)]
    monkeypatch.setitem(VISITORS['MAD'], 'places', places)
    assert 0 < visitor_ratings('MAD', DAY, 5)['delta'] < .001
    places[0]['count'] = 0
    assert visitor_ratings('MAD', DAY, 5) is None


def test_madrid_page_and_rating(monkeypatch):
    advice = {'status': 'published'}
    report = weekend.base.report('MAD', 12, 2026, DAY)
    current = weekend.overview(report, DAY, advice)
    page = weekend_page.page('MAD', 12, 2026, DAY, 'balanced', 'mild', advice, {})
    survey = current['visitors']
    assert survey['detail'] in current['components'][0]['fact'] and survey['detail'] in page
    assert 'Мадридский планетарий' in page and '1681' in page and survey['url'] in page
    assert 'CC BY 4.0' in page and '9,24 вместо 9,28' in page
    assert current['components'][0]['score'] == 9.2
    monkeypatch.delitem(VISITORS, 'MAD')
    original = weekend.overview(report, DAY, advice)
    assert original['components'][0]['score'] == 9.3
    assert original['coverage'] == current['coverage'] and original['visitors'] is None


def test_geo_sample_is_dated_separate_and_scaled():
    from app.weekend_factors import GEO
    assert len(GEO) == 11
    assert sum(p['count'] for s in GEO.values() for p in s['places']) == 2472
    for code, survey in GEO.items():
        data = visitor_ratings(code, DAY, 8)
        assert data['licenseLabel'] == 'MIT' and '2023' in data['detail']
        assert 'food' not in data and 'parks' not in data
        assert len(data['places']) == len({p['name'] for p in data['places']})
        assert all(0 <= p['rating'] <= 10 and p['count'] >= 3 for p in data['places'])
        assert visitor_ratings(code, date(2027, 7, 1), 8) is None


def test_paris_uses_independent_archived_sample():
    result = visitor_ratings('PAR', DAY, 9.8)
    assert result['count'] == 486 and len(result['places']) == 5
    assert result['delta'] < 0 and '2024' in result['detail']
    assert next(p for p in result['places'] if p['name'] == 'Лувр')['rating'] == pytest.approx(750 / 87)
