
import { METRIC, LANE_K } from "../core/global_constants.js";
import { SeededRNG } from "../core/math_utils.js";
import { ROAD_IDENTITY } from "../core/world_defs.js";

export class TextureGenerator {
    static createGrassPattern(ctx) {
        const tile = document.createElement("canvas");
        tile.width = 256;
        tile.height = 256;
        const tctx = tile.getContext("2d");

        tctx.fillStyle = "#2d5228";
        tctx.fillRect(0, 0, 256, 256);

        const rng = new SeededRNG("GRASS-TEXTURE-BASE");
        for (let i = 0; i < 2200; i++) {
            const x = rng.next() * 256;
            const y = rng.next() * 256;
            const w = 1 + rng.next() * 2.5;
            const h = 2 + rng.next() * 4;
            const shade = rng.next();
            if (shade < 0.35) tctx.fillStyle = "rgba(28, 56, 24, 0.38)";
            else if (shade < 0.72) tctx.fillStyle = "rgba(56, 98, 46, 0.32)";
            else tctx.fillStyle = "rgba(74, 122, 58, 0.22)";
            tctx.fillRect(x, y, w, h);
        }

        const pattern = ctx.createPattern(tile, "repeat");
        if (pattern && typeof DOMMatrix !== "undefined") {
            const gPx = 0.05 * METRIC.PRESERVE_PX_RATIO;
            pattern.setTransform(new DOMMatrix().scale(gPx, gPx));
        }
        return pattern;
    }

    static createGrassGridPattern(ctx) {
        const tile = document.createElement("canvas");
        tile.width = 200;
        tile.height = 200;
        const tctx = tile.getContext("2d");
        tctx.fillStyle = "rgba(22, 46, 20, 0.10)";
        tctx.fillRect(0, 0, 100, 100);
        tctx.fillRect(100, 100, 100, 100);

        const pattern = ctx.createPattern(tile, "repeat");
        if (pattern && typeof DOMMatrix !== "undefined") {
            pattern.setTransform(new DOMMatrix().scale(0.5, 0.5));
        }
        return pattern;
    }

    static createAsphaltPattern(ctx) {
        const tile = document.createElement("canvas");
        tile.width = 256;
        tile.height = 256;
        const tctx = tile.getContext("2d");

        tctx.fillStyle = "#262930";
        tctx.fillRect(0, 0, 256, 256);

        const rng = new SeededRNG("ASPHALT-AGGREGATE-BASE");
        for (let i = 0; i < 3800; i++) {
            const x = rng.next() * 256;
            const y = rng.next() * 256;
            const sz = 1 + rng.next() * 1.4;
            const v = rng.next();
            if (v < 0.45) tctx.fillStyle = "rgba(14, 16, 20, 0.42)";
            else if (v < 0.85) tctx.fillStyle = "rgba(62, 67, 77, 0.34)";
            else tctx.fillStyle = "rgba(95, 102, 114, 0.22)";
            tctx.fillRect(x, y, sz, sz);
        }

        const pattern = ctx.createPattern(tile, "repeat");
        if (pattern && typeof DOMMatrix !== "undefined") {
            const aPx = 0.025 * METRIC.PRESERVE_PX_RATIO;
            pattern.setTransform(new DOMMatrix().scale(aPx, aPx));
        }
        return pattern;
    }
}

export const SIGN_FACE_RECIPE = [
    {
        t: "streak",
        n: 150,
        len: [30, 110],
        w: [1, 2],
        c: ["rgba(255,255,255,0.07)", "rgba(0,0,0,0.10)"],
    },
    {
        t: "speck",
        n: 500,
        s: [1, 2],
        c: [
            ["rgba(0,0,0,0.12)", 0.5],
            ["rgba(255,255,255,0.08)", 0.5],
        ],
    },
    { t: "hole", n: 6, s: [1, 2] },
];

