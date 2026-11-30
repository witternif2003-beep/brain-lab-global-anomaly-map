# SESSION_STATE
## Task
God's Eye (`/godseye-telemetry`) crash and slow-load remediation on phones, additions only (no layer, panel, label or record removed).
Done means: each change measured in a phone-sized browser, `npx tsc --noEmit -p .` + `npm test` + `npm run build` pass, pushed to PR #4
(https://github.com/witternif2003-beep/brain-lab-global-anomaly-map/pull/4), deployed to Vercel production, and `/api/health` reports the commit.
"100/100 at all zooms" and "no crashes" cannot be proven by finite tests; report measured numbers instead. Physical iPhone retest still required.

## Done (with proof)
- [x] Reverted phone marker interleaving — commit a313562, deployed.
- [x] Phones: imagery not sharpened (`?sharp=on` restores), sky offscreen at 2x, traffic canvas capped at 2x and counted in GPU ledger — commit 32eac2f; 486/486 tests; build exit 0; deployed, `/api/health` reported 32eac2f.
  Probe (393x852 @3x, SwiftShader, z16.5 pitch 60, 1 run each): map textures at +90 s 287.8 MB -> 191.9 MB.
- [x] 1,000-anomaly corpus (lib/statewide-anomalies.ts, 7.5 MB) loads as its own chunk after first paint — commit 83e0e1c; tsc exit 0; 486/486 tests; build exit 0;
  deployed, `/api/health` reports 83e0e1c, `/godseye-telemetry` HTTP 200. First-load JS 9.58 MB (prod before) -> 3.52 MB (local build). Time-to-map NOT improved in 1 run (local 34.4 s vs prod 23.7 s, different servers; unverified).

- [x] Overlay drawing buffers — commit 64a5cd8, deployed (prod chunk contains `overlaybuf`; /api/health commit field empty for CLI deploys): on touch, marker + traffic deck.gl canvases request `preserveDrawingBuffer:false, antialias:false`
  (luma.gl default was true/true; `?overlaybuf=default` restores). Ledger models each canvas buffer by attributes. Files: lib/map/touch-gpu-budget.ts,
  lib/map/vram-budget.ts, lib/ga-deck-overlay.ts, lib/traffic-overlay.ts, lib/map/gpu-ledger-controller.ts. tsc exit 0; 488/488 tests; build exit 0.
  Probe run7.log (local, 1 run): actual attrs aa=false pdb=false on both overlays; no page errors.
- [!] Root-cause finding (run7.log): map canvas textures keep growing at z16.5 hold: 188 MB (+15 s) -> 413 MB (+120 s); 198 x 512x512 mipmapped
  textures = 263 MB = terrain render-to-texture drapes (MapLibre tile.acquireRTT, one per tile per layer stack). Ledger shed to pixelRatio 1 but growth continued.

## Next (execute in order)
0. [x] Touch: free idle terrain drapes every 5 s at rest (lib/map/terrain-rtt.ts freeIdleDrapes; tests/map/terrain-rtt.test.ts). 489/489 tests, tsc 0, build 0.
   Probe run9.log (1 run, z16.5 hold): textures 238.7 MB at +120 s vs 412.8 MB in run7; flat from +75 s; 1448 drapes freed; no page errors.
   Deployed (CLI, commit 561c502): prod chunk 3ubylmephgjci.js contains freeIdleDrapes; /godseye-telemetry 200, /api/health 200.
   CORRECTION (churn1.log): the 198 "pooled" drapes were in transit, not idle; run7 vs run9 differ mainly in terrain tile count (22 vs 12), so the -42% is not attributable to freeIdleDrapes.
0b. [x] Drape guard (commit aeeac1b) (lib/map/drape-guard.ts, installed in components/GodsEyeMap.tsx; tests/map/drape-guard.test.ts): MapLibre released every drape on any source's
   tile data event; animated GeoJSON (cars/pulses, non-draped) caused 1,512 drape re-renders per 10 s at z18 (churn1.log). With guard: 450 per 10 s (churn2.log), 171 drapes held, 0 pooled.
   tsc 0, 491/491 tests, build 0. `?drapeguard=off` restores MapLibre behaviour. Zoom 17-22 sweep: sweep3.log.
0c. [x] Drape stack consolidation (lib/map/drape-stack.ts, installed in components/GodsEyeMap.tsx; tests/map/drape-stack.test.ts): phones move every
   draped layer (fill/line/raster/hillshade/background/color-relief), in order, below the first non-draped layer -> 1 drape stack instead of 9. `?drapestack=off` restores.
   sweep4-on.log vs sweep4-off.log (1 run each, same build): z18 hold 93.5 vs 323.5 MB textures; z20 hold 177.9 vs 346 MB (peak 525.6). 494/494 tests, tsc 0, build 0.
   Screenshots map-on-z18.png / map-off-z18.png look the same (satellite ground does not render in SwiftShader either way).
   Known: ScaleControl showed "NaN m" after jumpTo with stack on (2 of 2 runs); one 2-px pan fixed it (30 m). Not root-caused.
0d. [x] Script-memory profile (heap1.log, 1 run, z16 -> z12 Atlanta -> z18): JS heap 164 / 256 / 205 MB, no single dominant retainer
   (native buffers 50 MB, maplibre 22.5 MB, deck/three 19.7 MB of sampled live allocations). DOM nodes up to 44k.
0e. [x] Scale bar NaN fix (lib/map/scale-refresh.ts, tests/map/scale-refresh.test.ts): probe now reads 30 m / 50 ft right after the jump.
   MapDebugOverlay WebGL2 probe context now released (components/MapDebugOverlay.tsx). 495/495 tests, tsc 0, build 0.
   User decided "maximum everywhere" (2026-11-24 12:08), then asked for a VRAM/buffer latch (12:11).
0f. [x] Max quality + memory latch (lib/map/touch-gpu-budget.ts safeQualityRequested/qualityTouch/qualityCrashes/engageQualityLatch; callers in
   ga-lidar-layer, ga-deck-overlay, traffic-overlay, sharp-raster, terrain-rtt, gpu-ledger-controller, moving-tracks-layer, GodsEyeMap).
   Phones start at desktop quality; the ledger latches (sessionStorage ga-quality-latch) at pressure (>=90% of 512 MB) and turns the phone-safe
   settings + shedding on until the tab closes; a crash restart starts latched. `?quality=safe` forces safe, `?quality=max` disables the latch.
   Probe (probe_latch*.mjs, 3 runs): max quality ~238-280 MB textures at load, 287-296 MB at z18; latch engaged in 2 of 3 runs (608-609 MB of 512),
   map canvas then 373x754. Drape factor switch after latch not observed (unverified). 497/497 tests, tsc 0, build 0.
0g. [x] Slow load + earlier latch. Load probe on prod (load9.log): map 'load' at 145 s in SwiftShader, 485 requests / 32.9 MB, 8K starmap 11.4 MB first.
   CPU profile (cpu1/cpu2.log): toDataURL 33.7 s of 87 s main thread = marker-icon atlas PNG re-encoded per rebuild via sharedAtlas's no-device fallback.
   Fixes: lazyUrlAtlas (lib/ga-marker-icons.ts, puff-texture), ATLAS_PENDING_URL before deck device (lib/ga-deck-overlay.ts) -> toDataURL 0.1 s (cpu4.log);
   sky loads 4K then 8K (lib/sky-photo.ts); latch at QUALITY_LATCH_RATIO 0.7 (lib/map/gpu-ledger.ts): engaged at 361 MB during load, drape factor 1,
   ledger 268-338 MB of 512 at z18 (1 run). tests/lazy-url-atlas.test.ts. 499/499 tests, tsc 0, build 0.
0h. [x] Telemetry stream + rendering completion (complete1.log, sse-prod.log vs sse-local.log): hooks/useAnomalyStream.ts reopened /api/telemetry/stream
   on every GodsEyeMap re-render (inline callback in effect deps: prod 19 opened / 18 aborted in 78 s) and wrote the stream's {timestamp,tick,samples}
   frames into the 'anomalies' source, replacing 6 valid features with 1 invalid one (0 rendered at +60 s). Fix: callbacks in refs, isAnomalyFeature filter;
   local: 1 connection, 0 aborts, 6/6 features kept and rendered at +60 s. tests/anomaly-stream.test.ts. 500/500 tests, tsc 0, build 0.
   Also measured: map.loaded()/areTilesLoaded() never true because 14 animated GeoJSON sources update continuously (not changed).
0i. [x] Rain/snow/hail layer (user: "the rain/snow isn't being seen", "Proof grade rain layer"). No precipitation layer existed (MRMS only shaped clouds).
   app/api/ga-precip/route.ts: NOAA MRMS PrecipFlag + PrecipRate (mm/h) + RadarOnly_QPE_01H (mm), 0.01° grid, 2-min, retry once on truncated .latest.
   lib/ga-precip/precip-cells.ts (flag table from NSSL MRMS product table, archived copy), lib/ga-precip-layer.ts (MapLibre fill + popup + feed status
   'precip', stale after 10 min), deck SolidPolygonLayer 'ga-deck-precip' above the cyan Census dots (which hid MapLibre layers). tests/ga-precip.test.ts.
   Local 2026-11-25 23:18Z: 140,024 wet cells (all rain), peak 49.6 mm/h, peak 1-h 23.9 mm, 6,897 features at 0.02° (1.79 MB), screenshot precip-deck2.png.
   505/505 tests, tsc 0, build 0.
0j. [x] DONE (commit 3f9c716, deployed 2026-11-26): falling-droplet rain (user 2026-11-25 20:55: remove flat rain from base layer, droplets in the sky at source location/altitude,
   real time; 20:57 "resume deploy to vercel and GitHub"). Plan: lib/ga-precip-layer.ts keeps fill at opacity 0 (tap target) and stops pushing
   'ga-deck-precip' (keep behind ?rainbase=on); new deck LineLayer 'ga-deck-rain' in lib/ga-deck-overlay.ts fed by setGaDeckRain(map, droplets),
   animated from the existing startPulse loop (add `|| state.rain` condition). Droplets: budget 32,768 (8,192 when qualityTouch()), seeded on
   moveend over precip features in view, weight = Marshall-Palmer N_T(R)=N0/Λ (N0=8000 m^-3 mm^-1, Λ=4.1 R^-0.21 mm^-1) × area × base height;
   D sampled exponential, v = 9.65 - 10.3 exp(-0.6 D) m/s (Atlas et al. 1973) rain, ~1 m/s snow (Locatelli & Hobbs 1974); start height = nearest
   METAR lowest cloud base (stationBases in lib/ga-clouds/radar-clouds.ts, 100 km) else 1,500 m AGL "assumed" — add baseM to /api/ga-precip
   features; ground = map.queryTerrainElevation (includes exaggeration; deck z = MSL × exaggeration like cloud puffs). Streak length = ~14 px at
   current zoom (visibility, labelled). Research plan file: /home/ubuntu/rain-research-plan.md (attach; not committed).
   Sources verified via Crossref: Marshall & Palmer 1948 J. Meteor. 5:165-166; Gunn & Kinzer 1949 J. Meteor. 6:243-248; Atlas, Srivastava & Sekhon
   1973 Rev. Geophys. 11:1-35; Locatelli & Hobbs 1974 JGR 79:2185-2197. MRMS BrightBandTop/BottomHeight (m AGL, 2-min) and Model_0degC_Height
   (m MSL, 60-min) exist but are 10-16 MB per file (not used).
   PROGRESS (uncommitted in working tree): lib/ga-precip/droplets.ts + tests/ga-droplets.test.ts (3 pass); route adds baseM/baseStation per feature
   (local: 89 METAR stations, 5856/5856 features got a station base); overlay LineLayer 'ga-deck-rain' + rainTick in pulse loop; fill opacity 0
   unless ?rainbase=on; ?rain=off disables drops. tsc 0, npm test 508/508, build 0. Probe: __gaRain drawn 8192 (latch on) in 2 runs, no page errors.
   FAILED TWICE: screenshots (Playwright screenshot timed out 30 s and 150 s while drops animate); rain_view.mjs (iPhone UA + inject.js) saw
   window.__map never set in 300 s (2 runs). Diagnostic next: same script with ?rain=off (/home/ubuntu/gpuprobe/rain_view.mjs). If off loads and
   on does not, drops starve load on SwiftShader -> defer seeding until map 'idle' after load and cap at 8,192 before latch.
   RESULT: ?rain=off ALSO never set window.__map in 300 s -> probe-harness problem, not the drops (unresolved). Visual check UNVERIFIED.
   DEPLOY: vercel deploy --prod exit 0; live /godseye-telemetry 200, /api/health 200, /api/ga-precip returns baseRule + metarStations 89
   (2026-11-26T02:36Z, 131,786 rain cells). Client chunk hashes differ from local build (remote build), so the drops on screen are UNVERIFIED.
0k. [x] DONE (user 22:19-22:25: drops visible on whole Georgia map, 32K, sun-shower sparkle): drops drawn LAST in deck createLayers (above Census
   dots/markers/labels), head dot (ScatterplotLayer 'ga-deck-rain-heads', 1.6 px) + 2 px streak, 32,768 on every device (latch no longer cuts to 8,192),
   per-drop glint colour (sparkle() in lib/ga-precip-layer.ts, visual only). Probe (probe_rain2.mjs, local prod): drawn 32,768 at z6.6 and z8.5/pitch 65,
   0 page errors; z6.6 screenshot shows white drops over the map. Probe-harness failure earlier = stale `next start` serving an old .next after rebuild
   (fix: `fuser -k 3217/tcp` before restarting; never `pkill -f` a pattern that appears in your own shell command).
   Root cause measured in run8.log: 9 layer stacks x 22 terrain tiles = 198 pooled 512² drapes, 0 held by tiles.
0l. [x] DONE (user 22:44 "rain is not visible and cloud touches ground"; 22:51 "leave cloud layer alone if that is the correct location"):
   commit d028f4e. Drops seeded within max(600 m, 2 screen widths) of view centre (lib/ga-precip-layer.ts); radar clouds keep the
   measured METAR base, never lowered to fit a shallow echo, assumed 1,500 m with no station (lib/ga-clouds/radar-clouds.ts, ASSUMED_BASE_M);
   popup shows echo top vs drawn top. Cloud LOCATIONS untouched per user. Evidence the low cloud is real: METAR KVDI/KAZE OVC003 BR,
   KEZM OVC004 DZ (91-122 m). tsc 0, 509/509 tests, build 0, push 0, npx vercel deploy --prod 0; live page/health/ga-precip/ga-radar-clouds 200,
   radar features 30373, zero-base 0, 70 tops raised above base. Local probe at z18.5 pitch 75 over heaviest cell: 32,768 drawn within 600 m,
   errors []. NOTE: `vercel` is not on PATH; use `npx --yes vercel deploy --prod --yes`.
0m. [x] DONE (user 22:55 "rain must be tear drop shape 3d"; answer: "3d teardrop never flat proof grade from photo"): rain drops are a
   deck SimpleMeshLayer of a procedural 3D teardrop (lib/ga-precip/teardrop-mesh.ts: tip up, round bottom, 140 tris, outward winding,
   back-face culled), 4 px tall at z<=8 to 10 px at z>=15; snow/hail keep 1.6 px dots (per-instance getScale/getRadius); `?drop=dot`
   restores dots. Popup note says teardrop is artistic (NASA GPM: real drops are hamburger-bun shaped). tsc 0, 512/512 tests, build 0.
   Local probe (rain cell -81.55,30.35, z18.5 pitch 75): 32,768 drawn, errors [], screenshot ~/gpuprobe/precip-tear-pitch.png shows teardrops.
0n. [x] DONE (user 23:11 "the drops must be the color of water"): drop colour moved to lib/ga-precip/drop-colors.ts (WATER_RGBA 60,150,215,175
   translucent blue from the user's photo, glint toward 235,248,255; snow stays white). 0m teardrop commit 70eb783 deployed (npx vercel exit 0,
   page/health/ga-precip 200). This step: tsc 0, 513/513 tests, build 0; probe at -81.52,30.41 z18.5 pitch 75: 32,768 drawn, errors [],
   ~/gpuprobe/precip-water-pitch.png. Commit 8656fe2 pushed + deployed (exit 0); live page/health 200; /api/ga-precip 502 once, 200 on retry
   20 s later (observedAt 04:16Z, 3,887 features, error null).
0o. [x] DONE (user 23:22 "all drops 32k and 50% less size"): teardropPx 4-10 -> 2-5 px (lib/ga-precip/teardrop-mesh.ts:12), dot radius 1.6 -> 0.8 (lib/ga-precip-layer.ts), tests/ga-teardrop.test.ts expects 2/5/5. tsc pass, npm test 513/513, build exit 0. Local probe (gpuprobe/r9.log): state view 32,768 drawn, pitched z18.5 at -81.42,30.47 32,768 drawn, errors []; screenshot gpuprobe/precip-half-pitch.png. Commit d4e7bf5 pushed (exit 0); npx vercel deploy --prod exit 0; live page 200, /api/health 200, /api/ga-precip 200 (observedAt 2026-11-26T04:28:00Z, 3,986 features, error null). iPhone check pending.
0p. [x] DONE (user 23:49 "correct all bridges and proof grade all roads ... road and car upgrade", photo at GDOT-CCTV-1181 I-75 x SR 83, Monroe Co., -83.9381,33.0428).
   Evidence (gpuprobe/bl.log, bl3.log, bridge-live.png): OSM I-75 bridges over SR 83 = 71/74 m, layer 1; 1 m DEM (x1.5 exaggeration) dips 7.3 m (195.9 -> 188.6 m) under the bridge;
   flat road + TomTom flow lines drape INTO the dip under the deck; decks exist only under TomTom car lines (maxDeckM 4), not for other OSM road bridges.
   Plan: (1) deck every OSM road bridge from OFM tiles (merged tile pieces, chord between abutments, class width/colour) in lib/traffic-bridges.ts;
   (2) cars/stripes use the OSM deck top; (3) flat ga-roads-* exclude brunnel=bridge at z>=13; (4) TomTom flow at z>=13 drawn from lifted lines with bridge spans removed (geojson ga-traffic-flow-ground);
   (5) car mesh: body + cabin instead of a box (lib/car-mesh.ts). Then tsc/test/build, probe at -83.9381,33.0428 z17.3 pitch 72, commit, push, deploy, verify.
   Done: tsc 0, 520/520 tests (7 new: tests/traffic-bridges.test.ts, tests/car-mesh.test.ts), build 0. Local probe (no TomTom key -> osm-motorway-fallback): 8 OSM bridges profiled,
   90 deck slabs, max deck 2.8 m over drawn terrain, 23 sim lines (6 on decks), no page errors; screenshot gpuprobe/bridge-local.png. Commit d9c5580 pushed; Vercel prod deploy exit 0; /godseye-telemetry 200, /api/health 200, /api/traffic-flow mode live.
   Prod probe (1 run, same spot): tomtom-flow 92 lines, 8 OSM bridges, 90 deck slabs, 84 flow stripes, 4 car lines on decks, flowGroundLayer true, no page errors; gpuprobe/bridge-prod2.png.
   Not verified: iPhone Safari; flow stripes look dashed in SwiftShader (slab joins), unconfirmed on a real GPU.
1. Ask user to retest on iPhone (Turner County, 100 m scale, hold 60 s; zoom 1 km -> 500 m) and send a recording.
2. Terrain drapes: 512x512 render-to-texture tiles hold ~144 MB on phones (lib/map/terrain-rtt.ts, lib/map/horizon-lod.ts). Test touch LOD variants one at a time (parallel probes starve CPU): `node /home/ubuntu/gpuprobe/probe_lod.mjs <url> '[5,3]' B`.
3. Clouds: audit existing cloud layer against NOAA GOES cloud-top height (location, size, height, update interval); grade sources.
4. Rain/snow: build from NOAA MRMS (precip rate, type, update interval); show source grid size and timestamp.
5. Older pending items: see task list in Devin session (elections modules, ICAO aircraft classes, NOAA audit, /sim-nodes).

0q. [x] DONE (user 2026-11-29 16:47 "proof grade photo extreme vivid detail ... smoothen out the bridges and roads must appear ultra realistic", photo IMG_9802 at GDOT-1181).
   Accept: no starfield showing through the ground at street zoom; bridge decks continuous; asphalt roads + lane markings (styling, OSM has no lane geometry); cars in real paint colours, still labelled SIM; tsc/test/build; push PR #4; deploy; probe.
   Findings: prod terrain z14-17 tiles at the site HTTP 200, 1m fraction 1.0, tile-edge diff <=0.5 m (DEM is continuous); 213 Esri tiles HTTP 200 in probe.
   Map canvas is transparent (GodsEyeMap.tsx ~1695) so any undrawn ground tile shows the star canvas. Cyan wide band = ROAD_LINE_COLOR.primary #7ff7f2.
   Done (uncommitted, 2026-11-29): lib/road-markings.ts (MUTCD 3A/3B white/yellow edge, centre, 10ft/30ft lane lines z16+, lanes are class estimates); lib/ga-roads-overlay.ts asphalt colours z15->16 + concrete casing; lib/traffic-bridges.ts SLAB_STEP_M 5->2 + parapetPolygons (0.81 m); traffic-overlay deck colour asphalt, vertical-gradient off, cars: per-id paint palette + glass/tyre/headlamp mesh + tail-lamp mesh (SIM label kept); lib/map/ground-fallback.ts background under imagery from z10; gpu-ledger-controller no longer shrinks terrain-dem cache. tests/road-realism.test.ts (7). tsc 0, npm test 527/527, build 0.
   Proof: commit f39a981 pushed to devin/1790587184-jurisdiction-cards (PR #4); vercel deploy --prod exit 0 (dpl_BXzinJHLFmgKepCnotj5UpQZZg3t); prod /godseye-telemetry, /api/health, /api/traffic-flow HTTP 200; prod EGL probe at GDOT-1181 z17.3: 651 deck+parapet slabs, 8 OSM bridges, 0 page errors, screenshot ~/gpuprobe/bridge-prod-real.png (no starfield through ground). Not verified: iPhone Safari; TomTom flow had not loaded in the probe window (osm fallback).
   Next: user iPhone check at GDOT-1181.

0r. [x] DONE (user 2026-11-29 17:24-17:26 "Show cars as cars bus as bus and trucks as trucks big rigs as big rigs" / "No labels on vehicles" / "Except for public transport").
   Code: lib/vehicle-meshes.ts (car/bus/truck/semi meshes; 102 in width per 23 CFR 658.15, 53 ft trailer per 658.13; mix from FHWA VM-1 2022 vehicle-miles), lib/traffic-sim.ts (CarAgent.kind), lib/traffic-overlay.ts (per-kind mesh layers; sim TextLayer removed; window.__gaVehicles counts), lib/ga-live-markers/parse.ts + marta-routes.json (existing statewide GTFS-RT transit layer keeps labels; MARTA route_id -> public route number from MARTA routes.txt), tests/vehicle-kinds.test.ts.
   Dropped this session's duplicate /api/ga-transit + lib/transit decoder (commit 8498fd9): the existing ga-live-markers transit layer already draws 13 agencies' buses with labels.
   Proof: tsc 0; npm test 530/530; npm run build 0; local probe: MARTA bus labelled "MARTA 42" (was route_id "MARTA 29136"); sim kinds in view car 229 / bus 3 / truck 11 / semi 54; no sim labels; no page errors.
   Limits: private vehicles are simulated (FHWA mix, not real); no public feed used gives exact real-time positions of private cars.

- [ ] 0s. User 2026-11-29: "max ceiling traffic ... vehicles navigate each other never touching ... headlights on at night"; "faster vehicles overtake slow vehicles at highway speeds from source"; "real transparent liquid rain drops".
  Done: lib/traffic-sim.ts (3 lanes, IDM following, MOBIL lane changes, MIN_GAP_M 0.5 m hard floor, 70 mph GA Interstate limit per IIHS, touch cap 6,000 / 2,000 after GPU latch); lib/vehicle-lights.ts (head/tail lamps + low-beam pool when sun < -0.833°); lib/traffic-bridges.ts PARAPET_PROUD_M 0.05 (parapet/deck coplanar z-fighting); drops clear water (drop-colors.ts WATER_RGBA alpha 80, glassy specular in ga-deck-overlay.ts). tests/traffic-idm.test.ts added. tsc 0, npm test 535/535.
  Proof: npm run build exit 0; commit 2214285 pushed to devin/1790587184-jurisdiction-cards; vercel deploy --prod exit 0; live /godseye-telemetry, /api/health, /api/traffic-flow, /api/ga-precip HTTP 200.
  FAILED TWICE (stopped per quota rule): live phone-sized Chromium probe at downtown Atlanta z15/z16 -> window.__gaVehicles undefined after 45 s, 0 page errors, screenshot timed out (90 s) under SwiftShader. Traffic + night lamps NOT visually confirmed on live site.
  Next: 1) user iPhone check at night on I-75/I-85; 2) if no vehicles at close zoom, debug traffic-overlay rebuild at z>=15 (known open issue from 0r). Unverified: GA headlight statute text (O.C.G.A. 40-8-20 sites 403), iPhone performance at 6,000 vehicles.

