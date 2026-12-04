
import { CONSTANTS } from "../core/global_constants.js";
import { PERSPECTIVE, FaceCuller } from "../core/perspective.js";
import { SpatialGrid2D } from "../core/math_utils.js";
import { SPRITES, STRUCTURES } from "../render/materials.js";
import { Environment, light, lightFace } from "../render/environment.js";

export class UrbanPropsBuilder {
    static getBairroNameAt(worldConfig, s, d) {
        if (!worldConfig.bairroAt) return null;
        const b = worldConfig.bairroAt(s, d);
        return b ? b.name : null;
    }

    static resolveCorridorDestinations(
        worldConfig,
        startSeg,
        travelDir,
        isExp = false,
    ) {
        const curMidS = (startSeg.nodeA.s + startSeg.nodeB.s) * 0.5;
        const curMidD = (startSeg.nodeA.d + startSeg.nodeB.d) * 0.5;
        const startBairro = this.getBairroNameAt(worldConfig, curMidS, curMidD);

        const traceForward = (seg, dir, maxHops = 6) => {
            let curSeg = seg;
            let curDir = dir;
            const visited = new Set([seg]);
            let foundOther = null;
            let lastValid = this.getBairroNameAt(
                worldConfig,
                dir === 1 ? seg.nodeB.s : seg.nodeA.s,
                dir === 1 ? seg.nodeB.d : seg.nodeA.d,
            );

            for (let hop = 0; hop < maxHops; hop++) {
                const node = curDir === 1 ? curSeg.nodeB : curSeg.nodeA;
                const bHere = this.getBairroNameAt(worldConfig, node.s, node.d);
                if (bHere) lastValid = bHere;
                if (bHere && bHere !== startBairro && !foundOther) {
                    foundOther = bHere;
                }

                const conns = node.connections || [];
                const incoming = conns.find(
                    (c) => c.seg === curSeg && c.segDirFromNode === -curDir,
                );
                if (!incoming) break;

                const candidates = conns.filter((c) => {
                    if (c === incoming || visited.has(c.seg)) return false;
                    if (
                        !isExp &&
                        c.seg.cfg &&
                        c.seg.cfg.oneWay &&
                        c.segDirFromNode !== 1
                    ) {
                        return false;
                    }
                    return true;
                });
                if (candidates.length === 0) break;

                candidates.sort((a, b) => {
                    const straightA = -(a.us * incoming.us + a.ud * incoming.ud);
                    const straightB = -(b.us * incoming.us + b.ud * incoming.ud);
                    const sameRoleA = isExp || a.seg.aveRole !== "STREET" ? 0.4 : 0;
                    const sameRoleB = isExp || b.seg.aveRole !== "STREET" ? 0.4 : 0;
                    return straightB + sameRoleB - (straightA + sameRoleA);
                });

                const next = candidates[0];
                visited.add(next.seg);
                curSeg = next.seg;
                curDir = next.segDirFromNode;

                const midS = (curSeg.nodeA.s + curSeg.nodeB.s) * 0.5;
                const midD = (curSeg.nodeA.d + curSeg.nodeB.d) * 0.5;
                const bMid = this.getBairroNameAt(worldConfig, midS, midD);
                if (bMid) lastValid = bMid;
                if (bMid && bMid !== startBairro && !foundOther) {
                    foundOther = bMid;
                }
            }
            return foundOther || lastValid || startBairro || "Centro";
        };

        const aheadName = traceForward(startSeg, travelDir, 7);

        let sideArrow = null;
        let sideName = null;
        const nextNode = travelDir === 1 ? startSeg.nodeB : startSeg.nodeA;
        const inConn = (nextNode.connections || []).find(
            (c) => c.seg === startSeg && c.segDirFromNode === -travelDir,
        );
        if (inConn) {
            const turnConns = (nextNode.connections || []).filter((c) => {
                if (c === inConn) return false;
                const dot = -(c.us * inConn.us + c.ud * inConn.ud);
                return (
                    Math.abs(dot) < 0.5 &&
                    (isExp || !c.seg.cfg?.oneWay || c.segDirFromNode === 1)
                );
            });
            if (turnConns.length > 0) {
                const tc = turnConns[0];
                const dest = traceForward(tc.seg, tc.segDirFromNode, 5);
                if (dest && dest !== aheadName) {
                    const cross =
                        travelDir *
                        (startSeg.ux * tc.seg.uy * tc.segDirFromNode -
                            startSeg.uy * tc.seg.ux * tc.segDirFromNode);
                    sideArrow = cross >= 0 ? "→" : "←";
                    sideName = dest;
                }
            } else if (nextNode.kind === "CROSS_4" && nextNode.branch) {
                const br = nextNode.branch;
                const sampleD = nextNode.d + br.dir * 1600;
                const bBr = this.getBairroNameAt(worldConfig, br.mainPos, sampleD);
                if (bBr && bBr !== aheadName) {
                    sideArrow = "↗";
                    sideName = bBr;
                }
            }
        }

        return {
            aheadName,
            sideArrow,
            sideName,
        };
    }

