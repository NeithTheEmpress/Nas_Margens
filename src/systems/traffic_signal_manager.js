
import { CONSTANTS } from "../core/global_constants.js";
import { SpatialGrid2D } from "../core/math_utils.js";
import { STRUCTURES } from "../render/materials.js";

export class TrafficSignalNeuralController {
    constructor(node, worldConfig) {
        this.node = node;
        this.config = worldConfig;
        this.spec = STRUCTURES.INTERSECTION_SIGNAL_ASSEMBLY;

        this.gridIndependent = true;
        this.powerSource = this.spec.powerSource;
        this.batteryCharge = 1.0;

        this.activePhase = 0;
        this.signalColor = "GREEN";
        this.phaseTimer = 0;
        this.redWaitTimers = [0, 0];

        this.wHidden = [
            [0.1, 1.65, 0.85, 1.35, 0.45, 1.15],
            [-0.2, 0.9, 1.4, 0.65, -0.35, 0.95],
            [0.05, 0.4, -0.3, 1.6, 1.25, 0.25],
            [0.0, 1.1, 0.6, 0.8, 0.85, 1.45],
        ];
        this.wOut = [1.25, 0.95, 1.15, 0.85];

        this.lastScores = [0, 0];
        this.phaseDelayBias =
            (Math.abs(Math.round(node.s + node.d)) % 12) * 0.9;
        this.phaseTimer = this.phaseDelayBias % this.spec.maxGreenSec;
    }

    evaluateAxisPressure(
        queueCount,
        approachingCount,
        waitSec,
        pedCount,
        busCount,
    ) {
        const x0 = 1.0;
        const x1 = Math.min(1.0, queueCount / 6.0);
        const x2 = Math.min(1.0, approachingCount / 5.0);
        const x3 = Math.min(1.0, waitSec / 28.0);
        const x4 = Math.min(1.0, pedCount / 5.0);
        const x5 = Math.min(1.0, busCount / 2.0);
        const inputs = [x0, x1, x2, x3, x4, x5];

        let out = 0;
        for (let i = 0; i < this.wHidden.length; i++) {
            let sum = 0;
            const row = this.wHidden[i];
            for (let j = 0; j < inputs.length; j++) sum += row[j] * inputs[j];
            out += this.wOut[i] * Math.tanh(sum);
        }
        return out;
    }

    update(dt, sensors) {
        this.phaseTimer += dt;
        const otherPhase = 1 - this.activePhase;

        if (this.signalColor === "GREEN") {
            this.redWaitTimers[this.activePhase] = 0;
            this.redWaitTimers[otherPhase] += dt;

            if (this.phaseTimer < this.spec.minGreenSec) return;

            const sCur = sensors.axes[this.activePhase];
            const sOth = sensors.axes[otherPhase];

            const scoreCur = this.evaluateAxisPressure(
                sCur.queue,
                sCur.approaching,
                0,
                sCur.pedWait,
                sCur.buses,
            );
            const scoreOth = this.evaluateAxisPressure(
                sOth.queue,
                sOth.approaching,
                this.redWaitTimers[otherPhase],
                sOth.pedWait,
                sOth.buses,
            );

            this.lastScores[this.activePhase] = scoreCur;
            this.lastScores[otherPhase] = scoreOth;

            const forceSwitch = this.phaseTimer >= this.spec.maxGreenSec;
            const neuralSwitch =
                scoreOth > scoreCur + 0.35 &&
                (sOth.queue > 0 || sOth.approaching > 0 || sOth.pedWait > 0);

            if (forceSwitch || neuralSwitch) {
                this.signalColor = "YELLOW";
                this.phaseTimer = 0;
            }
        } else if (this.signalColor === "YELLOW") {
            this.redWaitTimers[otherPhase] += dt;
            if (this.phaseTimer >= this.spec.yellowSec) {
                this.signalColor = "ALL_RED";
                this.phaseTimer = 0;
            }
        } else if (this.signalColor === "ALL_RED") {
            this.redWaitTimers[otherPhase] += dt;
            if (this.phaseTimer >= this.spec.allRedSec) {
                this.activePhase = otherPhase;
                this.signalColor = "GREEN";
                this.phaseTimer = 0;
                this.redWaitTimers[this.activePhase] = 0;
            }
        }
    }

    getLightForAxis(axis) {
        if (this.signalColor === "ALL_RED") return "RED";
        if (axis === this.activePhase) {
            return this.signalColor;
        }
        return "RED";
    }