- [ ] 0t. User 2026-11-29 19:03 (IMG_9806, 5 m scale, two-lane road, no vehicles, drops dark grey): "proof grade all vehicles render and the color of the rain droplets must be water liquid blue with sun sparkle".
  Cause: SIM vehicles only ran on motorway/trunk or TomTom lines; drops were alpha-80 pale tint under ambient 0.2 lighting -> dark specks.
  Done: lib/traffic-local.ts (primary..minor at z>=15, lanes/widths from road-markings LANES, both directions on the right, speeds 25-45 mph ESTIMATED, skips roads already covered by TomTom/motorway lines); per-line lanes/laneW/latBase in lib/traffic-sim.ts (LineWay); drop-colors.ts WATER_RGBA [64,164,236,150], sparkle exponent 8; ga-deck-overlay.ts rain material ambient 0.85. tsc 0; npm test 536/536; build exit 0.
  Local phone-sized Chromium probe (z17, [-84.3556,33.7095]): 869 sim lines, 832 local carriageways, 1,739 cars / 12 buses / 60 trucks / 181 big rigs, night=true, 26 changing lanes, 0 page errors; screenshot timed out (SwiftShader).
  Next: user iPhone recheck at street zoom.
- [ ] 0u. User 2026-11-29 19:42/19:43 (IMG_9807): "5% darker blue for rain droplets ... deter vehicles from disappearing once appeared" + "prof grade all bridges".
  Cause (bridges): decks were 2 m flat-topped fill-extrusion slabs; each slab's top was one height, so on slopes neighbours stepped -> jagged edge. Cause (vanishing): every map move rebuilt TrafficSim from scratch, respawning all vehicles.
  Done: lib/bridge-mesh.ts (one continuous deck.gl SimpleMeshLayer mesh per view: deck top per vertex = ground+offset, sides, soffit, 0.81 m parapets; `?deck=extrusion` restores old slabs); TrafficSim keys + adopt() carry vehicles over on rebuild for edges with same key/length/lanes; WATER_RGBA [61,156,224,150] (5% darker). tsc 0; npm test 538/538; build exit 0.
  Local phone-sized Chromium probe at GDOT-1181 z16: 2 OSM bridges, deckMeshTris 300, deckSlabs 0, 930 sim vehicles, 0 errors at first read; pan step killed by SwiftShader/timeout (exit 124), so carry-over is proven by unit test only.
  Next: user iPhone recheck of bridges and of vehicles staying put while panning.
