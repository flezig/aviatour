"""Standalone personal weekend page."""
import calendar
from datetime import date
from urllib.parse import urlencode

from . import city_rating as base, season_pages as season
from .city_pages import MONTH_NAMES, esc
from .city_rating import number
from .weekend import PROFILES, assess

TEMPERATURES = {'cool': 'Прохладно', 'mild': 'Умеренно', 'warm': 'Тепло'}
MESSAGES = {
    'unknown': 'Проверить предупреждения не удалось. Диапазон скрыт.',
    'blocked': 'FCDO предупреждает о поездках по направлению. Диапазон скрыт.',
    'regional': 'FCDO предупреждает о поездках в отдельные районы. До сверки маршрута диапазон скрыт.',
    'manual': 'Автоматической проверки предупреждений для России нет. Проверьте сводку МЧС.',
    'published': 'В полученном ответе FCDO нет отметки об ограничении поездок.',
}


def safety_html(info, cc):
    def observation(key):
        row = info[key]
        return f'{number(row["rate"])} за {row["year"]} год' if row else 'нет данных'

    links = season.ADVICE.get(cc, {})
    if cc == 'RU':
        source = f'<a href="{season.MCHS}">МЧС России</a>'
    else:
        mid = links.get('mid')
        source = f'<a href="{season.MFA}{esc(mid) + "/" if mid else ""}">МИД России</a>'
        if links.get('fcdo'):
            source += f', <a href="https://www.gov.uk/foreign-travel-advice/{esc(links["fcdo"])}">FCDO для британских граждан</a>'
            if info['updated']:
                source += f' (обновлено {esc(info["updated"][:10])})'
    return f'''<section class="season-method"><h2>Безопасность, 20%</h2>
<p>{MESSAGES[info["state"]]} {source}</p>
<p>Архивная статистика жертв умышленных убийств на 100 тысяч жителей за год.</p>
<p><a href="https://data.unodc.org/api/dataset/reports/hom-victim-city">Город, UNODC</a> — {observation("city")}.
<a href="https://data.worldbank.org/indicator/VC.IHR.PSRC.P5">Страна, Всемирный банк</a> — {observation("country")}.</p>
<p>Эти данные не измеряют риск для туриста. Оценка безопасности остаётся неизвестной.</p></section>'''


