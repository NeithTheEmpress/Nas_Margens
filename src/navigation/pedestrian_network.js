import { CONSTANTS } from "../core/global_constants.js";
import { SpatialGrid2D } from "../core/math_utils.js";
import { NPC_CONFIG } from "../core/world_defs.js";

export class PedestrianNetwork {
  constructor(worldConfig, navNetwork) {
    this.config = worldConfig;
    this.nav = navNetwork;
    this.nodes = [];
    this.edges = [];
    this.deadEndNodes = [];
    this.deadEndEdges = [];
    this.safeZones = [];
    this.spatialGrid = new Map();
    this.cellSize = 200;
    this.nodeGrid = new SpatialGrid2D(40);
    this.buildNetwork();
  }

  getCellKey(cx, cy) {
    return `${cx},${cy}`;
  }

  indexSafeZone(zone) {
    const minX = Math.min(zone.ax, zone.bx) - zone.halfWidth - 2;
    const maxX = Math.max(zone.ax, zone.bx) + zone.halfWidth + 2;
    const minY = Math.min(zone.ay, zone.by) - zone.halfWidth - 2;
    const maxY = Math.max(zone.ay, zone.by) + zone.halfWidth + 2;
    const c0x = Math.floor(minX / this.cellSize);
    const c1x = Math.floor(maxX / this.cellSize);
    const c0y = Math.floor(minY / this.cellSize);
    const c1y = Math.floor(maxY / this.cellSize);

    for (let cx = c0x; cx <= c1x; cx++) {
      for (let cy = c0y; cy <= c1y; cy++) {
        const key = this.getCellKey(cx, cy);
        if (!this.spatialGrid.has(key)) this.spatialGrid.set(key, []);
        this.spatialGrid.get(key).push(zone);
      }
    }
  }

  registerSafeZone(type, p0, p1, halfWidth) {
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const length = Math.hypot(dx, dy);
    if (length < 0.2) return null;
    const ux = dx / length;
    const uy = dy / length;
    const zone = {
      id: `SZ_${this.safeZones.length + 1}`,
      type,
      ax: p0.x,
      ay: p0.y,
      bx: p1.x,
      by: p1.y,
      ux,
      uy,
      nx: -uy,
      ny: ux,
      length,
      halfWidth,
    };
    this.safeZones.push(zone);
    this.indexSafeZone(zone);
    return zone;
  }

  getOrCreateNode(s, d, kind) {
    const candidates = this.nodeGrid.queryBox(
      s - 2.5,
      s + 2.5,
      d - 2.5,
      d + 2.5,
    );
    for (const n of candidates) {
      if (Math.hypot(n.s - s, n.d - d) < 1.6) return n;
    }
    const w = this.nav.toWorld(s, d);
    const node = {
      id: `PN_${this.nodes.length + 1}`,
      s,
      d,
      x: w.x,
      y: w.y,
      kind,
      edges: [],
    };
    this.nodes.push(node);
    this.nodeGrid.insertPoint(s, d, node);
    return node;
  }

  addEdge(nodeA, nodeB, kind, halfWidth, cwMeta = null) {
    if (!nodeA || !nodeB || nodeA === nodeB) return null;
    const existing = nodeA.edges.find(
      (e) => e.other === nodeB && e.edge.kind === kind,
    );
    if (existing) return existing.edge;

    const dx = nodeB.x - nodeA.x;
    const dy = nodeB.y - nodeA.y;
    const length = Math.hypot(dx, dy);
    if (length < 0.4) return null;

    const zone = this.registerSafeZone(kind, nodeA, nodeB, halfWidth);
    const edge = {
      id: `PE_${this.edges.length + 1}`,
      nodeA,
      nodeB,
      kind,
      length,
      ux: dx / length,
      uy: dy / length,
      nx: -dy / length,
      ny: dx / length,
      halfWidth,
      zone,
      cwMeta,
    };
    this.edges.push(edge);
    nodeA.edges.push({ edge, other: nodeB, dir: 1 });
    nodeB.edges.push({ edge, other: nodeA, dir: -1 });
    return edge;
  }