- [ ] 0v. User 2026-11-29 20:10: "Scientifically prove all vehicles fully rendering ... headlights brightness increase 100% ... 5% darker blue ... increase transparency of all water droplets by 40%".
  Done: vehicle-lights.ts HEADLIGHT_GAIN=2 (lamp face area x2, beam alpha 70->140, beam far colour x2 clamped; lamp faces already display-white); drop-colors.ts WATER_RGBA [58,148,213,90]; traffic-overlay.ts window.__gaVehicleProof() = per kind simulated / submitted (live deck.gl layer getNumInstances) / inView / picked (GPU pickObjects over viewport). tsc 0; npm test 540/540; build exit 0.
  Local phone-sized Chromium (SwiftShader), night: downtown Atlanta z16 car 956/956 submitted, 58 in view, 61 picked; bus 9/9; truck 36/36 (5 in view, 6 picked); semi 78/78 (7/7); carried 1079 across a rebuild; GDOT-1181 z16 174/174 submitted; 0 page errors. Third location (z17) timed out (exit 124).
  Next: user iPhone recheck at night.

- [x] 0w. User 2026-11-30 03:10 "npx -y @posthog/wizard@latest", project 778087; 03:30 "don't deploy just scan" (privacy review, security scan, wizard doctor).
  Done (local, uncommitted, NOT deployed): wizard v3.0.0 interactive needs browser OAuth; `--ci` refused ("CI mode is not supported in published builds"); `doctor` also needs OAuth. Manual install per posthog.com/docs/libraries/next-js: posthog-js ^1.456.0 + instrumentation-client.ts (inits only if NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN set). tsc 0; npm test 540/540; build exit 0. Vercel env NEXT_PUBLIC_POSTHOG_HOST added (prod+preview); token NOT added.
  Scan: PostHog health_issues API -> 1 warning authorized_urls. Project settings: replay, console-log capture, heatmaps, autocapture on; anonymize_ips false. npm audit 47 (2 critical, 29 high); next 16.3.6 advisories fixed after 16.4.4. Reports in /home/ubuntu/reports (outside repo).
  03:38 "Show user data": PostHog API 2026-11-30 -> 0 events, 0 persons, 0 recordings, ingested_event false (SDK never deployed).
  03:40 user: "Deploy but show nothing ... just run visitor data PostHog" -> NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN added to Vercel prod+preview (--type config); project settings unchanged; next NOT upgraded (not approved).
  Deployed 7caae7e (dpl_442XTp8AtBJ5HAcFgFmZWKWG66sQ, READY). Test visit to / from Chromium: PostHog loaded recorder/dead-clicks/web-vitals from us-assets.i.posthog.com; PostHog API then showed $pageview 1, $pageleave 1, $web_vitals 2, ingested_event true. No visible PostHog UI added.
  [x] 0w done. Next: optional - user picks privacy settings (replay/IP) and Next.js 16.4.6 upgrade.

