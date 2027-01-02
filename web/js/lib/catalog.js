import { inactiveCodes } from './catalog-codes.js';

export const listed = value => !inactiveCodes.has(value);
export const listedOffer = o => !!o && [o.city_code, o.origin_city_code, o.origin_airport, o.destination_airport].every(listed);

const searchOnly = new Set(['SIP', 'EGO', 'URS', 'СОЛ']);
export const recommendable = code => listed(code) && !searchOnly.has(code);
const standalone = new Set(['SIP', 'PRN', 'SUI']);
export const cityOnly = code => standalone.has(code);
