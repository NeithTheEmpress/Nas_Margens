import { GeoUtils } from "../core/math_utils.js";
import { ACOUSTIC_ENVIRONMENTS } from "../core/world_defs.js";

export class WorldAudioDirector {
  constructor(audioEngine, logger = null) {
    this.audio = audioEngine;
    this.logger = logger;

    this.worldConfig = null;
    this.chunkManager = null;
    this.navNetwork = null;
    this.pedNetwork = null;
    this.trafficAI = null;
    this.environment = null;

    this.manualEnvOverride = null;
    this.activeEnvId = "EXTERIOR_URBAN";
    this._envCheckTimer = 0;

    this.vehicleVoices = new Map();
    this.substationVoices = new Map();
    this.ambienceVoice = null;

    this._footstepCooldownTimer = 0;
    this._poolTimer = 0;

    this.MAX_ENGINE_VOICES = 10;
    this.MAX_SUBSTATION_VOICES = 2;
    this.ENGINE_AUDIBLE_RADIUS = 230;
    this.SUBSTATION_AUDIBLE_RADIUS = 175;

    this.audio.occlusionProvider = (lx, ly, sx, sy, worldConfig) =>
      this.computeBuildingOcclusion(lx, ly, sx, sy, worldConfig);
  }

  attachWorld(
    worldConfig,
    chunkManager,
    navNetwork,
    pedNetwork,
    trafficAI,
    environment,
  ) {
    this.reset();
    this.worldConfig = worldConfig;
    this.chunkManager = chunkManager;
    this.navNetwork = navNetwork;
    this.pedNetwork = pedNetwork;
    this.trafficAI = trafficAI;
    this.environment = environment;
  }

  reset() {
    for (const entry of this.vehicleVoices.values()) {
      entry.voice.stop(0.15);
    }
    this.vehicleVoices.clear();

    for (const v of this.substationVoices.values()) {
      v.stop(0.2);
    }
    this.substationVoices.clear();

    if (this.ambienceVoice) {
      this.ambienceVoice.stop(0.25);
      this.ambienceVoice = null;
    }
    this._footstepCooldownTimer = 0;
  }

  segmentIntersectsRect(s0, d0, s1, d1, rs, rd, rw, rh) {
    const minS = rs,
      maxS = rs + rw;
    const minD = rd,
      maxD = rd + rh;
    let t0 = 0,
      t1 = 1;
    const ds = s1 - s0;
    const dd = d1 - d0;
    const checks = [
      [-ds, s0 - minS],
      [ds, maxS - s0],
      [-dd, d0 - minD],
      [dd, maxD - d0],
    ];
    for (let i = 0; i < 4; i++) {
      const p = checks[i][0];
      const q = checks[i][1];
      if (Math.abs(p) < 1e-8) {
        if (q < 0) return false;
      } else {
        const r = q / p;
        if (p < 0) {
          if (r > t1) return false;
          if (r > t0) t0 = r;
        } else {
          if (r < t0) return false;
          if (r < t1) t1 = r;
        }
      }
    }
    return t0 <= t1;
  }

  pointInRect(s, d, rs, rd, rw, rh) {
    return s >= rs && s <= rs + rw && d >= rd && d <= rd + rh;
  }

  computeBuildingOcclusion(lx, ly, sx, sy, worldConfig) {
    const cfg = worldConfig || this.worldConfig;
    if (!cfg || !cfg.blockGrid) return 0;

    const distSq = (sx - lx) ** 2 + (sy - ly) ** 2;
    if (distSq < 9) return 0;

    const isH = cfg.mainOrientation === "H";
    const ls = isH ? lx : ly;
    const ld = isH ? ly : lx;
    const ss = isH ? sx : sy;
    const sd = isH ? sy : sx;

    const minS = Math.min(ls, ss) - 2;
    const maxS = Math.max(ls, ss) + 2;
    const minD = Math.min(ld, sd) - 2;
    const maxD = Math.max(ld, sd) + 2;

    let blockedCount = 0;
    const blocks = cfg.blockGrid.queryBox(minS, maxS, minD, maxD);

    for (let i = 0; i < blocks.length; i++) {
      const blk = blocks[i];
      if (!blk.buildings || blk.buildings.length === 0) continue;
      if (
        blk.sMax < minS ||
        blk.sMin > maxS ||
        blk.dMax < minD ||
        blk.dMin > maxD
      ) {
        continue;
      }
      for (let j = 0; j < blk.buildings.length; j++) {
        const bd = blk.buildings[j];
        const lInside = this.pointInRect(ls, ld, bd.s, bd.d, bd.w, bd.h);
        const sInside = this.pointInRect(ss, sd, bd.s, bd.d, bd.w, bd.h);
        if (lInside && sInside) continue;

        if (
          this.segmentIntersectsRect(
            ls,
            ld,
            ss,
            sd,
            bd.s,
            bd.d,
            bd.w,
            bd.h,
          )
        ) {
          blockedCount++;
          if (blockedCount >= 2) return 0.86;
        }
      }
    }

    const term = cfg.busTerminal;
    if (term && term.building) {
      const tb = term.building;
      const tw = tb.sMax - tb.sMin;
      const th = tb.dMax - tb.dMin;
      const lIn = this.pointInRect(ls, ld, tb.sMin, tb.dMin, tw, th);
      const sIn = this.pointInRect(ss, sd, tb.sMin, tb.dMin, tw, th);
      if (
        !(lIn && sIn) &&
        this.segmentIntersectsRect(
          ls,
          ld,
          ss,
          sd,
          tb.sMin,
          tb.dMin,
          tw,
          th,
        )
      ) {
        blockedCount++;
      }
    }

    if (blockedCount <= 0) return 0.0;
    return blockedCount === 1 ? 0.58 : 0.86;
  }

