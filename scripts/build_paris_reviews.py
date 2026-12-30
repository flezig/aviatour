"""Aggregate only museum, date and rating from the CC BY 4.0 Zenodo workbook."""
from collections import Counter
import json
from pathlib import Path
import sys

NAMES = {
    'Louvre Museum': 'Лувр',
    'Petit Palais': 'Малый дворец',
    'Musée du quai Branly - Jacques Chirac': 'Музей на набережной Бранли',
    "Musée d'Orsay": 'Музей Орсе',
    'Fondation Louis Vuitton': 'Фонд Louis Vuitton',
}


def build(path):
    from openpyxl import load_workbook
    book = load_workbook(path, read_only=True, data_only=True)
    try:
        rows = book.active.iter_rows(values_only=True)
        header = next(rows)
        if (header[0], header[10], header[11]) != ('Museum Name', 'review rating', 'review datetime utc'):
            raise ValueError('Unexpected museum survey columns')
        counts, totals = Counter(), Counter()
        for row in rows:
            name, rating, when = row[0], row[10], row[11]
            if name not in NAMES:
                continue
            if rating not in range(1, 6) or when.year != 2024:
                raise ValueError('Review museum survey scale and period')
            counts[name] += 1
            totals[name] += rating * 2
        if counts.keys() != NAMES.keys():
            raise ValueError('Missing museums')
        return dict(year=2024, checked='2026-12-30', until='2027-06-30',
                    source='Author1, Global Museum Visitor Reviews Dataset, Zenodo',
                    url='https://doi.org/10.5281/zenodo.15302409',
                    license='https://creativecommons.org/licenses/by/4.0/',
                    places=[dict(name=label, count=counts[key], total=totals[key]) for key, label in NAMES.items()])
    finally:
        book.close()


if __name__ == '__main__':
    target = Path(__file__).resolve().parents[1] / 'backend/app/weekend_paris_reviews.json'
    target.write_text(json.dumps({'PAR': build(sys.argv[1])}, ensure_ascii=False, indent=2) + '\n')