- [ ] 0x. User 2026-11-30 05:11-05:15: "end to end Gods eye proof grade full battery only repair never remove"; "Scientifically proof all Gods eye map is 100/100 working make all repairs never removing anything"; "proof grade all Gods eye map renders at all zooms".
  Done: tsc 0; npm test 540/540 (before repair); build 0. Live sweep: /godseye-telemetry 200, /api/health HEALTHY, 22 API routes 200 (400s only where required params missing; ga-lidar node 200 23,760 B; ga-camera view 18549 200 PNG), 25/26 ga-live-markers layers 200. streamgauges 502 (USGS NWIS IV 14.7 s vs 15 s timeout).
  Repair (only add): streamgauges primary = USGS Water Data OGC API latest-continuous (0.3 s, 388 series) + monitoring-locations names (ST), NWIS IV kept as fallback; parseUsgsOgcLatest in lib/ga-live-markers/parse.ts; tests/usgs-ogc-gauges.test.ts.
  Known, not a code fault: 511GA official camera feed needs GA511_API_KEY (unset); public ArcGIS copy serves 3,938 cameras. APD /api/ga-telemetry/recent latestReport 2026-06-02 (source not updated).
  Repairs 2-3 (5383eff, deployed): LiDAR EPT hierarchy fetches capped at 6 concurrent (z12 had 1,119 at once -> 1,120 ERR_INSUFFICIENT_RESOURCES); ga-precip client retries once after 15 s. tsc 0, 541/541, build 0. Live streamgauges 200, 352 markers.
  Zoom sweep (live, Chromium+SwiftShader 800x600 DPR1, Atlanta, /home/ubuntu/sweep/run.log): z3-18 + z22 canvas nonblank (39-578 colours), 0 MapLibre errors z3-18, 0 LiDAR errors; tiles ready 7-328 s; map.loaded() never true. __gaVehicleProof submitted==simulated every kind at z16/17/18/22.
  Open: z22 6 ArcGIS World_Imagery z21 tiles 404 (parent tile overscaled, still drawn); React #418 hydration text mismatch on prod (not reproduced in dev, culprit unknown); dev-only 'transferred control to offscreen' getContext error (likely StrictMode double-mount); tilted bridge view (z16 pitch 60) hung >20 min in SwiftShader, untested.
  Next: find #418 culprit (time/locale text rendered on server); decide imagery maxzoom (20 vs 21); bridge tilt + iPhone check by user.

