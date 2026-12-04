import { DynamicSpatialGrid } from "../core/math_utils.js";
import { NPC_CONFIG } from "../core/world_defs.js";

export class PedestrianNeuralBrain {
  constructor(weights = NPC_CONFIG.NEURAL_WEIGHTS) {
    this.weights = weights;
    this._nearVehs = [];
  }

  senseCrosswalkTraffic(edge, entryNode, vehicleGrid, vehiclesFallback) {
    const checkDist = NPC_CONFIG.VEHICLE_CHECK_DIST;
    const midX = (edge.nodeA.x + edge.nodeB.x) * 0.5;
    const midY = (edge.nodeA.y + edge.nodeB.y) * 0.5;

    const list = vehicleGrid
      ? vehicleGrid.queryRadius(
          midX,
          midY,
          checkDist + 28,
          this._nearVehs,
        )
      : vehiclesFallback;

    if (!list || list.length === 0) {
      return { minDist: Infinity, minTtc: Infinity, threat: -0.9 };
    }

    let minDist = Infinity;
    let minTtc = Infinity;
    const maxSq = (checkDist + 30) * (checkDist + 30);

    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      const dx = midX - v.x;
      const dy = midY - v.y;
      const distSq = dx * dx + dy * dy;
      if (distSq > maxSq) continue;

      const cosA = Math.cos(v.angle);
      const sinA = Math.sin(v.angle);
      const forward = dx * cosA + dy * sinA;
      const lateral = Math.abs(-dx * sinA + dy * cosA);

      if (forward >= -4 && lateral <= edge.length * 0.55 + v.width) {
        const gap = Math.max(0.5, forward - v.length * 0.5);
        if (gap < minDist) minDist = gap;
        if (v.speed > 0.5) {
          const ttc = gap / v.speed;
          if (ttc < minTtc) minTtc = ttc;
        }
      }
    }

    const dangerous = minDist < checkDist || minTtc < 3.4;
    const threat = dangerous
      ? Math.min(
          1.0,
          0.35 + (1 - Math.min(minDist, checkDist) / checkDist) * 0.65,
        )
      : -0.85;

    return { minDist, minTtc, threat };
  }

  evaluateCrosswalkDecision(
    npc,
    edge,
    entryNode,
    vehicleGrid,
    vehiclesFallback,
  ) {
    const isRecognizedCrosswalk =
      edge && edge.kind === NPC_CONFIG.SAFE_ZONES.CROSSWALK;
    if (!isRecognizedCrosswalk) {
      return { shouldCross: false, score: -3.0, threat: 1.0 };
    }

    if (edge.cwMeta && edge.cwMeta.conn) {
      const sigNode =
        edge.cwMeta.conn.segDirFromNode === 1
          ? edge.cwMeta.conn.seg.nodeA
          : edge.cwMeta.conn.seg.nodeB;
      if (sigNode && sigNode.signalController) {
        const pedSig =
          sigNode.signalController.getPedestrianLightForCrosswalk(
            edge.cwMeta,
          );
        if (pedSig === "RED") {
          return { shouldCross: false, score: -2.0, threat: 0.85 };
        }
      }
    }

    const traffic = this.senseCrosswalkTraffic(
      edge,
      entryNode,
      vehicleGrid,
      vehiclesFallback,
    );
    const checkDist = NPC_CONFIG.VEHICLE_CHECK_DIST;

    const x0 = 1.0;
    const x1 = 0.85;
    const x2 = traffic.threat > 0 ? -0.9 : 1.0;
    const x3 =
      traffic.minTtc < 3.4
        ? -1.0
        : Math.min(
            1.0,
            Math.min(traffic.minDist, checkDist * 2) / checkDist - 0.5,
          );
    const x4 = traffic.threat;
    const x5 = Math.min(1.0, 0.35 + npc.waitTimer * 0.08);

    const inputs = [x0, x1, x2, x3, x4, x5];
    let score = 0;

    for (let i = 0; i < this.weights.hidden.length; i++) {
      let sum = 0;
      const row = this.weights.hidden[i];
      for (let j = 0; j < inputs.length; j++) {
        sum += row[j] * inputs[j];
      }
      score += this.weights.output[i] * Math.tanh(sum);
    }

    return {
      shouldCross:
        score >= this.weights.crosswalkThreshold && traffic.threat < 0.15,
      score,
      threat: traffic.threat,
    };
  }

  chooseNextEdge(npc, node, pedNet, vehicleGrid, vehiclesFallback) {
    const candidates = node.edges;
    if (!candidates || candidates.length === 0) return null;

    let bestChoice = null;
    let bestScore = -Infinity;

    const toGoalX = npc.goalX - node.x;
    const toGoalY = npc.goalY - node.y;
    const goalLen = Math.hypot(toGoalX, toGoalY) || 1;
    const gx = toGoalX / goalLen;
    const gy = toGoalY / goalLen;

    for (let i = 0; i < candidates.length; i++) {
      const opt = candidates[i];
      const { edge, other, dir } = opt;
      const ex = edge.ux * dir;
      const ey = edge.uy * dir;

      let score = (ex * gx + ey * gy) * 1.4;

      if (other === npc.prevNode && candidates.length > 1) {
        score -= 2.2;
      }

      if (edge.isDeadEnd && dir === edge.deadEndDir) {
        const distGoalHere = Math.hypot(
          npc.goalX - other.x,
          npc.goalY - other.y,
        );
        const hasGoalInside = distGoalHere < edge.length + 25;
        if (!hasGoalInside && !npc.allowOptionalDeadEnds) {
          score -= 4.5;
        }
      }

      if (edge.kind === NPC_CONFIG.SAFE_ZONES.CROSSWALK) {
        const cwEval = this.evaluateCrosswalkDecision(
          npc,
          edge,
          node,
          vehicleGrid,
          vehiclesFallback,
        );
        score += cwEval.shouldCross ? 0.35 : -0.45;
      } else if (edge.kind === NPC_CONFIG.SAFE_ZONES.MEDIAN_SIDEWALK) {
        score += 0.25;
      } else {
        score += 0.3;
      }

      score += (Math.random() - 0.5) * 0.22;

      if (score > bestScore) {
        bestScore = score;
        bestChoice = opt;
      }
    }

    return bestChoice;
  }
}