  update(dt, player, camera, timeScale = 1.0) {
    if (!this.worldConfig || !player) return;
    if (!this.audio.isUnlocked) {
      if (typeof player.consumeAnimEvents === "function") {
        player.consumeAnimEvents();
      }
      return;
    }

    this.updateAmbienceBed(player, camera);

    this._envCheckTimer += dt;
    if (this._envCheckTimer >= 0.35) {
      this._envCheckTimer = 0;
      this.updateAcousticEnvironmentFromWorld(player);
    }

    this.updatePlayerFootsteps(dt, player, camera);

    this._poolTimer += dt;
    if (this._poolTimer >= 0.065) {
      const stepDt = this._poolTimer;
      this._poolTimer = 0;
      this.updateVehicleAudioPool(stepDt, player, timeScale);
      this.updateSubstationAudioPool(player);
    }
  }

  updateAmbienceBed(player, camera) {
    if (!this.ambienceVoice || this.ambienceVoice.disposed) {
      this.ambienceVoice = this.audio.playProcedural(
        "city_ambience",
        "AMBIENCE",
        {
          loop: true,
          spatial: false,
          volume: 0.42,
          priority: 95,
          subcategory: "CITY_BED",
        },
      );
    }
    if (this.ambienceVoice && this.ambienceVoice.procCtrl) {
      const isH = this.worldConfig.mainOrientation === "H";
      const s = isH ? player.x : player.y;
      const d = isH ? player.y : player.x;
      const zone = this.worldConfig.zoneAt
        ? this.worldConfig.zoneAt(s, d)
        : null;
      const urbanDensity =
        !zone || zone.cat === "VERDE"
          ? 0.2
          : zone.cat === "CENTRAL" || zone.cat === "COMERCIAL"
            ? 0.95
            : 0.65;
      const nightFactor = this.environment
        ? this.environment.nightFactor
        : 0;
      const visZoom = camera ? camera.getVisualZoom() : 0.11;
      const zoomFactor = Math.max(0.35, Math.min(1.0, visZoom / 0.06));
      this.ambienceVoice.procCtrl.update(
        urbanDensity,
        nightFactor,
        zoomFactor,
      );
    }
  }

  updateAcousticEnvironmentFromWorld(player) {
    if (this.manualEnvOverride) return;

    const cfg = this.worldConfig;
    const isH = cfg.mainOrientation === "H";
    const s = isH ? player.x : player.y;
    const d = isH ? player.y : player.x;

    let targetEnv = "EXTERIOR_OPEN";

    const term = cfg.busTerminal;
    if (
      term &&
      term.building &&
      s >= term.building.sMin &&
      s <= term.building.sMax &&
      d >= term.building.dMin &&
      d <= term.building.dMax
    ) {
      targetEnv = "INTERIOR_LARGE";
    } else {
      const nearBlocks = cfg.blockGrid.queryBox(
        s - 5,
        s + 5,
        d - 5,
        d + 5,
      );
      let insideBuilding = null;
      for (const blk of nearBlocks) {
        for (const bd of blk.buildings || []) {
          if (this.pointInRect(s, d, bd.s, bd.d, bd.w, bd.h)) {
            insideBuilding = bd;
            break;
          }
        }
        if (insideBuilding) break;
      }

      if (insideBuilding) {
        const area = insideBuilding.w * insideBuilding.h;
        targetEnv = area >= 420 ? "INTERIOR_LARGE" : "INTERIOR_SMALL";
      } else if (
        GeoUtils.isPointInPolygon(player.x, player.y, cfg.cityPolygon)
      ) {
        const zone = cfg.zoneAt ? cfg.zoneAt(s, d) : null;
        targetEnv =
          !zone || zone.cat === "VERDE"
            ? "EXTERIOR_OPEN"
            : "EXTERIOR_URBAN";
      }
    }

    if (targetEnv !== this.activeEnvId) {
      this.activeEnvId = targetEnv;
      this.audio.setAcousticEnvironment(targetEnv, false);
      if (this.logger) {
        this.logger.log(
          "INFO",
          `Acústica do ambiente alterada para ${ACOUSTIC_ENVIRONMENTS[targetEnv].label}`,
        );
      }
    }
  }

