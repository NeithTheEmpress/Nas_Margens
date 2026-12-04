import { CONSTANTS } from "../core/global_constants.js";
import { DynamicSpatialGrid, MinHeap } from "../core/math_utils.js";
import { VEHICLES } from "../entities/vehicle_specs.js";
import { Vehicle } from "../entities/vehicle.js";

export class TrafficAI {
  constructor(worldConfig, navNetwork, logger) {
    this.config = worldConfig;
    this.nav = navNetwork;
    this.logger = logger;
    this.vehicles = [];
    this.nextId = 1;
    this.spawnTimer = 0;
    this.maxVehicles = 100;
    this.allowOptionalDeadEndRoutes = false;

    this.maxBicycles = 26;
    this.busSpawnTimer = 0;

    this.allSpecs = VEHICLES;
    this.catalog = VEHICLES.filter((s) => s.category === "TRAFFIC");
    this.busCatalog = VEHICLES.filter((s) => s.category === "BUSWAY");
    this.interbairroBusCatalog = VEHICLES.filter(
      (s) => s.category === "INTERBAIRRO",
    );
    this.coachCatalog = VEHICLES.filter((s) => s.category === "COACH");
    this.bikeCatalog = VEHICLES.filter((s) => s.category === "BICYCLE");
    this.fireTruckSpec = VEHICLES.find((s) => s.isFireTruck) || null;
    this.towTruckSpec = VEHICLES.find((s) => s.isTowTruck) || null;
    this.maxCoachBuses = 5;
    this.pedestrianAI = null;

    this.vehicleGrid = new DynamicSpatialGrid(40);
    this.pedGrid = new DynamicSpatialGrid(30);
    this._nearVehs = [];
    this._yieldVehs = [];
    this._nearPeds = [];
    this._laneCheckBuf = [];
    this._leaderResult = { vehicle: null, gap: 0 };
    this._pedObstacleProxy = { id: 0, speed: 0 };
    this._idmResult = { accel: 0, sStar: 0 };
    this.crashFX = null;
    this.worldAudio = null;

    this.simTime = 0;
    this.serviceDispatchTimer = 0;
    this.maxActiveFireTrucks = 3;
    this.maxActiveTowTrucks = 4;
    this._routingGraph = null;
  }

  reset() {
    this.vehicles = [];
    this.nextId = 1;
    this.spawnTimer = 0;
    this.busSpawnTimer = 0;
    this.serviceDispatchTimer = 0;
    this.simTime = 0;
    this.vehicleGrid.clear();
    this.pedGrid.clear();
  }

  addVehicle(v) {
    v.syncPrevPose();
    this.vehicles.push(v);
    return v;
  }

  rebuildSpatialGrids() {
    this.vehicleGrid.clear();
    for (let i = 0; i < this.vehicles.length; i++) {
      const v = this.vehicles[i];
      if (v.isMountedOnTowTruck) continue;
      this.vehicleGrid.insert(v.x, v.y, v);
    }

    this.pedGrid.clear();
    if (this.pedestrianAI && this.pedestrianAI.npcs.length > 0) {
      const npcs = this.pedestrianAI.npcs;
      for (let i = 0; i < npcs.length; i++) {
        const npc = npcs[i];
        if (npc.state === "CROSS_ROAD") {
          this.pedGrid.insert(npc.x, npc.y, npc);
        }
      }
    }
  }

  update(dt, cameraX, cameraY, syncPrev = true) {
    if (dt <= 0) return;
    this.simTime += dt;

    if (syncPrev) {
      for (let i = 0; i < this.vehicles.length; i++) {
        this.vehicles[i].syncPrevPose();
      }
    }

    this.spawnTimer += dt;
    let motorCount = 0;
    let bikeCount = 0;
    let coachCount = 0;
    for (let i = 0; i < this.vehicles.length; i++) {
      const v = this.vehicles[i];
      if (v.isServiceVehicle || v.isCrashed) continue;
      if (v.isBicycle) bikeCount++;
      else if (v.isCoachBus) coachCount++;
      else if (!v.isBus) motorCount++;
    }

    if (this.spawnTimer >= 0.35) {
      this.spawnTimer = 0;
      if (motorCount < this.maxVehicles) {
        this.trySpawnVehicle(cameraX, cameraY, false);
      }
      if (bikeCount < this.maxBicycles) {
        this.trySpawnBicycle(cameraX, cameraY, false);
      }
      if (coachCount < this.maxCoachBuses) {
        this.trySpawnCoachBus(false);
      }
    }

    const despawnSq = CONSTANTS.DESPAWN_RADIUS * CONSTANTS.DESPAWN_RADIUS;
    const removedSet = new Set();

    for (let i = this.vehicles.length - 1; i >= 0; i--) {
      const v = this.vehicles[i];
      if (v.isCrashed) continue;

      if (v.isServiceVehicle) {
        const task = v.serviceTask;
        if (!task || task.phase !== "RETURNING") continue;
        const dx = v.x - cameraX;
        const dy = v.y - cameraY;
        const dSq = dx * dx + dy * dy;
        const shouldDespawn =
          dSq > despawnSq * 0.9 ||
          (task.returningTimer > 28 && dSq > 420 * 420);
        if (shouldDespawn) {
          if (v.towedVehicle) removedSet.add(v.towedVehicle);
          removedSet.add(v);
        }
        continue;
      }

      const canDespawnCoach =
        v.isCoachBus &&
        v.busPlan &&
        v.busPlan.coachPhase === "FROM_TERMINAL";

      if (!v.isBus || canDespawnCoach) {
        const dx = v.x - cameraX;
        const dy = v.y - cameraY;
        if (dx * dx + dy * dy > despawnSq) {
          removedSet.add(v);
        }
      }
    }

    if (removedSet.size > 0) {
      this.vehicles = this.vehicles.filter((v) => !removedSet.has(v));
    }

    this.rebuildSpatialGrids();

    if (this.signalManager) {
      this.signalManager.update(
        dt,
        cameraX,
        cameraY,
        this.vehicleGrid,
        this.pedestrianAI ? this.pedestrianAI.npcGrid : null,
      );
    }

    this.updateVehicleFires(dt);
    this.dispatchEmergencyServices(dt, cameraX, cameraY);

    for (let i = 0; i < this.vehicles.length; i++) {
      const v = this.vehicles[i];
      v.decisionCooldown = Math.max(0, v.decisionCooldown - dt);
      v.blinkerTimer += dt;
      v.blinkerActiveTime =
        v.blinker !== 0 ? (v.blinkerActiveTime || 0) + dt : 0;
      v.skidCooldown = Math.max(0, v.skidCooldown - dt);

      if (v.isMountedOnTowTruck || v.rescueState === "BEING_TOWED") {
        v.aiState = "BEING_TOWED";
        v.speed = 0;
        v.braking = false;
        v.update(dt, this);
        continue;
      }

      if (v.integrity < 60 && this.crashFX) {
        v.smokeTimer -= dt;
        if (v.smokeTimer <= 0) {
          const rate =
            v.integrity < 20 ? 0.08 : v.integrity < 40 ? 0.14 : 0.25;
          v.smokeTimer = rate;
          const hoodDist = v.isBus ? -v.length * 0.4 : v.length * 0.36;
          const sx = v.x + Math.cos(v.angle) * hoodDist;
          const sy = v.y + Math.sin(v.angle) * hoodDist;
          this.crashFX.spawnEngineSmoke(
            sx,
            sy,
            v.bodyH * 0.85,
            v.integrity,
          );
        }
      }

      if (v.isCrashed) {
        v.aiState = v.isOnFire ? "CRASHED_FIRE" : "CRASHED";
        v.crashedAge += dt;
        this.stepCrashedVehicle(v, dt);
        v.update(dt, this);
        continue;
      }

      if (v.crashTimer > 0) {
        v.crashTimer = Math.max(0, v.crashTimer - dt);
        v.aiState = "CRASH_STOPPED";
        v.speed = Math.max(0, v.speed - 11.0 * dt);
        v.braking = true;
        this.applyResidualInertia(v, dt, false, null);
        if (
          v.crashTimer <= 0 &&
          (Math.hypot(v.crashOffsetX, v.crashOffsetY) > 0.18 ||
            Math.abs(v.crashAngleOffset) > 0.05)
        ) {
          v.offNodeRecovery = true;
        }
        v.update(dt, this);
        continue;
      }

      if (v.isServiceVehicle && v.serviceTask) {
        const handled = this.stepServiceVehicleControl(v, dt);
        if (handled) {
          v.update(dt, this);
          continue;
        }
      }

      if (v.mode === "TERMINAL_PATIO") {
        v.aiState =
          v.patioStopTimer > 0 ? "BOARDING_TERMINAL" : "TERMINAL_LOOP";
        if (v.patioStopTimer > 0) {
          this.stepTerminalPatioVehicle(v, dt);
          v.update(dt, this);
          continue;
        }
      }

      if (
        v.maneuverState === "REVERSE_CLEAR" ||
        v.maneuverState === "BYPASS_OBSTACLE"
      ) {
        this.stepAccidentManeuver(v, dt);
        if (
          v.isTowTruck &&
          v.towedVehicle &&
          v.serviceTask?.phase === "RETURNING"
        ) {
          this.syncTowedVehiclePose(v, v.towedVehicle, dt);
        }
        v.update(dt, this);
        continue;
      }

      const leaderInfo = this.findLeader(v);
      v.leaderId = leaderInfo ? leaderInfo.vehicle.id : null;
      v.leaderGap = leaderInfo ? leaderInfo.gap : null;

      this.evaluateAccidentManeuverTrigger(v, leaderInfo, dt);
      if (v.maneuverState) {
        this.stepAccidentManeuver(v, dt);
        v.update(dt, this);
        continue;
      }

      const idm = this.computeIDM(v, leaderInfo);
      idm.accel = this.predictiveCollisionBrake(v, idm.accel);
      v.accel = idm.accel;
      v.safeDistSStar = idm.sStar;
      v.braking =
        idm.accel < -1.1 ||
        (leaderInfo !== null &&
          v.speed < 0.8 &&
          leaderInfo.gap < idm.sStar * 1.15);

      if (
        v.speed < 0.5 &&
        leaderInfo &&
        leaderInfo.vehicle.id === -999998
      ) {
        v.yieldWaitTimer += dt;
      } else if (v.speed > 2.0) {
        v.yieldWaitTimer = 0;
      }

      if (
        leaderInfo &&
        leaderInfo.vehicle.id > 0 &&
        (leaderInfo.vehicle.isCrashed ||
          leaderInfo.vehicle.crashTimer > 0) &&
        leaderInfo.gap < 34
      ) {
        v.blockedByCrashedTimer += dt;
      } else {
        v.blockedByCrashedTimer = Math.max(
          0,
          v.blockedByCrashedTimer - dt * 0.5,
        );
      }

      const recoveryCap = v.offNodeRecovery
        ? Math.min(v.desiredSpeed, 9.5)
        : v.desiredSpeed * 1.15;
      v.speed = Math.max(
        0,
        Math.min(recoveryCap, v.speed + idm.accel * dt),
      );

      if (
        leaderInfo &&
        leaderInfo.vehicle.speed < 0.5 &&
        leaderInfo.gap <=
          Math.max(1.6, (v.physics.minJamDist || 4.0) * 0.52)
      ) {
        v.speed = 0;
        v.braking = true;
      }

      // Guarda a posição real no mundo antes de calcular o alvo no node
      const preWorld = { x: v.x, y: v.y, angle: v.angle };

      if (
        v.offNodeRecovery ||
        Math.hypot(v.crashOffsetX, v.crashOffsetY) > 0.22 ||
        Math.abs(v.crashAngleOffset) > 0.05
      ) {
        v.offNodeRecovery = true;
        this.syncRailParamFromWorld(v, preWorld.x, preWorld.y);
      }

      v.x -= v.crashOffsetX;
      v.y -= v.crashOffsetY;
      v.angle = this.normalizeAngle(v.angle - v.crashAngleOffset);

      if (v.mode === "MAIN") {
        v.aiState = v.offNodeRecovery
          ? "RECOVERING_NODE"
          : v.laneLerp < 1.0
            ? "LANE_CHANGE"
            : v.braking
              ? "BRAKING"
              : "CRUISING";
        this.stepMainVehicle(v, dt);
      } else if (v.mode === "BRANCH") {
        v.aiState = v.offNodeRecovery
          ? "RECOVERING_NODE"
          : v.braking
            ? "BRAKING"
            : "CRUISING";
        this.stepBranchVehicle(v, dt);
      } else if (v.mode === "EXP") {
        v.aiState = v.offNodeRecovery
          ? "RECOVERING_NODE"
          : v.laneLerp < 1.0
            ? "LANE_CHANGE"
            : v.braking
              ? "BRAKING"
              : "CRUISING";
        this.stepExpVehicle(v, dt);
      } else if (v.mode === "AVE") {
        v.aiState = v.offNodeRecovery
          ? "RECOVERING_NODE"
          : v.laneLerp < 1.0
            ? "LANE_CHANGE"
            : v.braking
              ? "BRAKING"
              : "CRUISING";
        this.stepAveVehicle(v, dt);
      } else if (v.mode === "BIKE") {
        v.aiState = v.braking ? "BRAKING" : "CYCLING";
        this.stepBikeVehicle(v, dt);
      } else if (v.mode === "TERMINAL_PATIO") {
        this.stepTerminalPatioVehicle(v, dt);
      } else if (v.mode === "BEZIER") {
        v.aiState =
          v.bezier.kind === "UTURN" || v.bezier.kind === "EXP_UTURN"
            ? "UTURN"
            : "TURNING";
        this.stepBezierVehicle(v, dt);
      }

      this.applyResidualInertia(v, dt, true, preWorld);

      if (
        v.isTowTruck &&
        v.towedVehicle &&
        v.serviceTask?.phase === "RETURNING"
      ) {
        this.syncTowedVehiclePose(v, v.towedVehicle, dt);
      }

      v.update(dt, this);
    }

    this.resolveVehicleCollisions(dt);
  }

  updateVehicleFires(dt) {
    for (let i = 0; i < this.vehicles.length; i++) {
      const v = this.vehicles[i];
      if (!v.isOnFire || v.isMountedOnTowTruck) continue;

      v.fireTimer -= dt;
      if (v.fireTimer <= 0 && this.crashFX) {
        v.fireTimer = 0.075;
        const hoodDist = v.isBus ? -v.length * 0.36 : v.length * 0.3;
        const fx = v.x + Math.cos(v.angle) * hoodDist;
        const fy = v.y + Math.sin(v.angle) * hoodDist;
        this.crashFX.spawnFirePlume(
          fx,
          fy,
          v.bodyH * 0.72,
          Math.max(0.45, v.fireIntensity || 1.0),
        );
      }
    }
  }

  dispatchEmergencyServices(dt, cameraX, cameraY) {
    this.serviceDispatchTimer += dt;
    if (this.serviceDispatchTimer < 0.75) return;
    this.serviceDispatchTimer = 0;

    let activeFireCount = 0;
    let activeTowCount = 0;
    const byId = new Map();

    for (let i = 0; i < this.vehicles.length; i++) {
      const v = this.vehicles[i];
      byId.set(v.id, v);
      if (v.isServiceVehicle && v.serviceTask?.phase !== "RETURNING") {
        if (v.isFireTruck) activeFireCount++;
        if (v.isTowTruck) activeTowCount++;
      }
    }

    for (let i = 0; i < this.vehicles.length; i++) {
      const target = this.vehicles[i];
      if (!target.isCrashed || target.rescueState === "BEING_TOWED") {
        continue;
      }

      if (target.isOnFire) {
        target.rescueState = "NEEDS_FIRE_AND_TOW";
        const assignedFire = target.assignedFireTruckId
          ? byId.get(target.assignedFireTruckId)
          : null;
        if (!assignedFire) target.assignedFireTruckId = null;

        if (
          !target.assignedFireTruckId &&
          this.fireTruckSpec &&
          activeFireCount < this.maxActiveFireTrucks
        ) {
          const spawned = this.spawnServiceVehicleForCrash(
            this.fireTruckSpec,
            target,
            "FIRE",
            cameraX,
            cameraY,
          );
          if (spawned) {
            target.assignedFireTruckId = spawned.id;
            activeFireCount++;
          }
        }
      } else {
        target.rescueState = "NEEDS_TOW";
        const assignedTow = target.assignedTowTruckId
          ? byId.get(target.assignedTowTruckId)
          : null;
        if (!assignedTow) target.assignedTowTruckId = null;

        if (
          !target.assignedTowTruckId &&
          this.towTruckSpec &&
          activeTowCount < this.maxActiveTowTrucks
        ) {
          const spawned = this.spawnServiceVehicleForCrash(
            this.towTruckSpec,
            target,
            "TOW",
            cameraX,
            cameraY,
          );
          if (spawned) {
            target.assignedTowTruckId = spawned.id;
            activeTowCount++;
          }
        }
      }
    }
  }

  getServiceRoutingGraph() {
    if (this._routingGraph) return this._routingGraph;

    const rNodes = [];
    const aveMap = new Map();
    const expMap = new Map();

    const regAve = (n) => {
      if (aveMap.has(n)) return aveMap.get(n);
      const rn = {
        id: `RA_${n.id}`,
        x: n.x,
        y: n.y,
        s: n.s,
        d: n.d,
        aveNode: n,
        expNode: null,
        edges: [],
      };
      aveMap.set(n, rn);
      rNodes.push(rn);
      return rn;
    };

    const regExp = (n) => {
      if (expMap.has(n)) return expMap.get(n);
      const rn = {
        id: `RE_${n.id}`,
        x: n.x,
        y: n.y,
        s: n.s,
        d: n.d,
        aveNode: null,
        expNode: n,
        edges: [],
      };
      expMap.set(n, rn);
      rNodes.push(rn);
      return rn;
    };

    // 1. Arestas de Avenidas e Ruas
    for (const seg of this.config.aveSegments) {
      if (seg.cfg.isBusOnly || seg.length < 6) continue;
      const rA = regAve(seg.nodeA);
      const rB = regAve(seg.nodeB);
      rA.edges.push({
        to: rB,
        len: seg.length,
        mode: "AVE",
        seg,
        dir: 1,
      });
      if (!seg.cfg.oneWay) {
        rB.edges.push({
          to: rA,
          len: seg.length,
          mode: "AVE",
          seg,
          dir: -1,
        });
      }
    }

    // 2. Arestas de Vias Expressas (divididas nos cruzamentos AVE_EXP)
    for (const seg of this.config.expSegments) {
      const pts = [
        { t: 0, rn: regExp(seg.nodeA) },
        { t: seg.length, rn: regExp(seg.nodeB) },
      ];
      for (const ec of this.config.aveExpCrossings) {
        if (ec.expSeg === seg) {
          pts.push({ t: ec.tOnExp, rn: regAve(ec.node) });
        }
      }
      pts.sort((a, b) => a.t - b.t);
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const len = Math.max(1, b.t - a.t);
        if (a.rn === b.rn) continue;
        a.rn.edges.push({
          to: b.rn,
          len,
          mode: "EXP",
          seg,
          dir: 1,
          tA: a.t,
          tB: b.t,
        });
        b.rn.edges.push({
          to: a.rn,
          len,
          mode: "EXP",
          seg,
          dir: -1,
          tA: b.t,
          tB: a.t,
        });
      }
    }

    // 3. Arestas da Rodovia Principal (MAIN)
    const mainPts = [];
    const branchMainMap = new Map();

    for (const ac of this.config.aveMainCrossings) {
      mainPts.push({ s: ac.mainPos, rn: regAve(ac.node) });
    }
    for (const mj of this.config.expMainJunctions) {
      mainPts.push({ s: mj.mainPos, rn: regExp(mj.node) });
    }
    for (const br of this.config.getIntersections()) {
      const w = this.nav.toWorld(br.mainPos, 0);
      const rn = {
        id: `RM_${br.type}`,
        x: w.x,
        y: w.y,
        s: br.mainPos,
        d: 0,
        aveNode: null,
        expNode: null,
        branchMain: br,
        edges: [],
      };
      rNodes.push(rn);
      branchMainMap.set(br, rn);
      mainPts.push({ s: br.mainPos, rn });
    }

    mainPts.sort((a, b) => a.s - b.s);
    for (let i = 0; i < mainPts.length - 1; i++) {
      const a = mainPts[i];
      const b = mainPts[i + 1];
      const len = Math.max(1, b.s - a.s);
      if (a.rn === b.rn) continue;
      a.rn.edges.push({
        to: b.rn,
        len,
        mode: "MAIN",
        dir: 1,
        startS: a.s,
        endS: b.s,
      });
      b.rn.edges.push({
        to: a.rn,
        len,
        mode: "MAIN",
        dir: -1,
        startS: b.s,
        endS: a.s,
      });
    }

    // 4. Arestas das Rodovias Secundária e Terciária (BRANCH)
    for (const br of this.config.getIntersections()) {
      const brPts = [{ dAbs: 0, d: 0, rn: branchMainMap.get(br) }];
      for (const bc of this.config.aveBranchCrossings) {
        if (bc.branch === br) {
          brPts.push({
            dAbs: Math.abs(bc.d),
            d: bc.d,
            rn: regAve(bc.node),
          });
        }
      }
      for (const en of this.config.expBranchCrossings) {
        if (en.branch === br) {
          brPts.push({ dAbs: Math.abs(en.d), d: en.d, rn: regExp(en) });
        }
      }
      brPts.sort((a, b) => a.dAbs - b.dAbs);
      for (let i = 0; i < brPts.length - 1; i++) {
        const a = brPts[i];
        const b = brPts[i + 1];
        const len = Math.max(1, b.dAbs - a.dAbs);
        if (a.rn === b.rn) continue;
        a.rn.edges.push({
          to: b.rn,
          len,
          mode: "BRANCH",
          branch: br,
          flowType: 1,
          startD: a.d,
          endD: b.d,
        });
        b.rn.edges.push({
          to: a.rn,
          len,
          mode: "BRANCH",
          branch: br,
          flowType: -1,
          startD: b.d,
          endD: a.d,
        });
      }
    }

