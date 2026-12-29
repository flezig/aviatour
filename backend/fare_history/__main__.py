"""Run from the repository root with PYTHONPATH=backend python -m fare_history."""
import argparse
from datetime import date
import json
from pathlib import Path
import sqlite3

import httpx

from app.catalog import BY_IATA

from .analysis import Trip, drops, inspect_trip, report
from .archive import archive
from .collect import capture, import_files
from .replay import LIMIT, benchmark
from .source import ROUTES, parameters


def execute(args: argparse.Namespace) -> dict:
    if args.command == "import":
        return import_files(args.db, args.month, args.files)
    if args.command == "capture":
        with httpx.Client(timeout=30, trust_env=False) as client:
            return capture(args.db, args.month, args.routes or list(ROUTES), client, refresh=args.refresh)
    with archive(args.db) as db:
        if args.command == "trip":
            if args.origin not in BY_IATA or args.destination not in BY_IATA or min(args.stops) < 0:
                raise ValueError("Проверьте аэропорты и число пересадок")
            origin = BY_IATA[args.origin]["city_code"]
            city = BY_IATA[args.destination]["city_code"]
            trip = Trip(args.origin, args.destination, args.outbound, args.inbound, *args.stops)
            return inspect_trip(db, f"{origin}-{city}", args.day, trip)
        parameters(ROUTES[0], args.month)
        if args.command == "report":
            return report(db, args.month, args.day)
        if args.command == "drops":
            return drops(db, args.month, args.day, args.min_rubles, args.min_percent,
                         intraday=args.intraday, since=args.since, min_stay_hours=args.min_stay_hours)
        return benchmark(db, args.month, args.through, since=args.since, limit=args.limit)


def main(argv=None):
    cli = argparse.ArgumentParser(description="Аналитика цен Aviator. Только capture обращается к сети.")
    cli.add_argument("--db", type=Path, required=True, help="Путь к личной базе .sqlite3 вне сайта")
    sub = cli.add_subparsers(dest="command", required=True)
    ingest = sub.add_parser("import", help="Импортировать сохранённые ответы одним пакетом")
    ingest.add_argument("files", nargs="+", type=Path, metavar="ORG-DST.json")
    collect = sub.add_parser("capture", help="Один проход по маршрутам, без расписания")
    collect.add_argument("--routes", nargs="+", metavar="ORG-DST", choices=ROUTES)
    collect.add_argument("--refresh", action="store_true", help="Повторить один маршрут спустя час или более")
    summary = sub.add_parser("report", help="Проверить покрытие и соседние даты")
    declines = sub.add_parser("drops", help="Сравнить цены за два замера, без отправки уведомлений")
    declines.add_argument("--min-rubles", type=int, default=0)
    declines.add_argument("--min-percent", type=int, default=0)
    declines.add_argument("--min-stay-hours", type=int, default=0, help="Сколько часов нужно после прилёта")
    reference = declines.add_mutually_exclusive_group()
    reference.add_argument("--intraday", action="store_true", help="Взять два последних снимка за один день")
    reference.add_argument("--since", type=date.fromisoformat, metavar="YYYY-MM-DD",
                           help="Явно сравнить с указанной датой вместо вчерашней")
    trip = sub.add_parser("trip", help="История и альтернативы по аэропортам и датам")
    trip.add_argument("origin", type=str.upper, metavar="FROM")
    trip.add_argument("destination", type=str.upper, metavar="TO")
    trip.add_argument("outbound", type=date.fromisoformat, metavar="OUT")
    trip.add_argument("inbound", type=date.fromisoformat, metavar="BACK")
    trip.add_argument("--stops", nargs=2, type=int, default=(0, 0), metavar=("OUT", "BACK"))
    replay = sub.add_parser("benchmark", help="Проверить правила на сохранённых ответах")
    replay.add_argument("--limit", type=int, default=LIMIT, choices=range(1, LIMIT + 1),
                        help="Максимум проверок на город вылета в день")
    replay.add_argument("--since", type=date.fromisoformat, metavar="YYYY-MM-DD", help="Первый день включительно")
    replay.add_argument("--through", type=date.fromisoformat, required=True, metavar="YYYY-MM-DD")
    for command in (ingest, collect, summary, declines, replay):
        command.add_argument("--month", required=True, metavar="YYYY-MM", help="Месяц вылета")
    for command in (summary, trip, declines):
        command.add_argument("--day", type=date.fromisoformat, required=True, help="День наблюдения по Москве")
    args = cli.parse_args(argv)
    try:
        result = execute(args)
    except (ValueError, sqlite3.Error, OSError) as exc:
        cli.error(str(exc))
    print(json.dumps(result, indent=2, ensure_ascii=False))
    return 1 if result.get("pending") else 0


if __name__ == "__main__":
    raise SystemExit(main())
