import { CONSTANTS } from "../core/global_constants.js";

export class ArcSegment {
  constructor(id, kind, p0, p1, p2, p3, meta = {}) {
    this.id = id;
    this.kind = kind;
    this.p0 = p0;
    this.p1 = p1;
    this.p2 = p2;
    this.p3 = p3;
    this.meta = meta;

    this.samples = 40;
    this.lut = [];
    let accLen = 0;
    let prev = p0;
    this.lut.push({
      t: 0,
      s: 0,
      x: p0.x,
      y: p0.y,
      angle: Math.atan2(p1.y - p0.y, p1.x - p0.x),
    });

    for (let i = 1; i <= this.samples; i++) {
      const t = i / this.samples;
      const pt = this.evalRaw(t);
      accLen += Math.hypot(pt.x - prev.x, pt.y - prev.y);
      this.lut.push({ t, s: accLen, x: pt.x, y: pt.y, angle: pt.angle });
      prev = pt;
    }
    this.length = Math.max(1.0, accLen);
  }

  evalRaw(t) {
    const u = 1 - t;
    const tt = t * t;
    const uu = u * u;
    const uuu = uu * u;
    const ttt = tt * t;

    const x =
      uuu * this.p0.x +
      3 * uu * t * this.p1.x +
      3 * u * tt * this.p2.x +
      ttt * this.p3.x;
    const y =
      uuu * this.p0.y +
      3 * uu * t * this.p1.y +
      3 * u * tt * this.p2.y +
      ttt * this.p3.y;

    const dx =
      3 * uu * (this.p1.x - this.p0.x) +
      6 * u * t * (this.p2.x - this.p1.x) +
      3 * tt * (this.p3.x - this.p2.x);
    const dy =
      3 * uu * (this.p1.y - this.p0.y) +
      6 * u * t * (this.p2.y - this.p1.y) +
      3 * tt * (this.p3.y - this.p2.y);

    const angle =
      Math.hypot(dx, dy) > 1e-4
        ? Math.atan2(dy, dx)
        : Math.atan2(this.p3.y - this.p0.y, this.p3.x - this.p0.x);

    return { x, y, angle };
  }

  sampleAtDistance(distMeters) {
    const clamped = Math.max(0, Math.min(this.length, distMeters));
    for (let i = 0; i < this.lut.length - 1; i++) {
      const a = this.lut[i];
      const b = this.lut[i + 1];
      if (clamped >= a.s && clamped <= b.s) {
        const span = Math.max(1e-5, b.s - a.s);
        const alpha = (clamped - a.s) / span;
        const x = a.x + (b.x - a.x) * alpha;
        const y = a.y + (b.y - a.y) * alpha;
        let diff = b.angle - a.angle;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        const angle = a.angle + diff * alpha;
        return { x, y, angle };
      }
    }
    const last = this.lut[this.lut.length - 1];
    return { x: last.x, y: last.y, angle: last.angle };
  }
}

export class NavigationNetwork {
  constructor(worldConfig) {
    this.config = worldConfig;
    this.isHorizontal = worldConfig.mainOrientation === "H";
    this.curveCache = new Map();
    this.nodes = [];
    this.deadEndNodes = worldConfig.deadEndNodes || [];
    this.deadEndSegments = worldConfig.deadEndSegments || [];
    this.buildStaticIntersectionNodes();
    this.buildBusTerminalPatioCurves();
  }

  toWorld(s, d) {
    return this.isHorizontal ? { x: s, y: d } : { x: d, y: s };
  }

  toLocal(x, y) {
    return this.isHorizontal ? { s: x, d: y } : { s: y, d: x };
  }

  getMainLaneOffset(dir, laneIdx) {
    const halfMed = CONSTANTS.MEDIAN_WIDTH / 2;
    const sideSign = this.isHorizontal ? dir : -dir;
    return sideSign * (halfMed + (laneIdx + 0.5) * CONSTANTS.LANE_WIDTH);
  }

  getBranchLaneOffset(branch, flowType, laneIdx) {
    const offsetFromCenter = (laneIdx + 0.5) * CONSTANTS.LANE_WIDTH;
    const travelDir = branch.dir * flowType;
    const sideSign = this.isHorizontal ? -travelDir : travelDir;
    return branch.mainPos + sideSign * offsetFromCenter;
  }