export class NPC {
  constructor(id, startEdge, startDir, distAlongEdge) {
    this.id = id;
    this.color =
      NPC_CONFIG.COLORS[
        Math.floor(Math.random() * NPC_CONFIG.COLORS.length)
      ];
    this.baseSpeed =
      NPC_CONFIG.WALK_SPEED_RANGE[0] +
      Math.random() *
        (NPC_CONFIG.WALK_SPEED_RANGE[1] - NPC_CONFIG.WALK_SPEED_RANGE[0]);

    this.currentEdge = startEdge;
    this.edgeDir = startDir;
    this.edgeDist = distAlongEdge;
    this.fromNode = startDir === 1 ? startEdge.nodeA : startEdge.nodeB;
    this.toNode = startDir === 1 ? startEdge.nodeB : startEdge.nodeA;
    this.prevNode = null;

    const maxLat = Math.max(
      0.2,
      startEdge.halfWidth - NPC_CONFIG.SIDEWALK_LATERAL_PAD,
    );
    this.lateralBias = (Math.random() * 2 - 1) * maxLat;

    const startPos = this.computeTargetOnEdge(
      this.edgeDist,
      this.lateralBias,
    );
    this.x = startPos.x;
    this.y = startPos.y;
    this.prevX = this.x;
    this.prevY = this.y;
    this._savedX = 0;
    this._savedY = 0;
    this.vx = 0;
    this.vy = 0;
    this.angle = Math.atan2(
      startEdge.uy * startDir,
      startEdge.ux * startDir,
    );

    this.state = "WALK_SIDEWALK";
    this.activeZone = startEdge.zone;
    this.safeZoneType = startEdge.kind;
    this.waitTimer = 0;
    this.lastNeuralScore = 0;
    this.goalX = this.x + (Math.random() * 2 - 1) * 400;
    this.goalY = this.y + (Math.random() * 2 - 1) * 400;
  }

  syncPrevPose() {
    this.prevX = this.x;
    this.prevY = this.y;
  }

  computeTargetOnEdge(distFromStart, latOffset) {
    const e = this.currentEdge;
    const clampedD = Math.max(0, Math.min(e.length, distFromStart));
    const realDist = this.edgeDir === 1 ? clampedD : e.length - clampedD;
    const maxLat = Math.max(0.08, e.halfWidth * 0.72);
    const lat = Math.max(-maxLat, Math.min(maxLat, latOffset));
    return {
      x: e.nodeA.x + e.ux * realDist + e.nx * lat,
      y: e.nodeA.y + e.uy * realDist + e.ny * lat,
    };
  }

