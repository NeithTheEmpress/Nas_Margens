
export const GeoUtils = {
    computePolygonArea(pts) {
        let sum = 0;
        for (let i = 0; i < pts.length; i++) {
            const a = pts[i];
            const b = pts[(i + 1) % pts.length];
            sum += a.x * b.y - b.x * a.y;
        }
        return Math.abs(sum) * 0.5;
    },

    isPointInPolygon(px, py, poly) {
        let inside = false;
        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
            const xi = poly[i].x,
                yi = poly[i].y;
            const xj = poly[j].x,
                yj = poly[j].y;
            const intersect =
                yi > py !== yj > py &&
                px < ((xj - xi) * (py - yi)) / (yj - yi || 1e-12) + xi;
            if (intersect) inside = !inside;
        }
        return inside;
    },

    closestPointOnPolygon(px, py, poly) {
        let bestX = poly[0].x;
        let bestY = poly[0].y;
        let bestDistSq = Infinity;

        for (let i = 0; i < poly.length; i++) {
            const a = poly[i];
            const b = poly[(i + 1) % poly.length];
            const abx = b.x - a.x;
            const aby = b.y - a.y;
            const abLenSq = abx * abx + aby * aby || 1e-12;
            let t = ((px - a.x) * abx + (py - a.y) * aby) / abLenSq;
            t = Math.max(0, Math.min(1, t));
            const cx = a.x + abx * t;
            const cy = a.y + aby * t;
            const dx = px - cx;
            const dy = py - cy;
            const dSq = dx * dx + dy * dy;
            if (dSq < bestDistSq) {
                bestDistSq = dSq;
                bestX = cx;
                bestY = cy;
            }
        }
        return { x: bestX, y: bestY, dist: Math.sqrt(bestDistSq) };
    },

    signedDistanceToPolygon(px, py, poly) {
        const closest = GeoUtils.closestPointOnPolygon(px, py, poly);
        const inside = GeoUtils.isPointInPolygon(px, py, poly);
        return inside ? -closest.dist : closest.dist;
    },

    getLineExtentS(localPoly, sVal) {
        const crossings = [];
        for (let i = 0; i < localPoly.length; i++) {
            const a = localPoly[i];
            const b = localPoly[(i + 1) % localPoly.length];
            if ((a.s <= sVal && b.s > sVal) || (b.s <= sVal && a.s > sVal)) {
                const t = (sVal - a.s) / (b.s - a.s);
                crossings.push(a.d + t * (b.d - a.d));
            }
        }
        if (crossings.length === 0) return { minD: 0, maxD: 0, valid: false };
        crossings.sort((x, y) => x - y);
        return {
            minD: crossings[0],
            maxD: crossings[crossings.length - 1],
            valid: true,
        };
    },

    getLineExtentD(localPoly, dVal) {
        const crossings = [];
        for (let i = 0; i < localPoly.length; i++) {
            const a = localPoly[i];
            const b = localPoly[(i + 1) % localPoly.length];
            if ((a.d <= dVal && b.d > dVal) || (b.d <= dVal && a.d > dVal)) {
                const t = (dVal - a.d) / (b.d - a.d);
                crossings.push(a.s + t * (b.s - a.s));
            }
        }
        if (crossings.length === 0) return { minS: 0, maxS: 0, valid: false };
        crossings.sort((x, y) => x - y);
        return {
            minS: crossings[0],
            maxS: crossings[crossings.length - 1],
            valid: true,
        };
    },

    isPointInSDPoly(s, d, poly) {
        let inside = false;
        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
            const si = poly[i].s,
                di = poly[i].d;
            const sj = poly[j].s,
                dj = poly[j].d;
            const intersect =
                di > d !== dj > d && s < ((sj - si) * (d - di)) / (dj - di || 1e-12) + si;
            if (intersect) inside = !inside;
        }
        return inside;
    },

    distToSDPolyEdge(s, d, poly) {
        let bestDistSq = Infinity;
        for (let i = 0; i < poly.length; i++) {
            const a = poly[i];
            const b = poly[(i + 1) % poly.length];
            const abs = b.s - a.s;
            const abd = b.d - a.d;
            const lenSq = abs * abs + abd * abd || 1e-12;
            const t = Math.max(
                0,
                Math.min(1, ((s - a.s) * abs + (d - a.d) * abd) / lenSq),
            );
            const cs = a.s + abs * t;
            const cd = a.d + abd * t;
            const dSq = (s - cs) ** 2 + (d - cd) ** 2;
            if (dSq < bestDistSq) bestDistSq = dSq;
        }
        return Math.sqrt(bestDistSq);
    },

    isPointInsideSDPolyWithMargin(s, d, poly, margin) {
        if (!GeoUtils.isPointInSDPoly(s, d, poly)) return false;
        return GeoUtils.distToSDPolyEdge(s, d, poly) >= margin;
    },
};

export class SeededRNG {
    constructor(seedStr) {
        this.seedString = String(seedStr || "DOWNTOWN-2031").trim();
        this.state = SeededRNG.hashString(this.seedString);
    }

