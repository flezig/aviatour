// Экономкласс, добровольные изменения более чем за 48 часов до вылета.
// Строка содержит название, сдаваемый багаж, обмен, возврат, выбор места.
// null — услуга не включена или действие запрещено. Ваучер не равен деньгам.
const free = 'Без сбора';
const fee = 'Со сбором';
const seat = 'Включён';
const paid = 'Платно';
export const fares = {
  SU: {
    url: 'https://www.aeroflot.ru/info/fares/',
    note: 'Для обычных рейсов без опции «Шаттл». Условия зависят от направления и наличия мест по тарифу.',
    rows: [
      ['Базовый', null, fee, null, paid],
      ['Бюджет', '23 кг', fee, null, paid],
      ['Оптимум', '23 кг', fee, fee, paid],
      ['Максимум', '2 × 23 кг', free, free, seat],
    ],
  },
  S7: {
    url: 'https://www.s7.ru/ru/fares/',
    note: 'Для рейсов по России. Сбор за обмен взимают за операцию. На «Стандарте» сбор за возврат считают за каждую ценовую единицу. Возврат на сертификат оформляется по отдельным правилам.',
    rows: [
      ['Базовый, РФ', null, '4 500 ₽', null, paid],
      ['Стандарт, РФ', '23 кг', '2 500 ₽', '3 500 ₽', paid],
    ],
  },
  A4: {
    url: 'https://azimuth.ru/ru/passengers/fares',
    note: 'Обмен возможен до окончания регистрации. Выбор места стоит от 230 ₽.',
    rows: [
      ['Лёгкий', null, fee, null, paid],
      ['Гибкий', '23 кг', fee, fee, paid],
    ],
  },
  Y7: {
    url: 'https://www.nordstar.ru/passengers/conditions-fares/',
    note: 'Сборы за каждый участок маршрута. Стандартное место от 500 ₽. На рейсах между Красноярском и Норильском действует отдельная норма багажа.',
    rows: [
      ['Выгодно', null, '3 500 ₽', null, paid],
      ['Легко', '23 кг', 'от 2 500 ₽', '3 000 ₽', paid],
    ],
  },
  WZ: {
    url: 'https://flyredwings.com/fares/',
    note: 'Сборы в рублях для рейсов по России. На «Стандарте» бесплатно доступны места D, E, F в рядах 12–17 на SSJ 100. У других мест свои цены.',
    rows: [
      ['Лайт, РФ', null, '2 500 ₽', null, paid],
      ['Стандарт, РФ', '20 кг', '2 000 ₽', '3 500 ₽', 'Частично'],
      ['Максимум, РФ', '20 + 10 кг', free, '2 500 ₽', seat],
    ],
  },
  FZ: {
    url: 'https://www.flydubai.com/en/flying-with-us/fare-types/',
    note: 'Возврат только ваучером flydubai. На Value отмена обычно стоит 200 AED. Сборы и вес багажа зависят от маршрута. На Flex места с увеличенным пространством оплачиваются отдельно.',
    rows: [
      ['Lite', null, null, null, paid],
      ['Value', '20 кг', '150 AED', 'Ваучер со сбором', paid],
      ['Flex', '30 кг', free, 'Ваучер', seat],
    ],
  },
  G9: {
    url: 'https://www.airarabia.com/en/plan/reservation/fare-types',
    note: 'Для рейсов через ОАЭ, из ОАЭ и в ОАЭ, кроме Каира. На Basic возможен кредит на будущую поездку. На Ultimate доступны два изменения и выбор места со второго ряда. Сборы за пассажира за участок.',
    rows: [
      ['Basic, ОАЭ', null, 'от 200 AED', 'Кредит', paid],
      ['Ultimate, ОАЭ', '30–40 кг', free, '200 AED', seat],
    ],
  },
  AY: {
    url: 'https://www.finnair.com/gb-en/finnair-ticket-types',
    note: 'Внутри Европы на собственных рейсах Finnair. В Superlight в салон входит только небольшая сумка. На Flex можно выбрать стандартное или предпочтительное место.',
    rows: [
      ['Superlight, Европа', null, null, null, paid],
      ['Flex, Европа', '23 кг', free, free, seat],
    ],
  },
  KL: {
    url: 'https://www.klm.com/information/ticket-services/ticket-options',
    note: 'Межконтинентальные рейсы в Нидерланды из США. Стандартное место можно выбрать до начала регистрации. На обратном маршруте правила могут отличаться.',
    rows: [
      ['Standard, США → NL', '23 кг', '150 €', null, seat],
      ['Flex, США → NL', '23 кг', free, free, seat],
    ],
  },
  LH: {
    url: 'https://www.lufthansa.com/gb/en/europa-tarife-economy-class',
    note: 'На европейских маршрутах с тарифом Basic в салон включена только личная вещь. Чемодан на полку можно докупить.',
    rows: [['Basic, Европа', null, null, null, paid]],
  },
};

export function matchesFare([, hold, change, refund, selection], filters) {
  return (!filters.hold || Boolean(hold))
    && (!filters.change || change === free)
    && (!filters.refund || Boolean(refund && !['Ваучер', 'Ваучер со сбором', 'Кредит'].includes(refund)))
    && (!filters.seat || selection === seat);
}
