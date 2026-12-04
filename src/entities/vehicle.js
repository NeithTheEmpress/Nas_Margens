export class Vehicle {
  constructor(id, spec, state) {
    this.id = id;
    this.spec = spec;
    this.specId = spec.id;
    this.modelName = spec.modelName;
    this.typeKey = spec.typeKey;
    this.category = spec.category;

    this.length = spec.length;
    this.width = spec.width;
    this.bodyH = spec.bodyH;
    this.cabinH = spec.cabinH || 0;

    this.physics = { ...spec.physics };
    this.massKg = spec.physics.massKg;
    this.collider = { ...spec.collider };

    this.isHeavy = !!spec.isHeavy;
    this.isBus = !!spec.isBus;
    this.isInterbairroBus = !!spec.isInterbairroBus;
    this.isCoachBus = !!spec.isCoachBus;
    this.isBicycle = !!spec.isBicycle;
    this.isMoto = !!spec.isMoto;
    this.isFireTruck = !!spec.isFireTruck;
    this.isTowTruck = !!spec.isTowTruck;
    this.isServiceVehicle = !!spec.isServiceVehicle;

    this.durability =
      this.isHeavy || this.isBus
        ? 2.6
        : this.massKg >= 1900
          ? 1.55
          : this.isMoto
            ? 0.9
            : this.isBicycle
              ? 0.75
              : 1.25;

    const pickedColors = spec.colorControl.pick();
    this.color = state.color || pickedColors.body;
    this.cabinColor = state.cabinColor || pickedColors.cabin;
    this.roofColor = state.roofColor || pickedColors.roof || this.color;
    this.trimColor = pickedColors.trim || "#1e293b";

    const range = spec.physics.speedRange || [20, 26];
    this.baseDesiredSpeed =
      state.desiredSpeed ??
      spec.physics.desiredSpeed ??
      range[0] + Math.random() * (range[1] - range[0]);
    this.desiredSpeed = this.baseDesiredSpeed;

    this.mode = state.mode;
    this.aiState = "CRUISING";
    this.dir = state.dir || 1;
    this.lane = state.lane || 0;
    this.targetLane = this.lane;
    this.laneLerp = 1.0;
    this.fromLaneOffset = 0;
    this.laneChangePrep = 0;
    this.laneChangeLen = 36;
    this.branch = state.branch || null;
    this.flowType = state.flowType || 1;

    this.expSeg = state.expSeg || null;
    this.expDir = state.expDir || 1;
    this.expT = state.expT || 0;

    this.s = state.s || 0;
    this.d = state.d || 0;
    this.x = 0;
    this.y = 0;
    this.angle = 0;

    this.prevX = 0;
    this.prevY = 0;
    this.prevAngle = 0;
    this._savedX = 0;
    this._savedY = 0;
    this._savedAngle = 0;

    this.speed = this.desiredSpeed * 0.88;
    this.accel = 0;
    this.braking = false;
    this.blinker = 0;
    this.blinkerTimer = 0;
    this.sirenTimer = Math.random() * 4;

    this.wheelSpin = 0;
    this.pitch = 0;
    this.pitchVel = 0;
    this.roll = 0;
    this.rollVel = 0;
    this.heave = 0;
    this.heaveVel = 0;
    this.prevAngleForPhysics = 0;
    this.brakeGlow = 0;

    this.impactVx = 0;
    this.impactVy = 0;
    this.impactAngularVel = 0;
    this.crashOffsetX = 0;
    this.crashOffsetY = 0;
    this.crashAngleOffset = 0;
    this.skidCooldown = 0;
    this.hitGraceMap = new Map();

    this.maxIntegrity = 100;
    this.integrity = 100;
    this.isCrashed = false;
    this.isOnFire = false;
    this.fireIntensity = 0;
    this.fireTimer = 0;
    this.crashTimer = 0;
    this.crashedAge = 0;
    this.smokeTimer = 0;
    this.damageZones = { front: 0, rear: 0, left: 0, right: 0 };
    this.brokenLights = {
      headLeft: false,
      headRight: false,
      tailLeft: false,
      tailRight: false,
    };
    this.scratches = [];

    // Resgate / Guincho / Bombeiros
    this.rescueState = null; // null | "NEEDS_FIRE_AND_TOW" | "NEEDS_TOW" | "BEING_TOWED"
    this.assignedFireTruckId = null;
    this.assignedTowTruckId = null;
    this.isMountedOnTowTruck = false;
    this.towHeightOffset = 0.68;
    this._drawFromTowTruck = false;
    this.towedVehicle = null;
    this.towedOnFlatbed = false;
    this.serviceTask = state.serviceTask || null;

    this.leaderId = null;
    this.leaderGap = null;
    this.safeDistSStar = spec.physics.minJamDist || 4.2;
    this.yieldWaitTimer = 0;
    this.blockedByCrashedTimer = 0;

    this.blinkerActiveTime = 0;
    this.offNodeRecovery = false;
    this.maneuverState = null;
    this.maneuverTimer = 0;
    this.maneuverSide = 1;
    this.maneuverObstacleId = null;
    this.maneuverCooldown = 0;
    this.stuckAgainstId = null;
    this.stuckTimer = 0;

    this.bezier = null;
    this.bezierDist = 0;
    this.postBezierState = null;
    this.plannedTurn = null;
    this.decisionCooldown = 0;
    this.visitedDecisions = new Set();
    this.aveSeg = state.aveSeg || null;
    this.aveDir = state.aveDir || 1;
    this.aveT = state.aveT || 0;

    this.bikeSeg = state.bikeSeg || null;
    this.bikeDir = state.bikeDir || 1;
    this.bikeT = state.bikeT || 0;
    this.busRoute = state.busRoute || null;
    this.busDistance = state.busDistance || 0;
    this.busDirection = state.busDirection || 1;
    this.busPlan = state.busPlan || null;
    this.patioStepIdx = 0;
    this.patioDist = 0;
    this.patioBayDist = 0;
    this.patioStopTimer = 0;
    this.patioServed = false;
  }

  syncPrevPose() {
    this.prevX = this.x;
    this.prevY = this.y;
    this.prevAngle = this.angle;
  }

  repair() {
    this.integrity = this.maxIntegrity;
    this.isCrashed = false;
    this.isOnFire = false;
    this.fireIntensity = 0;
    this.rescueState = null;
    this.assignedFireTruckId = null;
    this.assignedTowTruckId = null;
    this.isMountedOnTowTruck = false;
    this.crashTimer = 0;
    this.crashedAge = 0;
    this.desiredSpeed = this.baseDesiredSpeed;
    this.impactVx = 0;
    this.impactVy = 0;
    this.impactAngularVel = 0;
    this.crashOffsetX = 0;
    this.crashOffsetY = 0;
    this.crashAngleOffset = 0;
    this.offNodeRecovery = false;
    this.maneuverState = null;
    this.maneuverTimer = 0;
    this.maneuverObstacleId = null;
    this.maneuverCooldown = 0;
    this.stuckAgainstId = null;
    this.stuckTimer = 0;
    this.yieldWaitTimer = 0;
    this.blockedByCrashedTimer = 0;
    this.damageZones = { front: 0, rear: 0, left: 0, right: 0 };
    this.brokenLights = {
      headLeft: false,
      headRight: false,
      tailLeft: false,
      tailRight: false,
    };
    this.scratches = [];
  }

  markVisitedDecision(key) {
    this.visitedDecisions.add(key);
    if (this.visitedDecisions.size > 16) {
      const oldest = this.visitedDecisions.values().next().value;
      this.visitedDecisions.delete(oldest);
    }
  }

  setColor(bodyColor, cabinColor = null, roofColor = null) {
    this.spec.colorControl.apply(this, bodyColor, cabinColor, roofColor);
  }

  getCollisionBox() {
    return {
      x: this.x + (this.collider.offsetX || 0),
      y: this.y + (this.collider.offsetY || 0),
      angle: this.angle,
      halfLength: this.collider.halfLength,
      halfWidth: this.collider.halfWidth,
      height: this.collider.height,
    };
  }

  update(dt, trafficAI) {
    if (this.spec && typeof this.spec.update === "function") {
      this.spec.update(this, dt, trafficAI);
    }
  }

  getSegmentLabel() {
    if (this.isServiceVehicle && this.serviceTask) {
      const role = this.isFireTruck ? "BOMBEIROS" : "GUINCHO";
      return `${role} (${this.serviceTask.phase})`;
    }
    if (this.isCrashed) {
      const st = this.isOnFire
        ? "EM CHAMAS"
        : this.rescueState === "BEING_TOWED"
          ? "SENDO GUINCHADO"
          : "AGUARD. GUINCHO";
      return `BATIDO • ${st} (${Math.round(this.integrity)}%)`;
    }
    if (this.mode === "TERMINAL_PATIO") {
      return `TERMINAL (Baia ${this.patioStopTimer > 0 ? "EMBARQUE" : `Passo ${this.patioStepIdx + 1}/13`})`;
    }
    if (this.busPlan && this.busPlan.kind === "COACH") {
      return `RODOVIÁRIO (${this.busPlan.coachPhase}) • ${this.mode}`;
    }
    if (this.mode === "BEZIER" && this.bezier) {
      return `${this.bezier.id} (${Math.round((this.bezierDist / this.bezier.length) * 100)}%)`;
    }
    if (this.mode === "EXP" && this.expSeg) {
      return `${this.expSeg.expId}_${this.expSeg.id}_L${this.lane}`;
    }
    if (this.mode === "BRANCH" && this.branch) {
      return `${this.branch.type}_F${this.flowType > 0 ? "OUT" : "IN"}_L${this.lane}`;
    }
    if (this.mode === "AVE" && this.aveSeg) {
      return `${this.aveSeg.aveId}_${this.aveSeg.id}_L${this.lane}`;
    }
    if (this.mode === "BIKE" && this.bikeSeg) {
      return `BIKE_${this.bikeSeg.id}_D${this.bikeDir > 0 ? "POS" : "NEG"}`;
    }
    return `MAIN_D${this.dir > 0 ? "POS" : "NEG"}_L${this.lane}`;
  }
}
