"""Dated examples for two adults sharing a room. Never used as city averages."""
from datetime import date

from . import city_rating

DATA = city_rating.load_snapshot('trip_examples.json')
LABELS = {'room': 'Номер на двоих за ночь', 'meal': 'Обед в недорогом ресторане', 'ride': 'Поездка на транспорте'}


def example(code, today):
    if today.isoformat() < DATA['as_of']:
        return None
    row = DATA['cities'].get(code, {})
    items = {k: v for k, v in row.items() if 0 <= (today - date.fromisoformat(v['date'])).days <= 180}
    if not items:
        return None

    details, sources = [], []
    for key, label in LABELS.items():
        if key not in items:
            continue
        item = items[key]
        currency = '€' if key == 'room' else '$'
        stamp = date.fromisoformat(item['date'])
        details.append(f"{label} — {city_rating.number(item['price'])} {currency} ({stamp:%d.%m.%Y}).")
        if key == 'room':
            sources.append(dict(label='Top3Hotels', url='https://www.top3hotels.com/' + item['slug']))
        else:
            link = dict(label='CostCompass', url='https://costcompass.net/living/cities/' + item['slug'])
            if link not in sources:
                sources.append(link)
    total = None
    if len(items) == 3:
        # Two nights, half the room per person, two meals and two rides per day.
        amount = items['room']['price'] * DATA['eur_usd'] + 4 * (items['meal']['price'] + items['ride']['price'])
        total = round(amount)
        details.insert(0, f"Пример на два дня — около {total} $ на человека, если ехать вдвоём. "
                          "Включены две ночи в одном номере, четыре обеда и четыре поездки на каждого. Без перелёта.")
        sources.append(dict(label=f"Курс ЕЦБ за {DATA['fx_date']}",
                            url='https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/usd.xml'))
    else:
        details.insert(0, 'Есть отдельные примеры цен.')
    details.append('Цены приведены для примера и не влияют на балл.')
    return dict(usd=total, text=' '.join(details), sources=sources)