export const MATERIAL_DEFS = {
    pavement: {
        asphalt: {
            base: "#262930",
            px: 0.025,
            minZoom: 0.05,
            recipe: [
                {
                    t: "blot",
                    n: 18,
                    r: [12, 40],
                    c: ["rgba(8,10,14,0.10)", "rgba(80,86,98,0.06)"],
                },
                {
                    t: "speck",
                    n: 3800,
                    s: [1, 2.4],
                    c: [
                        ["rgba(14,16,20,0.42)", 0.45],
                        ["rgba(62,67,77,0.34)", 0.4],
                        ["rgba(95,102,114,0.22)", 0.15],
                    ],
                },
                { t: "crack", n: 3, c: "rgba(8,9,12,0.5)" },
            ],
        },
        asphaltExpressway: {
            base: "#363d49",
            flat: "#363d49",
            px: 0.025,
            minZoom: 0.05,
            recipe: [
                {
                    t: "blot",
                    n: 16,
                    r: [12, 38],
                    c: ["rgba(20,24,32,0.08)", "rgba(120,130,148,0.08)"],
                },
                {
                    t: "speck",
                    n: 3600,
                    s: [1, 2.4],
                    c: [
                        ["rgba(28,33,42,0.34)", 0.4],
                        ["rgba(92,102,118,0.34)", 0.4],
                        ["rgba(140,150,166,0.24)", 0.2],
                    ],
                },
                { t: "crack", n: 2, c: "rgba(18,21,28,0.40)" },
            ],
        },
        asphaltBike: {
            base: "#8e2d2c",
            flat: "#8e2d2c",
            px: 0.02,
            minZoom: 0.05,
            recipe: [
                {
                    t: "blot",
                    n: 14,
                    r: [14, 38],
                    c: ["rgba(68,14,14,0.14)", "rgba(185,78,72,0.10)"],
                },
                {
                    t: "speck",
                    n: 3200,
                    s: [1, 2.2],
                    c: [
                        ["rgba(72,18,18,0.36)", 0.42],
                        ["rgba(165,58,54,0.34)", 0.4],
                        ["rgba(215,110,104,0.20)", 0.18],
                    ],
                },
                { t: "crack", n: 2, c: "rgba(48,12,12,0.35)" },
            ],
        },
        asphaltGrain: {
            base: "transparent",
            flat: "rgba(0,0,0,0)",
            px: 0.025,
            minZoom: 0.05,
            recipe: [
                {
                    t: "blot",
                    n: 16,
                    r: [12, 38],
                    c: ["rgba(8,10,14,0.09)", "rgba(95,104,120,0.06)"],
                },
                {
                    t: "speck",
                    n: 3400,
                    s: [1, 2.3],
                    c: [
                        ["rgba(12,14,18,0.38)", 0.45],
                        ["rgba(72,78,90,0.28)", 0.35],
                        ["rgba(118,126,140,0.18)", 0.2],
                    ],
                },
                { t: "crack", n: 2, c: "rgba(10,12,16,0.40)" },
            ],
        },
        gravel: {
            base: "#475569",
            px: 0.02,
            minZoom: 0.05,
            recipe: [
                {
                    t: "speck",
                    n: 2600,
                    s: [1.5, 3.6],
                    c: [
                        ["rgba(30,41,59,0.45)", 0.35],
                        ["rgba(100,116,139,0.45)", 0.35],
                        ["rgba(148,163,184,0.30)", 0.2],
                        ["rgba(203,213,225,0.18)", 0.1],
                    ],
                },
            ],
        },
        rubber: {
            base: "rgba(14,16,20,0.18)",
            flat: "rgba(15,17,21,0.22)",
            px: 0.02,
            minZoom: 0.08,
            recipe: [
                {
                    t: "speck",
                    n: 1400,
                    s: [1, 2],
                    c: [
                        ["rgba(0,0,0,0.22)", 0.6],
                        ["rgba(110,116,126,0.10)", 0.4],
                    ],
                },
            ],
        },
    },
    concrete: {
        concreteCurb: {
            base: "#bcc6d4",
            flat: "#bcc6d4",
            px: 0.012,
            minZoom: 0.08,
            recipe: [
                {
                    t: "blot",
                    n: 14,
                    r: [16, 50],
                    c: ["rgba(255,255,255,0.09)", "rgba(51,65,85,0.08)"],
                },
                {
                    t: "speck",
                    n: 2200,
                    s: [1, 2.2],
                    c: [
                        ["rgba(71,85,105,0.30)", 0.4],
                        ["rgba(241,245,249,0.28)", 0.4],
                        ["rgba(30,41,59,0.24)", 0.2],
                    ],
                },
                { t: "crack", n: 2, c: "rgba(51,65,85,0.40)" },
            ],
        },
        sidewalkTile: {
            base: "#9aa5b4",
            flat: "#9aa5b4",
            px: 0.0175,
            minZoom: 0.06,
            recipe: [
                {
                    t: "blot",
                    n: 16,
                    r: [18, 48],
                    c: ["rgba(255,255,255,0.07)", "rgba(51,65,85,0.08)"],
                },
                {
                    t: "speck",
                    n: 1900,
                    s: [1, 2.0],
                    c: [
                        ["rgba(71,85,105,0.28)", 0.45],
                        ["rgba(226,232,240,0.26)", 0.35],
                        ["rgba(30,41,59,0.22)", 0.2],
                    ],
                },
                {
                    t: "grid",
                    step: 64,
                    w: 2.0,
                    c: "rgba(51,65,85,0.42)",
                    hi: "rgba(241,245,249,0.22)",
                },
            ],
        },
    },
    vegetation: {
        turf: {
            base: "#274923",
            px: 0.015,
            minZoom: 0.08,
            recipe: [
                {
                    t: "speck",
                    n: 1800,
                    s: [1, 2.6],
                    c: [
                        ["rgba(18,40,16,0.45)", 0.35],
                        ["rgba(52,92,42,0.40)", 0.4],
                        ["rgba(84,132,66,0.28)", 0.25],
                    ],
                },
            ],
        },
    },
    metal: {
        galvanized: {
            base: "#cbd5e1",
            px: 0.008,
            minZoom: 0.1,
            recipe: [
                {
                    t: "streak",
                    n: 260,
                    len: [20, 90],
                    w: [1, 2],
                    c: ["rgba(255,255,255,0.35)", "rgba(100,116,139,0.28)"],
                },
                {
                    t: "speck",
                    n: 90,
                    s: [1, 2.2],
                    c: [["rgba(120,80,50,0.22)", 1]],
                },
            ],
        },
        steelDark: {
            base: "#64748b",
            px: 0.008,
            minZoom: 0.1,
            recipe: [
                {
                    t: "streak",
                    n: 200,
                    len: [20, 80],
                    w: [1, 2],
                    c: ["rgba(203,213,225,0.25)", "rgba(15,23,42,0.30)"],
                },
                {
                    t: "speck",
                    n: 70,
                    s: [1, 2],
                    c: [["rgba(110,70,40,0.25)", 1]],
                },
            ],
        },
        panelAlu: {
            base: "#e2e8f0",
            px: 0.008,
            minZoom: 0.1,
            recipe: [
                {
                    t: "streak",
                    n: 200,
                    len: [30, 110],
                    w: [1, 1.6],
                    c: ["rgba(255,255,255,0.45)", "rgba(100,116,139,0.20)"],
                },
                {
                    t: "speck",
                    n: 60,
                    s: [1, 2],
                    c: [["rgba(71,85,105,0.22)", 1]],
                },
            ],
        },
    },
    paint: {
        paintWhite: {
            base: "#f1f5f9",
            px: 0.012,
            minZoom: 0.28,
            recipe: [
                {
                    t: "speck",
                    n: 900,
                    s: [1, 2.6],
                    c: [["rgba(148,155,168,0.30)", 1]],
                },
                { t: "hole", n: 110, s: [1, 3.2] },
            ],
        },
        paintWhiteSoft: {
            inherit: "paintWhite",
            alpha: 0.88,
            flat: "rgba(248,250,252,0.88)",
        },
        paintWhiteFaint: {
            inherit: "paintWhite",
            alpha: 0.45,
            flat: "rgba(248,250,252,0.45)",
        },
        paintYellow: {
            base: "#f59e0b",
            px: 0.012,
            minZoom: 0.28,
            recipe: [
                {
                    t: "speck",
                    n: 900,
                    s: [1, 2.6],
                    c: [["rgba(120,70,5,0.30)", 1]],
                },
                { t: "hole", n: 110, s: [1, 3.2] },
            ],
        },
        paintYellowSoft: {
            inherit: "paintYellow",
            alpha: 0.8,
            flat: "rgba(245,158,11,0.8)",
        },
        paintExpressway: {
            base: "#5eead4",
            flat: "#a7efd0",
            px: 0.012,
            minZoom: 0.28,
            recipe: [
                {
                    t: "speck",
                    n: 900,
                    s: [1, 2.6],
                    c: [
                        ["rgba(148,155,168,0.28)", 0.7],
                        ["rgba(255,255,255,0.32)", 0.3],
                    ],
                },
                { t: "hole", n: 90, s: [1, 3.0] },
            ],
        },
    },
    signFace: {
        signGreen: {
            base: "#047857",
            px: 0.008,
            minZoom: 0.1,
            recipe: SIGN_FACE_RECIPE,
        },
        signBlue: {
            base: "#1d4ed8",
            px: 0.008,
            minZoom: 0.1,
            recipe: SIGN_FACE_RECIPE,
        },
        signAmber: {
            base: "#b45309",
            px: 0.008,
            minZoom: 0.1,
            recipe: SIGN_FACE_RECIPE,
        },
        signExpress: {
            base: ROAD_IDENTITY.EXPRESSWAY.sign,
            px: 0.008,
            minZoom: 0.1,
            recipe: SIGN_FACE_RECIPE,
        },
    },
};