    static buildAll(worldConfig) {
        const props = [];
        const propGrid = new SpatialGrid2D(400);
        const propColliderGrid = new SpatialGrid2D(40);
        const isH = worldConfig.mainOrientation === "H";
        const toWorld = (s, d) => (isH ? { x: s, y: d } : { x: d, y: s });
        const dirWorld = (ds, dd) => (isH ? { x: ds, y: dd } : { x: dd, y: ds });

        const registerProp = (prop) => {
            props.push(prop);
            const rPad = prop.cullPad || 18;
            propGrid.insertBox(
                prop.x - rPad,
                prop.x + rPad,
                prop.y - rPad,
                prop.y + rPad,
                prop,
            );
            if (prop.collider) {
                if (prop.collider.type === "segment") {
                    propColliderGrid.insertBox(
                        Math.min(prop.x1, prop.x2) - 2,
                        Math.max(prop.x1, prop.x2) + 2,
                        Math.min(prop.y1, prop.y2) - 2,
                        Math.max(prop.y1, prop.y2) + 2,
                        prop,
                    );
                } else if (prop.collider.type === "rect") {
                    const hw = (prop.w || 4) * 0.5 + 1;
                    const hh = (prop.h || 4) * 0.5 + 1;
                    propColliderGrid.insertBox(
                        prop.x - hw,
                        prop.x + hw,
                        prop.y - hh,
                        prop.y + hh,
                        prop,
                    );
                } else if (prop.collider.type === "dualCircle") {
                    propColliderGrid.insertPoint(prop.x, prop.y, prop);
                    propColliderGrid.insertPoint(prop.x2, prop.y2, prop);
                } else {
                    propColliderGrid.insertPoint(prop.x, prop.y, prop);
                }
            }
        };

        // 1. Iluminação Pública de Ruas e Avenidas
        for (const seg of worldConfig.aveSegments) {
            if (seg.length < 30) continue;
            const cfg = seg.cfg;
            const tStart = (seg.trimA || 0) + 10;
            const tEnd = seg.length - (seg.trimB || 0) - 10;
            if (tEnd <= tStart + 8) continue;

            const midS = (seg.nodeA.s + seg.nodeB.s) * 0.5;
            const midD = (seg.nodeA.d + seg.nodeB.d) * 0.5;
            const bairro = worldConfig.bairroAt
                ? worldConfig.bairroAt(midS, midD)
                : null;
            const bairroId = bairro ? bairro.id : -1;

            const ps = -seg.ud;
            const pd = seg.us;

            if (!cfg.oneWay && cfg.medianWidth >= 2.0) {
                const sprite = SPRITES.POLE_T_MEDIAN;
                const step = STRUCTURES.MEDIAN_LIGHT_T.spacingM;
                for (let t = tStart; t <= tEnd; t += step) {
                    const s = seg.nodeA.s + seg.us * t;
                    const d = seg.nodeA.d + seg.ud * t;
                    const wp = toWorld(s, d);
                    const armDir = dirWorld(ps, pd);
                    registerProp({
                        sprite,
                        bairroId,
                        x: wp.x,
                        y: wp.y,
                        armX: armDir.x,
                        armY: armDir.y,
                        cullPad: sprite.lightRadiusM + 16,
                        collider: { ...sprite.collider },
                    });
                }
            } else {
                const isMajor = seg.aveRole !== "STREET";
                const sprite = isMajor
                    ? SPRITES.POLE_L_AVENUE
                    : SPRITES.POLE_L_STREET;
                const step = isMajor
                    ? STRUCTURES.AVENUE_LIGHT_L_BILATERAL.spacingM
                    : STRUCTURES.STREET_LIGHT_L_BILATERAL.spacingM;
                const sides = cfg.oneWay || isMajor ? [-1, 1] : [1];

                sides.forEach((sideSign, idx) => {
                    const bShift = worldConfig.getSegSideBikeShift(seg, sideSign);
                    const lat = sideSign * (cfg.curbOuter + 0.45 + bShift);
                    const stagger = idx === 1 ? step * 0.5 : 0;
                    for (let t = tStart + stagger; t <= tEnd; t += step) {
                        const s = seg.nodeA.s + seg.us * t + ps * lat;
                        const d = seg.nodeA.d + seg.ud * t + pd * lat;
                        const wp = toWorld(s, d);
                        const armDir = dirWorld(-ps * sideSign, -pd * sideSign);
                        registerProp({
                            sprite,
                            bairroId,
                            x: wp.x,
                            y: wp.y,
                            armX: armDir.x,
                            armY: armDir.y,
                            cullPad: sprite.lightRadiusM + 16,
                            collider: { ...sprite.collider },
                        });
                    }
                });
            }
        }

        // 2. Semáforos Neurais Adaptados por Tipo e Largura da Via
        const highwayRight = isH ? 1 : -1;
        const rightSide = isH ? -1 : 1;

        for (const node of worldConfig.aveNodes) {
            if (!node.signalController) continue;

            // 2A. Braços de ruas e avenidas no cruzamento
            for (const c of node.connections) {
                const seg = c.seg;
                const cfg = seg.cfg;
                if (cfg.oneWay && c.segDirFromNode === 1) continue;
                if (c.stopDist <= 0) continue;

                const axis = Math.abs(c.us) >= Math.abs(c.ud) ? 0 : 1;
                const ps = -c.ud;
                const pd = c.us;

                const bShiftRight = worldConfig.getConnSideBikeShift(c, rightSide);
                const bShiftLeft = worldConfig.getConnSideBikeShift(c, -rightSide);
                const latRight = rightSide * (cfg.curbOuter + 0.55 + bShiftRight);
                const latLeft = -rightSide * (cfg.curbOuter + 0.55 + bShiftLeft);

                const posS = node.s + c.us * (c.stopDist - 1.2) + ps * latRight;
                const posD = node.d + c.ud * (c.stopDist - 1.2) + pd * latRight;
                const wp = toWorld(posS, posD);
                const armDir = dirWorld(-ps * rightSide, -pd * rightSide);
                const faceDir = dirWorld(c.us, c.ud);

                const laneOffsets = [];
                if (cfg.oneWay) {
                    for (let l = 0; l < cfg.lanesPerDir; l++) {
                        const latLane =
                            (l - (cfg.lanesPerDir - 1) / 2) * CONSTANTS.LANE_WIDTH;
                        laneOffsets.push((latRight - latLane) * rightSide);
                    }
                } else {
                    const halfMed = cfg.medianWidth * 0.5;
                    for (let l = 0; l < cfg.lanesPerDir; l++) {
                        const latLane =
                            rightSide * (halfMed + (l + 0.5) * CONSTANTS.LANE_WIDTH);
                        laneOffsets.push((latRight - latLane) * rightSide);
                    }
                }
                laneOffsets.sort((a, b) => a - b);

                let sprite;
                let spanM = 0;
                let hasPost2 = false;

                if (cfg.key === "AVE_3L_WIDE") {
                    sprite = SPRITES.SIGNAL_ARCH_MEDIAN;
                    spanM = Math.abs(latRight);
                    hasPost2 = true;
                } else if (cfg.key === "AVE_3L_ONEWAY") {
                    sprite = SPRITES.SIGNAL_ARCH_FULL;
                    spanM = Math.abs(latRight - latLeft);
                    hasPost2 = true;
                } else if (
                    cfg.key === "AVE_2L_MEDIAN" ||
                    cfg.key === "TERMINAL_ACCESS" ||
                    cfg.lanesPerDir >= 2
                ) {
                    sprite = SPRITES.SIGNAL_L_AVENUE;
                    spanM = Math.min(
                        Math.abs(latRight) + 0.8,
                        Math.max(...laneOffsets) + 0.85,
                    );
                } else {
                    sprite = SPRITES.SIGNAL_L_STREET;
                    spanM = Math.max(3.6, laneOffsets[0] + 0.65);
                }

                const post2X = hasPost2 ? wp.x + armDir.x * spanM : wp.x;
                const post2Y = hasPost2 ? wp.y + armDir.y * spanM : wp.y;

                registerProp({
                    sprite,
                    signalController: node.signalController,
                    signalAxis: axis,
                    x: wp.x,
                    y: wp.y,
                    x2: post2X,
                    y2: post2Y,
                    spanM,
                    headOffsets:
                        sprite.kind === "SIGNAL_L"
                            ? [laneOffsets[0] ?? spanM * 0.72]
                            : laneOffsets,
                    armX: armDir.x,
                    armY: armDir.y,
                    faceX: faceDir.x,
                    faceY: faceDir.y,
                    cullPad: Math.max(18, spanM + 10),
                    collider: { ...sprite.collider },
                });
            }

            // 2B. Semáforos sobre Rodovias e Vias Expressas nos cruzamentos
            if (
                node.kind === "MAIN_AVE_CROSS" ||
                node.kind === "MAIN_AVE_T" ||
                node.kind === "BRANCH_AVE_CROSS" ||
                node.kind === "BRANCH_AVE_T" ||
                node.kind === "EXP_AVE_CROSS" ||
                node.kind === "EXP_AVE_T"
            ) {
                const aveHalf = Math.max(
                    ...node.connections.map(
                        (c) =>
                            c.seg.cfg.asphaltHalf +
                            (c.seg.hasBikeway ? CONSTANTS.BIKE_MARGIN_SHIFT : 0),
                    ),
                );
                const stopOff = aveHalf + CONSTANTS.FILLET_RADIUS + 4.8;
                const isMainOrExpH =
                    node.kind.startsWith("MAIN_") ||
                    (node.expSeg && node.expSeg.isHorizLocal);

                const isMain = node.kind.startsWith("MAIN_");
                const isExp = node.kind.startsWith("EXP_");
                const hasMedian = isMain || isExp;

                const lanesPerDir = isMain
                    ? worldConfig.mainLanesPerDir
                    : isExp
                        ? CONSTANTS.EXP_LANES_PER_DIR
                        : node.branch
                            ? node.branch.lanesPerDir
                            : 2;

                const medHalf = isMain
                    ? CONSTANTS.MEDIAN_WIDTH * 0.5
                    : isExp
                        ? CONSTANTS.EXP_HALF_MEDIAN
                        : 0;

                const postLat = node.otherTotalHalf + 0.8;
                const spanM = hasMedian ? postLat : postLat * 2;
                const sprite = hasMedian
                    ? SPRITES.SIGNAL_ARCH_MEDIAN
                    : SPRITES.SIGNAL_ARCH_FULL;

                const headOffsets = [];
                for (let l = 0; l < lanesPerDir; l++) {
                    const distFromCenter = medHalf + (l + 0.5) * CONSTANTS.LANE_WIDTH;
                    headOffsets.push(postLat - distFromCenter);
                }
                headOffsets.sort((a, b) => a - b);

                for (const dir of [-1, 1]) {
                    let wp, armDir, faceDir, axis;
                    if (isMainOrExpH) {
                        wp = toWorld(
                            node.s - dir * stopOff,
                            node.d + dir * highwayRight * postLat,
                        );
                        armDir = dirWorld(0, -dir * highwayRight);
                        faceDir = dirWorld(-dir, 0);
                        axis = 0;
                    } else {
                        wp = toWorld(
                            node.s - dir * highwayRight * postLat,
                            node.d - dir * stopOff,
                        );
                        armDir = dirWorld(dir * highwayRight, 0);
                        faceDir = dirWorld(0, -dir);
                        axis = 1;
                    }

                    registerProp({
                        sprite,
                        signalController: node.signalController,
                        signalAxis: axis,
                        x: wp.x,
                        y: wp.y,
                        x2: wp.x + armDir.x * spanM,
                        y2: wp.y + armDir.y * spanM,
                        spanM,
                        headOffsets,
                        armX: armDir.x,
                        armY: armDir.y,
                        faceX: faceDir.x,
                        faceY: faceDir.y,
                        cullPad: Math.max(22, spanM + 10),
                        collider: { ...sprite.collider },
                    });
                }
            }

            // 2C. Semáforos de Pedestre
            for (const cw of node.crosswalks) {
                if (cw.kind === "AVE_ARM") {
                    const lat = cw.sidewalkLat - 0.6 + (cw.bikeShiftPos || 0);
                    const wp = toWorld(
                        cw.sCenter + cw.ps * lat,
                        cw.dCenter + cw.pd * lat,
                    );
                    const faceDir = dirWorld(-cw.ps, -cw.pd);
                    registerProp({
                        sprite: SPRITES.SIGNAL_COLUMN_PED,
                        signalController: node.signalController,
                        cwMeta: cw,
                        x: wp.x,
                        y: wp.y,
                        faceX: faceDir.x,
                        faceY: faceDir.y,
                        cullPad: 10,
                        collider: { ...SPRITES.SIGNAL_COLUMN_PED.collider },
                    });
                } else if (cw.kind === "PERP_CROSSING") {
                    for (const endSign of [-1, 1]) {
                        let hasSidewalk = node.kind.startsWith("EXP_");
                        if (node.kind.startsWith("MAIN_")) {
                            hasSidewalk = worldConfig.hasMainHighwaySidewalkAt(
                                node.s,
                                endSign,
                            );
                        } else if (node.kind.startsWith("BRANCH_") && node.branch) {
                            hasSidewalk = worldConfig.hasBranchHighwaySidewalkAt(
                                node.branch,
                                node.d,
                                endSign,
                            );
                        }
                        if (!hasSidewalk) continue;

                        const lat = cw.sidewalkLat - 0.6;
                        const wp = toWorld(
                            cw.sCenter + cw.ps * endSign * lat,
                            cw.dCenter + cw.pd * endSign * lat,
                        );
                        const faceDir = dirWorld(-cw.ps * endSign, -cw.pd * endSign);
                        registerProp({
                            sprite: SPRITES.SIGNAL_COLUMN_PED,
                            signalController: node.signalController,
                            cwMeta: cw,
                            x: wp.x,
                            y: wp.y,
                            faceX: faceDir.x,
                            faceY: faceDir.y,
                            cullPad: 10,
                            collider: { ...SPRITES.SIGNAL_COLUMN_PED.collider },
                        });
                    }
                }
            }
        }

        // 3. Placas e Arcos de Destino de Bairros (Vias Expressas, Avenidas e Rodovias)
        this.placeDirectionalSigns(worldConfig, registerProp, toWorld, dirWorld);

        // 4. Subestações Elétricas
        if (worldConfig.powerGrid) {
            for (const sub of worldConfig.powerGrid.substations) {
                const pad = 4.0;
                const s0 = sub.sMin + pad;
                const s1 = sub.sMax - pad;
                const d0 = sub.dMin + pad;
                const d1 = sub.dMax - pad;
                const wSD = s1 - s0;
                const hSD = d1 - d0;
                if (wSD < 20 || hSD < 20) continue;

                const houseW = Math.min(9.0, wSD * 0.28);
                const houseH = Math.min(6.2, hSD * 0.28);
                const hwPos = toWorld(
                    s0 + 6 + houseW * 0.5,
                    d0 + 6 + houseH * 0.5,
                );
                registerProp({
                    sprite: SPRITES.SUB_CONTROL_HOUSE,
                    substation: sub,
                    x: hwPos.x,
                    y: hwPos.y,
                    w: isH ? houseW : houseH,
                    h: isH ? houseH : houseW,
                    cullPad: 20,
                    collider: { type: "rect" },
                });

                const trPos = toWorld(sub.s + 3, sub.d);
                registerProp({
                    sprite: SPRITES.SUB_TRANSFORMER_UNIT,
                    substation: sub,
                    x: trPos.x,
                    y: trPos.y,
                    w: isH ? 6.5 : 4.5,
                    h: isH ? 4.5 : 6.5,
                    cullPad: 20,
                    collider: { type: "rect" },
                });

                const gantryPos = toWorld(sub.s - 4, sub.d - 4);
                registerProp({
                    sprite: SPRITES.SUB_GANTRY_TOWER,
                    substation: sub,
                    x: gantryPos.x,
                    y: gantryPos.y,
                    w: isH ? 9.0 : 1.6,
                    h: isH ? 1.6 : 9.0,
                    cullPad: 24,
                    collider: { type: "rect" },
                });

                const addFenceEdge = (sa, da, sb, db, hasGate = false) => {
                    const edgeLen = Math.hypot(sb - sa, db - da);
                    const steps = Math.max(2, Math.ceil(edgeLen / 6.0));
                    const gateMid = Math.floor(steps * 0.5);

                    for (let i = 0; i < steps; i++) {
                        const u0 = i / steps;
                        const u1 = (i + 1) / steps;
                        const pA = toWorld(sa + (sb - sa) * u0, da + (db - da) * u0);
                        const pB = toWorld(sa + (sb - sa) * u1, da + (db - da) * u1);

                        registerProp({
                            sprite: SPRITES.SUB_POST,
                            x: pA.x,
                            y: pA.y,
                            cullPad: 6,
                            collider: { ...SPRITES.SUB_POST.collider },
                        });

                        if (hasGate && i === gateMid) {
                            registerProp({
                                sprite: SPRITES.SUB_GATE_PORTAL,
                                substation: sub,
                                x: (pA.x + pB.x) * 0.5,
                                y: (pA.y + pB.y) * 0.5,
                                x1: pA.x,
                                y1: pA.y,
                                x2: pB.x,
                                y2: pB.y,
                                cullPad: 10,
                                collider: null,
                            });
                            continue;
                        }

                        registerProp({
                            sprite: SPRITES.SUB_FENCE_SEG,
                            x: (pA.x + pB.x) * 0.5,
                            y: (pA.y + pB.y) * 0.5,
                            x1: pA.x,
                            y1: pA.y,
                            x2: pB.x,
                            y2: pB.y,
                            cullPad: 10,
                            collider: { ...SPRITES.SUB_FENCE_SEG.collider },
                        });

                        if (i % 3 === 1) {
                            registerProp({
                                sprite: SPRITES.SUB_DANGER_SIGN,
                                x: (pA.x + pB.x) * 0.5,
                                y: (pA.y + pB.y) * 0.5,
                                ang: Math.atan2(pB.y - pA.y, pB.x - pA.x),
                                cullPad: 6,
                                collider: null,
                            });
                        }
                    }
                };

                addFenceEdge(s0, d0, s1, d0, false);
                addFenceEdge(s1, d0, s1, d1, false);
                addFenceEdge(s1, d1, s0, d1, true);
                addFenceEdge(s0, d1, s0, d0, false);
            }
        }

        worldConfig.urbanProps = props;
        worldConfig.propGrid = propGrid;
        worldConfig.propColliderGrid = propColliderGrid;
    }