  getExpLaneOffset(segDir, laneIdx) {
    return (
      segDir *
      (CONSTANTS.EXP_HALF_MEDIAN + (laneIdx + 0.5) * CONSTANTS.LANE_WIDTH)
    );
  }

  getExpSegmentWorldPos(seg, t, latOffset) {
    return {
      x: seg.nodeA.x + seg.ux * t + seg.nx * latOffset,
      y: seg.nodeA.y + seg.uy * t + seg.ny * latOffset,
    };
  }

  getAveLaneOffset(cfg, segDir, laneIdx) {
    if (cfg.oneWay) {
      return (
        segDir *
        ((laneIdx - (cfg.lanesPerDir - 1) / 2) * CONSTANTS.LANE_WIDTH)
      );
    }
    const halfMed = cfg.medianWidth / 2;
    return segDir * (halfMed + (laneIdx + 0.5) * CONSTANTS.LANE_WIDTH);
  }

  getAveSegmentWorldPos(seg, t, latOffset) {
    return {
      x: seg.nodeA.x + seg.ux * t + seg.nx * latOffset,
      y: seg.nodeA.y + seg.uy * t + seg.ny * latOffset,
    };
  }

  getBikeLaneOffset(seg, bikeDir) {
    const worldRightSign = this.isHorizontal ? 1 : -1;
    const bikeCenterSD =
      seg.bikeSide *
      (seg.cfg.asphaltHalf +
        CONSTANTS.BIKE_DIVIDER_WIDTH +
        CONSTANTS.BIKE_HALF_WIDTH);
    const bikeCenterWorld = worldRightSign * bikeCenterSD;
    return bikeCenterWorld + bikeDir * (CONSTANTS.BIKE_LANE_WIDTH * 0.5);
  }

  buildStaticIntersectionNodes() {
    this.nodes = [];
    for (const inter of this.config.getIntersections()) {
      const edgeD = inter.dir * this.config.mainHalfRoadway;
      for (const mainDir of [-1, 1]) {
        for (let ml = 0; ml < this.config.mainLanesPerDir; ml++) {
          const dStart = this.getMainLaneOffset(mainDir, ml);
          const sBranch = this.getBranchLaneOffset(inter, 1, 0);
          const sStart = sBranch - mainDir * (inter.halfRoadway + 14.0);
          const pt = this.toWorld(sStart, dStart);
          this.nodes.push({
            id: `N_${inter.type}_IN_D${mainDir}_L${ml}`,
            kind: "EXIT_RAMP",
            x: pt.x,
            y: pt.y,
          });
        }
      }
      for (let bl = 0; bl < inter.lanesPerDir; bl++) {
        const sBranch = this.getBranchLaneOffset(inter, -1, bl);
        const pt = this.toWorld(sBranch, edgeD + inter.dir * 12.6);
        this.nodes.push({
          id: `N_${inter.type}_MERGE_L${bl}`,
          kind: "MERGE_ENTRY",
          x: pt.x,
          y: pt.y,
        });
      }
    }

    for (const en of this.config.expNodes) {
      this.nodes.push({
        id: en.id,
        kind: en.kind,
        x: en.x,
        y: en.y,
      });
    }

    for (const an of this.config.aveNodes) {
      this.nodes.push({
        id: an.id,
        kind: an.kind,
        x: an.x,
        y: an.y,
      });
    }
  }

  buildBusTerminalPatioCurves() {
    const term = this.config.busTerminal;
    if (!term || !term.patioStepSpecs) return;
    term.patioSteps = term.patioStepSpecs.map((sp) => {
      if (sp.kind === "LINE") {
        const dx = sp.p1.x - sp.p0.x;
        const dy = sp.p1.y - sp.p0.y;
        const length = Math.max(0.5, Math.hypot(dx, dy));
        return {
          kind: "LINE",
          isBayLane: !!sp.isBayLane,
          p0: sp.p0,
          p1: sp.p1,
          length,
          ux: dx / length,
          uy: dy / length,
          angle: Math.atan2(dy, dx),
        };
      }
      const arc = this.buildOrthogonalArc(
        sp.key,
        "TERMINAL_PATIO",
        sp.p0,
        sp.t0,
        sp.p1,
        sp.t1,
        true,
      );
      return {
        kind: "ARC",
        arc,
        length: arc.length,
      };
    });
  }

