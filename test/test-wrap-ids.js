import test from 'node:test';
import assert from 'node:assert/strict';

import GeoJSONVT from '../src/index.js';
import convert from '../src/convert.js';
import wrap from '../src/wrap.js';
import clip from '../src/clip.js';

// ---------------------------------------------------------------------------
// The exact scenario:
//   id-flow = feature-id-42; wrap-both-worlds; tile-left; tile-right
//
// Business requirements:
//   1. Same feature on both sides of the date line keeps original business ID.
//   2. Different original features never receive the same ID because of
//      copy ordering inside wrap.
//
// Surface anchor: compare the right tile's first feature id with the
// center (original) feature id — they must be equal.
// ---------------------------------------------------------------------------

function makeOpts(overrides = {}) {
    const defaults = {
        maxZoom: 14, indexMaxZoom: 5, indexMaxPoints: 100000,
        tolerance: 3, extent: 4096, buffer: 64,
        lineMetrics: false, promoteId: null, generateId: false, debug: 0
    };
    const o = { ...defaults, ...overrides };
    o.worldScale = o.extent * (1 << o.maxZoom);
    o.originShift = 0.5;
    o.CoordArray = Int32Array;
    o.useInt32 = true;
    return o;
}

// ---------- unit-level: convert → wrap ----------

test('wrap: date-line crossing feature spawns two copies, both keep id (eastward)', () => {
    const feat = { type: 'Feature', id: 42, properties: {}, geometry: { type: 'LineString', coordinates: [[170, 0], [180, 0], [-170, 0]] } };
    const opts = makeOpts();
    const features = convert(feat, opts);
    const wrapped = wrap(features, opts);

    assert.equal(wrapped.length, 2, 'center + right-world copy');
    for (const f of wrapped) assert.equal(f.id, 42, 'every copy must keep id 42');
});

test('wrap: date-line crossing feature spawns two copies, both keep id (westward)', () => {
    const feat = { type: 'Feature', id: 42, properties: {}, geometry: { type: 'LineString', coordinates: [[-170, 0], [-180, 0], [170, 0]] } };
    const opts = makeOpts();
    const features = convert(feat, opts);
    const wrapped = wrap(features, opts);

    assert.equal(wrapped.length, 2, 'left-world copy + center');
    for (const f of wrapped) assert.equal(f.id, 42);
});

test('wrap: point beyond +180 appears once (shifted), keeps id', () => {
    const feat = { type: 'Feature', id: 99, properties: {}, geometry: { type: 'Point', coordinates: [200, 0] } };
    const opts = makeOpts();
    const features = convert(feat, opts);
    const wrapped = wrap(features, opts);

    // Entirely in the right world → only the shifted copy exists.
    assert.equal(wrapped.length, 1, 'only the right-world shifted copy');
    assert.equal(wrapped[0].id, 99);
});

test('wrap: point beyond -180 appears once (shifted), keeps id', () => {
    const feat = { type: 'Feature', id: 77, properties: {}, geometry: { type: 'Point', coordinates: [-200, 0] } };
    const opts = makeOpts();
    const features = convert(feat, opts);
    const wrapped = wrap(features, opts);

    assert.equal(wrapped.length, 1, 'only the left-world shifted copy');
    assert.equal(wrapped[0].id, 77);
});

test('clip: right-world clip preserves feature.id', () => {
    const feat = { type: 'Feature', id: 42, properties: {}, geometry: { type: 'LineString', coordinates: [[170, 0], [180, 0], [-170, 0]] } };
    const opts = makeOpts();
    const features = convert(feat, opts);
    const S = opts.worldScale;

    const buf = opts.buffer * S / opts.extent;
    const w1 = (1 - opts.originShift) * S;
    const clipped = clip(features, w1 - buf, w1 + S + buf, 0, -0.5 * S - S, w1 + S, opts);
    assert.ok(clipped, 'right-world clip must produce a feature');
    for (const f of clipped) assert.equal(f.id, 42);
});

// ---------- integration: complete GeoJSONVT pipeline ----------

test('getTile: left and right tiles both show business id (eastward)', () => {
    const feat = { type: 'Feature', id: 42, properties: {}, geometry: { type: 'LineString', coordinates: [[170, 0], [180, 0], [-170, 0]] } };
    const vt = new GeoJSONVT(feat, { maxZoom: 1, indexMaxZoom: 1 });

    const left = vt.getTile(1, 0, 0);
    const right = vt.getTile(1, 1, 0);

    assert.ok(right && right.features.length > 0, 'right tile must exist');
    assert.equal(right.features[0].id, 42, 'surface anchor: right tile first id === center original id');

    for (const f of left.features)  assert.equal(f.id, 42, 'left tile: id preserved');
    for (const f of right.features) assert.equal(f.id, 42, 'right tile: id preserved');
});