export const LEGACY_PAINT_MAP = {
    "#475569": "gravel",
    "#94a3b8": "concreteCurb",
    "#274923": "turf",
    "#cbd5e1": "galvanized",
    "#64748b": "steelDark",
    "#f59e0b": "paintYellow",
    "#f1f5f9": "paintWhite",
    "#ffffff": "paintWhite",
    "rgba(248, 250, 252, 0.88)": "paintWhiteSoft",
    "rgba(248, 250, 252, 0.85)": "paintWhiteSoft",
    "rgba(248, 250, 252, 0.45)": "paintWhiteFaint",
    "rgba(245, 158, 11, 0.85)": "paintYellowSoft",
    "rgba(245, 158, 11, 0.75)": "paintYellowSoft",
    "rgba(15, 17, 21, 0.22)": "rubber",
};

export const SPRITE_DEFS = {
    signs: {
        kmMarker: {
            painter: "panel",
            w: 4.2,
            h: 2.2,
            legH: 1.5,
            postX: [0],
            postW: 0.34,
            face: "signGreen",
            flat: "#047857",
            font: 1.05,
            family: "JetBrains Mono, monospace",
            mount: "single",
        },
        junctionSecondary: {
            painter: "panel",
            w: 8.6,
            h: 2.4,
            legH: 1.7,
            postX: [-3, 3],
            postW: 0.34,
            face: "signBlue",
            flat: "#1d4ed8",
            font: 1.0,
            family: "Inter, sans-serif",
            mount: "dual",
        },
        junctionTertiary: {
            painter: "panel",
            w: 8.6,
            h: 2.4,
            legH: 1.7,
            postX: [-3, 3],
            postW: 0.34,
            face: "signAmber",
            flat: "#b45309",
            font: 1.0,
            family: "Inter, sans-serif",
            mount: "dual",
        },
        expressway: {
            painter: "panel",
            w: 9.6,
            h: 2.6,
            legH: 1.9,
            postX: [-3.4, 3.4],
            postW: 0.38,
            face: "signExpress",
            flat: ROAD_IDENTITY.EXPRESSWAY.sign,
            font: 1.05,
            family: "Inter, sans-serif",
            mount: "dualBraced",
        },
    },
    barriers: {
        guardPost: { painter: "post", w: 0.16, h: 0.52 },
        guardRail: { painter: "rail", w: 0.14 },
    },
};