  buildOrthogonalArc(
    key,
    kind,
    pStart,
    tStart,
    pEnd,
    tEnd,
    isExactCorner = false,
  ) {
    if (this.curveCache.has(key)) return this.curveCache.get(key);

    const dot = tStart.x * tEnd.x + tStart.y * tEnd.y;
    const dx = pEnd.x - pStart.x;
    const dy = pEnd.y - pStart.y;
    const chord = Math.hypot(dx, dy);
    let p1, p2;

    if (dot > 0.85) {
      const fwdDist = Math.max(
        4.0,
        dx * tStart.x + dy * tStart.y || chord,
      );
      const h = fwdDist / 3;
      p1 = { x: pStart.x + tStart.x * h, y: pStart.y + tStart.y * h };
      p2 = { x: pEnd.x - tEnd.x * h, y: pEnd.y - tEnd.y * h };
    } else if (dot < -0.85) {
      const h = Math.max(6.0, chord * 0.65);
      p1 = { x: pStart.x + tStart.x * h, y: pStart.y + tStart.y * h };
      p2 = { x: pEnd.x - tEnd.x * h, y: pEnd.y - tEnd.y * h };
    } else {
      const denom = tStart.x * tEnd.y - tStart.y * tEnd.x;
      const alpha =
        Math.abs(denom) > 1e-5 ? (dx * tEnd.y - dy * tEnd.x) / denom : -1;
      const beta =
        Math.abs(denom) > 1e-5
          ? (tStart.x * dy - tStart.y * dx) / denom
          : -1;

      if (alpha > 1.0 && beta > 1.0) {
        const factor = isExactCorner ? 0.55228475 : 0.58;
        p1 = {
          x: pStart.x + tStart.x * (alpha * factor),
          y: pStart.y + tStart.y * (alpha * factor),
        };
        p2 = {
          x: pEnd.x - tEnd.x * (beta * factor),
          y: pEnd.y - tEnd.y * (beta * factor),
        };
      } else {
        const h = Math.max(2.5, Math.min(10.0, chord * 0.36));
        p1 = { x: pStart.x + tStart.x * h, y: pStart.y + tStart.y * h };
        p2 = { x: pEnd.x - tEnd.x * h, y: pEnd.y - tEnd.y * h };
      }
    }

    const seg = new ArcSegment(key, kind, pStart, p1, p2, pEnd);
    this.curveCache.set(key, seg);
    return seg;
  }

  buildUTurnCurve(uTurn, fromDir) {
    const key = `UT_${uTurn.id}_${fromDir}`;
    if (this.curveCache.has(key)) return this.curveCache.get(key);

    const toDir = -fromDir;
    const dStart = this.getMainLaneOffset(fromDir, 0);
    const dEnd = this.getMainLaneOffset(toDir, 0);

    const sEnter = uTurn.pos - fromDir * (uTurn.length * 0.42);
    const sApex = uTurn.pos + fromDir * (uTurn.length * 0.46);
    const sExit = uTurn.pos - fromDir * (uTurn.length * 0.42);

    const p0 = this.toWorld(sEnter, dStart);
    const p1 = this.toWorld(sApex, dStart);
    const p2 = this.toWorld(sApex, dEnd);
    const p3 = this.toWorld(sExit, dEnd);

    const seg = new ArcSegment(key, "UTURN", p0, p1, p2, p3, {
      uTurnId: uTurn.id,
      fromDir,
    });
    this.curveCache.set(key, seg);
    return seg;
  }

  buildExpUTurnCurve(uTurn, fromSegDir) {
    const key = `EUT_${uTurn.id}_${fromSegDir}`;
    if (this.curveCache.has(key)) return this.curveCache.get(key);

    const seg = uTurn.seg;
    const toSegDir = -fromSegDir;
    const latStart = this.getExpLaneOffset(fromSegDir, 0);
    const latEnd = this.getExpLaneOffset(toSegDir, 0);

    const tEnter = uTurn.t - fromSegDir * (uTurn.length * 0.42);
    const tApex = uTurn.t + fromSegDir * (uTurn.length * 0.46);

    const p0 = this.getExpSegmentWorldPos(seg, tEnter, latStart);
    const p1 = this.getExpSegmentWorldPos(seg, tApex, latStart);
    const p2 = this.getExpSegmentWorldPos(seg, tApex, latEnd);
    const p3 = this.getExpSegmentWorldPos(seg, tEnter, latEnd);

    const curve = new ArcSegment(key, "EXP_UTURN", p0, p1, p2, p3, {
      uTurnId: uTurn.id,
      fromSegDir,
    });
    this.curveCache.set(key, curve);
    return curve;
  }

