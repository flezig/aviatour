"""Build the small landscape snapshot for verified weekend inventories.

Run with numpy, Pillow, pyshp, shapely 2. Use a local cache directory as argv[1].
Distances are straight lines in a local equirectangular projection. Coordinates
are the same centres used for park counts. No network access at request time.
"""
import json
import math
import subprocess
import sys
from pathlib import Path

import numpy as np
import shapefile
import shapely
from PIL import Image
from shapely.geometry import shape

APP = Path(__file__).resolve().parents[1] / 'backend/app'
OCEAN = 'https://naturalearth.s3.amazonaws.com/10m_physical/ne_10m_ocean.zip'
TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/7'
SIZE = 256 * 2**7
RADIUS = 40
# Manually verified for this inventory only, not inferred from low elevation.
DESERT = {'DXB': 'https://www.mediaoffice.ae/en/general-information/geographic-location-climate'}


def fetch(cache, name, url):
    path = cache / name
    if not path.exists():
        subprocess.run(['curl', '-fsSL', '--retry', '3', '--max-time', '30', url, '-o', str(path)], check=True)
    return path


def waterways(cache, layer, classes):
    url = f'https://naturalearth.s3.amazonaws.com/10m_physical/ne_10m_{layer}.zip'
    with shapefile.Reader(str(fetch(cache, layer+'.zip', url))) as source:
        geometries = [shape(row.shape.__geo_interface__) for row in source.iterShapeRecords()
                      if row.record['featurecla'] in classes and row.record['scalerank'] <= 8]
    return shapely.GeometryCollection(geometries)


def measure(site, ocean, waters, cache):
    lat, lon = site['lat'], site['lon']
    scale = 111.195 * math.cos(math.radians(lat))
    # Only need the coastline within the study radius.
    x, y = RADIUS / scale, RADIUS / 111.195
    distances = {}
    for key, layer in waters.items():
        edges = shapely.clip_by_rect(layer, lon-x, lat-y, lon+x, lat+y)
        edges = shapely.transform(edges, lambda xy: (xy - [lon,lat]) * [scale,111.195])
        km = edges.distance(shapely.Point(0,0))
        distances[key] = round(km,1) if km <= RADIUS else None
    x0 = math.floor((lon-x+180) / 360 * SIZE / 256)
    x1 = math.floor((lon+x+180) / 360 * SIZE / 256)

    def tile_y(latitude):
        return math.floor((1 - math.asinh(math.tan(math.radians(latitude))) / math.pi) * SIZE / 512)

    samples = []
    for i in range(x0,x1+1):
        for j in range(tile_y(lat+y), tile_y(lat-y)+1):
            u = (i*256 + np.arange(256) + .5) / SIZE * 360 - 180
            v = (j*256 + np.arange(256) + .5) / SIZE
            xx, yy = np.meshgrid(u, np.degrees(np.arctan(np.sinh(math.pi*(1-2*v)))))
            use = np.hypot((xx-lon)*scale, (yy-lat)*111.195) <= RADIUS
            use[use] = ~shapely.contains_xy(ocean, xx[use], yy[use])
            if not use.any():
                continue
            tile = fetch(cache, f'{i}-{j}.png', f'{TILES}/{i}/{j}.png')
            with Image.open(tile) as image:
                rgb = np.asarray(image.convert('RGB'), dtype=float)[use]
            samples.extend(rgb[:,0]*256 + rgb[:,1] + rgb[:,2]/256 - 32768)
    assert len(samples) > 100
    low, high = np.percentile(samples,[5,95])
    return dict(lat=lat, lon=lon, **distances,
                low_m=round(float(low)), high_m=round(float(high)))


def main(cache):
    cache.mkdir(exist_ok=True,parents=True)
    with shapefile.Reader(str(fetch(cache, 'ocean.zip', OCEAN))) as source:
        ocean = shapely.union_all([shape(s.__geo_interface__) for s in source.iterShapes()])
    shapely.prepare(ocean)
    waters = dict(sea_km=ocean.boundary,
                  river_km=waterways(cache, 'rivers_lake_centerlines', {'River','Lake Centerline'}),
                  lake_km=waterways(cache, 'lakes', {'Lake','Alkaline Lake'}))
    rows = {}
    for code, site in json.loads((APP/'weekend_inventory.json').read_text()).items():
        row = measure(site, ocean, waters, cache)
        if code in DESERT:
            row['desert_source'] = DESERT[code]
        rows[code] = row
        print(code, row, flush=True)
    (APP/'weekend_landscape.json').write_text(json.dumps(rows, ensure_ascii=False, indent=2)+'\n')


if __name__ == '__main__':
    main(Path(sys.argv[1]))