export const SPRITE_PAINTERS = {
    signs: {
        panel(g, d, o) {
            const c = g.ctx,
                W = d.w,
                H = d.h,
                L = d.legH,
                out = o.outward;
            const rect = (x0, u0, x1, u1) => {
                const a = u0 * out,
                    b = u1 * out;
                return [x0, Math.min(a, b), x1 - x0, Math.abs(b - a)];
            };
            const uTop = -(L + H),
                uBot = -L;
            c.save();
            c.translate(o.x, o.y);
            c.rotate(o.rot);

            if (g.lod === 0) {
                c.fillStyle = d.flat;
                c.fillRect(...rect(-W / 2, uTop, W / 2, uBot));
                c.fillStyle = "#64748b";
                for (const px of d.postX)
                    c.fillRect(...rect(px - d.postW / 2, uBot, px + d.postW / 2, 0));
                c.restore();
                return;
            }

            const cs = Math.cos(o.rot),
                sn = Math.sin(o.rot);
            c.save();
            c.translate(0.5 * cs + 0.6 * sn, -0.5 * sn + 0.6 * cs);
            c.fillStyle = "rgba(0,0,0,0.26)";
            c.fillRect(...rect(-W / 2, uTop, W / 2, uBot));
            for (const px of d.postX)
                c.fillRect(...rect(px - d.postW / 2, uBot, px + d.postW / 2, 0));
            c.restore();

            for (const px of d.postX) {
                const r = rect(
                    px - d.postW / 2,
                    uBot - H * 0.5,
                    px + d.postW / 2,
                    0,
                );
                c.fillStyle = g.mat("galvanized");
                c.fillRect(...r);
                if (g.lod > 1) {
                    const gr = c.createLinearGradient(r[0], 0, r[0] + r[2], 0);
                    gr.addColorStop(0, "rgba(255,255,255,0.35)");
                    gr.addColorStop(0.5, "rgba(255,255,255,0)");
                    gr.addColorStop(1, "rgba(0,0,0,0.35)");
                    c.fillStyle = gr;
                    c.fillRect(...r);
                    c.fillStyle = g.mat("steelDark");
                    c.fillRect(...rect(px - 0.38, -0.12, px + 0.38, 0.12));
                    c.fillStyle = "#e2e8f0";
                    for (const bx of [-0.27, 0.27]) {
                        c.beginPath();
                        c.arc(px + bx, 0, 0.05, 0, 6.283);
                        c.fill();
                    }
                }
            }

            if (g.lod > 1 && d.mount === "dualBraced") {
                const u = -L * 0.5;
                c.fillStyle = g.mat("galvanized");
                c.fillRect(
                    ...rect(
                        d.postX[0],
                        u - 0.08,
                        d.postX[d.postX.length - 1],
                        u + 0.08,
                    ),
                );
            }

            const p = rect(-W / 2, uTop, W / 2, uBot);
            c.fillStyle = g.mat("panelAlu");
            c.beginPath();
            c.roundRect(...p, 0.18);
            c.fill();
            const f = rect(
                -W / 2 + 0.14,
                uTop + 0.14,
                W / 2 - 0.14,
                uBot - 0.14,
            );
            c.fillStyle = g.mat(d.face);
            c.beginPath();
            c.roundRect(...f, 0.1);
            c.fill();
            const rm = rect(
                -W / 2 + 0.26,
                uTop + 0.26,
                W / 2 - 0.26,
                uBot - 0.26,
            );
            c.strokeStyle = g.mat("paintWhite");
            c.lineWidth = 0.09;
            c.beginPath();
            c.roundRect(...rm, 0.06);
            c.stroke();

            if (g.lod > 1) {
                c.save();
                c.beginPath();
                c.roundRect(...p, 0.18);
                c.clip();
                const sh = c.createLinearGradient(
                    p[0],
                    p[1],
                    p[0] + p[2],
                    p[1] + p[3],
                );
                sh.addColorStop(0, "rgba(255,255,255,0.20)");
                sh.addColorStop(0.45, "rgba(255,255,255,0)");
                sh.addColorStop(1, "rgba(0,0,0,0.20)");
                c.fillStyle = sh;
                c.fillRect(...p);

                const rng = new SeededRNG("SIGN-WEAR-" + (o.seed || 0));
                c.lineWidth = 0.03;
                for (let i = 0; i < 5; i++) {
                    const sx = p[0] + rng.next() * p[2],
                        sy = p[1] + rng.next() * p[3];
                    c.strokeStyle =
                        i % 2 ? "rgba(255,255,255,0.16)" : "rgba(0,0,0,0.16)";
                    c.beginPath();
                    c.moveTo(sx, sy);
                    c.lineTo(
                        sx + (rng.next() - 0.5) * 0.9,
                        sy + (rng.next() - 0.5) * 0.3,
                    );
                    c.stroke();
                }
                c.restore();

                for (const bx of [-W / 2 + 0.2, W / 2 - 0.2]) {
                    for (const bu of [uTop + 0.2, uBot - 0.2]) {
                        c.fillStyle = "#e2e8f0";
                        c.strokeStyle = "rgba(51,65,85,0.8)";
                        c.lineWidth = 0.02;
                        c.beginPath();
                        c.arc(bx, bu * out, 0.055, 0, 6.283);
                        c.fill();
                        c.stroke();
                    }
                }
            }

            if (o.label && W * o.scale >= 40) {
                c.fillStyle = g.mat("paintWhite");
                c.font = `bold ${d.font}px ${d.family}`;
                c.textAlign = "center";
                c.textBaseline = "middle";
                c.fillText(o.label, 0, ((uTop + uBot) / 2) * out + 0.04);
            }
            c.restore();
        },
    },
    barriers: {
        post(g, d, o) {
            const c = g.ctx,
                w = d.w * LANE_K,
                h = d.h * LANE_K;
            c.fillStyle = g.mat("steelDark");
            c.fillRect(o.x - w / 2, o.y - h / 2, w, h);
            if (g.lod > 0) {
                c.fillStyle = "rgba(255,255,255,0.28)";
                c.fillRect(o.x - w / 2, o.y - h / 2, w * 0.35, h);
            }
        },
        rail(g, d, o) {
            const c = g.ctx,
                w = d.w * LANE_K;
            c.strokeStyle = g.mat("galvanized");
            c.lineWidth = w;
            c.beginPath();
            c.moveTo(o.x1, o.y);
            c.lineTo(o.x2, o.y);
            c.stroke();
            c.strokeStyle = "rgba(255,255,255,0.38)";
            c.lineWidth = w * 0.22;
            c.beginPath();
            c.moveTo(o.x1, o.y - w * 0.2);
            c.lineTo(o.x2, o.y - w * 0.2);
            c.stroke();
        },
    },
};

