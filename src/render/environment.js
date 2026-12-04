
import { PERSPECTIVE } from "../core/perspective.js";
import { ENVIRONMENT_CONFIG } from "../core/world_defs.js";

export class Environment {
    constructor(consoleLogger = null) {
        this.logger = consoleLogger;
        this.defaultCtx = null;
        this.viewWidth = 1;
        this.viewHeight = 1;
        this.dpr = 1;

        this.hourFloat = 8.0;
        this.ambientR = 0;
        this.ambientG = 0;
        this.ambientB = 0;
        this.ambientAlpha = 0;
        this.ambientCss = "rgba(0,0,0,0)";
        this.nightFactor = 0;
        this.headlightFactor = 0;
        this.streetLightFactor = 0;
        this.phaseLabel = "Dia";
        this.phaseIcon = "☀️";
        this.manualOverride = null;

        this.resScale = ENVIRONMENT_CONFIG.LIGHTMAP_SCALE;
        this.lightCanvas = document.createElement("canvas");
        this.lctx = this.lightCanvas.getContext("2d");

        this.bloomCanvas = document.createElement("canvas");
        this.bctx = this.bloomCanvas.getContext("2d");

        this.alphaSprites = new Map();
        this.tintedSprites = new Map();

        this.lightsPool = [];
        this.lightCount = 0;
        this.facesPool = [];
        this.faceCount = 0;
        this.occludersPool = [];
        this.occluderCount = 0;

        this.worldMa = 1;
        this.worldMb = 0;
        this.worldMc = 0;
        this.worldMd = 1;
        this.worldMe = 0;
        this.worldMf = 0;
        this.invWorldA = 1;
        this.invWorldB = 0;
        this.invWorldC = 0;
        this.invWorldD = 1;
        this.invWorldE = 0;
        this.invWorldF = 0;
        this.worldViewMinX = -500;
        this.worldViewMaxX = 500;
        this.worldViewMinY = -500;
        this.worldViewMaxY = 500;

        this.currentDepth = null;
        this.currentOwnerId = null;

        this._drawQueue = [];
        this._nearbyOccs = [];
        this._shadowCorners = [];
    }

    reset() {
        this.lightCount = 0;
        this.faceCount = 0;
        this.occluderCount = 0;
        this.currentDepth = null;
        this.currentOwnerId = null;
    }

    setManualTime(hourOrNull) {
        this.manualOverride =
            hourOrNull === null ? null : ((hourOrNull % 24) + 24) % 24;
    }

    update(timeSystem) {
        let h = 8.0;
        if (this.manualOverride !== null) {
            h = this.manualOverride;
        } else if (timeSystem) {
            const snap = timeSystem.getSnapshot();
            h = (snap.secondsInDay || 0) / 3600;
        }
        this.hourFloat = h;

        const frames = ENVIRONMENT_CONFIG.KEYFRAMES;
        let k0 = frames[0];
        let k1 = frames[frames.length - 1];
        for (let i = 0; i < frames.length - 1; i++) {
            if (h >= frames[i][0] && h <= frames[i + 1][0]) {
                k0 = frames[i];
                k1 = frames[i + 1];
                break;
            }
        }

        const span = Math.max(0.0001, k1[0] - k0[0]);
        const t = Math.max(0, Math.min(1, (h - k0[0]) / span));
        const smoothT = t * t * (3 - 2 * t);
        const lerp = (a, b) => a + (b - a) * smoothT;

        this.ambientR = Math.round(lerp(k0[1], k1[1]));
        this.ambientG = Math.round(lerp(k0[2], k1[2]));
        this.ambientB = Math.round(lerp(k0[3], k1[3]));
        this.ambientAlpha = lerp(k0[4], k1[4]);
        this.nightFactor = lerp(k0[5], k1[5]);
        this.headlightFactor = lerp(k0[6], k1[6]);
        this.streetLightFactor = lerp(k0[7], k1[7]);
        this.ambientCss = `rgba(${this.ambientR}, ${this.ambientG}, ${this.ambientB}, ${this.ambientAlpha.toFixed(3)})`;

        if (h >= 5.2 && h < 7.5) {
            this.phaseLabel = "Amanhecer";
            this.phaseIcon = "🌅";
        } else if (h >= 7.5 && h < 17.0) {
            this.phaseLabel = "Dia";
            this.phaseIcon = "☀️";
        } else if (h >= 17.0 && h < 19.0) {
            this.phaseLabel = "Entardecer";
            this.phaseIcon = "🌇";
        } else {
            this.phaseLabel = "Noite";
            this.phaseIcon = "🌙";
        }
    }

    beginFrame(ctx, width, height) {
        Environment.active = this;
        this.defaultCtx = ctx;
        this.viewWidth = width;
        this.viewHeight = height;
        const m = ctx.getTransform();
        this.dpr = Math.max(0.5, m.a || 1);
        this.lightCount = 0;
        this.faceCount = 0;
        this.occluderCount = 0;
        this.currentDepth = null;
        this.currentOwnerId = null;
    }

