# <img src="web/favicon.svg" width="32" height="32" alt=""> Aviator

[Открыть сайт](https://aviatour.vercel.app/) / [Куда поехать](https://aviatour.vercel.app/city/) / [Как считаем рейтинг](https://aviatour.vercel.app/how-we-count.html)

Aviator помогает выбрать поездку по бюджету, погоде и времени на месте. Можно сравнить рейсы, посмотреть маршрут на два дня и сохранить план поездки.

[![Стамбул за 48 часов. Маршрут первого дня от площади Султанахмет до Галатского моста](docs/product/visuals/istanbul-guide.jpg)](https://aviatour.vercel.app/)

[Авторы фотографий и лицензии](https://aviatour.vercel.app/credits.html)

## Для команды

[![Web checks](https://github.com/flezig/aviatour/actions/workflows/web-checks.yml/badge.svg?branch=main)](https://github.com/flezig/aviatour/actions/workflows/web-checks.yml?query=branch%3Amain)

[Задачи](https://github.com/flezig/aviatour/issues) / [Доска](https://github.com/users/flezig/projects/1) / [PR в main](https://github.com/flezig/aviatour/pulls?q=is%3Aopen+is%3Apr+base%3Amain) / [Порядок выпуска](docs/collaboration.md#совместный-выпуск)

| Что меняем | Где искать | Подробности |
| --- | --- | --- |
| Главная и поиск | [Сайт](web/), [форма и выдача](web/js/search.js), [подборки](web/js/home-ideas.js) | [Дизайн](docs/design-system.md), [макеты](docs/product/) |
| Города и рейтинг | [Каталог](web/js/city-directory.js), [расчёт](backend/app/destinations.py) | [Оценка города](docs/weekend.md), [сезонность](docs/season-rating.md) |
| Жильё и поездки | [Данные](web/data/), [план поездки](web/js/plan.js) | [Подбор жилья](docs/stay-feed.md), [планирование](docs/trip-planning.md) |
| API и цены | [FastAPI](backend/app/main.py), [настройка](backend/README.md) | [Контракт](docs/api-contract.md), [история цен](docs/fare-history.md) |
| iPhone | [SwiftUI](Aviator/), [проект Xcode](Aviator.xcodeproj/) | [Запуск, режимы MOCK и LIVE, тесты](docs/ios.md) |

## Запуск сайта

Нужен Python 3.12 или новее. FastAPI раздаёт сайт и API на одном порту. Собирать фронтенд отдельно не нужно.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements.txt
.venv/bin/python -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000
```

Откройте [главную](http://127.0.0.1:8000/) или [каталог городов](http://127.0.0.1:8000/city/). Для проверки сервера есть [health](http://127.0.0.1:8000/health).

Для поиска билетов скопируйте [пример настроек](backend/.env.example) в `backend/.env`, если файла ещё нет. Укажите `TRAVELPAYOUTS_API_TOKEN` и перезапустите сервер. Ключи храните только на сервере. Цены в выдаче взяты из кеша, наличие и итоговую стоимость проверяйте у продавца.

<details>
<summary>Ссылки на рейсы, партнёрские переходы и фотографии</summary>

Параметры поиска хранятся в адресе страницы. [Модуль ссылок](web/js/lib/links.js) формирует переход на Aviasales через `GET /go`. Условия работы `TRAVELPAYOUTS_MARKER` и `TRAVELPAYOUTS_TRS` описаны в [инструкции сервера](backend/README.md). На Vercel переменные задаются в проекте `aviatour`. После их изменения нужна новая публикация.

Миниатюры создаёт [build_web_thumbs.py](scripts/build_web_thumbs.py). [История решений по сайту](docs/handoffs/web-mvp.md) содержит результаты прежних проверок.

</details>

## Проверки

Для локальной проверки нужны Node.js 22 и окружение Python из предыдущего шага. Обе команды запускаются из корня проекта.

```sh
node --test tests/web/*.test.mjs
PYTHONPATH=backend .venv/bin/python -m pytest -q backend/tests
```

[Web checks](.github/workflows/web-checks.yml) также запускает [браузерные сценарии](tests/browser/) в Chromium и WebKit. В отчёте откройте упавшую группу, чтобы увидеть конкретный тест. Итоговый статус `web` объединяет результаты всех групп.

Для новой работы откройте [задачу](https://github.com/flezig/aviatour/issues/new/choose) и создайте ветку от свежей `main`. [Совместная работа](docs/collaboration.md) описывает передачу задачи, проверку изменений и публикацию на Vercel. [Инструкции для Codex](AGENTS.md) действуют во всём проекте.