export const SPRITES_LIGHTING = {
    POLE_L_STREET: {
        id: "POLE_L_STREET",
        category: "LIGHTING",
        kind: "L_POLE",
        heightM: 7.2,
        baseRadiusM: 0.065,
        armReachM: 1.9,
        bulbColor: "#fef08a",
        lightRadiusM: 18,
        lightPower: 0.78,
        collider: { type: "circle", radius: 0.18 },
    },
    POLE_L_AVENUE: {
        id: "POLE_L_AVENUE",
        category: "LIGHTING",
        kind: "L_POLE",
        heightM: 9.0,
        baseRadiusM: 0.075,
        armReachM: 2.5,
        bulbColor: "#fef9c3",
        lightRadiusM: 25,
        lightPower: 0.92,
        collider: { type: "circle", radius: 0.2 },
    },
    POLE_T_MEDIAN: {
        id: "POLE_T_MEDIAN",
        category: "LIGHTING",
        kind: "T_POLE",
        heightM: 9.8,
        baseRadiusM: 0.085,
        armReachM: 2.2,
        bulbColor: "#fef9c3",
        lightRadiusM: 29,
        lightPower: 1.0,
        collider: { type: "circle", radius: 0.22 },
    },
    POLE_T_HIGHWAY: {
        id: "POLE_T_HIGHWAY",
        category: "LIGHTING",
        kind: "T_POLE",
        heightM: 11.2,
        baseRadiusM: 0.095,
        armReachM: 2.5,
        bulbColor: "#fffbeb",
        lightRadiusM: 34,
        lightPower: 1.05,
        collider: { type: "circle", radius: 0.24 },
    },
};