  buildBranchTurnCurve(branch, mode, mainDir, mainLane, branchLane) {
    const key = `BR_${branch.type}_${mode}_D${mainDir}_ML${mainLane}_BL${branchLane}`;
    if (this.curveCache.has(key)) return this.curveCache.get(key);

    const edgeD = branch.dir * this.config.mainHalfRoadway;
    const turnMargin = 14.0;

    if (mode === "MAIN_TO_BRANCH") {
      const dStart = this.getMainLaneOffset(mainDir, mainLane);
      const sBranch = this.getBranchLaneOffset(branch, 1, branchLane);
      const sStart =
        sBranch - mainDir * (branch.halfRoadway + turnMargin);
      const dEnd = edgeD + branch.dir * (turnMargin * 0.9);

      const p0 = this.toWorld(sStart, dStart);
      const p1 = this.toWorld(sBranch, dStart);
      const p2 = this.toWorld(
        sBranch,
        dStart + branch.dir * (Math.abs(dEnd - dStart) * 0.55),
      );
      const p3 = this.toWorld(sBranch, dEnd);

      const seg = new ArcSegment(key, "MAIN_TO_BRANCH", p0, p1, p2, p3, {
        branchType: branch.type,
      });
      this.curveCache.set(key, seg);
      return seg;
    } else {
      const sBranch = this.getBranchLaneOffset(branch, -1, branchLane);
      const dStart = edgeD + branch.dir * (turnMargin * 0.9);
      const dEnd = this.getMainLaneOffset(mainDir, mainLane);
      const sEnd = sBranch + mainDir * (branch.halfRoadway + turnMargin);

      const p0 = this.toWorld(sBranch, dStart);
      const p1 = this.toWorld(sBranch, dEnd);
      const p2 = this.toWorld(
        sBranch + mainDir * (Math.abs(sEnd - sBranch) * 0.55),
        dEnd,
      );
      const p3 = this.toWorld(sEnd, dEnd);

      const seg = new ArcSegment(key, "BRANCH_TO_MAIN", p0, p1, p2, p3, {
        branchType: branch.type,
      });
      this.curveCache.set(key, seg);
      return seg;
    }
  }

  buildExpCornerCurve(node, fromConn, toConn, lane) {
    const key = `EC_${node.id}_${fromConn.seg.id}_to_${toConn.seg.id}_L${lane}`;
    if (this.curveCache.has(key)) return this.curveCache.get(key);

    const inSeg = fromConn.seg;
    const outSeg = toConn.seg;
    const inSegDir = -fromConn.segDirFromNode;
    const outSegDir = toConn.segDirFromNode;
    const trim = node.trimExp;

    const tIn = inSegDir === 1 ? inSeg.length - trim : trim;
    const tOut = outSegDir === 1 ? trim : outSeg.length - trim;

    const latIn = this.getExpLaneOffset(inSegDir, lane);
    const latOut = this.getExpLaneOffset(outSegDir, lane);

    const pStart = this.getExpSegmentWorldPos(inSeg, tIn, latIn);
    const pEnd = this.getExpSegmentWorldPos(outSeg, tOut, latOut);
    const tStart = { x: inSeg.ux * inSegDir, y: inSeg.uy * inSegDir };
    const tEnd = { x: outSeg.ux * outSegDir, y: outSeg.uy * outSegDir };

    return this.buildOrthogonalArc(
      key,
      "EXP_TURN",
      pStart,
      tStart,
      pEnd,
      tEnd,
      node.kind === "CORNER_90",
    );
  }

  buildMainToExpCurve(node, mainDir, mainLane, expLane) {
    const conn = node.connections[0];
    const seg = conn.seg;
    const outSegDir = conn.segDirFromNode;
    const key = `M2E_${node.id}_D${mainDir}_ML${mainLane}_EL${expLane}`;
    if (this.curveCache.has(key)) return this.curveCache.get(key);

    const sStart = node.s - mainDir * node.trimMain;
    const dStart = this.getMainLaneOffset(mainDir, mainLane);
    const pStart = this.toWorld(sStart, dStart);
    const tStart = this.toWorld(mainDir, 0);

    const tOut =
      outSegDir === 1 ? node.trimExp : seg.length - node.trimExp;
    const latOut = this.getExpLaneOffset(outSegDir, expLane);
    const pEnd = this.getExpSegmentWorldPos(seg, tOut, latOut);
    const tEnd = { x: seg.ux * outSegDir, y: seg.uy * outSegDir };

    return this.buildOrthogonalArc(
      key,
      "EXP_TURN",
      pStart,
      tStart,
      pEnd,
      tEnd,
      false,
    );
  }