    setWorldTransform(ctx) {
        const m = ctx.getTransform();
        this.worldMa = m.a;
        this.worldMb = m.b;
        this.worldMc = m.c;
        this.worldMd = m.d;
        this.worldMe = m.e;
        this.worldMf = m.f;

        const det = m.a * m.d - m.b * m.c || 1e-12;
        this.invWorldA = m.d / det;
        this.invWorldB = -m.b / det;
        this.invWorldC = -m.c / det;
        this.invWorldD = m.a / det;
        this.invWorldE = (m.c * m.f - m.d * m.e) / det;
        this.invWorldF = (m.b * m.e - m.a * m.f) / det;

        const devW = this.viewWidth * this.dpr;
        const devH = this.viewHeight * this.dpr;
        const c0x = this.invWorldE;
        const c0y = this.invWorldF;
        const c1x = this.invWorldA * devW + this.invWorldE;
        const c1y = this.invWorldB * devW + this.invWorldF;
        const c2x = this.invWorldA * devW + this.invWorldC * devH + this.invWorldE;
        const c2y = this.invWorldB * devW + this.invWorldD * devH + this.invWorldF;
        const c3x = this.invWorldC * devH + this.invWorldE;
        const c3y = this.invWorldD * devH + this.invWorldF;

        this.worldViewMinX = Math.min(c0x, c1x, c2x, c3x) - 120;
        this.worldViewMaxX = Math.max(c0x, c1x, c2x, c3x) + 120;
        this.worldViewMinY = Math.min(c0y, c1y, c2y, c3y) - 120;
        this.worldViewMaxY = Math.max(c0y, c1y, c2y, c3y) + 120;
    }

    setContextObject(depth = null, ownerId = null) {
        this.currentDepth = depth;
        this.currentOwnerId = ownerId;
    }

    _worldToCss(wx, wy) {
        return {
            x: (this.worldMa * wx + this.worldMc * wy + this.worldMe) / this.dpr,
            y: (this.worldMb * wx + this.worldMd * wy + this.worldMf) / this.dpr,
        };
    }

    _allocOccluder() {
        let slot = this.occludersPool[this.occluderCount];
        if (!slot) {
            slot = {
                worldCorners: [
                    { x: 0, y: 0 },
                    { x: 0, y: 0 },
                    { x: 0, y: 0 },
                    { x: 0, y: 0 },
                ],
                worldRoofCorners: [
                    { x: 0, y: 0 },
                    { x: 0, y: 0 },
                    { x: 0, y: 0 },
                    { x: 0, y: 0 },
                ],
                screenPolys: [],
            };
            this.occludersPool.push(slot);
        }
        this.occluderCount++;
        return slot;
    }

    _finalizeOccluder(slot, zBase, zTop, depth, ownerId, casts2DShadow) {
        const extX = PERSPECTIVE.EXT_X;
        const extY = PERSPECTIVE.EXT_Y;
        const c = slot.worldCorners;
        const r = slot.worldRoofCorners;

        let minWX = Infinity,
            maxWX = -Infinity,
            minWY = Infinity,
            maxWY = -Infinity;
        for (let i = 0; i < 4; i++) {
            const p = c[i];
            if (p.x < minWX) minWX = p.x;
            if (p.x > maxWX) maxWX = p.x;
            if (p.y < minWY) minWY = p.y;
            if (p.y > maxWY) maxWY = p.y;

            r[i].x = p.x + extX * zTop;
            r[i].y = p.y + extY * zTop;
        }

        slot.minWX = minWX;
        slot.maxWX = maxWX;
        slot.minWY = minWY;
        slot.maxWY = maxWY;
        slot.zBase = zBase;
        slot.zTop = zTop;
        slot.depth = depth;
        slot.ownerId = ownerId;
        slot.casts2DShadow = Boolean(casts2DShadow);

        const baseCss = [];
        const topCss = [];
        for (let i = 0; i < 4; i++) {
            baseCss.push(
                this._worldToCss(c[i].x + extX * zBase, c[i].y + extY * zBase),
            );
            topCss.push(this._worldToCss(r[i].x, r[i].y));
        }

        const polys = slot.screenPolys;
        polys.length = 0;
        if (PERSPECTIVE.CAM_Z > 0.002) {
            polys.push([topCss[0], topCss[1], topCss[2], topCss[3]]);
        }

        for (let i = 0; i < 4; i++) {
            const j = (i + 1) & 3;
            const ex = c[j].x - c[i].x;
            const ey = c[j].y - c[i].y;
            const dot = ey * PERSPECTIVE.CAM_X - ex * PERSPECTIVE.CAM_Y;
            if (dot > 0.001) {
                polys.push([baseCss[i], baseCss[j], topCss[j], topCss[i]]);
            }
        }

        if (polys.length === 0) {
            this.occluderCount--;
            return;
        }

        let minCssX = Infinity,
            maxCssX = -Infinity,
            minCssY = Infinity,
            maxCssY = -Infinity;
        for (let pIdx = 0; pIdx < polys.length; pIdx++) {
            const poly = polys[pIdx];
            for (let k = 0; k < poly.length; k++) {
                const pt = poly[k];
                if (pt.x < minCssX) minCssX = pt.x;
                if (pt.x > maxCssX) maxCssX = pt.x;
                if (pt.y < minCssY) minCssY = pt.y;
                if (pt.y > maxCssY) maxCssY = pt.y;
            }
        }

        if (
            maxCssX < -24 ||
            minCssX > this.viewWidth + 24 ||
            maxCssY < -24 ||
            minCssY > this.viewHeight + 24
        ) {
            this.occluderCount--;
            return;
        }

        slot.minCssX = minCssX;
        slot.maxCssX = maxCssX;
        slot.minCssY = minCssY;
        slot.maxCssY = maxCssY;
    }

    registerBoxOccluder(
        x,
        y,
        w,
        h,
        zBase,
        zTop,
        depth,
        ownerId = null,
        casts2DShadow = true,
    ) {
        if (w <= 0.05 || h <= 0.05 || zTop <= zBase) return;
        const slot = this._allocOccluder();
        const c = slot.worldCorners;
        c[0].x = x;
        c[0].y = y;
        c[1].x = x + w;
        c[1].y = y;
        c[2].x = x + w;
        c[2].y = y + h;
        c[3].x = x;
        c[3].y = y + h;
        this._finalizeOccluder(slot, zBase, zTop, depth, ownerId, casts2DShadow);
    }