export const SPRITES_SIGNALS = {
    SIGNAL_L_STREET: {
        id: "SIGNAL_L_STREET",
        category: "SIGNAL",
        kind: "SIGNAL_L",
        heightM: 5.5,
        headHeightM: 5.05,
        baseRadiusM: 0.075,
        armReachM: 3.5,
        boxDepthM: 0.28,
        boxWidthM: 0.32,
        boxHeightM: 0.96,
        visorLenM: 0.16,
        collider: { type: "circle", radius: 0.2 },
    },
    SIGNAL_L_AVENUE: {
        id: "SIGNAL_L_AVENUE",
        category: "SIGNAL",
        kind: "SIGNAL_L_MULTI",
        heightM: 6.2,
        headHeightM: 5.3,
        baseRadiusM: 0.095,
        armReachM: 7.0,
        boxDepthM: 0.3,
        boxWidthM: 0.34,
        boxHeightM: 1.04,
        visorLenM: 0.18,
        collider: { type: "circle", radius: 0.24 },
    },
    SIGNAL_ARCH_MEDIAN: {
        id: "SIGNAL_ARCH_MEDIAN",
        category: "SIGNAL",
        kind: "SIGNAL_ARCH",
        pillarHeightM: 5.5,
        apexHeightM: 6.8,
        headHeightM: 5.3,
        baseRadiusM: 0.105,
        boxDepthM: 0.32,
        boxWidthM: 0.36,
        boxHeightM: 1.08,
        visorLenM: 0.18,
        collider: { type: "dualCircle", radius: 0.26 },
    },
    SIGNAL_ARCH_FULL: {
        id: "SIGNAL_ARCH_FULL",
        category: "SIGNAL",
        kind: "SIGNAL_ARCH",
        pillarHeightM: 5.6,
        apexHeightM: 7.2,
        headHeightM: 5.4,
        baseRadiusM: 0.115,
        boxDepthM: 0.32,
        boxWidthM: 0.36,
        boxHeightM: 1.08,
        visorLenM: 0.18,
        collider: { type: "dualCircle", radius: 0.28 },
    },
    SIGNAL_COLUMN_PED: {
        id: "SIGNAL_COLUMN_PED",
        category: "SIGNAL",
        kind: "SIGNAL_PED",
        heightM: 2.35,
        headHeightM: 2.1,
        baseRadiusM: 0.055,
        armReachM: 0,
        boxDepthM: 0.2,
        boxWidthM: 0.24,
        boxHeightM: 0.52,
        visorLenM: 0.1,
        collider: { type: "circle", radius: 0.16 },
    },
};

export const SPRITES_DIRECTION_SIGNS = {
    SIGN_ARCH_EXP: {
        id: "SIGN_ARCH_EXP",
        category: "DIRECTION_SIGN",
        kind: "SIGN_ARCH",
        pillarHeightM: 5.9,
        apexHeightM: 7.5,
        boardBottomM: 5.45,
        boardHeightM: 2.0,
        boardWidthM: 6.4,
        baseRadiusM: 0.115,
        bgColor: ROAD_IDENTITY.EXPRESSWAY.sign,
        accentColor: "#5eead4",
        collider: { type: "dualCircle", radius: 0.26 },
    },
    SIGN_ARCH_AVE: {
        id: "SIGN_ARCH_AVE",
        category: "DIRECTION_SIGN",
        kind: "SIGN_ARCH",
        pillarHeightM: 5.65,
        apexHeightM: 7.15,
        boardBottomM: 5.3,
        boardHeightM: 1.85,
        boardWidthM: 5.6,
        baseRadiusM: 0.105,
        bgColor: "#047857",
        accentColor: "#93c5fd",
        collider: { type: "dualCircle", radius: 0.24 },
    },
    SIGN_ARCH_HIGHWAY: {
        id: "SIGN_ARCH_HIGHWAY",
        category: "DIRECTION_SIGN",
        kind: "SIGN_ARCH",
        pillarHeightM: 5.9,
        apexHeightM: 7.6,
        boardBottomM: 5.5,
        boardHeightM: 2.05,
        boardWidthM: 6.8,
        baseRadiusM: 0.115,
        bgColor: "#047857",
        accentColor: "#fde047",
        collider: { type: "dualCircle", radius: 0.28 },
    },
    SIGN_CANTILEVER_DIR: {
        id: "SIGN_CANTILEVER_DIR",
        category: "DIRECTION_SIGN",
        kind: "SIGN_CANTILEVER",
        heightM: 6.0,
        boardBottomM: 4.7,
        boardHeightM: 1.65,
        boardWidthM: 4.6,
        armReachM: 4.3,
        baseRadiusM: 0.095,
        bgColor: "#1d4ed8",
        accentColor: "#93c5fd",
        collider: { type: "circle", radius: 0.24 },
    },
    SIGN_POST_DIR: {
        id: "SIGN_POST_DIR",
        category: "DIRECTION_SIGN",
        kind: "SIGN_POST_DIR",
        heightM: 3.3,
        boardBottomM: 1.85,
        boardHeightM: 1.35,
        boardWidthM: 3.4,
        baseRadiusM: 0.065,
        bgColor: "#047857",
        accentColor: "#e2e8f0",
        collider: { type: "circle", radius: 0.18 },
    },
};