  updatePlayerFootsteps(dt, player, camera) {
    this._footstepCooldownTimer = Math.max(0, this._footstepCooldownTimer - dt);

    const events =
      typeof player.consumeAnimEvents === "function"
        ? player.consumeAnimEvents()
        : [];
    if (events.length === 0) return;

    const visZoom = camera ? camera.getVisualZoom() : 0.11;
    if (visZoom < 0.035) return;

    let stepEvent = null;
    for (let i = 0; i < events.length; i++) {
      if (events[i] && events[i].type === "footstep") {
        stepEvent = events[i];
      }
    }
    if (!stepEvent || this._footstepCooldownTimer > 0) return;

    this._footstepCooldownTimer = 0.095;

    let preset = "footstep_grass";
    let sub = "INTERIOR";

    if (this.pedNetwork) {
      const cls = this.pedNetwork.classifyPoint(player.x, player.y);
      if (cls.isSafe && cls.zoneType !== "CROSSWALK") {
        preset = "footstep_sidewalk";
        sub = "SIDEWALK";
      } else if (
        cls.zoneType === "CROSSWALK" ||
        (this.chunkManager &&
          this.chunkManager.isPointOnRoad(player.x, player.y, 0.5))
      ) {
        preset = "footstep_asphalt";
        sub = "ASPHALT";
      }
    } else if (
      this.chunkManager &&
      this.chunkManager.isPointOnRoad(player.x, player.y, 0.5)
    ) {
      preset = "footstep_asphalt";
      sub = "ASPHALT";
    }

    const intensity = Math.max(0.45, Math.min(1.25, stepEvent.intensity ?? 0.9));
    this.audio.playProcedural(preset, "FOOTSTEPS", {
      x: player.x,
      y: player.y,
      volume: 0.28 * intensity,
      priority: 40,
      subcategory: sub,
      autoOcclusion: false,
      foot: stepEvent.foot || "left",
      intensity,
    });
  }

  playCrashSound(x, y, impactSpeed) {
    if (!this.audio.isUnlocked) return;
    const preset =
      impactSpeed > 12
        ? "crash_heavy"
        : impactSpeed > 5.5
          ? "crash_medium"
          : "crash_light";
    const vol = Math.min(0.95, 0.28 + impactSpeed * 0.05);
    this.audio.playProcedural(preset, "COMBAT", {
      x,
      y,
      volume: vol,
      priority: 75,
      subcategory: "IMPACT",
      refDistance: 20,
      maxDistance: 360,
    });
  }

