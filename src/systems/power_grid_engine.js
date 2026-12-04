
import { GeoUtils, SeededRNG, SpatialGrid2D } from "../core/math_utils.js";
import { STRUCTURES } from "../render/materials.js";
import { Environment } from "../render/environment.js";

export class PowerGridEngine {
    constructor(worldConfig, logger = null) {
        this.config = worldConfig;
        this.logger = logger;
        this.substations = [];
        this.substationGrid = new SpatialGrid2D(900);
        this.bairroStates = new Map();
        this._updateAccum = 0;
        this.TICK_INTERVAL = 0.5;

        this.buildSubstationNetwork();
        this.evaluateGrid(8.0);
    }

    getBairroCenter(b) {
        return { s: b.s, d: b.d };
    }

    areBairrosNeighbors(bA, bB) {
        if (!bA || !bB || bA === bB) return false;
        if (
            bA.box.sMax + 250 < bB.box.sMin ||
            bA.box.sMin - 250 > bB.box.sMax ||
            bA.box.dMax + 250 < bB.box.dMin ||
            bA.box.dMin - 250 > bB.box.dMax
        ) {
            return false;
        }
        for (const pA of bA.poly) {
            for (const pB of bB.poly) {
                if ((pA.s - pB.s) ** 2 + (pA.d - pB.d) ** 2 < 650 * 650) {
                    return true;
                }
            }
        }
        return false;
    }