  buildExpToMainCurve(node, expLane, mainDir, mainLane) {
    const conn = node.connections[0];
    const seg = conn.seg;
    const inSegDir = -conn.segDirFromNode;
    const key = `E2M_${node.id}_EL${expLane}_D${mainDir}_ML${mainLane}`;
    if (this.curveCache.has(key)) return this.curveCache.get(key);

    const tIn = inSegDir === 1 ? seg.length - node.trimExp : node.trimExp;
    const latIn = this.getExpLaneOffset(inSegDir, expLane);
    const pStart = this.getExpSegmentWorldPos(seg, tIn, latIn);
    const tStart = { x: seg.ux * inSegDir, y: seg.uy * inSegDir };

    const sEnd = node.s + mainDir * node.trimMain;
    const dEnd = this.getMainLaneOffset(mainDir, mainLane);
    const pEnd = this.toWorld(sEnd, dEnd);
    const tEnd = this.toWorld(mainDir, 0);

    return this.buildOrthogonalArc(
      key,
      "EXP_TURN",
      pStart,
      tStart,
      pEnd,
      tEnd,
      false,
    );
  }

  buildExpToBranchCurve(node, fromConn, expLane, flowOut, branchLane) {
    const seg = fromConn.seg;
    const inSegDir = -fromConn.segDirFromNode;
    const branch = node.branch;
    const key = `E2B_${node.id}_${seg.id}_EL${expLane}_F${flowOut}_BL${branchLane}`;
    if (this.curveCache.has(key)) return this.curveCache.get(key);

    const tIn = inSegDir === 1 ? seg.length - node.trimExp : node.trimExp;
    const latIn = this.getExpLaneOffset(inSegDir, expLane);
    const pStart = this.getExpSegmentWorldPos(seg, tIn, latIn);
    const tStart = { x: seg.ux * inSegDir, y: seg.uy * inSegDir };

    const travelDir = branch.dir * flowOut;
    const sBranch = this.getBranchLaneOffset(branch, flowOut, branchLane);
    const dEnd = node.d + travelDir * node.trimBranch;
    const pEnd = this.toWorld(sBranch, dEnd);
    const tEnd = this.toWorld(0, travelDir);

    return this.buildOrthogonalArc(
      key,
      "CROSS_TURN",
      pStart,
      tStart,
      pEnd,
      tEnd,
      false,
    );
  }

  buildBranchToExpCurve(node, flowIn, branchLane, toConn, expLane) {
    const seg = toConn.seg;
    const outSegDir = toConn.segDirFromNode;
    const branch = node.branch;
    const key = `B2E_${node.id}_F${flowIn}_BL${branchLane}_${seg.id}_EL${expLane}`;
    if (this.curveCache.has(key)) return this.curveCache.get(key);

    const travelDir = branch.dir * flowIn;
    const sBranch = this.getBranchLaneOffset(branch, flowIn, branchLane);
    const dStart = node.d - travelDir * node.trimBranch;
    const pStart = this.toWorld(sBranch, dStart);
    const tStart = this.toWorld(0, travelDir);

    const tOut =
      outSegDir === 1 ? node.trimExp : seg.length - node.trimExp;
    const latOut = this.getExpLaneOffset(outSegDir, expLane);
    const pEnd = this.getExpSegmentWorldPos(seg, tOut, latOut);
    const tEnd = { x: seg.ux * outSegDir, y: seg.uy * outSegDir };

    return this.buildOrthogonalArc(
      key,
      "CROSS_TURN",
      pStart,
      tStart,
      pEnd,
      tEnd,
      false,
    );
  }

