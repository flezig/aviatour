import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const json = path => JSON.parse(readFileSync(new URL(path, root), 'utf8'));

test('все варианты меню жилья имеют фотографию из каталога городов', () => {
  const index = json('web/data/portrait-index.json');
  for (const code of Object.keys(json('web/data/hotel-locations.json'))) {
    assert.ok(Object.hasOwn(index, code), code);
  }
});

test('дополнительные ракурсы относятся к городу, имеют источник и не дублируют основную фотографию', () => {
  const views = new URL('web/photos/views/', root);
  const credits = readFileSync(new URL('web/photos/credits-views.md', root), 'utf8');
  assert.ok(readFileSync(new URL('web/photos/credits.md', root), 'utf8').endsWith(credits));
  const photos = json('web/photos/manifest.json');
  const files = readdirSync(views).filter(file => file.endsWith('.webp'));
  const known = new Set(photos.map(code => readFileSync(new URL('web/photos/s/' + code + '.webp', root), 'base64')));
  for (const file of files) {
    assert.ok(photos.includes(file.split('-')[0]), file);
    const data = readFileSync(new URL(file, views));
    assert.equal(data.toString('ascii', 8, 12), 'WEBP');
    assert.ok(!known.has(data.toString('base64')), file);
    known.add(data.toString('base64'));
    const meta = credits.split('\n').find(line => line.includes(file));
    assert.match(meta, /https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
    assert.match(meta, /creativecommons\.org|общественное достояние/);
  }
});

test('фотокаталог связывает каждый зарубежный город с его страной и локальным флагом', () => {
  const photos = json('web/photos/manifest.json');
  const index = json('web/data/portrait-index.json');
  const cities = new Map(json('backend/app/airports.json').map(row => [row.city_code, row]));
  assert.deepEqual(Object.keys(index).sort(), photos.slice().sort());
  for (const code of photos) {
    const city = cities.get(code);
    if (!city?.country || city.country_code === 'RU') {
      assert.equal(index[code], null, code);
      continue;
    }
    assert.deepEqual(index[code], [city.country_code, city.country], code);
    const flag = new URL('web/flags/' + city.country_code.toLowerCase() + '.svg', root);
    assert.ok(existsSync(flag), code);
  }
});

test('у каждого фото города есть обе миниатюры и одна запись об авторстве', () => {
  const photos = json('web/photos/manifest.json');
  const credits = readFileSync(new URL('web/photos/credits.md', root), 'utf8');
  const credited = Array.from(credits.matchAll(/^- \*\*([A-ZА-ЯЁ]{3})\*\*:/gm), match => match[1]);
  assert.deepEqual(credited.sort(), [...photos].sort());
  for (const code of photos) {
    for (const path of [code + '.jpg', 's/' + code + '.webp', 's/' + code + '.jpg']) {
      assert.ok(existsSync(new URL('web/photos/' + path, root)), path);
    }
  }
});