export const SPRITES_SUBSTATION = {
    SUB_FENCE_SEG: {
        id: "SUB_FENCE_SEG",
        category: "SUBSTATION",
        kind: "FENCE",
        heightM: 2.2,
        thicknessM: 0.22,
        collider: { type: "segment", radius: 0.28 },
    },
    SUB_POST: {
        id: "SUB_POST",
        category: "SUBSTATION",
        kind: "SUB_POST",
        heightM: 2.45,
        baseRadiusM: 0.16,
        collider: { type: "circle", radius: 0.34 },
    },
    SUB_DANGER_SIGN: {
        id: "SUB_DANGER_SIGN",
        category: "SUBSTATION",
        kind: "WARNING_SIGN",
        heightM: 1.85,
        mountZ: 1.35,
        widthM: 1.1,
        panelH: 0.72,
        label: "PERIGO ALTA TENSÃO",
        collider: null,
    },
    SUB_GATE_PORTAL: {
        id: "SUB_GATE_PORTAL",
        category: "SUBSTATION",
        kind: "GATE",
        heightM: 2.6,
        widthM: 6.0,
        collider: null,
    },
    SUB_TRANSFORMER_UNIT: {
        id: "SUB_TRANSFORMER_UNIT",
        category: "SUBSTATION",
        kind: "TRANSFORMER",
        heightM: 4.2,
        widthM: 5.5,
        depthM: 3.8,
        collider: { type: "rect" },
    },
    SUB_CONTROL_HOUSE: {
        id: "SUB_CONTROL_HOUSE",
        category: "SUBSTATION",
        kind: "CONTROL_HOUSE",
        heightM: 4.1,
        widthM: 9.0,
        depthM: 6.2,
        collider: { type: "rect" },
    },
    SUB_GANTRY_TOWER: {
        id: "SUB_GANTRY_TOWER",
        category: "SUBSTATION",
        kind: "GANTRY_TOWER",
        heightM: 8.5,
        widthM: 10.0,
        depthM: 1.6,
        collider: { type: "rect" },
    },
};

export const SPRITES = {
    ...SPRITES_LIGHTING,
    ...SPRITES_SIGNALS,
    ...SPRITES_DIRECTION_SIGNS,
    ...SPRITES_SUBSTATION,
};

export const STRUCTURES_LIGHTING = {
    STREET_LIGHT_L_BILATERAL: {
        id: "STREET_LIGHT_L_BILATERAL",
        label: "Iluminação Lateral em L",
        spriteId: "POLE_L_STREET",
        spacingM: 36,
        placement: "SIDEWALK_EDGE",
    },
    AVENUE_LIGHT_L_BILATERAL: {
        id: "AVENUE_LIGHT_L_BILATERAL",
        label: "Iluminação de Avenida em L",
        spriteId: "POLE_L_AVENUE",
        spacingM: 38,
        placement: "SIDEWALK_EDGE",
    },
    MEDIAN_LIGHT_T: {
        id: "MEDIAN_LIGHT_T",
        label: "Iluminação Canteiro Central em T",
        spriteId: "POLE_T_MEDIAN",
        spacingM: 40,
        placement: "MEDIAN_CENTER",
    },
    HIGHWAY_LIGHT_T: {
        id: "HIGHWAY_LIGHT_T",
        label: "Iluminação Rodoviária em T",
        spriteId: "POLE_T_HIGHWAY",
        spacingM: 48,
        placement: "MEDIAN_CENTER",
    },
};

export const STRUCTURES_SIGNALS = {
    INTERSECTION_SIGNAL_ASSEMBLY: {
        id: "INTERSECTION_SIGNAL_ASSEMBLY",
        label: "Conjunto Semafórico Neural",
        primarySpriteId: "SIGNAL_L_GANTRY",
        pedestrianSpriteId: "SIGNAL_COLUMN_PED",
        minGreenSec: 6.0,
        yellowSec: 3.0,
        allRedSec: 1.2,
        maxGreenSec: 36.0,
        powerSource: "AUTONOMOUS_SOLAR_UPS",
    },
};

export const STRUCTURES_SUBSTATION = {
    URBAN_SUBSTATION_69KV: {
        id: "URBAN_SUBSTATION_69KV",
        label: "Subestação Distribuidora Urbana 69/13.8 kV",
        minBlockWidthM: 48,
        minBlockDepthM: 44,
        targetCountRange: [12, 16],
        baseCapacityMW: 48,
        perimeterSprites: {
            fence: "SUB_FENCE_SEG",
            post: "SUB_POST",
            warningSign: "SUB_DANGER_SIGN",
            gate: "SUB_GATE_PORTAL",
        },
        interiorSprites: {
            transformer: "SUB_TRANSFORMER_UNIT",
            controlHouse: "SUB_CONTROL_HOUSE",
            gantry: "SUB_GANTRY_TOWER",
        },
    },
};

export const STRUCTURES = {
    ...STRUCTURES_LIGHTING,
    ...STRUCTURES_SIGNALS,
    ...STRUCTURES_SUBSTATION,
};

export class MaterialLibrary {
    constructor(ctx) {
        this.ctx = ctx;
        this.index = {};
        this.cache = new Map();
        for (const block of Object.values(MATERIAL_DEFS))
            Object.assign(this.index, block);
    }

    resolve(key) {
        const d = this.index[key];
        return d && d.inherit ? { ...this.index[d.inherit], ...d } : d;
    }

    get(key, zoom) {
        const k = this.index[key] ? key : LEGACY_PAINT_MAP[key];
        if (!k) return key;
        const def = this.resolve(k);
        const visualZoom = zoom * METRIC.VISUAL_ZOOM_RATIO;
        if (visualZoom <= def.minZoom) return def.flat || def.base;
        let p = this.cache.get(k);
        if (p === undefined) {
            p = this.build(k, def);
            this.cache.set(k, p);
        }
        return p || def.flat || def.base;
    }