  buildNetwork() {
    const swHalfDefault = CONSTANTS.SIDEWALK_WIDTH * 0.5;
    const cwHalf = CONSTANTS.AVE_CROSSWALK_WIDTH * 0.5;

    for (const node of this.config.aveNodes) {
      if (node.kind === "AVE_CORNER_90" && node.cornerGeom) {
        const g = node.cornerGeom;
        const c1 = g.c1;
        const c2 = g.c2;
        const cfg = c1.seg.cfg;
        const swHalfCorner =
          (cfg.sidewalkWidth ?? CONSTANTS.SIDEWALK_WIDTH) * 0.5;
        const swLat = cfg.curbOuter + swHalfCorner;

        const outerShift =
          node.bikeCornerSide === "OUTER"
            ? CONSTANTS.BIKE_MARGIN_SHIFT
            : 0;
        const innerShift =
          node.bikeCornerSide === "INNER"
            ? CONSTANTS.BIKE_MARGIN_SHIFT
            : 0;

        const radii = [
          Math.max(0.8, g.trim - swLat - innerShift),
          g.trim + swLat + outerShift,
        ];

        let dAng = g.a2 - g.a1;
        if (g.anticlockwise && dAng > 0) dAng -= Math.PI * 2;
        if (!g.anticlockwise && dAng < 0) dAng += Math.PI * 2;
        const steps = 4;

        for (const r of radii) {
          let prevNode = null;
          for (let i = 0; i <= steps; i++) {
            const ang = g.a1 + (dAng * i) / steps;
            const ps = g.centerS + Math.cos(ang) * r;
            const pd = g.centerD + Math.sin(ang) * r;
            const kind =
              i === 0 || i === steps ? "SIDEWALK" : "CORNER_HUB";
            const curNode = this.getOrCreateNode(ps, pd, kind);
            if (prevNode) {
              this.addEdge(
                prevNode,
                curNode,
                NPC_CONFIG.SAFE_ZONES.SIDEWALK,
                swHalfCorner,
              );
            }
            prevNode = curNode;
          }
        }

        if (cfg.hasMedianSidewalk) {
          const medHalf = cfg.medianSidewalkWidth * 0.5;
          let prevMed = null;
          for (let i = 0; i <= steps; i++) {
            const ang = g.a1 + (dAng * i) / steps;
            const ms = g.centerS + Math.cos(ang) * g.trim;
            const md = g.centerD + Math.sin(ang) * g.trim;
            const mNode = this.getOrCreateNode(ms, md, "MEDIAN");
            if (prevMed) {
              this.addEdge(
                prevMed,
                mNode,
                NPC_CONFIG.SAFE_ZONES.MEDIAN_SIDEWALK,
                medHalf,
              );
            }
            prevMed = mNode;
          }
        }
        continue;
      }

      const armEndpoints = [];
      const perpEndpoints = [];

      for (const cw of node.crosswalks) {
        if (cw.kind === "AVE_ARM") {
          const leftLat = cw.sidewalkLat + (cw.bikeShiftNeg || 0);
          const rightLat = cw.sidewalkLat + (cw.bikeShiftPos || 0);
          const leftS = cw.sCenter - cw.ps * leftLat;
          const leftD = cw.dCenter - cw.pd * leftLat;
          const rightS = cw.sCenter + cw.ps * rightLat;
          const rightD = cw.dCenter + cw.pd * rightLat;

          const nLeft = this.getOrCreateNode(
            leftS,
            leftD,
            "CROSSWALK_ENTRY",
          );
          const nRight = this.getOrCreateNode(
            rightS,
            rightD,
            "CROSSWALK_ENTRY",
          );

          if (cw.hasMedianSidewalk) {
            const nMed = this.getOrCreateNode(
              cw.sCenter,
              cw.dCenter,
              "MEDIAN",
            );
            this.addEdge(
              nLeft,
              nMed,
              NPC_CONFIG.SAFE_ZONES.CROSSWALK,
              cwHalf,
              cw,
            );
            this.addEdge(
              nMed,
              nRight,
              NPC_CONFIG.SAFE_ZONES.CROSSWALK,
              cwHalf,
              cw,
            );
          } else {
            this.addEdge(
              nLeft,
              nRight,
              NPC_CONFIG.SAFE_ZONES.CROSSWALK,
              cwHalf,
              cw,
            );
          }
          armEndpoints.push({ cw, nLeft, nRight });
        } else if (cw.kind === "PERP_CROSSING") {
          const pNegS = cw.sCenter - cw.ps * cw.sidewalkLat;
          const pNegD = cw.dCenter - cw.pd * cw.sidewalkLat;
          const pPosS = cw.sCenter + cw.ps * cw.sidewalkLat;
          const pPosD = cw.dCenter + cw.pd * cw.sidewalkLat;

          const nNeg = this.getOrCreateNode(
            pNegS,
            pNegD,
            "CROSSWALK_ENTRY",
          );
          const nPos = this.getOrCreateNode(
            pPosS,
            pPosD,
            "CROSSWALK_ENTRY",
          );

          if (cw.medianHalf > 0.5) {
            const nRef = this.getOrCreateNode(
              cw.sCenter,
              cw.dCenter,
              "MEDIAN",
            );
            this.addEdge(
              nNeg,
              nRef,
              NPC_CONFIG.SAFE_ZONES.CROSSWALK,
              cwHalf,
              cw,
            );
            this.addEdge(
              nRef,
              nPos,
              NPC_CONFIG.SAFE_ZONES.CROSSWALK,
              cwHalf,
              cw,
            );
          } else {
            this.addEdge(
              nNeg,
              nPos,
              NPC_CONFIG.SAFE_ZONES.CROSSWALK,
              cwHalf,
              cw,
            );
          }
          perpEndpoints.push({ cw, nNeg, nPos });
        }
      }

      if (node.kind === "AVE_CROSS" || node.kind === "AVE_T") {
        const horizConns = node.connections.filter(
          (c) => Math.abs(c.ud) < 0.1,
        );
        const vertConns = node.connections.filter(
          (c) => Math.abs(c.us) < 0.1,
        );
        if (horizConns.length === 0 || vertConns.length === 0) continue;

        const cfgH = horizConns[0].seg.cfg;
        const cfgV = vertConns[0].seg.cfg;
        const swWH = cfgH.sidewalkWidth ?? CONSTANTS.SIDEWALK_WIDTH;
        const swWV = cfgV.sidewalkWidth ?? CONSTANTS.SIDEWALK_WIDTH;

        const R = node.cornerR;
        const rxMid = Math.max(0.5, R - (cfgV.curbWidth + swWV * 0.5));
        const ryMid = Math.max(0.5, R - (cfgH.curbWidth + swWH * 0.5));

        const corners = [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ];
        const cornerTangents = new Map();

        for (const [sx, sy] of corners) {
          if (node.kind === "AVE_T") {
            const stem = node.connections.find((c) => !c.isBar);
            const isVertStem = Math.abs(stem.us) < 0.1;
            if (isVertStem && sy * stem.ud < 0) continue;
            if (!isVertStem && sx * stem.us < 0) continue;
          }

          const hConn =
            horizConns.find((c) => c.us * sx > 0.5) || horizConns[0];
          const vConn =
            vertConns.find((c) => c.ud * sy > 0.5) || vertConns[0];
          const vShift =
            vConn &&
            vConn.seg.hasBikeway &&
            vConn.seg.bikeSide * -vConn.seg.ud === sx
              ? CONSTANTS.BIKE_MARGIN_SHIFT
              : 0;
          const hShift =
            hConn &&
            hConn.seg.hasBikeway &&
            hConn.seg.bikeSide * hConn.seg.us === sy
              ? CONSTANTS.BIKE_MARGIN_SHIFT
              : 0;

          const fcS = node.s + sx * (cfgV.asphaltHalf + vShift + R);
          const fcD = node.d + sy * (cfgH.asphaltHalf + hShift + R);

          const arcSteps = 3;
          let firstV = null;
          let prev = null;
          for (let i = 0; i <= arcSteps; i++) {
            const th = (Math.PI * 0.5 * i) / arcSteps;
            const ps = fcS - sx * rxMid * Math.cos(th);
            const pd = fcD - sy * ryMid * Math.sin(th);
            const cur = this.getOrCreateNode(ps, pd, "CORNER_HUB");
            if (i === 0) firstV = cur;
            if (prev) {
              this.addEdge(
                prev,
                cur,
                NPC_CONFIG.SAFE_ZONES.SIDEWALK,
                Math.min(swWH, swWV) * 0.5,
              );
            }
            prev = cur;
          }
          cornerTangents.set(`${sx},${sy}`, {
            vertTangent: firstV,
            horizTangent: prev,
          });
        }

        for (const arm of armEndpoints) {
          const armSwHalf =
            (arm.cw.conn.seg.cfg.sidewalkWidth ??
              CONSTANTS.SIDEWALK_WIDTH) * 0.5;
          const isVertArm = Math.abs(arm.cw.us) < 0.1;

          for (const side of [-1, 1]) {
            const targetNode = side === -1 ? arm.nLeft : arm.nRight;
            const sx = Math.sign(targetNode.s - node.s);
            const sy = Math.sign(targetNode.d - node.d);
            const pair = cornerTangents.get(`${sx},${sy}`);
            if (pair) {
              const tangentNode = isVertArm
                ? pair.vertTangent
                : pair.horizTangent;
              this.addEdge(
                targetNode,
                tangentNode,
                NPC_CONFIG.SAFE_ZONES.SIDEWALK,
                armSwHalf,
              );
            }
          }
        }

        if (node.kind === "AVE_T" && armEndpoints.length >= 2) {
          const stem = node.connections.find((c) => !c.isBar);
          const barArms = armEndpoints.filter((a) => a.cw.conn.isBar);
          if (barArms.length === 2 && stem) {
            const ps = -stem.ud;
            const pd = stem.us;
            const barNeg = node.connections.find(
              (c) => c.isBar && c.us * ps + c.ud * pd < -0.5,
            );
            const barPos = node.connections.find(
              (c) => c.isBar && c.us * ps + c.ud * pd > 0.5,
            );

            const hasBikeToward = (conn, dS, dD) => {
              if (!conn || !conn.seg.hasBikeway) return 0;
              const bS = conn.seg.bikeSide * -conn.seg.ud;
              const bD = conn.seg.bikeSide * conn.seg.us;
              return bS * dS + bD * dD > 0.5
                ? CONSTANTS.BIKE_MARGIN_SHIFT
                : 0;
            };

            const bBackNeg = hasBikeToward(barNeg, -stem.us, -stem.ud);
            const bBackPos = hasBikeToward(barPos, -stem.us, -stem.ud);

            const pickOppNode = (arm) => {
              const dotL =
                (arm.nLeft.s - node.s) * -stem.us +
                (arm.nLeft.d - node.d) * -stem.ud;
              return dotL > 0 ? arm.nLeft : arm.nRight;
            };

            const armNeg = barArms.find((a) => a.cw.conn === barNeg);
            const armPos = barArms.find((a) => a.cw.conn === barPos);
            const barSwHalf =
              (barArms[0].cw.conn.seg.cfg.sidewalkWidth ??
                CONSTANTS.SIDEWALK_WIDTH) * 0.5;

            if (bBackNeg === bBackPos || !armNeg || !armPos) {
              this.addEdge(
                pickOppNode(barArms[0]),
                pickOppNode(barArms[1]),
                NPC_CONFIG.SAFE_ZONES.SIDEWALK,
                barSwHalf,
              );
            } else {
              const sNeg = hasBikeToward(stem, -ps, -pd);
              const sPos = hasBikeToward(stem, ps, pd);
              const S_asp = stem.seg.cfg.asphaltHalf;
              const yTopBar = -(barNeg
                ? barNeg.geoTrim
                : S_asp + node.cornerR);
              const yBotBar = +(barPos
                ? barPos.geoTrim
                : S_asp + node.cornerR);

              const cfgNeg = barNeg.seg.cfg;
              const cfgPos = barPos.seg.cfg;
              const xNeg = -(
                cfgNeg.curbOuter +
                (cfgNeg.sidewalkWidth ?? CONSTANTS.SIDEWALK_WIDTH) * 0.5 +
                bBackNeg
              );
              const xPos = -(
                cfgPos.curbOuter +
                (cfgPos.sidewalkWidth ?? CONSTANTS.SIDEWALK_WIDTH) * 0.5 +
                bBackPos
              );

              const toSD = (X, Y) => ({
                s: node.s + X * stem.us + Y * ps,
                d: node.d + X * stem.ud + Y * pd,
              });
              const makeNode = (X, Y) => {
                const pt = toSD(X, Y);
                return this.getOrCreateNode(pt.s, pt.d, "SIDEWALK");
              };

              let y0, y1;
              if (bBackNeg > bBackPos) {
                y0 = Math.min(yBotBar - 0.5, S_asp + sPos);
                y1 = yBotBar;
              } else {
                y0 = yTopBar;
                y1 = Math.max(yTopBar + 0.5, -(S_asp + sNeg));
              }

              const yMid = (y0 + y1) * 0.5;
              const ts =
                Math.abs(y1 - y0) > 6.5
                  ? [0, 0.33, 0.67, 1]
                  : [0, 0.5, 1];
              const chain = [pickOppNode(armNeg)];

              for (const t of ts) {
                const u = 1 - t;
                const X =
                  u * u * u * xNeg +
                  3 * u * u * t * xNeg +
                  3 * u * t * t * xPos +
                  t * t * t * xPos;
                const Y =
                  u * u * u * y0 +
                  3 * u * u * t * yMid +
                  3 * u * t * t * yMid +
                  t * t * t * y1;
                chain.push(makeNode(X, Y));
              }

              chain.push(pickOppNode(armPos));

              for (let i = 0; i < chain.length - 1; i++) {
                if (chain[i] !== chain[i + 1]) {
                  this.addEdge(
                    chain[i],
                    chain[i + 1],
                    NPC_CONFIG.SAFE_ZONES.SIDEWALK,
                    barSwHalf,
                  );
                }
              }
            }
          }
        }
      } else if (
        node.kind === "MAIN_AVE_CROSS" ||
        node.kind === "MAIN_AVE_T" ||
        node.kind === "BRANCH_AVE_CROSS" ||
        node.kind === "BRANCH_AVE_T" ||
        node.kind === "EXP_AVE_CROSS" ||
        node.kind === "EXP_AVE_T"
      ) {
        const flareR = CONSTANTS.FILLET_RADIUS;
        const totH = node.otherTotalHalf;
        const hwSwMidX = totH + CONSTANTS.SIDEWALK_WIDTH * 0.5;
        const flareEnd = node.otherAsphaltHalf + flareR;

        for (const arm of armEndpoints) {
          const c = arm.cw.conn;
          const cfg = c.seg.cfg;
          const armSwHalf =
            (cfg.sidewalkWidth ?? CONSTANTS.SIDEWALK_WIDTH) * 0.5;
          const ps = -c.ud;
          const pd = c.us;

          if (!this.config.hasCrossRoadSidewalk(node, c)) continue;

          for (const side of [-1, 1]) {
            const sh = this.config.getConnSideBikeShift(c, side);
            const swLat = cfg.curbOuter + armSwHalf + sh;
            const hwReach = cfg.asphaltHalf + sh + flareR;

            const toGlobalSD = (lx, ly) => ({
              s: node.s + c.us * lx + ps * side * ly,
              d: node.d + c.ud * lx + pd * side * ly,
            });

            const p0 = toGlobalSD(flareEnd, swLat);
            const pCtrl = toGlobalSD(hwSwMidX, swLat);
            const p1 = toGlobalSD(hwSwMidX, hwReach);

            let prev = side === -1 ? arm.nLeft : arm.nRight;
            const steps = 3;

            for (let i = 0; i <= steps; i++) {
              const t = i / steps;
              const u = 1 - t;
              const bs =
                u * u * p0.s + 2 * u * t * pCtrl.s + t * t * p1.s;
              const bd =
                u * u * p0.d + 2 * u * t * pCtrl.d + t * t * p1.d;
              const kind = i === steps ? "HIGHWAY_SW" : "CORNER_HUB";
              const cur = this.getOrCreateNode(bs, bd, kind);
              this.addEdge(
                prev,
                cur,
                NPC_CONFIG.SAFE_ZONES.SIDEWALK,
                armSwHalf,
              );
              prev = cur;
            }

            for (const perp of perpEndpoints) {
              const cand =
                Math.hypot(p1.s - perp.nNeg.s, p1.d - perp.nNeg.d) <
                Math.hypot(p1.s - perp.nPos.s, p1.d - perp.nPos.d)
                  ? perp.nNeg
                  : perp.nPos;
              if (Math.hypot(p1.s - cand.s, p1.d - cand.d) < 12) {
                this.addEdge(
                  prev,
                  cand,
                  NPC_CONFIG.SAFE_ZONES.SIDEWALK,
                  swHalfDefault,
                );
              }
            }
          }
        }
      }
    }

    for (const seg of this.config.aveSegments) {
      const cfg = seg.cfg;
      const swHalfSeg =
        (cfg.sidewalkWidth ?? CONSTANTS.SIDEWALK_WIDTH) * 0.5;
      const ps = -seg.ud;
      const pd = seg.us;

      const getEndOffset = (node) => {
        const conn = node.connections.find((c) => c.seg === seg);
        if (conn && conn.crosswalkDist > 0) return conn.crosswalkDist;
        if (node.kind === "AVE_CORNER_90" && node.cornerGeom) {
          return node.cornerGeom.trim;
        }
        if (node.kind === "BUS_TERMINAL_GATE") return 1.0;
        if (
          node.kind === "AVE_DEAD_END" &&
          node.deadEndType === "CUL_DE_SAC"
        ) {
          const swLat = cfg.curbOuter + swHalfSeg;
          const R_sw =
            (node.culDeSacRadius || cfg.asphaltHalf + 4.2) +
            cfg.curbWidth +
            swHalfSeg;
          return Math.sqrt(Math.max(1, R_sw * R_sw - swLat * swLat));
        }
        if (conn && conn.geoTrim > 0) return conn.geoTrim;
        return 6.0;
      };

      const tStart = getEndOffset(seg.nodeA);
      const tEnd = seg.length - getEndOffset(seg.nodeB);
      if (tEnd <= tStart + 1.0) continue;

      for (const sideSign of [-1, 1]) {
        const bikeShift =
          seg.hasBikeway && seg.bikeSide === sideSign
            ? CONSTANTS.BIKE_MARGIN_SHIFT
            : 0;
        const swLat = cfg.curbOuter + swHalfSeg + bikeShift;
        const nA = this.getOrCreateNode(
          seg.nodeA.s + seg.us * tStart + ps * sideSign * swLat,
          seg.nodeA.d + seg.ud * tStart + pd * sideSign * swLat,
          "SIDEWALK",
        );
        const nB = this.getOrCreateNode(
          seg.nodeA.s + seg.us * tEnd + ps * sideSign * swLat,
          seg.nodeA.d + seg.ud * tEnd + pd * sideSign * swLat,
          "SIDEWALK",
        );
        this.addEdge(nA, nB, NPC_CONFIG.SAFE_ZONES.SIDEWALK, swHalfSeg, {
          aveSeg: seg,
        });
      }

      if (cfg.hasMedianSidewalk) {
        const medHalf = cfg.medianSidewalkWidth * 0.5;
        const mA = this.getOrCreateNode(
          seg.nodeA.s + seg.us * tStart,
          seg.nodeA.d + seg.ud * tStart,
          "MEDIAN",
        );
        const mB = this.getOrCreateNode(
          seg.nodeA.s + seg.us * tEnd,
          seg.nodeA.d + seg.ud * tEnd,
          "MEDIAN",
        );
        this.addEdge(
          mA,
          mB,
          NPC_CONFIG.SAFE_ZONES.MEDIAN_SIDEWALK,
          medHalf,
        );
      }
    }

    this.buildHighwaySidewalkEdges();

    for (const node of this.config.aveNodes) {
      if (
        node.kind === "AVE_DEAD_END" &&
        node.deadEndType === "CUL_DE_SAC" &&
        node.connections.length === 1
      ) {
        const c = node.connections[0];
        const cfg = c.seg.cfg;
        const swHalf =
          (cfg.sidewalkWidth ?? CONSTANTS.SIDEWALK_WIDTH) * 0.5;
        const swLat = cfg.curbOuter + swHalf;
        const R_sw =
          (node.culDeSacRadius || cfg.asphaltHalf + 4.2) +
          cfg.curbWidth +
          swHalf;

        const alpha = Math.asin(Math.min(0.95, swLat / R_sw));
        const baseAng = Math.atan2(c.ud, c.us);
        const totalSweep = Math.PI * 2 - alpha * 2;
        const steps = 6;

        let prev = null;
        for (let i = 0; i <= steps; i++) {
          const ang = baseAng + alpha + (totalSweep * i) / steps;
          const ps = node.s + Math.cos(ang) * R_sw;
          const pd = node.d + Math.sin(ang) * R_sw;
          const cur = this.getOrCreateNode(ps, pd, "SIDEWALK");
          if (prev) {
            this.addEdge(
              prev,
              cur,
              NPC_CONFIG.SAFE_ZONES.SIDEWALK,
              swHalf,
              { aveSeg: c.seg },
            );
          }
          prev = cur;
        }
      }
    }

    this.classifyDeadEndPaths();
  }

