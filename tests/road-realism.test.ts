import { strict as assert } from "node:assert";
import { test } from "node:test";
import { DASH, LANES, LINE_W_M, markingLayerSpecs, markingLines } from "../lib/road-markings";
import { CAR_DETAIL_BLOCKS, CAR_LAMP_BLOCKS, CAR_PAINTS, carMesh, carPaint } from "../lib/car-mesh";
import { PARAPET_HEIGHT_M, PARAPET_WIDTH_M, SLAB_STEP_M, deckProfile, osmDeckPolygons, parapetPolygons } from "../lib/traffic-bridges";
import { addGroundFallback, GROUND_FALLBACK_LAYER } from "../lib/map/ground-fallback";

const FT = 0.3048;

test("markings: MUTCD normal line width and 10 ft / 30 ft broken pattern", () => {
  assert.ok(LINE_W_M >= 4 / 12 * FT && LINE_W_M <= 6 / 12 * FT);
  assert.ok(Math.abs(DASH[0] * LINE_W_M - 10 * FT) < 1e-9);
  assert.ok(Math.abs(DASH[1] * LINE_W_M - 30 * FT) < 1e-9);
});

test("markings: one-way motorway = white right edge, yellow left edge, 2 dashed white lane lines", () => {
  const m = markingLines("motorway", true);
  const half = (3 * 12 * FT) / 2;
  assert.deepEqual(m.filter((l) => l.kind === "edge-right").map((l) => [l.color, l.offsetM]), [["white", half]]);
  assert.deepEqual(m.filter((l) => l.kind === "edge-left").map((l) => [l.color, l.offsetM]), [["yellow", -half]]);
  const lanes = m.filter((l) => l.kind === "lane");
  assert.equal(lanes.length, 2);
  assert.ok(lanes.every((l) => l.color === "white" && l.dashed));
  assert.deepEqual(lanes.map((l) => +l.offsetM.toFixed(4)), [-12 * FT / 2, 12 * FT / 2].map((v) => +v.toFixed(4)));
});

test("markings: two-way 2-lane road = double yellow centre + white edges, no lane lines; service roads unmarked", () => {
  const m = markingLines("secondary", false);
  assert.deepEqual(m.map((l) => l.kind).sort(), ["centre", "edge-right"]);
  assert.equal(m.find((l) => l.kind === "centre")!.color, "yellow");
  assert.ok(Math.abs(m.find((l) => l.kind === "edge-right")!.gapM - 2 * 12 * FT) < 1e-9);
  assert.deepEqual(markingLines("service", false), []);
  assert.equal(markingLines("primary", false).filter((l) => l.kind === "lane").length, 1);
});

test("markings: layer ids unique, one per class/direction/line", () => {
  const specs = markingLayerSpecs();
  assert.equal(new Set(specs.map((s) => s.id)).size, specs.length);
  const expected = Object.keys(LANES).reduce((n, c) => n + markingLines(c, true).length + markingLines(c, false).length, 0);
  assert.equal(specs.length, expected);
});

test("cars: paint is stable per id and from the palette; detail and lamp meshes carry their own colours", () => {
  assert.deepEqual(carPaint("car-1-2"), carPaint("car-1-2"));
  const ids = Array.from({ length: 200 }, (_, i) => `car-${i}-${i * 7}`);
  assert.ok(ids.every((id) => CAR_PAINTS.includes(carPaint(id))));
  assert.ok(new Set(ids.map((id) => carPaint(id).join())).size >= 8);
  const body = carMesh();
  assert.ok(body.colors.value.every((v) => v === 1));
  const detail = carMesh(CAR_DETAIL_BLOCKS);
  assert.equal(detail.positions.value.length / 9, CAR_DETAIL_BLOCKS.length * 12);
  assert.ok(detail.colors.value.some((v) => v < 0.2));
  assert.equal(carMesh(CAR_LAMP_BLOCKS).positions.value.length / 9, 24);
});

test("bridges: 2 m slabs and parapets on both edges standing on the deck top", () => {
  assert.equal(SLAB_STEP_M, 2);
  const way = { coords: [[-84, 33], [-84, 33.001]] as [number, number][], layer: 1, cls: "primary" };
  const line = deckProfile(way as never, () => 0);
  const deck = osmDeckPolygons(line, 17, "#414449", () => 0);
  const par = parapetPolygons(line, 17, () => 0);
  assert.ok(deck.length >= 50);
  assert.equal(par.length, 2 * deck.length);
  const deckTop = Math.max(...deck.map((d) => d.properties.height));
  assert.ok(Math.abs(Math.max(...par.map((p) => p.properties.height)) - (deckTop + PARAPET_HEIGHT_M)) < 1e-6);
  assert.deepEqual(parapetPolygons(line, PARAPET_WIDTH_M * 2, () => 0), []);
});

test("ground fallback: background layer inserted first, once", () => {
  const order = ["sat", "naip"]; const added: Array<{ id: string; before?: string; type: string }> = [];
  const map = { getLayer: (id: string) => added.find((l) => l.id === id), getLayersOrder: () => order, addLayer: (l: { id: string; type: string }, before?: string) => added.push({ ...l, before }) };
  assert.equal(addGroundFallback(map as never), true);
  assert.equal(addGroundFallback(map as never), false);
  assert.equal(added.length, 1);
  assert.deepEqual([added[0].id, added[0].type, added[0].before], [GROUND_FALLBACK_LAYER, "background", "sat"]);
});