  pickNewMacroGoal(pedNet) {
    if (pedNet.nodes.length === 0) return;
    for (let i = 0; i < 8; i++) {
      const cand =
        pedNet.nodes[Math.floor(Math.random() * pedNet.nodes.length)];
      if (cand.isDeadEnd) continue;
      const d = Math.hypot(cand.x - this.x, cand.y - this.y);
      if (d >= 80 && d <= NPC_CONFIG.ACTIVE_SIM_RADIUS * 1.1) {
        this.goalX = cand.x;
        this.goalY = cand.y;
        return;
      }
    }
  }

  update(
    dt,
    pedNet,
    brain,
    vehicleGrid,
    vehiclesFallback,
    npcGrid,
    nearBuf,
  ) {
    if (!this.currentEdge) return;

    if (this.state === "WAIT_CROSSWALK") {
      this.waitTimer += dt;
      const decision = brain.evaluateCrosswalkDecision(
        this,
        this.currentEdge,
        this.fromNode,
        vehicleGrid,
        vehiclesFallback,
      );
      this.lastNeuralScore = decision.score;
      if (decision.shouldCross) {
        this.state = "CROSS_ROAD";
        this.waitTimer = 0;
      } else {
        this.vx = 0;
        this.vy = 0;
        return;
      }
    }

    const speedMult =
      this.state === "CROSS_ROAD" ? NPC_CONFIG.CROSS_SPEED_MULT : 1.0;
    const moveSpeed = this.baseSpeed * speedMult;

    this.edgeDist += moveSpeed * dt;
    const lookAhead = Math.min(
      this.currentEdge.length,
      this.edgeDist + 1.5,
    );
    const latTarget =
      this.state === "CROSS_ROAD"
        ? this.lateralBias * 0.35
        : this.lateralBias;
    const waypoint = this.computeTargetOnEdge(lookAhead, latTarget);

    let dirX = waypoint.x - this.x;
    let dirY = waypoint.y - this.y;
    const distWp = Math.hypot(dirX, dirY) || 1;
    dirX /= distWp;
    dirY /= distWp;

    let avoidX = 0;
    let avoidY = 0;
    const avR = NPC_CONFIG.AVOIDANCE_RADIUS;
    const nearNpcs = npcGrid.queryRadius(
      this.x,
      this.y,
      avR + 0.5,
      nearBuf,
    );

    for (let i = 0; i < nearNpcs.length; i++) {
      const other = nearNpcs[i];
      if (other.id === this.id) continue;
      const dx = this.x - other.x;
      const dy = this.y - other.y;
      const dSq = dx * dx + dy * dy;
      if (dSq > 0.0001 && dSq < avR * avR) {
        const d = Math.sqrt(dSq);
        const strength = ((avR - d) / avR) * 1.25;
        avoidX += (dx / d) * strength;
        avoidY += (dy / d) * strength;
      }
    }

    let vx = (dirX + avoidX * 0.65) * moveSpeed;
    let vy = (dirY + avoidY * 0.65) * moveSpeed;
    const vMag = Math.hypot(vx, vy);
    if (vMag > moveSpeed * 1.15) {
      vx = (vx / vMag) * moveSpeed;
      vy = (vy / vMag) * moveSpeed;
    }

    const rawX = this.x + vx * dt;
    const rawY = this.y + vy * dt;

    const clamped = pedNet.clampToSafeZone(rawX, rawY, this.activeZone);
    this.vx = (clamped.x - this.x) / Math.max(dt, 1e-4);
    this.vy = (clamped.y - this.y) / Math.max(dt, 1e-4);
    this.x = clamped.x;
    this.y = clamped.y;

    if (Math.hypot(this.vx, this.vy) > 0.1) {
      this.angle = Math.atan2(this.vy, this.vx);
    }

    if (this.edgeDist >= this.currentEdge.length - 0.35) {
      this.prevNode = this.fromNode;
      const arrivedNode = this.toNode;
      if (
        Math.hypot(
          this.goalX - arrivedNode.x,
          this.goalY - arrivedNode.y,
        ) < 35
      ) {
        this.pickNewMacroGoal(pedNet);
      }

      const nextOpt = brain.chooseNextEdge(
        this,
        arrivedNode,
        pedNet,
        vehicleGrid,
        vehiclesFallback,
      );
      if (nextOpt) {
        this.currentEdge = nextOpt.edge;
        this.edgeDir = nextOpt.dir;
        this.edgeDist = 0;
        this.fromNode = arrivedNode;
        this.toNode = nextOpt.other;
        this.activeZone = nextOpt.edge.zone;
        this.safeZoneType = nextOpt.edge.kind;

        const maxLat = Math.max(
          0.2,
          nextOpt.edge.halfWidth - NPC_CONFIG.SIDEWALK_LATERAL_PAD,
        );
        this.lateralBias = Math.max(
          -maxLat,
          Math.min(maxLat, this.lateralBias),
        );

        if (nextOpt.edge.kind === NPC_CONFIG.SAFE_ZONES.CROSSWALK) {
          const cwEval = brain.evaluateCrosswalkDecision(
            this,
            nextOpt.edge,
            arrivedNode,
            vehicleGrid,
            vehiclesFallback,
          );
          this.lastNeuralScore = cwEval.score;
          this.state = cwEval.shouldCross
            ? "CROSS_ROAD"
            : "WAIT_CROSSWALK";
          this.waitTimer = 0;
        } else {
          this.state = "WALK_SIDEWALK";
          this.waitTimer = 0;
        }
      } else {
        this.edgeDir = -this.edgeDir;
        this.edgeDist = 0;
        const tmp = this.fromNode;
        this.fromNode = this.toNode;
        this.toNode = tmp;
        this.state = "WALK_SIDEWALK";
      }
    }
  }
}