  buildHighwaySidewalkEdges() {
    const swHalf = CONSTANTS.SIDEWALK_WIDTH * 0.5;
    const swData = this.config.getHighwaySidewalkIntervals();

    for (const side of [-1, 1]) {
      const swD = side * (this.config.mainTotalHalfWidth + swHalf);
      const crossings = this.config.aveMainCrossings
        .filter(
          (ac) => ac.node.kind === "MAIN_AVE_CROSS" || ac.dir === side,
        )
        .sort((u, v) => u.mainPos - v.mainPos);

      for (const iv of swData.main[side] || []) {
        let cursor = iv.a;
        for (const ac of crossings) {
          const conn =
            ac.node.connections.find((c) => c.ud * side > 0.5) ||
            ac.node.connections[0];
          let gapNeg = ac.halfRoadway + CONSTANTS.FILLET_RADIUS;
          let gapPos = ac.halfRoadway + CONSTANTS.FILLET_RADIUS;
          if (conn) {
            const seg = conn.seg;
            const sSign = seg.hasBikeway ? seg.bikeSide * -seg.ud : 0;
            gapNeg =
              seg.cfg.asphaltHalf +
              (sSign < 0 ? CONSTANTS.BIKE_MARGIN_SHIFT : 0) +
              CONSTANTS.FILLET_RADIUS;
            gapPos =
              seg.cfg.asphaltHalf +
              (sSign > 0 ? CONSTANTS.BIKE_MARGIN_SHIFT : 0) +
              CONSTANTS.FILLET_RADIUS;
          }

          const gStart = ac.mainPos - gapNeg;
          const gEnd = ac.mainPos + gapPos;
          if (gEnd <= cursor || gStart >= iv.b) continue;

          if (gStart > cursor + 2.0) {
            const nA = this.getOrCreateNode(cursor, swD, "HIGHWAY_SW");
            const nB = this.getOrCreateNode(gStart, swD, "HIGHWAY_SW");
            this.addEdge(nA, nB, NPC_CONFIG.SAFE_ZONES.SIDEWALK, swHalf);
          }
          cursor = Math.max(cursor, gEnd);
        }
        if (cursor < iv.b - 2.0) {
          const nA = this.getOrCreateNode(cursor, swD, "HIGHWAY_SW");
          const nB = this.getOrCreateNode(iv.b, swD, "HIGHWAY_SW");
          this.addEdge(nA, nB, NPC_CONFIG.SAFE_ZONES.SIDEWALK, swHalf);
        }
      }
    }

    for (const bInfo of swData.branches) {
      const br = bInfo.branch;
      for (const side of [-1, 1]) {
        const swS = br.mainPos + side * (br.totalHalfWidth + swHalf);
        const crossings = this.config.aveBranchCrossings
          .filter(
            (bc) =>
              bc.branch === br &&
              (bc.node.kind === "BRANCH_AVE_CROSS" || bc.side === side),
          )
          .sort((u, v) => u.d - v.d);

        for (const iv of bInfo.sides[side] || []) {
          let cursor = iv.a;
          for (const bc of crossings) {
            const conn =
              bc.node.connections.find((c) => c.us * side > 0.5) ||
              bc.node.connections[0];
            let gapNeg = bc.halfRoadway + CONSTANTS.FILLET_RADIUS;
            let gapPos = bc.halfRoadway + CONSTANTS.FILLET_RADIUS;
            if (conn) {
              const seg = conn.seg;
              const dSign = seg.hasBikeway ? seg.bikeSide * seg.us : 0;
              gapNeg =
                seg.cfg.asphaltHalf +
                (dSign < 0 ? CONSTANTS.BIKE_MARGIN_SHIFT : 0) +
                CONSTANTS.FILLET_RADIUS;
              gapPos =
                seg.cfg.asphaltHalf +
                (dSign > 0 ? CONSTANTS.BIKE_MARGIN_SHIFT : 0) +
                CONSTANTS.FILLET_RADIUS;
            }

            const gStart = bc.d - gapNeg;
            const gEnd = bc.d + gapPos;
            if (gEnd <= cursor || gStart >= iv.b) continue;

            if (gStart > cursor + 2.0) {
              const nA = this.getOrCreateNode(swS, cursor, "HIGHWAY_SW");
              const nB = this.getOrCreateNode(swS, gStart, "HIGHWAY_SW");
              this.addEdge(
                nA,
                nB,
                NPC_CONFIG.SAFE_ZONES.SIDEWALK,
                swHalf,
              );
            }
            cursor = Math.max(cursor, gEnd);
          }
          if (cursor < iv.b - 2.0) {
            const nA = this.getOrCreateNode(swS, cursor, "HIGHWAY_SW");
            const nB = this.getOrCreateNode(swS, iv.b, "HIGHWAY_SW");
            this.addEdge(nA, nB, NPC_CONFIG.SAFE_ZONES.SIDEWALK, swHalf);
          }
        }
      }
    }
  }