  updateVehicleAudioPool(dt, player, timeScale) {
    if (!this.trafficAI) return;
    const vehs = this.trafficAI.vehicles;
    const maxR = Math.min(
      this.ENGINE_AUDIBLE_RADIUS,
      this.audio.settings.spatialMaxDistance,
    );
    const maxRSq = maxR * maxR;

    const candidates = [];
    for (let i = 0; i < vehs.length; i++) {
      const v = vehs[i];
      if (v.isCrashed) continue;
      const dx = v.x - player.x;
      const dy = v.y - player.y;
      const dSq = dx * dx + dy * dy;
      if (dSq <= maxRSq) {
        candidates.push({ v, dSq });
      }
    }
    candidates.sort((a, b) => a.dSq - b.dSq);

    const chosenIds = new Set();
    const limit = Math.min(this.MAX_ENGINE_VOICES, candidates.length);
    for (let i = 0; i < limit; i++) {
      chosenIds.add(candidates[i].v.id);
    }

    for (const [vid, entry] of this.vehicleVoices.entries()) {
      if (!chosenIds.has(vid) || entry.voice.disposed) {
        entry.voice.stop(0.22);
        this.vehicleVoices.delete(vid);
      }
    }

    if (timeScale <= 0.001) {
      for (const entry of this.vehicleVoices.values()) {
        if (entry.voice.procCtrl) entry.voice.procCtrl.update(0, 0);
      }
      return;
    }

    for (let i = 0; i < limit; i++) {
      const v = candidates[i].v;
      let entry = this.vehicleVoices.get(v.id);

      if (!entry) {
        const preset =
          v.spec.soundPreset ||
          (v.isBicycle
            ? "bicycle_roll"
            : v.isMoto
              ? "engine_moto"
              : v.isBus
                ? "engine_bus"
                : v.isHeavy
                  ? "engine_truck_diesel"
                  : v.typeKey === "esportivo"
                    ? "engine_sport"
                    : "engine_car");

        const voice = this.audio.playProcedural(preset, "TRAFFIC", {
          loop: true,
          x: v.x,
          y: v.y,
          volume: v.isBicycle
            ? 0.24
            : v.isBus
              ? 0.48
              : v.isHeavy
                ? 0.52
                : v.isMoto
                  ? 0.34
                  : 0.36,
          priority: v.isHeavy || v.isBus ? 62 : 48,
          subcategory: "ENGINE",
          refDistance: v.isHeavy || v.isBus ? 20 : 14,
          maxDistance: maxR,
        });
        if (!voice) continue;

        entry = {
          voice,
          prevBraking: v.braking,
          stuckTimer: 0,
          hornCooldown: 2 + Math.random() * 6,
        };
        this.vehicleVoices.set(v.id, entry);
      }

      entry.voice.setWorldPosition(v.x, v.y);
      if (entry.voice.procCtrl) {
        entry.voice.procCtrl.update(v.speed, v.accel);
      }

      if (
        v.braking &&
        !entry.prevBraking &&
        v.speed > 7 &&
        candidates[i].dSq < 110 * 110
      ) {
        this.audio.playProcedural(
          v.isHeavy || v.isBus ? "traffic_airbrake" : "traffic_brake",
          "TRAFFIC",
          {
            x: v.x,
            y: v.y,
            volume: v.isHeavy || v.isBus ? 0.36 : 0.2,
            priority: 44,
            subcategory: "BRAKE",
          },
        );
      }
      entry.prevBraking = v.braking;

      entry.hornCooldown = Math.max(0, entry.hornCooldown - dt);
      if (
        !v.isBicycle &&
        v.speed < 0.8 &&
        v.leaderId !== null &&
        v.leaderId > 0
      ) {
        entry.stuckTimer += dt;
        if (
          entry.stuckTimer > 4.5 &&
          entry.hornCooldown <= 0 &&
          Math.random() < 0.08
        ) {
          entry.hornCooldown = 10 + Math.random() * 14;
          entry.stuckTimer = 0;
          this.audio.playProcedural("traffic_horn", "TRAFFIC", {
            x: v.x,
            y: v.y,
            isHeavy: v.isHeavy || v.isBus,
            volume: 0.36,
            priority: 55,
            subcategory: "HORN",
            duration: 0.28 + Math.random() * 0.18,
          });
        }
      } else {
        entry.stuckTimer = 0;
      }
    }
  }

  updateSubstationAudioPool(player) {
    const pg = this.worldConfig.powerGrid;
    if (!pg || !pg.substationGrid) return;

    const r = this.SUBSTATION_AUDIBLE_RADIUS;
    const nearSubs = pg.substationGrid
      .queryBox(player.x - r, player.x + r, player.y - r, player.y + r)
      .filter(
        (s) =>
          s.online && Math.hypot(s.x - player.x, s.y - player.y) <= r,
      )
      .sort(
        (a, b) =>
          Math.hypot(a.x - player.x, a.y - player.y) -
          Math.hypot(b.x - player.x, b.y - player.y),
      )
      .slice(0, this.MAX_SUBSTATION_VOICES);

    const activeIds = new Set(nearSubs.map((s) => s.id));

    for (const [sid, voice] of this.substationVoices.entries()) {
      if (!activeIds.has(sid) || voice.disposed) {
        voice.stop(0.25);
        this.substationVoices.delete(sid);
      }
    }

    for (const sub of nearSubs) {
      let voice = this.substationVoices.get(sub.id);
      if (!voice) {
        voice = this.audio.playProcedural("substation_hum", "MACHINERY", {
          loop: true,
          x: sub.x,
          y: sub.y,
          volume: 0.45,
          priority: 68,
          subcategory: "SUBSTATION",
          refDistance: 22,
          maxDistance: r,
        });
        if (voice) this.substationVoices.set(sub.id, voice);
      }
      if (voice && voice.procCtrl) {
        const loadRatio = sub.currentLoadMW / Math.max(1, sub.capacityMW);
        voice.procCtrl.update(loadRatio);
      }
    }
  }
}