    static placeDirectionalSigns(worldConfig, registerProp, toWorld, dirWorld) {
        const isH = worldConfig.mainOrientation === "H";
        const rightSide = isH ? -1 : 1;
        const highwayRight = isH ? 1 : -1;
        const placedPos = [];

        const isNearExisting = (x, y, minDist = 75) => {
            for (let i = 0; i < placedPos.length; i++) {
                const p = placedPos[i];
                if ((p.x - x) ** 2 + (p.y - y) ** 2 < minDist * minDist) {
                    return true;
                }
            }
            return false;
        };

        const emitRoadDirSign = ({
            sprite,
            wx,
            wy,
            armX,
            armY,
            faceX,
            faceY,
            spanM,
            boardCenterOffset,
            routeTag,
            line1,
            line2,
        }) => {
            if (isNearExisting(wx, wy, 55)) return;
            placedPos.push({ x: wx, y: wy });
            const hasPost2 = sprite.kind === "SIGN_ARCH";
            registerProp({
                sprite,
                x: wx,
                y: wy,
                x2: hasPost2 ? wx + armX * spanM : wx,
                y2: hasPost2 ? wy + armY * spanM : wy,
                spanM,
                boardCenterOffset,
                armX,
                armY,
                faceX,
                faceY,
                routeTag,
                line1,
                line2,
                cullPad: Math.max(20, spanM + 10),
                collider: { ...sprite.collider },
            });
        };

        // A. Placas de Arco em Vias Expressas (mostram bairros adiante e saídas)
        for (const seg of worldConfig.expSegments) {
            const usableStart = seg.trimA + 35;
            const usableEnd = seg.length - seg.trimB - 35;
            const usableLen = usableEnd - usableStart;
            if (usableLen < 160) continue;

            const ps = -seg.ud;
            const pd = seg.us;
            const postLat = CONSTANTS.EXP_TOTAL_HALF_WIDTH + 0.85;
            const spanM = postLat;

            const expBadge = seg.expId.replace("_", "-");

            for (const dir of [-1, 1]) {
                const tTarget =
                    dir === 1
                        ? Math.max(usableStart + 40, usableEnd - 75)
                        : Math.min(usableEnd - 40, usableStart + 75);

                const nearUTurn = (seg.uTurns || []).some(
                    (u) => Math.abs(u.t - tTarget) < 42,
                );
                const nearAveCross = (worldConfig.aveExpCrossings || []).some(
                    (ec) => ec.expSeg === seg && Math.abs(ec.tOnExp - tTarget) < 62,
                );
                if (nearUTurn || nearAveCross) continue;

                const dest = this.resolveCorridorDestinations(
                    worldConfig,
                    seg,
                    dir,
                    true,
                );

                const sideSign = dir * rightSide;
                const sPost = seg.nodeA.s + seg.us * tTarget + ps * sideSign * postLat;
                const dPost = seg.nodeA.d + seg.ud * tTarget + pd * sideSign * postLat;
                const wp = toWorld(sPost, dPost);
                const armDir = dirWorld(-ps * sideSign, -pd * sideSign);
                const faceDir = dirWorld(-seg.us * dir, -seg.ud * dir);

                emitRoadDirSign({
                    sprite: SPRITES.SIGN_ARCH_EXP,
                    wx: wp.x,
                    wy: wp.y,
                    armX: armDir.x,
                    armY: armDir.y,
                    faceX: faceDir.x,
                    faceY: faceDir.y,
                    spanM,
                    boardCenterOffset: spanM * 0.54,
                    routeTag: expBadge,
                    line1: `↑ ${dest.aheadName}`,
                    line2: dest.sideName ? `${dest.sideArrow} ${dest.sideName}` : null,
                });
            }
        }

        // B. Placas e Arcos nas Avenidas Urbanas (não inclui ruas locais)
        for (const seg of worldConfig.aveSegments) {
            if (seg.aveRole === "STREET" || seg.cfg.isBusOnly) continue;
            const cfg = seg.cfg;
            const tMin = (seg.trimA || 0) + 28;
            const tMax = seg.length - (seg.trimB || 0) - 28;
            if (tMax - tMin < 110) continue;

            const ps = -seg.ud;
            const pd = seg.us;
            const aveObj = worldConfig.avenues.find((a) => a.id === seg.aveId);
            const aveTag = aveObj
                ? aveObj.label.replace("Avenida ", "AV. ")
                : seg.aveId;

            const dirs = cfg.oneWay ? [1] : [-1, 1];
            for (const dir of dirs) {
                const tTarget =
                    dir === 1
                        ? Math.max(tMin + 24, tMax - 58)
                        : Math.min(tMax - 24, tMin + 58);

                const sideSign = dir * rightSide;
                const bShiftRight = worldConfig.getSegSideBikeShift(seg, sideSign);
                const bShiftLeft = worldConfig.getSegSideBikeShift(seg, -sideSign);
                const latRight = cfg.curbOuter + 0.65 + bShiftRight;
                const latLeft = cfg.curbOuter + 0.65 + bShiftLeft;

                const sPost = seg.nodeA.s + seg.us * tTarget + ps * sideSign * latRight;
                const dPost = seg.nodeA.d + seg.ud * tTarget + pd * sideSign * latRight;
                const wp = toWorld(sPost, dPost);
                const armDir = dirWorld(-ps * sideSign, -pd * sideSign);
                const faceDir = dirWorld(-seg.us * dir, -seg.ud * dir);

                const dest = this.resolveCorridorDestinations(
                    worldConfig,
                    seg,
                    dir,
                    false,
                );

                let sprite;
                let spanM;
                let boardCenterOffset;

                if (cfg.key === "AVE_3L_WIDE") {
                    sprite = SPRITES.SIGN_ARCH_AVE;
                    spanM = latRight;
                    boardCenterOffset = spanM * 0.56;
                } else if (cfg.key === "AVE_3L_ONEWAY") {
                    sprite = SPRITES.SIGN_ARCH_AVE;
                    spanM = latRight + latLeft;
                    boardCenterOffset = spanM * 0.5;
                } else if (cfg.key === "AVE_2L_MEDIAN") {
                    sprite = SPRITES.SIGN_CANTILEVER_DIR;
                    spanM = Math.min(latRight, 4.6);
                    boardCenterOffset = 3.1;
                } else {
                    sprite = SPRITES.SIGN_POST_DIR;
                    spanM = 0;
                    boardCenterOffset = 0;
                }

                emitRoadDirSign({
                    sprite,
                    wx: wp.x,
                    wy: wp.y,
                    armX: armDir.x,
                    armY: armDir.y,
                    faceX: faceDir.x,
                    faceY: faceDir.y,
                    spanM,
                    boardCenterOffset,
                    routeTag: aveTag,
                    line1: `↑ ${dest.aheadName}`,
                    line2: dest.sideName ? `${dest.sideArrow} ${dest.sideName}` : null,
                });
            }
        }

        // C. Placas de Arco na Rodovia Principal antes das Entradas de Via Expressa
        for (const mj of worldConfig.expMainJunctions) {
            const node = mj.node;
            if (!node.connections || node.connections.length === 0) continue;
            const expConn = node.connections[0];
            const expDest = this.resolveCorridorDestinations(
                worldConfig,
                expConn.seg,
                expConn.segDirFromNode,
                true,
            );
            const postLat = worldConfig.mainTotalHalfWidth + 0.85;
            const spanM = postLat;

            for (const dir of [-1, 1]) {
                const sSignPos = node.s - dir * 82;
                const dSignPos = dir * highwayRight * postLat;
                const wp = toWorld(sSignPos, dSignPos);
                const armDir = dirWorld(0, -dir * highwayRight);
                const faceDir = dirWorld(-dir, 0);
                const aheadMain =
                    this.getBairroNameAt(worldConfig, node.s + dir * 2200, 0) ||
                    "Via Principal";

                emitRoadDirSign({
                    sprite: SPRITES.SIGN_ARCH_HIGHWAY,
                    wx: wp.x,
                    wy: wp.y,
                    armX: armDir.x,
                    armY: armDir.y,
                    faceX: faceDir.x,
                    faceY: faceDir.y,
                    spanM,
                    boardCenterOffset: spanM * 0.55,
                    routeTag: "RODOVIA",
                    line1: `↑ ${aheadMain}`,
                    line2: `↗ EXP: ${expDest.aheadName}`,
                });
            }
        }
    }