    getPedestrianLightForCrosswalk(cw) {
        const isH = Math.abs(cw.us) >= Math.abs(cw.ud);

        const roadAxis = isH ? 0 : 1;
        if (this.signalColor === "ALL_RED") return "RED";
        return roadAxis !== this.activePhase && this.signalColor === "GREEN"
            ? "GREEN"
            : "RED";
    }
}

export class TrafficSignalManager {
    constructor(worldConfig) {
        this.config = worldConfig;
        this.controllers = [];
        this.nodeControllerMap = new Map();
        this.controllerGrid = new SpatialGrid2D(300);
        this._nearVehBuf = [];
        this._nearPedBuf = [];
        this._sensorObj = {
            axes: [
                { queue: 0, approaching: 0, pedWait: 0, buses: 0 },
                { queue: 0, approaching: 0, pedWait: 0, buses: 0 },
            ],
        };

        this.buildSignalizedIntersections();
    }

    evaluateIntersectionCandidate(node) {
        if (!node || !node.connections || node.connections.length === 0) {
            return null;
        }
        if (
            node.kind === "AVE_CORNER_90" ||
            node.kind === "AVE_PASS" ||
            node.kind === "AVE_DEAD_END" ||
            node.kind === "BUS_TERMINAL_GATE" ||
            node.isDeadEnd
        ) {
            return null;
        }

        const hasStopControl = node.connections.some((c) => c.stopDist > 0);
        if (!hasStopControl) return null;

        const isHighwayJunction =
            node.kind === "MAIN_AVE_CROSS" ||
            node.kind === "MAIN_AVE_T" ||
            node.kind === "BRANCH_AVE_CROSS" ||
            node.kind === "BRANCH_AVE_T" ||
            node.kind === "EXP_AVE_CROSS" ||
            node.kind === "EXP_AVE_T";

        const hasIncomingArm = node.connections.some(
            (c) =>
                (!c.seg.cfg.oneWay || c.segDirFromNode === -1) && c.stopDist > 0,
        );

        if (isHighwayJunction) {
            const isCross =
                node.kind === "MAIN_AVE_CROSS" ||
                node.kind === "BRANCH_AVE_CROSS" ||
                node.kind === "EXP_AVE_CROSS";
            const hasMajor = node.connections.some(
                (c) =>
                    c.seg.aveRole !== "STREET" ||
                    c.seg.isBusway ||
                    c.seg.cfg.isBusOnly,
            );
            const nonDeadArm = node.connections.some((c) => !c.leadsToDeadEnd);

            if (!isCross && !hasIncomingArm && !hasMajor) return null;
            if (!nonDeadArm && !hasMajor) return null;

            return {
                priority: hasMajor || node.kind.startsWith("MAIN_") ? 100 : 85,
                minSpacing: 36,
            };
        }

        if (node.connections.length < 3) return null;

        const hasIncomingAxis0 = node.connections.some(
            (c) =>
                Math.abs(c.us) >= Math.abs(c.ud) &&
                (!c.seg.cfg.oneWay || c.segDirFromNode === -1) &&
                c.stopDist > 0,
        );
        const hasIncomingAxis1 = node.connections.some(
            (c) =>
                Math.abs(c.ud) > Math.abs(c.us) &&
                (!c.seg.cfg.oneWay || c.segDirFromNode === -1) &&
                c.stopDist > 0,
        );
        if (!hasIncomingAxis0 || !hasIncomingAxis1) return null;

        const hasMajorAvenue = node.connections.some(
            (c) => c.seg.aveRole !== "STREET",
        );
        const hasBusCorridor = node.connections.some(
            (c) => c.seg.isBusway || c.seg.cfg.isBusOnly,
        );
        const hasBikeway = node.connections.some((c) => c.seg.hasBikeway);
        const twoWayCount = node.connections.filter(
            (c) => !c.seg.cfg.oneWay,
        ).length;

        if (hasMajorAvenue || hasBusCorridor) {
            return {
                priority: node.kind === "AVE_CROSS" ? 80 : 70,
                minSpacing: 45,
            };
        }

        const activeNonDead = node.connections.filter(
            (c) => !c.leadsToDeadEnd,
        ).length;
        if (activeNonDead < 3 && node.kind === "AVE_T") return null;

        const zone = this.config.zoneAt
            ? this.config.zoneAt(node.s, node.d)
            : null;
        const isDenseZone =
            zone &&
            (zone.cat === "CENTRAL" ||
                zone.cat === "COMERCIAL" ||
                zone.cat === "MISTA" ||
                zone.cat === "INSTITUCIONAL");

        if (node.kind === "AVE_CROSS") {
            if (twoWayCount >= 2 || hasBikeway || isDenseZone) {
                return {
                    priority: isDenseZone ? 55 : 45,
                    minSpacing: 80,
                };
            }
            return {
                priority: 30,
                minSpacing: 110,
            };
        }

        if (node.kind === "AVE_T") {
            if (
                twoWayCount >= 3 ||
                (isDenseZone && twoWayCount >= 2) ||
                hasBikeway
            ) {
                return {
                    priority: 35,
                    minSpacing: 95,
                };
            }
        }

        return null;
    }