    this._routingGraph = { rNodes, aveMap, expMap, mainPts };
    return this._routingGraph;
  }

  findServiceRouteAStar(startRN, goalRN) {
    if (!startRN || !goalRN || startRN === goalRN) return null;
    const heap = new MinHeap();
    const gScore = new Map([[startRN, 0]]);
    const cameFrom = new Map();
    const closed = new Set();

    heap.push({
      node: startRN,
      f: Math.hypot(goalRN.x - startRN.x, goalRN.y - startRN.y),
    });

    let steps = 0;
    while (heap.length > 0 && steps < 35000) {
      steps++;
      const { node: cur } = heap.pop();
      if (cur === goalRN) {
        const seq = [];
        let p = cur;
        while (cameFrom.has(p)) {
          const prev = cameFrom.get(p);
          seq.push({ ...prev.edge, fromNode: prev.fromNode });
          p = prev.fromNode;
        }
        seq.reverse();
        return seq;
      }
      if (closed.has(cur)) continue;
      closed.add(cur);
      const curG = gScore.get(cur);

      for (const edge of cur.edges) {
        const nxt = edge.to;
        if (closed.has(nxt)) continue;
        const tentG = curG + edge.len;
        if (tentG < (gScore.get(nxt) ?? Infinity)) {
          gScore.set(nxt, tentG);
          cameFrom.set(nxt, { fromNode: cur, edge });
          const h = Math.hypot(goalRN.x - nxt.x, goalRN.y - nxt.y);
          heap.push({ node: nxt, f: tentG + h });
        }
      }
    }
    return null;
  }

  resolveTargetAnchor(target, graph) {
    if (target.mode === "AVE" && target.aveSeg) {
      const seg = target.aveSeg;
      const entryNode = target.aveDir === 1 ? seg.nodeA : seg.nodeB;
      const exitNode = target.aveDir === 1 ? seg.nodeB : seg.nodeA;
      return {
        goalRN: graph.aveMap.get(entryNode),
        finalStep: {
          mode: "AVE",
          seg,
          dir: target.aveDir,
          fromNode: graph.aveMap.get(entryNode),
          to: graph.aveMap.get(exitNode),
          len: seg.length,
        },
      };
    }
    if (target.mode === "EXP" && target.expSeg) {
      const seg = target.expSeg;
      const entryNode = target.expDir === 1 ? seg.nodeA : seg.nodeB;
      return {
        goalRN: graph.expMap.get(entryNode),
        finalStep: {
          mode: "EXP",
          seg,
          dir: target.expDir,
          fromNode: graph.expMap.get(entryNode),
          to: graph.expMap.get(
            target.expDir === 1 ? seg.nodeB : seg.nodeA,
          ),
          len: seg.length,
        },
      };
    }
    if (target.mode === "MAIN" && graph.mainPts.length >= 2) {
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < graph.mainPts.length; i++) {
        const d = Math.abs(graph.mainPts[i].s - target.s);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      return { goalRN: graph.mainPts[bestIdx].rn, finalStep: null };
    }

    let bestRN = null;
    let bd = Infinity;
    for (const rn of graph.rNodes) {
      const d = Math.hypot(rn.x - target.x, rn.y - target.y);
      if (d < bd) {
        bd = d;
        bestRN = rn;
      }
    }
    return { goalRN: bestRN, finalStep: null };
  }

  spawnServiceVehicleForCrash(spec, target, role, cameraX, cameraY) {
    const graph = this.getServiceRoutingGraph();
    const anchor = this.resolveTargetAnchor(target, graph);
    if (!anchor || !anchor.goalRN) return null;

    const goalRN = anchor.goalRN;
    const candidates = [];

    for (const rn of graph.rNodes) {
      if (rn === goalRN || rn.edges.length === 0) continue;
      const dTarget = Math.hypot(rn.x - target.x, rn.y - target.y);
      if (dTarget < 150 || dTarget > 560) continue;
      const dCam = Math.hypot(rn.x - cameraX, rn.y - cameraY);
      const score = Math.abs(dTarget - 300) - Math.min(200, dCam * 0.25);
      candidates.push({ rn, score });
    }
    candidates.sort((a, b) => a.score - b.score);

    let routeSteps = null;
    for (let i = 0; i < Math.min(10, candidates.length); i++) {
      const seq = this.findServiceRouteAStar(candidates[i].rn, goalRN);
      if (seq && seq.length > 0) {
        routeSteps = seq;
        break;
      }
    }

    if (routeSteps && anchor.finalStep) {
      const last = routeSteps[routeSteps.length - 1];
      if (
        !(
          last.mode === anchor.finalStep.mode &&
          last.seg === anchor.finalStep.seg
        )
      ) {
        routeSteps.push(anchor.finalStep);
      }
    }

    // Fallback garantido na própria via do alvo
    if (!routeSteps || routeSteps.length === 0) {
      return this.spawnServiceFallbackOnSameRoad(spec, target, role);
    }

    const firstStep = routeSteps[0];
    const task = {
      role,
      targetId: target.id,
      phase: "DISPATCHED",
      routeSteps,
      stepIdx: 0,
      workTimer: 0,
      returningTimer: 0,
    };

    const state = this.buildInitialStateFromRouteStep(firstStep, task);
    if (!state) {
      return this.spawnServiceFallbackOnSameRoad(spec, target, role);
    }

    const v = new Vehicle(this.nextId++, spec, state);
    if (v.mode === "MAIN") this.stepMainVehicle(v, 0);
    else if (v.mode === "BRANCH") this.stepBranchVehicle(v, 0);
    else if (v.mode === "EXP") this.stepExpVehicle(v, 0);
    else if (v.mode === "AVE") this.stepAveVehicle(v, 0);

    for (const other of this.vehicles) {
      if (Math.hypot(other.x - v.x, other.y - v.y) < 16) {
        return this.spawnServiceFallbackOnSameRoad(spec, target, role);
      }
    }

    this.addVehicle(v);
    if (this.logger) {
      this.logger.log(
        "AI",
        `${spec.modelName} #${v.id} despachado para atender Veículo #${target.id}.`,
      );
    }
    return v;
  }

  buildInitialStateFromRouteStep(step, task) {
    if (step.mode === "AVE" && step.seg) {
      const seg = step.seg;
      const aveT =
        step.dir === 1
          ? Math.min(seg.length * 0.5, (seg.trimA || 10) + 6)
          : Math.max(
              seg.length * 0.5,
              seg.length - (seg.trimB || 10) - 6,
            );
      return {
        mode: "AVE",
        aveSeg: seg,
        aveDir: step.dir,
        lane: 0,
        aveT,
        serviceTask: task,
      };
    }
    if (step.mode === "EXP" && step.seg) {
      const seg = step.seg;
      const tA = step.tA ?? (step.dir === 1 ? 0 : seg.length);
      const expT = tA + step.dir * Math.min(40, step.len * 0.35);
      return {
        mode: "EXP",
        expSeg: seg,
        expDir: step.dir,
        lane: 0,
        expT,
        serviceTask: task,
      };
    }
    if (step.mode === "MAIN") {
      const s = step.startS + step.dir * Math.min(45, step.len * 0.35);
      const d = this.nav.getMainLaneOffset(step.dir, 0);
      return {
        mode: "MAIN",
        dir: step.dir,
        lane: 0,
        s,
        d,
        serviceTask: task,
      };
    }
    if (step.mode === "BRANCH" && step.branch) {
      const br = step.branch;
      const travelDir = br.dir * step.flowType;
      const d = step.startD + travelDir * Math.min(45, step.len * 0.35);
      const s = this.nav.getBranchLaneOffset(br, step.flowType, 0);
      return {
        mode: "BRANCH",
        branch: br,
        flowType: step.flowType,
        lane: 0,
        s,
        d,
        serviceTask: task,
      };
    }
    return null;
  }

  spawnServiceFallbackOnSameRoad(spec, target, role) {
    const task = {
      role,
      targetId: target.id,
      phase: "APPROACHING",
      routeSteps: [],
      stepIdx: 0,
      workTimer: 0,
      returningTimer: 0,
    };

    let state = null;
    if (target.mode === "AVE" && target.aveSeg) {
      const seg = target.aveSeg;
      const dir = target.aveDir || 1;
      const aveT = Math.max(
        seg.trimA + 5,
        Math.min(seg.length - seg.trimB - 5, target.aveT - dir * 130),
      );
      state = {
        mode: "AVE",
        aveSeg: seg,
        aveDir: dir,
        lane: Math.min(target.lane || 0, seg.cfg.lanesPerDir - 1),
        aveT,
        serviceTask: task,
      };
    } else if (target.mode === "EXP" && target.expSeg) {
      const seg = target.expSeg;
      const dir = target.expDir || 1;
      const expT = Math.max(
        seg.trimA + 15,
        Math.min(seg.length - seg.trimB - 15, target.expT - dir * 180),
      );
      state = {
        mode: "EXP",
        expSeg: seg,
        expDir: dir,
        lane: target.lane || 0,
        expT,
        serviceTask: task,
      };
    } else if (target.mode === "BRANCH" && target.branch) {
      const br = target.branch;
      const flow = target.flowType || 1;
      const travelDir = br.dir * flow;
      const d = target.d - travelDir * 180;
      const s = this.nav.getBranchLaneOffset(br, flow, target.lane || 0);
      state = {
        mode: "BRANCH",
        branch: br,
        flowType: flow,
        lane: target.lane || 0,
        s,
        d,
        serviceTask: task,
      };
    } else {
      const dir = target.dir || 1;
      const lane = Math.min(
        this.config.mainLanesPerDir - 1,
        Math.max(0, target.lane || 0),
      );
      const s = target.s - dir * 200;
      const d = this.nav.getMainLaneOffset(dir, lane);
      state = {
        mode: "MAIN",
        dir,
        lane,
        s,
        d,
        serviceTask: task,
      };
    }

    const v = new Vehicle(this.nextId++, spec, state);
    if (v.mode === "MAIN") this.stepMainVehicle(v, 0);
    else if (v.mode === "BRANCH") this.stepBranchVehicle(v, 0);
    else if (v.mode === "EXP") this.stepExpVehicle(v, 0);
    else this.stepAveVehicle(v, 0);

    this.addVehicle(v);
    return v;
  }

  stepServiceVehicleControl(v, dt) {
    const task = v.serviceTask;
    const target = task.targetId
      ? this.vehicles.find((o) => o.id === task.targetId)
      : null;

    if (task.phase === "RETURNING") {
      task.returningTimer += dt;
      v.desiredSpeed = v.baseDesiredSpeed * 0.9;
      if (v.towedVehicle) {
        this.syncTowedVehiclePose(v, v.towedVehicle, dt);
      }
      return false;
    }

    if (!target) {
      task.phase = "RETURNING";
      return false;
    }

    if (v.isFireTruck && !target.isOnFire && task.phase !== "RETURNING") {
      task.phase = "RETURNING";
      return false;
    }
    if (
      v.isTowTruck &&
      target.rescueState === "BEING_TOWED" &&
      v.towedVehicle !== target
    ) {
      task.phase = "RETURNING";
      return false;
    }

    // Verifica se já chegou na cena e deve trabalhar
    if (task.phase === "WORKING") {
      v.speed = 0;
      v.accel = 0;
      v.braking = true;

      if (v.isFireTruck) {
        v.aiState = "EXTINGUISHING";
        if (this.crashFX) {
          task.waterTimer = (task.waterTimer || 0) - dt;
          if (task.waterTimer <= 0) {
            task.waterTimer = 0.065;
            const cannonX = v.x + Math.cos(v.angle) * 1.4;
            const cannonY = v.y + Math.sin(v.angle) * 1.4;
            this.crashFX.spawnWaterJet(
              cannonX,
              cannonY,
              v.bodyH + 0.35,
              target.x,
              target.y,
              target.bodyH * 0.6,
            );
          }
        }

        target.fireIntensity = Math.max(
          0,
          (target.fireIntensity || 1.0) - 0.28 * dt,
        );
        if (target.fireIntensity <= 0) {
          target.isOnFire = false;
          target.fireIntensity = 0;
          target.rescueState = "NEEDS_TOW";
          target.assignedFireTruckId = null;
          task.phase = "RETURNING";
          if (this.logger) {
            this.logger.log(
              "AI",
              `Bombeiros #${v.id} apagaram o incêndio no Veículo #${target.id}.`,
            );
          }
        }
        return true;
      }

      if (v.isTowTruck) {
        v.aiState = "LOADING_TOW";
        task.workTimer += dt;

        // Puxa suavemente o veículo leve até a prancha durante os 2.5s
        const onFlatbed = !target.isHeavy && !target.isBus;
        if (onFlatbed) {
          const progress = Math.min(1, task.workTimer / 2.5);
          const bedX = v.x - Math.cos(v.angle) * 1.35;
          const bedY = v.y - Math.sin(v.angle) * 1.35;
          target.x +=
            (bedX - target.x) * Math.min(1, dt * 2.4 * (0.5 + progress));
          target.y +=
            (bedY - target.y) * Math.min(1, dt * 2.4 * (0.5 + progress));
          let da = v.angle - target.angle;
          while (da > Math.PI) da -= Math.PI * 2;
          while (da < -Math.PI) da += Math.PI * 2;
          target.angle += da * Math.min(1, dt * 3.0);
          target.towHeightOffset = progress * 0.72;
        }

        if (task.workTimer >= 2.5) {
          v.towedVehicle = target;
          v.towedOnFlatbed = onFlatbed;
          target.isMountedOnTowTruck = onFlatbed;
          target.rescueState = "BEING_TOWED";
          target.assignedTowTruckId = v.id;
          target.impactVx = 0;
          target.impactVy = 0;
          target.impactAngularVel = 0;
          this.syncTowedVehiclePose(v, target, dt);
          task.phase = "RETURNING";
          if (this.logger) {
            this.logger.log(
              "AI",
              `Guincho #${v.id} recolheu o Veículo #${target.id} e está deixando o local.`,
            );
          }
        }
        return true;
      }
    }

    // Fase DISPATCHED / APPROACHING
    const distToTarget = Math.hypot(target.x - v.x, target.y - v.y);
    const stopDist = v.isFireTruck ? 11.5 : 9.2;

    if (
      task.phase === "DISPATCHED" &&
      (task.stepIdx >= task.routeSteps.length - 1 || distToTarget < 42)
    ) {
      task.phase = "APPROACHING";
    }

    if (task.phase === "APPROACHING") {
      const cosA = Math.cos(v.angle);
      const sinA = Math.sin(v.angle);
      const dx = target.x - v.x;
      const dy = target.y - v.y;
      const fwd = dx * cosA + dy * sinA;

      // Se já chegou na posição segura de atendimento (ou passou alinhado perto)
      if (
        (distToTarget <= stopDist + 2.2 && fwd >= -3.5) ||
        (distToTarget <= 14.5 && fwd < 2.0)
      ) {
        task.phase = "WORKING";
        task.workTimer = 0;
        v.speed = 0;
        v.braking = true;
        v.aiState = v.isFireTruck ? "EXTINGUISHING" : "LOADING_TOW";
        return true;
      }

      // Se está muito longe e fora da via do alvo por algum desvio, move diretamente ao ponto seguro no último trecho
      if (distToTarget < 52 && fwd > 0) {
        const targetSpd = Math.max(
          2.5,
          Math.min(
            v.baseDesiredSpeed * 0.85,
            (distToTarget - stopDist) * 0.7,
          ),
        );
        v.desiredSpeed = targetSpd;
      }
    } else {
      v.desiredSpeed = v.baseDesiredSpeed * 1.18;
    }

    return false;
  }

  syncTowedVehiclePose(towTruck, towed, dt) {
    if (!towed) return;
    if (towTruck.towedOnFlatbed) {
      const bedOffset = -1.35;
      towed.x = towTruck.x + Math.cos(towTruck.angle) * bedOffset;
      towed.y = towTruck.y + Math.sin(towTruck.angle) * bedOffset;
      towed.angle = towTruck.angle;
      towed.towHeightOffset = 0.72;
      towed.speed = towTruck.speed;
      towed.crashOffsetX = 0;
      towed.crashOffsetY = 0;
      towed.crashAngleOffset = 0;
    } else {
      // Reboque traseiro para caminhões/ônibus
      const towGap = -(towTruck.length * 0.5 + towed.length * 0.5 + 1.5);
      towed.x = towTruck.x + Math.cos(towTruck.angle) * towGap;
      towed.y = towTruck.y + Math.sin(towTruck.angle) * towGap;
      let dAng = towTruck.angle - towed.angle;
      while (dAng > Math.PI) dAng -= Math.PI * 2;
      while (dAng < -Math.PI) dAng += Math.PI * 2;
      towed.angle += dAng * Math.min(1, Math.max(0.1, dt * 6.0));
      towed.speed = towTruck.speed;
      towed.wheelSpin = towTruck.wheelSpin;
    }
  }

  planServiceRouteTransition(v, node, curMode, curRef) {
    const task = v.serviceTask;
    if (!task || task.phase !== "DISPATCHED" || !task.routeSteps) {
      return false;
    }
    const nextIdx = task.stepIdx + 1;
    if (nextIdx >= task.routeSteps.length) return false;
    const nextStep = task.routeSteps[nextIdx];

    if (curMode === "AVE") {
      const fromConn = node.connections.find(
        (c) => c.seg === curRef && c.segDirFromNode === -v.aveDir,
      );
      if (!fromConn) return false;

      if (nextStep.mode === "AVE") {
        const toConn = node.connections.find(
          (c) =>
            c.seg === nextStep.seg && c.segDirFromNode === nextStep.dir,
        );
        if (!toConn) return false;
        const outLane = Math.min(v.lane, toConn.seg.cfg.lanesPerDir - 1);
        const curve =
          toConn === fromConn
            ? this.nav.buildDeadEndTurnaroundCurve(
                node,
                fromConn,
                v.lane,
                outLane,
              )
            : this.nav.buildAveCornerCurve(
                node,
                fromConn,
                toConn,
                v.lane,
                outLane,
              );
        const outDir = toConn.segDirFromNode;
        v.plannedTurn = {
          curve,
          postState: {
            mode: "AVE",
            aveSeg: toConn.seg,
            aveDir: outDir,
            lane: outLane,
            aveT:
              outDir === 1
                ? toConn.trimVal
                : toConn.seg.length - toConn.trimVal,
            serviceAdvanceStep: true,
          },
        };
        return true;
      }

      if (nextStep.mode === "MAIN") {
        const curve = this.nav.buildAveToMainCurve(
          node,
          fromConn,
          v.lane,
          nextStep.dir,
          0,
        );
        const trimMain =
          curRef.cfg.asphaltHalf + CONSTANTS.FILLET_RADIUS + 4.0;
        v.blinker = 1;
        v.plannedTurn = {
          curve,
          postState: {
            mode: "MAIN",
            dir: nextStep.dir,
            lane: 0,
            s: node.s + nextStep.dir * trimMain,
            d: this.nav.getMainLaneOffset(nextStep.dir, 0),
            serviceAdvanceStep: true,
          },
        };
        return true;
      }

      if (nextStep.mode === "BRANCH" && nextStep.branch) {
        const br = nextStep.branch;
        const curve = this.nav.buildAveToBranchCurve(
          node,
          fromConn,
          v.lane,
          nextStep.flowType,
          0,
        );
        const travelDir = br.dir * nextStep.flowType;
        const trimBranch =
          curRef.cfg.asphaltHalf + CONSTANTS.FILLET_RADIUS + 4.0;
        v.blinker = 1;
        v.plannedTurn = {
          curve,
          postState: {
            mode: "BRANCH",
            branch: br,
            flowType: nextStep.flowType,
            lane: 0,
            s: this.nav.getBranchLaneOffset(br, nextStep.flowType, 0),
            d: node.d + travelDir * trimBranch,
            serviceAdvanceStep: true,
          },
        };
        return true;
      }

      if (nextStep.mode === "EXP" && nextStep.seg) {
        const expSeg = nextStep.seg;
        const dx = node.s - expSeg.nodeA.s;
        const dy = node.d - expSeg.nodeA.d;
        const tCross = dx * expSeg.us + dy * expSeg.ud;
        const curve = this.nav.buildAveToExpCurve(
          node,
          fromConn,
          v.lane,
          nextStep.dir,
          0,
        );
        const trimExp =
          curRef.cfg.asphaltHalf + CONSTANTS.FILLET_RADIUS + 4.0;
        v.blinker = 1;
        v.plannedTurn = {
          curve,
          postState: {
            mode: "EXP",
            expSeg,
            expDir: nextStep.dir,
            lane: 0,
            expT: tCross + nextStep.dir * trimExp,
            serviceAdvanceStep: true,
          },
        };
        return true;
      }
    }

    if (curMode === "EXP") {
      if (
        nextStep.mode === "EXP" &&
        nextStep.seg === curRef &&
        nextStep.dir === v.expDir
      ) {
        task.stepIdx++;
        return true;
      }
      const fromConn = node.connections?.find(
        (c) => c.seg === curRef && c.segDirFromNode === -v.expDir,
      );
      if (nextStep.mode === "EXP" && fromConn) {
        const toConn = node.connections.find(
          (c) =>
            c.seg === nextStep.seg && c.segDirFromNode === nextStep.dir,
        );
        if (toConn) {
          const curve = this.nav.buildExpCornerCurve(
            node,
            fromConn,
            toConn,
            v.lane,
          );
          v.plannedTurn = {
            curve,
            postState: {
              mode: "EXP",
              expSeg: toConn.seg,
              expDir: nextStep.dir,
              lane: v.lane,
              expT:
                nextStep.dir === 1
                  ? node.trimExp
                  : toConn.seg.length - node.trimExp,
              serviceAdvanceStep: true,
            },
          };
          return true;
        }
      }
      if (nextStep.mode === "MAIN" && node.kind === "MAIN_T") {
        const curve = this.nav.buildExpToMainCurve(
          node,
          v.lane,
          nextStep.dir,
          0,
        );
        v.plannedTurn = {
          curve,
          postState: {
            mode: "MAIN",
            dir: nextStep.dir,
            lane: 0,
            s: node.s + nextStep.dir * node.trimMain,
            d: this.nav.getMainLaneOffset(nextStep.dir, 0),
            serviceAdvanceStep: true,
          },
        };
        return true;
      }
      if (nextStep.mode === "BRANCH" && fromConn && node.branch) {
        const br = node.branch;
        const curve = this.nav.buildExpToBranchCurve(
          node,
          fromConn,
          v.lane,
          nextStep.flowType,
          0,
        );
        const travelDir = br.dir * nextStep.flowType;
        v.plannedTurn = {
          curve,
          postState: {
            mode: "BRANCH",
            branch: br,
            flowType: nextStep.flowType,
            lane: 0,
            s: this.nav.getBranchLaneOffset(br, nextStep.flowType, 0),
            d: node.d + travelDir * node.trimBranch,
            serviceAdvanceStep: true,
          },
        };
        return true;
      }
    }

    return false;
  }

  getEffectiveImpactMass(v) {
    if (v.isBicycle) return 650;
    if (v.isMoto) return 950;
    if (v.isHeavy || v.isBus) {
      return Math.max(14000, (v.massKg || 14000) * 1.85);
    }
    return Math.max(1900, (v.massKg || 1350) * 1.5);
  }

  stepCrashedVehicle(v, dt) {
    v.speed = 0;
    v.accel = 0;
    v.braking = true;

    const prevX = v.x;
    const prevY = v.y;
    v.x += v.impactVx * dt;
    v.y += v.impactVy * dt;
    v.angle += v.impactAngularVel * dt;

    const impSpeed = Math.hypot(v.impactVx, v.impactVy);
    if (impSpeed > 2.2 && this.crashFX && v.skidCooldown <= 0) {
      v.skidCooldown = 0.045;
      const sinA = Math.sin(v.angle);
      const cosA = Math.cos(v.angle);
      const off = v.width * 0.36;
      this.crashFX.addSkidmark(
        prevX - sinA * off,
        prevY + cosA * off,
        v.x - sinA * off,
        v.y + cosA * off,
        0.24,
      );
      this.crashFX.addSkidmark(
        prevX + sinA * off,
        prevY - cosA * off,
        v.x + sinA * off,
        v.y - cosA * off,
        0.24,
      );
    }

    // Atrito alto de pneu/lataria no asfalto + desaceleração seca
    const drag = Math.exp(-11.0 * dt);
    v.impactVx *= drag;
    v.impactVy *= drag;
    const spdAfterDrag = Math.hypot(v.impactVx, v.impactVy);
    if (spdAfterDrag > 0.001) {
      const dryFriction = Math.min(spdAfterDrag, 13.5 * dt);
      const scale = (spdAfterDrag - dryFriction) / spdAfterDrag;
      v.impactVx *= scale;
      v.impactVy *= scale;
    }

    v.impactAngularVel *= Math.exp(-13.5 * dt);
    if (Math.hypot(v.impactVx, v.impactVy) < 0.05) {
      v.impactVx = 0;
      v.impactVy = 0;
    }
    if (Math.abs(v.impactAngularVel) < 0.02) {
      v.impactAngularVel = 0;
    }
  }

  resolveVehicleCollisions(dt) {
    this.rebuildSpatialGrids();
    const vehs = this.vehicles;
    const now = this.simTime;

    for (let i = 0; i < vehs.length; i++) {
      const a = vehs[i];
      if (a.isMountedOnTowTruck) continue;
      const searchR = Math.max(a.length, a.width) + 10;
      const near = this.vehicleGrid.queryRadius(
        a.x,
        a.y,
        searchR,
        this._nearVehs,
      );

      for (let k = 0; k < near.length; k++) {
        const b = near[k];
        if (b.id <= a.id || b.isMountedOnTowTruck) continue;

        if (
          (a.isTowTruck && a.towedVehicle === b) ||
          (b.isTowTruck && b.towedVehicle === a)
        ) {
          continue;
        }

        const maxSpan = (a.length + b.length) * 0.55;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        if (dx * dx + dy * dy > maxSpan * maxSpan) continue;

        const hit = this.testOBBCollision(
          a.getCollisionBox(),
          b.getCollisionBox(),
        );
        if (!hit) continue;

        const effMassA = this.getEffectiveImpactMass(a);
        const effMassB = this.getEffectiveImpactMass(b);
        const invMassA = 1 / effMassA;
        const invMassB = 1 / effMassB;
        const invSum = invMassA + invMassB;

        // 1. Separação posicional limitada por frame para evitar saltos bruscos
        const sepTotal = Math.min(0.65, hit.penetration + 0.015);
        const sepA = sepTotal * (invMassA / invSum);
        const sepB = sepTotal * (invMassB / invSum);

        if (a.isCrashed) {
          a.x -= hit.nx * sepA;
          a.y -= hit.ny * sepA;
        } else {
          a.crashOffsetX -= hit.nx * sepA;
          a.crashOffsetY -= hit.ny * sepA;
          a.x -= hit.nx * sepA;
          a.y -= hit.ny * sepA;
          if (Math.hypot(a.crashOffsetX, a.crashOffsetY) > 0.16) {
            a.offNodeRecovery = true;
          }
        }
        if (b.isCrashed) {
          b.x += hit.nx * sepB;
          b.y += hit.ny * sepB;
        } else {
          b.crashOffsetX += hit.nx * sepB;
          b.crashOffsetY += hit.ny * sepB;
          b.x += hit.nx * sepB;
          b.y += hit.ny * sepB;
          if (Math.hypot(b.crashOffsetX, b.crashOffsetY) > 0.16) {
            b.offNodeRecovery = true;
          }
        }

        // Impede que veículos encostados continuem acelerando um contra o outro
        const aIntoB =
          Math.cos(a.angle) * hit.nx + Math.sin(a.angle) * hit.ny;
        const bIntoA = -(
          Math.cos(b.angle) * hit.nx +
          Math.sin(b.angle) * hit.ny
        );
        if (
          aIntoB > 0.2 &&
          !a.isCrashed &&
          a.maneuverState !== "REVERSE_CLEAR"
        ) {
          a.speed = 0;
          a.braking = true;
          a.stuckAgainstId = b.id;
        }
        if (
          bIntoA > 0.2 &&
          !b.isCrashed &&
          b.maneuverState !== "REVERSE_CLEAR"
        ) {
          b.speed = 0;
          b.braking = true;
          b.stuckAgainstId = a.id;
        }

        // Cooldown por par para não multiplicar dano/impulso enquanto separados
        const graceUntil = a.hitGraceMap.get(b.id) || 0;
        if (now < graceUntil) {
          continue;
        }

        // 2. Impulso inelástico pesado (pouco ricochete, alta inércia)
        const vAx = Math.cos(a.angle) * a.speed + a.impactVx;
        const vAy = Math.sin(a.angle) * a.speed + a.impactVy;
        const vBx = Math.cos(b.angle) * b.speed + b.impactVx;
        const vBy = Math.sin(b.angle) * b.speed + b.impactVy;

        const rvx = vBx - vAx;
        const rvy = vBy - vAy;
        const relVn = rvx * hit.nx + rvy * hit.ny;

        if (relVn < -0.35) {
          a.hitGraceMap.set(b.id, now + 0.5);
          b.hitGraceMap.set(a.id, now + 0.5);

          const restitution = 0.035;
          const j = (-(1 + restitution) * relVn) / invSum;
          const impX = j * hit.nx;
          const impY = j * hit.ny;

          const clampImpulseVec = (vx, vy, maxV) => {
            const m = Math.hypot(vx, vy);
            if (m <= maxV) return { x: vx, y: vy };
            const sc = maxV / m;
            return { x: vx * sc, y: vy * sc };
          };

          const maxImpulseFor = (veh) => {
            if (veh.isHeavy || veh.isBus) return 1.15;
            if (veh.massKg >= 2000) return 1.85;
            if (veh.isBicycle || veh.isMoto) return 2.6;
            return 2.2;
          };

          const dvA = clampImpulseVec(
            -impX * invMassA * 0.22,
            -impY * invMassA * 0.22,
            maxImpulseFor(a),
          );
          const dvB = clampImpulseVec(
            impX * invMassB * 0.22,
            impY * invMassB * 0.22,
            maxImpulseFor(b),
          );

          const impactSpeed = -relVn;

          // Toques leves/moderados (< 3.2 m/s) apenas param os carros, sem arremesso
          if (impactSpeed >= 3.2) {
            a.impactVx += dvA.x;
            a.impactVy += dvA.y;
            b.impactVx += dvB.x;
            b.impactVy += dvB.y;

            if (!a.isCrashed) a.offNodeRecovery = true;
            if (!b.isCrashed) b.offNodeRecovery = true;

            if (impactSpeed >= 4.2) {
              const rAx = hit.contactX - a.x;
              const rAy = hit.contactY - a.y;
              const rBx = hit.contactX - b.x;
              const rBy = hit.contactY - b.y;
              const maxSpinA = a.isHeavy || a.isBus ? 0.16 : 0.45;
              const maxSpinB = b.isHeavy || b.isBus ? 0.16 : 0.45;

              a.impactAngularVel += Math.max(
                -maxSpinA,
                Math.min(
                  maxSpinA,
                  (rAx * -impY - rAy * -impX) * invMassA * 0.016,
                ),
              );
              b.impactAngularVel += Math.max(
                -maxSpinB,
                Math.min(
                  maxSpinB,
                  (rBx * impY - rBy * impX) * invMassB * 0.016,
                ),
              );
            }
          }

          a.speed = Math.max(
            0,
            a.speed * (impactSpeed > 3.2 ? 0.2 : 0.45),
          );
          b.speed = Math.max(
            0,
            b.speed * (impactSpeed > 3.2 ? 0.2 : 0.45),
          );

          // 3. Dano
          if (impactSpeed > 1.5) {
            const massRatioA =
              b.massKg / Math.max(100, a.massKg + b.massKg);
            const massRatioB =
              a.massKg / Math.max(100, a.massKg + b.massKg);

            this.applyCrashDamage(
              a,
              impactSpeed,
              hit.contactX,
              hit.contactY,
              massRatioA,
              -hit.nx,
              -hit.ny,
            );
            this.applyCrashDamage(
              b,
              impactSpeed,
              hit.contactX,
              hit.contactY,
              massRatioB,
              hit.nx,
              hit.ny,
            );

            if (this.crashFX && impactSpeed > 2.4) {
              this.crashFX.spawnCrashImpact(
                hit.contactX,
                hit.contactY,
                hit.nx,
                hit.ny,
                Math.min(12, impactSpeed * 0.75),
              );
            }
            if (this.worldAudio && impactSpeed > 2.2) {
              this.worldAudio.playCrashSound(
                hit.contactX,
                hit.contactY,
                impactSpeed,
              );
            }
          }
        }
      }
    }
  }

  applyCrashDamage(
    v,
    impactSpeed,
    contactX,
    contactY,
    massRatio,
    pushNx,
    pushNy,
  ) {
    const durability = Math.max(
      0.75,
      (v.durability || 1.25) * (v.isServiceVehicle ? 2.2 : 1.0),
    );

    const effectiveImpact = Math.max(0, impactSpeed - 1.65);
    const massFactor = 0.45 + Math.min(1.15, massRatio * 1.35);
    const rawDmg =
      (effectiveImpact * effectiveImpact * 0.22 * massFactor) /
      durability;
    const damage = Math.min(82, Math.max(0.2, rawDmg));

    const prevIntegrity = v.integrity;
    v.integrity = Math.max(0, v.integrity - damage);

    const dx = contactX - v.x;
    const dy = contactY - v.y;
    const cosA = Math.cos(v.angle);
    const sinA = Math.sin(v.angle);
    const localFwd = dx * cosA + dy * sinA;
    const localLat = -dx * sinA + dy * cosA;
    const normFwd = localFwd / Math.max(0.5, v.length * 0.5);
    const normLat = localLat / Math.max(0.4, v.width * 0.5);

    const zoneAmt = Math.min(1, damage / 42);
    let scratchSurface = "TOP";
    if (Math.abs(normFwd) >= Math.abs(normLat)) {
      if (normFwd >= 0) {
        v.damageZones.front = Math.min(1, v.damageZones.front + zoneAmt);
        if (damage > 18) {
          if (normLat <= 0.25) v.brokenLights.headLeft = true;
          if (normLat >= -0.25) v.brokenLights.headRight = true;
        }
      } else {
        v.damageZones.rear = Math.min(1, v.damageZones.rear + zoneAmt);
        if (damage > 18) {
          if (normLat <= 0.25) v.brokenLights.tailLeft = true;
          if (normLat >= -0.25) v.brokenLights.tailRight = true;
        }
      }
    } else if (normLat < 0) {
      v.damageZones.left = Math.min(1, v.damageZones.left + zoneAmt);
      scratchSurface = "LEFT";
    } else {
      v.damageZones.right = Math.min(1, v.damageZones.right + zoneAmt);
      scratchSurface = "RIGHT";
    }

    if (impactSpeed > 2.2) {
      const scCount = Math.min(4, Math.max(1, Math.round(damage / 12)));
      for (let s = 0; s < scCount && v.scratches.length < 28; s++) {
        v.scratches.push({
          surface: s === 0 ? "TOP" : scratchSurface,
          u: Math.max(
            0.08,
            Math.min(
              0.92,
              0.5 + normFwd * 0.4 + (Math.random() - 0.5) * 0.16,
            ),
          ),
          v: Math.max(
            0.12,
            Math.min(
              0.88,
              scratchSurface === "TOP"
                ? 0.5 + normLat * 0.35
                : 0.35 + Math.random() * 0.4,
            ),
          ),
          len: 0.35 + Math.random() * 0.65,
          angle: (Math.random() - 0.5) * 0.6,
          width: 0.04 + Math.random() * 0.04,
          dark: Math.random() < 0.55,
        });
      }
    }

    // Pulo vertical (heave) só em impactos realmente fortes, e balanço contido
    const localPushFwd = pushNx * cosA + pushNy * sinA;
    const localPushLat = -pushNx * sinA + pushNy * cosA;
    if (impactSpeed >= 3.8) {
      v.heaveVel += 0.3 + Math.min(1.2, (impactSpeed - 3.5) * 0.1);
    }
    v.pitchVel += -localPushFwd * Math.min(1.0, impactSpeed * 0.1);
    v.rollVel += localPushLat * Math.min(1.1, impactSpeed * 0.11);

    v.desiredSpeed =
      v.baseDesiredSpeed *
      Math.max(0.45, 0.45 + 0.55 * (v.integrity / 100));

    if (
      !v.isBicycle &&
      !v.isOnFire &&
      v.integrity <= 14 &&
      impactSpeed >= 11.5
    ) {
      const fireChance =
        impactSpeed >= 18 ? 0.65 : impactSpeed >= 14 ? 0.42 : 0.24;
      if (Math.random() < fireChance) {
        v.isOnFire = true;
        v.fireIntensity = 1.0;
        v.rescueState = "NEEDS_FIRE_AND_TOW";
      }
    }

    if (v.integrity <= 0) {
      const newlyCrashed = !v.isCrashed;
      v.isCrashed = true;
      v.speed = 0;
      if (!v.isOnFire && v.rescueState !== "BEING_TOWED") {
        v.rescueState = "NEEDS_TOW";
      }
      if (newlyCrashed && prevIntegrity > 0 && this.logger) {
        this.logger.log(
          "AI",
          `Colisão severa: Veículo #${v.id} (${v.modelName}) inutilizado${v.isOnFire ? " e EM CHAMAS" : ""}.`,
        );
      }
    } else if (impactSpeed >= 4.5 && v.crashTimer <= 0) {
      v.crashTimer = 1.1 + Math.random() * 1.1;
    } else if (impactSpeed >= 2.1 && v.crashTimer <= 0) {
      v.crashTimer = 0.55 + Math.random() * 0.45;
    }
  }

  normalizeAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  getRailPose(v) {
    if (v.mode === "MAIN") {
      const lat =
        v.laneLerp < 1.0
          ? v.fromLaneOffset +
            (this.nav.getMainLaneOffset(v.dir, v.targetLane) -
              v.fromLaneOffset) *
              this.quinticEase(v.laneLerp)
          : this.nav.getMainLaneOffset(v.dir, v.lane);
      const pos = this.nav.toWorld(v.s, lat);
      const fwd = this.nav.toWorld(v.dir, 0);
      return { x: pos.x, y: pos.y, angle: Math.atan2(fwd.y, fwd.x) };
    }
    if (v.mode === "BRANCH" && v.branch) {
      const travelDir = v.branch.dir * v.flowType;
      const s = this.nav.getBranchLaneOffset(
        v.branch,
        v.flowType,
        v.lane,
      );
      const pos = this.nav.toWorld(s, v.d);
      const fwd = this.nav.toWorld(0, travelDir);
      return { x: pos.x, y: pos.y, angle: Math.atan2(fwd.y, fwd.x) };
    }
    if (v.mode === "EXP" && v.expSeg) {
      const lat =
        v.laneLerp < 1.0
          ? v.fromLaneOffset +
            (this.nav.getExpLaneOffset(v.expDir, v.targetLane) -
              v.fromLaneOffset) *
              this.quinticEase(v.laneLerp)
          : this.nav.getExpLaneOffset(v.expDir, v.lane);
      const pos = this.nav.getExpSegmentWorldPos(v.expSeg, v.expT, lat);
      return {
        x: pos.x,
        y: pos.y,
        angle: Math.atan2(v.expSeg.uy * v.expDir, v.expSeg.ux * v.expDir),
      };
    }
    if (v.mode === "AVE" && v.aveSeg) {
      const lat =
        v.laneLerp < 1.0
          ? v.fromLaneOffset +
            (this.nav.getAveLaneOffset(
              v.aveSeg.cfg,
              v.aveDir,
              v.targetLane,
            ) -
              v.fromLaneOffset) *
              this.quinticEase(v.laneLerp)
          : this.nav.getAveLaneOffset(v.aveSeg.cfg, v.aveDir, v.lane);
      const pos = this.nav.getAveSegmentWorldPos(v.aveSeg, v.aveT, lat);
      return {
        x: pos.x,
        y: pos.y,
        angle: Math.atan2(v.aveSeg.uy * v.aveDir, v.aveSeg.ux * v.aveDir),
      };
    }
    if (v.mode === "BIKE" && v.bikeSeg) {
      const lat = this.nav.getBikeLaneOffset(v.bikeSeg, v.bikeDir);
      const pos = this.nav.getAveSegmentWorldPos(v.bikeSeg, v.bikeT, lat);
      return {
        x: pos.x,
        y: pos.y,
        angle: Math.atan2(
          v.bikeSeg.uy * v.bikeDir,
          v.bikeSeg.ux * v.bikeDir,
        ),
      };
    }
    if (v.mode === "BEZIER" && v.bezier) {
      return v.bezier.sampleAtDistance(v.bezierDist);
    }
    return { x: v.x, y: v.y, angle: v.angle };
  }

  syncRailParamFromWorld(v, wx, wy) {
    if (v.mode === "MAIN") {
      const loc = this.nav.toLocal(wx, wy);
      v.s = loc.s;
    } else if (v.mode === "BRANCH" && v.branch) {
      const loc = this.nav.toLocal(wx, wy);
      v.d = loc.d;
    } else if (v.mode === "EXP" && v.expSeg) {
      const seg = v.expSeg;
      const trim = v.expDir === 1 ? seg.trimB : seg.trimA;
      const minT = v.expDir === 1 ? seg.trimA : trim + 1.0;
      const maxT =
        v.expDir === 1 ? seg.length - trim - 1.0 : seg.length - seg.trimB;
      const proj =
        (wx - seg.nodeA.x) * seg.ux + (wy - seg.nodeA.y) * seg.uy;
      v.expT = Math.max(minT, Math.min(maxT, proj));
    } else if (v.mode === "AVE" && v.aveSeg) {
      const seg = v.aveSeg;
      const trim = v.aveDir === 1 ? seg.trimB : seg.trimA;
      const minT = v.aveDir === 1 ? seg.trimA : trim + 1.0;
      const maxT =
        v.aveDir === 1 ? seg.length - trim - 1.0 : seg.length - seg.trimB;
      const proj =
        (wx - seg.nodeA.x) * seg.ux + (wy - seg.nodeA.y) * seg.uy;
      v.aveT = Math.max(minT, Math.min(maxT, proj));
    } else if (v.mode === "BIKE" && v.bikeSeg) {
      const seg = v.bikeSeg;
      const proj =
        (wx - seg.nodeA.x) * seg.ux + (wy - seg.nodeA.y) * seg.uy;
      v.bikeT = Math.max(2, Math.min(seg.length - 2, proj));
    } else if (v.mode === "BEZIER" && v.bezier && v.bezier.lut) {
      let bestS = v.bezierDist;
      let bestD2 = Infinity;
      for (let i = 0; i < v.bezier.lut.length; i++) {
        const p = v.bezier.lut[i];
        const d2 = (p.x - wx) * (p.x - wx) + (p.y - wy) * (p.y - wy);
        if (d2 < bestD2) {
          bestD2 = d2;
          bestS = p.s;
        }
      }
      v.bezierDist = Math.max(v.bezierDist, bestS);
    }
  }

  applyResidualInertia(v, dt, recoverToLane, worldPose = null) {
    const prevOffX = v.crashOffsetX;
    const prevOffY = v.crashOffsetY;

    // Se não há deslocamento relevante e estamos em modo normal, só amortece resíduo mínimo
    const offMag = Math.hypot(v.crashOffsetX, v.crashOffsetY);
    const needSteerRecovery =
      recoverToLane &&
      (v.offNodeRecovery ||
        offMag > 0.22 ||
        Math.abs(v.crashAngleOffset) > 0.05);

    if (needSteerRecovery && worldPose) {
      v.offNodeRecovery = true;
      const railX = v.x;
      const railY = v.y;
      const railAngle = v.angle;

      let curX = worldPose.x + v.impactVx * dt;
      let curY = worldPose.y + v.impactVy * dt;
      let curAngle = this.normalizeAngle(
        worldPose.angle + v.impactAngularVel * dt,
      );

      // Ponto de visada à frente no node/faixa para esterçar suavemente
      const lookDist = Math.max(
        7.5,
        Math.min(18.0, 6.5 + v.speed * 0.65),
      );
      const lookX = railX + Math.cos(railAngle) * lookDist;
      const lookY = railY + Math.sin(railAngle) * lookDist;

      if (v.speed > 0.2) {
        const targetAngle = Math.atan2(lookY - curY, lookX - curX);
        const err = this.normalizeAngle(targetAngle - curAngle);
        const turnRadius =
          v.isHeavy || v.isBus
            ? 8.2
            : v.isBicycle || v.isMoto
              ? 3.2
              : 5.0;
        const maxSteer = (v.speed / turnRadius) * dt;
        const steerStep = Math.max(
          -maxSteer,
          Math.min(maxSteer, err * Math.min(1, dt * 6.5)),
        );
        curAngle = this.normalizeAngle(curAngle + steerStep);

        curX += Math.cos(curAngle) * v.speed * dt;
        curY += Math.sin(curAngle) * v.speed * dt;
      }

      // Seta aponta para o lado da faixa onde o carro quer voltar
      const sideToRail =
        -(railX - curX) * Math.sin(curAngle) +
        (railY - curY) * Math.cos(curAngle);
      if (Math.abs(sideToRail) > 0.45 && !v.plannedTurn) {
        v.blinker = sideToRail > 0 ? 1 : -1;
      }

      v.crashOffsetX = curX - railX;
      v.crashOffsetY = curY - railY;
      v.crashAngleOffset = this.normalizeAngle(curAngle - railAngle);

      const remOff = Math.hypot(v.crashOffsetX, v.crashOffsetY);
      const remAng = Math.abs(v.crashAngleOffset);
      if (
        remOff < 0.2 &&
        remAng < 0.05 &&
        Math.hypot(v.impactVx, v.impactVy) < 0.15
      ) {
        const snapSmooth = Math.exp(-9.0 * dt);
        v.crashOffsetX *= snapSmooth;
        v.crashOffsetY *= snapSmooth;
        v.crashAngleOffset *= snapSmooth;
        if (
          Math.hypot(v.crashOffsetX, v.crashOffsetY) < 0.03 &&
          Math.abs(v.crashAngleOffset) < 0.01
        ) {
          v.crashOffsetX = 0;
          v.crashOffsetY = 0;
          v.crashAngleOffset = 0;
          v.offNodeRecovery = false;
          if (
            !v.plannedTurn &&
            v.laneChangePrep <= 0 &&
            v.laneLerp >= 1.0
          ) {
            v.blinker = 0;
          }
        }
      }

      v.x = railX + v.crashOffsetX;
      v.y = railY + v.crashOffsetY;
      v.angle = this.normalizeAngle(railAngle + v.crashAngleOffset);
    } else {
      v.crashOffsetX += v.impactVx * dt;
      v.crashOffsetY += v.impactVy * dt;
      v.crashAngleOffset = this.normalizeAngle(
        v.crashAngleOffset + v.impactAngularVel * dt,
      );

      if (recoverToLane) {
        const rec = Math.exp(-8.5 * dt);
        v.crashOffsetX *= rec;
        v.crashOffsetY *= rec;
        v.crashAngleOffset *= rec;
        if (Math.abs(v.crashOffsetX) < 0.005) v.crashOffsetX = 0;
        if (Math.abs(v.crashOffsetY) < 0.005) v.crashOffsetY = 0;
        if (Math.abs(v.crashAngleOffset) < 0.003) v.crashAngleOffset = 0;
        v.offNodeRecovery = false;
      }

      const maxOff = v.isBicycle || v.isMoto ? 1.8 : 4.5;
      const mag = Math.hypot(v.crashOffsetX, v.crashOffsetY);
      if (mag > maxOff && !recoverToLane) {
        v.crashOffsetX = (v.crashOffsetX / mag) * maxOff;
        v.crashOffsetY = (v.crashOffsetY / mag) * maxOff;
      }

      v.x += v.crashOffsetX;
      v.y += v.crashOffsetY;
      v.angle = this.normalizeAngle(v.angle + v.crashAngleOffset);
    }

    // Atrito firme na inércia de impacto
    const drag = Math.exp(-11.0 * dt);
    v.impactVx *= drag;
    v.impactVy *= drag;
    const impSpd = Math.hypot(v.impactVx, v.impactVy);
    if (impSpd > 0.001) {
      const dry = Math.min(impSpd, 13.0 * dt);
      const sc = (impSpd - dry) / impSpd;
      v.impactVx *= sc;
      v.impactVy *= sc;
    }
    v.impactAngularVel *= Math.exp(-13.0 * dt);
    if (Math.hypot(v.impactVx, v.impactVy) < 0.04) {
      v.impactVx = 0;
      v.impactVy = 0;
    }
    if (Math.abs(v.impactAngularVel) < 0.015) {
      v.impactAngularVel = 0;
    }

    if (
      this.crashFX &&
      v.skidCooldown <= 0 &&
      Math.hypot(v.impactVx, v.impactVy) > 2.5
    ) {
      v.skidCooldown = 0.05;
      this.crashFX.addSkidmark(
        v.x - (v.crashOffsetX - prevOffX) * 1.5,
        v.y - (v.crashOffsetY - prevOffY) * 1.5,
        v.x,
        v.y,
        0.24,
      );
    }
  }

  isRearClear(v, checkDist = 5.5) {
    const buf = this._maneuverBuf || (this._maneuverBuf = []);
    const cosA = Math.cos(v.angle);
    const sinA = Math.sin(v.angle);
    const cx = v.x - cosA * (v.length * 0.5 + checkDist * 0.5);
    const cy = v.y - sinA * (v.length * 0.5 + checkDist * 0.5);
    const near = this.vehicleGrid.queryRadius(cx, cy, checkDist + 4, buf);
    for (let i = 0; i < near.length; i++) {
      const o = near[i];
      if (o.id === v.id || o.isMountedOnTowTruck) continue;
      const dx = o.x - v.x;
      const dy = o.y - v.y;
      const fwd = dx * cosA + dy * sinA;
      const lat = Math.abs(-dx * sinA + dy * cosA);
      const minBack = -(v.length * 0.5 + o.length * 0.5 + checkDist);
      if (
        fwd < -0.5 &&
        fwd > minBack &&
        lat < (v.width + o.width) * 0.65
      ) {
        return false;
      }
    }
    return true;
  }

  isSideClear(v, sideSign, latShift = 2.8) {
    const buf = this._maneuverBuf || (this._maneuverBuf = []);
    const cosA = Math.cos(v.angle);
    const sinA = Math.sin(v.angle);
    const rightX = -sinA;
    const rightY = cosA;
    const probeX = v.x + cosA * 3.5 + rightX * sideSign * latShift;
    const probeY = v.y + sinA * 3.5 + rightY * sideSign * latShift;
    const near = this.vehicleGrid.queryRadius(probeX, probeY, 9.5, buf);
    for (let i = 0; i < near.length; i++) {
      const o = near[i];
      if (o.id === v.id || o.isMountedOnTowTruck) continue;
      const dx = o.x - probeX;
      const dy = o.y - probeY;
      if (Math.hypot(dx, dy) < (v.width + o.width) * 0.65 + 1.4) {
        return false;
      }
    }
    return true;
  }

  evaluateAccidentManeuverTrigger(v, leaderInfo, dt) {
    if (
      v.isCrashed ||
      v.crashTimer > 0 ||
      v.isBicycle ||
      v.isMountedOnTowTruck ||
      v.mode === "TERMINAL_PATIO" ||
      v.mode === "BIKE" ||
      v.maneuverState
    ) {
      return;
    }

    if (v.maneuverCooldown > 0) {
      v.maneuverCooldown = Math.max(0, v.maneuverCooldown - dt);
      return;
    }

    // Verifica se está parado/encostado em obstáculo real (não em fila de semáforo!)
    let obstacle = null;
    let gap = Infinity;

    if (leaderInfo && leaderInfo.vehicle.id > 0) {
      const lead = leaderInfo.vehicle;
      const isSignalQueue =
        lead.leaderId === -999999 || lead.leaderId === -999998;
      const isAccidentOrStuck =
        lead.isCrashed ||
        lead.crashTimer > 0 ||
        lead.stuckAgainstId === v.id ||
        lead.maneuverState === "REVERSE_CLEAR" ||
        (!isSignalQueue &&
          lead.speed < 0.45 &&
          (Math.abs(lead.crashAngleOffset) > 0.12 ||
            v.stuckTimer > 1.35));

      if (isAccidentOrStuck && leaderInfo.gap < 18) {
        obstacle = lead;
        gap = leaderInfo.gap;
      }
    } else if (v.stuckAgainstId) {
      const other = this.vehicles.find((o) => o.id === v.stuckAgainstId);
      if (
        other &&
        Math.hypot(other.x - v.x, other.y - v.y) < v.length + other.length
      ) {
        obstacle = other;
        gap = 0.5;
      } else {
        v.stuckAgainstId = null;
      }
    }

    if (obstacle) {
      v.stuckTimer += dt;
    } else {
      v.stuckTimer = Math.max(0, v.stuckTimer - dt * 1.5);
      v.stuckAgainstId = null;
      return;
    }

    // Só quem está atrás ou com ID maior recua primeiro para evitar dança dupla
    const otherPushesMe =
      obstacle &&
      !obstacle.isCrashed &&
      obstacle.crashTimer <= 0 &&
      obstacle.maneuverState === "REVERSE_CLEAR";
    if (otherPushesMe) return;

    const cosA = Math.cos(v.angle);
    const sinA = Math.sin(v.angle);
    const sideToObs =
      -(obstacle.x - v.x) * sinA + (obstacle.y - v.y) * cosA;
    const preferredSide = sideToObs >= 0 ? -1 : 1; // Contorna para o lado oposto ao obstáculo
    const chosenSide = this.isSideClear(v, preferredSide, 2.9)
      ? preferredSide
      : this.isSideClear(v, -preferredSide, 2.9)
        ? -preferredSide
        : preferredSide;

    // Se está muito colado (< 4.0m) ou torto após batida: ré curta e depois desvia
    if ((gap < 4.0 || v.stuckAgainstId) && v.stuckTimer >= 0.45) {
      v.maneuverObstacleId = obstacle.id;
      v.maneuverSide = chosenSide;
      v.offNodeRecovery = true;
      if (this.isRearClear(v, 4.8)) {
        v.maneuverState = "REVERSE_CLEAR";
        v.maneuverTimer = 0.85 + Math.random() * 0.35;
        v.blinker = chosenSide;
      } else {
        v.maneuverState = "BYPASS_OBSTACLE";
        v.maneuverTimer = 1.9;
        v.blinker = chosenSide;
      }
      v.stuckTimer = 0;
      v.stuckAgainstId = null;
      return;
    }

    // Se está atrás de acidente em via de faixa única ou perto demais de cruzamento para troca normal
    if (gap >= 4.0 && gap < 16.0 && v.stuckTimer >= 1.8) {
      v.maneuverObstacleId = obstacle.id;
      v.maneuverSide = chosenSide;
      v.offNodeRecovery = true;
      v.maneuverState = "BYPASS_OBSTACLE";
      v.maneuverTimer = 2.2;
      v.blinker = chosenSide;
      v.stuckTimer = 0;
    }
  }

  stepAccidentManeuver(v, dt) {
    v.maneuverTimer -= dt;
    v.blinker = v.maneuverSide;

    const railBefore = this.getRailPose(v);

    if (v.maneuverState === "REVERSE_CLEAR") {
      v.aiState = "MANEUVER_REVERSE";
      if (!this.isRearClear(v, 2.6)) {
        v.speed = 0;
        v.maneuverState = "BYPASS_OBSTACLE";
        v.maneuverTimer = 2.0;
        return;
      }

      v.speed = 2.5;
      v.braking = true;
      // Dá ré esterçando a traseira para o lado oposto ao desvio (aponta o nariz para a saída)
      const yawRate = v.maneuverSide * (v.isHeavy ? 0.25 : 0.48);
      v.angle = this.normalizeAngle(v.angle + yawRate * dt);
      v.x -= Math.cos(v.angle) * v.speed * dt;
      v.y -= Math.sin(v.angle) * v.speed * dt;

      this.syncRailParamFromWorld(v, v.x, v.y);
      const rail = this.getRailPose(v);
      v.crashOffsetX = v.x - rail.x;
      v.crashOffsetY = v.y - rail.y;
      v.crashAngleOffset = this.normalizeAngle(v.angle - rail.angle);

      if (v.maneuverTimer <= 0) {
        v.maneuverState = "BYPASS_OBSTACLE";
        v.maneuverTimer = 2.1;
        v.speed = 0;
      }
      return;
    }

    if (v.maneuverState === "BYPASS_OBSTACLE") {
      v.aiState = "MANEUVER_BYPASS";
      // Verifica se já ultrapassou o obstáculo
      const obs = v.maneuverObstacleId
        ? this.vehicles.find((o) => o.id === v.maneuverObstacleId)
        : null;

      const railFwdX = Math.cos(railBefore.angle);
      const railFwdY = Math.sin(railBefore.angle);
      const railRightX = -railFwdY;
      const railRightY = railFwdX;

      let clearedObstacle = false;
      if (!obs) {
        clearedObstacle = v.maneuverTimer < 0.8;
      } else {
        const relFwd =
          (v.x - obs.x) * railFwdX + (v.y - obs.y) * railFwdY;
        if (relFwd > obs.length * 0.5 + v.length * 0.55 + 1.5) {
          clearedObstacle = true;
        }
      }

      // Alvo deslocado lateralmente para contornar o acidente
      const bypassLat = v.maneuverSide * (v.isHeavy ? 3.2 : 2.8);
      const lookAhead = 7.5;
      const targetX =
        railBefore.x + railFwdX * lookAhead + railRightX * bypassLat;
      const targetY =
        railBefore.y + railFwdY * lookAhead + railRightY * bypassLat;

      const desiredAngle = Math.atan2(targetY - v.y, targetX - v.x);
      const err = this.normalizeAngle(desiredAngle - v.angle);
      const turnRadius = v.isHeavy || v.isBus ? 7.5 : 4.5;

      // Checa se há obstáculo na nova trajetória de desvio antes de acelerar
      const leader = this.findLeader(v);
      const blockedNow =
        leader && leader.gap < Math.max(2.6, v.speed * 0.65);

      const targetSpd = blockedNow ? 0 : 5.2;
      v.speed += (targetSpd - v.speed) * Math.min(1, dt * 4.5);
      v.braking = blockedNow;

      if (v.speed > 0.15) {
        const maxSteer = (v.speed / turnRadius) * dt;
        v.angle = this.normalizeAngle(
          v.angle +
            Math.max(
              -maxSteer,
              Math.min(maxSteer, err * Math.min(1, dt * 6.0)),
            ),
        );
        v.x += Math.cos(v.angle) * v.speed * dt;
        v.y += Math.sin(v.angle) * v.speed * dt;
      }

      this.syncRailParamFromWorld(v, v.x, v.y);
      const rail = this.getRailPose(v);
      v.crashOffsetX = v.x - rail.x;
      v.crashOffsetY = v.y - rail.y;
      v.crashAngleOffset = this.normalizeAngle(v.angle - rail.angle);

      if (clearedObstacle || v.maneuverTimer <= 0) {
        v.maneuverState = null;
        v.maneuverObstacleId = null;
        v.maneuverCooldown = 1.6;
        v.offNodeRecovery = true;
      }
    }
  }

  testOBBCollision(boxA, boxB) {
    const cosA = Math.cos(boxA.angle);
    const sinA = Math.sin(boxA.angle);
    const cosB = Math.cos(boxB.angle);
    const sinB = Math.sin(boxB.angle);

    const axes = [
      { x: cosA, y: sinA },
      { x: -sinA, y: cosA },
      { x: cosB, y: sinB },
      { x: -sinB, y: cosB },
    ];

    const dx = boxB.x - boxA.x;
    const dy = boxB.y - boxA.y;

    let minOverlap = Infinity;
    let bestAxis = null;

    for (let i = 0; i < 4; i++) {
      const ax = axes[i];
      const rA =
        boxA.halfLength * Math.abs(cosA * ax.x + sinA * ax.y) +
        boxA.halfWidth * Math.abs(-sinA * ax.x + cosA * ax.y);
      const rB =
        boxB.halfLength * Math.abs(cosB * ax.x + sinB * ax.y) +
        boxB.halfWidth * Math.abs(-sinB * ax.x + cosB * ax.y);
      const dist = Math.abs(dx * ax.x + dy * ax.y);
      const overlap = rA + rB - dist;
      if (overlap <= 0) return null;
      if (overlap < minOverlap) {
        minOverlap = overlap;
        bestAxis = ax;
      }
    }

    let nx = bestAxis.x;
    let ny = bestAxis.y;
    if (dx * nx + dy * ny < 0) {
      nx = -nx;
      ny = -ny;
    }

    return {
      nx,
      ny,
      penetration: minOverlap,
      contactX: (boxA.x + boxB.x) * 0.5,
      contactY: (boxA.y + boxB.y) * 0.5,
    };
  }

  // ============================================================
  // SENSORES DE TRÂNSITO, PREFERÊNCIA & CONFLITO EM CRUZAMENTOS
  // ============================================================

  getRoadHierarchyPriority(v) {
    if (v.isServiceVehicle && v.serviceTask?.phase !== "RETURNING") {
      return 100;
    }
    if (v.mode === "MAIN") return 40;
    if (v.mode === "EXP") return 30;
    if (v.mode === "BRANCH") return 20;
    if (v.mode === "AVE" && v.aveSeg) {
      return v.aveSeg.aveRole === "STREET" ? 5 : 12;
    }
    if (v.mode === "BEZIER") return 50; // Quem já está dentro do cruzamento tem prioridade
    return 10;
  }

  computeIDM(v, leaderInfo) {
    const phys = v.physics || {};
    const maxAcc = phys.maxAccel ?? (v.isHeavy ? 1.5 : 2.6);
    const comfortDecel = phys.comfortDecel ?? (v.isHeavy ? 2.6 : 3.8);
    const maxBrake = phys.maxBrakeDecel ?? 8.2;
    const desiredHeadway = phys.desiredHeadway ?? 1.75;
    const minJamDist = (phys.minJamDist ?? 4.4) + 0.6;

    const massFactor = phys.massKg
      ? Math.max(
          0.75,
          Math.min(1.12, 1.0 - Math.log10(phys.massKg / 1400) * 0.12),
        )
      : 1.0;

    const vRatio = v.speed / Math.max(1, v.desiredSpeed);
    const freeRoadTerm = 1 - Math.pow(vRatio, 4);

    if (!leaderInfo) {
      this._idmResult.accel = maxAcc * massFactor * freeRoadTerm;
      this._idmResult.sStar = minJamDist + v.speed * desiredHeadway;
      return this._idmResult;
    }

    const gap = leaderInfo.gap;
    const leadSpeed = leaderInfo.vehicle.speed;
    const deltaV = v.speed - leadSpeed;
    const sStar =
      minJamDist +
      Math.max(
        0,
        v.speed * desiredHeadway +
          (v.speed * deltaV) / (2 * Math.sqrt(maxAcc * comfortDecel)),
      );

    let accel =
      maxAcc * massFactor * (freeRoadTerm - Math.pow(sStar / gap, 2));

    // Frenagem firme para PARAR totalmente antes de obstáculos lentos/parados ou cruzamentos
    if (leadSpeed < 1.5 && v.speed > 0.1) {
      const availDist = Math.max(0.35, gap - minJamDist * 0.55);
      const stopReqDist =
        (v.speed * v.speed) / (2 * comfortDecel * 0.9) +
        minJamDist * 0.65;
      if (gap <= stopReqDist) {
        const reqBrake = -(v.speed * v.speed) / (2 * availDist);
        accel = Math.min(accel, reqBrake * 1.15);
      }
    }

    if (gap <= minJamDist * 0.95 && leadSpeed < 1.0) {
      accel = Math.min(accel, -maxBrake);
    }

    this._idmResult.accel = Math.max(-maxBrake, accel);
    this._idmResult.sStar = sStar;
    return this._idmResult;
  }

  quinticEase(u) {
    return u * u * u * (10 + u * (-15 + 6 * u));
  }

  quinticDerivative(u) {
    const oneMinusU = 1 - u;
    return 30 * u * u * oneMinusU * oneMinusU;
  }

  getRoadLaneOffset(v, mode, laneIdx) {
    if (mode === "MAIN")
      return this.nav.getMainLaneOffset(v.dir, laneIdx);
    if (mode === "EXP")
      return this.nav.getExpLaneOffset(v.expDir, laneIdx);
    return this.nav.getAveLaneOffset(v.aveSeg.cfg, v.aveDir, laneIdx);
  }

  getRoadForwardVector(v, mode) {
    if (mode === "MAIN") return this.nav.toWorld(v.dir, 0);
    if (mode === "EXP") {
      return { x: v.expSeg.ux * v.expDir, y: v.expSeg.uy * v.expDir };
    }
    return { x: v.aveSeg.ux * v.aveDir, y: v.aveSeg.uy * v.aveDir };
  }

  getRoadLateralVector(v, mode, deltaOffset) {
    if (mode === "MAIN") return this.nav.toWorld(0, deltaOffset);
    if (mode === "EXP") {
      return {
        x: v.expSeg.nx * deltaOffset,
        y: v.expSeg.ny * deltaOffset,
      };
    }
    return { x: v.aveSeg.nx * deltaOffset, y: v.aveSeg.ny * deltaOffset };
  }

  populateInitial(centerX, centerY) {
    const initialCount = Math.min(24, this.maxVehicles);
    for (let i = 0; i < initialCount; i++) {
      this.trySpawnVehicle(centerX, centerY, true);
    }
    this.populateInitialBicycles(centerX, centerY);
    this.populateInitialBuses();
  }

  populateInitialBuses() {
    const routes = this.config.busRoutes || [];
    for (let i = 0; i < routes.length; i++) {
      const route = routes[i];
      if (!route.segSequence || route.segSequence.length === 0) continue;
      for (let k = 0; k < 2; k++) {
        const spec = this.busCatalog[(i + k) % this.busCatalog.length];
        const stepIdx = Math.floor(
          ((k * 0.5 + 0.15) * route.segSequence.length) %
            route.segSequence.length,
        );
        const step = route.segSequence[stepIdx];
        const seg = step.seg;
        const aveT = seg.length * 0.5;
        const lane = 0;
        const lat = this.nav.getAveLaneOffset(seg.cfg, step.dir, lane);
        const pos = this.nav.getAveSegmentWorldPos(seg, aveT, lat);
        const v = new Vehicle(this.nextId++, spec, {
          mode: "AVE",
          aveSeg: seg,
          aveDir: step.dir,
          lane,
          aveT,
          busRoute: route,
          busPlan: {
            kind: "BUSWAY",
            route,
            stepIdx,
          },
        });
        v.x = pos.x;
        v.y = pos.y;
        v.angle = Math.atan2(seg.uy * step.dir, seg.ux * step.dir);
        this.addVehicle(v);
      }
    }

    this.populateInterbairroBuses();

    for (let i = 0; i < this.maxCoachBuses; i++) {
      this.trySpawnCoachBus(true);
    }
  }

  populateInterbairroBuses() {
    const routes = this.config.busFeederRoutes || [];
    for (let i = 0; i < routes.length; i++) {
      const route = routes[i];
      if (!route.segSequence || route.segSequence.length === 0) continue;
      const spec =
        this.interbairroBusCatalog[i % this.interbairroBusCatalog.length];
      const stepIdx = Math.floor(route.segSequence.length * 0.35);
      const step = route.segSequence[stepIdx];
      const seg = step.seg;
      const aveT = seg.length * 0.5;
      const lane = 0;
      const lat = this.nav.getAveLaneOffset(seg.cfg, step.dir, lane);
      const pos = this.nav.getAveSegmentWorldPos(seg, aveT, lat);
      const v = new Vehicle(this.nextId++, spec, {
        mode: "AVE",
        aveSeg: seg,
        aveDir: step.dir,
        lane,
        aveT,
        busRoute: route,
        busPlan: {
          kind: "INTERBAIRRO",
          route,
          stepIdx,
        },
      });
      v.x = pos.x;
      v.y = pos.y;
      v.angle = Math.atan2(seg.uy * step.dir, seg.ux * step.dir);
      this.addVehicle(v);
    }
  }

  trySpawnCoachBus(initial = false) {
    const term = this.config.busTerminal;
    if (!term || !term.mainNode) return;

    const spec =
      this.coachCatalog[
        Math.floor(Math.random() * this.coachCatalog.length)
      ];
    const sTarget = term.sAccess;
    const branches = this.config.getIntersections();
    const useBranch = branches.length > 0 && Math.random() < 0.35;

    let state = null;
    if (useBranch) {
      const br = branches[Math.floor(Math.random() * branches.length)];
      const flowType = -1;
      const lane = Math.floor(Math.random() * br.lanesPerDir);
      const s = this.nav.getBranchLaneOffset(br, flowType, lane);
      const dOff = initial
        ? 180 + Math.random() * 480
        : 450 + Math.random() * 280;
      const d = br.dir * dOff;
      const wPt = this.nav.toWorld(s, d);
      for (const o of this.vehicles) {
        if (Math.hypot(o.x - wPt.x, o.y - wPt.y) < 34) return;
      }
      state = {
        mode: "BRANCH",
        branch: br,
        flowType,
        lane,
        s,
        d,
        busPlan: {
          kind: "COACH",
          coachPhase: "TO_TERMINAL",
          exitMainDir: br.mainPos < sTarget ? 1 : -1,
        },
      };
    } else {
      const dir = Math.random() < 0.5 ? 1 : -1;
      const lane = 0;
      const distFromTerm = initial
        ? 180 + Math.random() * 520
        : 520 + Math.random() * 280;
      const s = sTarget - dir * distFromTerm;
      const d = this.nav.getMainLaneOffset(dir, lane);
      const wPt = this.nav.toWorld(s, d);
      for (const o of this.vehicles) {
        if (Math.hypot(o.x - wPt.x, o.y - wPt.y) < 34) return;
      }
      state = {
        mode: "MAIN",
        dir,
        lane,
        s,
        d,
        busPlan: {
          kind: "COACH",
          coachPhase: "TO_TERMINAL",
          exitMainDir: dir,
        },
      };
    }

    const coach = new Vehicle(this.nextId++, spec, state);
    if (coach.mode === "MAIN") this.stepMainVehicle(coach, 0);
    else this.stepBranchVehicle(coach, 0);
    this.addVehicle(coach);
  }

  enterTerminalPatio(v, overshoot = 0) {
    const term = this.config.busTerminal;
    if (!term || !term.patioSteps || term.patioSteps.length === 0) return;
    v.mode = "TERMINAL_PATIO";
    v.patioStepIdx = 0;
    v.patioDist = overshoot;
    v.patioServed = false;
    v.patioStopTimer = 0;
    const bayStep = term.patioSteps[6];
    v.patioBayDist = bayStep
      ? bayStep.length * (0.2 + Math.random() * 0.6)
      : 10;
    this.stepTerminalPatioVehicle(v, 0);
  }

  stepTerminalPatioVehicle(v, dt) {
    const term = this.config.busTerminal;
    if (!term || !term.patioSteps || term.patioSteps.length === 0) return;
    const steps = term.patioSteps;
    const step = steps[v.patioStepIdx];

    if (v.patioStopTimer > 0) {
      v.patioStopTimer = Math.max(0, v.patioStopTimer - dt);
      v.speed = 0;
      v.accel = -3.0;
      v.braking = true;
      v.blinker = 1;
      return;
    }

    const patioSpeed = Math.min(v.speed, 7.5);
    v.patioDist += patioSpeed * dt;

    if (
      step &&
      step.isBayLane &&
      !v.patioServed &&
      v.patioDist >= v.patioBayDist
    ) {
      v.patioDist = v.patioBayDist;
      v.patioServed = true;
      v.patioStopTimer = v.isCoachBus ? 4.2 : 3.0;
      v.speed = 0;
      v.braking = true;
    }

    while (
      v.patioStepIdx < steps.length &&
      v.patioDist >= steps[v.patioStepIdx].length
    ) {
      v.patioDist -= steps[v.patioStepIdx].length;
      v.patioStepIdx++;
    }

    if (v.patioStepIdx >= steps.length) {
      const overshoot = v.patioDist;
      v.mode = "AVE";
      v.aveSeg = term.accessSeg;
      v.aveDir = term.exitSegDir;
      v.lane = 0;
      v.targetLane = 0;
      v.laneLerp = 1.0;
      v.blinker = 0;
      v.plannedTurn = null;
      v.aveT =
        (term.exitSegDir === 1 ? 1.0 : term.accessSeg.length - 1.0) +
        term.exitSegDir * overshoot;

      if (v.busPlan && v.busPlan.kind === "BUSWAY") {
        v.busPlan.stepIdx = 0;
      } else if (v.busPlan && v.busPlan.kind === "COACH") {
        v.busPlan.coachPhase = "FROM_TERMINAL";
      }

      const lat = this.nav.getAveLaneOffset(
        v.aveSeg.cfg,
        v.aveDir,
        v.lane,
      );
      const pos = this.nav.getAveSegmentWorldPos(v.aveSeg, v.aveT, lat);
      v.x = pos.x;
      v.y = pos.y;
      v.angle = Math.atan2(
        v.aveSeg.uy * v.aveDir,
        v.aveSeg.ux * v.aveDir,
      );
      return;
    }

    const cur = steps[v.patioStepIdx];
    if (cur.kind === "LINE") {
      v.x = cur.p0.x + cur.ux * v.patioDist;
      v.y = cur.p0.y + cur.uy * v.patioDist;
      v.angle = cur.angle;
    } else {
      const pt = cur.arc.sampleAtDistance(v.patioDist);
      v.x = pt.x;
      v.y = pt.y;
      v.angle = pt.angle;
    }
    const local = this.nav.toLocal(v.x, v.y);
    v.s = local.s;
    v.d = local.d;
  }

  prepareTurnOrLaneChange(
    v,
    mode,
    maxLanes,
    distToTurn,
    curve,
    postState,
    kind,
    extraMeta = {},
    isForced = false,
  ) {
    const turnSide = this.getCurveBlinkerSide(curve);
    if (turnSide === 0 || maxLanes <= 1 || v.isBus || v.busPlan) {
      if (turnSide !== 0) v.blinker = turnSide;
      v.plannedTurn = { kind, curve, postState, ...extraMeta };
      return true;
    }

    const reqLane = turnSide > 0 ? maxLanes - 1 : 0;
    if (v.lane === reqLane) {
      v.blinker = turnSide;
      v.plannedTurn = { kind, curve, postState, ...extraMeta };
      return true;
    }

    // Não está na faixa certa para virar: tenta trocar de faixa primeiro antes do cruzamento
    if (distToTurn > 30 && v.laneLerp >= 1.0 && v.laneChangePrep <= 0) {
      const stepLane = v.lane + (reqLane > v.lane ? 1 : -1);
      const safety = this.getLaneChangeSafety(v, stepLane, mode);
      if (safety.safe) {
        v.targetLane = stepLane;
        v.blinker = turnSide;
        v.laneChangePrep = 0.25;
        v.decisionCooldown = 0.6;
      }
    }

    // Se for conversão obrigatória (fim da via / serviço), ainda permite agendar após sinalizar
    if (isForced) {
      v.blinker = turnSide;
      v.plannedTurn = { kind, curve, postState, ...extraMeta };
      return true;
    }

    // Se não está na faixa correta e não é obrigatório, não corta as faixas vizinhas
    return false;
  }

  stepMainVehicle(v, dt) {
    let distToJunction = 9999;
    for (const j of this.config.getMainRoadJunctions()) {
      const dist = (j.mainPos - v.s) * v.dir - j.halfRoadway;
      if (dist > 0 && dist < distToJunction) {
        distToJunction = dist;
      }
    }

    const lc = this.processLaneChange(
      v,
      "MAIN",
      this.config.mainLanesPerDir,
      distToJunction,
      v.desiredSpeed,
      dt,
    );

    v.s += v.dir * lc.dsFwd;
    v.d = lc.latOffset;

    const pos = this.nav.toWorld(v.s, v.d);
    v.x = pos.x;
    v.y = pos.y;
    v.angle = lc.angle;

    if (v.serviceTask && v.serviceTask.phase === "DISPATCHED") {
      const task = v.serviceTask;
      const curStep = task.routeSteps[task.stepIdx];
      const nextStep = task.routeSteps[task.stepIdx + 1];
      if (curStep && curStep.mode === "MAIN" && nextStep) {
        const endS = curStep.endS;
        const remToEnd = (endS - v.s) * v.dir;
        if (
          nextStep.mode === "MAIN" &&
          nextStep.dir === v.dir &&
          remToEnd <= 2
        ) {
          task.stepIdx++;
        } else if (
          nextStep.mode !== "MAIN" &&
          !v.plannedTurn &&
          remToEnd < 65 &&
          remToEnd > 5
        ) {
          if (nextStep.mode === "AVE") {
            const ac = this.config.aveMainCrossings.find(
              (c) => Math.abs(c.mainPos - endS) < 4,
            );
            const toConn = ac?.node.connections.find(
              (c) =>
                c.seg === nextStep.seg &&
                c.segDirFromNode === nextStep.dir,
            );
            if (ac && toConn) {
              const targetS =
                ac.node.s -
                v.dir *
                  (toConn.seg.cfg.asphaltHalf +
                    CONSTANTS.FILLET_RADIUS +
                    4.0);
              const curve = this.nav.buildMainToAveCurve(
                ac.node,
                v.dir,
                v.lane,
                toConn,
                0,
              );
              v.blinker = this.getCurveBlinkerSide(curve);
              v.plannedTurn = {
                targetS,
                curve,
                postState: {
                  mode: "AVE",
                  aveSeg: toConn.seg,
                  aveDir: nextStep.dir,
                  lane: 0,
                  aveT:
                    nextStep.dir === 1
                      ? toConn.trimVal
                      : toConn.seg.length - toConn.trimVal,
                  serviceAdvanceStep: true,
                },
              };
            }
          } else if (nextStep.mode === "EXP") {
            const mj = this.config.expMainJunctions.find(
              (m) => Math.abs(m.mainPos - endS) < 4,
            );
            if (mj) {
              const targetS = mj.node.s - v.dir * mj.node.trimMain;
              const curve = this.nav.buildMainToExpCurve(
                mj.node,
                v.dir,
                v.lane,
                0,
              );
              v.blinker = this.getCurveBlinkerSide(curve);
              v.plannedTurn = {
                targetS,
                curve,
                postState: {
                  mode: "EXP",
                  expSeg: nextStep.seg,
                  expDir: nextStep.dir,
                  lane: 0,
                  expT:
                    nextStep.dir === 1
                      ? mj.node.trimExp
                      : nextStep.seg.length - mj.node.trimExp,
                  serviceAdvanceStep: true,
                },
              };
            }
          } else if (nextStep.mode === "BRANCH" && nextStep.branch) {
            const br = nextStep.branch;
            const sBr = this.nav.getBranchLaneOffset(
              br,
              nextStep.flowType,
              0,
            );
            const targetS = sBr - v.dir * (br.halfRoadway + 14.0);
            const curve = this.nav.buildBranchTurnCurve(
              br,
              "MAIN_TO_BRANCH",
              v.dir,
              v.lane,
              0,
            );
            v.blinker = this.getCurveBlinkerSide(curve);
            v.plannedTurn = {
              targetS,
              curve,
              postState: {
                mode: "BRANCH",
                branch: br,
                flowType: nextStep.flowType,
                lane: 0,
                s: sBr,
                d: br.dir * (this.config.mainHalfRoadway + 12.6),
                serviceAdvanceStep: true,
              },
            };
          }
        }
      }
    }

    if (v.plannedTurn) {
      const rem = (v.plannedTurn.targetS - v.s) * v.dir;
      if (rem <= 0.6) {
        if (dt > 0 && !this.canSafelyEnterTurnCurve(v, v.plannedTurn)) {
          v.s = v.plannedTurn.targetS - v.dir * 0.65;
          const holdPos = this.nav.toWorld(v.s, v.d);
          v.x = holdPos.x;
          v.y = holdPos.y;
          v.speed = 0;
          v.braking = true;
          v.yieldWaitTimer += dt;
          return;
        }
        const overshoot = Math.max(0, -rem);
        v.mode = "BEZIER";
        v.bezier = v.plannedTurn.curve;
        v.bezierDist = Math.min(
          Math.max(0, v.bezier.length - 0.1),
          overshoot,
        );
        v.postBezierState = v.plannedTurn.postState;
        v.plannedTurn = null;
        v.laneChangePrep = 0;
        v.laneLerp = 1.0;
        v.yieldWaitTimer = 0;
        const pt = v.bezier.sampleAtDistance(v.bezierDist);
        v.x = pt.x;
        v.y = pt.y;
        v.angle = pt.angle;
        return;
      }
    }

    if (
      !v.plannedTurn &&
      !v.offNodeRecovery &&
      !(v.serviceTask && v.serviceTask.phase !== "RETURNING") &&
      v.decisionCooldown <= 0 &&
      v.laneLerp >= 1.0 &&
      v.laneChangePrep <= 0
    ) {
      this.evaluateMainDecisions(v);
    }
  }

  evaluateMainDecisions(v) {
    if (v.busPlan && v.busPlan.kind === "COACH") {
      const term = this.config.busTerminal;
      if (
        v.busPlan.coachPhase === "TO_TERMINAL" &&
        term &&
        term.mainNode
      ) {
        const node = term.mainNode;
        const toConn = node.connections.find((c) => c.seg.cfg.isBusOnly);
        if (toConn) {
          const targetS =
            node.s -
            v.dir *
              (toConn.seg.cfg.asphaltHalf +
                CONSTANTS.FILLET_RADIUS +
                4.0);
          const remToTarget = (targetS - v.s) * v.dir;
          if (remToTarget > 2 && remToTarget < 70) {
            const curve = this.nav.buildMainToAveCurve(
              node,
              v.dir,
              v.lane,
              toConn,
              0,
            );
            const outDir = toConn.segDirFromNode;
            v.blinker = this.getCurveBlinkerSide(curve);
            v.plannedTurn = {
              kind: "MAIN_TO_AVE",
              targetS,
              curve,
              postState: {
                mode: "AVE",
                aveSeg: toConn.seg,
                aveDir: outDir,
                lane: 0,
                aveT:
                  outDir === 1
                    ? toConn.trimVal
                    : toConn.seg.length - toConn.trimVal,
              },
            };
          }
        }
      }
      return;
    }

    const maxLanes = this.config.mainLanesPerDir;

    for (const inter of this.config.getIntersections()) {
      const key = `inter_${inter.type}_${v.dir}`;
      const distToInter = (inter.mainPos - v.s) * v.dir;

      if (distToInter > 20 && distToInter < 88) {
        const targetBranchLane = Math.min(
          inter.lanesPerDir - 1,
          Math.floor(Math.random() * inter.lanesPerDir),
        );
        const sBranch = this.nav.getBranchLaneOffset(
          inter,
          1,
          targetBranchLane,
        );
        const targetS = sBranch - v.dir * (inter.halfRoadway + 14.0);
        const remToTarget = (targetS - v.s) * v.dir;
        if (remToTarget > 2 && remToTarget < 78) {
          const curve = this.nav.buildBranchTurnCurve(
            inter,
            "MAIN_TO_BRANCH",
            v.dir,
            v.lane,
            targetBranchLane,
          );
          const turnSide = this.getCurveBlinkerSide(curve);
          const reqLane = turnSide > 0 ? maxLanes - 1 : 0;

          if (!v.visitedDecisions.has(key)) {
            if (Math.random() < 0.34) {
              const scheduled = this.prepareTurnOrLaneChange(
                v,
                "MAIN",
                maxLanes,
                remToTarget,
                curve,
                {
                  mode: "BRANCH",
                  branch: inter,
                  flowType: 1,
                  lane: targetBranchLane,
                  s: sBranch,
                  d: inter.dir * (this.config.mainHalfRoadway + 12.6),
                },
                "MAIN_TO_BRANCH",
                { targetS },
                false,
              );
              if (scheduled || v.lane === reqLane) {
                v.visitedDecisions.add(key);
              }
              return;
            }
            v.visitedDecisions.add(key);
          }
        }
      }
    }

    for (const mj of this.config.expMainJunctions) {
      const node = mj.node;
      const key = `main_exp_${node.id}_${v.dir}`;
      const targetS = node.s - v.dir * node.trimMain;
      const remToTarget = (targetS - v.s) * v.dir;

      if (
        remToTarget > 2 &&
        remToTarget < 72 &&
        !v.visitedDecisions.has(key)
      ) {
        if (Math.random() < 0.36) {
          const expLane = Math.floor(
            Math.random() * CONSTANTS.EXP_LANES_PER_DIR,
          );
          const conn = node.connections[0];
          const curve = this.nav.buildMainToExpCurve(
            node,
            v.dir,
            v.lane,
            expLane,
          );
          const scheduled = this.prepareTurnOrLaneChange(
            v,
            "MAIN",
            maxLanes,
            remToTarget,
            curve,
            {
              mode: "EXP",
              expSeg: conn.seg,
              expDir: conn.segDirFromNode,
              lane: expLane,
              expT:
                conn.segDirFromNode === 1
                  ? node.trimExp
                  : conn.seg.length - node.trimExp,
            },
            "MAIN_TO_EXP",
            { targetS },
            false,
          );
          if (scheduled || remToTarget < 32) {
            v.visitedDecisions.add(key);
          }
          return;
        }
        v.visitedDecisions.add(key);
      }
    }

    for (const ac of this.config.aveMainCrossings) {
      const node = ac.node;
      const key = `main_ave_${node.id}_${v.dir}`;
      const distToNode = (node.s - v.s) * v.dir;

      if (
        distToNode > 18 &&
        distToNode < 85 &&
        !v.visitedDecisions.has(key)
      ) {
        const validConns = node.connections.filter(
          (c) =>
            (!c.seg.cfg.oneWay || c.segDirFromNode === 1) &&
            !c.seg.cfg.isBusOnly &&
            (this.allowOptionalDeadEndRoutes || !c.leadsToDeadEnd),
        );
        if (validConns.length > 0) {
          const toConn =
            validConns[Math.floor(Math.random() * validConns.length)];
          const targetS =
            node.s -
            v.dir *
              (toConn.seg.cfg.asphaltHalf +
                CONSTANTS.FILLET_RADIUS +
                4.0);
          const remToTarget = (targetS - v.s) * v.dir;
          if (remToTarget > 2 && remToTarget < 72) {
            if (Math.random() < 0.34) {
              const aveLane = Math.floor(
                Math.random() * toConn.seg.cfg.lanesPerDir,
              );
              const curve = this.nav.buildMainToAveCurve(
                node,
                v.dir,
                v.lane,
                toConn,
                aveLane,
              );
              const outDir = toConn.segDirFromNode;
              const scheduled = this.prepareTurnOrLaneChange(
                v,
                "MAIN",
                maxLanes,
                remToTarget,
                curve,
                {
                  mode: "AVE",
                  aveSeg: toConn.seg,
                  aveDir: outDir,
                  lane: aveLane,
                  aveT:
                    outDir === 1
                      ? toConn.trimVal
                      : toConn.seg.length - toConn.trimVal,
                },
                "MAIN_TO_AVE",
                { targetS },
                false,
              );
              if (scheduled || remToTarget < 32) {
                v.visitedDecisions.add(key);
              }
              return;
            }
            v.visitedDecisions.add(key);
          }
        }
      }
    }

    if (v.lane === 0) {
      const uTurns = this.config.getUTurnsInRange(v.s - 65, v.s + 65);
      for (const u of uTurns) {
        const key = `${u.id}_${v.dir}`;
        const targetS = u.pos - v.dir * (u.length * 0.42);
        const remToTarget = (targetS - v.s) * v.dir;
        if (
          remToTarget > 2 &&
          remToTarget < 52 &&
          !v.visitedDecisions.has(key)
        ) {
          v.visitedDecisions.add(key);
          if (Math.random() < 0.25) {
            const curve = this.nav.buildUTurnCurve(u, v.dir);
            v.blinker = -1;
            v.plannedTurn = {
              kind: "UTURN",
              targetS,
              curve,
              postState: {
                mode: "MAIN",
                dir: -v.dir,
                lane: 0,
                s: targetS,
                d: this.nav.getMainLaneOffset(-v.dir, 0),
              },
            };
            return;
          }
        }
      }
    }
  }

  stepBranchVehicle(v, dt) {
    const travelDir = v.branch.dir * v.flowType;
    v.d += travelDir * v.speed * dt;
    v.s = this.nav.getBranchLaneOffset(v.branch, v.flowType, v.lane);

    const pos = this.nav.toWorld(v.s, v.d);
    const tangent = this.nav.toWorld(0, travelDir);
    v.x = pos.x;
    v.y = pos.y;
    v.angle = Math.atan2(tangent.y, tangent.x);

    if (v.serviceTask && v.serviceTask.phase === "DISPATCHED") {
      const task = v.serviceTask;
      const curStep = task.routeSteps[task.stepIdx];
      const nextStep = task.routeSteps[task.stepIdx + 1];
      if (curStep && curStep.mode === "BRANCH" && nextStep) {
        const endD = curStep.endD;
        const remToEnd = (endD - v.d) * travelDir;
        if (
          nextStep.mode === "BRANCH" &&
          nextStep.flowType === v.flowType &&
          remToEnd <= 2
        ) {
          task.stepIdx++;
        } else if (
          nextStep.mode !== "BRANCH" &&
          !v.plannedTurn &&
          remToEnd < 60 &&
          remToEnd > 5
        ) {
          if (nextStep.mode === "AVE") {
            const bc = this.config.aveBranchCrossings.find(
              (c) => c.branch === v.branch && Math.abs(c.d - endD) < 4,
            );
            const toConn = bc?.node.connections.find(
              (c) =>
                c.seg === nextStep.seg &&
                c.segDirFromNode === nextStep.dir,
            );
            if (bc && toConn) {
              const trimB =
                bc.halfRoadway + CONSTANTS.FILLET_RADIUS + 4.0;
              const curve = this.nav.buildBranchToAveCurve(
                bc.node,
                v.flowType,
                v.lane,
                toConn,
                0,
              );
              v.blinker = this.getCurveBlinkerSide(curve);
              v.plannedTurn = {
                kind: "BRANCH_TO_AVE",
                targetD: bc.node.d - travelDir * trimB,
                travelDir,
                curve,
                postState: {
                  mode: "AVE",
                  aveSeg: toConn.seg,
                  aveDir: nextStep.dir,
                  lane: 0,
                  aveT:
                    nextStep.dir === 1
                      ? toConn.trimVal
                      : toConn.seg.length - toConn.trimVal,
                  serviceAdvanceStep: true,
                },
              };
            }
          } else if (nextStep.mode === "EXP") {
            const cNode = this.config.expBranchCrossings.find(
              (c) => c.branch === v.branch && Math.abs(c.d - endD) < 4,
            );
            const toConn = cNode?.connections.find(
              (c) =>
                c.seg === nextStep.seg &&
                c.segDirFromNode === nextStep.dir,
            );
            if (cNode && toConn) {
              const curve = this.nav.buildBranchToExpCurve(
                cNode,
                v.flowType,
                v.lane,
                toConn,
                0,
              );
              v.blinker = this.getCurveBlinkerSide(curve);
              v.plannedTurn = {
                kind: "BRANCH_TO_EXP",
                targetD: cNode.d - travelDir * cNode.trimBranch,
                travelDir,
                curve,
                postState: {
                  mode: "EXP",
                  expSeg: toConn.seg,
                  expDir: nextStep.dir,
                  lane: 0,
                  expT:
                    nextStep.dir === 1
                      ? cNode.trimExp
                      : toConn.seg.length - cNode.trimExp,
                  serviceAdvanceStep: true,
                },
              };
            }
          }
        }
      }
    }

    if (
      !v.offNodeRecovery &&
      !v.busPlan &&
      !(v.serviceTask && v.serviceTask.phase !== "RETURNING")
    ) {
      for (const cNode of this.config.expBranchCrossings) {
        if (cNode.branch !== v.branch) continue;
        const distToCross = (cNode.d - v.d) * travelDir;
        const key = `b2e_${cNode.id}_${v.flowType}`;
        if (
          distToCross > cNode.trimBranch + 2 &&
          distToCross < cNode.trimBranch + 55 &&
          !v.visitedDecisions.has(key) &&
          !v.plannedTurn
        ) {
          v.visitedDecisions.add(key);
          if (Math.random() < 0.35 && cNode.connections.length > 0) {
            const toConn =
              cNode.connections[
                Math.floor(Math.random() * cNode.connections.length)
              ];
            const expLane = Math.floor(
              Math.random() * CONSTANTS.EXP_LANES_PER_DIR,
            );
            const curve = this.nav.buildBranchToExpCurve(
              cNode,
              v.flowType,
              v.lane,
              toConn,
              expLane,
            );
            const turnSide = this.getCurveBlinkerSide(curve);
            const reqLane = turnSide > 0 ? v.branch.lanesPerDir - 1 : 0;
            if (v.branch.lanesPerDir <= 1 || v.lane === reqLane) {
              const outSegDir = toConn.segDirFromNode;
              v.blinker = turnSide;
              v.plannedTurn = {
                kind: "BRANCH_TO_EXP",
                targetD: cNode.d - travelDir * cNode.trimBranch,
                travelDir,
                curve,
                postState: {
                  mode: "EXP",
                  expSeg: toConn.seg,
                  expDir: outSegDir,
                  lane: expLane,
                  expT:
                    outSegDir === 1
                      ? cNode.trimExp
                      : toConn.seg.length - cNode.trimExp,
                },
              };
            }
          }
        }
      }

      for (const bc of this.config.aveBranchCrossings) {
        if (bc.branch !== v.branch) continue;
        const node = bc.node;
        const trimB = bc.halfRoadway + CONSTANTS.FILLET_RADIUS + 4.0;
        const distToCross = (node.d - v.d) * travelDir;
        const key = `b2a_${node.id}_${v.flowType}`;
        if (
          distToCross > trimB + 2 &&
          distToCross < trimB + 55 &&
          !v.visitedDecisions.has(key) &&
          !v.plannedTurn
        ) {
          v.visitedDecisions.add(key);
          if (Math.random() < 0.34) {
            const validConns = node.connections.filter(
              (c) =>
                (!c.seg.cfg.oneWay || c.segDirFromNode === 1) &&
                !c.seg.cfg.isBusOnly &&
                (this.allowOptionalDeadEndRoutes || !c.leadsToDeadEnd),
            );
            if (validConns.length > 0) {
              const toConn =
                validConns[Math.floor(Math.random() * validConns.length)];
              const aveLane = Math.floor(
                Math.random() * toConn.seg.cfg.lanesPerDir,
              );
              const curve = this.nav.buildBranchToAveCurve(
                node,
                v.flowType,
                v.lane,
                toConn,
                aveLane,
              );
              const turnSide = this.getCurveBlinkerSide(curve);
              const reqLane = turnSide > 0 ? v.branch.lanesPerDir - 1 : 0;
              if (v.branch.lanesPerDir <= 1 || v.lane === reqLane) {
                const outDir = toConn.segDirFromNode;
                v.blinker = turnSide;
                v.plannedTurn = {
                  kind: "BRANCH_TO_AVE",
                  targetD: node.d - travelDir * trimB,
                  travelDir,
                  curve,
                  postState: {
                    mode: "AVE",
                    aveSeg: toConn.seg,
                    aveDir: outDir,
                    lane: aveLane,
                    aveT:
                      outDir === 1
                        ? toConn.trimVal
                        : toConn.seg.length - toConn.trimVal,
                  },
                };
              }
            }
          }
        }
      }
    }

    if (
      v.plannedTurn &&
      (v.plannedTurn.kind === "BRANCH_TO_EXP" ||
        v.plannedTurn.kind === "BRANCH_TO_AVE")
    ) {
      const rem = (v.plannedTurn.targetD - v.d) * v.plannedTurn.travelDir;
      if (rem <= 0.6) {
        if (dt > 0 && !this.canSafelyEnterTurnCurve(v, v.plannedTurn)) {
          v.d = v.plannedTurn.targetD - v.plannedTurn.travelDir * 0.65;
          const holdPos = this.nav.toWorld(v.s, v.d);
          v.x = holdPos.x;
          v.y = holdPos.y;
          v.speed = 0;
          v.braking = true;
          v.yieldWaitTimer += dt;
          return;
        }
        const overshoot = Math.max(0, -rem);
        v.mode = "BEZIER";
        v.bezier = v.plannedTurn.curve;
        v.bezierDist = Math.min(
          Math.max(0, v.bezier.length - 0.1),
          overshoot,
        );
        v.postBezierState = v.plannedTurn.postState;
        v.plannedTurn = null;
        v.yieldWaitTimer = 0;
        const pt = v.bezier.sampleAtDistance(v.bezierDist);
        v.x = pt.x;
        v.y = pt.y;
        v.angle = pt.angle;
        return;
      }
    }

    if (v.flowType === -1) {
      const edgeD = v.branch.dir * this.config.mainHalfRoadway;
      const entryDist = 12.6;
      const distToMain = (v.d - edgeD) * v.branch.dir;

      // Sinaliza antecipadamente antes da saída da alça para a MAIN
      if (
        distToMain > entryDist + 0.4 &&
        distToMain < entryDist + 36 &&
        !v.plannedTurn
      ) {
        const term = this.config.busTerminal;
        const isCoachToTerminal =
          v.busPlan &&
          v.busPlan.kind === "COACH" &&
          v.busPlan.coachPhase === "TO_TERMINAL" &&
          term;

        let chosenMainDir = isCoachToTerminal
          ? v.s <= term.sAccess
            ? 1
            : -1
          : v.branch.lanesPerDir > 1
            ? v.lane === 0
              ? -v.branch.dir
              : v.branch.dir
            : Math.random() < 0.5
              ? 1
              : -1;
        let serviceAdvanceStep = false;
        if (v.serviceTask && v.serviceTask.phase === "DISPATCHED") {
          const nxt = v.serviceTask.routeSteps[v.serviceTask.stepIdx + 1];
          if (nxt && nxt.mode === "MAIN") {
            chosenMainDir = nxt.dir;
            serviceAdvanceStep = true;
          }
        }

        const chosenMainLane =
          isCoachToTerminal || serviceAdvanceStep
            ? 0
            : chosenMainDir === v.branch.dir
              ? this.config.mainLanesPerDir - 1
              : 0;

        const curve = this.nav.buildBranchTurnCurve(
          v.branch,
          "BRANCH_TO_MAIN",
          chosenMainDir,
          chosenMainLane,
          v.lane,
        );
        v.blinker = this.getCurveBlinkerSide(curve);
        v.plannedTurn = {
          kind: "BRANCH_TO_MAIN",
          targetD: edgeD + v.branch.dir * entryDist,
          travelDir,
          curve,
          postState: {
            mode: "MAIN",
            dir: chosenMainDir,
            lane: chosenMainLane,
            s: v.s + chosenMainDir * (v.branch.halfRoadway + 14.0),
            d: this.nav.getMainLaneOffset(chosenMainDir, chosenMainLane),
            serviceAdvanceStep,
          },
        };
      }

      if (distToMain <= entryDist + 0.4) {
        const turnObj = v.plannedTurn || {
          curve: this.nav.buildBranchTurnCurve(
            v.branch,
            "BRANCH_TO_MAIN",
            1,
            0,
            v.lane,
          ),
          postState: {
            mode: "MAIN",
            dir: 1,
            lane: 0,
            s: v.s + (v.branch.halfRoadway + 14.0),
            d: this.nav.getMainLaneOffset(1, 0),
          },
        };
        if (dt > 0 && !this.canSafelyEnterTurnCurve(v, turnObj)) {
          v.d = edgeD + v.branch.dir * (entryDist + 0.45);
          const holdPos = this.nav.toWorld(v.s, v.d);
          v.x = holdPos.x;
          v.y = holdPos.y;
          v.speed = 0;
          v.braking = true;
          v.yieldWaitTimer += dt;
          return;
        }
        const overshoot = Math.max(0, entryDist - distToMain);
        v.mode = "BEZIER";
        v.bezier = turnObj.curve;
        v.bezierDist = Math.min(
          Math.max(0, turnObj.curve.length - 0.1),
          overshoot,
        );
        v.postBezierState = turnObj.postState;
        v.plannedTurn = null;
        v.yieldWaitTimer = 0;
        v.blinker = this.getCurveBlinkerSide(turnObj.curve);
        const startPt = turnObj.curve.sampleAtDistance(v.bezierDist);
        v.x = startPt.x;
        v.y = startPt.y;
        v.angle = startPt.angle;
      }
    }
  }

  stepExpVehicle(v, dt) {
    const seg = v.expSeg;
    const trim = v.expDir === 1 ? seg.trimB : seg.trimA;
    const remBefore = v.expDir === 1 ? seg.length - v.expT : v.expT;
    const distToEnd = remBefore - trim;

    const lc = this.processLaneChange(
      v,
      "EXP",
      CONSTANTS.EXP_LANES_PER_DIR,
      distToEnd,
      v.desiredSpeed,
      dt,
    );

    v.expT += v.expDir * lc.dsFwd;
    const pos = this.nav.getExpSegmentWorldPos(seg, v.expT, lc.latOffset);
    v.x = pos.x;
    v.y = pos.y;
    v.angle = lc.angle;

    if (v.serviceTask && v.serviceTask.phase === "DISPATCHED") {
      const task = v.serviceTask;
      const nextStep = task.routeSteps[task.stepIdx + 1];
      if (nextStep) {
        for (const ec of this.config.aveExpCrossings) {
          if (ec.expSeg !== seg) continue;
          const trimE = ec.halfRoadway + CONSTANTS.FILLET_RADIUS + 4.0;
          const distToCross = (ec.tOnExp - v.expT) * v.expDir;
          if (
            nextStep.mode === "AVE" &&
            ec.node.connections.some((c) => c.seg === nextStep.seg) &&
            distToCross > trimE &&
            distToCross < trimE + 45 &&
            !v.plannedTurn
          ) {
            const toConn = ec.node.connections.find(
              (c) =>
                c.seg === nextStep.seg &&
                c.segDirFromNode === nextStep.dir,
            );
            if (toConn) {
              const curve = this.nav.buildExpToAveCurve(
                ec.node,
                v.expDir,
                v.lane,
                toConn,
                0,
              );
              v.blinker = this.getCurveBlinkerSide(curve);
              v.plannedTurn = {
                kind: "EXP_TO_AVE",
                targetT: ec.tOnExp - v.expDir * trimE,
                expDir: v.expDir,
                curve,
                postState: {
                  mode: "AVE",
                  aveSeg: toConn.seg,
                  aveDir: nextStep.dir,
                  lane: 0,
                  aveT:
                    nextStep.dir === 1
                      ? toConn.trimVal
                      : toConn.seg.length - toConn.trimVal,
                  serviceAdvanceStep: true,
                },
              };
            }
          } else if (
            nextStep.mode === "EXP" &&
            nextStep.seg === seg &&
            Math.abs(distToCross) < 3
          ) {
            task.stepIdx++;
          }
        }
      }
    }

    if (
      v.lane === 0 &&
      !v.offNodeRecovery &&
      !(v.serviceTask && v.serviceTask.phase !== "RETURNING") &&
      v.laneLerp >= 1.0 &&
      v.laneChangePrep <= 0 &&
      v.decisionCooldown <= 0
    ) {
      for (const u of seg.uTurns) {
        const key = `eu_${u.id}_${v.expDir}`;
        const distToU = (u.t - v.expT) * v.expDir;
        if (
          distToU > 12 &&
          distToU < 36 &&
          !v.visitedDecisions.has(key)
        ) {
          v.visitedDecisions.add(key);
          if (Math.random() < 0.22) {
            const curve = this.nav.buildExpUTurnCurve(u, v.expDir);
            const turnObj = {
              kind: "EXP_UTURN",
              curve,
              postState: {
                mode: "EXP",
                expSeg: seg,
                expDir: -v.expDir,
                lane: 0,
                expT: u.t - v.expDir * (u.length * 0.42),
              },
            };
            if (!this.canSafelyEnterTurnCurve(v, turnObj)) continue;
            const startPt = curve.sampleAtDistance(0);
            v.mode = "BEZIER";
            v.bezier = curve;
            v.bezierDist = 0;
            v.x = startPt.x;
            v.y = startPt.y;
            v.angle = startPt.angle;
            v.blinker = -1;
            v.postBezierState = turnObj.postState;
            return;
          }
        }
      }
    }

    if (
      !v.offNodeRecovery &&
      !(v.serviceTask && v.serviceTask.phase !== "RETURNING")
    ) {
      for (const ec of this.config.aveExpCrossings) {
        if (ec.expSeg !== seg) continue;
        const node = ec.node;
        const trimE = ec.halfRoadway + CONSTANTS.FILLET_RADIUS + 4.0;
        const distToCross = (ec.tOnExp - v.expT) * v.expDir;
        const key = `e2a_${node.id}_${v.expDir}`;
        if (
          distToCross > trimE &&
          distToCross < trimE + 52 &&
          !v.visitedDecisions.has(key) &&
          !v.plannedTurn &&
          v.laneLerp >= 1.0 &&
          v.laneChangePrep <= 0
        ) {
          if (Math.random() < 0.32) {
            const validConns = node.connections.filter(
              (c) =>
                (!c.seg.cfg.oneWay || c.segDirFromNode === 1) &&
                !c.seg.cfg.isBusOnly &&
                (this.allowOptionalDeadEndRoutes || !c.leadsToDeadEnd),
            );
            if (validConns.length > 0) {
              const toConn =
                validConns[Math.floor(Math.random() * validConns.length)];
              const aveLane = Math.floor(
                Math.random() * toConn.seg.cfg.lanesPerDir,
              );
              const curve = this.nav.buildExpToAveCurve(
                node,
                v.expDir,
                v.lane,
                toConn,
                aveLane,
              );
              const outDir = toConn.segDirFromNode;
              const scheduled = this.prepareTurnOrLaneChange(
                v,
                "EXP",
                CONSTANTS.EXP_LANES_PER_DIR,
                distToCross - trimE,
                curve,
                {
                  mode: "AVE",
                  aveSeg: toConn.seg,
                  aveDir: outDir,
                  lane: aveLane,
                  aveT:
                    outDir === 1
                      ? toConn.trimVal
                      : toConn.seg.length - toConn.trimVal,
                },
                "EXP_TO_AVE",
                {
                  targetT: ec.tOnExp - v.expDir * trimE,
                  expDir: v.expDir,
                },
                false,
              );
              if (scheduled || distToCross - trimE < 28) {
                v.visitedDecisions.add(key);
              }
              continue;
            }
          }
          v.visitedDecisions.add(key);
        }
      }
    }

    if (v.plannedTurn && v.plannedTurn.kind === "EXP_TO_AVE") {
      const rem = (v.plannedTurn.targetT - v.expT) * v.plannedTurn.expDir;
      if (rem <= 0.6) {
        if (dt > 0 && !this.canSafelyEnterTurnCurve(v, v.plannedTurn)) {
          v.expT = v.plannedTurn.targetT - v.plannedTurn.expDir * 0.65;
          const holdPos = this.nav.getExpSegmentWorldPos(
            seg,
            v.expT,
            lc.latOffset,
          );
          v.x = holdPos.x;
          v.y = holdPos.y;
          v.speed = 0;
          v.braking = true;
          v.yieldWaitTimer += dt;
          return;
        }
        const overshoot = Math.max(0, -rem);
        v.mode = "BEZIER";
        v.bezier = v.plannedTurn.curve;
        v.bezierDist = overshoot;
        v.postBezierState = v.plannedTurn.postState;
        v.plannedTurn = null;
        v.yieldWaitTimer = 0;
        const pt = v.bezier.sampleAtDistance(v.bezierDist);
        v.x = pt.x;
        v.y = pt.y;
        v.angle = pt.angle;
        return;
      }
    }

    const targetNode = v.expDir === 1 ? seg.nodeB : seg.nodeA;
    const rem = v.expDir === 1 ? seg.length - v.expT : v.expT;

    if (rem <= trim + 52 && !v.plannedTurn && v.laneLerp >= 1.0) {
      if (
        !(
          v.serviceTask &&
          v.serviceTask.phase === "DISPATCHED" &&
          this.planServiceRouteTransition(v, targetNode, "EXP", seg)
        )
      ) {
        this.planExpNodeTransition(v, targetNode, seg, trim);
      }
    }

    if (v.plannedTurn && rem <= trim + 0.4) {
      if (dt > 0 && !this.canSafelyEnterTurnCurve(v, v.plannedTurn)) {
        v.expT = v.expDir === 1 ? seg.length - (trim + 0.5) : trim + 0.5;
        const holdPos = this.nav.getExpSegmentWorldPos(
          seg,
          v.expT,
          lc.latOffset,
        );
        v.x = holdPos.x;
        v.y = holdPos.y;
        v.speed = 0;
        v.braking = true;
        v.yieldWaitTimer += dt;
        return;
      }
      const overshoot = Math.max(0, trim - rem);
      v.mode = "BEZIER";
      v.bezier = v.plannedTurn.curve;
      v.bezierDist = overshoot;
      v.postBezierState = v.plannedTurn.postState;
      v.plannedTurn = null;
      v.yieldWaitTimer = 0;
      const pt = v.bezier.sampleAtDistance(v.bezierDist);
      v.x = pt.x;
      v.y = pt.y;
      v.angle = pt.angle;
    }
  }

  planExpNodeTransition(v, node, fromSeg, trim) {
    const fromConn = node.connections.find(
      (c) => c.seg === fromSeg && c.segDirFromNode === -v.expDir,
    );
    if (!fromConn) return;

    const rem = v.expDir === 1 ? fromSeg.length - v.expT : v.expT;
    const distToTrim = Math.max(0, rem - trim);
    const maxLanes = CONSTANTS.EXP_LANES_PER_DIR;

    if (node.kind === "CORNER_90") {
      const toConn = node.connections.find((c) => c !== fromConn);
      if (!toConn) return;
      const curve = this.nav.buildExpCornerCurve(
        node,
        fromConn,
        toConn,
        v.lane,
      );
      const outDir = toConn.segDirFromNode;
      v.blinker = this.getCurveBlinkerSide(curve);
      v.plannedTurn = {
        curve,
        postState: {
          mode: "EXP",
          expSeg: toConn.seg,
          expDir: outDir,
          lane: v.lane,
          expT:
            outDir === 1
              ? node.trimExp
              : toConn.seg.length - node.trimExp,
        },
      };
      return;
    }

    if (node.kind === "EXP_T") {
      const others = node.connections.filter((c) => c !== fromConn);
      if (others.length === 0) return;

      const straightConn = others.find(
        (c) => c.us * fromConn.us + c.ud * fromConn.ud < -0.9,
      );
      let toConn;
      if (straightConn && Math.random() < 0.62) {
        toConn = straightConn;
      } else {
        const nonStraight = others.filter((c) => c !== straightConn);
        toConn =
          nonStraight.length && Math.random() < 0.7
            ? nonStraight[Math.floor(Math.random() * nonStraight.length)]
            : others[Math.floor(Math.random() * others.length)];
      }
      const curve = this.nav.buildExpCornerCurve(
        node,
        fromConn,
        toConn,
        v.lane,
      );
      const outDir = toConn.segDirFromNode;
      const isStraight = toConn === straightConn;
      if (!isStraight) {
        this.prepareTurnOrLaneChange(
          v,
          "EXP",
          maxLanes,
          distToTrim,
          curve,
          {
            mode: "EXP",
            expSeg: toConn.seg,
            expDir: outDir,
            lane: v.lane,
            expT:
              outDir === 1
                ? node.trimExp
                : toConn.seg.length - node.trimExp,
          },
          "EXP_TURN",
          {},
          distToTrim < 26 || !straightConn,
        );
      } else {
        v.plannedTurn = {
          curve,
          postState: {
            mode: "EXP",
            expSeg: toConn.seg,
            expDir: outDir,
            lane: v.lane,
            expT:
              outDir === 1
                ? node.trimExp
                : toConn.seg.length - node.trimExp,
          },
        };
      }
      return;
    }

    if (node.kind === "MAIN_T") {
      const mainDir =
        maxLanes > 1
          ? v.lane === 0
            ? -node.side
            : node.side
          : Math.random() < 0.5
            ? 1
            : -1;
      const mainLane =
        mainDir === node.side ? this.config.mainLanesPerDir - 1 : 0;
      const curve = this.nav.buildExpToMainCurve(
        node,
        v.lane,
        mainDir,
        mainLane,
      );
      v.blinker = this.getCurveBlinkerSide(curve);
      v.plannedTurn = {
        curve,
        postState: {
          mode: "MAIN",
          dir: mainDir,
          lane: mainLane,
          s: node.s + mainDir * node.trimMain,
          d: this.nav.getMainLaneOffset(mainDir, mainLane),
        },
      };
      return;
    }

    if (node.kind === "CROSS_4" && node.branch) {
      const straightConn = node.connections.find(
        (c) =>
          c !== fromConn &&
          c.us * fromConn.us + c.ud * fromConn.ud < -0.9,
      );
      if (straightConn && Math.random() < 0.68) {
        const curve = this.nav.buildExpCornerCurve(
          node,
          fromConn,
          straightConn,
          v.lane,
        );
        const outDir = straightConn.segDirFromNode;
        v.plannedTurn = {
          curve,
          postState: {
            mode: "EXP",
            expSeg: straightConn.seg,
            expDir: outDir,
            lane: v.lane,
            expT:
              outDir === 1
                ? node.trimExp
                : straightConn.seg.length - node.trimExp,
          },
        };
      } else {
        const branch = node.branch;
        const flowOut = Math.random() < 0.5 ? 1 : -1;
        const branchLane = Math.floor(Math.random() * branch.lanesPerDir);
        const curve = this.nav.buildExpToBranchCurve(
          node,
          fromConn,
          v.lane,
          flowOut,
          branchLane,
        );
        const travelDir = branch.dir * flowOut;
        const scheduled = this.prepareTurnOrLaneChange(
          v,
          "EXP",
          maxLanes,
          distToTrim,
          curve,
          {
            mode: "BRANCH",
            branch,
            flowType: flowOut,
            lane: branchLane,
            s: this.nav.getBranchLaneOffset(branch, flowOut, branchLane),
            d: node.d + travelDir * node.trimBranch,
          },
          "CROSS_TURN",
          {},
          !straightConn,
        );
        if (!scheduled && straightConn) {
          const sCurve = this.nav.buildExpCornerCurve(
            node,
            fromConn,
            straightConn,
            v.lane,
          );
          const outDir = straightConn.segDirFromNode;
          v.plannedTurn = {
            curve: sCurve,
            postState: {
              mode: "EXP",
              expSeg: straightConn.seg,
              expDir: outDir,
              lane: v.lane,
              expT:
                outDir === 1
                  ? node.trimExp
                  : straightConn.seg.length - node.trimExp,
            },
          };
        }
      }
    }
  }

  stepAveVehicle(v, dt) {
    const seg = v.aveSeg;
    const speedCap = Math.min(
      v.desiredSpeed,
      v.isServiceVehicle && v.serviceTask?.phase !== "RETURNING"
        ? seg.cfg.speedLimit * 1.25
        : seg.cfg.speedLimit,
    );
    if (v.speed > speedCap) {
      v.speed = Math.max(speedCap, v.speed - 4.0 * dt);
    }

    const trim = v.aveDir === 1 ? seg.trimB : seg.trimA;
    const remBefore = v.aveDir === 1 ? seg.length - v.aveT : v.aveT;
    const distToEnd = remBefore - trim;

    const lc = this.processLaneChange(
      v,
      "AVE",
      seg.cfg.lanesPerDir,
      distToEnd,
      speedCap,
      dt,
    );

    v.aveT += v.aveDir * lc.dsFwd;
    const pos = this.nav.getAveSegmentWorldPos(seg, v.aveT, lc.latOffset);
    v.x = pos.x;
    v.y = pos.y;
    v.angle = lc.angle;

    const targetNode = v.aveDir === 1 ? seg.nodeB : seg.nodeA;
    const rem = v.aveDir === 1 ? seg.length - v.aveT : v.aveT;

    if (rem <= trim + 48 && !v.plannedTurn && v.laneLerp >= 1.0) {
      if (
        !(
          v.serviceTask &&
          v.serviceTask.phase === "DISPATCHED" &&
          this.planServiceRouteTransition(v, targetNode, "AVE", seg)
        )
      ) {
        this.planAveNodeTransition(v, targetNode, seg);
      }
    }

    if (v.plannedTurn && rem <= trim + 0.5) {
      if (
        dt > 0 &&
        !v.plannedTurn.isTerminalEntry &&
        !this.canSafelyEnterTurnCurve(v, v.plannedTurn)
      ) {
        v.aveT =
          v.aveDir === 1 ? seg.length - (trim + 0.55) : trim + 0.55;
        const holdPos = this.nav.getAveSegmentWorldPos(
          seg,
          v.aveT,
          lc.latOffset,
        );
        v.x = holdPos.x;
        v.y = holdPos.y;
        v.speed = 0;
        v.braking = true;
        v.yieldWaitTimer += dt;
        return;
      }
      const overshoot = Math.max(0, trim - rem);
      if (v.plannedTurn.isTerminalEntry) {
        v.plannedTurn = null;
        this.enterTerminalPatio(v, overshoot);
        return;
      }
      v.mode = "BEZIER";
      v.bezier = v.plannedTurn.curve;
      v.bezierDist = overshoot;
      v.postBezierState = v.plannedTurn.postState;
      v.plannedTurn = null;
      v.yieldWaitTimer = 0;
      const pt = v.bezier.sampleAtDistance(v.bezierDist);
      v.x = pt.x;
      v.y = pt.y;
      v.angle = pt.angle;
    }
  }

  planAveNodeTransition(v, node, fromSeg) {
    const fromConn = node.connections.find(
      (c) => c.seg === fromSeg && c.segDirFromNode === -v.aveDir,
    );
    if (!fromConn) return;

    const trim = v.aveDir === 1 ? fromSeg.trimB : fromSeg.trimA;
    const rem = v.aveDir === 1 ? fromSeg.length - v.aveT : v.aveT;
    const distToTrim = Math.max(0, rem - trim);
    const maxLanes = fromSeg.cfg.lanesPerDir;

    if (v.busPlan) {
      if (
        v.busPlan.kind === "BUSWAY" ||
        v.busPlan.kind === "INTERBAIRRO"
      ) {
        if (node.kind === "BUS_TERMINAL_GATE") {
          v.blinker = 1;
          v.plannedTurn = { isTerminalEntry: true };
          return;
        }
        const seq = v.busPlan.route.segSequence;
        const nextIdx = (v.busPlan.stepIdx + 1) % seq.length;
        const nextStep = seq[nextIdx];
        const toConn = node.connections.find(
          (c) =>
            c.seg === nextStep.seg && c.segDirFromNode === nextStep.dir,
        );
        if (toConn) {
          const outLane = 0;
          const curve =
            toConn === fromConn
              ? this.nav.buildDeadEndTurnaroundCurve(
                  node,
                  fromConn,
                  v.lane,
                  outLane,
                )
              : this.nav.buildAveCornerCurve(
                  node,
                  fromConn,
                  toConn,
                  v.lane,
                  outLane,
                );
          const outDir = toConn.segDirFromNode;
          v.blinker = this.getCurveBlinkerSide(curve);
          v.plannedTurn = {
            curve,
            postState: {
              mode: "AVE",
              aveSeg: toConn.seg,
              aveDir: outDir,
              lane: outLane,
              aveT:
                outDir === 1
                  ? toConn.trimVal
                  : toConn.seg.length - toConn.trimVal,
              busStepIdx: nextIdx,
            },
          };
          return;
        }
      } else if (v.busPlan.kind === "COACH") {
        if (v.busPlan.coachPhase === "TO_TERMINAL") {
          if (node.kind === "BUS_TERMINAL_GATE") {
            v.blinker = 1;
            v.plannedTurn = { isTerminalEntry: true };
            return;
          }
          const toGateConn = node.connections.find(
            (c) =>
              c !== fromConn &&
              (c.otherNode.kind === "BUS_TERMINAL_GATE" ||
                c.seg.cfg.isBusOnly),
          );
          if (toGateConn) {
            const curve = this.nav.buildAveCornerCurve(
              node,
              fromConn,
              toGateConn,
              v.lane,
              0,
            );
            const outDir = toGateConn.segDirFromNode;
            v.blinker = this.getCurveBlinkerSide(curve);
            v.plannedTurn = {
              curve,
              postState: {
                mode: "AVE",
                aveSeg: toGateConn.seg,
                aveDir: outDir,
                lane: 0,
                aveT:
                  outDir === 1
                    ? toGateConn.trimVal
                    : toGateConn.seg.length - toGateConn.trimVal,
              },
            };
            return;
          }
        } else if (v.busPlan.coachPhase === "FROM_TERMINAL") {
          if (
            node.kind === "MAIN_AVE_T" ||
            node.kind === "MAIN_AVE_CROSS"
          ) {
            const mainDir =
              v.busPlan.exitMainDir || (Math.random() < 0.5 ? 1 : -1);
            const mainLane = 0;
            const curve = this.nav.buildAveToMainCurve(
              node,
              fromConn,
              v.lane,
              mainDir,
              mainLane,
            );
            const trimMain =
              fromSeg.cfg.asphaltHalf + CONSTANTS.FILLET_RADIUS + 4.0;
            v.blinker = this.getCurveBlinkerSide(curve);
            v.plannedTurn = {
              curve,
              postState: {
                mode: "MAIN",
                dir: mainDir,
                lane: mainLane,
                s: node.s + mainDir * trimMain,
                d: this.nav.getMainLaneOffset(mainDir, mainLane),
              },
            };
            return;
          }
          const toMainConn = node.connections.find(
            (c) => c !== fromConn && c.seg.cfg.isBusOnly,
          );
          if (toMainConn) {
            const curve = this.nav.buildAveCornerCurve(
              node,
              fromConn,
              toMainConn,
              v.lane,
              0,
            );
            const outDir = toMainConn.segDirFromNode;
            v.blinker = this.getCurveBlinkerSide(curve);
            v.plannedTurn = {
              curve,
              postState: {
                mode: "AVE",
                aveSeg: toMainConn.seg,
                aveDir: outDir,
                lane: 0,
                aveT:
                  outDir === 1
                    ? toMainConn.trimVal
                    : toMainConn.seg.length - toMainConn.trimVal,
              },
            };
            return;
          }
        }
      }
    }

    if (node.kind === "AVE_DEAD_END") {
      const outDir = fromConn.segDirFromNode;
      const outLane = Math.min(v.lane, fromSeg.cfg.lanesPerDir - 1);
      const curve = this.nav.buildDeadEndTurnaroundCurve(
        node,
        fromConn,
        v.lane,
        outLane,
      );
      v.blinker = -1;
      v.plannedTurn = {
        curve,
        postState: {
          mode: "AVE",
          aveSeg: fromSeg,
          aveDir: outDir,
          lane: outLane,
          aveT:
            outDir === 1
              ? fromConn.trimVal
              : fromSeg.length - fromConn.trimVal,
        },
      };
      return;
    }

    const rawValidConns = node.connections.filter(
      (c) =>
        c !== fromConn &&
        (!c.seg.cfg.oneWay || c.segDirFromNode === 1) &&
        !c.seg.cfg.isBusOnly,
    );
    const nonDeadConns = rawValidConns.filter((c) => !c.leadsToDeadEnd);
    const validAveConns =
      this.allowOptionalDeadEndRoutes || nonDeadConns.length === 0
        ? rawValidConns
        : nonDeadConns;
    const straightConn = validAveConns.find(
      (c) => c.us * fromConn.us + c.ud * fromConn.ud < -0.9,
    );

    if (node.kind === "AVE_CORNER_90" || node.kind === "AVE_PASS") {
      const toConn = validAveConns[0];
      if (!toConn) return;
      const outLane = Math.min(v.lane, toConn.seg.cfg.lanesPerDir - 1);
      const curve = this.nav.buildAveCornerCurve(
        node,
        fromConn,
        toConn,
        v.lane,
        outLane,
      );
      const outDir = toConn.segDirFromNode;
      v.blinker = this.getCurveBlinkerSide(curve);
      v.plannedTurn = {
        curve,
        postState: {
          mode: "AVE",
          aveSeg: toConn.seg,
          aveDir: outDir,
          lane: outLane,
          aveT:
            outDir === 1
              ? toConn.trimVal
              : toConn.seg.length - toConn.trimVal,
        },
      };
      return;
    }

    const scheduleStraightAve = () => {
      if (!straightConn) return false;
      const outLane = Math.min(
        v.lane,
        straightConn.seg.cfg.lanesPerDir - 1,
      );
      const curve = this.nav.buildAveCornerCurve(
        node,
        fromConn,
        straightConn,
        v.lane,
        outLane,
      );
      const outDir = straightConn.segDirFromNode;
      v.blinker = 0;
      v.plannedTurn = {
        curve,
        postState: {
          mode: "AVE",
          aveSeg: straightConn.seg,
          aveDir: outDir,
          lane: outLane,
          aveT:
            outDir === 1
              ? straightConn.trimVal
              : straightConn.seg.length - straightConn.trimVal,
        },
      };
      return true;
    };

    if (node.kind === "MAIN_AVE_CROSS" || node.kind === "MAIN_AVE_T") {
      if (straightConn && Math.random() < 0.45 && scheduleStraightAve()) {
        return;
      }
      const mainDir = Math.random() < 0.5 ? 1 : -1;
      const mainLane = Math.floor(
        Math.random() * this.config.mainLanesPerDir,
      );
      const curve = this.nav.buildAveToMainCurve(
        node,
        fromConn,
        v.lane,
        mainDir,
        mainLane,
      );
      const trimMain =
        fromSeg.cfg.asphaltHalf + CONSTANTS.FILLET_RADIUS + 4.0;
      const ok = this.prepareTurnOrLaneChange(
        v,
        "AVE",
        maxLanes,
        distToTrim,
        curve,
        {
          mode: "MAIN",
          dir: mainDir,
          lane: mainLane,
          s: node.s + mainDir * trimMain,
          d: this.nav.getMainLaneOffset(mainDir, mainLane),
        },
        "AVE_TURN",
        {},
        !straightConn || distToTrim < 22,
      );
      if (!ok && straightConn) scheduleStraightAve();
      return;
    }

    if (
      node.kind === "BRANCH_AVE_CROSS" ||
      node.kind === "BRANCH_AVE_T"
    ) {
      if (straightConn && Math.random() < 0.52 && scheduleStraightAve()) {
        return;
      }
      const branch = node.branch;
      const flowOut = Math.random() < 0.5 ? 1 : -1;
      const branchLane = Math.floor(Math.random() * branch.lanesPerDir);
      const curve = this.nav.buildAveToBranchCurve(
        node,
        fromConn,
        v.lane,
        flowOut,
        branchLane,
      );
      const travelDir = branch.dir * flowOut;
      const trimBranch =
        fromSeg.cfg.asphaltHalf + CONSTANTS.FILLET_RADIUS + 4.0;
      const ok = this.prepareTurnOrLaneChange(
        v,
        "AVE",
        maxLanes,
        distToTrim,
        curve,
        {
          mode: "BRANCH",
          branch,
          flowType: flowOut,
          lane: branchLane,
          s: this.nav.getBranchLaneOffset(branch, flowOut, branchLane),
          d: node.d + travelDir * trimBranch,
        },
        "AVE_TURN",
        {},
        !straightConn || distToTrim < 22,
      );
      if (!ok && straightConn) scheduleStraightAve();
      return;
    }

    if (node.kind === "EXP_AVE_CROSS" || node.kind === "EXP_AVE_T") {
      if (straightConn && Math.random() < 0.42 && scheduleStraightAve()) {
        return;
      }
      const expSeg = node.expSeg;
      const dx = node.s - expSeg.nodeA.s;
      const dy = node.d - expSeg.nodeA.d;
      const tCross = dx * expSeg.us + dy * expSeg.ud;
      const outExpDir =
        tCross > expSeg.length - 80
          ? -1
          : tCross < 80
            ? 1
            : Math.random() < 0.5
              ? 1
              : -1;
      const expLane = Math.floor(
        Math.random() * CONSTANTS.EXP_LANES_PER_DIR,
      );
      const curve = this.nav.buildAveToExpCurve(
        node,
        fromConn,
        v.lane,
        outExpDir,
        expLane,
      );
      const trimExp =
        fromSeg.cfg.asphaltHalf + CONSTANTS.FILLET_RADIUS + 4.0;
      const ok = this.prepareTurnOrLaneChange(
        v,
        "AVE",
        maxLanes,
        distToTrim,
        curve,
        {
          mode: "EXP",
          expSeg,
          expDir: outExpDir,
          lane: expLane,
          expT: tCross + outExpDir * trimExp,
        },
        "AVE_TURN",
        {},
        !straightConn || distToTrim < 22,
      );
      if (!ok && straightConn) scheduleStraightAve();
      return;
    }

    if (validAveConns.length > 0) {
      const nonStraight = validAveConns.filter((c) => c !== straightConn);
      const toConn =
        straightConn && (nonStraight.length === 0 || Math.random() < 0.6)
          ? straightConn
          : nonStraight[Math.floor(Math.random() * nonStraight.length)];
      const outLane = Math.min(v.lane, toConn.seg.cfg.lanesPerDir - 1);
      const curve = this.nav.buildAveCornerCurve(
        node,
        fromConn,
        toConn,
        v.lane,
        outLane,
      );
      const outDir = toConn.segDirFromNode;
      if (toConn === straightConn) {
        v.blinker = 0;
        v.plannedTurn = {
          curve,
          postState: {
            mode: "AVE",
            aveSeg: toConn.seg,
            aveDir: outDir,
            lane: outLane,
            aveT:
              outDir === 1
                ? toConn.trimVal
                : toConn.seg.length - toConn.trimVal,
          },
        };
      } else {
        const ok = this.prepareTurnOrLaneChange(
          v,
          "AVE",
          maxLanes,
          distToTrim,
          curve,
          {
            mode: "AVE",
            aveSeg: toConn.seg,
            aveDir: outDir,
            lane: outLane,
            aveT:
              outDir === 1
                ? toConn.trimVal
                : toConn.seg.length - toConn.trimVal,
          },
          "AVE_TURN",
          {},
          !straightConn || distToTrim < 22,
        );
        if (!ok && straightConn) scheduleStraightAve();
      }
    } else if (fromConn) {
      const outDir = fromConn.segDirFromNode;
      const outLane = Math.min(v.lane, fromSeg.cfg.lanesPerDir - 1);
      const curve = this.nav.buildDeadEndTurnaroundCurve(
        node,
        fromConn,
        v.lane,
        outLane,
      );
      v.blinker = -1;
      v.plannedTurn = {
        curve,
        postState: {
          mode: "AVE",
          aveSeg: fromSeg,
          aveDir: outDir,
          lane: outLane,
          aveT:
            outDir === 1
              ? fromConn.trimVal
              : fromSeg.length - fromConn.trimVal,
        },
      };
    }
  }

  populateInitialBicycles(centerX, centerY) {
    const initialBikes = Math.min(18, this.maxBicycles);
    for (let i = 0; i < initialBikes; i++) {
      this.trySpawnBicycle(centerX, centerY, true);
    }
  }

  trySpawnBicycle(centerX, centerY, anywhereInRadius) {
    if (this.config.bikeSegments.length === 0) return;
    const localCenter = this.nav.toLocal(centerX, centerY);
    const r = CONSTANTS.ACTIVE_TRAFFIC_RADIUS * 0.92;
    const cands = this.config.aveSegGrid
      .queryBox(
        localCenter.s - r,
        localCenter.s + r,
        localCenter.d - r,
        localCenter.d + r,
      )
      .filter((s) => s.hasBikeway && s.length - s.trimA - s.trimB >= 14);
    if (cands.length === 0) return;

    const seg = cands[Math.floor(Math.random() * cands.length)];
    const bikeDir = Math.random() < 0.5 ? 1 : -1;
    const minT = seg.trimA + 6;
    const maxT = seg.length - seg.trimB - 6;
    if (maxT <= minT) return;

    const bikeT = anywhereInRadius
      ? minT + Math.random() * (maxT - minT)
      : bikeDir === 1
        ? minT + Math.random() * Math.min(25, maxT - minT)
        : maxT - Math.random() * Math.min(25, maxT - minT);

    const lat = this.nav.getBikeLaneOffset(seg, bikeDir);
    const worldPt = this.nav.getAveSegmentWorldPos(seg, bikeT, lat);
    if (
      Math.hypot(worldPt.x - centerX, worldPt.y - centerY) >
      CONSTANTS.DESPAWN_RADIUS * 0.9
    ) {
      return;
    }
    for (const other of this.vehicles) {
      if (Math.hypot(other.x - worldPt.x, other.y - worldPt.y) < 14)
        return;
    }

    const spec =
      this.bikeCatalog[
        Math.floor(Math.random() * this.bikeCatalog.length)
      ];
    const range = spec.physics.speedRange;
    const desiredSpeed = range[0] + Math.random() * (range[1] - range[0]);
    const bike = new Vehicle(this.nextId++, spec, {
      mode: "BIKE",
      bikeSeg: seg,
      bikeDir,
      bikeT,
      desiredSpeed,
    });
    this.stepBikeVehicle(bike, 0);
    this.addVehicle(bike);
  }

  stepBikeVehicle(v, dt) {
    const seg = v.bikeSeg;
    v.bikeT += v.bikeDir * v.speed * dt;

    const lat = this.nav.getBikeLaneOffset(seg, v.bikeDir);
    const pos = this.nav.getAveSegmentWorldPos(seg, v.bikeT, lat);
    v.x = pos.x;
    v.y = pos.y;
    v.angle = Math.atan2(seg.uy * v.bikeDir, seg.ux * v.bikeDir);

    const targetNode = v.bikeDir === 1 ? seg.nodeB : seg.nodeA;
    const trim = v.bikeDir === 1 ? seg.trimB : seg.trimA;
    const rem = v.bikeDir === 1 ? seg.length - v.bikeT : v.bikeT;

    if (rem <= trim + 16 && !v.plannedTurn) {
      this.planBikeNodeTransition(v, targetNode, seg);
    }

    if (v.plannedTurn && rem <= trim + 0.4) {
      const overshoot = Math.max(0, trim - rem);
      v.mode = "BEZIER";
      v.bezier = v.plannedTurn.curve;
      v.bezierDist = overshoot;
      v.postBezierState = v.plannedTurn.postState;
      v.plannedTurn = null;
      const pt = v.bezier.sampleAtDistance(v.bezierDist);
      v.x = pt.x;
      v.y = pt.y;
      v.angle = pt.angle;
    }
  }

  planBikeNodeTransition(v, node, fromSeg) {
    const bikeConns = node.bikeConnections || [];
    const fromConn = bikeConns.find(
      (c) => c.seg === fromSeg && c.segDirFromNode === -v.bikeDir,
    );
    if (!fromConn) return;

    const others = bikeConns.filter((c) => c !== fromConn);
    if (others.length === 0) return;

    const straight = others.find(
      (c) => c.us * fromConn.us + c.ud * fromConn.ud < -0.9,
    );
    const turns = others.filter((c) => c !== straight);
    const toConn =
      straight && (turns.length === 0 || Math.random() < 0.55)
        ? straight
        : turns[Math.floor(Math.random() * turns.length)];
    const curve = this.nav.buildBikeCornerCurve(node, fromConn, toConn);
    const outDir = toConn.segDirFromNode;
    const trimOut = toConn.trimVal || toConn.geoTrim || 10;
    v.plannedTurn = {
      curve,
      postState: {
        mode: "BIKE",
        bikeSeg: toConn.seg,
        bikeDir: outDir,
        bikeT: outDir === 1 ? trimOut : toConn.seg.length - trimOut,
      },
    };
  }

  stepBezierVehicle(v, dt) {
    const isTurn =
      v.bezier.kind === "EXP_TURN" || v.bezier.kind === "CROSS_TURN";
    const curveSpeed = v.isBicycle
      ? Math.min(v.speed, 5.5)
      : isTurn
        ? Math.min(v.speed, 18.0)
        : Math.min(v.speed, 14.5);

    v.bezierDist += curveSpeed * dt;

    if (v.bezierDist >= v.bezier.length) {
      const overshoot = Math.min(8.0, v.bezierDist - v.bezier.length);
      const next = v.postBezierState;
      v.mode = next.mode;
      v.dir = next.dir || v.dir;
      v.branch = next.branch || null;
      v.flowType = next.flowType || 1;
      v.expSeg = next.expSeg || null;
      v.expDir = next.expDir || 1;
      v.aveSeg = next.aveSeg || null;
      v.aveDir = next.aveDir || 1;
      v.bikeSeg = next.bikeSeg || null;
      v.bikeDir = next.bikeDir || 1;
      v.lane = next.lane;
      v.targetLane = next.lane;
      v.laneLerp = 1.0;
      v.laneChangePrep = 0;
      v.blinker = 0;
      v.plannedTurn = null;
      v.decisionCooldown = 1.2;

      if (next.serviceAdvanceStep && v.serviceTask) {
        v.serviceTask.stepIdx++;
      }

      if (v.busPlan && next.busStepIdx !== undefined) {
        v.busPlan.stepIdx = next.busStepIdx;
      }

      if (v.mode === "MAIN") {
        v.s = next.s + v.dir * overshoot;
        v.d = next.d;
        const pos = this.nav.toWorld(v.s, v.d);
        const tangent = this.nav.toWorld(v.dir, 0);
        v.x = pos.x;
        v.y = pos.y;
        v.angle = Math.atan2(tangent.y, tangent.x);
      } else if (v.mode === "BRANCH") {
        v.s = next.s;
        v.d = next.d + v.branch.dir * v.flowType * overshoot;
        const pos = this.nav.toWorld(v.s, v.d);
        const tangent = this.nav.toWorld(0, v.branch.dir * v.flowType);
        v.x = pos.x;
        v.y = pos.y;
        v.angle = Math.atan2(tangent.y, tangent.x);
      } else if (v.mode === "EXP") {
        v.expT = next.expT + v.expDir * overshoot;
        const lat = this.nav.getExpLaneOffset(v.expDir, v.lane);
        const pos = this.nav.getExpSegmentWorldPos(v.expSeg, v.expT, lat);
        v.x = pos.x;
        v.y = pos.y;
        v.angle = Math.atan2(
          v.expSeg.uy * v.expDir,
          v.expSeg.ux * v.expDir,
        );
      } else if (v.mode === "AVE") {
        v.aveT = next.aveT + v.aveDir * overshoot;
        const lat = this.nav.getAveLaneOffset(
          v.aveSeg.cfg,
          v.aveDir,
          v.lane,
        );
        const pos = this.nav.getAveSegmentWorldPos(v.aveSeg, v.aveT, lat);
        v.x = pos.x;
        v.y = pos.y;
        v.angle = Math.atan2(
          v.aveSeg.uy * v.aveDir,
          v.aveSeg.ux * v.aveDir,
        );
      } else if (v.mode === "BIKE") {
        v.bikeT = next.bikeT + v.bikeDir * overshoot;
        const lat = this.nav.getBikeLaneOffset(v.bikeSeg, v.bikeDir);
        const pos = this.nav.getAveSegmentWorldPos(
          v.bikeSeg,
          v.bikeT,
          lat,
        );
        v.x = pos.x;
        v.y = pos.y;
        v.angle = Math.atan2(
          v.bikeSeg.uy * v.bikeDir,
          v.bikeSeg.ux * v.bikeDir,
        );
      }
      return;
    }

    const evalPt = v.bezier.sampleAtDistance(v.bezierDist);
    v.x = evalPt.x;
    v.y = evalPt.y;
    v.angle = evalPt.angle;
    const local = this.nav.toLocal(v.x, v.y);
    v.s = local.s;
    v.d = local.d;
  }

  getCurveBlinkerSide(curve) {
    if (!curve) return 0;
    if (
      curve.kind === "UTURN" ||
      curve.kind === "EXP_UTURN" ||
      curve.kind === "CUL_DE_SAC_UTURN"
    ) {
      return -1;
    }
    if (!curve.lut || curve.lut.length < 2) return 0;
    const startA = curve.lut[0].angle;
    const endA = curve.lut[curve.lut.length - 1].angle;
    const diff = this.normalizeAngle(endA - startA);
    if (Math.abs(diff) < 0.25) return 0;
    return diff > 0 ? 1 : -1;
  }

  canSafelyEnterTurnCurve(v, plannedTurn) {
    if (!plannedTurn || !plannedTurn.curve) return true;
    // Anti-deadlock para não travar cruzamento indefinidamente
    if (v.yieldWaitTimer > 4.0) return true;

    const curve = plannedTurn.curve;
    const turnSide = this.getCurveBlinkerSide(curve);
    const buf = this._turnCheckBuf || (this._turnCheckBuf = []);

    const samples = [
      curve.sampleAtDistance(curve.length * 0.12),
      curve.sampleAtDistance(curve.length * 0.38),
      curve.sampleAtDistance(curve.length * 0.65),
      curve.sampleAtDistance(curve.length * 0.92),
    ];

    const mid = samples[1];
    const near = this.vehicleGrid.queryRadius(mid.x, mid.y, 38, buf);

    const vCos = Math.cos(v.angle);
    const vSin = Math.sin(v.angle);
    const halfW = v.collider ? v.collider.halfWidth : v.width * 0.5;
    const halfL = v.collider ? v.collider.halfLength : v.length * 0.5;

    for (let i = 0; i < near.length; i++) {
      const o = near[i];
      if (o.id === v.id || o.isMountedOnTowTruck) continue;
      if (v.isTowTruck && v.towedVehicle === o) continue;

      const oHalfW = o.collider ? o.collider.halfWidth : o.width * 0.5;
      const oHalfL = o.collider ? o.collider.halfLength : o.length * 0.5;

      const dx = o.x - v.x;
      const dy = o.y - v.y;
      const fwd = dx * vCos + dy * vSin;
      const signedLat = -dx * vSin + dy * vCos;
      const lat = Math.abs(signedLat);

      // 1) Bloqueio de faixa lateral ao lado: se estou virando para um lado (turnSide)
      // e há veículo trafegando na faixa daquele lado junto ou logo atrás/à frente
      if (
        turnSide !== 0 &&
        signedLat * turnSide > 0.6 &&
        lat < halfW + oHalfW + 3.4 &&
        fwd > -(halfL + oHalfL + 2.5) &&
        fwd < halfL + oHalfL + Math.max(6.0, o.speed * 0.9)
      ) {
        // Se o carro ao lado vai reto (ou não está virando para o mesmo lado fora de conflito), ESPERE!
        const oSameWay = Math.cos(v.angle - o.angle) > 0.55;
        if (oSameWay && (o.blinker !== turnSide || fwd > -1.0)) {
          return false;
        }
      }

      // 2) Verifica colisão OBB ao longo da trajetória da curva Bézier
      const oCos = Math.cos(o.angle);
      const oSin = Math.sin(o.angle);
      for (let sIdx = 0; sIdx < samples.length; sIdx++) {
        const sp = samples[sIdx];
        const dtEst =
          (curve.length * ((sIdx + 1) * 0.22)) /
          Math.max(4.5, Math.min(15, v.speed + 4));
        const oMove = o.isCrashed ? 0 : o.speed * dtEst * 0.75;
        const ox = o.x + oCos * oMove;
        const oy = o.y + oSin * oMove;
        const dist = Math.hypot(ox - sp.x, oy - sp.y);
        if (dist < halfL + oHalfL + 1.8) {
          const hit = this.testOBBCollision(
            {
              x: sp.x,
              y: sp.y,
              angle: sp.angle,
              halfLength: halfL + 0.6,
              halfWidth: halfW + 0.35,
            },
            {
              x: ox,
              y: oy,
              angle: o.angle,
              halfLength: oHalfL + 0.4,
              halfWidth: oHalfW + 0.3,
            },
          );
          if (hit) {
            // Ignora apenas o carro à frente na mesma curva com folga segura
            if (
              o.mode === "BEZIER" &&
              o.bezier === curve &&
              o.bezierDist > 6.5
            ) {
              continue;
            }
            return false;
          }
        }
      }
    }

    return true;
  }

  evaluateIntersectionConflict(
    v,
    nodeCenterX,
    nodeCenterY,
    distToStopLine,
    boxRadius = 18,
  ) {
    if (distToStopLine > 46 || distToStopLine < -2.5) return Infinity;
    if (v.yieldWaitTimer > 4.8) return Infinity;

    const near = this.vehicleGrid.queryRadius(
      nodeCenterX,
      nodeCenterY,
      42,
      this._yieldVehs,
    );

    const vCos = Math.cos(v.angle);
    const vSin = Math.sin(v.angle);
    const myPrio = this.getRoadHierarchyPriority(v);
    const myEta = Math.max(0.1, distToStopLine) / Math.max(2.5, v.speed);
    const iAmTurningLeft =
      v.blinker < 0 ||
      (v.plannedTurn &&
        this.getCurveBlinkerSide(v.plannedTurn.curve) < 0);

    let conflict = false;

    for (let i = 0; i < near.length; i++) {
      const o = near[i];
      if (o.id === v.id || o.isMountedOnTowTruck) continue;
      if (v.isTowTruck && v.towedVehicle === o) continue;

      const dNode = Math.hypot(o.x - nodeCenterX, o.y - nodeCenterY);
      if (dNode > 40) continue;

      const headingDot =
        vCos * Math.cos(o.angle) + vSin * Math.sin(o.angle);
      // Sentido contrário (headingDot < -0.5): só conflita se um dos dois estiver virando à esquerda
      if (headingDot < -0.5) {
        const otherTurning =
          o.mode === "BEZIER" ||
          o.blinker < 0 ||
          (o.plannedTurn &&
            this.getCurveBlinkerSide(o.plannedTurn.curve) < 0);
        if (!iAmTurningLeft && !otherTurning) continue;
        // Quem vira à esquerda cede para quem vem reto em sentido contrário
        if (
          iAmTurningLeft &&
          o.blinker === 0 &&
          o.mode !== "BEZIER" &&
          dNode < 32
        ) {
          conflict = true;
          break;
        }
      }

      // Mesmo sentido paralelo sem seta é tratado no findLeader
      if (headingDot > 0.78 && o.blinker === 0 && o.mode !== "BEZIER")
        continue;

      const dx = o.x - v.x;
      const dy = o.y - v.y;
      const fwd = dx * vCos + dy * vSin;
      const lat = Math.abs(-dx * vSin + dy * vCos);

      // 1) Outro veículo já está dentro da caixa ou já em curva (BEZIER)
      if (
        (dNode < boxRadius ||
          (o.mode === "BEZIER" && dNode < boxRadius + 8)) &&
        fwd > -2.0 &&
        lat < boxRadius + 5
      ) {
        conflict = true;
        break;
      }

      // 2) Outro veículo se aproximando com intenção de cruzar (incluindo setas ativas)
      const oCos = Math.cos(o.angle);
      const oSin = Math.sin(o.angle);
      const oFwdToNode =
        (nodeCenterX - o.x) * oCos + (nodeCenterY - o.y) * oSin;
      if (oFwdToNode < -2 || oFwdToNode > 38) continue;

      const oLatToNode = Math.abs(
        -(nodeCenterX - o.x) * oSin + (nodeCenterY - o.y) * oCos,
      );
      if (oLatToNode > boxRadius + 4) continue;

      if (o.speed < 0.8 && oFwdToNode > boxRadius && o.blinker === 0)
        continue;

      const oPrio = this.getRoadHierarchyPriority(o);
      if (oPrio > myPrio) {
        conflict = true;
        break;
      }
      if (oPrio === myPrio) {
        const oEta =
          Math.max(0.1, oFwdToNode - boxRadius * 0.5) /
          Math.max(2.5, o.speed);
        const otherSignalingFirst =
          o.blinker !== 0 &&
          o.blinkerActiveTime > (v.blinkerActiveTime || 0) + 0.35;
        if (
          otherSignalingFirst ||
          oEta + 0.35 < myEta ||
          (Math.abs(oEta - myEta) <= 0.35 && o.id < v.id)
        ) {
          conflict = true;
          break;
        }
      }
    }

    if (!conflict) return Infinity;
    return Math.max(0.25, distToStopLine);
  }

  findLeader(v) {
    let closestVeh = null;
    let minGap = Infinity;

    const cosA = Math.cos(v.angle);
    const sinA = Math.sin(v.angle);
    const halfL = v.collider ? v.collider.halfLength : v.length * 0.5;
    const halfW = v.collider ? v.collider.halfWidth : v.width * 0.5;
    const isTurning = v.mode === "BEZIER";
    const checkRange = isTurning ? 34 : 105;

    const qVeh = this.vehicleGrid.queryRadius(
      v.x + cosA * (checkRange * 0.48),
      v.y + sinA * (checkRange * 0.48),
      checkRange * 0.65,
      this._nearVehs,
    );

    for (let i = 0; i < qVeh.length; i++) {
      const other = qVeh[i];
      if (other.id === v.id || other.isMountedOnTowTruck) continue;
      if (v.isTowTruck && v.towedVehicle === other) continue;
      if (
        v.isServiceVehicle &&
        v.serviceTask?.targetId === other.id &&
        v.serviceTask?.phase === "APPROACHING"
      ) {
        const rawD =
          Math.hypot(other.x - v.x, other.y - v.y) -
          (halfL + other.length * 0.5);
        if (rawD < minGap) {
          minGap = Math.max(0.3, rawD);
          closestVeh = other;
        }
        continue;
      }

      const dx = other.x - v.x;
      const dy = other.y - v.y;
      const forward = dx * cosA + dy * sinA;
      if (forward <= -0.5 || forward > checkRange) continue;

      const otherHalfW = other.collider
        ? other.collider.halfWidth
        : other.width * 0.5;
      const otherHalfL = other.collider
        ? other.collider.halfLength
        : other.length * 0.5;

      const relAng = other.angle - v.angle;
      const projHalfW =
        otherHalfL * Math.abs(Math.sin(relAng)) +
        otherHalfW * Math.abs(Math.cos(relAng));
      const projHalfL =
        otherHalfL * Math.abs(Math.cos(relAng)) +
        otherHalfW * Math.abs(Math.sin(relAng));

      const signedLat = -dx * sinA + dy * cosA;
      const lateral = Math.abs(signedLat);
      const curveExtra = isTurning
        ? Math.min(2.2, Math.max(0, forward) * 0.11)
        : 0;
      const lateralThreshold = (halfW + projHalfW) * 1.08 + curveExtra;

      const isInTargetLane =
        v.laneLerp < 1.0 &&
        other.mode === v.mode &&
        ((v.mode === "MAIN" &&
          other.dir === v.dir &&
          (other.lane === v.targetLane ||
            (other.laneLerp < 1.0 &&
              other.targetLane === v.targetLane))) ||
          (v.mode === "EXP" &&
            other.expSeg === v.expSeg &&
            other.expDir === v.expDir &&
            (other.lane === v.targetLane ||
              (other.laneLerp < 1.0 &&
                other.targetLane === v.targetLane))) ||
          (v.mode === "AVE" &&
            other.aveSeg === v.aveSeg &&
            other.aveDir === v.aveDir &&
            (other.lane === v.targetLane ||
              (other.laneLerp < 1.0 &&
                other.targetLane === v.targetLane))));

      const sameBezier =
        isTurning &&
        other.mode === "BEZIER" &&
        other.bezier === v.bezier &&
        other.bezierDist > v.bezierDist;

      const sameHeading = Math.cos(relAng) > 0.25;
      const isStaticOrWreckedHazard =
        other.isCrashed || other.crashTimer > 0 || !!other.maneuverState;

      // Leitura real de SETA de carro na faixa ao lado sinalizando entrar/cruzar minha faixa
      const otherSignalingIntoMyLane =
        sameHeading &&
        other.blinker !== 0 &&
        forward > 0.4 &&
        forward < 26 &&
        lateral >= lateralThreshold * 0.7 &&
        lateral < (halfW + otherHalfW) * 2.75 &&
        signedLat * other.blinker < -0.3 && // Está à minha esquerda piscando direita (+1), ou à minha direita piscando esquerda (-1)
        (other.laneLerp < 0.96 ||
          other.laneChangePrep > 0 ||
          other.plannedTurn ||
          other.blinkerActiveTime > 0.25);

      if (
        (lateral < lateralThreshold &&
          (sameHeading ||
            isInTargetLane ||
            sameBezier ||
            isStaticOrWreckedHazard)) ||
        otherSignalingIntoMyLane
      ) {
        if (forward <= 0 && !otherSignalingIntoMyLane) continue;
        const gap = sameBezier
          ? other.bezierDist - v.bezierDist - (halfL + otherHalfL)
          : forward - (halfL + projHalfL);

        if (gap < minGap) {
          minGap = gap;
          closestVeh = other;
        }
      }
    }

    if (this.pedestrianAI && this.pedestrianAI.npcs.length > 0) {
      const qPed = this.pedGrid.queryRadius(
        v.x + cosA * 20,
        v.y + sinA * 20,
        28,
        this._nearPeds,
      );
      for (let i = 0; i < qPed.length; i++) {
        const npc = qPed[i];
        const dx = npc.x - v.x;
        const dy = npc.y - v.y;
        const forward = dx * cosA + dy * sinA;
        if (forward <= 0 || forward > 38) continue;
        const lateral = Math.abs(-dx * sinA + dy * cosA);
        if (lateral < halfW * 1.3 + 2.2) {
          const gap = Math.max(0.5, forward - halfL - 3.2);
          if (gap < minGap) {
            minGap = gap;
            this._pedObstacleProxy.id = -npc.id;
            this._pedObstacleProxy.speed = 0;
            closestVeh = this._pedObstacleProxy;
          }
        }
      }
    }

    let stopGap = Infinity;
    let stopReasonId = -999999;

    if (v.mode === "AVE" && v.aveSeg) {
      const seg = v.aveSeg;
      const targetNode = v.aveDir === 1 ? seg.nodeB : seg.nodeA;
      const conn = targetNode.connections.find(
        (c) => c.seg === seg && c.segDirFromNode === -v.aveDir,
      );
      const stopDist =
        (conn && conn.stopDist) || (conn && conn.trimVal) || 12;
      const distToNode = v.aveDir === 1 ? seg.length - v.aveT : v.aveT;
      const gapToStop = distToNode - stopDist - halfL;

      if (targetNode.signalController) {
        if (gapToStop > -1.0 && gapToStop < 68) {
          const axis = Math.abs(seg.us) >= Math.abs(seg.ud) ? 0 : 1;
          const lightState =
            targetNode.signalController.getLightForAxis(axis);
          if (
            lightState === "RED" ||
            (lightState === "YELLOW" &&
              gapToStop > Math.max(4.5, v.speed * 1.15))
          ) {
            stopGap = Math.max(0.3, gapToStop);
          } else {
            const boxCheck = this.evaluateIntersectionConflict(
              v,
              targetNode.x,
              targetNode.y,
              gapToStop,
              15,
            );
            if (boxCheck < stopGap) {
              stopGap = boxCheck;
              stopReasonId = -999998;
            }
          }
        }
      } else if (
        targetNode.kind !== "AVE_CORNER_90" &&
        targetNode.kind !== "AVE_PASS" &&
        targetNode.kind !== "AVE_DEAD_END" &&
        targetNode.kind !== "BUS_TERMINAL_GATE"
      ) {
        const boxR =
          targetNode.kind.startsWith("MAIN_") ||
          targetNode.kind.startsWith("EXP_") ||
          targetNode.kind.startsWith("BRANCH_")
            ? 22
            : 15;
        const yGap = this.evaluateIntersectionConflict(
          v,
          targetNode.x,
          targetNode.y,
          gapToStop,
          boxR,
        );
        if (yGap < stopGap) {
          stopGap = yGap;
          stopReasonId = -999998;
        }
      }
    } else if (v.mode === "BIKE" && v.bikeSeg) {
      const seg = v.bikeSeg;
      const targetNode = v.bikeDir === 1 ? seg.nodeB : seg.nodeA;
      if (targetNode.signalController) {
        const conn = targetNode.connections.find(
          (c) => c.seg === seg && c.segDirFromNode === -v.bikeDir,
        );
        const stopDist =
          (conn && conn.stopDist) || (conn && conn.trimVal) || 12;
        const distToNode =
          v.bikeDir === 1 ? seg.length - v.bikeT : v.bikeT;
        const gap = distToNode - stopDist - halfL;
        if (gap > -0.8 && gap < 26) {
          const axis = Math.abs(seg.us) >= Math.abs(seg.ud) ? 0 : 1;
          const lightState =
            targetNode.signalController.getLightForAxis(axis);
          if (
            lightState === "RED" ||
            (lightState === "YELLOW" && gap > 2.5)
          ) {
            stopGap = Math.max(0.4, gap);
          }
        }
      }
    } else if (v.mode === "MAIN") {
      for (const ac of this.config.aveMainCrossings) {
        const node = ac.node;
        const distToNode = (node.s - v.s) * v.dir;
        const stopOff = ac.halfRoadway + CONSTANTS.FILLET_RADIUS + 5.2;
        const gap = distToNode - stopOff - halfL;
        if (gap > -1.0 && gap < 75) {
          if (node.signalController) {
            const lightState = node.signalController.getLightForAxis(0);
            if (
              lightState === "RED" ||
              (lightState === "YELLOW" &&
                gap > Math.max(5.0, v.speed * 1.2))
            ) {
              if (gap < stopGap) stopGap = Math.max(0.3, gap);
            }
          } else {
            const yGap = this.evaluateIntersectionConflict(
              v,
              node.x,
              node.y,
              gap,
              20,
            );
            if (yGap < stopGap) {
              stopGap = yGap;
              stopReasonId = -999998;
            }
          }
        }
      }

      if (v.plannedTurn && v.plannedTurn.targetS !== undefined) {
        const remTurn = (v.plannedTurn.targetS - v.s) * v.dir - halfL;
        if (remTurn > -1 && remTurn < 28) {
          const turnPt = v.plannedTurn.curve.p3;
          const yGap = this.evaluateIntersectionConflict(
            v,
            turnPt.x,
            turnPt.y,
            remTurn,
            18,
          );
          if (yGap < stopGap) {
            stopGap = yGap;
            stopReasonId = -999998;
          }
        }
      }
    } else if (v.mode === "BRANCH" && v.branch) {
      const travelDir = v.branch.dir * v.flowType;
      for (const bc of this.config.aveBranchCrossings) {
        if (bc.branch !== v.branch) continue;
        const distToNode = (bc.d - v.d) * travelDir;
        const stopOff = bc.halfRoadway + CONSTANTS.FILLET_RADIUS + 5.2;
        const gap = distToNode - stopOff - halfL;
        if (gap > -1.0 && gap < 75) {
          if (bc.node.signalController) {
            const lightState =
              bc.node.signalController.getLightForAxis(1);
            if (
              lightState === "RED" ||
              (lightState === "YELLOW" &&
                gap > Math.max(5.0, v.speed * 1.2))
            ) {
              if (gap < stopGap) stopGap = Math.max(0.3, gap);
            }
          } else {
            const yGap = this.evaluateIntersectionConflict(
              v,
              bc.node.x,
              bc.node.y,
              gap,
              18,
            );
            if (yGap < stopGap) {
              stopGap = yGap;
              stopReasonId = -999998;
            }
          }
        }
      }

      if (v.flowType === -1) {
        const edgeD = v.branch.dir * this.config.mainHalfRoadway;
        const distToMain = (v.d - edgeD) * v.branch.dir - 13.5 - halfL;
        if (distToMain > -1 && distToMain < 32) {
          const entryPt = this.nav.toWorld(v.s, 0);
          const yGap = this.evaluateIntersectionConflict(
            v,
            entryPt.x,
            entryPt.y,
            distToMain,
            22,
          );
          if (yGap < stopGap) {
            stopGap = yGap;
            stopReasonId = -999998;
          }
        }
      }
    } else if (v.mode === "EXP" && v.expSeg) {
      for (const ec of this.config.aveExpCrossings) {
        if (ec.expSeg !== v.expSeg) continue;
        const distToNode = (ec.tOnExp - v.expT) * v.expDir;
        const stopOff = ec.halfRoadway + CONSTANTS.FILLET_RADIUS + 5.2;
        const gap = distToNode - stopOff - halfL;
        if (gap > -1.0 && gap < 75) {
          if (ec.node.signalController) {
            const axis =
              Math.abs(v.expSeg.us) >= Math.abs(v.expSeg.ud) ? 0 : 1;
            const lightState =
              ec.node.signalController.getLightForAxis(axis);
            if (
              lightState === "RED" ||
              (lightState === "YELLOW" &&
                gap > Math.max(5.0, v.speed * 1.2))
            ) {
              if (gap < stopGap) stopGap = Math.max(0.3, gap);
            }
          } else {
            const yGap = this.evaluateIntersectionConflict(
              v,
              ec.node.x,
              ec.node.y,
              gap,
              20,
            );
            if (yGap < stopGap) {
              stopGap = yGap;
              stopReasonId = -999998;
            }
          }
        }
      }
    }

    if (stopGap < minGap) {
      minGap = stopGap;
      this._pedObstacleProxy.id = stopReasonId;
      this._pedObstacleProxy.speed = 0;
      closestVeh = this._pedObstacleProxy;
    }

    if (!closestVeh) return null;
    this._leaderResult.vehicle = closestVeh;
    this._leaderResult.gap = Math.max(0.2, minGap);
    return this._leaderResult;
  }

  getLaneChangeSafety(v, targetLane, mode) {
    const near = this.vehicleGrid.queryRadius(
      v.x,
      v.y,
      125,
      this._laneCheckBuf,
    );
    const cosA = Math.cos(v.angle);
    const sinA = Math.sin(v.angle);
    let closestAheadGap = Infinity;
    let closestAheadSpeed = Infinity;

    for (let i = 0; i < near.length; i++) {
      const other = near[i];
      if (other.id === v.id || other.isMountedOnTowTruck) continue;

      if (other.mode === "BEZIER") {
        const dx = other.x - v.x;
        const dy = other.y - v.y;
        const fwd = dx * cosA + dy * sinA;
        const lat = Math.abs(-dx * sinA + dy * cosA);
        if (lat < 6.5 && fwd > -24 && fwd < 32) {
          return { safe: false, aheadGap: 0, aheadSpeed: 0 };
        }
        continue;
      }

      if (other.mode !== mode) continue;

      let sameDir = false;
      let deltaPos = 0;
      if (mode === "MAIN") {
        sameDir = other.dir === v.dir;
        deltaPos = (other.s - v.s) * v.dir;
      } else if (mode === "EXP") {
        sameDir = other.expSeg === v.expSeg && other.expDir === v.expDir;
        deltaPos = (other.expT - v.expT) * v.expDir;
      } else if (mode === "AVE") {
        sameDir = other.aveSeg === v.aveSeg && other.aveDir === v.aveDir;
        deltaPos = (other.aveT - v.aveT) * v.aveDir;
      }

      if (!sameDir) continue;

      // Detecta também se outro carro está sinalizando (blinker) entrar na MESMA faixa alvo!
      const otherSignalingToTarget =
        other.blinker !== 0 &&
        other.lane + other.blinker === targetLane &&
        Math.abs(deltaPos) < 28 &&
        (other.blinkerActiveTime > (v.blinkerActiveTime || 0) ||
          other.id < v.id);

      const occupiesTarget =
        other.lane === targetLane ||
        (other.laneLerp < 1.0 && other.targetLane === targetLane) ||
        (other.laneChangePrep > 0 &&
          other.targetLane === targetLane &&
          other.id < v.id) ||
        otherSignalingToTarget;

      if (!occupiesTarget) continue;

      const halfSum = v.length * 0.5 + other.length * 0.5;
      const gap = Math.abs(deltaPos) - halfSum;

      if (deltaPos >= 0) {
        const blinkerExtra = other.blinker !== 0 ? 4.5 : 0;
        const minFrontGap = Math.max(
          6.5,
          v.speed * 1.0 + 3.8 + (v.isHeavy ? 2.5 : 0) + blinkerExtra,
        );
        let reqFront = minFrontGap;
        if (v.speed > other.speed) {
          const dv = v.speed - other.speed;
          const bComf = v.isHeavy ? 2.2 : 3.0;
          reqFront += dv * 0.9 + (dv * dv) / (2 * bComf);
        }
        if (gap < reqFront || other.isCrashed) {
          if (other.isCrashed && gap < 22) {
            return { safe: false, aheadGap: gap, aheadSpeed: 0 };
          }
          if (gap < reqFront) {
            return {
              safe: false,
              aheadGap: gap,
              aheadSpeed: other.speed,
            };
          }
        }
        if (gap < closestAheadGap) {
          closestAheadGap = gap;
          closestAheadSpeed = other.speed;
        }
      } else {
        const bSafe = other.isHeavy ? 2.0 : 2.8;
        const heavyMargin = other.isHeavy ? 4.5 : 0.0;
        const minBackGap = Math.max(
          7.5,
          other.speed * 0.95 + 4.0 + heavyMargin,
        );
        let reqBack = minBackGap;
        if (other.speed > v.speed) {
          const dv = other.speed - v.speed;
          reqBack += dv * 1.2 + (dv * dv) / (2 * bSafe);
        }
        if (gap < reqBack) {
          return {
            safe: false,
            aheadGap: closestAheadGap,
            aheadSpeed: closestAheadSpeed,
          };
        }
      }
    }

    return {
      safe: true,
      aheadGap: closestAheadGap,
      aheadSpeed: closestAheadSpeed,
    };
  }

  processLaneChange(v, mode, maxLanes, distToEnd, speedCap, dt) {
    const fwdVec = this.getRoadForwardVector(v, mode);
    const curLaneOffset = this.getRoadLaneOffset(v, mode, v.lane);

    if (v.laneChangePrep > 0 && v.laneLerp >= 1.0) {
      v.laneChangePrep -= dt;
      const safety = this.getLaneChangeSafety(v, v.targetLane, mode);
      const isDodgingCrash = v.blockedByCrashedTimer > 0.7;
      if (
        !safety.safe ||
        v.plannedTurn ||
        distToEnd < (isDodgingCrash ? 14 : 26) ||
        (!isDodgingCrash && v.speed < 2.2)
      ) {
        v.laneChangePrep = 0;
        v.targetLane = v.lane;
        v.blinker = 0;
        v.decisionCooldown = 1.2;
      } else if (v.laneChangePrep <= 0) {
        v.laneChangePrep = 0;
        v.fromLaneOffset = curLaneOffset;
        v.laneChangeLen = Math.max(
          16,
          Math.min(54, Math.max(v.speed, 6) * 2.1),
        );
        v.laneLerp = 0.0001;
      }
    }

    if (v.laneLerp < 1.0) {
      const targetOffset = this.getRoadLaneOffset(v, mode, v.targetLane);
      const deltaOffset = targetOffset - v.fromLaneOffset;
      let lcLen = Math.max(16, v.laneChangeLen || 34);

      if (distToEnd < 44) {
        const safeWindow = Math.max(2.0, distToEnd - 18);
        lcLen = Math.max(
          6.0,
          Math.min(lcLen, safeWindow / Math.max(0.02, 1 - v.laneLerp)),
        );
      }

      const dfPre = this.quinticDerivative(v.laneLerp);
      const curveSlope = Math.hypot(lcLen, deltaOffset * dfPre);
      const forwardFactor = lcLen / Math.max(1, curveSlope);
      const effSpeed =
        v.blockedByCrashedTimer > 0.7 ? Math.max(v.speed, 4.2) : v.speed;
      const dsFwd = effSpeed * dt * forwardFactor;

      let stepU = dsFwd / lcLen;
      if (distToEnd <= 20) {
        stepU = Math.max(stepU, dt * 4.5);
      }
      v.laneLerp = Math.min(1.0, v.laneLerp + stepU);

      const f = this.quinticEase(v.laneLerp);
      const df = this.quinticDerivative(v.laneLerp);
      const latOffset = v.fromLaneOffset + deltaOffset * f;

      const latVec = this.getRoadLateralVector(v, mode, deltaOffset);
      const vx = fwdVec.x * lcLen + latVec.x * df;
      const vy = fwdVec.y * lcLen + latVec.y * df;
      const angle = Math.atan2(vy, vx);

      if (v.laneLerp >= 1.0) {
        v.lane = v.targetLane;
        v.laneLerp = 1.0;
        v.blinker = 0;
        v.decisionCooldown = 1.2;
        v.blockedByCrashedTimer = 0;
      }

      return { dsFwd, latOffset, angle };
    }

    const wantDodgeCrash =
      v.blockedByCrashedTimer > 0.8 && distToEnd > 14;
    const wantOvertake =
      distToEnd > 95 &&
      v.speed >= 3.5 &&
      v.leaderId !== null &&
      v.leaderGap < Math.max(28, v.speed * 1.45) &&
      v.speed < speedCap * 0.85;

    if (
      dt > 0 &&
      maxLanes > 1 &&
      !v.isBus &&
      !v.busPlan &&
      !v.plannedTurn &&
      !v.offNodeRecovery &&
      v.decisionCooldown <= 0 &&
      (wantDodgeCrash || wantOvertake)
    ) {
      const candidates = [v.lane - 1, v.lane + 1].filter(
        (l) => l >= 0 && l < maxLanes,
      );
      for (const cand of candidates) {
        const safety = this.getLaneChangeSafety(v, cand, mode);
        if (!safety.safe) continue;

        const worthChanging =
          wantDodgeCrash ||
          safety.aheadGap === Infinity ||
          safety.aheadGap > v.leaderGap + 12 ||
          safety.aheadSpeed > v.speed + 2.5;

        if (worthChanging) {
          v.targetLane = cand;
          v.blinker = cand > v.lane ? 1 : -1;
          v.laneChangePrep = wantDodgeCrash ? 0.22 : 0.45;
          v.decisionCooldown = 2.5;
          break;
        }
      }
    }

    return {
      dsFwd: v.speed * dt,
      latOffset: curLaneOffset,
      angle: Math.atan2(fwdVec.y, fwdVec.x),
    };
  }

  predictiveCollisionBrake(v, baseAccel) {
    if (
      v.isCrashed ||
      v.isMountedOnTowTruck ||
      v.rescueState === "BEING_TOWED" ||
      v.mode === "TERMINAL_PATIO"
    ) {
      return baseAccel;
    }

    const horizon = 2.4;
    const step = 0.14;
    const maxBrake = v.physics?.maxBrakeDecel ?? 8.2;

    const speed = Math.max(0, v.speed);
    if (speed < 0.15) return baseAccel;

    const searchRadius = Math.max(58, speed * horizon + 30);
    const nearby = this.vehicleGrid.queryRadius(
      v.x,
      v.y,
      searchRadius,
      this._nearVehs,
    );

    const boxA = v.getCollisionBox();
    const accel = Math.max(-maxBrake, Math.min(2.8, baseAccel));

    const predictPose = (veh, dist) => {
      if (veh.mode === "BEZIER" && veh.bezier) {
        return veh.bezier.sampleAtDistance(
          Math.min(veh.bezier.length, veh.bezierDist + dist),
        );
      }
      const steerBias =
        veh.blinker !== 0 &&
        (veh.laneLerp < 1.0 || veh.laneChangePrep > 0)
          ? veh.blinker * 0.18
          : 0;
      const ang = veh.angle + steerBias * Math.min(1, dist / 12);
      return {
        x: veh.x + Math.cos(ang) * dist,
        y: veh.y + Math.sin(ang) * dist,
        angle: ang,
      };
    };

    let earliestCollision = Infinity;
    let collisionVehicle = null;
    const vCos = Math.cos(v.angle);
    const vSin = Math.sin(v.angle);

    for (let i = 0; i < nearby.length; i++) {
      const other = nearby[i];

      if (
        other.id === v.id ||
        other.isMountedOnTowTruck ||
        other.rescueState === "BEING_TOWED" ||
        (v.isTowTruck && v.towedVehicle === other) ||
        (other.isTowTruck && other.towedVehicle === v)
      ) {
        continue;
      }

      const boxB = other.getCollisionBox();
      const otherSpeed = other.isCrashed ? 0 : Math.max(0, other.speed);
      const dx = other.x - v.x;
      const dy = other.y - v.y;
      const otherFwd = dx * vCos + dy * vSin;

      // Quem já está na curva (BEZIER), parado, batido ou sinalizando à frente tem prioridade
      const mustYield =
        other.isCrashed ||
        otherSpeed < 0.5 ||
        (other.mode === "BEZIER" && v.mode !== "BEZIER") ||
        (other.blinker !== 0 && otherFwd > 1.0 && v.blinker === 0) ||
        v.id > other.id;

      if (!mustYield) continue;

      for (let t = step; t <= horizon; t += step) {
        const distanceA = Math.max(0, speed * t + 0.5 * accel * t * t);
        const poseA = predictPose(v, distanceA);
        const futureA = {
          ...boxA,
          x: poseA.x,
          y: poseA.y,
          angle: poseA.angle,
        };

        const distanceB = otherSpeed * t;
        const poseB = predictPose(other, distanceB);
        const futureB = {
          ...boxB,
          x: poseB.x,
          y: poseB.y,
          angle: poseB.angle,
        };

        const hit = this.testOBBCollision(futureA, futureB);
        if (hit) {
          if (t < earliestCollision) {
            earliestCollision = t;
            collisionVehicle = other;
          }
          break;
        }
      }
    }

    if (!collisionVehicle) return baseAccel;

    const safeTime = Math.max(0.25, earliestCollision - 0.18);
    const requiredBrake = Math.min(maxBrake, (2 * speed) / safeTime);
    return Math.min(baseAccel, -requiredBrake);
  }

  spawnNearPosition(worldX, worldY, typeFilter = null) {
    if (
      typeFilter === "bicicleta" &&
      this.config.bikeSegments.length > 0
    ) {
      const spec =
        this.bikeCatalog[
          Math.floor(Math.random() * this.bikeCatalog.length)
        ];
      const range = spec.physics.speedRange;
      const desiredSpeed =
        range[0] + Math.random() * (range[1] - range[0]);
      let best = null;
      let bestDist = Infinity;
      for (const seg of this.config.bikeSegments) {
        const dx = worldX - seg.nodeA.x;
        const dy = worldY - seg.nodeA.y;
        const proj = Math.max(
          seg.trimA + 6,
          Math.min(seg.length - seg.trimB - 6, dx * seg.ux + dy * seg.uy),
        );
        const px = seg.nodeA.x + seg.ux * proj;
        const py = seg.nodeA.y + seg.uy * proj;
        const dist = Math.hypot(worldX - px, worldY - py);
        if (dist < bestDist) {
          bestDist = dist;
          best = { seg, proj };
        }
      }
      if (best) {
        const bikeDir = Math.random() < 0.5 ? 1 : -1;
        const vehicle = new Vehicle(this.nextId++, spec, {
          mode: "BIKE",
          bikeSeg: best.seg,
          bikeDir,
          bikeT: best.proj,
          desiredSpeed,
        });
        this.stepBikeVehicle(vehicle, 0);
        this.addVehicle(vehicle);
        return vehicle;
      }
    }

    const candidates = typeFilter
      ? this.allSpecs.filter(
          (c) => c.typeKey === typeFilter || c.id === typeFilter,
        )
      : this.catalog;
    const pool = candidates.length ? candidates : this.catalog;
    const spec = pool[Math.floor(Math.random() * pool.length)];
    const range = spec.physics.speedRange;
    const desiredSpeed = range[0] + Math.random() * (range[1] - range[0]);

    const serviceTask = spec.isServiceVehicle
      ? {
          role: spec.isFireTruck ? "FIRE" : "TOW",
          targetId: null,
          phase: "RETURNING",
          routeSteps: [],
          stepIdx: 0,
          workTimer: 0,
          returningTimer: 0,
        }
      : null;

    let bestExp = null;
    let bestExpDist = Infinity;
    for (const seg of this.config.expSegments) {
      const dx = worldX - seg.nodeA.x;
      const dy = worldY - seg.nodeA.y;
      const proj = Math.max(
        seg.trimA + 10,
        Math.min(seg.length - seg.trimB - 10, dx * seg.ux + dy * seg.uy),
      );
      const px = seg.nodeA.x + seg.ux * proj;
      const py = seg.nodeA.y + seg.uy * proj;
      const dist = Math.hypot(worldX - px, worldY - py);
      if (dist < bestExpDist) {
        bestExpDist = dist;
        bestExp = { seg, proj, perp: dx * seg.nx + dy * seg.ny };
      }
    }

    const local = this.nav.toLocal(worldX, worldY);
    if (bestExp && bestExpDist < Math.abs(local.d) && bestExpDist < 80) {
      const expDir = bestExp.perp >= 0 ? 1 : -1;
      const lane = Math.floor(
        Math.random() * CONSTANTS.EXP_LANES_PER_DIR,
      );
      const vehicle = new Vehicle(this.nextId++, spec, {
        mode: "EXP",
        expSeg: bestExp.seg,
        expDir,
        lane,
        expT: bestExp.proj,
        desiredSpeed,
        serviceTask,
      });
      this.stepExpVehicle(vehicle, 0);
      this.addVehicle(vehicle);
      return vehicle;
    }

    const dir = this.nav.isHorizontal
      ? local.d >= 0
        ? 1
        : -1
      : local.d >= 0
        ? -1
        : 1;
    const lane = Math.min(
      2,
      Math.max(
        0,
        Math.floor(
          (Math.abs(local.d) - CONSTANTS.MEDIAN_WIDTH / 2) /
            CONSTANTS.LANE_WIDTH,
        ),
      ),
    );
    const d = this.nav.getMainLaneOffset(dir, lane);
    const s = local.s;

    const vehicle = new Vehicle(this.nextId++, spec, {
      mode: "MAIN",
      dir,
      lane,
      s,
      d,
      desiredSpeed,
      serviceTask,
    });
    this.stepMainVehicle(vehicle, 0);
    this.addVehicle(vehicle);
    return vehicle;
  }

  trySpawnVehicle(centerX, centerY, anywhereInRadius) {
    const spec =
      this.catalog[Math.floor(Math.random() * this.catalog.length)];
    const range = spec.physics.speedRange;
    const desiredSpeed = range[0] + Math.random() * (range[1] - range[0]);
    const localCenter = this.nav.toLocal(centerX, centerY);

    const nearbyExpSegs = [];
    for (const seg of this.config.expSegments) {
      if (seg.length - seg.trimA - seg.trimB < 60) continue;
      const dx = centerX - seg.nodeA.x;
      const dy = centerY - seg.nodeA.y;
      const proj = Math.max(
        seg.trimA + 15,
        Math.min(seg.length - seg.trimB - 15, dx * seg.ux + dy * seg.uy),
      );
      const px = seg.nodeA.x + seg.ux * proj;
      const py = seg.nodeA.y + seg.uy * proj;
      if (
        Math.hypot(centerX - px, centerY - py) <=
        CONSTANTS.ACTIVE_TRAFFIC_RADIUS * 0.92
      ) {
        nearbyExpSegs.push({ seg, proj });
      }
    }

    const nearMain =
      Math.abs(localCenter.d) <= CONSTANTS.ACTIVE_TRAFFIC_RADIUS * 0.92;
    const inters = this.config.getIntersections();
    const nearbyBranches = inters.filter(
      (b) =>
        Math.abs(localCenter.s - b.mainPos) <=
          CONSTANTS.ACTIVE_TRAFFIC_RADIUS * 0.92 &&
        (b.dir > 0 ? localCenter.d > -400 : localCenter.d < 400),
    );

    const nearbyAveSegs = [];
    const r = CONSTANTS.ACTIVE_TRAFFIC_RADIUS * 0.92;
    const candAveSegs = this.config.aveSegGrid.queryBox(
      localCenter.s - r,
      localCenter.s + r,
      localCenter.d - r,
      localCenter.d + r,
    );
    for (const seg of candAveSegs) {
      if (seg.hasDeadEnd || seg.cfg.isBusOnly) continue;
      if (seg.length - seg.trimA - seg.trimB < 40) continue;
      const dx = centerX - seg.nodeA.x;
      const dy = centerY - seg.nodeA.y;
      const proj = Math.max(
        seg.trimA + 10,
        Math.min(seg.length - seg.trimB - 10, dx * seg.ux + dy * seg.uy),
      );
      const px = seg.nodeA.x + seg.ux * proj;
      const py = seg.nodeA.y + seg.uy * proj;
      if (Math.hypot(centerX - px, centerY - py) <= r)
        nearbyAveSegs.push({ seg, proj });
    }

    let state = null;
    const roll = Math.random();

    if (nearbyExpSegs.length > 0 && (!nearMain || roll < 0.45)) {
      const pick =
        nearbyExpSegs[Math.floor(Math.random() * nearbyExpSegs.length)];
      const seg = pick.seg;
      const expDir = Math.random() < 0.5 ? 1 : -1;
      const lane = Math.floor(
        Math.random() * CONSTANTS.EXP_LANES_PER_DIR,
      );
      const minT = seg.trimA + 25;
      const maxT = seg.length - seg.trimB - 25;
      if (maxT <= minT) return;

      const span = Math.min(
        (maxT - minT) * 0.5,
        CONSTANTS.ACTIVE_TRAFFIC_RADIUS * 0.8,
      );
      const expT = anywhereInRadius
        ? Math.max(
            minT,
            Math.min(maxT, pick.proj + (Math.random() * 2 - 1) * span),
          )
        : Math.max(
            minT,
            Math.min(
              maxT,
              pick.proj - expDir * (span * (0.72 + Math.random() * 0.25)),
            ),
          );

      const lat = this.nav.getExpLaneOffset(expDir, lane);
      const worldSpawn = this.nav.getExpSegmentWorldPos(seg, expT, lat);
      if (
        Math.hypot(worldSpawn.x - centerX, worldSpawn.y - centerY) >
        CONSTANTS.DESPAWN_RADIUS * 0.9
      )
        return;
      for (const other of this.vehicles) {
        if (
          Math.hypot(other.x - worldSpawn.x, other.y - worldSpawn.y) < 34
        )
          return;
      }
      state = {
        mode: "EXP",
        expSeg: seg,
        expDir,
        lane,
        expT,
        desiredSpeed,
      };
    } else if (nearbyAveSegs.length > 0 && (!nearMain || roll < 0.72)) {
      const pick =
        nearbyAveSegs[Math.floor(Math.random() * nearbyAveSegs.length)];
      const seg = pick.seg;
      const aveDir = seg.cfg.oneWay ? 1 : Math.random() < 0.5 ? 1 : -1;
      const lane = Math.floor(Math.random() * seg.cfg.lanesPerDir);
      const minT = seg.trimA + 15;
      const maxT = seg.length - seg.trimB - 15;
      if (maxT <= minT) return;

      const span = Math.min(
        (maxT - minT) * 0.5,
        CONSTANTS.ACTIVE_TRAFFIC_RADIUS * 0.75,
      );
      const aveT = anywhereInRadius
        ? Math.max(
            minT,
            Math.min(maxT, pick.proj + (Math.random() * 2 - 1) * span),
          )
        : Math.max(
            minT,
            Math.min(
              maxT,
              pick.proj - aveDir * (span * (0.72 + Math.random() * 0.25)),
            ),
          );
      const lat = this.nav.getAveLaneOffset(seg.cfg, aveDir, lane);
      const worldSpawn = this.nav.getAveSegmentWorldPos(seg, aveT, lat);
      if (
        Math.hypot(worldSpawn.x - centerX, worldSpawn.y - centerY) >
        CONSTANTS.DESPAWN_RADIUS * 0.9
      )
        return;
      for (const other of this.vehicles) {
        if (
          Math.hypot(other.x - worldSpawn.x, other.y - worldSpawn.y) < 30
        )
          return;
      }
      state = {
        mode: "AVE",
        aveSeg: seg,
        aveDir,
        lane,
        aveT,
        desiredSpeed,
      };
    } else if (nearbyBranches.length > 0 && (!nearMain || roll < 0.65)) {
      const branch =
        nearbyBranches[Math.floor(Math.random() * nearbyBranches.length)];
      const flowType = Math.random() < 0.55 ? -1 : 1;
      const lane = Math.floor(Math.random() * branch.lanesPerDir);
      const s = this.nav.getBranchLaneOffset(branch, flowType, lane);
      const minEdge = this.config.mainHalfRoadway + 35;
      const dCenterAbs = Math.max(minEdge + 80, Math.abs(localCenter.d));
      const dOffset = anywhereInRadius
        ? Math.max(
            minEdge + 25,
            dCenterAbs + (Math.random() * 2 - 1) * 320,
          )
        : Math.max(
            minEdge + 25,
            dCenterAbs - flowType * (240 + Math.random() * 180),
          );
      const d = branch.dir * dOffset;
      const worldPt = this.nav.toWorld(s, d);
      if (
        Math.hypot(worldPt.x - centerX, worldPt.y - centerY) >
        CONSTANTS.DESPAWN_RADIUS * 0.9
      )
        return;
      for (const other of this.vehicles) {
        if (Math.hypot(other.x - worldPt.x, other.y - worldPt.y) < 34)
          return;
      }
      state = {
        mode: "BRANCH",
        branch,
        flowType,
        lane,
        s,
        d,
        desiredSpeed,
      };
    } else if (nearMain) {
      const dir = Math.random() < 0.5 ? 1 : -1;
      const lane = Math.floor(
        Math.random() * this.config.mainLanesPerDir,
      );
      const d = this.nav.getMainLaneOffset(dir, lane);
      const span = CONSTANTS.ACTIVE_TRAFFIC_RADIUS * 0.9;
      const s = anywhereInRadius
        ? localCenter.s + (Math.random() * 2 - 1) * span
        : localCenter.s - dir * (span * (0.78 + Math.random() * 0.2));
      const worldSpawn = this.nav.toWorld(s, d);
      for (const other of this.vehicles) {
        if (
          Math.hypot(other.x - worldSpawn.x, other.y - worldSpawn.y) < 34
        )
          return;
      }
      state = { mode: "MAIN", dir, lane, s, d, desiredSpeed };
    } else {
      return;
    }

    const vehicle = new Vehicle(this.nextId++, spec, state);
    if (vehicle.mode === "MAIN") this.stepMainVehicle(vehicle, 0);
    else if (vehicle.mode === "BRANCH")
      this.stepBranchVehicle(vehicle, 0);
    else if (vehicle.mode === "AVE") this.stepAveVehicle(vehicle, 0);
    else this.stepExpVehicle(vehicle, 0);
    this.addVehicle(vehicle);
  }
}