  classifyDeadEndPaths() {
    this.deadEndNodes = [];
    this.deadEndEdges = [];
    const remDeg = new Map();
    const queue = [];

    for (const e of this.edges) {
      e.isDeadEnd = false;
      e.isOptional = false;
      e.deadEndDir = 0;
    }

    for (const n of this.nodes) {
      n.isDeadEnd = n.edges.length <= 1;
      remDeg.set(n, n.edges.length);
      if (n.isDeadEnd) {
        this.deadEndNodes.push(n);
        queue.push(n);
      }
    }

    const peeled = new Set();
    while (queue.length > 0) {
      const u = queue.shift();
      for (const opt of u.edges) {
        const e = opt.edge;
        if (peeled.has(e)) continue;
        peeled.add(e);
        e.isDeadEnd = true;
        e.isOptional = true;
        e.deadEndDir = -opt.dir;
        this.deadEndEdges.push(e);

        const v = opt.other;
        const nextDeg = (remDeg.get(v) || 0) - 1;
        remDeg.set(v, nextDeg);
        if (nextDeg === 1 && !v.isDeadEnd) {
          queue.push(v);
        }
      }
    }

    for (const e of this.edges) {
      if (e.isDeadEnd) continue;
      const aveSeg = e.cwMeta && e.cwMeta.aveSeg;
      if (aveSeg && aveSeg.hasDeadEnd) {
        e.isDeadEnd = true;
        e.isOptional = true;
        const deadIsB =
          aveSeg.nodeB.isDeadEnd ||
          aveSeg.nodeB.connections.some((c) => c.leadsToDeadEnd);
        e.deadEndDir = deadIsB ? 1 : -1;
        this.deadEndEdges.push(e);
      }
    }
  }