    buildSignalizedIntersections() {
        this.controllers = [];
        this.nodeControllerMap.clear();
        this.controllerGrid = new SpatialGrid2D(300);

        const candidates = [];
        for (const node of this.config.aveNodes) {
            node.signalController = null;
            const info = this.evaluateIntersectionCandidate(node);
            if (info) {
                candidates.push({
                    node,
                    priority: info.priority,
                    minSpacing: info.minSpacing,
                });
            }
        }

        candidates.sort((a, b) => b.priority - a.priority);

        const placedGrid = new SpatialGrid2D(160);

        for (const item of candidates) {
            const { node, minSpacing } = item;

            const nearPlaced = placedGrid.queryBox(
                node.s - minSpacing,
                node.s + minSpacing,
                node.d - minSpacing,
                node.d + minSpacing,
            );
            let tooClose = false;
            for (const other of nearPlaced) {
                if (Math.hypot(other.s - node.s, other.d - node.d) < minSpacing) {
                    tooClose = true;
                    break;
                }
            }
            if (tooClose) continue;

            const ctrl = new TrafficSignalNeuralController(node, this.config);
            node.signalController = ctrl;
            this.controllers.push(ctrl);
            this.nodeControllerMap.set(node, ctrl);
            placedGrid.insertPoint(node.s, node.d, node);
            this.controllerGrid.insertPoint(node.x, node.y, ctrl);
        }
    }

    update(dt, cameraX, cameraY, vehicleGrid, pedGrid) {
        const activeRange = CONSTANTS.ACTIVE_TRAFFIC_RADIUS + 180;
        const activeRadiusSq = activeRange * activeRange;
        const isH = this.config.mainOrientation === "H";

        const nearCtrls = this.controllerGrid.queryBox(
            cameraX - activeRange,
            cameraX + activeRange,
            cameraY - activeRange,
            cameraY + activeRange,
        );

        for (let i = 0; i < nearCtrls.length; i++) {
            const ctrl = nearCtrls[i];
            const n = ctrl.node;
            const dx = n.x - cameraX;
            const dy = n.y - cameraY;
            if (dx * dx + dy * dy > activeRadiusSq) continue;

            const a0 = this._sensorObj.axes[0];
            const a1 = this._sensorObj.axes[1];
            a0.queue = a0.approaching = a0.pedWait = a0.buses = 0;
            a1.queue = a1.approaching = a1.pedWait = a1.buses = 0;

            if (vehicleGrid) {
                const vehs = vehicleGrid.queryRadius(n.x, n.y, 70, this._nearVehBuf);
                for (let k = 0; k < vehs.length; k++) {
                    const v = vehs[k];
                    const dNode = Math.hypot(v.x - n.x, v.y - n.y);
                    if (dNode > 68) continue;

                    const locS = isH ? v.x - n.x : v.y - n.y;
                    const locD = isH ? v.y - n.y : v.x - n.x;
                    const cosA = Math.cos(v.angle);
                    const sinA = Math.sin(v.angle);
                    const vTangS = isH ? cosA : sinA;
                    const vTangD = isH ? sinA : cosA;
                    const axis = Math.abs(vTangS) >= Math.abs(vTangD) ? 0 : 1;

                    const dotToward = -(locS * vTangS + locD * vTangD);
                    if (dotToward < 0) continue;

                    const target = axis === 0 ? a0 : a1;
                    if (v.speed < 2.5) target.queue++;
                    else target.approaching++;
                    if (v.isBus) target.buses++;
                }
            }

            if (pedGrid) {
                const peds = pedGrid.queryRadius(n.x, n.y, 35, this._nearPedBuf);
                for (let k = 0; k < peds.length; k++) {
                    const p = peds[k];
                    if (p.state !== "WAIT_CROSSWALK" || !p.currentEdge?.cwMeta) continue;
                    const cw = p.currentEdge.cwMeta;
                    const roadAxis = Math.abs(cw.us) >= Math.abs(cw.ud) ? 0 : 1;
                    const target = roadAxis === 0 ? a1 : a0;
                    target.pedWait++;
                }
            }

            ctrl.update(dt, this._sensorObj);
        }
    }
}
