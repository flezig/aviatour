"""Offline snapshot: python scripts/build_weekend_landscape.py CACHE_DIR
Requires numpy, Pillow, pyshp 3, shapely 2. Cache a full run (several GB)
to reproduce results with the same upstream versions. See web/credits.html.
"""
import io
import json
import math
import re
import struct
import subprocess
import sys
import zipfile
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlencode

import numpy as np
import shapefile
import shapely
from PIL import Image
from shapely.geometry import shape

APP = Path(__file__).resolve().parents[1] / 'backend/app'
sys.path.insert(0, str(APP.parent))
from app.season_pages import CITIES, NORMALS

RADIUS = 40
KM = 111.195
DESERT = {'DXB': 'https://www.mediaoffice.ae/en/general-information/geographic-location-climate'}
# Travelpayouts cities/airports, including replacement codes XIY and XWA.
FALLBACK = {'GHV': [25.519967,45.701567], 'SIA': [108.939783,34.341474],
            'VIL': [-15.935047,23.713233], 'ISN': [-103.628129,48.156289]}


def fetch(cache, name, url):
    path = cache / name
    if not path.exists():
        path.parent.mkdir(exist_ok=True, parents=True)
        tmp = path.with_suffix('.part')
        subprocess.run(['curl', '-fsSL', '--retry', '3', '--max-time', '1200',
                        '-A', 'AviatourData/1.0 (https://github.com/flezig/aviatour)',
                        url, '-o', str(tmp)], check=True)
        tmp.replace(path)
    return path


def sites():
    points = json.loads((APP/'destination_points.json').read_text())
    inventory = json.loads((APP/'weekend_inventory.json').read_text())
    for code in sorted(CITIES):
        if code in inventory:
            yield code, inventory[code]['lon'], inventory[code]['lat']
        elif code in points:
            yield code, *points[code]
        elif code in FALLBACK:
            yield code, *FALLBACK[code]
        else:
            yield code, NORMALS[code]['lon'], NORMALS[code]['lat']


def natural(cache, layer, classes=None):
    url = f'https://naturalearth.s3.amazonaws.com/10m_physical/ne_10m_{layer}.zip'
    with shapefile.Reader(str(fetch(cache, layer+'.zip', url))) as source:
        return [shape(row.shape.__geo_interface__) for row in source.iterShapeRecords()
                if not classes or (row.record['featurecla'] in classes and row.record['scalerank'] <= 8)]


def rivers(cache):
    # Select segments by long-term mean discharge before decoding geometries.
    for region in 'eu si as af au na sa ar'.split():
        name = f'HydroRIVERS_v10_{region}_shp.zip'
        url = 'https://data.hydrosheds.org/file/HydroRIVERS/' + name
        with zipfile.ZipFile(fetch(cache, name, url)) as archive:
            def read(ext):
                return archive.read(next(n for n in archive.namelist() if n.endswith(ext)))
            db = read('.dbf')
            count, header, stride = struct.unpack_from('<IHH', db, 4)
            offset = 1
            for k in range(32, header-1, 32):
                size = db[k+16]
                if db[k:k+11].rstrip(b'\0') == b'DIS_AV_CMS':
                    break
                offset += size
            else:
                raise ValueError(name)
            flows = np.ndarray((count,), dtype=f'S{size}', buffer=db,
                               offset=header+offset, strides=(stride,)).astype(float)
            del db
            with shapefile.Reader(shp=io.BytesIO(read('.shp')), shx=io.BytesIO(read('.shx'))) as source:
                for i in np.flatnonzero(flows >= 50):
                    yield shape(source.shape(int(i)).__geo_interface__)


def wikidata(cache, name, condition):
    query = f"""SELECT DISTINCT ?item ?coord WHERE {{
      ?item {condition}; wdt:P625 ?coord .
      FILTER NOT EXISTS {{ ?item wdt:P576 ?end }}
    }}"""
    url = 'https://query.wikidata.org/sparql?' + urlencode(dict(query=query, format='json'))
    data = json.loads(fetch(cache, name+'.json', url).read_text())
    for row in data['results']['bindings']:
        match = re.fullmatch(r'Point\(([^ ]+) ([^ ]+)\)', row['coord']['value'])
        if match:
            yield shapely.Point(*map(float, match.groups()))


def waterfalls(cache):
    yield from wikidata(cache, 'falls', 'wdt:P31 wd:Q34038')
    url = 'https://download.geonames.org/export/dump/allCountries.zip'
    with zipfile.ZipFile(fetch(cache, 'allCountries.zip', url)) as archive:
        with archive.open('allCountries.txt') as rows:
            for line in rows:
                if b'\tFLLS\t' in line:
                    fields = line.split(b'\t', 9)
                    if fields[7] == b'FLLS' and not fields[2].lower().startswith(b'porog'):
                        yield shapely.Point(float(fields[5]), float(fields[4]))


def layers(cache, ocean):
    # Split long coastlines to keep spatial queries local.
    shore = []
    for line in shapely.get_parts(ocean.boundary):
        xy = np.asarray(line.coords)
        shore.extend(shapely.LineString(xy[i:i+81]) for i in range(0,len(xy)-1,80))
    parks = list(wikidata(cache, 'wikidata', 'wdt:P31 wd:Q46169'))
    parks.extend(wikidata(cache, 'parksRU', 'wdt:P17 wd:Q159; wdt:P31/wdt:P279* wd:Q46169'))
    river = natural(cache, 'rivers_lake_centerlines', {'River'})
    river.extend(rivers(cache))
    return dict(sea_km=shapely.STRtree(shore), river_km=shapely.STRtree(river),
                lake_km=shapely.STRtree(natural(cache, 'lakes', {'Lake','Alkaline Lake'})),
                park_km=shapely.STRtree(parks), falls_km=shapely.STRtree(list(waterfalls(cache))))