  buildAveCornerCurve(node, fromConn, toConn, inLane, outLane) {
    const key = `AC_${node.id}_${fromConn.seg.id}_to_${toConn.seg.id}_IL${inLane}_OL${outLane}`;
    if (this.curveCache.has(key)) return this.curveCache.get(key);

    const inSeg = fromConn.seg;
    const outSeg = toConn.seg;
    const inDir = -fromConn.segDirFromNode;
    const outDir = toConn.segDirFromNode;

    const trimIn = fromConn.trimVal || 10;
    const trimOut = toConn.trimVal || 10;
    const tIn = inDir === 1 ? inSeg.length - trimIn : trimIn;
    const tOut = outDir === 1 ? trimOut : outSeg.length - trimOut;

    const latIn = this.getAveLaneOffset(inSeg.cfg, inDir, inLane);
    const latOut = this.getAveLaneOffset(outSeg.cfg, outDir, outLane);

    const pStart = this.getAveSegmentWorldPos(inSeg, tIn, latIn);
    const pEnd = this.getAveSegmentWorldPos(outSeg, tOut, latOut);
    const tStart = { x: inSeg.ux * inDir, y: inSeg.uy * inDir };
    const tEnd = { x: outSeg.ux * outDir, y: outSeg.uy * outDir };

    return this.buildOrthogonalArc(
      key,
      "AVE_TURN",
      pStart,
      tStart,
      pEnd,
      tEnd,
      node.kind === "AVE_CORNER_90",
    );
  }

  buildBikeCornerCurve(node, fromConn, toConn) {
    const key = `BC_${node.id}_${fromConn.seg.id}_to_${toConn.seg.id}`;
    if (this.curveCache.has(key)) return this.curveCache.get(key);

    const inSeg = fromConn.seg;
    const outSeg = toConn.seg;
    const inDir = -fromConn.segDirFromNode;
    const outDir = toConn.segDirFromNode;

    const trimIn = fromConn.trimVal || fromConn.geoTrim || 10;
    const trimOut = toConn.trimVal || toConn.geoTrim || 10;
    const tIn = inDir === 1 ? inSeg.length - trimIn : trimIn;
    const tOut = outDir === 1 ? trimOut : outSeg.length - trimOut;

    const latIn = this.getBikeLaneOffset(inSeg, inDir);
    const latOut = this.getBikeLaneOffset(outSeg, outDir);

    const pStart = this.getAveSegmentWorldPos(inSeg, tIn, latIn);
    const pEnd = this.getAveSegmentWorldPos(outSeg, tOut, latOut);
    const tStart = { x: inSeg.ux * inDir, y: inSeg.uy * inDir };
    const tEnd = { x: outSeg.ux * outDir, y: outSeg.uy * outDir };

    return this.buildOrthogonalArc(
      key,
      "BIKE_TURN",
      pStart,
      tStart,
      pEnd,
      tEnd,
      node.kind === "AVE_CORNER_90",
    );
  }

  buildDeadEndTurnaroundCurve(node, fromConn, inLane, outLane) {
    const key = `DEADEND_${node.id}_${fromConn.seg.id}_IL${inLane}_OL${outLane}`;
    if (this.curveCache.has(key)) return this.curveCache.get(key);

    const seg = fromConn.seg;
    const inDir = -fromConn.segDirFromNode;
    const outDir = fromConn.segDirFromNode;
    const trim = fromConn.trimVal || 12;

    const tIn = inDir === 1 ? seg.length - trim : trim;
    const tOut = outDir === 1 ? trim : seg.length - trim;

    const latIn = this.getAveLaneOffset(seg.cfg, inDir, inLane);
    const latOut = this.getAveLaneOffset(seg.cfg, outDir, outLane);

    const p0 = this.getAveSegmentWorldPos(seg, tIn, latIn);
    const p3 = this.getAveSegmentWorldPos(seg, tOut, latOut);

    const pushDist = Math.max(6.0, trim * 0.72);
    const tx = seg.ux * inDir;
    const ty = seg.uy * inDir;
    const p1 = { x: p0.x + tx * pushDist, y: p0.y + ty * pushDist };
    const p2 = { x: p3.x + tx * pushDist, y: p3.y + ty * pushDist };

    const curve = new ArcSegment(key, "CUL_DE_SAC_UTURN", p0, p1, p2, p3);
    this.curveCache.set(key, curve);
    return curve;
  }