    static hashString(str) {
        let h = 2166136261 >>> 0;
        for (let i = 0; i < str.length; i++) {
            h ^= str.charCodeAt(i);
            h = Math.imul(h, 16777619);
        }
        return h >>> 0;
    }

    next() {
        let t = (this.state += 0x6d2b79f5);
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }

    range(min, max) {
        return min + this.next() * (max - min);
    }

    chance(probability) {
        return this.next() < probability;
    }

    static hash2D(seedInt, x, y) {
        let h =
            seedInt ^ Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263);
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    }
}

export class SpatialGrid2D {
    constructor(cellSize = 500) {
        this.cellSize = cellSize;
        this.cells = new Map();
    }

    insertPoint(x, y, item) {
        const cx = Math.floor(x / this.cellSize);
        const cy = Math.floor(y / this.cellSize);
        const key = `${cx},${cy}`;
        let bucket = this.cells.get(key);
        if (!bucket) {
            bucket = [];
            this.cells.set(key, bucket);
        }
        bucket.push(item);
    }

    insertBox(minX, maxX, minY, maxY, item) {
        const c0x = Math.floor(minX / this.cellSize);
        const c1x = Math.floor(maxX / this.cellSize);
        const c0y = Math.floor(minY / this.cellSize);
        const c1y = Math.floor(maxY / this.cellSize);
        for (let cx = c0x; cx <= c1x; cx++) {
            for (let cy = c0y; cy <= c1y; cy++) {
                const key = `${cx},${cy}`;
                let bucket = this.cells.get(key);
                if (!bucket) {
                    bucket = [];
                    this.cells.set(key, bucket);
                }
                bucket.push(item);
            }
        }
    }

    queryBox(minX, maxX, minY, maxY) {
        const c0x = Math.floor(minX / this.cellSize);
        const c1x = Math.floor(maxX / this.cellSize);
        const c0y = Math.floor(minY / this.cellSize);
        const c1y = Math.floor(maxY / this.cellSize);
        const out = [];
        const seen = new Set();
        for (let cx = c0x; cx <= c1x; cx++) {
            for (let cy = c0y; cy <= c1y; cy++) {
                const bucket = this.cells.get(`${cx},${cy}`);
                if (!bucket) continue;
                for (const item of bucket) {
                    if (!seen.has(item)) {
                        seen.add(item);
                        out.push(item);
                    }
                }
            }
        }
        return out;
    }
}

export class DynamicSpatialGrid {
    constructor(cellSize = 35) {
        this.cellSize = cellSize;
        this.buckets = new Map();
        this._activeKeys = [];
    }

    clear() {
        for (let i = 0; i < this._activeKeys.length; i++) {
            const arr = this.buckets.get(this._activeKeys[i]);
            if (arr) arr.length = 0;
        }
        this._activeKeys.length = 0;
    }

    insert(x, y, item) {
        const cx = Math.floor(x / this.cellSize);
        const cy = Math.floor(y / this.cellSize);
        const key = ((cx & 0xffff) << 16) | (cy & 0xffff);
        let bucket = this.buckets.get(key);
        if (!bucket) {
            bucket = [];
            this.buckets.set(key, bucket);
        }
        if (bucket.length === 0) {
            this._activeKeys.push(key);
        }
        bucket.push(item);
    }

    queryRadius(x, y, radius, outArray) {
        outArray.length = 0;
        const cs = this.cellSize;
        const c0x = Math.floor((x - radius) / cs);
        const c1x = Math.floor((x + radius) / cs);
        const c0y = Math.floor((y - radius) / cs);
        const c1y = Math.floor((y + radius) / cs);

        for (let cx = c0x; cx <= c1x; cx++) {
            for (let cy = c0y; cy <= c1y; cy++) {
                const key = ((cx & 0xffff) << 16) | (cy & 0xffff);
                const bucket = this.buckets.get(key);
                if (!bucket || bucket.length === 0) continue;
                for (let i = 0; i < bucket.length; i++) {
                    outArray.push(bucket[i]);
                }
            }
        }
        return outArray;
    }
}

export class MinHeap {
    constructor() {
        this.data = [];
    }
    push(item) {
        this.data.push(item);
        let i = this.data.length - 1;
        while (i > 0) {
            const p = (i - 1) >> 1;
            if (this.data[p].f <= this.data[i].f) break;
            [this.data[p], this.data[i]] = [this.data[i], this.data[p]];
            i = p;
        }
    }
    pop() {
        const top = this.data[0];
        const last = this.data.pop();
        if (this.data.length > 0) {
            this.data[0] = last;
            let i = 0;
            const n = this.data.length;
            while (true) {
                let minIdx = i;
                const l = i * 2 + 1;
                const r = i * 2 + 2;
                if (l < n && this.data[l].f < this.data[minIdx].f) minIdx = l;
                if (r < n && this.data[r].f < this.data[minIdx].f) minIdx = r;
                if (minIdx === i) break;
                [this.data[i], this.data[minIdx]] = [
                    this.data[minIdx],
                    this.data[i],
                ];
                i = minIdx;
            }
        }
        return top;
    }
    get length() {
        return this.data.length;
    }
}