  clampToSafeZone(x, y, zone) {
    if (!zone) return { x, y };
    const dx = x - zone.ax;
    const dy = y - zone.ay;
    const proj = Math.max(
      0,
      Math.min(zone.length, dx * zone.ux + dy * zone.uy),
    );
    const lat = Math.max(
      -zone.halfWidth,
      Math.min(zone.halfWidth, dx * zone.nx + dy * zone.ny),
    );
    return {
      x: zone.ax + zone.ux * proj + zone.nx * lat,
      y: zone.ay + zone.uy * proj + zone.ny * lat,
    };
  }

  classifyPoint(x, y) {
    const cx = Math.floor(x / this.cellSize);
    const cy = Math.floor(y / this.cellSize);
    let bestZone = null;
    let bestDist = Infinity;

    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const list = this.spatialGrid.get(
          this.getCellKey(cx + ox, cy + oy),
        );
        if (!list) continue;
        for (const z of list) {
          const dx = x - z.ax;
          const dy = y - z.ay;
          const proj = dx * z.ux + dy * z.uy;
          const lat = dx * z.nx + dy * z.ny;
          const overL =
            proj < 0 ? -proj : proj > z.length ? proj - z.length : 0;
          const overW = Math.max(0, Math.abs(lat) - z.halfWidth);
          const d = Math.hypot(overL, overW);
          if (d < bestDist) {
            bestDist = d;
            bestZone = z;
          }
        }
      }
    }

    return {
      isSafe: bestDist <= 0.15,
      zoneType: bestZone ? bestZone.type : null,
      zone: bestZone,
      distToSafe: bestDist,
    };
  }

  getSidewalkEdgesNear(x, y, radius) {
    const nearZones = new Set();
    const minCx = Math.floor((x - radius) / this.cellSize);
    const maxCx = Math.floor((x + radius) / this.cellSize);
    const minCy = Math.floor((y - radius) / this.cellSize);
    const maxCy = Math.floor((y + radius) / this.cellSize);
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        const list = this.spatialGrid.get(this.getCellKey(cx, cy));
        if (list) for (const z of list) nearZones.add(z);
      }
    }
    const result = [];
    for (const e of this.edges) {
      if (
        e.kind !== NPC_CONFIG.SAFE_ZONES.CROSSWALK &&
        nearZones.has(e.zone)
      ) {
        result.push(e);
      }
    }
    return result;
  }
}