    buildSubstationNetwork() {
        const cfg = this.config;
        const rng = new SeededRNG(`${cfg.seedString}::POWER-GRID`);
        const spec = STRUCTURES.URBAN_SUBSTATION_69KV;

        for (const b of cfg.bairros) {
            this.bairroStates.set(b.id, {
                bairroId: b.id,
                bairroName: b.name,
                fedBySubstationIds: [],
                energized: true,
                voltageRatio: 1.0,
                demandMW: 4.0,
                loadRatio: 0.4,
            });
        }

        const neighborsMap = new Map();
        for (const b of cfg.bairros) neighborsMap.set(b.id, new Set([b.id]));
        for (let i = 0; i < cfg.bairros.length; i++) {
            for (let j = i + 1; j < cfg.bairros.length; j++) {
                if (this.areBairrosNeighbors(cfg.bairros[i], cfg.bairros[j])) {
                    neighborsMap.get(cfg.bairros[i].id).add(cfg.bairros[j].id);
                    neighborsMap.get(cfg.bairros[j].id).add(cfg.bairros[i].id);
                }
            }
        }

        const candidateBlocks = cfg.blocks.filter((blk) => {
            if (blk.isBusTerminalLot || blk.isSubstationLot) return false;
            const w = blk.sMax - blk.sMin;
            const h = blk.dMax - blk.dMin;
            return w >= spec.minBlockWidthM && h >= spec.minBlockDepthM;
        });

        const FEED_BORDER_RADIUS = 2600;
        const scoredBlocks = candidateBlocks.map((blk) => {
            const cs = (blk.sMin + blk.sMax) * 0.5;
            const cd = (blk.dMin + blk.dMax) * 0.5;
            const covered = new Set();
            if (blk.bairroId >= 0) covered.add(blk.bairroId);

            for (const b of cfg.bairros) {
                if (b.id === blk.bairroId) continue;
                const cp = GeoUtils.closestPointOnPolygon(
                    cs,
                    cd,
                    b.poly.map((p) => ({ x: p.s, y: p.d })),
                );
                if (
                    cp.dist < FEED_BORDER_RADIUS &&
                    neighborsMap.get(blk.bairroId)?.has(b.id)
                ) {
                    covered.add(b.id);
                }
            }

            const catBonus =
                blk.cat === "INDUSTRIAL"
                    ? 2.0
                    : blk.cat === "INSTITUCIONAL"
                        ? 1.8
                        : blk.cat === "COMERCIAL" || blk.cat === "MISTA"
                            ? 1.3
                            : blk.cat === "CENTRAL"
                                ? 0.4
                                : 1.0;

            return { blk, cs, cd, covered: [...covered], catBonus };
        });

        const uncoveredBairros = new Set(cfg.bairros.map((b) => b.id));
        const chosenSubstations = [];
        const targetMin = spec.targetCountRange[0];
        const targetMax = spec.targetCountRange[1];

        const isFarFromChosen = (cs, cd, minDist = 2300) =>
            chosenSubstations.every((s) => Math.hypot(s.s - cs, s.d - cd) >= minDist);

        while (
            chosenSubstations.length < targetMax &&
            (uncoveredBairros.size > 0 || chosenSubstations.length < targetMin)
        ) {
            let best = null;
            let bestScore = -1;

            for (const item of scoredBlocks) {
                if (item.blk.isSubstationLot) continue;
                const minGap = uncoveredBairros.size > 0 ? 1800 : 2800;
                if (!isFarFromChosen(item.cs, item.cd, minGap)) continue;

                let newlyCovered = 0;
                for (const bid of item.covered) {
                    if (uncoveredBairros.has(bid)) newlyCovered++;
                }

                const score =
                    uncoveredBairros.size > 0
                        ? newlyCovered * 10 + item.catBonus + item.covered.length * 0.5
                        : item.covered.length * 2 + item.catBonus + rng.next() * 1.2;

                if (uncoveredBairros.size > 0 && newlyCovered === 0) continue;

                if (score > bestScore) {
                    bestScore = score;
                    best = item;
                }
            }

            if (!best) break;
            this.createSubstationAtBlock(best.blk, best.covered, chosenSubstations);
            for (const bid of best.covered) uncoveredBairros.delete(bid);
        }

        for (const missingId of [...uncoveredBairros]) {
            const bairro = cfg.bairros.find((b) => b.id === missingId);
            if (!bairro) continue;

            let fallbackBlk = cfg.blocks.find(
                (blk) =>
                    blk.bairroId === missingId &&
                    !blk.isBusTerminalLot &&
                    !blk.isSubstationLot &&
                    blk.sMax - blk.sMin >= 36 &&
                    blk.dMax - blk.dMin >= 36,
            );

            if (!fallbackBlk) {
                const half = 26;
                fallbackBlk = {
                    sMin: bairro.s - half,
                    sMax: bairro.s + half,
                    dMin: bairro.d - half,
                    dMax: bairro.d + half,
                    cat: "INSTITUCIONAL",
                    zoneId: -1,
                    bairroId: bairro.id,
                    socioeconomicZone: bairro.socioeconomicZone || "MEDIA",
                    socioScore: bairro.socioScore || 0.5,
                    buildings: [],
                    isSyntheticSubstationPad: true,
                };
                cfg.blocks.push(fallbackBlk);
                cfg.blockGrid.insertBox(
                    fallbackBlk.sMin,
                    fallbackBlk.sMax,
                    fallbackBlk.dMin,
                    fallbackBlk.dMax,
                    fallbackBlk,
                );
            }

            const feedIds = [missingId];
            for (const nbId of neighborsMap.get(missingId) || []) {
                if (nbId !== missingId && feedIds.length < 3) feedIds.push(nbId);
            }
            this.createSubstationAtBlock(fallbackBlk, feedIds, chosenSubstations);
            uncoveredBairros.delete(missingId);
        }

        this.substations = chosenSubstations;
        if (this.logger) {
            this.logger.log(
                "WORLD",
                `Rede Elétrica Subterrânea: ${this.substations.length} subestações alimentando ${cfg.bairros.length} bairros (0 descobertos).`,
            );
        }
    }

