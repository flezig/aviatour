"""Build the domestic weekend basket from weekly EMISS 37426 dataGrid exports."""

import argparse
import json
import math
import re
from datetime import date
from decimal import Decimal, InvalidOperation
from pathlib import Path

APP = Path(__file__).resolve().parents[1] / "backend" / "app"
LABELS = {
    "Проживание в гостинице 3*, сутки с человека": "hotel",
    "Обед в столовой, кафе, закусочной (кроме столовой в организации), на 1 человека": "meal",
    "Проезд в городском автобусе, поездка": "bus",
}
ALIASES = {
    "Москва": "Город Москва столица Российской Федерации город федерального значения",
    "Санкт-Петербург": "Город Санкт-Петербург город федерального значения",
    "Олёкминск": "Олекминск",
}
AMBIGUOUS = {"Железногорск", "Ярцево", "Кировск (Апатиты)", "Набережные Челны (Нижнекамск)"}


def read_rates(files, week_key):
    rates = {}
    for path in files:
        batch = json.loads(path.read_text())
        if len(batch["results"]) != int(batch["__count"]):
            raise ValueError(f"Неполная выгрузка: {path}")
        for row in batch["results"]:
            metric = LABELS.get(row["dim58273"])
            if not metric:
                continue
            if row["dim30611"] != "рубль":
                raise ValueError(f"Цены нужны в рублях: {path}")
            fields = [key for key in row if key.startswith(week_key + "_")]
            if len(fields) != 1:
                raise ValueError(f"Проверьте ключ недели {week_key}: {path}")
            value = row[fields[0]]
            if value in (None, "", "-", "…"):
                continue
            try:
                price = float(Decimal(str(value).strip().replace(",", ".")))
            except (InvalidOperation, ValueError, OverflowError) as exc:
                raise ValueError(f"Некорректная цена в {path}") from exc
            if not math.isfinite(price) or price <= 0:
                raise ValueError(f"Некорректная цена в {path}")
            city = rates.setdefault(row["dim57831"], {})
            if metric in city:
                raise ValueError(f"Повтор города и показателя в {path}")
            city[metric] = price
    return rates


def build_snapshot(previous, domestic, rates, week_key, observed, checked, review_by):
    if not observed <= checked <= review_by:
        raise ValueError("Проверьте даты наблюдения, проверки и пересмотра.")
    if not re.fullmatch(rf"dim{observed.year}_[0-9]+", week_key):
        raise ValueError("Проверьте год и ключ недели ЕМИСС.")
    if str(observed) < previous["observed"] or str(checked) < previous["checked"]:
        raise ValueError("Нельзя подменять снимок более ранними данными.")
    reference = dict(previous["cities"])
    extra, partial = {}, {}
    for city in sorted((domestic | set(reference)) - AMBIGUOUS):
        values = rates.get(ALIASES.get(city, city), {})
        ordered = {k: values[k] for k in LABELS.values() if k in values}
        if city in reference:
            if len(ordered) != len(LABELS):
                raise ValueError(f"Нет полной корзины города фиксированной группы: {city}")
            reference[city] = ordered
        elif len(ordered) == len(LABELS):
            extra[city] = ordered
        elif ordered:
            partial[city] = ordered
    snapshot = dict(checked=str(checked), review_by=str(review_by), source=previous["source"],
                    cities=reference, observed=str(observed), additional_cities=extra, partial_cities=partial)
    history = previous.get("history", [])
    if str(observed) == previous["observed"]:
        if any(previous[key] != value for key, value in snapshot.items()) or previous.get("week_key", week_key) != week_key:
            raise ValueError("Повторная сборка той же недели должна воспроизвести цены и сроки.")
        return previous
    if any(s.get("week_key") == week_key for s in [previous, *history]):
        raise ValueError("Ключ недели уже использован для другой даты.")
    snapshot["week_key"] = week_key
    snapshot["history"] = [*history, {key: value for key, value in previous.items() if key != "history"}]
    return snapshot


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("files", type=Path, nargs="+")
    parser.add_argument("--week-key", required=True, help="Префикс столбца ЕМИСС, например dim2026_1859442")
    parser.add_argument("--observed", type=date.fromisoformat, required=True)
    parser.add_argument("--checked", type=date.fromisoformat, required=True)
    parser.add_argument("--review-by", type=date.fromisoformat, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if args.checked > date.today():
        parser.error("Дата проверки не может быть в будущем.")
    previous = json.loads((APP / "city_rating_prices.json").read_text())
    airports = json.loads((APP / "airports.json").read_text())
    domestic = {a["city"] for a in airports if a.get("city") and a["country_code"] == "RU"}
    try:
        rates = read_rates(args.files, args.week_key)
        snapshot = build_snapshot(previous, domestic, rates, args.week_key, args.observed, args.checked, args.review_by)
    except (ValueError, KeyError) as exc:
        parser.error(str(exc))
    args.output.write_text(json.dumps(snapshot, indent=2, ensure_ascii=False, allow_nan=False) + "\n")
    for key in ("cities", "additional_cities", "partial_cities"):
        print(f"{key}  {len(previous[key])} → {len(snapshot[key])}")


if __name__ == "__main__":
    main()
