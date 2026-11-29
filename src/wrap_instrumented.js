
import clip from './clip.js';
import {createFeature, createSinglePoint, POINT, SINGLE_POINT} from './feature.js';

/** @import {AnyFeature, CoordArray, InternalOptions as Options} from './internal.d.ts' */

// All thresholds and feature coords here live in storage space (centered Int32 quanta when the gate passed,
// source [0,1] doubles otherwise). The wrap shift (one full world width) is `worldScale` in storage units.

/** @param {AnyFeature[]} features @param {Options} options @returns {AnyFeature[]} */
export default function wrap(features, options) {
    const S = options.worldScale;
    const O = options.originShift;
    // buffer width in storage units
    const buf = options.buffer * S / options.extent;
    // world [0, 1] in storage units: [-O*S, (1-O)*S]
    const w0 = -O * S;
    const w1 = (1 - O) * S;
    let merged = features;
    const left  = clip(features, w0 - S - buf, w0 + buf, 0, w0 - S, w1 + S, options); // left world copy
    const right = clip(features, w1 - buf,     w1 + S + buf, 0, w0 - S, w1 + S, options); // right world copy

    console.log("WRAP: left=" + (left ? left.length + " feats, first id=" + left[0]?.id : "null"));
console.log("WRAP: right=" + (right ? right.length + " feats, first id=" + right[0]?.id : "null"));
if (left || right) {
        merged = clip(features, w0 - buf, w1 + buf, 0, w0 - S, w1 + S, options) || []; // center world copy

        if (left) { const sl = shiftFeatureCoords(left, S); console.log("WRAP: shifted_left first id=" + sl[0]?.id); merged = sl.concat(merged); } // merge left into center
        if (right) { const sr = shiftFeatureCoords(right, -S); console.log("WRAP: shifted_right first id=" + sr[0]?.id); merged = merged.concat(sr); } // merge right into center
    }
    console.log("WRAP: merged=" + merged.length + " feats"); for (let i=0;i<merged.length;i++) console.log("  ["+i+"] id="+merged[i].id+" type="+merged[i].type+" minX="+merged[i].minX+" maxX="+merged[i].maxX); return merged;
}

/** @param {AnyFeature[]} features @param {number} offset @returns {AnyFeature[]} */
function shiftFeatureCoords(features, offset) {
    const out = [];
    for (const feature of features) {
        if (feature.type === SINGLE_POINT) {
            out.push(createSinglePoint(feature.id, feature.x + offset, feature.y, feature.tags));
            continue;
        }
        const newGeom = shiftGeom(feature.geometry, feature.type, offset);
        const shifted = createFeature(feature.id, feature.type, newGeom, feature.tags);
        if (feature.start !== undefined) {
            shifted.start = feature.start;
            shifted.end = feature.end;
            shifted.size = feature.size;
        }
        out.push(shifted);
    }
    return out;
}

// Build a shifted copy of a feature's geometry: copy the buffer, then offset the x slot of every coord,
// skipping the inline ring headers of LINE / POLYGON geometry.
/** @param {CoordArray} geom @param {1|2|3} type @param {number} offset @returns {CoordArray} */
function shiftGeom(geom, type, offset) {
    const out = geom.slice();
    if (type === POINT) {
        for (let i = 0; i < out.length; i += 3) out[i] += offset;
    } else {
        for (let i = 0; i < out.length;) {
            const coordsEnd = i + 2 + out[i] * 3;
            for (let j = i + 2; j < coordsEnd; j += 3) out[j] += offset;
            i = coordsEnd;
        }
    }
    return out;
}
