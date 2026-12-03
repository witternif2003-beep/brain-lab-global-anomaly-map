'use client';
import { OUTBOUND_GA_PERSON_TEMPLATES, getInterpolatedArcPoint, VerifiedPersonLeavingGA } from '../lib/telemetry-arcs';
import { esriFillRequest, registerEsriFill } from '@/lib/map/esri-fill';

// FIPS to state abbreviation lookup table
const FIPS_TO_ABBR: Record<string, string> = {
  '01': 'AL', '12': 'FL', '13': 'GA', '37': 'NC',
  '45': 'SC', '47': 'TN', '48': 'TX', '51': 'VA',
};

// Normalize states GeoJSON to guarantee STUSPS field
async function loadNormalizedStates(): Promise<GeoJSON.FeatureCollection> {
  const res = await fetch('/geo/all-states.geojson');
  if (!res.ok) throw new Error(`all-states.geojson HTTP ${res.status}`);
  const raw = await res.json();

  const features = raw.features
    .map((f: any) => {
      const p = f.properties || {};
      const code =
        p.STUSPS || p.stusps || p.STATE || p.state ||
        p.NAME_ABBR || p.abbr ||
        FIPS_TO_ABBR[p.STATEFP] || FIPS_TO_ABBR[p.statefp] ||
        (p.name === 'Georgia' ? 'GA' :
         p.name === 'South Carolina' ? 'SC' :
         p.name === 'North Carolina' ? 'NC' :
         p.name === 'Tennessee' ? 'TN' :
         p.name === 'Florida' ? 'FL' :
         p.name === 'Texas' ? 'TX' :
         p.name === 'Virginia' ? 'VA' :
         p.name === 'Alabama' ? 'AL' : null);
      return { ...f, properties: { ...p, STUSPS: code } };
    })
    .filter((f: any) => f.properties.STUSPS);

  return { type: 'FeatureCollection', features };
}



import React, { useEffect, useRef, useState, useCallback } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { AnomalyItem, CompetitorStateIntel } from '../lib/schema';
import { useAnomalyStream, AnomalyFeature } from '../hooks/useAnomalyStream';
import { registerGeoJSONVTSource, shouldUseTiledRendering } from '../lib/geojson-vt-protocol';
import MapDebugOverlay from './MapDebugOverlay';
import { GA_1M_TERRAIN_ATTRIBUTION, GA_1M_TERRAIN_MAXZOOM, ga1mTerrainTiles } from '../lib/lidar-globe-sources';
import { attachSolarSky } from '../lib/ga-sky';
import { applyHorizonLod, horizonLod } from '../lib/map/horizon-lod';
import { gpuCrashCount } from '../lib/map/crash-guard';
import { isTouchDevice as isTouchScreen } from '../lib/map/touch-gpu-budget';
import { exportMap32k, pickPngSink, EXPORT_32K_WIDTH } from '../lib/map/export-32k';

interface StateMapProps {
  anomalies: AnomalyItem[];
  competitors: CompetitorStateIntel[];
  selectedState: string | null;
  onSelectState: (stateCode: string) => void;
  onSelectAnomaly: (anomaly: AnomalyItem) => void;
}

const BASEMAPS = {
  demotiles: 'https://demotiles.maplibre.org/style.json',
  dark: 'https://demotiles.maplibre.org/style.json',
  satellite: {
    version: 8,
    sources: {
      sat: {
        type: 'raster',
        tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?blankTile=false'],
        tileSize: 256,
        maxzoom: 21,
        attribution: '© Esri, Maxar, Earthstar Geographics',
      },
      'terrain-dem': {
        type: 'raster-dem',
        tiles: [ga1mTerrainTiles()],
        encoding: 'terrarium',
        tileSize: 256,
        maxzoom: GA_1M_TERRAIN_MAXZOOM,
        attribution: GA_1M_TERRAIN_ATTRIBUTION,
      },
    },
    layers: [{ id: 'sat-layer', type: 'raster', source: 'sat' }],
    terrain: { source: 'terrain-dem', exaggeration: 1.5 },
  },
  light: 'https://demotiles.maplibre.org/style.json',
  terrain: 'https://demotiles.maplibre.org/style.json',
};

const GA_BOUNDS: maplibregl.LngLatBoundsLike = [
  [-85.6, 30.3], // SW
  [-80.8, 35.0], // NE
];

