#!/usr/bin/env python3
"""Pins a G1 fixture: FHWA HPMS 2024 Full Join sections from three State DOT submissions (GA 13, AL 01, SC 45).

Source: FHWA Office of Highway Policy Information, HPMS_National_Current (public domain). Writes
tests/fixtures/road-pipeline/hpms-2024-3-states.json with retrieval time, query and sha256 of the records.
"""
import datetime, hashlib, json, urllib.parse, urllib.request

LAYER = 'https://services.arcgis.com/xOi1kZaI0eWDREZv/arcgis/rest/services/HPMS_National_Current/FeatureServer/0'
FIELDS = 'STATE_ID,ROUTE_ID,BEGIN_POINT,END_POINT,F_SYSTEM,RouteSigning,FACILITY_TYPE,THROUGH_LANES,LANE_WIDTH,SURFACE_TYPE,STRUCTURE_TYPE,AADT,TRAVEL_TIME_CODE,NHS,DATA_YEAR'
STATES = {13: 334, 1: 333, 45: 333}
OUT = 'tests/fixtures/road-pipeline/hpms-2024-3-states.json'

records, queries = [], []
for st, n in STATES.items():
    q = {'where': f'STATE_ID={st} AND SURFACE_TYPE IS NOT NULL AND THROUGH_LANES IS NOT NULL', 'outFields': FIELDS,
         'returnGeometry': 'true', 'outSR': '4326', 'maxAllowableOffset': '0.00001', 'geometryPrecision': '6',
         'orderByFields': 'OBJECTID', 'resultRecordCount': str(n), 'f': 'json'}
    url = f'{LAYER}/query?{urllib.parse.urlencode(q)}'
    d = json.load(urllib.request.urlopen(url, timeout=240))
    if 'error' in d: raise SystemExit(f'state {st}: {d["error"]}')
    feats = d['features']
    if len(feats) != n: raise SystemExit(f'state {st}: got {len(feats)} of {n}')
    records += [{'attributes': f['attributes'], 'paths': f['geometry']['paths']} for f in feats]
    queries.append(url)
body = json.dumps(records, sort_keys=True, separators=(',', ':'))
json.dump({'source': 'FHWA HPMS National Full Join (HPMS_National_Current, 2024 data, public domain)', 'layer': LAYER,
           'retrievedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='seconds'),
           'queries': queries, 'sha256': hashlib.sha256(body.encode()).hexdigest(), 'records': records},
          open(OUT, 'w'), separators=(',', ':'))
print(len(records), 'records', hashlib.sha256(body.encode()).hexdigest())