    static renderSignalBox3D(
        ctx,
        renderer,
        sp,
        groundBoxX,
        groundBoxY,
        zBase,
        zTop,
        faceAng,
        extLocal,
        sigColor,
        fx,
        fy,
        detail,
        emitBloom = true,
    ) {
        const boxD = sp.boxDepthM || 0.42;
        const boxW = sp.boxWidthM || 0.48;
        const visorL = sp.visorLenM || 0.24;
        const midZ = (zBase + zTop) * 0.5;
        const lensGX = groundBoxX + fx * (boxD * 0.65);
        const lensGY = groundBoxY + fy * (boxD * 0.65);
        const lensDepth = PERSPECTIVE.getDepthWorld(lensGX, lensGY);

        if (Environment.active) {
            Environment.active.registerOrientedOccluder(
                groundBoxX,
                groundBoxY,
                boxD,
                boxW,
                faceAng,
                zBase,
                zTop,
                PERSPECTIVE.getDepthWorld(groundBoxX, groundBoxY),
                null,
                false,
            );
        }

        const ledDef = [
            {
                frac: 0.21,
                active: sigColor === "RED",
                on: "#ef4444",
                off: "#450a0a",
            },
            {
                frac: 0.5,
                active: sigColor === "YELLOW",
                on: "#facc15",
                off: "#422006",
            },
            {
                frac: 0.79,
                active: sigColor === "GREEN",
                on: "#22c55e",
                off: "#052e16",
            },
        ];
        const activeLed = ledDef.find((l) => l.active) || ledDef[2];

        const drawFrontSignalFace = (c, wFace, dz) => {
            c.fillStyle = "#090d14";
            c.fillRect(0, 0, wFace, dz);
            c.strokeStyle = "#475569";
            c.lineWidth = 0.05;
            c.strokeRect(0.025, 0.025, wFace - 0.05, dz - 0.05);

            const rLens = wFace * 0.29;
            for (const led of ledDef) {
                const cy = dz * led.frac;
                c.fillStyle = "#1e293b";
                c.beginPath();
                c.arc(wFace * 0.5, cy, rLens * 1.15, 0, Math.PI * 2);
                c.fill();

                if (led.active) {
                    lightFace(1.0, led.on, {
                        ctx: c,
                        shape: "circle",
                        x: wFace * 0.5,
                        y: cy,
                        r: rLens,
                        alwaysEmissive: true,
                        z: midZ,
                        depth: lensDepth,
                    });
                } else {
                    c.fillStyle = led.off;
                    c.beginPath();
                    c.arc(wFace * 0.5, cy, rLens * 0.88, 0, Math.PI * 2);
                    c.fill();
                }

                c.strokeStyle = "#020617";
                c.lineWidth = 0.06;
                c.beginPath();
                c.arc(wFace * 0.5, cy, rLens * 1.05, Math.PI * 1.08, -0.08);
                c.stroke();
            }
        };

        const drawSideHousing = (c, wSide, dz, frontAtLeft) => {
            c.fillStyle = frontAtLeft ? "#111827" : "#1e293b";
            c.fillRect(0, 0, wSide, dz);
            c.strokeStyle = "#334155";
            c.lineWidth = 0.04;
            c.strokeRect(0.02, 0.02, wSide - 0.04, dz - 0.04);

            if (detail >= 1) {
                const dir = frontAtLeft ? -1 : 1;
                const xEdge = frontAtLeft ? 0 : wSide;
                for (const led of ledDef) {
                    const vy = dz * led.frac - dz * 0.12;
                    c.fillStyle = "#090d14";
                    c.beginPath();
                    c.moveTo(xEdge, vy);
                    c.lineTo(xEdge + dir * visorL, vy + 0.03);
                    c.lineTo(xEdge + dir * visorL * 0.65, vy + 0.17);
                    c.lineTo(xEdge, vy + 0.2);
                    c.closePath();
                    c.fill();

                    if (led.active) {
                        c.fillStyle = led.on;
                        c.fillRect(frontAtLeft ? -0.07 : wSide, vy + 0.12, 0.07, 0.08);
                    }
                }
            }
        };

        ctx.save();
        ctx.translate(groundBoxX, groundBoxY);
        ctx.rotate(faceAng);
        renderer.drawBox3DFaces(
            ctx,
            -boxD * 0.5,
            -boxW * 0.5,
            boxD,
            boxW,
            zBase,
            zTop,
            extLocal,
            {
                noClip: true,
                topColor: "#334155",
                top: (c, wTop, hTop) => {
                    c.strokeStyle = "#64748b";
                    c.lineWidth = 0.04;
                    c.strokeRect(0.02, 0.02, wTop - 0.04, hTop - 0.04);
                },
                backColor: "#111827",
                back: (c, hBack, dz) => {
                    c.fillStyle = "#111827";
                    c.fillRect(0, 0, hBack, dz);
                    c.strokeStyle = "#334155";
                    c.lineWidth = 0.04;
                    c.strokeRect(0.02, 0.02, hBack - 0.04, dz - 0.04);
                    c.fillStyle = "#475569";
                    c.fillRect(hBack * 0.5 - 0.06, 0.08, 0.12, dz * 0.35);
                },
                front: drawFrontSignalFace,
                right: (c, wSide, dz) => drawSideHousing(c, wSide, dz, false),
                left: (c, wSide, dz) => drawSideHousing(c, wSide, dz, true),
            },
        );
        ctx.restore();

        if (emitBloom) {
            const bloomX = lensGX + PERSPECTIVE.EXT_X * midZ;
            const bloomY = lensGY + PERSPECTIVE.EXT_Y * midZ;

            light(0.58, activeLed.on, "sphere", 0, 5.2, {
                ctx,
                x: bloomX,
                y: bloomY,
                groundX: lensGX,
                groundY: lensGY,
                z: midZ,
                depth: lensDepth,
                bloom: 0.44,
                alwaysOn: true,
            });

            light(0.42, activeLed.on, "cone", faceAng, 10.5, {
                ctx,
                x: bloomX,
                y: bloomY,
                groundX: lensGX + fx * 3.0,
                groundY: lensGY + fy * 3.0,
                z: midZ * 0.6,
                depth: PERSPECTIVE.getDepthWorld(
                    lensGX + fx * 3.0,
                    lensGY + fy * 3.0,
                ),
                spread: 0.68,
                bloom: 0.36,
                cutout: 0.65,
                alwaysOn: true,
            });
        }
    }