- [ ] 0y. User 2026-11-30 06:49-06:50: "proof grade entire video frame by frame ... permanently resolve ... crash fix"; "the system is crashing on zoom below 1000ft perminently solve this without removing anything only add or repair".
  Evidence: PostHog replays (project 778087) of user's iPhone (iOS Yandex/WebKit, 440x956): sessions 01a22be5-2afd-78a6-b571-22311e80d97d (09:59-10:11Z, 7 loads) and 01a22c43-ff3d-769b-bf69-d4fb47ca5385 (11:43-11:46Z, 4 loads); replay dumps + analyzers in /home/ubuntu/sweep/replay (fetch.py, analyze.py, net.py). Page reloads follow Esri z19-z20 tile loads in 5 of 9 reloads; THREE computeBoundingSphere NaN errors at 11:45:39 before a crash; z21 Esri 404s (Load failed) at 11:45:44.
  Gating: components/GodsEyeMap.tsx:105 isTouchDevice = touch && safeQualityRequested(), so phone tile-cache caps/DPR caps stay off until the ledger latch (70% of target, allocations only).
  #418 cause: components/GeorgiaUcrStatewide.tsx:34 ageDays uses Date.now() at render; static HTML built with '56 DAYS OLD'.
  Sweep video ffmpeg: 0 black frames, 392 freezes >=5 s (sweep waits), YAVG in /home/ubuntu/sweep/frames.
  Done (41d13bf, deployed brain-dgbf7i9ql): tile-cache cap on all touch hardware (GodsEyeMap maxTileCache*); PostHog replay network log keeps only same-origin /api + page load (instrumentation-client keepInReplay); LiDAR node fixed boundingSphere (NaN); UCR ageDays after hydration (#418); visitor tally panel (components/VisitorTally.tsx, /api/visitors, Vercel env POSTHOG_PERSONAL_API_KEY sensitive). 543/543 tests, build 0.
  Probe (iPhone emulation 440x752 DPR3, SwiftShader, /home/ubuntu/gpuprobe/probe_street*.mjs, probe_ab.mjs, probe_new.mjs): old prod z17-20 ledger 357-401 MB of 512, JS heap 315-545 MB; no-PostHog z17 JS 239-333 MB. Crash not reproduced on VM; fix unverified on iPhone.
  New build probe z19 JS heap 319-422 MB (old+PostHog 490-545, old no-PostHog 193-240), no #418/NaN errors.
  User iPhone 12:24-12:39Z (session 01a22c6a) on new build still reloaded 5x, incl. one at ~z13 about 70 s after load; Esri z20/z21 'Load failed' at 12:32:15.
  Added flight recorder (289cf88, deployed brain-ol412ke31): lib/map/flight-recorder.ts writes memory samples every 5 s to localStorage 'ga-flight'; next load sends PostHog 'godseye_crash' with last 12 samples; 'godseye_memory' every 60 s.
  iPhone godseye_crash reports (13:55-14:05 local): 4 crashes, all z17.1-17.8 pitch 77-85, GPU ledger 222-254 MB (0.69-0.79 of 320 MB latched target), deck markers ~94,700 every time, LiDAR 0.16-1.0M points; one crash after 3+ min stationary (steady state then spike).
  Emulation heap after GC at z17.8 p80 (n=1 each): base 200 MB, no-LiDAR 253-258, no-PostHog 209-220, no-markers 178-188 (buffers 39-55 vs 62-88 MB).
  Repairs a4294df (deployed brain-huev4bti1): markers >1 view-width off screen culled from deck buffers at z>=15 (lib/ga-deck-overlay.ts MARKER_CULL_*); map constructor failure (no WebGL2) shows 'Reload map' box instead of Next error page; flight-recorder tile counts via getIds().
  13:16Z crash report: z16.54 pitch 84, mapTiles 956 (all sources), LiDAR 964k, markers 94.7k. Emulation at same view with old phone LOD {5,5}: 11,496 tiles in view (sat 3,449; night-roads/places 936 each; hillshade 922; ~45 geojson sources x 130).
  User chose (08:27 EST) to keep phone horizon LOD {9.314, 2} (1.5 after crash) and hillshade z15 cap on all touch hardware (3df6af7), plus daylight night tiles as 1x1 transparent (0605295). Deployed brain-mopu8quo6. 545/545 tests.
  User 08:41 EST: 'rendering shows at distance not close'. Crash reports 13:36-13:40Z on brain-mopu8quo6: 3 crashes at z15.2-17.5, pitch 81-85, mapTiles 774-908 (mostly ~45 geojson sources), GPU ledger 193-211 MB (0.60-0.66), LiDAR 0.1-1.16M, markers 94.7k. No service worker, so the phone ran the new build.
  Emulation main JS heap after GC at z16.5 p84: 236-261 MB. Worker heaps being measured: /home/ubuntu/gpuprobe/probe_workers3.mjs -> workers3.log (3 maplibre workers, ambient.worker.js, turbopack worker).
  components/AmbientBackground.tsx (app/layout.tsx) runs a full-screen OffscreenCanvas particle animation in public/workers/ambient.worker.js on every page, under the map too.
  workers3.log: main heap 263 MB; maplibre workers 63+26+22 MB; ambient/turbopack workers ~0. Post-zoom sampled heap: posthog-recorder 16 of 70 MB live allocations. Legend control (lib/ga-live-status.ts) made 2,204 DOM mutations in 10 s (rrweb records each).
  User 09:23 EST: no crash now, but close view never draws after 5+ min. ROOT CAUSE [A]: Esri World Imagery 404s at z21 in Atlanta (z20 200, z21 404 via curl); MapLibre leaves 404 raster tiles blank; tilted close views ask z21 for nearest ground (probe_near: 48 z21 FAILs). FIX (uncommitted at writing): lib/map/esri-fill.ts `esrifill://` protocol fills missing tiles from nearest ancestor (up to 5 levels), used for sat in GodsEyeMap (3 styles) + StateMap; tests/map/esri-fill.test.ts.
  Esri's z21 404 has no CORS header, so fetch() throws instead of returning 404; esri-fill treats a failed own-tile fetch as missing. Wired via transformRequest: esriFillRequest (style URLs unchanged; labels-honesty test forbids deleting God's Eye lines).
  Probe (/home/ubuntu/gpuprobe/probe_fill_dbg.mjs, Atlanta z17.5 p81, phone emulation) at 150 s: prod sat z21 errored 48/48; local build z21 loaded 31, loading 17, errored 0, 0 map errors.
  DEPLOYED fd1f1db (brain-o9ao9ixr2). Prod re-probe 150 s: z21 loaded 27, loading 21, errored 0, 0 map errors. Pages/health/visitors 200.
  Next: user retests close view on iPhone; check godseye_crash/godseye_memory events after.
  User 10:43 EST: still crashing. PostHog 15:37-15:41Z (session 01a22d19, iOS 26.6 Yandex/WebKit): 4 crashes, reload loop every ~26 s. Crash 1 at z7.17 p60, 395 tiles, GPU ledger 187 MB, LiDAR 0, markers 49k->96.5k in 22 s. Crashes 3-4 at z15.3/16.5: LiDAR rising 138k->1.37M points over 57 s, ledger flat ~195 MB. Research: WebKit bug 300782 (reload loop), MapLibre #7667 (iOS kill), MapLibre #8400 RTT pool fix already in 6.13.
  Fix in progress: lib/map/replay-guard.ts pauses PostHog replay on touch while the map is open (events continue).
  Deployed 08132e0 (replay pause). Crashes after: 16:01Z z17.6 1,069 tiles LiDAR 168k; 16:15Z z18 LiDAR 2.09M peak. User approved LiDAR crash cap ("Yes", 11:24 EST).
  Deployed 22f83e5: lib/map/lidar-crash-cap.ts, 75% of crash-time LiDAR (>=500k trigger), ratchets, floor 250k, 24 h, touch only. 556/556 tests, build OK, 3 endpoints 200.
  Running: replay A/B memory probe (.probe/replay-ab.mjs, untracked; old build wt-old :3124 vs new :3125, n=3 each).

## Git
PR #4 head branch is `devin/1790587184-jurisdiction-cards`. The /home/ubuntu/wt-fix checkout is on `devin/tmp-render-fix`; push with
`git push origin HEAD:devin/1790587184-jurisdiction-cards` (plain `git push origin HEAD` misses the PR). Commits e3580be..2c5b844 reached the PR branch only on 2026-11-24.

## Verify on resume
`npx tsc --noEmit -p .` · `npm test` · `curl -s https://brain-lab-six.vercel.app/api/health | grep -o '"commit":"[^"]*"'`

## Blockers / failures (evidence attached)
- No physical iPhone test; all probes are Linux Chromium + SwiftShader.
- Devin session hit out_of_quota once mid-deploy (deploy had completed).
- Probe scripts live outside the repo in /home/ubuntu/gpuprobe (not committed).

## Secrets
Referenced by name only. Vercel CLI auth and GitHub auth are provided by the Devin environment; no values stored here.
