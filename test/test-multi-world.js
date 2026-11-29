
import test from 'node:test';
import assert from 'node:assert/strict';

import GeoJSONVT from '../src/index.js';

const leftPoint = {
    type: 'Feature',
    properties: {},
    geometry: {
        coordinates: [-540, 0],
        type: 'Point'
    }
};

const rightPoint = {
    type: 'Feature',
    properties: {},
    geometry: {
        coordinates: [540, 0],
        type: 'Point'
    }
};

// getTile returns extent-scaled integer tile coordinates; the z=0/extent=4096
// world maps x∈[0,1]→[0,4096] and the equator y=0.5→2048.

test('handle point only in the rightside world', () => {
    const vt = new GeoJSONVT(rightPoint);
    assert.deepEqual(vt.getTile(0, 0, 0).features[0].geometry, [[4096, 2048]]);
});

test('handle point only in the leftside world', () => {
    const vt = new GeoJSONVT(leftPoint);
    assert.deepEqual(vt.getTile(0, 0, 0).features[0].geometry, [[0, 2048]]);
});

test('handle points in the leftside world and the rightside world', () => {
    const vt = new GeoJSONVT({
        type: 'FeatureCollection',
        features: [leftPoint, rightPoint]
    });
    const features = vt.getTile(0, 0, 0).features;
    assert.deepEqual(features[0].geometry, [[0, 2048]]);
    assert.deepEqual(features[1].geometry, [[4096, 2048]]);
});

// mapbox-gl GeoJSONSource defaults: worldScale 2^31, so storage x fits Int32 only for lng in [-360, 360)
const glOptions = {extent: 8192, buffer: 2048, tolerance: 6, maxZoom: 18};

function tileLngs(vt, extent) {
    return vt.getTile(0, 0, 0).features.flatMap(f => f.geometry).map(r => r.map(p => Math.round(p[0] / extent * 360 - 180)));
}

// Float64 storage (the gate fails at maxZoom 19) as the reference; z0 tiles don't depend on maxZoom
function assertMatchesFloat64(geometry) {
    const vt = new GeoJSONVT(geometry, glOptions);
    assert.equal(vt.options.useInt32, true);
    const ref = new GeoJSONVT(geometry, {...glOptions, maxZoom: 19});
    assert.equal(ref.options.useInt32, false);
    assert.deepEqual(vt.getTile(0, 0, 0).features, ref.getTile(0, 0, 0).features);
}

test('handle features past lng ±360 with Int32 storage near its limit (#196)', () => {
    const line = {type: 'LineString', coordinates: [[170, 0], [250, 10], [330, 0], [350, 10], [390, 0]]};
    assert.deepEqual(tileLngs(new GeoJSONVT(line, glOptions), 8192), [[170, 250, 270], [-190, -110, -30, -10, 30]]);
    assert.deepEqual(tileLngs(new GeoJSONVT(line, {maxZoom: 19}), 4096), [[170, 186], [-186, -110, -30, -10, 30]]);

    assertMatchesFloat64(line);
    assertMatchesFloat64({type: 'LineString', coordinates: line.coordinates.map(([x, y]) => [-x, y])});
    assertMatchesFloat64({type: 'LineString', coordinates: [[-180, 0], [0, 10], [400, 0]]}); // no whole-world shift fits
    assertMatchesFloat64({type: 'Polygon', coordinates: [[[350, -10], [400, -10], [400, 10], [350, 10], [350, -10]]]});
    assertMatchesFloat64({type: 'MultiPoint', coordinates: [[370, 10], [400, -10]]});
    assertMatchesFloat64({type: 'GeometryCollection', geometries: [line, {type: 'Point', coordinates: [10, 10]}]});
});

test('simplify features past lng ±360 from their true coords (#196)', () => {
    const line = {type: 'LineString', coordinates: [[350, 0], [360, 0], [370, 0]]};
    assert.deepEqual(tileLngs(new GeoJSONVT(line, glOptions), 8192), [[-10, 10]]);
    assertMatchesFloat64(line);
});

// Polygon with a hole where the outer ring crosses the left world boundary
// but the hole is entirely inside the center region. After wrapping, the
// left world copy must retain the hole so that the inner area renders as
// transparent rather than filled with the outer-ring colour.
test('wrap preserves polygon holes when outer ring spans clip boundary', () => {
    const polygon = {
        type: 'Feature',
        properties: {},
        geometry: {
            type: 'Polygon',
            coordinates: [
                [[-185, -10], [-170, -10], [-170, 10], [-185, 10], [-185, -10]],
                [[-172, -5], [-168, -5], [-168, 5], [-172, 5], [-172, -5]]
            ]
        }
    };

    // indexMaxZoom: 1 so z=0 tile keeps .source with the wrapped features
    const vt = new GeoJSONVT(polygon, {indexMaxZoom: 1});
    const z0id = vt.tileCoords.findIndex(c => c.z === 0);
    const tile = vt.tiles[Object.keys(vt.tiles)[z0id]];

    // Walk the wrapped source features — every polygon must have exactly
    // two rings (outer + hole), whether it's the centre copy or a shifted copy.
    const source = tile && tile.source;
    assert.ok(source, 'z=0 tile must have source features');
    const polys = source.filter(f => f.type === 3);
    assert.ok(polys.length >= 1, 'expected at least one polygon in source');

    for (const f of polys) {
        let rings = 0;
        for (let i = 0; i < f.geometry.length;) {
            rings++;
            i += 2 + f.geometry[i] * 3;
        }
        assert.equal(rings, 2,
            `polygon must have outer ring + hole, got ${rings} ring(s)`);
    }
});

// Symmetric case: polygon hole near the right world boundary (positive lng).
test('wrap preserves polygon holes near the right world boundary', () => {
    const polygon = {
        type: 'Feature',
        properties: {},
        geometry: {
            type: 'Polygon',
            coordinates: [
                [[170, -10], [185, -10], [185, 10], [170, 10], [170, -10]],
                [[172, -5], [168, -5], [168, 5], [172, 5], [172, -5]]
            ]
        }
    };

    const vt = new GeoJSONVT(polygon, {indexMaxZoom: 1});
    const z0id = vt.tileCoords.findIndex(c => c.z === 0);
    const tile = vt.tiles[Object.keys(vt.tiles)[z0id]];
    const source = tile && tile.source;
    assert.ok(source, 'z=0 tile must have source features');
    const polys = source.filter(f => f.type === 3);

    for (const f of polys) {
        let rings = 0;
        for (let i = 0; i < f.geometry.length;) {
            rings++;
            i += 2 + f.geometry[i] * 3;
        }
        assert.equal(rings, 2,
            `polygon must have outer ring + hole, got ${rings} ring(s)`);
    }
});