  buildAveToMainCurve(node, fromConn, aveLane, mainDir, mainLane) {
    const seg = fromConn.seg;
    const inDir = -fromConn.segDirFromNode;
    const trimIn = fromConn.trimVal || 20;
    const trimMain = seg.cfg.asphaltHalf + CONSTANTS.FILLET_RADIUS + 4.0;
    const key = `A2M_${node.id}_${seg.id}_AL${aveLane}_D${mainDir}_ML${mainLane}`;
    if (this.curveCache.has(key)) return this.curveCache.get(key);

    const tIn = inDir === 1 ? seg.length - trimIn : trimIn;
    const latIn = this.getAveLaneOffset(seg.cfg, inDir, aveLane);
    const pStart = this.getAveSegmentWorldPos(seg, tIn, latIn);
    const tStart = { x: seg.ux * inDir, y: seg.uy * inDir };

    const sEnd = node.s + mainDir * trimMain;
    const dEnd = this.getMainLaneOffset(mainDir, mainLane);
    const pEnd = this.toWorld(sEnd, dEnd);
    const tEnd = this.toWorld(mainDir, 0);

    return this.buildOrthogonalArc(
      key,
      "AVE_TURN",
      pStart,
      tStart,
      pEnd,
      tEnd,
      false,
    );
  }

  buildMainToAveCurve(node, mainDir, mainLane, toConn, aveLane) {
    const seg = toConn.seg;
    const outDir = toConn.segDirFromNode;
    const trimOut = toConn.trimVal || 20;
    const trimMain = seg.cfg.asphaltHalf + CONSTANTS.FILLET_RADIUS + 4.0;
    const key = `M2A_${node.id}_D${mainDir}_ML${mainLane}_${seg.id}_AL${aveLane}`;
    if (this.curveCache.has(key)) return this.curveCache.get(key);

    const sStart = node.s - mainDir * trimMain;
    const dStart = this.getMainLaneOffset(mainDir, mainLane);
    const pStart = this.toWorld(sStart, dStart);
    const tStart = this.toWorld(mainDir, 0);

    const tOut = outDir === 1 ? trimOut : seg.length - trimOut;
    const latOut = this.getAveLaneOffset(seg.cfg, outDir, aveLane);
    const pEnd = this.getAveSegmentWorldPos(seg, tOut, latOut);
    const tEnd = { x: seg.ux * outDir, y: seg.uy * outDir };

    return this.buildOrthogonalArc(
      key,
      "AVE_TURN",
      pStart,
      tStart,
      pEnd,
      tEnd,
      false,
    );
  }

  buildAveToBranchCurve(node, fromConn, aveLane, flowOut, branchLane) {
    const seg = fromConn.seg;
    const inDir = -fromConn.segDirFromNode;
    const branch = node.branch;
    const trimIn = fromConn.trimVal || 20;
    const trimBranch =
      seg.cfg.asphaltHalf + CONSTANTS.FILLET_RADIUS + 4.0;
    const key = `A2B_${node.id}_${seg.id}_AL${aveLane}_F${flowOut}_BL${branchLane}`;
    if (this.curveCache.has(key)) return this.curveCache.get(key);

    const tIn = inDir === 1 ? seg.length - trimIn : trimIn;
    const latIn = this.getAveLaneOffset(seg.cfg, inDir, aveLane);
    const pStart = this.getAveSegmentWorldPos(seg, tIn, latIn);
    const tStart = { x: seg.ux * inDir, y: seg.uy * inDir };

    const travelDir = branch.dir * flowOut;
    const sBranch = this.getBranchLaneOffset(branch, flowOut, branchLane);
    const dEnd = node.d + travelDir * trimBranch;
    const pEnd = this.toWorld(sBranch, dEnd);
    const tEnd = this.toWorld(0, travelDir);

    return this.buildOrthogonalArc(
      key,
      "AVE_TURN",
      pStart,
      tStart,
      pEnd,
      tEnd,
      false,
    );
  }

  buildBranchToAveCurve(node, flowIn, branchLane, toConn, aveLane) {
    const seg = toConn.seg;
    const outDir = toConn.segDirFromNode;
    const branch = node.branch;
    const trimOut = toConn.trimVal || 20;
    const trimBranch =
      seg.cfg.asphaltHalf + CONSTANTS.FILLET_RADIUS + 4.0;
    const key = `B2A_${node.id}_F${flowIn}_BL${branchLane}_${seg.id}_AL${aveLane}`;
    if (this.curveCache.has(key)) return this.curveCache.get(key);

    const travelDir = branch.dir * flowIn;
    const sBranch = this.getBranchLaneOffset(branch, flowIn, branchLane);
    const dStart = node.d - travelDir * trimBranch;
    const pStart = this.toWorld(sBranch, dStart);
    const tStart = this.toWorld(0, travelDir);

    const tOut = outDir === 1 ? trimOut : seg.length - trimOut;
    const latOut = this.getAveLaneOffset(seg.cfg, outDir, aveLane);
    const pEnd = this.getAveSegmentWorldPos(seg, tOut, latOut);
    const tEnd = { x: seg.ux * outDir, y: seg.uy * outDir };

    return this.buildOrthogonalArc(
      key,
      "AVE_TURN",
      pStart,
      tStart,
      pEnd,
      tEnd,
      false,
    );
  }

