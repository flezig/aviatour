"""Indicative daily budgets checked 2027-01-02. Never live room rates."""
from statistics import median

# HikersBay /travel-cost/{path}?lang=en, USD-only daily table for one
# traveller staying in a hotel. The local-currency summary is a different
# estimate. Use the same USD section for Moscow (russia/moscow).
HOTEL = {
    'SYX': ('china/p/sanya', 65),
    'ALA': ('kazakhstan/almaty', 46),
    'MLE': ('maldives/male', 80),
    'MLA': ('malta', 110),
    'NQZ': ('kazakhstan/astana', 40),
    'RLG': ('germany/p/rostock', 120),
    'PDV': ('bulgaria/plovdiv', 67),
    'ZNZ': ('tanzania/zanzibar', 59),
}
HOTEL_MOSCOW = 62

# Hostelz daily total, including the dorm bed. No direct Moscow quote.
# Estimate the reference only, using the median ratio across shared cities.
HOSTEL = {
    'KSN': ('kostanay-kazakhstan', 43),
    'BUS': ('batumi-georgia', 32),
    'SYZ': ('shiraz-iran', 24),
    'THR': ('tehran-iran', 29),
}
OVERLAP = {'ALA': 67, 'NQZ': 70, 'PDV': 36, 'RLG': 86, 'SYX': 65, 'ZNZ': 36}
HOSTEL_REFERENCE = round(HOTEL_MOSCOW * median(v / HOTEL[k][1] for k, v in OVERLAP.items()))

# thingstodoin{city}.com/budget/mid-range/ for Asmara and Moscow.
MID_RANGE = {'ASM': ('asmara', (83 + 175) // 2)}
MID_MOSCOW = (78 + 206) // 2
USD = HOTEL | HOSTEL | MID_RANGE

# Yandex Travel budget category + Voykit mid daily spend excluding the bed.
# https://voykit.com/mineralnye-vody and https://voykit.com/taganrog
# Moscow: /hotels/moscow/filter-special-tariff-offers/ and voykit.com/moscow
RUB = {
    'TGK': ('taganrog', 2850, (1200 + 2000) // 2),
    'MRV': ('mineralniye-vodi', 2500, 3500),
}
RUB_MOSCOW = 2845 + 7000


def source(code):
    if code in HOTEL:
        return 'HikersBay'
    if code in HOSTEL:
        return 'Hostelz'
    if code in MID_RANGE:
        return 'Things to Do in Asmara'
    if code in RUB:
        return 'Яндекс Путешествия и Voykit'


def estimate(code):
    if code in RUB:
        slug, room, other = RUB[code]
        note = (f'За сутки на одного — около {room + other} ₽. Недорогой номер — {room} ₽, '
                f'остальные расходы по оценке Voykit — {other} ₽.')
        return room + other, RUB_MOSCOW, note, f'https://travel.yandex.ru/hotels/{slug}/'
    path, amount = USD[code]
    if code in HOTEL:
        return (amount, HOTEL_MOSCOW, f'С гостиницей — около {amount} $ на человека в день.',
                f'https://hikersbay.com/travel-cost/{path}?lang=en')
    if code in HOSTEL:
        return (amount, HOSTEL_REFERENCE,
                f'С ночёвкой в хостеле — около {amount} $ на человека в день. '
                'Базу для сравнения оценили по шести городам из Hostelz и HikersBay.',
                f'https://www.hostelz.com/is-{path}-worth-visiting')
    return (amount, MID_MOSCOW, 'С проживанием — 83–175 $ на человека в день. Для расчёта берём 129 $.',
            f'https://thingstodoin{path}.com/budget/mid-range/')
