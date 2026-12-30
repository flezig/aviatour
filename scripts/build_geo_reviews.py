"""Aggregate the pinned MIT Geo Reviews sample. Run with DuckDB installed."""
from collections import defaultdict
import json
from pathlib import Path
import sys

URL = 'https://huggingface.co/datasets/d0rj/geo-reviews-dataset-2023/resolve/02366bc66bd43aa69e707747487ec8f3c22cac84/data/train-00000-of-00001-49261e4e5a35a5a0.parquet'
TARGET = Path(__file__).resolve().parents[1] / 'backend/app/weekend_geo_reviews.json'
CITIES = dict(MOW='Москва', LED='Санкт-Петербург', AER='Сочи', KZN='Казань',
              GOJ='Нижний Новгород', KGD='Калининград', KLF='Калуга', KUF='Самара',
              PKV='Псков', SVX='Екатеринбург', ВЛМ='Владимир')


def aggregate(path):
    import duckdb
    db = duckdb.connect()
    db.from_parquet(str(path)).create_view('reviews')
    if db.execute('select count(*) from reviews').fetchone()[0] != 500000:
        raise ValueError('Expected the complete Geo Reviews 2023 sample')
    result = {}
    for code, city in CITIES.items():
        rows = db.execute("""
            select name_ru, address, case
                when split_part(rubrics,';',1) in ('Кафе','Ресторан') then 'food'
                when split_part(rubrics,';',1) in ('Парк культуры и отдыха','Лесопарк','Ботанический сад') then 'parks'
                else 'places' end as category, count(*) as n, sum(rating)*2
            from reviews where list_contains(string_split(address, ', '), ?)
                and rating between 0 and 5 and length(trim(name_ru)) > 0
                and split_part(rubrics,';',1) in ('Музей','Достопримечательность','Театр','Зоопарк',
                    'Кафе','Ресторан','Парк культуры и отдыха','Лесопарк','Ботанический сад')
            group by 1,2,3 having count(*) >= 3 order by n desc,1,2
        """, [city]).fetchall()
        groups = defaultdict(list)
        for name, address, category, n, total in rows:
            if len(groups[category]) >= 10 or any(p['name'] == name for p in groups[category]):
                continue
            groups[category].append(dict(name=name, count=n, total=total))
        if not groups['places']:
            raise ValueError(city)
        result[code] = dict(year=2023, checked='2026-12-30', until='2027-06-30',
                            source='Яндекс, Geo Reviews Dataset 2023',
                            url='https://github.com/yandex/geo-reviews-dataset-2023',
                            license='https://github.com/yandex/geo-reviews-dataset-2023/blob/master/LICENSE.md',
                            licenseLabel='MIT', **groups)
    return result


if __name__ == '__main__':
    TARGET.write_text(json.dumps(aggregate(sys.argv[1]), ensure_ascii=False, indent=2) + '\n')