    static renderArchTruss(
        ctx,
        x1,
        y1,
        x2,
        y2,
        pillarH,
        beamZ,
        apexZ,
        radius,
        detail,
    ) {
        const extX = PERSPECTIVE.EXT_X;
        const extY = PERSPECTIVE.EXT_Y;

        ctx.fillStyle = "#1e293b";
        ctx.beginPath();
        ctx.arc(x1, y1, radius * 1.4, 0, Math.PI * 2);
        ctx.arc(x2, y2, radius * 1.4, 0, Math.PI * 2);
        ctx.fill();

        const t1x = x1 + extX * pillarH;
        const t1y = y1 + extY * pillarH;
        const t2x = x2 + extX * pillarH;
        const t2y = y2 + extY * pillarH;

        ctx.strokeStyle = "#475569";
        ctx.lineWidth = radius * 1.5;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(t1x, t1y);
        ctx.moveTo(x2, y2);
        ctx.lineTo(t2x, t2y);
        ctx.stroke();

        const b1x = x1 + extX * beamZ;
        const b1y = y1 + extY * beamZ;
        const b2x = x2 + extX * beamZ;
        const b2y = y2 + extY * beamZ;

        ctx.strokeStyle = "#64748b";
        ctx.lineWidth = radius * 1.0;
        ctx.beginPath();
        ctx.moveTo(b1x, b1y);
        ctx.lineTo(b2x, b2y);
        ctx.stroke();

        const midX = (x1 + x2) * 0.5 + extX * apexZ;
        const midY = (y1 + y2) * 0.5 + extY * apexZ;
        const ctrlX = 2 * midX - 0.5 * (t1x + t2x);
        const ctrlY = 2 * midY - 0.5 * (t1y + t2y);

        ctx.strokeStyle = "#94a3b8";
        ctx.lineWidth = radius * 1.05;
        ctx.beginPath();
        ctx.moveTo(t1x, t1y);
        ctx.quadraticCurveTo(ctrlX, ctrlY, t2x, t2y);
        ctx.stroke();

        if (detail >= 1) {
            const span = Math.hypot(x2 - x1, y2 - y1);
            const steps = Math.max(4, Math.min(12, Math.round(span / 2.2)));
            ctx.strokeStyle = "#cbd5e1";
            ctx.lineWidth = 0.045;
            ctx.beginPath();
            for (let i = 1; i < steps; i++) {
                const u = i / steps;
                const bx = x1 + (x2 - x1) * u;
                const by = y1 + (y2 - y1) * u;
                const zArch = pillarH + (apexZ - pillarH) * 4 * u * (1 - u);
                ctx.moveTo(bx + extX * beamZ, by + extY * beamZ);
                ctx.lineTo(bx + extX * zArch, by + extY * zArch);
            }
            ctx.stroke();
        }
    }