export class PedestrianAI {
  constructor(pedNetwork) {
    this.pedNet = pedNetwork;
    this.brain = new PedestrianNeuralBrain();
    this.npcs = [];
    this.nextId = 1;
    this.spawnTimer = 0;
    this.npcGrid = new DynamicSpatialGrid(12);
    this._nearNpcs = [];
  }

  reset() {
    this.npcs = [];
    this.nextId = 1;
    this.spawnTimer = 0;
    this.npcGrid.clear();
  }

  populateInitial(centerX, centerY) {
    const initialTarget = Math.min(48, NPC_CONFIG.MAX_NPCS);
    const localEdges = this.pedNet.getSidewalkEdgesNear(
      centerX,
      centerY,
      NPC_CONFIG.ACTIVE_SIM_RADIUS,
    );
    if (localEdges.length === 0) return;

    for (let i = 0; i < initialTarget; i++) {
      this.trySpawnOnEdges(localEdges, centerX, centerY);
    }
  }

  trySpawnOnEdges(candidateEdges, centerX, centerY) {
    if (
      candidateEdges.length === 0 ||
      this.npcs.length >= NPC_CONFIG.MAX_NPCS
    ) {
      return;
    }
    const edge =
      candidateEdges[Math.floor(Math.random() * candidateEdges.length)];
    const dir = Math.random() < 0.5 ? 1 : -1;
    const dist = Math.random() * edge.length;
    const npc = new NPC(this.nextId++, edge, dir, dist);
    if (
      Math.hypot(npc.x - centerX, npc.y - centerY) <=
      NPC_CONFIG.ACTIVE_SIM_RADIUS
    ) {
      npc.pickNewMacroGoal(this.pedNet);
      npc.syncPrevPose();
      this.npcs.push(npc);
    }
  }

  update(
    dt,
    cameraX,
    cameraY,
    vehicles,
    vehicleGrid = null,
    syncPrev = true,
  ) {
    if (dt <= 0) return;

    if (syncPrev) {
      for (let i = 0; i < this.npcs.length; i++) {
        this.npcs[i].syncPrevPose();
      }
    }

    const despawnSq =
      NPC_CONFIG.DESPAWN_RADIUS * NPC_CONFIG.DESPAWN_RADIUS;
    for (let i = this.npcs.length - 1; i >= 0; i--) {
      const n = this.npcs[i];
      const dx = n.x - cameraX;
      const dy = n.y - cameraY;
      if (dx * dx + dy * dy > despawnSq) {
        this.npcs.splice(i, 1);
      }
    }

    this.spawnTimer += dt;
    if (
      this.spawnTimer >= 0.25 &&
      this.npcs.length < NPC_CONFIG.MAX_NPCS
    ) {
      this.spawnTimer = 0;
      const localEdges = this.pedNet.getSidewalkEdgesNear(
        cameraX,
        cameraY,
        NPC_CONFIG.ACTIVE_SIM_RADIUS,
      );
      this.trySpawnOnEdges(localEdges, cameraX, cameraY);
      this.trySpawnOnEdges(localEdges, cameraX, cameraY);
    }

    this.npcGrid.clear();
    for (let i = 0; i < this.npcs.length; i++) {
      this.npcGrid.insert(this.npcs[i].x, this.npcs[i].y, this.npcs[i]);
    }

    for (let i = 0; i < this.npcs.length; i++) {
      this.npcs[i].update(
        dt,
        this.pedNet,
        this.brain,
        vehicleGrid,
        vehicles,
        this.npcGrid,
        this._nearNpcs,
      );
    }
  }
}