test('getTile: left and right tiles both show business id (westward)', () => {
    const feat = { type: 'Feature', id: 42, properties: {}, geometry: { type: 'LineString', coordinates: [[-170, 0], [-180, 0], [170, 0]] } };
    const vt = new GeoJSONVT(feat, { maxZoom: 1, indexMaxZoom: 1 });

    const left = vt.getTile(1, 0, 0);
    const right = vt.getTile(1, 1, 0);

    assert.ok(right && right.features.length > 0, 'right tile must exist');
    assert.equal(right.features[0].id, 42);

    for (const f of left.features)  assert.equal(f.id, 42);
    for (const f of right.features) assert.equal(f.id, 42);
});

// ---------- generateId ----------

test('generateId: world copies keep the original index, not a new array position', () => {
    const fc = {
        type: 'FeatureCollection',
        features: [
            { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [0, 0] } },
            { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[170, 0], [180, 0], [-170, 0]] } },
            { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [100, 0] } }
        ]
    };
    const vt = new GeoJSONVT(fc, { maxZoom: 0, indexMaxZoom: 0, generateId: true });

    const tile = vt.getTile(0, 0, 0);
    const dateLineCopies = tile.features.filter(f => f.type === 2);
    assert.ok(dateLineCopies.length >= 2, 'date-line feature must appear more than once');
    for (const f of dateLineCopies) assert.equal(f.id, 1, 'all copies keep generated id=1');

    const ids = tile.features.map(f => f.id);
    assert.ok(ids.includes(0));
    assert.ok(ids.includes(2));
});

// ---------- promoteId ----------

test('promoteId: world copies keep the promoted id', () => {
    const feat = { type: 'Feature', properties: { bid: 'ABC' }, geometry: { type: 'LineString', coordinates: [[170, 0], [180, 0], [-170, 0]] } };
    const vt = new GeoJSONVT(feat, { maxZoom: 1, indexMaxZoom: 1, promoteId: 'bid' });

    const left = vt.getTile(1, 0, 0);
    const right = vt.getTile(1, 1, 0);
    for (const f of left.features)  assert.equal(f.id, 'ABC');
    for (const f of right.features) assert.equal(f.id, 'ABC');
});

// ---------- deep zoom ----------

test('deep zoom: id preserved through many rounds of clipping', () => {
    const feat = { type: 'Feature', id: 42, properties: {}, geometry: { type: 'LineString', coordinates: [[170, 0], [180, 0], [-170, 0]] } };
    const vt = new GeoJSONVT(feat, { maxZoom: 6, indexMaxZoom: 6 });

    for (let z = 0; z <= 6; z++) {
        for (let x = 0; x < (1 << z); x++) {
            for (let y = 0; y < (1 << z); y++) {
                const tile = vt.getTile(z, x, y);
                if (!tile) continue;
                for (const f of tile.features) {
                    assert.equal(f.id, 42, `id lost at z${z}-${x}-${y}`);
                }
            }
        }
    }
});

// ---------- different features never collide ----------

test('different features never get the same generated id from copy ordering', () => {
    const fc = {
        type: 'FeatureCollection',
        features: [
            { type: 'Feature', properties: { n: 0 }, geometry: { type: 'LineString', coordinates: [[170, 10], [180, 10], [-170, 10]] } },
            { type: 'Feature', properties: { n: 1 }, geometry: { type: 'LineString', coordinates: [[-170, -10], [-180, -10], [170, -10]] } },
            { type: 'Feature', properties: { n: 2 }, geometry: { type: 'Point', coordinates: [50, 50] } }
        ]
    };
    const vt = new GeoJSONVT(fc, { maxZoom: 2, indexMaxZoom: 2, generateId: true });

    for (let z = 0; z <= 2; z++) {
        for (let x = 0; x < (1 << z); x++) {
            for (let y = 0; y < (1 << z); y++) {
                const tile = vt.getTile(z, x, y);
                if (!tile) continue;
                for (const f of tile.features) {
                    assert.ok(f.id === 0 || f.id === 1 || f.id === 2,
                        `unexpected id ${f.id} at z${z}-${x}-${y}`);
                }
            }
        }
    }
});