  buildAveToExpCurve(node, fromConn, aveLane, outExpDir, expLane) {
    const seg = fromConn.seg;
    const expSeg = node.expSeg;
    const inDir = -fromConn.segDirFromNode;
    const trimIn = fromConn.trimVal || 20;
    const trimExp = seg.cfg.asphaltHalf + CONSTANTS.FILLET_RADIUS + 4.0;
    const key = `A2E_${node.id}_${seg.id}_AL${aveLane}_ED${outExpDir}_EL${expLane}`;
    if (this.curveCache.has(key)) return this.curveCache.get(key);

    const tIn = inDir === 1 ? seg.length - trimIn : trimIn;
    const latIn = this.getAveLaneOffset(seg.cfg, inDir, aveLane);
    const pStart = this.getAveSegmentWorldPos(seg, tIn, latIn);
    const tStart = { x: seg.ux * inDir, y: seg.uy * inDir };

    const dx = node.s - expSeg.nodeA.s;
    const dy = node.d - expSeg.nodeA.d;
    const tCross = dx * expSeg.us + dy * expSeg.ud;
    const tOut = tCross + outExpDir * trimExp;
    const latOut = this.getExpLaneOffset(outExpDir, expLane);
    const pEnd = this.getExpSegmentWorldPos(expSeg, tOut, latOut);
    const tEnd = { x: expSeg.ux * outExpDir, y: expSeg.uy * outExpDir };

    return this.buildOrthogonalArc(
      key,
      "AVE_TURN",
      pStart,
      tStart,
      pEnd,
      tEnd,
      false,
    );
  }

  buildExpToAveCurve(node, inExpDir, expLane, toConn, aveLane) {
    const seg = toConn.seg;
    const expSeg = node.expSeg;
    const outDir = toConn.segDirFromNode;
    const trimOut = toConn.trimVal || 20;
    const trimExp = seg.cfg.asphaltHalf + CONSTANTS.FILLET_RADIUS + 4.0;
    const key = `E2A_${node.id}_ED${inExpDir}_EL${expLane}_${seg.id}_AL${aveLane}`;
    if (this.curveCache.has(key)) return this.curveCache.get(key);

    const dx = node.s - expSeg.nodeA.s;
    const dy = node.d - expSeg.nodeA.d;
    const tCross = dx * expSeg.us + dy * expSeg.ud;
    const tIn = tCross - inExpDir * trimExp;
    const latIn = this.getExpLaneOffset(inExpDir, expLane);
    const pStart = this.getExpSegmentWorldPos(expSeg, tIn, latIn);
    const tStart = { x: expSeg.ux * inExpDir, y: expSeg.uy * inExpDir };

    const tOut = outDir === 1 ? trimOut : seg.length - trimOut;
    const latOut = this.getAveLaneOffset(seg.cfg, outDir, aveLane);
    const pEnd = this.getAveSegmentWorldPos(seg, tOut, latOut);
    const tEnd = { x: seg.ux * outDir, y: seg.uy * outDir };

    return this.buildOrthogonalArc(
      key,
      "AVE_TURN",
      pStart,
      tStart,
      pEnd,
      tEnd,
      false,
    );
  }

  getGraphStats(minS, maxS) {
    const uTurns = this.config.getUTurnsInRange(minS, maxS);
    const expUTurns = this.config.expSegments.reduce(
      (acc, s) => acc + s.uTurns.length,
      0,
    );
    const inters = this.config.getIntersections();
    const nodeCount =
      this.nodes.length + uTurns.length * 4 + expUTurns * 2 + 12;
    const segCount =
      6 +
      inters.reduce((acc, b) => acc + b.lanesPerDir * 2 + 12, 0) +
      uTurns.length * 2 +
      this.config.expSegments.length * 4 +
      this.config.aveSegments.length * 2;
    return { nodeCount, segCount };
  }
}
