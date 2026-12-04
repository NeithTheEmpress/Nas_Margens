
import { CONSTANTS } from "../core/global_constants.js";
import { SeededRNG } from "../core/math_utils.js";

export class ChunkManager {
    constructor(worldConfig, consoleLogger) {
        this.config = worldConfig;
        this.logger = consoleLogger;
        this.activeChunks = new Map();
    }

    update(cameraX, cameraY, viewHalfW, viewHalfH) {
        const size = CONSTANTS.CHUNK_SIZE;
        const minCx = Math.floor((cameraX - viewHalfW) / size);
        const maxCx = Math.floor((cameraX + viewHalfW) / size);
        const minCy = Math.floor((cameraY - viewHalfH) / size);
        const maxCy = Math.floor((cameraY + viewHalfH) / size);

        if ((maxCx - minCx) * (maxCy - minCy) > 1600) return;

        const neededKeys = new Set();
        let loadedCount = 0;

        for (let cx = minCx; cx <= maxCx; cx++) {
            for (let cy = minCy; cy <= maxCy; cy++) {
                const key = `${cx},${cy}`;
                neededKeys.add(key);
                if (!this.activeChunks.has(key)) {
                    this.activeChunks.set(key, this.generateChunk(cx, cy));
                    loadedCount++;
                }
            }
        }

        let unloadedCount = 0;
        for (const key of this.activeChunks.keys()) {
            if (!neededKeys.has(key)) {
                this.activeChunks.delete(key);
                unloadedCount++;
            }
        }

        if (loadedCount > 12 || unloadedCount > 12) {
            this.logger.log(
                "WORLD",
                `Streaming de chunks atualizado (+${loadedCount} / -${unloadedCount})`,
                `Total: ${this.activeChunks.size}`,
            );
        }
    }

    generateChunk(cx, cy) {
        const size = CONSTANTS.CHUNK_SIZE;
        const worldX = cx * size;
        const worldY = cy * size;
        const tufts = [];
        const tuftCount = 10;

        for (let i = 0; i < tuftCount; i++) {
            const rx = SeededRNG.hash2D(
                this.config.seedHash,
                cx * 31 + i,
                cy * 17,
            );
            const ry = SeededRNG.hash2D(
                this.config.seedHash,
                cx * 13,
                cy * 43 + i,
            );
            const rSize = SeededRNG.hash2D(
                this.config.seedHash,
                cx + i * 7,
                cy - i * 3,
            );
            const rTone = SeededRNG.hash2D(
                this.config.seedHash,
                cx - i,
                cy + i * 11,
            );

            const px = worldX + rx * size;
            const py = worldY + ry * size;

            if (!this.isPointOnRoad(px, py, 8)) {
                tufts.push({
                    x: px,
                    y: py,
                    radius: 0.9 + rSize * 1.8,
                    tone: rTone,
                });
            }
        }

        return { cx, cy, worldX, worldY, tufts };
    }

    isPointOnRoad(x, y, margin = 0) {
        const isH = this.config.mainOrientation === "H";
        const s = isH ? x : y;
        const d = isH ? y : x;

        if (Math.abs(d) <= this.config.mainTotalHalfWidth + margin) return true;

        for (const inter of this.config.getIntersections()) {
            const inBranchAxis = inter.dir > 0 ? d >= 0 : d <= 0;
            if (
                inBranchAxis &&
                Math.abs(s - inter.mainPos) <= inter.totalHalfWidth + margin
            ) {
                return true;
            }
        }

        const expHalf = CONSTANTS.EXP_TOTAL_HALF_WIDTH + margin;
        for (const seg of this.config.expSegments) {
            const dx = x - seg.nodeA.x;
            const dy = y - seg.nodeA.y;
            const proj = dx * seg.ux + dy * seg.uy;
            if (proj >= -expHalf && proj <= seg.length + expHalf) {
                const perp = Math.abs(dx * seg.nx + dy * seg.ny);
                if (perp <= expHalf) return true;
            }
        }
        const nearAveSegs = this.config.aveSegGrid.queryBox(
            s - 35,
            s + 35,
            d - 35,
            d + 35,
        );
        for (const seg of nearAveSegs) {
            const aveHalf =
                seg.cfg.totalHalfWidth +
                (seg.hasBikeway ? CONSTANTS.BIKE_MARGIN_SHIFT : 0) +
                margin;
            const dx = x - seg.nodeA.x;
            const dy = y - seg.nodeA.y;
            const proj = dx * seg.ux + dy * seg.uy;
            if (proj >= -aveHalf && proj <= seg.length + aveHalf) {
                if (Math.abs(dx * seg.nx + dy * seg.ny) <= aveHalf) return true;
            }
        }
        return false;
    }
}