    registerOrientedOccluder(
        cx,
        cy,
        length,
        width,
        angle,
        zBase,
        zTop,
        depth,
        ownerId = null,
        casts2DShadow = false,
    ) {
        if (length <= 0.05 || width <= 0.05 || zTop <= zBase) return;
        const slot = this._allocOccluder();
        const c = slot.worldCorners;
        const hl = length * 0.5;
        const hw = width * 0.5;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);

        c[0].x = cx + (-hl * cos - -hw * sin);
        c[0].y = cy + (-hl * sin + -hw * cos);
        c[1].x = cx + (hl * cos - -hw * sin);
        c[1].y = cy + (hl * sin + -hw * cos);
        c[2].x = cx + (hl * cos - hw * sin);
        c[2].y = cy + (hl * sin + hw * cos);
        c[3].x = cx + (-hl * cos - hw * sin);
        c[3].y = cy + (-hl * sin + hw * cos);

        this._finalizeOccluder(slot, zBase, zTop, depth, ownerId, casts2DShadow);
    }

    light(
        lightLevel = 1.0,
        color = "#fef08a",
        format = "sphere",
        angle = 0,
        distance = 12,
        opts = null,
    ) {
        if (lightLevel && typeof lightLevel === "object") {
            opts = lightLevel;
            lightLevel = opts.lightLevel ?? 1.0;
            color = opts.color ?? "#fef08a";
            format = opts.format ?? "sphere";
            angle = opts.angle ?? 0;
            distance = opts.distance ?? 12;
        }

        const alwaysOn = Boolean(opts && opts.alwaysOn);
        if (this.ambientAlpha <= 0.01 && this.nightFactor <= 0.01 && !alwaysOn) {
            return;
        }
        if (
            lightLevel <= 0.01 ||
            distance <= 0.05 ||
            this.lightCount >= ENVIRONMENT_CONFIG.MAX_LIGHTS_PER_FRAME
        ) {
            return;
        }

        const targetCtx = (opts && opts.ctx) || this.defaultCtx;
        if (!targetCtx) return;

        const x = opts && opts.x !== undefined ? opts.x : 0;
        const y = opts && opts.y !== undefined ? opts.y : 0;
        const m = targetCtx.getTransform();
        const dpr = this.dpr;

        const devX = m.a * x + m.c * y + m.e;
        const devY = m.b * x + m.d * y + m.f;
        const cssX = devX / dpr;
        const cssY = devY / dpr;
        const approxScale = Math.hypot(m.a, m.b) / dpr;
        const spread = opts && opts.spread !== undefined ? opts.spread : 0.52;
        const wDim = opts && opts.width !== undefined ? opts.width : distance;
        const hDim = opts && opts.height !== undefined ? opts.height : distance;
        const boundM = Math.max(distance, wDim, hDim);
        const screenR = boundM * approxScale;

        if (screenR < 1.5) return;
        const pad = screenR + 24;
        if (
            cssX < -pad ||
            cssX > this.viewWidth + pad ||
            cssY < -pad ||
            cssY > this.viewHeight + pad
        ) {
            return;
        }

        let slot = this.lightsPool[this.lightCount];
        if (!slot) {
            slot = {};
            this.lightsPool.push(slot);
        }
        this.lightCount++;

        slot.lightLevel = Math.max(0, Math.min(1.5, lightLevel));
        slot.color = color || "#fef08a";
        slot.format = format || "sphere";
        slot.angle = angle || 0;
        slot.distance = distance;
        slot.spread = spread;
        slot.width = wDim;
        slot.height = hDim;
        slot.x = x;
        slot.y = y;
        slot.cutout = opts && opts.cutout !== undefined ? opts.cutout : 1.0;
        slot.bloom = opts && opts.bloom !== undefined ? opts.bloom : 0.34;
        slot.alwaysOn = alwaysOn;
        slot.z = opts && opts.z !== undefined ? opts.z : 0.6;
        slot.ma = m.a;
        slot.mb = m.b;
        slot.mc = m.c;
        slot.md = m.d;
        slot.me = m.e;
        slot.mf = m.f;

        if (opts && opts.groundX !== undefined && opts.groundY !== undefined) {
            slot.groundX = opts.groundX;
            slot.groundY = opts.groundY;
        } else {
            slot.groundX =
                this.invWorldA * devX + this.invWorldC * devY + this.invWorldE;
            slot.groundY =
                this.invWorldB * devX + this.invWorldD * devY + this.invWorldF;
        }

        slot.depth =
            opts && opts.depth !== undefined
                ? opts.depth
                : this.currentDepth !== null
                    ? this.currentDepth
                    : PERSPECTIVE.getDepthWorld(slot.groundX, slot.groundY);
        slot.ownerId =
            opts && opts.ownerId !== undefined ? opts.ownerId : this.currentOwnerId;

        if (slot.format === "cone" || slot.format === "pyramid") {
            const halfBeam = distance * Math.tan(spread * 0.5);
            const cosA = Math.cos(slot.angle);
            const sinA = Math.sin(slot.angle);
            const lx1 = x + cosA * distance - sinA * -halfBeam;
            const ly1 = y + sinA * distance + cosA * -halfBeam;
            const lx2 = x + cosA * distance - sinA * halfBeam;
            const ly2 = y + sinA * distance + cosA * halfBeam;
            const c1x = (m.a * lx1 + m.c * ly1 + m.e) / dpr;
            const c1y = (m.b * lx1 + m.d * ly1 + m.f) / dpr;
            const c2x = (m.a * lx2 + m.c * ly2 + m.e) / dpr;
            const c2y = (m.b * lx2 + m.d * ly2 + m.f) / dpr;
            slot.cssMinX = Math.min(cssX, c1x, c2x) - 4;
            slot.cssMaxX = Math.max(cssX, c1x, c2x) + 4;
            slot.cssMinY = Math.min(cssY, c1y, c2y) - 4;
            slot.cssMaxY = Math.max(cssY, c1y, c2y) + 4;
        } else if (
            slot.format === "cube" ||
            slot.format === "rect" ||
            slot.format === "ellipse"
        ) {
            const hr = Math.max(wDim, hDim) * approxScale * 0.9;
            slot.cssMinX = cssX - hr;
            slot.cssMaxX = cssX + hr;
            slot.cssMinY = cssY - hr;
            slot.cssMaxY = cssY + hr;
        } else {
            const hr = distance * approxScale;
            slot.cssMinX = cssX - hr;
            slot.cssMaxX = cssX + hr;
            slot.cssMinY = cssY - hr;
            slot.cssMaxY = cssY + hr;
        }
    }

    lightFace(lightLevel = 1.0, color = "#ffffff", opts = null) {
        if (lightLevel && typeof lightLevel === "object") {
            opts = lightLevel;
            lightLevel = opts.lightLevel ?? 1.0;
            color = opts.color ?? "#ffffff";
        }
        opts = opts || {};

        const targetCtx = opts.ctx || this.defaultCtx;
        if (!targetCtx) return;

        const shape = opts.shape || (opts.r !== undefined ? "circle" : "rect");
        const x = opts.x ?? 0;
        const y = opts.y ?? 0;
        const w = opts.w ?? 1;
        const h = opts.h ?? 1;
        const r = opts.r ?? 0.5;
        const radius = opts.radius ?? 0;
        const points = opts.points || null;
        const drawBase = opts.drawBase !== false;

        if (lightLevel <= 0.01) {
            if (drawBase && opts.offColor) {
                this._drawFaceGeometry(
                    targetCtx,
                    shape,
                    x,
                    y,
                    w,
                    h,
                    r,
                    radius,
                    points,
                    opts.offColor,
                    opts.baseAlpha ?? 1.0,
                );
            }
            return;
        }

        if (drawBase) {
            this._drawFaceGeometry(
                targetCtx,
                shape,
                x,
                y,
                w,
                h,
                r,
                radius,
                points,
                color,
                opts.baseAlpha ?? 1.0,
            );
        }

        if (this.ambientAlpha <= 0.01 && !opts.alwaysEmissive) {
            return;
        }
        if (this.faceCount >= ENVIRONMENT_CONFIG.MAX_FACES_PER_FRAME) {
            return;
        }

        const m = targetCtx.getTransform();
        const dpr = this.dpr;
        const cx = shape === "circle" ? x : x + w * 0.5;
        const cy = shape === "circle" ? y : y + h * 0.5;
        const cssX = (m.a * cx + m.c * cy + m.e) / dpr;
        const cssY = (m.b * cx + m.d * cy + m.f) / dpr;
        const approxScale = Math.hypot(m.a, m.b) / dpr;
        const sizePx = Math.max(w, h, r * 2) * approxScale;

        if (sizePx < 0.8) return;
        if (
            cssX < -80 ||
            cssX > this.viewWidth + 80 ||
            cssY < -80 ||
            cssY > this.viewHeight + 80
        ) {
            return;
        }

        let slot = this.facesPool[this.faceCount];
        if (!slot) {
            slot = {};
            this.facesPool.push(slot);
        }
        this.faceCount++;

        slot.lightLevel = Math.max(0, Math.min(1, lightLevel));
        slot.color = color;
        slot.shape = shape;
        slot.x = x;
        slot.y = y;
        slot.w = w;
        slot.h = h;
        slot.r = r;
        slot.radius = radius;
        slot.points = points;
        slot.emissive = opts.emissive !== false;
        slot.bloom = opts.bloom !== undefined ? opts.bloom : 0.22;
        slot.ma = m.a;
        slot.mb = m.b;
        slot.mc = m.c;
        slot.md = m.d;
        slot.me = m.e;
        slot.mf = m.f;

        slot.cssX = cssX;
        slot.cssY = cssY;
        const halfPx = sizePx * 0.6;
        slot.cssMinX = cssX - halfPx;
        slot.cssMaxX = cssX + halfPx;
        slot.cssMinY = cssY - halfPx;
        slot.cssMaxY = cssY + halfPx;
        slot.z = opts.z !== undefined ? opts.z : 0.7;
        slot.depth =
            opts.depth !== undefined
                ? opts.depth
                : this.currentDepth !== null
                    ? this.currentDepth
                    : 0;
        slot.ownerId =
            opts.ownerId !== undefined ? opts.ownerId : this.currentOwnerId;
    }

    _drawFaceGeometry(
        ctx,
        shape,
        x,
        y,
        w,
        h,
        r,
        radius,
        points,
        color,
        alpha = 1.0,
    ) {
        ctx.save();
        if (alpha < 0.999) ctx.globalAlpha *= alpha;
        ctx.fillStyle = color;

        if (shape === "circle") {
            ctx.beginPath();
            ctx.arc(x, y, r, 0, Math.PI * 2);
            ctx.fill();
        } else if (shape === "polygon" && points && points.length >= 3) {
            ctx.beginPath();
            ctx.moveTo(points[0].x, points[0].y);
            for (let i = 1; i < points.length; i++) {
                ctx.lineTo(points[i].x, points[i].y);
            }
            ctx.closePath();
            ctx.fill();
        } else if (radius > 0) {
            ctx.beginPath();
            ctx.roundRect(x, y, w, h, radius);
            ctx.fill();
        } else {
            ctx.fillRect(x, y, w, h);
        }
        ctx.restore();
    }

    _getSpriteKey(format, spread) {
        if (format === "cone" || format === "pyramid") {
            const qSpread = Math.max(2, Math.min(28, Math.round(spread * 10)));
            return `${format}_${qSpread}`;
        }
        return format === "cube" || format === "rect" ? "cube" : "sphere";
    }

    _buildAlphaSprite(key) {
        const N = 128;
        const c = document.createElement("canvas");
        c.width = N;
        c.height = N;
        const ctx = c.getContext("2d");

        if (key === "sphere") {
            const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
            g.addColorStop(0.0, "rgba(255,255,255,1.0)");
            g.addColorStop(0.22, "rgba(255,255,255,0.82)");
            g.addColorStop(0.5, "rgba(255,255,255,0.40)");
            g.addColorStop(0.78, "rgba(255,255,255,0.11)");
            g.addColorStop(1.0, "rgba(255,255,255,0.0)");
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, N, N);
            return c;
        }

        if (key === "cube") {
            const img = ctx.createImageData(N, N);
            const data = img.data;
            for (let py = 0; py < N; py++) {
                const ny = Math.abs((py - 63.5) / 63.5);
                for (let px = 0; px < N; px++) {
                    const nx = Math.abs((px - 63.5) / 63.5);
                    const boxDist = Math.max(nx, ny);
                    const roundDist = Math.hypot(
                        Math.max(0, nx - 0.55),
                        Math.max(0, ny - 0.55),
                    );
                    const d = Math.min(1, boxDist * 0.72 + roundDist * 0.65);
                    const alpha = Math.pow(Math.max(0, 1 - d), 1.65);
                    const idx = (py * N + px) * 4;
                    data[idx] = 255;
                    data[idx + 1] = 255;
                    data[idx + 2] = 255;
                    data[idx + 3] = Math.round(alpha * 255);
                }
            }
            ctx.putImageData(img, 0, 0);
            return c;
        }

        const isPyramid = key.startsWith("pyramid");
        const img = ctx.createImageData(N, N);
        const data = img.data;

        for (let py = 0; py < N; py++) {
            const v = (py - 63.5) / 63.5;
            for (let px = 0; px < N; px++) {
                const u = px / (N - 1);
                const halfSpan = Math.max(0.055, u);
                const angRatio = Math.abs(v) / halfSpan;

                let alpha = 0;
                if (angRatio < 1.0) {
                    const radialFade = Math.pow(
                        Math.max(0, 1 - u),
                        isPyramid ? 1.2 : 1.45,
                    );
                    if (isPyramid) {
                        const edge =
                            angRatio < 0.84 ? 1.0 : Math.max(0, (1 - angRatio) / 0.16);
                        const ridge = 0.78 + 0.22 * (1 - angRatio);
                        alpha = radialFade * edge * ridge;
                    } else {
                        const angFade = Math.pow(1 - angRatio * angRatio, 1.65);
                        alpha = radialFade * angFade;
                    }
                }

                const dOrigin = Math.hypot(u * 1.4, v * 0.55);
                if (dOrigin < 0.12) {
                    alpha = Math.max(alpha, (1 - dOrigin / 0.12) * 0.85);
                }

                const idx = (py * N + px) * 4;
                data[idx] = 255;
                data[idx + 1] = 255;
                data[idx + 2] = 255;
                data[idx + 3] = Math.round(Math.max(0, Math.min(1, alpha)) * 255);
            }
        }
        ctx.putImageData(img, 0, 0);
        return c;
    }

    _getAlphaSprite(format, spread) {
        const key = this._getSpriteKey(format, spread);
        let sprite = this.alphaSprites.get(key);
        if (!sprite) {
            sprite = this._buildAlphaSprite(key);
            this.alphaSprites.set(key, sprite);
        }
        return sprite;
    }

    _getTintedSprite(format, spread, color) {
        const sKey = this._getSpriteKey(format, spread);
        const key = `${sKey}|${color}`;
        let sprite = this.tintedSprites.get(key);
        if (!sprite) {
            if (this.tintedSprites.size > 96) {
                this.tintedSprites.clear();
            }
            const base = this._getAlphaSprite(format, spread);
            const c = document.createElement("canvas");
            c.width = base.width;
            c.height = base.height;
            const g = c.getContext("2d");
            g.drawImage(base, 0, 0);
            g.globalCompositeOperation = "source-in";
            g.fillStyle = color;
            g.fillRect(0, 0, c.width, c.height);
            sprite = c;
            this.tintedSprites.set(key, sprite);
        }
        return sprite;
    }

    _drawLightSprite(ctx, sprite, L, scaleFactor) {
        const k = scaleFactor;
        ctx.setTransform(
            L.ma * k,
            L.mb * k,
            L.mc * k,
            L.md * k,
            L.me * k,
            L.mf * k,
        );
        if (L.x !== 0 || L.y !== 0) ctx.translate(L.x, L.y);
        if (L.angle !== 0) ctx.rotate(L.angle);

        const fmt = L.format;
        if (fmt === "cone" || fmt === "pyramid") {
            const halfBeam = L.distance * Math.tan(L.spread * 0.5);
            ctx.drawImage(sprite, 0, -halfBeam, L.distance, halfBeam * 2);
        } else if (fmt === "cube" || fmt === "rect") {
            const hw = L.width * 0.5;
            const hh = L.height * 0.5;
            ctx.drawImage(sprite, -hw, -hh, hw * 2, hh * 2);
        } else if (fmt === "ellipse") {
            const rx = L.width;
            const ry = L.height;
            ctx.drawImage(sprite, -rx, -ry, rx * 2, ry * 2);
        } else {
            const r = L.distance;
            ctx.drawImage(sprite, -r, -r, r * 2, r * 2);
        }
    }

    _collectNearbyShadowOccluders(L, out) {
        out.length = 0;
        const maxR = L.distance + 6;
        const maxRSq = maxR * maxR;
        const gx = L.groundX;
        const gy = L.groundY;

        for (let i = 0; i < this.occluderCount; i++) {
            const occ = this.occludersPool[i];
            if (!occ.casts2DShadow) continue;
            if (occ.zTop <= L.z + 0.6) continue;
            if (occ.ownerId !== null && occ.ownerId === L.ownerId) continue;

            if (
                gx >= occ.minWX &&
                gx <= occ.maxWX &&
                gy >= occ.minWY &&
                gy <= occ.maxWY
            ) {
                continue;
            }

            const cx = Math.max(occ.minWX, Math.min(occ.maxWX, gx));
            const cy = Math.max(occ.minWY, Math.min(occ.maxWY, gy));
            const dSq = (gx - cx) * (gx - cx) + (gy - cy) * (gy - cy);
            if (dSq <= maxRSq) {
                out.push(occ);
            }
        }
    }

    _applyShadowAndRoofClip(targetCtx, L, occs, kMap) {
        const lx = L.groundX;
        const ly = L.groundY;
        const rayLen = L.distance * 2.1 + 36;

        const oMinX = Math.min(this.worldViewMinX, lx - rayLen) - 80;
        const oMaxX = Math.max(this.worldViewMaxX, lx + rayLen) + 80;
        const oMinY = Math.min(this.worldViewMinY, ly - rayLen) - 80;
        const oMaxY = Math.max(this.worldViewMaxY, ly + rayLen) + 80;
        const oW = oMaxX - oMinX;
        const oH = oMaxY - oMinY;

        targetCtx.setTransform(
            this.worldMa * kMap,
            this.worldMb * kMap,
            this.worldMc * kMap,
            this.worldMd * kMap,
            this.worldMe * kMap,
            this.worldMf * kMap,
        );

        for (let i = 0; i < occs.length; i++) {
            const occ = occs[i];
            const c = occ.worldCorners;

            const midX = (occ.minWX + occ.maxWX) * 0.5;
            const midY = (occ.minWY + occ.maxWY) * 0.5;
            const dirX = midX - lx;
            const dirY = midY - ly;
            const baseAng = Math.atan2(dirY, dirX);

            let minIdx = 0;
            let maxIdx = 0;
            let minRel = Infinity;
            let maxRel = -Infinity;

            for (let k = 0; k < 4; k++) {
                let rel = Math.atan2(c[k].y - ly, c[k].x - lx) - baseAng;
                while (rel > Math.PI) rel -= Math.PI * 2;
                while (rel < -Math.PI) rel += Math.PI * 2;
                if (rel < minRel) {
                    minRel = rel;
                    minIdx = k;
                }
                if (rel > maxRel) {
                    maxRel = rel;
                    maxIdx = k;
                }
            }

            if (minIdx !== maxIdx) {
                let sumFwdX = 0,
                    sumFwdY = 0,
                    cntFwd = 0;
                for (let k = maxIdx; ; k = (k + 1) & 3) {
                    sumFwdX += c[k].x - lx;
                    sumFwdY += c[k].y - ly;
                    cntFwd++;
                    if (k === minIdx) break;
                }
                const dotFwd = (sumFwdX / cntFwd) * dirX + (sumFwdY / cntFwd) * dirY;

                let sumBwdX = 0,
                    sumBwdY = 0,
                    cntBwd = 0;
                for (let k = maxIdx; ; k = (k + 3) & 3) {
                    sumBwdX += c[k].x - lx;
                    sumBwdY += c[k].y - ly;
                    cntBwd++;
                    if (k === minIdx) break;
                }
                const dotBwd = (sumBwdX / cntBwd) * dirX + (sumBwdY / cntBwd) * dirY;
                const step = dotFwd >= dotBwd ? 1 : 3;

                const pMin = c[minIdx];
                const pMax = c[maxIdx];
                const lMin = Math.hypot(pMin.x - lx, pMin.y - ly) || 1;
                const lMax = Math.hypot(pMax.x - lx, pMax.y - ly) || 1;
                const qMinX = pMin.x + ((pMin.x - lx) / lMin) * rayLen;
                const qMinY = pMin.y + ((pMin.y - ly) / lMin) * rayLen;
                const qMaxX = pMax.x + ((pMax.x - lx) / lMax) * rayLen;
                const qMaxY = pMax.y + ((pMax.y - ly) / lMax) * rayLen;

                targetCtx.beginPath();
                targetCtx.rect(oMinX, oMinY, oW, oH);
                targetCtx.moveTo(pMin.x, pMin.y);
                targetCtx.lineTo(qMinX, qMinY);
                targetCtx.lineTo(qMaxX, qMaxY);
                targetCtx.lineTo(pMax.x, pMax.y);
                for (
                    let k = (maxIdx + step) & 3;
                    k !== minIdx;
                    k = (k + step) & 3
                ) {
                    targetCtx.lineTo(c[k].x, c[k].y);
                }
                targetCtx.closePath();
                targetCtx.clip("evenodd");
            }

            const r = occ.worldRoofCorners;
            targetCtx.beginPath();
            targetCtx.rect(oMinX, oMinY, oW, oH);
            targetCtx.moveTo(r[0].x, r[0].y);
            targetCtx.lineTo(r[1].x, r[1].y);
            targetCtx.lineTo(r[2].x, r[2].y);
            targetCtx.lineTo(r[3].x, r[3].y);
            targetCtx.closePath();
            targetCtx.clip("evenodd");
        }
    }

    _traceOccluderScreenPolys(ctx, occ) {
        ctx.beginPath();
        const polys = occ.screenPolys;
        for (let i = 0; i < polys.length; i++) {
            const poly = polys[i];
            ctx.moveTo(poly[0].x, poly[0].y);
            for (let k = 1; k < poly.length; k++) {
                ctx.lineTo(poly[k].x, poly[k].y);
            }
            ctx.closePath();
        }
    }

    _pointInPoly(px, py, poly) {
        let inside = false;
        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
            const xi = poly[i].x,
                yi = poly[i].y;
            const xj = poly[j].x,
                yj = poly[j].y;
            if (
                yi > py !== yj > py &&
                px < ((xj - xi) * (py - yi)) / (yj - yi || 1e-12) + xi
            ) {
                inside = !inside;
            }
        }
        return inside;
    }

    _isFaceOccluded(F) {
        const px = F.cssX;
        const py = F.cssY;
        for (let i = 0; i < this.occluderCount; i++) {
            const occ = this.occludersPool[i];
            if (occ.depth <= F.depth + 0.05) continue;
            if (occ.ownerId !== null && occ.ownerId === F.ownerId) continue;
            if (F.z > occ.zTop + 0.5) continue;
            if (
                px < occ.minCssX ||
                px > occ.maxCssX ||
                py < occ.minCssY ||
                py > occ.maxCssY
            ) {
                continue;
            }
            const polys = occ.screenPolys;
            for (let k = 0; k < polys.length; k++) {
                if (this._pointInPoly(px, py, polys[k])) return true;
            }
        }
        return false;
    }

    renderLightingOverlay(ctx, width, height) {
        const hasDarkness = this.ambientAlpha > 0.005;
        if (!hasDarkness && this.lightCount === 0 && this.faceCount === 0) {
            return;
        }

        const lW = Math.max(1, Math.floor(width * this.resScale));
        const lH = Math.max(1, Math.floor(height * this.resScale));
        if (this.lightCanvas.width !== lW || this.lightCanvas.height !== lH) {
            this.lightCanvas.width = lW;
            this.lightCanvas.height = lH;
        }
        if (this.bloomCanvas.width !== lW || this.bloomCanvas.height !== lH) {
            this.bloomCanvas.width = lW;
            this.bloomCanvas.height = lH;
        }

        const lctx = this.lctx;
        const bctx = this.bctx;
        const kMap = this.resScale / this.dpr;
        const nightBloom = Math.max(this.nightFactor, this.ambientAlpha * 0.9);

        const queue = this._drawQueue;
        queue.length = 0;
        for (let i = 0; i < this.lightCount; i++) {
            const L = this.lightsPool[i];
            queue.push({ kind: 0, depth: L.depth, item: L });
        }
        if (hasDarkness) {
            for (let i = 0; i < this.faceCount; i++) {
                const F = this.facesPool[i];
                queue.push({ kind: 1, depth: F.depth, item: F });
            }
        }
        for (let i = 0; i < this.occluderCount; i++) {
            const occ = this.occludersPool[i];
            queue.push({ kind: 2, depth: occ.depth, item: occ });
        }

        queue.sort((a, b) => a.depth - b.depth || b.kind - a.kind);

        if (hasDarkness) {
            lctx.save();
            lctx.setTransform(1, 0, 0, 1, 0, 0);
            lctx.globalCompositeOperation = "source-over";
            lctx.globalAlpha = 1.0;
            lctx.clearRect(0, 0, lW, lH);
            lctx.fillStyle = this.ambientCss;
            lctx.fillRect(0, 0, lW, lH);
        }

        bctx.save();
        bctx.setTransform(1, 0, 0, 1, 0, 0);
        bctx.globalCompositeOperation = "source-over";
        bctx.globalAlpha = 1.0;
        bctx.clearRect(0, 0, lW, lH);

        let litMinX = Infinity,
            litMaxX = -Infinity,
            litMinY = Infinity,
            litMaxY = -Infinity;
        let drawnLightsCount = 0;

        for (let qi = 0; qi < queue.length; qi++) {
            const entry = queue[qi];

            if (entry.kind === 0) {
                const L = entry.item;
                const bloomAlpha = L.alwaysOn
                    ? Math.max(0.42, nightBloom)
                    : nightBloom;
                const drawCutout = hasDarkness && L.cutout > 0.01;
                const drawBloom = bloomAlpha > 0.02 && L.bloom > 0.01;
                if (!drawCutout && !drawBloom) continue;

                this._collectNearbyShadowOccluders(L, this._nearbyOccs);
                const hasClips = this._nearbyOccs.length > 0;

                if (drawCutout) {
                    const alphaSprite = this._getAlphaSprite(L.format, L.spread);
                    lctx.save();
                    if (hasClips) {
                        this._applyShadowAndRoofClip(lctx, L, this._nearbyOccs, kMap);
                    }
                    lctx.globalCompositeOperation = "destination-out";
                    lctx.globalAlpha = Math.min(1, L.lightLevel * L.cutout);
                    this._drawLightSprite(lctx, alphaSprite, L, kMap);
                    lctx.restore();
                }

                if (drawBloom) {
                    const tinted = this._getTintedSprite(L.format, L.spread, L.color);
                    bctx.save();
                    if (hasClips) {
                        this._applyShadowAndRoofClip(bctx, L, this._nearbyOccs, kMap);
                    }
                    bctx.globalCompositeOperation = "lighter";
                    bctx.globalAlpha = Math.min(
                        0.85,
                        L.lightLevel * L.bloom * bloomAlpha,
                    );
                    this._drawLightSprite(bctx, tinted, L, kMap);
                    bctx.restore();
                }

                if (L.cssMinX < litMinX) litMinX = L.cssMinX;
                if (L.cssMaxX > litMaxX) litMaxX = L.cssMaxX;
                if (L.cssMinY < litMinY) litMinY = L.cssMinY;
                if (L.cssMaxY > litMaxY) litMaxY = L.cssMaxY;
                drawnLightsCount++;
            } else if (entry.kind === 1) {
                const F = entry.item;
                lctx.save();
                lctx.globalCompositeOperation = "destination-out";
                lctx.setTransform(
                    F.ma * kMap,
                    F.mb * kMap,
                    F.mc * kMap,
                    F.md * kMap,
                    F.me * kMap,
                    F.mf * kMap,
                );
                this._drawFaceGeometry(
                    lctx,
                    F.shape,
                    F.x,
                    F.y,
                    F.w,
                    F.h,
                    F.r,
                    F.radius,
                    F.points,
                    "#ffffff",
                    F.lightLevel,
                );
                lctx.restore();

                if (F.cssMinX < litMinX) litMinX = F.cssMinX;
                if (F.cssMaxX > litMaxX) litMaxX = F.cssMaxX;
                if (F.cssMinY < litMinY) litMinY = F.cssMinY;
                if (F.cssMaxY > litMaxY) litMaxY = F.cssMaxY;
                drawnLightsCount++;
            } else {
                if (drawnLightsCount === 0) continue;
                const occ = entry.item;

                if (
                    occ.maxCssX < litMinX ||
                    occ.minCssX > litMaxX ||
                    occ.maxCssY < litMinY ||
                    occ.minCssY > litMaxY
                ) {
                    continue;
                }

                let overlapsAnyLight = false;
                for (let li = 0; li < qi; li++) {
                    const prev = queue[li];
                    if (prev.kind === 2) continue;
                    const pItem = prev.item;
                    if (pItem.ownerId !== null && pItem.ownerId === occ.ownerId) {
                        continue;
                    }
                    if (pItem.z > occ.zTop + 0.5) continue;
                    if (
                        pItem.cssMaxX >= occ.minCssX &&
                        pItem.cssMinX <= occ.maxCssX &&
                        pItem.cssMaxY >= occ.minCssY &&
                        pItem.cssMinY <= occ.maxCssY
                    ) {
                        overlapsAnyLight = true;
                        break;
                    }
                }
                if (!overlapsAnyLight) continue;

                if (hasDarkness) {
                    lctx.save();
                    lctx.setTransform(this.resScale, 0, 0, this.resScale, 0, 0);
                    this._traceOccluderScreenPolys(lctx, occ);
                    lctx.clip();
                    const cw = occ.maxCssX - occ.minCssX + 4;
                    const ch = occ.maxCssY - occ.minCssY + 4;
                    lctx.clearRect(occ.minCssX - 2, occ.minCssY - 2, cw, ch);
                    lctx.globalCompositeOperation = "source-over";
                    lctx.globalAlpha = 1.0;
                    lctx.fillStyle = this.ambientCss;
                    lctx.fillRect(occ.minCssX - 2, occ.minCssY - 2, cw, ch);
                    lctx.restore();
                }

                bctx.save();
                bctx.setTransform(this.resScale, 0, 0, this.resScale, 0, 0);
                this._traceOccluderScreenPolys(bctx, occ);
                bctx.globalCompositeOperation = "destination-out";
                bctx.globalAlpha = 1.0;
                bctx.fillStyle = "#ffffff";
                bctx.fill();
                bctx.restore();
            }
        }

        if (hasDarkness) lctx.restore();
        bctx.restore();

        ctx.save();
        if (hasDarkness) {
            ctx.imageSmoothingEnabled = true;
            ctx.drawImage(this.lightCanvas, 0, 0, width, height);
        }

        if (drawnLightsCount > 0) {
            ctx.globalCompositeOperation = "lighter";
            ctx.globalAlpha = 1.0;
            ctx.imageSmoothingEnabled = true;
            ctx.drawImage(this.bloomCanvas, 0, 0, width, height);
        }

        if (this.faceCount > 0 && hasDarkness) {
            ctx.globalCompositeOperation = "source-over";
            for (let i = 0; i < this.faceCount; i++) {
                const F = this.facesPool[i];
                if (!F.emissive) continue;
                if (this._isFaceOccluded(F)) continue;
                ctx.setTransform(F.ma, F.mb, F.mc, F.md, F.me, F.mf);
                this._drawFaceGeometry(
                    ctx,
                    F.shape,
                    F.x,
                    F.y,
                    F.w,
                    F.h,
                    F.r,
                    F.radius,
                    F.points,
                    F.color,
                    F.lightLevel,
                );
            }
        }

        ctx.restore();
    }
}

Environment.active = null;

export function light(lightLevel, color, format, angle, distance, opts) {
    if (Environment.active) {
        Environment.active.light(
            lightLevel,
            color,
            format,
            angle,
            distance,
            opts,
        );
    }
}

export function lightFace(lightLevel, color, opts) {
    if (Environment.active) {
        Environment.active.lightFace(lightLevel, color, opts);
    }
}