export default function StateMap({
  anomalies,
  competitors,
  selectedState = 'GA',
  onSelectState,
  onSelectAnomaly,
}: StateMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const [pitch, setPitch] = useState(55);
  const [zoom, setZoom] = useState(6.2);
  const [webgpuSupported, setWebgpuSupported] = useState(false);
  const [export32kStatus, setExport32kStatus] = useState<string | null>(null);
  // The pulse animation and anomaly stream call setData, which keeps map.loaded() false; both pause during export.
  const exportingRef = useRef(false);
  const save32k = useCallback(async () => {
    const map = mapRef.current;
    if (!map) return;
    setExport32kStatus('preparing…');
    exportingRef.current = true;
    try {
      const { sink, close } = await pickPngSink(`georgia-state-map-${EXPORT_32K_WIDTH}.png`);
      const out = await exportMap32k(map, sink, (done, total) => setExport32kStatus(`tile ${done}/${total}`));
      await close();
      setExport32kStatus(`saved ${out.width}×${out.height} in ${Math.round(out.seconds)} s · terrain z${out.terrain.demZoom} ${out.terrain.demMetresPerPx.toFixed(2)} m DEM px → ${out.terrain.outputMetresPerPx.toFixed(2)} m output px${out.terrain.overzoom > 1 ? ` (${out.terrain.overzoom.toFixed(1)}× interpolated)` : ''}`);
    } catch (err) {
      setExport32kStatus(err instanceof Error ? err.message : 'export failed');
    } finally {
      exportingRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (typeof navigator !== 'undefined' && 'gpu' in navigator) {
      setWebgpuSupported(true);
    }
  }, []);

  // Format anomalies into GeoJSON Features
  const features: AnomalyFeature[] = anomalies.map((a, idx) => ({
    type: 'Feature',
    geometry: {
      type: 'Point',
      coordinates: a.coordinates as [number, number],
    },
    properties: {
      id: a.id || `anom-${idx}`,
      severity: (a.severity === 'CRITICAL' ? 'CRITICAL' : a.severity === 'HIGH' ? 'HIGH' : 'MEDIUM') as any,
      category: a.sector || 'Economic',
      title: `${a.code} - ${a.location}`,
      zScore: 2.4 + (idx % 5) * 0.3,
      confidence: (a.confidenceScore || 95) / 100,
    },
  }));

  // The map is built once; its layer setup and click handlers read the latest props through this ref,
  // so a re-render (zoom, export status, parent state) does not tear down and recreate the map.
  const latest = useRef({ features, anomalies, onSelectAnomaly, onSelectState });
  latest.current = { features, anomalies, onSelectAnomaly, onSelectState };

  // Coalesced real-time SSE stream hook
  useAnomalyStream('anomalies', mapRef.current, undefined, () => exportingRef.current);

  // Setup layers on map load
  const addMapLayers = useCallback(async (map: maplibregl.Map) => {
    const { features } = latest.current;
    // ═══ SINGLE SOURCE for all 8 state boundaries ═══
    let normalizedData: any = '/geo/all-states.geojson';
    try {
      normalizedData = await loadNormalizedStates();
    } catch {}

    if (!map.getSource('all-states')) {
      map.addSource('all-states', {
        type: 'geojson',
        data: normalizedData,
        maxzoom: 14,
      } as any);
    } else {
      const src = map.getSource('all-states') as any;
      if (src && typeof src.setData === 'function' && typeof normalizedData === 'object') {
        src.setData(normalizedData);
      }
    }

    // ─── GEORGIA: permanent red target ─────────────────────────
    if (!map.getLayer('ga-fill')) {
      map.addLayer({
        id: 'ga-fill',
        type: 'fill',
        source: 'all-states',
        filter: ['==', ['get', 'STUSPS'], 'GA'],
        paint: {
          'fill-color': '#dc2626',
          'fill-opacity': [
            'interpolate', ['linear'], ['zoom'],
            4, 0.18,
            10, 0.06,
          ],
        },
      });
    }

    if (!map.getLayer('ga-glow')) {
      map.addLayer({
        id: 'ga-glow',
        type: 'line',
        source: 'all-states',
        filter: ['==', ['get', 'STUSPS'], 'GA'],
        paint: {
          'line-color': '#7f1d1d',
          'line-width': [
            'interpolate', ['exponential', 1.5], ['zoom'],
            3, 4,
            10, 10,
            18, 22,
            24, 30,
          ],
          'line-blur': 0,
          'line-opacity': 1,
        },
      });
    }

    if (!map.getLayer('ga-outline')) {
      map.addLayer({
        id: 'ga-outline',
        type: 'line',
        source: 'all-states',
        filter: ['==', ['get', 'STUSPS'], 'GA'],
        paint: {
          'line-color': '#7f1d1d',
          'line-width': [
            'interpolate', ['exponential', 1.5], ['zoom'],
            3, 1.2,
            6, 2.0,
            10, 3.5,
            14, 6.0,
            18, 10.0,
            22, 16.0,
            24, 20.0,
          ],
        },
      });
    }

    // ─── SELECTED ALLY: blue/teal neon highlight ────────────────
    if (!map.getLayer('ally-fill')) {
      map.addLayer({
        id: 'ally-fill',
        type: 'fill',
        source: 'all-states',
        filter: ['==', ['get', 'STUSPS'], '__none__'],
        paint: {
          'fill-color': '#0ea5e9',
          'fill-opacity': 0.22,
        },
      });
    }

    if (!map.getLayer('ally-glow')) {
      map.addLayer({
        id: 'ally-glow',
        type: 'line',
        source: 'all-states',
        filter: ['==', ['get', 'STUSPS'], '__none__'],
        paint: {
          'line-color': '#0ea5e9',
          'line-width': [
            'interpolate', ['exponential', 1.5], ['zoom'],
            3, 4,
            10, 10,
            18, 22,
            24, 30,
          ],
          'line-blur': 6,
          'line-opacity': 0.85,
        },
      });
    }

    if (!map.getLayer('ally-outline')) {
      map.addLayer({
        id: 'ally-outline',
        type: 'line',
        source: 'all-states',
        filter: ['==', ['get', 'STUSPS'], '__none__'],
        paint: {
          'line-color': '#38bdf8',
          'line-width': [
            'interpolate', ['exponential', 1.5], ['zoom'],
            3, 1.2,
            6, 2.0,
            10, 3.5,
            14, 6.0,
            18, 10.0,
            22, 16.0,
            24, 20.0,
          ],
          'line-opacity': 1,
        },
      });
    }

    // 2. Competitor Boundaries
    if (!map.getSource('competitors')) {
      map.addSource('competitors', {
        type: 'geojson',
        data: '/geo/competitor-states.geojson',
      });
    }

    if (!map.getLayer('competitor-outline')) {
      map.addLayer({
        id: 'competitor-outline',
        type: 'line',
        source: 'competitors',
        filter: ['!=', ['geometry-type'], 'Point'],
        paint: {
          'line-color': '#475569',
          'line-width': 1.5,
          'line-dasharray': [2, 2],
        },
      });
    }

    // 3. Competitor Native Symbol Layer (NO HTML Badges)
    if (!map.getLayer('competitor-labels')) {
      map.addLayer({
        id: 'competitor-labels',
        type: 'symbol',
        source: 'competitors',
        filter: ['==', ['geometry-type'], 'Point'],
        layout: {
          'text-field': ['get', 'STUSPS'],
          'text-size': 13,
          'text-anchor': 'center',
          'text-allow-overlap': false,
          'text-ignore-placement': false,
        },
        paint: {
          'text-color': '#00e5ff',
          'text-halo-color': '#0f172a',
          'text-halo-width': 2,
        },
      });
    }

    // 4. Clustered Anomaly Markers (Circle Layers)
    if (!map.getSource('anomalies')) {
      if (shouldUseTiledRendering(features.length)) {
        registerGeoJSONVTSource(map, 'anomalies', {
          type: 'FeatureCollection',
          features,
        });
      } else {
        map.addSource('anomalies', {
          type: 'geojson',
          data: { type: 'FeatureCollection', features },
          cluster: true,
          clusterRadius: 50,
          clusterMaxZoom: 12,
          clusterProperties: {
            criticalCount: ['+', ['case', ['==', ['get', 'severity'], 'CRITICAL'], 1, 0]],
          },
        });
      }
    }

    // Cluster Circles
    if (!map.getLayer('anomaly-clusters')) {
      map.addLayer({
        id: 'anomaly-clusters',
        type: 'circle',
        source: 'anomalies',
        filter: ['has', 'point_count'],
        paint: {
          'circle-color': [
            'step', ['get', 'point_count'],
            '#00ff9d', 5,
            '#00e5ff', 15,
            '#dc2626',
          ],
          'circle-radius': ['step', ['get', 'point_count'], 18, 5, 24, 15, 32],
          'circle-stroke-width': 2,
          'circle-stroke-color': '#0f172a',
          'circle-opacity': 0.88,
        },
      });
    }

    if (!map.getLayer('anomaly-cluster-count')) {
      map.addLayer({
        id: 'anomaly-cluster-count',
        type: 'symbol',
        source: 'anomalies',
        filter: ['has', 'point_count'],
        layout: {
          'text-field': '{point_count_abbreviated}',
          'text-size': 12,
        },
        paint: { 'text-color': '#0f172a' },
      });
    }

    // Pulsing Ring for Critical Anomalies
    if (!map.getLayer('anomaly-pulse')) {
      map.addLayer({
        id: 'anomaly-pulse',
        type: 'circle',
        source: 'anomalies',
        filter: ['all', ['!', ['has', 'point_count']], ['==', ['get', 'severity'], 'CRITICAL']],
        paint: {
          'circle-color': '#dc2626',
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, 12, 12, 24],
          'circle-opacity': 0.28,
        },
      });
    }

    // Unclustered Points
    if (!map.getLayer('anomaly-points')) {
      map.addLayer({
        id: 'anomaly-points',
        type: 'circle',
        source: 'anomalies',
        filter: ['!', ['has', 'point_count']],
        paint: {
          'circle-color': [
            'match', ['get', 'severity'],
            'CRITICAL', '#dc2626',
            'HIGH', '#00e5ff',
            'MEDIUM', '#00ff9d',
            '#64748b',
          ],
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, 6, 12, 14],
          'circle-stroke-width': 2,
          'circle-stroke-color': '#0f172a',
          'circle-opacity': 0.92,
        },
      });
    }

    // 5. Native Map Event Handlers
    map.on('click', 'anomaly-clusters', (e) => {
      const feats = map.queryRenderedFeatures(e.point, { layers: ['anomaly-clusters'] });
      const clusterId = feats[0]?.properties?.cluster_id;
      const src = map.getSource('anomalies') as any;
      if (src && typeof src.getClusterExpansionZoom === 'function') {
        src.getClusterExpansionZoom(clusterId).then((targetZoom: number) => {
          if (feats[0].geometry.type !== 'Point') return;
          map.easeTo({
            center: feats[0].geometry.coordinates as [number, number],
            zoom: (targetZoom || 10) + 0.5,
            duration: 600,
            easing: (t) => t * (2 - t),
          });
        }).catch(() => {});
      }
    });

    map.on('click', 'anomaly-points', (e) => {
      const f = e.features?.[0];
      if (!f || f.geometry.type !== 'Point') return;
      const props = f.properties as any;
      const { anomalies, onSelectAnomaly } = latest.current;
      const matched = anomalies.find((item) => item.id === props.id || `${item.code} - ${item.location}` === props.title);
      if (matched) {
        onSelectAnomaly(matched);
      }

      new maplibregl.Popup({ offset: 16, closeButton: true, maxWidth: '320px' })
        .setLngLat(f.geometry.coordinates as [number, number])
        .setHTML(`
          <div style="font-family:monospace;padding:6px;background:#0f172a;color:#f8fafc;border-radius:8px;">
            <div style="font-size:11px;color:${props.severity === 'CRITICAL' ? '#f87171' : '#00e5ff'};font-weight:700;">
              ${props.severity} · ${props.category}
            </div>
            <div style="font-size:13px;font-weight:700;color:#f8fafc;margin:6px 0;">
              ${props.title}
            </div>
            <div style="font-size:11px;color:#94a3b8;">
              Z-Score: <strong style="color:#00ff9d;">${typeof props.zScore === 'number' ? props.zScore.toFixed(2) : props.zScore}σ</strong>
            </div>
          </div>
        `)
        .addTo(map);
    });

    map.on('click', 'competitor-labels', (e) => {
      const f = e.features?.[0];
      if (!f) return;
      const st = f.properties?.STUSPS;
      if (st) latest.current.onSelectState(st);
    });

    
    // ─── DYNAMIC TELEMETRY PULSES: Clean Moving Directional Vectors (NO STATIC LINES) ───
    if (!map.getSource('telemetry-pulses')) {
      map.addSource('telemetry-pulses', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
    }

    if (!map.getLayer('telemetry-pulse-glow')) {
      map.addLayer({
        id: 'telemetry-pulse-glow',
        type: 'circle',
        source: 'telemetry-pulses',
        paint: {
          'circle-color': ['get', 'color'],
          'circle-radius': 14,
          'circle-opacity': 0.35,
          'circle-blur': 0.6,
        },
      });
    }

    if (!map.getLayer('telemetry-pulse-core')) {
      map.addLayer({
        id: 'telemetry-pulse-core',
        type: 'circle',
        source: 'telemetry-pulses',
        paint: {
          'circle-color': ['get', 'color'],
          'circle-radius': 5,
          'circle-stroke-width': 2,
          'circle-stroke-color': '#0f172a',
          'circle-opacity': 1.0,
        },
      });
    }

    if (!map.getLayer('telemetry-pulse-arrow')) {
      map.addLayer({
        id: 'telemetry-pulse-arrow',
        type: 'symbol',
        source: 'telemetry-pulses',
        layout: {
          'text-field': '▲',
          'text-size': 12,
          'text-rotate': ['get', 'bearing'],
          'text-rotation-alignment': 'map',
          'text-allow-overlap': true,
          'text-ignore-placement': true,
        },
        paint: {
          'text-color': '#ffffff',
          'text-halo-color': ['get', 'color'],
          'text-halo-width': 2,
        },
      });
    }

    // Glowing Neon Green Digital Identifier for Verified Persons Leaving GA
    if (!map.getLayer('telemetry-pulse-neon-digit')) {
      map.addLayer({
        id: 'telemetry-pulse-neon-digit',
        type: 'symbol',
        source: 'telemetry-pulses',
        layout: {
          'text-field': ['get', 'neonDigit'],
          'text-size': 13,
          'text-offset': [0, -1.6],
          'text-anchor': 'bottom',
          'text-allow-overlap': true,
          'text-ignore-placement': true,
          'text-font': ['Open Sans Bold', 'Arial Unicode MS Bold'],
        },
        paint: {
          'text-color': '#00ff66', // Glowing Electric Neon Green
          'text-halo-color': '#003311', // Deep Emerald Shield Halo
          'text-halo-width': 3,
          'text-halo-blur': 2,
        },
      });
    }

    // Secondary Corridor Direction Tag
    if (!map.getLayer('telemetry-pulse-label')) {
      map.addLayer({
        id: 'telemetry-pulse-label',
        type: 'symbol',
        source: 'telemetry-pulses',
        layout: {
          'text-field': ['get', 'corridorLabel'],
          'text-size': 10,
          'text-offset': [0, 1.4],
          'text-anchor': 'top',
          'text-allow-overlap': false,
          'text-optional': true,
        },
        paint: {
          'text-color': '#34d399',
          'text-halo-color': '#090d16',
          'text-halo-width': 2,
        },
      });
    }

    map.on('mouseenter', 'anomaly-clusters', () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', 'anomaly-clusters', () => { map.getCanvas().style.cursor = ''; });
    map.on('mouseenter', 'anomaly-points', () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', 'anomaly-points', () => { map.getCanvas().style.cursor = ''; });
    map.on('mouseenter', 'competitor-labels', () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', 'competitor-labels', () => { map.getCanvas().style.cursor = ''; });
  }, []);

  // Initialize MapLibre Map
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

// Default MapLibre worker

    const webgpuAvailable = typeof navigator !== 'undefined' && 'gpu' in navigator;

    // Initialize MapLibre Map with dark satellite style by default
    maplibregl.setWorkerUrl(`/maplibre-gl-worker.mjs?v=${maplibregl.getVersion()}`);
    registerEsriFill(maplibregl.addProtocol);
    const map = new maplibregl.Map({
      transformRequest: esriFillRequest,
      container: containerRef.current,
      style: BASEMAPS.satellite as any,
      bounds: GA_BOUNDS,
      fitBoundsOptions: { padding: 40 },
      pitch: 55,
      bearing: -10,
      minZoom: 1,
      maxZoom: 21,
      maxPitch: 85,
      attributionControl: false,
      experimentalZoomLevelsToOverscale: 4,
      hash: false,
      dragRotate: true,
      pitchWithRotate: true,
      touchZoomRotate: true,
      touchPitch: true,
      cooperativeGestures: false,
    } as any);

    map.addControl(
      new maplibregl.NavigationControl({
        // Pitch squashes the compass needle to a flat line in steep 3D views; keep it readable.
        visualizePitch: false,
        showCompass: true,
        showZoom: true,
      }),
      'bottom-right'
    );

    map.addControl(
      new maplibregl.ScaleControl({ maxWidth: 100, unit: 'imperial' }),
      'bottom-left'
    );
    map.addControl(new maplibregl.ScaleControl({ maxWidth: 100, unit: 'metric' }), 'bottom-left');
    attachSolarSky(map);
    map.once('remove', applyHorizonLod(map, horizonLod(isTouchScreen(), gpuCrashCount())));

    map.on('style.load', () => {
      try {
        (map as any).setProjection?.({ type: 'globe' });
      } catch (err) {
        console.warn('[StateMap] Globe projection deferred:', err);
      }
    });

    map.on('zoom', () => setZoom(map.getZoom()));
    map.on('pitch', () => setPitch(map.getPitch()));

    map.on('error', (e) => {
      console.error('[maplibre]', e?.error?.message ?? e);
    });

    const handleReady = async () => {
      try {
        if (typeof window !== 'undefined') {
          (window as any).__map = map;
        }
        await addMapLayers(map);
      } catch (err) {
        console.warn('[Map] Layer add non-fatal:', err);
      } finally {
        setReady(true);
      }
    };

    map.on('load', handleReady);
    map.on('style.load', () => {
      try {
        (map as any).setProjection?.({ type: 'globe' });
      } catch {}
      // In case load already fired or style.load is ready first
      if (!map.loaded()) {
        // will fire on load
      } else {
        handleReady();
      }
    });

    // 5-second resilient fallback timeout to keyless demotiles if style fails or stalls
    const fallbackTimer = setTimeout(() => {
      if (!map.isStyleLoaded()) {
        console.warn('[Map] Style timeout — falling back to keyless demotiles');
        try {
          map.setStyle('https://demotiles.maplibre.org/style.json');
          map.once('styledata', () => addMapLayers(map));
        } catch {}
      }
    }, 5000);

    map.on('styledata', () => clearTimeout(fallbackTimer));

    mapRef.current = map;

    // Force resize after the DOM layout pass completes (fixes 0x0 canvas on iOS Safari)
    const resizeTimer = setTimeout(() => {
      try { map.resize(); } catch {}
    }, 300);

    const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => {
      try { map.resize(); } catch {}
    }) : null;

    if (containerRef.current && resizeObserver) {
      resizeObserver.observe(containerRef.current);
    }

    return () => {
      clearTimeout(fallbackTimer);
      clearTimeout(resizeTimer);
      if (resizeObserver) resizeObserver.disconnect();
      if (typeof window !== 'undefined' && (window as any).__map === map) {
        delete (window as any).__map;
      }
      map.remove();
      mapRef.current = null;
    };
  }, [addMapLayers]);

  useEffect(() => {
    const src = ready ? (mapRef.current?.getSource('anomalies') as any) : null;
    if (src && typeof src.setData === 'function') src.setData({ type: 'FeatureCollection', features: latest.current.features });
  }, [anomalies, ready]);


  // ─── NSA ADMIN MODE: OUTBOUND GEORGIA VERIFIED PERSON TELEMETRY (ONE AT A TIME) ───
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;

    let inFlightPerson: VerifiedPersonLeavingGA | null = null;
    let templateIdx = 0;
    let verifiedSequence = 18450;
    let lastSpawnTime = 0;
    let animId: number;

    const animate = () => {
      if (exportingRef.current) {
        animId = requestAnimationFrame(animate);
        return;
      }
      const now = Date.now();

      // Launch exactly ONE verified person at a time (spacing out every 3.8s)
      if (!inFlightPerson && now - lastSpawnTime > 1200) {
        lastSpawnTime = now;
        verifiedSequence++;
        const tmpl = OUTBOUND_GA_PERSON_TEMPLATES[templateIdx % OUTBOUND_GA_PERSON_TEMPLATES.length];
        templateIdx++;

        const newPerson: VerifiedPersonLeavingGA = {
          ...tmpl,
          decisionId: `GA-OUTBOUND-${verifiedSequence}`,
          individualId: `PER-${tmpl.targetState}-${String(verifiedSequence).slice(-4)}`,
          personNumber: verifiedSequence,
          sourceState: 'GA',
          timestamp: now,
        };

        inFlightPerson = newPerson;
      }

      const currentFeatures: GeoJSON.Feature<GeoJSON.Point>[] = [];

      if (inFlightPerson) {
        const elapsed = now - inFlightPerson.timestamp;
        const t = elapsed / inFlightPerson.flightDurationMs;

        if (t >= 1.0) {
          inFlightPerson = null;
        } else {
          const { coord, bearing } = getInterpolatedArcPoint(
            inFlightPerson.sourceCoord,
            inFlightPerson.targetCoord,
            t
          );

          currentFeatures.push({
            type: 'Feature',
            properties: {
              id: inFlightPerson.decisionId,
              individualId: inFlightPerson.individualId,
              personNumber: inFlightPerson.personNumber,
              neonDigit: `№ ${inFlightPerson.personNumber.toLocaleString()}`,
              corridorLabel: `GA→${inFlightPerson.targetState} [${inFlightPerson.individualId}]`,
              role: inFlightPerson.role,
              type: inFlightPerson.type,
              color: inFlightPerson.type === 'ALLY_MIGRATION' ? '#10b981' : '#ef4444',
              bearing,
              label: `№ ${inFlightPerson.personNumber.toLocaleString()} GA→${inFlightPerson.targetState}`,
              source: `GA (${inFlightPerson.sourceCity})`,
              target: `${inFlightPerson.targetState} (${inFlightPerson.targetCity})`,
              reason: inFlightPerson.reason,
              progress: t,
            },
            geometry: {
              type: 'Point',
              coordinates: coord,
            },
          });
        }
      }

      const src = map.getSource('telemetry-pulses') as any;
      if (src && typeof src.setData === 'function') {
        src.setData({
          type: 'FeatureCollection',
          features: currentFeatures,
        });
      }

      animId = requestAnimationFrame(animate);
    };

    animId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(animId);
    };
  }, [ready]);

  // Force resize once layout has settled and watch for container dimensions changes
  useEffect(() => {
    const map = mapRef.current;
    const container = containerRef.current;
    if (!map || !container) return;

    // Force resize once the layout has settled (fonts, flex parents, safe-area insets)
    const t1 = setTimeout(() => { try { map.resize(); } catch {} }, 100);
    const t2 = setTimeout(() => { try { map.resize(); } catch {} }, 500);
    const t3 = setTimeout(() => { try { map.resize(); } catch {} }, 1500);

    // Watch for any future size changes: orientation, keyboard, dynamic siblings
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => {
      try { map.resize(); } catch {}
    }) : null;
    if (ro) ro.observe(container);

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
      if (ro) ro.disconnect();
    };
  }, [ready]);

  // Respond to selectedState prop changes: flyTo and dynamic polygon boundary swap
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !selectedState) return;

    const STATE_CENTERS: Record<string, [number, number]> = {
      GA: [-83.4, 32.6],
      NC: [-79.0, 35.6],
      TN: [-86.3, 35.8],
      SC: [-80.9, 33.8],
      FL: [-81.5, 27.9],
      TX: [-99.9, 31.4],
      VA: [-78.6, 37.5],
      AL: [-86.8, 32.8],
    };

    if (STATE_CENTERS[selectedState]) {
      map.flyTo({
        center: STATE_CENTERS[selectedState],
        zoom: selectedState === 'GA' ? 6.8 : 6.2,
        duration: 1200,
        essential: true,
      });
    }

    // Update filter on all three ally layers (instantaneous, zero network fetch)
    const allyCode = selectedState === 'GA' ? '__none__' : selectedState;
    ['ally-fill', 'ally-glow', 'ally-outline'].forEach((layerId) => {
      if (map.getLayer(layerId)) {
        map.setFilter(layerId, ['==', ['get', 'STUSPS'], allyCode]);
      }
    });

    // Automated Diagnostic Log directly into browser console on focus change
    try {
      const matched = map.querySourceFeatures('all-states', {
        filter: ['==', ['get', 'STUSPS'], allyCode],
      });
      console.log(`[StateMap Diagnostic] SelectedState: ${selectedState} | AllyCode: ${allyCode}`);
      console.log(`[StateMap Diagnostic] all-states source exists: ${!!map.getSource('all-states')}`);
      console.log(`[StateMap Diagnostic] ally-outline layer exists: ${!!map.getLayer('ally-outline')}`);
      console.log(`[StateMap Diagnostic] ally-outline filter:`, JSON.stringify(map.getFilter('ally-outline')));
      console.log(`[StateMap Diagnostic] Matched features in source: ${matched.length}`);
    } catch (e) {
      console.error('[StateMap Diagnostic] Error querying features:', e);
    }

    // Ensure correct layer ordering so ally outline renders clearly
    try {
      if (map.getLayer('ally-fill')) map.moveLayer('ally-fill');
      if (map.getLayer('ally-glow')) map.moveLayer('ally-glow');
      if (map.getLayer('ally-outline')) map.moveLayer('ally-outline');
      if (map.getLayer('ga-fill')) map.moveLayer('ga-fill');
      if (map.getLayer('ga-glow')) map.moveLayer('ga-glow');
      if (map.getLayer('ga-outline')) map.moveLayer('ga-outline');
    } catch {}
  }, [selectedState, ready]);

  return (
    <div
      ref={containerRef}
      className="relative w-full h-[65vh] min-h-[420px] rounded-xl overflow-hidden border border-[#28394e] bg-[#05070f] shadow-2xl"
      style={{ minHeight: '420px', height: '65vh' }}
    >
      {!ready && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-[#05070f]/95 text-center p-4">
          <div className="w-6 h-6 border-2 border-cyan-400 border-t-transparent rounded-full animate-spin mb-3" />
          <span className="font-mono text-xs text-[#38bdf8] tracking-wider animate-pulse">
            INITIALIZING SATELLITE TELEMETRY & VECTOR TILES...
          </span>
          <span className="font-mono text-[10px] text-slate-500 mt-1">
            ESTABLISHING WEBGPU / MAPLIBRE ENGINE
          </span>
        </div>
      )}
      <MapDebugOverlay mapRef={mapRef} />
      {/* Top Left Perspective & Telemetry Strip */}
      <div
        className="absolute top-3 left-3 z-10 flex items-center gap-2 p-1.5 rounded-lg"
        style={{
          background: 'rgba(8, 14, 26, 0.85)',
          backdropFilter: 'blur(12px)',
          WebkitBackdropFilter: 'blur(12px)',
          border: '1px solid rgba(148, 163, 184, 0.2)',
        }}
      >
        <div style={{ fontSize: '10px', fontFamily: 'monospace', color: '#94a3b8', padding: '2px 6px' }}>
          z{mapRef.current && typeof zoom === 'number' && !isNaN(zoom) ? zoom.toFixed(1) : '5.7'} · p{typeof pitch === 'number' && !isNaN(pitch) ? pitch.toFixed(0) : '55'}° · WEBGL2
        </div>
        <button
          type="button"
          onClick={save32k}
          disabled={!ready || (export32kStatus !== null && /^(preparing|tile )/.test(export32kStatus))}
          title={`Save the current view as a ${EXPORT_32K_WIDTH} px wide PNG, rendered in 2,048 px tiles`}
          className="font-mono text-[10px] text-cyan-300 border border-cyan-500/40 rounded px-1.5 py-0.5 hover:bg-cyan-500/10 disabled:opacity-50"
        >
          32K PNG
        </button>
        {export32kStatus && <span className="font-mono text-[10px] text-slate-300">{export32kStatus}</span>}
      </div>

      {/* NSA ORACLE Full-Spectrum Glass Legend (Bottom Left) */}
      <div
        className="absolute bottom-12 left-3 pointer-events-none z-10 flex flex-wrap items-center gap-2 sm:gap-3 px-3 py-1.5 rounded-lg text-[10px] font-mono shadow-2xl"
        style={{
          background: 'rgba(8, 14, 26, 0.88)',
          backdropFilter: 'blur(16px)',
          WebkitBackdropFilter: 'blur(16px)',
          border: '1px solid rgba(14, 165, 233, 0.35)',
          boxShadow: '0 8px 32px rgba(0, 0, 0, 0.6), inset 0 0 12px rgba(14, 165, 233, 0.1)',
        }}
      >
        <div className="flex items-center space-x-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-[#ef4444] border border-[#fca5a5] shadow-[0_0_8px_#ef4444]" />
          <span className="text-rose-300 font-bold">Critical</span>
        </div>
        <div className="flex items-center space-x-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-[#00e5ff] shadow-[0_0_8px_#00e5ff]" />
          <span className="text-cyan-300 font-bold">High Severity</span>
        </div>
        <div className="flex items-center space-x-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-[#10b981] shadow-[0_0_8px_#10b981]" />
          <span className="text-emerald-300 font-bold">Medium Severity</span>
        </div>
        <div className="hidden sm:flex items-center space-x-1.5 pl-2 border-l border-cyan-500/30 text-[9px] text-[#38bdf8]">
          <span>LUCID-1 HONESTY // 4-D TRACE</span>
        </div>
      </div>
    </div>
  );
}
