"""Aggregate anonymous Madrid museum satisfaction responses. Never persist individual rows."""
import argparse
import csv
import io
import json
from collections import defaultdict
from datetime import date
from pathlib import Path
from urllib.request import urlopen

DATASET = 'https://datos.madrid.es/dataset/300683-0-estudio-museos-exposiciones'
CSV_URL = 'https://datos.madrid.es/dataset/300683-0-estudio-museos-exposiciones/resource/300683-6-estudio-museos-exposiciones/download/microdatos_2025_063_esu.csv'
OUTPUT = Path(__file__).resolve().parents[1] / 'backend/app/weekend_visitors.json'
MUSEUMS = {
    'Planetario de Madrid': 'Мадридский планетарий',
    'Historia de Madrid': 'Музей истории Мадрида',
    'Salas de Exposiciones Conde Duque': 'Выставочные залы Конде-Дуке',
    'San Isidro. Los Orígenes de Madrid': 'Музей Сан-Исидро',
    'Arte Contemporáneo': 'Музей современного искусства',
    'San Antonio de la Florida': 'Часовня Сан-Антонио-де-ла-Флорида',
    'Imprenta Municipal - Artes del Libro': 'Муниципальный музей книгопечатания',
    'Templo de Debod': 'Храм Дебод',
    'Castillo de la Alameda': 'Замок Аламеда',
}


def aggregate(stream):
    reader = csv.DictReader(stream, delimiter=';', strict=True)
    venue, = [k for k in reader.fieldnames if k.startswith('1_¿Qué museo')]
    overall, = [k for k in reader.fieldnames if k.startswith('6_') and 'valoración global' in k]
    seen = set()
    totals = defaultdict(int)
    counts = defaultdict(int)
    for row in reader:
        if row['status'] != 'Completa' or not row[overall].strip():
            continue
        key = row['id'].strip()
        score = int(row[overall])
        name = row[venue].strip()
        if not key or key in seen or not row['start_date'].startswith('2025-') or not 0 <= score <= 10:
            raise ValueError(f'Invalid response on line {reader.line_num}')
        seen.add(key)
        counts[name] += 1
        totals[name] += score
    if counts.keys() != MUSEUMS.keys():
        raise ValueError('Review the museum mapping before replacing the snapshot')
    return [{'name': label, 'count': counts[name], 'total': totals[name]} for name, label in MUSEUMS.items()]


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--csv', type=Path, help='Local copy of the official 2025 CSV')
    args = parser.parse_args()
    with (args.csv.open('rb') if args.csv else urlopen(CSV_URL, timeout=120)) as source:
        places = aggregate(io.TextIOWrapper(source, encoding='utf-8-sig', newline=''))
    survey = dict(year=2025, checked=date.today().isoformat(), until='2027-06-30',
                  source='Ayuntamiento de Madrid', url=DATASET + '/information',
                  license='https://creativecommons.org/licenses/by/4.0/', places=places)
    OUTPUT.write_text(json.dumps({'MAD': survey}, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