    createSubstationAtBlock(blk, coveredBairroIds, list) {
        blk.isSubstationLot = true;
        blk.buildings = [];

        const cs = (blk.sMin + blk.sMax) * 0.5;
        const cd = (blk.dMin + blk.dMax) * 0.5;
        const isH = this.config.mainOrientation === "H";
        const worldCenter = isH ? { x: cs, y: cd } : { x: cd, y: cs };

        const sub = {
            id: `SE-${String(list.length + 1).padStart(2, "0")}`,
            index: list.length,
            block: blk,
            s: cs,
            d: cd,
            x: worldCenter.x,
            y: worldCenter.y,
            sMin: blk.sMin,
            sMax: blk.sMax,
            dMin: blk.dMin,
            dMax: blk.dMax,
            fedBairros: [...new Set(coveredBairroIds)],
            capacityMW:
                STRUCTURES.URBAN_SUBSTATION_69KV.baseCapacityMW +
                coveredBairroIds.length * 10,
            online: true,
            currentLoadMW: 0,
            voltageRatio: 1.0,
        };

        list.push(sub);

        const pad = 40;
        const minX = isH ? blk.sMin - pad : blk.dMin - pad;
        const maxX = isH ? blk.sMax + pad : blk.dMax + pad;
        const minY = isH ? blk.dMin - pad : blk.sMin - pad;
        const maxY = isH ? blk.dMax + pad : blk.sMax + pad;
        this.substationGrid.insertBox(minX, maxX, minY, maxY, sub);

        for (const bid of sub.fedBairros) {
            const st = this.bairroStates.get(bid);
            if (st) st.fedBySubstationIds.push(sub.id);
        }
    }

    update(dt, hourFloat) {
        this._updateAccum += dt;
        if (this._updateAccum < this.TICK_INTERVAL) return;
        this._updateAccum %= this.TICK_INTERVAL;
        this.evaluateGrid(hourFloat);
    }

    evaluateGrid(hourFloat = 12.0) {
        const nightBoost = hourFloat >= 18 || hourFloat <= 6 ? 1.28 : 0.85;
        const workHours = hourFloat >= 8 && hourFloat <= 18 ? 1.22 : 0.65;

        for (const b of this.config.bairros) {
            const st = this.bairroStates.get(b.id);
            if (!st) continue;
            const baseBlockMW = Math.max(1.5, (b.blockCount || 4) * 0.42);
            const catMult =
                b.cat === "INDUSTRIAL"
                    ? workHours * 1.45
                    : b.cat === "CENTRAL" || b.cat === "COMERCIAL"
                        ? (workHours + nightBoost) * 0.65
                        : nightBoost;
            st.demandMW = baseBlockMW * catMult;
            st._supplyPower = 0;
            st._activeFeeders = 0;
        }

        for (const sub of this.substations) {
            if (!sub.online) {
                sub.currentLoadMW = 0;
                sub.voltageRatio = 0;
                continue;
            }
            let totalDemand = 0;
            for (const bid of sub.fedBairros) {
                const st = this.bairroStates.get(bid);
                if (st) {
                    const share =
                        st.demandMW / Math.max(1, st.fedBySubstationIds.length);
                    totalDemand += share;
                }
            }
            sub.currentLoadMW = totalDemand;
            const overload = totalDemand / Math.max(1, sub.capacityMW);
            sub.voltageRatio =
                overload > 1.0
                    ? Math.max(0.55, 1.0 - (overload - 1.0) * 0.6)
                    : 1.0;

            for (const bid of sub.fedBairros) {
                const st = this.bairroStates.get(bid);
                if (st) {
                    st._supplyPower += sub.voltageRatio;
                    st._activeFeeders++;
                }
            }
        }

        for (const st of this.bairroStates.values()) {
            if (st._activeFeeders > 0) {
                st.energized = true;
                st.voltageRatio = Math.min(1.0, st._supplyPower / st._activeFeeders);
                st.loadRatio = Math.min(
                    1.2,
                    st.demandMW / (st._activeFeeders * 24),
                );
            } else {
                st.energized = false;
                st.voltageRatio = 0;
                st.loadRatio = 0;
            }
        }
    }

    getBairroPowerState(bairroId) {
        return (
            this.bairroStates.get(bairroId) || {
                energized: true,
                voltageRatio: 1.0,
            }
        );
    }

    setSubstationOnline(substationId, online) {
        const sub = this.substations.find(
            (s) => s.id.toLowerCase() === String(substationId).toLowerCase(),
        );
        if (!sub) return null;
        sub.online = online;
        this.evaluateGrid(Environment.active ? Environment.active.hourFloat : 12);
        return sub;
    }
}