def nearest(tree, lon, lat, scale):
    x, y = RADIUS / scale, RADIUS / KM
    best = math.inf
    centres = [lon]
    if abs(lon)+x >= 180:
        centres.append(lon - math.copysign(360,lon))
    for centre in centres:
        ids = tree.query(shapely.box(centre-x,lat-y,centre+x,lat+y))
        if ids.size:
            local = shapely.transform(tree.geometries[ids], lambda xy: (xy-[centre,lat])*[scale,KM])
            best = min(best, float(shapely.distance(local,shapely.Point(0,0)).min()))
    return round(best,1) if best <= RADIUS else None


@lru_cache(18)
def elevation(cache, row, col):
    lat, lon = 30 - 60*row, 60*col - 180
    tag = f'{"S" if lat<0 else "N"}{abs(lat):02}{"W" if lon<0 else "E"}{abs(lon):03}'
    name = f'{tag}.earth_relief_02m_g.jp2'
    url = 'https://oceania.generic-mapping-tools.org/server/earth/earth_relief/earth_relief_02m_g/'
    with Image.open(fetch(cache, 'relief/'+name, url+name)) as image:
        return (np.asarray(image).astype(np.int32)-32768).astype(np.int16)


@lru_cache(400)
def cover(cache, row, col):
    url = ('https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/MODIS_Combined_L3_IGBP_Land_Cover_Type_Annual/'
           f'default/2024-01-01/500m/5/{row}/{col}.png')
    with Image.open(fetch(cache, f'modis/{row}-{col}.png', url)) as image:
        rgba = np.asarray(image.convert('RGBA'))
    # GIBS MODIS_IGBP_Land_Cover_Type legend, classes 1–5. Exclude water.
    rgb = rgba[:,:,:3].astype(np.int32) @ [65536,256,1]
    forest = np.isin(rgb,[0x218a21,0x31cc31,0x98cc31,0x96fa96,0x8dba8d])
    return np.where((rgba[:,:,3]==0)|(rgb==0x86cae3)|(rgb==0x646464),0,1+forest).astype(np.uint8)


def samples(cache, lon, lat, scale, ocean=None):
    heights = ocean is not None
    res, size, shift = (30,1800,0) if heights else (512/9,512,.5)
    def indices(position, unit):
        delta = RADIUS / unit
        return np.arange(math.ceil((position-delta)*res-shift), math.floor((position+delta)*res-shift)+1)
    x,y = np.meshgrid(indices(lon+180,scale), indices(90-lat,KM))
    u,v = (x+shift)/res-180, 90-(y+shift)/res
    use = np.hypot((u-lon)*scale, (v-lat)*KM) <= RADIUS
    if heights:
        use[use] &= ~shapely.contains_xy(ocean, (u[use]+180)%360-180, v[use])
    x,y = x[use]%round(360*res), y[use]
    result = np.empty(x.shape, dtype=np.int16)
    for row in np.unique(y//size):
        for col in np.unique(x//size):
            mask = (y//size==row)&(x//size==col)
            tile = (elevation if heights else cover)(cache,int(row),int(col))
            result[mask] = tile[y[mask]%size,x[mask]%size]
    return result


def main(cache):
    ocean = shapely.union_all(natural(cache,'ocean'))
    shapely.prepare(ocean)
    trees = layers(cache, ocean)
    rows = {}
    for code, lon, lat in sites():
        scale = KM * math.cos(math.radians(lat))
        row = dict(lat=lat, lon=lon)
        for key, tree in trees.items():
            row[key] = nearest(tree,lon,lat,scale)
        h = samples(cache,lon,lat,scale,ocean)
        # GMT mixes bathymetry into smoothed coastal pixels. Discard
        # depths below the Caspian basin near the coast (units of 0.5 m).
        if row['sea_km'] is not None:
            h = h[h >= -60]
        if len(h) >= 10:
            row['low_m'], row['high_m'] = map(round,np.percentile(h/2,[5,95]))
        land = samples(cache,lon,lat,scale)
        if np.count_nonzero(land) >= 10:
            row['forest_pct'] = round(100*np.mean(land[land>0]==2))
        # Tiny islands absent from Natural Earth. Require MODIS land in the
        # inner 10 km, surrounded by ocean. Do not invent a coast distance.
        if not len(h) and row['sea_km'] is None and shapely.contains_xy(ocean,lon,lat):
            u,v = np.meshgrid(np.arange(-6,7),np.arange(-6,7))
            cx,cy = round((lon+180)*512/9-.5),round((90-lat)*512/9-.5)
            for i,j in zip((cx+u).flat,(cy+v).flat):
                if math.hypot(((i+.5)*9/512-180-lon)*scale,(90-(j+.5)*9/512-lat)*KM) <= 10:
                    if cover(cache,int(j//512),int(i//512))[j%512,i%512]:
                        row['island'] = True
                        break
        if code in DESERT:
            row['desert_source'] = DESERT[code]
        rows[code] = row
    text = ',\n'.join(f'  "{code}": {json.dumps(row)}' for code,row in rows.items())
    (APP/'weekend_landscape.json').write_text('{\n'+text+'\n}\n')


if __name__ == '__main__':
    main(Path(sys.argv[1]))