def page(code, month, year, today, profile, preference, advice, catalog):
    city = season.CITIES[code]
    data = assess(code, month, year, today, profile, preference, advice, catalog)
    path = '/weekend/' + code
    back = f'/season/{code}?month={month}&amp;year={year}'

    def choices(label, options, field, selected):
        items = []
        for key, text in options.items():
            params = dict(month=month, year=year, profile=profile, temperature=preference)
            params[field] = key
            current = ' aria-current="true"' if key == selected else ''
            items.append(f'<a href="?{esc(urlencode(params))}"{current}>{esc(text)}</a>')
        return f'<p>{label}</p><nav class="season-mode" aria-label="{label}">{"".join(items)}</nav>'

    title = f'{city["city"]}, {MONTH_NAMES[month - 1].lower()} {year}'
    bounds = data['bounds']
    result = '–'.join(f'{v:.1f}'.replace('.', ',') for v in bounds) if bounds else 'Нет итога'
    codes = {code, *base.EVIDENCE, *base.ROUTES, *base.SURVEY_CITIES, *base.GUIDES}
    codes.intersection_update(season.CITIES)
    cities = ''.join(f'<option value="{k}"{" selected" if code == k else ""}>{esc(season.CITIES[k]["city"])} ({k})</option>'
                     for k in sorted(codes, key=lambda k: season.CITIES[k]['city']))
    periods = {(today.year + (today.month - 1 + i) // 12, (today.month - 1 + i) % 12 + 1) for i in range(12)}
    periods.add((year, month))
    months = ''.join(f'<option value="{y}-{m}"{" selected" if (y, m) == (year, month) else ""}>{MONTH_NAMES[m-1]} {y}</option>'
                     for y, m in sorted(periods))
    body = f'''<header class="season-heading"><div><p>Мои выходные</p><h1>{esc(title)}</h1></div></header>
<div id="weekend-controls"><form hidden id="weekend-picker"><div class="rating-filters">
<label>Город <select name="city">{cities}</select></label>
<label>Месяц <select name="period">{months}</select></label>
<button class="btn-inline" type="submit">Показать</button></div></form></div>
<section class="season-method">
{choices("Что важнее", {k: v[0] for k, v in PROFILES.items()}, "profile", profile)}
{choices("Погода для прогулок", TEMPERATURES, "temperature", preference)}
<p>Диапазон из 10 при выбранных условиях</p><h2>{result}</h2>
<p>Подтверждено {data["coverage"]}% веса. Неизвестные показатели могут дать от 0 до 10 каждый. При покрытии меньше 40% диапазон скрыт.</p></section>
{safety_html(data["safety"], city["country_code"])}'''
    places = data['places']
    leisure = f'В справочнике {len(places)} мест. Уточните часы работы перед поездкой.'
    if places:
        leisure += '<details><summary>Посмотреть места</summary><ul>' + ''.join(
            f'<li><a href="{esc(p["url"])}">{esc(p["name"])}</a></li>' for p in places) + '</ul></details>'
    leisure += '<p>' + ('Афиша на выходные месяца есть у площадок — ' + esc(', '.join(data['events']))
                        if data['events'] else 'Подтверждённой афиши пока нет.') + '</p>'
    cost = esc(data['cost'])
    stay = data['lodging']
    if stay:
        cost += (f'<p>Медиана за ночь по {stay["count"]} отелям — {number(stay["price"])} ₽. '
                 f'Справочные цены 101Hotels от {stay["date"]}. Наличие на даты не проверено.</p>')
    last = date(year, month, calendar.monthrange(year, month)[1])
    if last >= today and any(h['city'] == code for h in catalog.get('hotels', [])):
        cost += (f'<div id="weekend-stay" data-city="{code}"><label>Заезд на две ночи, один взрослый '
                 f'<input type="date" min="{max(today, date(year, month, 1))}" max="{last}"></label>'
                 f'<p><output aria-live="polite"></output></p><a href="/?service=stays&amp;stay-city={code}">Открыть подборку жилья</a></div>')
    normal = season.NORMALS.get(code)
    climate = 'Нет климатических норм.'
    if normal:
        label, url = season.source_info(normal)
        climate = (f'Днём {number(normal["temperature"][month-1])} °C, за месяц '
                   f'{number(normal["precipitation"][month-1])} мм осадков. '
                   f'<a href="{esc(url)}">Нормы 1991–2020, {esc(label)}</a>.')
        if data['light'] is not None:
            climate += f' В середине месяца около {number(round(data["light"], 1))} ч светового дня.'
    mobility = ('Нет полной выборки маршрутов.' if data['minutes'] is None else
                f'Медиана пути — {number(round(data["minutes"], 1))} мин. Два отеля, пять мест и два времени в субботу. OSRM, OpenStreetMap.')
    cards = []
    for label, weight, score, detail in zip(('Чем заняться', 'Расходы', 'Комфорт сезона', 'Передвижение'),
                                            data['weights'], data['scores'], (leisure, cost, climate, mobility)):
        value = 'Нет оценки' if score is None else number(round(score, 1)) + '/10'
        cards.append(f'<article><h2>{label}, {weight}%</h2><strong>{value}</strong><div>{detail}</div></article>')
    body += f'''<div class="season-facts">{"".join(cards)}</div>
<details class="season-method"><summary>Как считать баллы</summary>
<p>Для досуга нужны пять мест в трёх категориях. До пяти баллов дают разные категории, ещё до пяти — число мест с убывающей отдачей. Для любителей культуры учитываем удвоенное число музеев и исторических мест. Афиша отдельно.</p>
<p>Расходы включают две ночи, четыре обеда и четыре поездки. Справочные цены отелей не подменяют корзину.</p>
<p>Комфортные интервалы по порядку — 10–19, 16–25 и 20–29 °C. При известной широте 10% оценки даёт длина дня, максимум при 12 часах. Остальное — температура и осадки.</p>
<p>За путь до 10 минут даём 10 баллов, затем вычитаем балл за каждые пять минут до нуля. Берём среднее по 20 проверкам.</p></details>
<a class="btn-inline" href="{back}">К другим месяцам и источникам</a>'''
    return season.layout(title, 'Выходные с учётом интересов и погоды', path,
                         [('Aviator', '/'), ('Города', '/season/'), (title, path)], body, script='/js/weekend.js')
