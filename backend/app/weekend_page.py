"""Standalone personal weekend page."""
import calendar
from datetime import date
from urllib.parse import urlencode

from . import city_rating as base, season_pages as season, weekend
from .city_pages import MONTH_NAMES, esc
from .city_rating import number
from .weekend_dimensions import BEACH_RESORTS, KEYS, LABELS, landscape_for
from .weekend import LEISURE_METHOD, PROFILES, assess, outdoor_score, weather_preference

TEMPERATURES = {'cool': 'Прохладно', 'mild': 'Умеренно', 'warm': 'Тепло'}
MESSAGES = {
    'outside': 'Предупреждение относится к другим районам.',
    'unknown': 'Проверить предупреждения не удалось. Балл скрыт.',
    'blocked': 'FCDO предупреждает о поездках по направлению. Балл скрыт.',
    'regional': 'FCDO предупреждает о поездках в отдельные районы. До сверки маршрута балл скрыт.',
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
    criteria = ''.join(f'<li>{row["label"]} ({row["weight"]}%) — ' +
                       (number(row['score']) if row['score'] is not None else 'нет оценки') + '</li>'
                       for row in info['criteria'])
    status = 'Нет оценки' if info['score'] is None else number(round(info['score'], 1))
    if info['state'] in ('blocked', 'regional', 'outside'):
        status = 'Есть предупреждение'
    return f'''<details class="wk-safety"><summary>Безопасность<span>{status}</span></summary>
<p>{esc(info["region"] or MESSAGES[info["state"]])} {source}</p><ul>{criteria}</ul>
<p>Архивная статистика жертв умышленных убийств на 100 тысяч жителей за год.</p>
<p><a href="https://data.unodc.org/api/dataset/reports/hom-victim-city">Город, UNODC</a> — {observation("city")}.
<a href="https://data.worldbank.org/indicator/VC.IHR.PSRC.P5">Страна, Всемирный банк</a> — {observation("country")}.</p>
<p>Эти данные не измеряют риск для туриста. Для балла нужны все пять показателей.</p></details>'''


def page(code, month, year, today, profile, preference, advice, catalog, photo=False):
    city = season.CITIES[code]
    query = {'year': year, 'profile': profile}
    if preference is not None:
        query['temperature'] = preference
    preference = weather_preference(code, profile, preference)
    beach = preference == 'beach'
    modes = TEMPERATURES
    if code in BEACH_RESORTS and profile != 'walk':
        modes = {'beach': 'Пляж', 'cool': 'Прогулки в прохладу', 'mild': 'Прогулки в умеренную погоду',
                 'warm': 'Прогулки в тепле'}
    data = assess(code, month, year, today, profile, preference, advice, catalog)
    path = '/weekend/' + code
    back = f'/season/{code}?month={month}&amp;year={year}'

    def choices(label, options, field, selected):
        items = []
        for key, text in options.items():
            params = dict(month=month, **query)
            params[field] = key
            current = ' aria-current="true"' if key == selected else ''
            items.append(f'<a href="?{esc(urlencode(params))}"{current}>{esc(text)}</a>')
        return f'<p>{label}</p><nav class="season-mode" aria-label="{label}">{"".join(items)}</nav>'

    title = f'{city["city"]}, {MONTH_NAMES[month - 1].lower()} {year}'
    total = data['score']
    result = f'{total:.1f}'.replace('.', ',') if total is not None else 'Нет итога'
    codes = {code, *BEACH_RESORTS, *base.EVIDENCE, *base.ROUTES, *base.SURVEY_CITIES, *base.GUIDES}
    codes.intersection_update(season.CITIES)
    cities = ''.join(f'<option value="{k}"{" selected" if code == k else ""}>{esc(season.CITIES[k]["city"])} ({k})</option>'
                     for k in sorted(codes, key=lambda k: season.CITIES[k]['city']))
    periods = {(today.year + (today.month - 1 + i) // 12, (today.month - 1 + i) % 12 + 1) for i in range(12)}
    periods.add((year, month))
    months = ''.join(f'<option value="{y}-{m}"{" selected" if (y, m) == (year, month) else ""}>{MONTH_NAMES[m-1]} {y}</option>'
                     for y, m in sorted(periods))
    image = f'<img src="/photos/{esc(code)}.jpg" alt="">' if photo else ''
    state = data['safety']['state']
    note = MESSAGES[state] if state in ('unknown', 'blocked', 'regional') else ''
    if state == 'outside':
        note = data['safety']['region']
    if state == 'manual':
        note = 'Перед поездкой проверьте сводку МЧС.'
    summary = '' if total is not None else 'Недостаточно данных'
    if data['scores'][1] is None:
        summary = 'Для итога нужны цены на месте'
    if state in ('blocked', 'regional'):
        summary = 'Проверьте предупреждение'
    outdoor = outdoor_score(data['scores'][KEYS.index('climate')], data['scores'][KEYS.index('nature')], profile)
    outdoor_html = ''
    if outdoor is not None:
        outdoor_html = (f'<p id="outdoor"><strong>Климат и природа — {outdoor:.1f}/10</strong>'.replace('.', ',')
                        + ' Это отдельная оценка по двум показателям с учётом их весов в выбранном профиле. '
                        'Расходы и безопасность в неё не входят.</p>')
    calendar_html = ''
    if scores := data['months']:
        best = scores.index(max(scores))
        links = []
        for i, value in enumerate(scores):
            params = urlencode(dict(month=i+1, **query))
            links.append(f'<a href="?{esc(params)}" class="{"peak" if value == max(scores) else ""}">'
                         f'{season.SHORT[i]}<b>{number(value)}</b></a>')
        purpose = 'для пляжа' if beach else 'для прогулок'
        weather_note = 'Температура воздуха и осадки.'
        if data['light'] is not None:
            weather_note = 'Температура воздуха, осадки и длина дня.'
        if beach:
            weather_note += ' Температура воды не учитывается.'
        calendar_html = (f'<details class="visit-months"><summary>Лучший месяц {purpose} — '
                         f'{MONTH_NAMES[best].lower()}, {number(scores[best])}/10</summary>'
                         f'<nav aria-label="Климат по месяцам">{"".join(links)}</nav>'
                         f'<p>{weather_note} Без учёта цен.</p></details>')
    body = f'''<div class="wk">
<header class="wk-heading">{image}<div><h1>{esc(city["city"])}</h1>
<p>{MONTH_NAMES[month-1]} {year}</p></div>
<button type="button" class="wk-action" id="wk-change" hidden>Изменить</button></header>
<form hidden id="weekend-picker"><div class="rating-filters">
<label>Город <select name="city">{cities}</select></label>
<label>Месяц <select name="period">{months}</select></label>
<button class="btn-inline" type="submit">Показать</button></div></form>
<section class="wk-panel">
<details class="wk-settings"><summary>Настроить</summary>
{choices("Что важнее", {k: v[0] for k, v in PROFILES.items()}, "profile", profile)}
{choices("Погода для прогулок" if "beach" not in modes else "Как оценивать погоду", modes, "temperature", preference)}</details>
<h2>Рейтинг города</h2>
<strong class="wk-total"{base.score_tone(total)}>{result}</strong>{'<span> / 10</span>' if total is not None else ''}
{f'<p class="wk-hint">{summary}</p>' if summary else ''}
<div data-interests="{' '.join(data['themes'])}"></div>
{outdoor_html}
{calendar_html}
'''
    if profile != 'balanced' or preference != 'mild' or code in BEACH_RESORTS:
        body += f'<p class="wk-hint">{PROFILES[profile][0]}, {modes[preference].lower()}</p>'
    places = data['places']
    leisure = (f'В справочнике {len(places)} мест. Уточните часы работы перед поездкой.' if places else
               '' if data['inventory'] else 'Для оценки досуга пока мало данных о местах.')
    if places:
        leisure += '<details><summary>Посмотреть места</summary><ul>' + ''.join(
            f'<li><a href="{esc(p["url"])}">{esc(p["name"])}</a></li>' for p in places) + '</ul></details>'
    leisure += '<p>' + ('Афиша на выходные месяца есть у площадок — ' + esc(', '.join(data['events']))
                        if data['events'] else 'Подтверждённой афиши пока нет.') + '</p>'
    cost = esc(data['cost'])
    if data['price_url']:
        cost += f' <a href="{esc(data["price_url"])}">Budget Your Trip</a>'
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
    inv = data['inventory']
    if inv:
        center = 'точки города в каталоге' if inv is weekend.factors.monthly(code, today) else 'середины между двумя отелями'
        leisure = (f'В радиусе 6 км от {center} на карте отмечено музеев — {inv["museums"]}, '
                   f'галерей — {inv["galleries"]}, театров — {inv["theatres"]}, достопримечательностей — {inv["sights"]}, парков — {inv["parks"]}. '
                   f'<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a>, {inv["date"]}. {LEISURE_METHOD} ' + leisure)
    mobility += weekend.stop_info(code, today)
    if recognition := data['recognition']:
        leisure += '<p>' + esc(recognition['detail']) + '</p><ul>' + ''.join(
            f'<li>{esc(item["name"])} — <a href="{esc(item["url"])}">{esc(item["label"])}</a></li>'
            for item in recognition['items']) + '</ul>'
    if visitors := data['visitors']:
        leisure += (f'<p>{esc(visitors["detail"])}</p><details><summary>Оценки по местам</summary>'
                    '<p>Оценки визита по шкале от 0 до 10. К ответам по каждому месту добавляем '
                    '100 условных оценок на уровне среднего по опросу. Так малые выборки влияют меньше.</p><ol>')
        for place in visitors['places']:
            leisure += (f'<li>{esc(place["name"])} — {number(round(place["rating"], 2))} '
                        f'(оценок — {place["count"]}). После сглаживания — '
                        f'{number(round(place["adjusted"], 2))}.</li>')
        leisure += (f'</ol><p>Расчёт Aviatour по данным <a href="{esc(visitors["url"])}">'
                    f'{esc(visitors["source"])}</a>, <a href="{esc(visitors["license"])}">'
                    f'{esc(visitors.get("licenseLabel", "CC BY 4.0"))}</a>.</p></details>')
    rates = dict(hotel='', meal='', bus='')
    ticket = None
    if budget := data['budget']:
        rates = budget['rates']
        ticket = budget['ticket']
        cost += (f'<p><a href="{esc(budget["source"])}">Росстат, {budget["date"]}</a>. '
                 f'{"Ориентир" if budget["current"] else "Архивные цены"} на человека без перелёта.</p>')
        if ticket:
            cost += f'<a href="{esc(ticket["url"])}">{esc(ticket["name"])}, {ticket["price"]} ₽</a>'
    else:
        cost += '<p>Расчёт на одного человека без перелёта. Укажите цены в рублях.</p>'
    cost += f'''<div class="trip-calc">
        <label>Дней <select name="days"><option>2</option><option>3</option></select></label>
        <label>Ночь, ₽ <input name="night" type="number" min="0" step="any" value="{rates['hotel']}"></label>
        <label>Обед, ₽ <input name="meal" type="number" min="0" step="any" value="{rates['meal']}"></label>
        <label>Проезд, ₽ <input name="bus" type="number" min="0" step="any" value="{rates['bus']}"></label>
        <label>Развлечения за поездку, ₽ <input name="fun" type="number" min="0" step="any"
            placeholder="Укажите сумму" value="{ticket['price'] if ticket else ''}"></label>
        <output aria-live="polite"></output></div>'''
    cards = []
    details = [leisure, cost, climate, mobility, *(esc(text) for text in data['details'])]
    if guide := data['interest']:
        start = date.fromisoformat(guide.get('start', '2025-12-01'))
        end = date.fromisoformat(guide.get('end', '2026-11-30'))
        details[KEYS.index('popularity')] += (
            f'<p>Источники за период с {start:%d.%m.%Y} по {end:%d.%m.%Y} — '
            f'<a href="https://ru.wikivoyage.org/wiki/{esc(guide["ru"])}">Викигид</a> и '
            f'<a href="https://en.wikivoyage.org/wiki/{esc(guide["en"])}">Wikivoyage</a>. '
            'Просмотры отражают интерес читателей. Число туристов может отличаться.</p>')
    if landscape_for(code, today):
        details[KEYS.index('nature')] += ('<p>Городские парки учитываются в досуге и атмосфере. Для оценки природы отбрасываем по 5% самых высоких и низких точек суши. '
                       'Море даёт до 2,5 балла, ближайшая река или озеро — до 1,5. '
                       'Национальный парк и водопад дают до одного балла каждый. Расстояния считаем по прямой от точки города. Для парка берём точку из справочника, до входа путь может отличаться. В пределах 10 км прибавка полная, затем убывает до нуля на 40 км. Карты неполны, особенно для небольших объектов. '
                       'За леса добавляем до 2 баллов пропорционально доле леса на суше, максимум при 60% и выше. '
                       'При перепаде от 300 до 800 м прибавка растёт от 0 до 2,5 балла. '
                       'Без моря при перепаде ниже 150 м вычитаем до одного балла, при 100 м и меньше — один. '
                       'Ближе к морю снижение за равнину уменьшается до нуля в 10 км от берега. '
                       'За подтверждённую пустыню вычитаем 1,8 вместо поправки за равнину. '
                       'Это редакционная оценка разнообразия ландшафта. Максимум — 10 баллов. '
                       '<a href="/credits.html#landscape">Источники геоданных</a></p>')
    for label, weight, score, detail in zip(LABELS, data['weights'], data['scores'], details, strict=True):
        value = '—' if score is None else number(round(score, 1))
        bar = f'<meter min="0" max="10" value="{score:.2f}" aria-label="{label}"></meter>' if score is not None else '<span></span>'
        anchor = ' id="nature"' if label == LABELS[KEYS.index('nature')] else ''
        cards.append(f'<details class="wk-row"{anchor}><summary>{label}{bar}<b>{value}</b></summary>'
                     f'<div>Вес — {weight}%. {detail}</div></details>')
    body += f'''<div class="wk-rows">{"".join(cards)}</div>
{safety_html(data["safety"], city["country_code"])}
{f'<p class="wk-note">{esc(note)}</p>' if note else ''}</section>
<details class="wk-method"><summary>Как рассчитан рейтинг?</summary>
<p>{esc(data["explanation"])}</p>
<p>Умножаем каждый известный балл на его вес, складываем и делим на сумму учтённых весов. Без оценки безопасности её вес 12% исключён из расчёта. Когда известно меньше 40%, общий балл не рассчитываем.</p>
<p>Для досуга учитываем выбор мест, признание и оценки посетителей. Популярность рассчитана отдельно. Чем больше мест одной категории, тем меньше вклад каждого следующего. Если данных карты нет, оставляем примеры без балла. Афиша отдельно.</p>
<p>Для России сравниваем две ночи, четыре обеда и четыре поездки с медианой. За рубежом используем ориентир расходов за день с проживанием по данным путешественников. Сопоставление приблизительное. Без цен итог скрыт.</p>
<p>{"Для пляжа максимальный балл за температуру воздуха даём при 28–32 °C. Температуру воды не учитываем." if beach else "Для прогулок комфортные интервалы по порядку — 10–19, 16–25 и 20–29 °C."} При известной широте 10% оценки даёт длина дня, максимум при 12 часах. Остальное — температура и осадки.</p>
<p>55% дают маршруты из двух отелей, 45% — остановки автобуса, трамвая и метро по карте. Если данных о сети нет, учитываем только маршруты. При отсутствии актуального расписания используем пешее время.</p></details>
<a class="btn-inline" href="{back}">К другим месяцам и источникам</a></div>'''
    return season.layout(title, 'Выходные с учётом интересов и погоды', path,
                         [('Aviator', '/'), ('Города', '/season/'), (title, path)], body, script='/js/weekend.js')