    static renderDirectionalBoard3D(
        ctx,
        renderer,
        prop,
        sp,
        centerX,
        centerY,
        zBase,
        zTop,
        detail,
        env,
    ) {
        const extX = PERSPECTIVE.EXT_X;
        const extY = PERSPECTIVE.EXT_Y;
        const fx = prop.faceX ?? 0;
        const fy = prop.faceY ?? 1;
        const faceAng = Math.atan2(fy, fx);
        const cosA = Math.cos(faceAng);
        const sinA = Math.sin(faceAng);
        const extLocal = {
            x: extX * cosA + extY * sinA,
            y: -extX * sinA + extY * cosA,
        };

        const boardW = sp.boardWidthM || 5.8;
        const thickness = 0.16;
        const hasNightLight = env && env.streetLightFactor > 0.05;

        if (Environment.active) {
            Environment.active.registerOrientedOccluder(
                centerX,
                centerY,
                thickness,
                boardW,
                faceAng,
                zBase,
                zTop,
                PERSPECTIVE.getDepthWorld(centerX, centerY),
                null,
                false,
            );
        }

        const drawFrontBoard = (c, wFace, dz) => {
            c.fillStyle = "#e2e8f0";
            c.fillRect(0, 0, wFace, dz);

            c.fillStyle = sp.bgColor || "#047857";
            c.fillRect(0.12, 0.12, wFace - 0.24, dz - 0.24);

            c.strokeStyle = "#f8fafc";
            c.lineWidth = 0.08;
            c.strokeRect(0.22, 0.22, wFace - 0.44, dz - 0.44);

            if (detail >= 1) {
                const tag = prop.routeTag || "VIA";
                c.fillStyle = "rgba(15, 23, 42, 0.42)";
                c.fillRect(0.32, 0.3, wFace - 0.64, dz * 0.24);

                c.fillStyle = sp.accentColor || "#fde047";
                c.font = `bold ${dz * 0.16}px JetBrains Mono, monospace`;
                c.textAlign = "center";
                c.textBaseline = "middle";
                c.fillText(tag, wFace * 0.5, 0.3 + dz * 0.12);

                const l1 = prop.line1 || "↑ Centro";
                const l2 = prop.line2;
                const maxTextW = wFace - 0.72;

                const fitText = (text, baseSize, yPos, color) => {
                    let fs = baseSize;
                    c.font = `bold ${fs}px Inter, sans-serif`;
                    const measured = c.measureText(text).width;
                    if (measured > maxTextW && measured > 0.01) {
                        fs *= maxTextW / measured;
                    }
                    c.font = `bold ${fs}px Inter, sans-serif`;
                    c.fillStyle = color;
                    c.textAlign = "center";
                    c.textBaseline = "middle";
                    c.fillText(text, wFace * 0.5, yPos);
                };

                if (l2) {
                    fitText(l1, dz * 0.22, dz * 0.52, "#ffffff");
                    fitText(l2, dz * 0.19, dz * 0.78, "#f1f5f9");
                } else {
                    fitText(l1, dz * 0.24, dz * 0.64, "#ffffff");
                }
            }
        };

        const drawBackBoard = (c, wFace, dz) => {
            c.fillStyle = "#1e293b";
            c.fillRect(0, 0, wFace, dz);
            c.fillStyle = "#475569";
            c.fillRect(0.15, dz * 0.28, wFace - 0.3, 0.12);
            c.fillRect(0.15, dz * 0.68, wFace - 0.3, 0.12);
        };

        ctx.save();
        ctx.translate(centerX, centerY);
        ctx.rotate(faceAng);
        renderer.drawBox3DFaces(
            ctx,
            -thickness * 0.5,
            -boardW * 0.5,
            thickness,
            boardW,
            zBase,
            zTop,
            extLocal,
            {
                noClip: true,
                topColor: "#cbd5e1",
                frontColor: sp.bgColor || "#047857",
                backColor: "#1e293b",
                leftColor: "#64748b",
                rightColor: "#475569",
                front: drawFrontBoard,
                back: drawBackBoard,
            },
        );
        ctx.restore();

        if (hasNightLight) {
            const lampZ = zTop + 0.18;
            const lampGX = centerX + fx * 0.55;
            const lampGY = centerY + fy * 0.55;
            const lx = lampGX + extX * lampZ;
            const ly = lampGY + extY * lampZ;
            light(0.65 * env.streetLightFactor, "#f8fafc", "sphere", 0, 5.2, {
                ctx,
                x: lx,
                y: ly,
                groundX: lampGX,
                groundY: lampGY,
                z: lampZ,
                depth: PERSPECTIVE.getDepthWorld(lampGX, lampGY),
                bloom: 0.32,
            });
        }
    }