    build(key, def) {
        const N = 256;
        let tile = document.createElement("canvas");
        tile.width = tile.height = N;
        const t = tile.getContext("2d");
        const rng = new SeededRNG("MAT-" + key);
        if (def.base && def.base !== "transparent") {
            t.fillStyle = def.base;
            t.fillRect(0, 0, N, N);
        }
        const pick = (list) => {
            const r = rng.next();
            let acc = 0;
            for (const [col, w] of list) {
                acc += w;
                if (r <= acc) return col;
            }
            return list[list.length - 1][0];
        };

        const wrap = (x, y, ext, fn) => {
            const xs = [0],
                ys = [0];
            if (x < ext) xs.push(N);
            if (x > N - ext) xs.push(-N);
            if (y < ext) ys.push(N);
            if (y > N - ext) ys.push(-N);
            for (const ox of xs) for (const oy of ys) fn(x + ox, y + oy);
        };
        const span = (r) => r[0] + rng.next() * (r[1] - r[0]);

        for (const L of def.recipe) {
            for (let i = 0; i < L.n; i++) {
                const x = rng.next() * N,
                    y = rng.next() * N;
                if (L.t === "speck") {
                    const s = span(L.s);
                    t.fillStyle = pick(L.c);
                    wrap(x, y, s, (a, b) => t.fillRect(a, b, s, s));
                } else if (L.t === "blot") {
                    const r = span(L.r);
                    t.fillStyle = L.c[i % L.c.length];
                    wrap(x, y, r, (a, b) => {
                        t.beginPath();
                        t.arc(a, b, r, 0, 6.283);
                        t.fill();
                    });
                } else if (L.t === "streak") {
                    const len = span(L.len),
                        w = span(L.w);
                    t.fillStyle = L.c[i % L.c.length];
                    wrap(x, y, len, (a, b) => t.fillRect(a, b, len, w));
                } else if (L.t === "hole") {
                    const s = span(L.s);
                    t.globalCompositeOperation = "destination-out";
                    t.fillStyle = "rgba(0,0,0,0.85)";
                    wrap(x, y, s, (a, b) => t.fillRect(a, b, s, s));
                    t.globalCompositeOperation = "source-over";
                } else if (L.t === "crack") {
                    t.strokeStyle = L.c;
                    t.lineWidth = 1;
                    t.beginPath();
                    let cx = x,
                        cy = y;
                    t.moveTo(cx, cy);
                    for (let k = 0; k < 7; k++) {
                        cx += (rng.next() - 0.5) * 22;
                        cy += (rng.next() - 0.5) * 22;
                        t.lineTo(cx, cy);
                    }
                    t.stroke();
                } else if (L.t === "grid") {
                    t.strokeStyle = L.c;
                    t.lineWidth = L.w;
                    for (let p = 0; p < N; p += L.step) {
                        t.beginPath();
                        t.moveTo(p, 0);
                        t.lineTo(p, N);
                        t.moveTo(0, p);
                        t.lineTo(N, p);
                        t.stroke();
                    }
                    if (L.hi) {
                        t.strokeStyle = L.hi;
                        t.lineWidth = L.w * 0.55;
                        for (let p = L.w; p < N; p += L.step) {
                            t.beginPath();
                            t.moveTo(p, 0);
                            t.lineTo(p, N);
                            t.moveTo(0, p);
                            t.lineTo(N, p);
                            t.stroke();
                        }
                    }
                }
            }
        }

        if (def.alpha !== undefined && def.alpha < 1) {
            const faded = document.createElement("canvas");
            faded.width = faded.height = N;
            const f = faded.getContext("2d");
            f.globalAlpha = def.alpha;
            f.drawImage(tile, 0, 0);
            tile = faded;
        }

        const pattern = this.ctx.createPattern(tile, "repeat");
        if (pattern && typeof DOMMatrix !== "undefined") {
            const scaledPx = def.px * METRIC.PRESERVE_PX_RATIO;
            pattern.setTransform(new DOMMatrix().scale(scaledPx, scaledPx));
        }
        return pattern;
    }
}

export class SpriteRenderer {
    constructor(materials) {
        this.materials = materials;
    }

    draw(ctx, category, name, o) {
        const definitions = SPRITE_DEFS[category];
        const painters = SPRITE_PAINTERS[category];
        const d = definitions && definitions[name];
        const painter = d && painters && painters[d.painter];
        if (!painter || !o) return false;

        const scale = Number.isFinite(o.scale) ? o.scale : 1;
        const screenW = (d.w || 1) * scale;
        const screenH = ((d.h || 1) + (d.legH || 0)) * scale;
        if (screenW < 3 || screenH < 2) return false;
        const detailSize = Math.min(screenW, screenH * 1.6);
        const lod = detailSize < 18 ? 0 : detailSize < 70 ? 1 : 2;
        painter(
            {
                ctx,
                lod,
                mat: (k) => this.materials.get(k, Number.isFinite(o.zoom) ? o.zoom : 1),
            },
            d,
            o,
        );
        return true;
    }
}