    static renderProp(ctx, prop, renderer, env) {
        const sp = prop.sprite;
        const extX = PERSPECTIVE.EXT_X;
        const extY = PERSPECTIVE.EXT_Y;
        const scale = renderer.camera.getScale();
        const detail = scale > 3.5 ? 2 : scale > 1.2 ? 1 : 0;

        if (sp.kind === "L_POLE" || sp.kind === "T_POLE") {
            const H = sp.heightM;
            const topX = prop.x + extX * H;
            const topY = prop.y + extY * H;

            if (detail >= 1) {
                ctx.fillStyle = "rgba(0,0,0,0.26)";
                ctx.beginPath();
                ctx.ellipse(
                    prop.x + 0.14,
                    prop.y + 0.14,
                    sp.baseRadiusM * 2.1,
                    sp.baseRadiusM * 1.5,
                    0,
                    0,
                    Math.PI * 2,
                );
                ctx.fill();
            }

            ctx.fillStyle = "#334155";
            ctx.beginPath();
            ctx.arc(prop.x, prop.y, sp.baseRadiusM * 1.6, 0, Math.PI * 2);
            ctx.fill();

            ctx.strokeStyle = "#64748b";
            ctx.lineWidth = sp.baseRadiusM * 2;
            ctx.lineCap = "round";
            ctx.beginPath();
            ctx.moveTo(prop.x, prop.y);
            ctx.lineTo(topX, topY);
            ctx.stroke();

            if (detail >= 1) {
                ctx.strokeStyle = "#cbd5e1";
                ctx.lineWidth = sp.baseRadiusM * 0.55;
                ctx.beginPath();
                ctx.moveTo(prop.x - 0.025, prop.y);
                ctx.lineTo(topX - 0.025, topY);
                ctx.stroke();
            }

            const arms = sp.kind === "T_POLE" ? [-1, 1] : [1];
            const gridState = renderer.config.powerGrid
                ? renderer.config.powerGrid.getBairroPowerState(prop.bairroId)
                : { energized: true, voltageRatio: 1.0 };
            const lightIntensity =
                env && env.streetLightFactor > 0.02 && gridState.energized
                    ? env.streetLightFactor * gridState.voltageRatio * sp.lightPower
                    : 0;

            for (const dirSign of arms) {
                const bulbGroundX = prop.x + prop.armX * sp.armReachM * dirSign;
                const bulbGroundY = prop.y + prop.armY * sp.armReachM * dirSign;
                const tipX = topX + prop.armX * sp.armReachM * dirSign;
                const tipY = topY + prop.armY * sp.armReachM * dirSign;

                ctx.strokeStyle = "#94a3b8";
                ctx.lineWidth = 0.07;
                ctx.beginPath();
                ctx.moveTo(topX, topY);
                ctx.quadraticCurveTo(
                    topX + prop.armX * sp.armReachM * 0.45 * dirSign,
                    topY + prop.armY * sp.armReachM * 0.45 * dirSign - 0.12,
                    tipX,
                    tipY,
                );
                ctx.stroke();

                const armAng = Math.atan2(prop.armY * dirSign, prop.armX * dirSign);
                ctx.save();
                ctx.translate(tipX, tipY);
                ctx.rotate(armAng);
                ctx.fillStyle = "#1e293b";
                ctx.beginPath();
                ctx.roundRect(-0.22, -0.11, 0.52, 0.22, 0.07);
                ctx.fill();
                ctx.fillStyle = "#475569";
                ctx.beginPath();
                ctx.roundRect(-0.18, -0.08, 0.44, 0.16, 0.05);
                ctx.fill();

                if (lightIntensity > 0.02) {
                    lightFace(lightIntensity, sp.bulbColor, {
                        ctx,
                        x: -0.1,
                        y: -0.065,
                        w: 0.34,
                        h: 0.13,
                        radius: 0.04,
                        z: H,
                        depth: PERSPECTIVE.getDepthWorld(bulbGroundX, bulbGroundY),
                    });
                } else {
                    ctx.fillStyle = "#94a3b8";
                    ctx.beginPath();
                    ctx.roundRect(-0.1, -0.055, 0.32, 0.11, 0.03);
                    ctx.fill();
                }
                ctx.restore();

                if (lightIntensity > 0.02) {
                    const targetX = prop.x + prop.armX * (sp.armReachM + 2.8) * dirSign;
                    const targetY = prop.y + prop.armY * (sp.armReachM + 2.8) * dirSign;
                    const beamDx = targetX - tipX;
                    const beamDy = targetY - tipY;
                    const coneAngle = Math.atan2(beamDy, beamDx);
                    const coneDist = Math.max(12.5, Math.hypot(beamDx, beamDy) + 7.5);
                    const targetDepth = PERSPECTIVE.getDepthWorld(targetX, targetY);

                    light(
                        Math.min(1.45, lightIntensity * 1.4),
                        sp.bulbColor,
                        "cone",
                        coneAngle,
                        coneDist,
                        {
                            ctx,
                            x: tipX,
                            y: tipY,
                            groundX: bulbGroundX,
                            groundY: bulbGroundY,
                            z: 2.0,
                            depth: targetDepth,
                            spread: 0.94,
                            bloom: 0.68,
                            cutout: 1.0,
                        },
                    );

                    light(
                        lightIntensity * 0.95,
                        sp.bulbColor,
                        "sphere",
                        0,
                        sp.lightRadiusM * 0.72,
                        {
                            ctx,
                            x: targetX,
                            y: targetY,
                            groundX: targetX,
                            groundY: targetY,
                            z: 0.4,
                            depth: targetDepth,
                            bloom: 0.42,
                            cutout: 0.9,
                        },
                    );
                }
            }
            return;
        }

        if (sp.kind === "SIGNAL_L" || sp.kind === "SIGNAL_L_MULTI") {
            const H = sp.heightM;
            const topX = prop.x + extX * H;
            const topY = prop.y + extY * H;
            const headZ = sp.headHeightM;
            const headBaseX = prop.x + extX * headZ;
            const headBaseY = prop.y + extY * headZ;
            const reach = prop.spanM || sp.armReachM;

            ctx.fillStyle = "#1e293b";
            ctx.beginPath();
            ctx.arc(prop.x, prop.y, sp.baseRadiusM * 1.5, 0, Math.PI * 2);
            ctx.fill();

            ctx.strokeStyle = "#475569";
            ctx.lineWidth = sp.baseRadiusM * 1.85;
            ctx.lineCap = "round";
            ctx.beginPath();
            ctx.moveTo(prop.x, prop.y);
            ctx.lineTo(topX, topY);
            ctx.stroke();

            const tipX = headBaseX + prop.armX * reach;
            const tipY = headBaseY + prop.armY * reach;
            ctx.strokeStyle = "#64748b";
            ctx.lineWidth = sp.kind === "SIGNAL_L_MULTI" ? 0.11 : 0.095;
            ctx.beginPath();
            ctx.moveTo(headBaseX, headBaseY);
            ctx.lineTo(tipX, tipY);
            ctx.stroke();

            if (sp.kind === "SIGNAL_L_MULTI" && detail >= 1) {
                ctx.strokeStyle = "#94a3b8";
                ctx.lineWidth = 0.045;
                ctx.beginPath();
                ctx.moveTo(topX, topY);
                ctx.lineTo(
                    headBaseX + prop.armX * (reach * 0.72),
                    headBaseY + prop.armY * (reach * 0.72),
                );
                ctx.stroke();
            }

            const sigColor = prop.signalController
                ? prop.signalController.getLightForAxis(prop.signalAxis)
                : "GREEN";
            const fx = prop.faceX ?? -prop.armY;
            const fy = prop.faceY ?? prop.armX;
            const faceAng = Math.atan2(fy, fx);
            const cosA = Math.cos(faceAng);
            const sinA = Math.sin(faceAng);
            const extLocal = {
                x: extX * cosA + extY * sinA,
                y: -extX * sinA + extY * cosA,
            };

            const boxH = sp.boxHeightM || 1.02;
            const zTop = headZ + 0.12;
            const zBase = zTop - boxH;
            const offsets =
                prop.headOffsets && prop.headOffsets.length > 0
                    ? prop.headOffsets
                    : [reach * 0.72];

            offsets.forEach((off, idx) => {
                const gx = prop.x + prop.armX * off;
                const gy = prop.y + prop.armY * off;
                this.renderSignalBox3D(
                    ctx,
                    renderer,
                    sp,
                    gx,
                    gy,
                    zBase,
                    zTop,
                    faceAng,
                    extLocal,
                    sigColor,
                    fx,
                    fy,
                    detail,
                    idx === 0,
                );
            });
            return;
        }

        if (sp.kind === "SIGNAL_ARCH") {
            const pillarH = sp.pillarHeightM;
            const headZ = sp.headHeightM;
            const apexZ = sp.apexHeightM;

            this.renderArchTruss(
                ctx,
                prop.x,
                prop.y,
                prop.x2,
                prop.y2,
                pillarH,
                headZ,
                apexZ,
                sp.baseRadiusM,
                detail,
            );

            const sigColor = prop.signalController
                ? prop.signalController.getLightForAxis(prop.signalAxis)
                : "GREEN";
            const fx = prop.faceX ?? -prop.armY;
            const fy = prop.faceY ?? prop.armX;
            const faceAng = Math.atan2(fy, fx);
            const cosA = Math.cos(faceAng);
            const sinA = Math.sin(faceAng);
            const extLocal = {
                x: extX * cosA + extY * sinA,
                y: -extX * sinA + extY * cosA,
            };

            const boxH = sp.boxHeightM || 1.08;
            const zTop = headZ + 0.1;
            const zBase = zTop - boxH;
            const offsets = prop.headOffsets || [prop.spanM * 0.5];

            offsets.forEach((off) => {
                const gx = prop.x + prop.armX * off;
                const gy = prop.y + prop.armY * off;
                this.renderSignalBox3D(
                    ctx,
                    renderer,
                    sp,
                    gx,
                    gy,
                    zBase,
                    zTop,
                    faceAng,
                    extLocal,
                    sigColor,
                    fx,
                    fy,
                    detail,
                    true,
                );
            });
            return;
        }

        if (sp.kind === "SIGN_ARCH") {
            const pillarH = sp.pillarHeightM;
            const beamZ = sp.boardBottomM + 0.15;
            const apexZ = sp.apexHeightM;

            this.renderArchTruss(
                ctx,
                prop.x,
                prop.y,
                prop.x2,
                prop.y2,
                pillarH,
                beamZ,
                apexZ,
                sp.baseRadiusM,
                detail,
            );

            const off = prop.boardCenterOffset ?? prop.spanM * 0.5;
            const cx = prop.x + prop.armX * off;
            const cy = prop.y + prop.armY * off;

            this.renderDirectionalBoard3D(
                ctx,
                renderer,
                prop,
                sp,
                cx,
                cy,
                sp.boardBottomM,
                sp.boardBottomM + sp.boardHeightM,
                detail,
                env,
            );
            return;
        }

        if (sp.kind === "SIGN_CANTILEVER") {
            const H = sp.heightM;
            const topX = prop.x + extX * H;
            const topY = prop.y + extY * H;
            const armZ = sp.boardBottomM + sp.boardHeightM * 0.5;
            const armBaseX = prop.x + extX * armZ;
            const armBaseY = prop.y + extY * armZ;
            const reach = prop.spanM || sp.armReachM;

            ctx.fillStyle = "#1e293b";
            ctx.beginPath();
            ctx.arc(prop.x, prop.y, sp.baseRadiusM * 1.5, 0, Math.PI * 2);
            ctx.fill();

            ctx.strokeStyle = "#475569";
            ctx.lineWidth = sp.baseRadiusM * 1.9;
            ctx.lineCap = "round";
            ctx.beginPath();
            ctx.moveTo(prop.x, prop.y);
            ctx.lineTo(topX, topY);
            ctx.stroke();

            ctx.strokeStyle = "#94a3b8";
            ctx.lineWidth = 0.11;
            ctx.beginPath();
            ctx.moveTo(armBaseX, armBaseY);
            ctx.lineTo(
                armBaseX + prop.armX * reach,
                armBaseY + prop.armY * reach,
            );
            ctx.stroke();

            const off = prop.boardCenterOffset || reach * 0.65;
            this.renderDirectionalBoard3D(
                ctx,
                renderer,
                prop,
                sp,
                prop.x + prop.armX * off,
                prop.y + prop.armY * off,
                sp.boardBottomM,
                sp.boardBottomM + sp.boardHeightM,
                detail,
                env,
            );
            return;
        }

        if (sp.kind === "SIGN_POST_DIR") {
            const H = sp.heightM;
            const fx = prop.faceX ?? 0;
            const fy = prop.faceY ?? 1;
            const px = -fy;
            const py = fx;

            ctx.strokeStyle = "#cbd5e1";
            ctx.lineWidth = 0.095;
            ctx.lineCap = "round";
            ctx.beginPath();
            for (const sOff of [-0.95, 0.95]) {
                const bx = prop.x + px * sOff;
                const by = prop.y + py * sOff;
                ctx.moveTo(bx, by);
                ctx.lineTo(bx + extX * H, by + extY * H);
            }
            ctx.stroke();

            this.renderDirectionalBoard3D(
                ctx,
                renderer,
                prop,
                sp,
                prop.x,
                prop.y,
                sp.boardBottomM,
                sp.boardBottomM + sp.boardHeightM,
                detail,
                env,
            );
            return;
        }

        if (sp.kind === "SIGNAL_PED") {
            const boxD = sp.boxDepthM || 0.2;
            const boxW = sp.boxWidthM || 0.24;
            const boxH = sp.boxHeightM || 0.52;
            const zTop = sp.heightM;
            const zBase = zTop - boxH;
            const midZ = (zBase + zTop) * 0.5;

            const pedColor =
                prop.signalController && prop.cwMeta
                    ? prop.signalController.getPedestrianLightForCrosswalk(prop.cwMeta)
                    : "GREEN";
            const pedOn = pedColor === "GREEN" ? "#22c55e" : "#ef4444";

            ctx.fillStyle = "#1e293b";
            ctx.beginPath();
            ctx.arc(prop.x, prop.y, 0.085, 0, Math.PI * 2);
            ctx.fill();

            ctx.strokeStyle = "#475569";
            ctx.lineWidth = 0.09;
            ctx.lineCap = "round";
            ctx.beginPath();
            ctx.moveTo(prop.x, prop.y);
            ctx.lineTo(prop.x + extX * zBase, prop.y + extY * zBase);
            ctx.stroke();

            const fx = prop.faceX ?? 0;
            const fy = prop.faceY ?? 1;
            const faceAng = Math.atan2(fy, fx);
            const cosA = Math.cos(faceAng);
            const sinA = Math.sin(faceAng);
            const extLocal = {
                x: extX * cosA + extY * sinA,
                y: -extX * sinA + extY * cosA,
            };

            const lensGX = prop.x + fx * (boxD * 0.6);
            const lensGY = prop.y + fy * (boxD * 0.6);
            const lensDepth = PERSPECTIVE.getDepthWorld(lensGX, lensGY);

            if (Environment.active) {
                Environment.active.registerOrientedOccluder(
                    prop.x,
                    prop.y,
                    boxD,
                    boxW,
                    faceAng,
                    zBase,
                    zTop,
                    PERSPECTIVE.getDepthWorld(prop.x, prop.y),
                    null,
                    false,
                );
            }

            const drawPedFace = (c, wFace, dz) => {
                c.fillStyle = "#090d14";
                c.fillRect(0, 0, wFace, dz);
                c.strokeStyle = "#475569";
                c.lineWidth = 0.025;
                c.strokeRect(0.012, 0.012, wFace - 0.024, dz - 0.024);

                const rL = wFace * 0.25;
                if (pedColor === "RED") {
                    lightFace(1.0, "#ef4444", {
                        ctx: c,
                        shape: "circle",
                        x: wFace * 0.5,
                        y: dz * 0.28,
                        r: rL,
                        alwaysEmissive: true,
                        z: midZ,
                        depth: lensDepth,
                    });
                } else {
                    c.fillStyle = "#450a0a";
                    c.beginPath();
                    c.arc(wFace * 0.5, dz * 0.28, rL, 0, Math.PI * 2);
                    c.fill();
                }

                if (pedColor === "GREEN") {
                    lightFace(1.0, "#22c55e", {
                        ctx: c,
                        shape: "circle",
                        x: wFace * 0.5,
                        y: dz * 0.72,
                        r: rL,
                        alwaysEmissive: true,
                        z: midZ,
                        depth: lensDepth,
                    });
                } else {
                    c.fillStyle = "#052e16";
                    c.beginPath();
                    c.arc(wFace * 0.5, dz * 0.72, rL, 0, Math.PI * 2);
                    c.fill();
                }
            };

            ctx.save();
            ctx.translate(prop.x, prop.y);
            ctx.rotate(faceAng);
            renderer.drawBox3DFaces(
                ctx,
                -boxD * 0.5,
                -boxW * 0.5,
                boxD,
                boxW,
                zBase,
                zTop,
                extLocal,
                {
                    topColor: "#334155",
                    backColor: "#111827",
                    leftColor: "#1e293b",
                    rightColor: "#0f172a",
                    front: drawPedFace,
                },
            );
            ctx.restore();

            const bloomX = lensGX + extX * midZ;
            const bloomY = lensGY + extY * midZ;
            light(0.45, pedOn, "sphere", 0, 2.8, {
                ctx,
                x: bloomX,
                y: bloomY,
                groundX: lensGX,
                groundY: lensGY,
                z: midZ,
                depth: lensDepth,
                bloom: 0.38,
                alwaysOn: true,
            });
            light(0.32, pedOn, "cone", faceAng, 4.5, {
                ctx,
                x: bloomX,
                y: bloomY,
                groundX: lensGX + fx * 1.4,
                groundY: lensGY + fy * 1.4,
                z: midZ * 0.6,
                depth: PERSPECTIVE.getDepthWorld(
                    lensGX + fx * 1.4,
                    lensGY + fy * 1.4,
                ),
                spread: 0.7,
                bloom: 0.28,
                cutout: 0.5,
                alwaysOn: true,
            });
            return;
        }

        if (sp.kind === "FENCE") {
            const h = sp.heightM;
            const dx = prop.x2 - prop.x1;
            const dy = prop.y2 - prop.y1;
            const len = Math.hypot(dx, dy);
            if (len * scale < 1.2) {
                FaceCuller.stats.culledFaces++;
                return;
            }

            const topX1 = prop.x1 + extX * h;
            const topY1 = prop.y1 + extY * h;
            const topX2 = prop.x2 + extX * h;
            const topY2 = prop.y2 + extY * h;

            if (detail >= 1) {
                ctx.strokeStyle = "rgba(0,0,0,0.28)";
                ctx.lineWidth = 0.25;
                ctx.beginPath();
                ctx.moveTo(prop.x1, prop.y1);
                ctx.lineTo(prop.x2, prop.y2);
                ctx.stroke();
            }

            const projectedAreaPx =
                Math.abs(dx * (extY * h) - dy * (extX * h)) * scale * scale;
            if (projectedAreaPx >= 1.0) {
                ctx.fillStyle = "rgba(100, 116, 139, 0.55)";
                ctx.beginPath();
                ctx.moveTo(prop.x1, prop.y1);
                ctx.lineTo(prop.x2, prop.y2);
                ctx.lineTo(topX2, topY2);
                ctx.lineTo(topX1, topY1);
                ctx.closePath();
                ctx.fill();
            }

            ctx.strokeStyle = "#94a3b8";
            ctx.lineWidth = 0.08;
            ctx.beginPath();
            ctx.moveTo(topX1, topY1);
            ctx.lineTo(topX2, topY2);
            ctx.stroke();

            if (detail >= 1) {
                ctx.strokeStyle = "#475569";
                ctx.lineWidth = 0.07;
                const posts = Math.max(2, Math.round(len / 3.0));
                ctx.beginPath();
                for (let i = 0; i <= posts; i++) {
                    const u = i / posts;
                    const px = prop.x1 + dx * u;
                    const py = prop.y1 + dy * u;
                    ctx.moveTo(px, py);
                    ctx.lineTo(px + extX * h, py + extY * h);
                }
                ctx.stroke();
            }
        }
    }
}
