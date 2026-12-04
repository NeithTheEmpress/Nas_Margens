import { METRIC, CONSTANTS } from "../core/global_constants.js";
import { GeoUtils } from "../core/math_utils.js";
import { PERSPECTIVE } from "../core/perspective.js";
import {
  PLAYER_ANIMATIONS,
  PlayerAnimationController,
} from "./player_animations.js";

export { PLAYER_ANIMATIONS, PlayerAnimationController };

export class PlayerSystemRegistry {
  constructor(owner) {
    this.owner = owner;
    this.modules = new Map();
    this.order = [];
  }

  register(name, moduleInstance) {
    if (!name || !moduleInstance) return this;
    if (!this.modules.has(name)) {
      this.order.push(name);
    }
    this.modules.set(name, moduleInstance);
    if (typeof moduleInstance.attach === "function") {
      moduleInstance.attach(this.owner, this);
    }
    return this;
  }

  unregister(name) {
    const mod = this.modules.get(name);
    if (mod && typeof mod.detach === "function") {
      mod.detach(this.owner, this);
    }
    this.modules.delete(name);
    this.order = this.order.filter((k) => k !== name);
    return this;
  }

  get(name) {
    return this.modules.get(name) || null;
  }

  has(name) {
    return this.modules.has(name);
  }

  update(dt, context = null) {
    for (let i = 0; i < this.order.length; i++) {
      const mod = this.modules.get(this.order[i]);
      if (
        mod &&
        mod.enabled !== false &&
        typeof mod.update === "function"
      ) {
        mod.update(dt, this.owner, context);
      }
    }
  }

  serialize() {
    const out = {};
    for (const key of this.order) {
      const mod = this.modules.get(key);
      if (mod && typeof mod.serialize === "function") {
        out[key] = mod.serialize();
      }
    }
    return out;
  }

  hydrate(data = {}) {
    if (!data || typeof data !== "object") return;
    for (const key of this.order) {
      const mod = this.modules.get(key);
      if (mod && data[key] && typeof mod.hydrate === "function") {
        mod.hydrate(data[key]);
      }
    }
  }
}

export class PlayerBodyMorph {
  constructor(initialTraits = {}) {
    this.traits = {
      // Medidas corporais base (editáveis por hormônios, nutrição e treino)
      heightM: 1.66, // Altura total em metros (1.45 .. 2.05)
      weightKg: 53, // Peso em kg (38 .. 140)
      musculature: 0.18, // 0..1 (definição/volume muscular)
      bodyFat: 0.28, // 0..1 (tecido adiposo geral)

      // Proporções específicas (0..1)
      bustSize: 0.28, // Estatura mamária (0 = plano, 0.28 = inicial, 1 = volumoso)
      hipWidth: 0.56, // Largura de quadril
      waistRatio: 0.52, // Afinamento da cintura (maior = cintura mais marcada)
      thighThickness: 0.48, // Grossura das coxas
      calfThickness: 0.36, // Grossura das canelas/panturrilhas
      shoulderWidth: 0.34, // Largura dos ombros (delicados)
      neckThickness: 0.28, // Espessura do pescoço

      // Aparência facial (espectro 0% não passável .. 100% passável)
      facialFemPct: 62,

      // Cabelo e estilo
      hairStyle: "shoulder", // "short" | "bob" | "shoulder" | "long" | "tied"
      hairLength: 0.68, // 0..1
      hairSideLocks: null, // null = segue o estilo | true = força ligado | false = força desligado

      anatomicalDetails: true,
      areolaSize: 0.42,
      pelvicAnatomySize: 0.85,
      clothingMask: {
        top: false,
        bottom: false,
      },

      // Paleta unificada de manequim 3D anime (corpo todo no mesmo cinza suave)
      palette: {
        highlight: "#e5e9f0",
        light: "#d4dbe5",
        base: "#d4dbe5",
        mid: "#c5cdd9",
        shadow: "#b6c0ce",
        deepShadow: "#96a2b3",
        joint: "#d4dbe5",
        hairLight: "#738094",
        hairBase: "#546072",
        hairDark: "#3c4554",
        eyeSclera: "#f8fafc",
        eyeIris: "#475569",
        eyePupil: "#1e293b",
        outline: "rgba(51, 65, 85, 0.44)",
      },
      ...initialTraits,
    };

    this.modifiers = new Map();
    this._dirty = true;
    this._cached = null;
  }

  setTrait(key, value) {
    if (key === "palette" && value && typeof value === "object") {
      this.traits.palette = { ...this.traits.palette, ...value };
    } else {
      this.traits[key] = value;
    }
    this._dirty = true;
    return this;
  }

  patchTraits(patch = {}) {
    for (const [k, v] of Object.entries(patch)) {
      this.setTrait(k, v);
    }
    return this;
  }

  registerModifier(id, modifierFn) {
    this.modifiers.set(id, modifierFn);
    this._dirty = true;
    return this;
  }

  unregisterModifier(id) {
    this.modifiers.delete(id);
    this._dirty = true;
    return this;
  }

  invalidate() {
    this._dirty = true;
  }

  _clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  getEffectiveTraits() {
    const t = { ...this.traits };
    for (const fn of this.modifiers.values()) {
      if (typeof fn === "function") {
        fn(t);
      }
    }
    t.heightM = this._clamp(t.heightM, 1.45, 2.05);
    t.weightKg = this._clamp(t.weightKg, 38, 145);
    t.musculature = this._clamp(t.musculature, 0, 1);
    t.bodyFat = this._clamp(t.bodyFat, 0, 1);
    t.bustSize = this._clamp(t.bustSize, 0, 1);
    t.hipWidth = this._clamp(t.hipWidth, 0, 1);
    t.waistRatio = this._clamp(t.waistRatio, 0, 1);
    t.thighThickness = this._clamp(t.thighThickness, 0, 1);
    t.calfThickness = this._clamp(t.calfThickness, 0, 1);
    t.shoulderWidth = this._clamp(t.shoulderWidth, 0, 1);
    t.neckThickness = this._clamp(t.neckThickness, 0, 1);
    t.facialFemPct = this._clamp(t.facialFemPct, 0, 100);
    t.hairLength = this._clamp(t.hairLength, 0, 1);
    return t;
  }

  getHairStyleConfig(
    styleName = this.traits.hairStyle,
    overrideSideLocks = this.traits.hairSideLocks,
  ) {
    const presets = {
      short: { sideLocks: false, backDrape: false, tied: false },
      bob: { sideLocks: true, backDrape: true, tied: false },
      shoulder: { sideLocks: true, backDrape: true, tied: false },
      long: { sideLocks: true, backDrape: true, tied: false },
      tied: { sideLocks: true, backDrape: false, tied: true },
    };
    const base = presets[styleName] || presets.shoulder;
    return {
      ...base,
      sideLocks:
        overrideSideLocks !== null && overrideSideLocks !== undefined
          ? Boolean(overrideSideLocks)
          : base.sideLocks,
    };
  }

  computeProportions() {
    if (!this._dirty && this._cached) {
      return this._cached;
    }

    const t = this.getEffectiveTraits();
    const hScale = t.heightM / 1.66;
    const bmi = t.weightKg / (t.heightM * t.heightM);
    const weightNorm = this._clamp((bmi - 16) / 18, -0.25, 1.25);
    const bulk =
      0.88 + weightNorm * 0.22 + t.bodyFat * 0.12 + t.musculature * 0.1;
    const fem = t.facialFemPct / 100;

    // Alturas proporcionais anime (~1.66m com proporção cabeça-corpo ~1:6.3)
    const footH = 0.055 * hScale;
    const shinLen = 0.375 * hScale;
    const thighLen = 0.39 * hScale;

    const zAnkle = footH;
    const zKnee = zAnkle + shinLen;
    const zHip = zKnee + thighLen; // ~0.82m
    const zCrotch = zHip - 0.025 * hScale;
    const zPelvis = zHip + 0.055 * hScale;
    const zWaist = zHip + 0.21 * hScale;
    const zBust = zHip + 0.33 * hScale;
    const zChest = zHip + 0.39 * hScale;
    const zShoulder = zHip + 0.42 * hScale;
    const zNeckBase = zHip + 0.45 * hScale;
    const neckH = 0.072 * hScale;
    const zNeckTop = zNeckBase + neckH;

    const headRx = (0.112 - fem * 0.006) * hScale;
    const headRy = (0.13 + fem * 0.004) * hScale;
    const zHeadCenter = zNeckTop + headRy * 0.92;

    // Larguras laterais do tronco em metros (coerentes com a cabeça!)
    const hipHalfW = (0.098 + t.hipWidth * 0.048) * bulk; // ~0.125m (25cm total)
    const waistHalfW =
      (0.095 - t.waistRatio * 0.028 + t.bodyFat * 0.02) * bulk; // ~0.082m
    const chestHalfW =
      (0.094 + t.shoulderWidth * 0.028 + t.musculature * 0.015) * bulk; // ~0.105m
    const shoulderHalfSpan = chestHalfW + 0.018 * hScale; // braço encaixa na borda do ombro
    const neckR =
      (0.036 + t.neckThickness * 0.012 + t.musculature * 0.004) * bulk;

    // Profundidades frente/costas assimétricas (para perfil 3D real!)
    const bustProj =
      t.bustSize > 0.03 ? (0.012 + t.bustSize * 0.058) * bulk : 0;
    const chestFwd = (0.062 + t.musculature * 0.012) * bulk;
    const chestBack = (0.056 + t.musculature * 0.01) * bulk;
    const bustFwd = chestFwd + bustProj;
    const waistFwd = (0.044 + t.bodyFat * 0.018) * bulk;
    const waistBack = (0.036 + t.bodyFat * 0.01) * bulk; // curva lombar atrás
    const pelvisFwd = (0.056 + t.bodyFat * 0.018) * bulk;
    const pelvisBack =
      (0.066 + t.hipWidth * 0.026 + t.bodyFat * 0.018) * bulk; // volume dos glúteos

    // Pernas alinhadas estritamente dentro da largura do quadril
    const thighTopR =
      (0.042 + t.thighThickness * 0.02 + t.musculature * 0.007) * bulk;
    const thighKneeR = (0.029 + t.thighThickness * 0.008) * bulk;
    const shinTopR = (0.029 + t.calfThickness * 0.011) * bulk;
    const shinAnkleR = 0.021 * (0.94 + weightNorm * 0.08);
    const hipHalfSpan = Math.max(
      thighTopR * 1.02,
      hipHalfW - thighTopR * 1.08,
    );

    // Braços finos e delicados
    const upperArmR =
      (0.024 + t.musculature * 0.011 + t.bodyFat * 0.007) *
      (0.94 + weightNorm * 0.08);
    const forearmR =
      (0.02 + t.musculature * 0.007 + t.bodyFat * 0.004) *
      (0.94 + weightNorm * 0.08);
    const wristR = forearmR * 0.78;
    const handR = 0.021 * hScale;

    const upperArmLen = 0.225 * hScale;
    const forearmLen = 0.205 * hScale;
    const handLen = 0.072 * hScale;
    const footLen = 0.165 * hScale;
    const footHalfW = 0.034 * (0.95 + weightNorm * 0.06);

    const bustActive = t.bustSize > 0.05;
    const bustRadius = (0.018 + t.bustSize * 0.036) * bulk;
    const bustLatOffset = chestHalfW * 0.48;

    const hairDropLen =
      t.hairStyle === "short"
        ? 0.04 * hScale
        : t.hairStyle === "bob"
          ? 0.14 * hScale
          : t.hairStyle === "tied"
            ? 0.18 * hScale
            : (0.2 + t.hairLength * 0.34) * hScale;

    this._cached = {
      traits: t,
      hScale,
      bulk,
      fem,
      footH,
      shinLen,
      thighLen,
      zAnkle,
      zKnee,
      zHip,
      zCrotch,
      zPelvis,
      zWaist,
      zBust,
      zChest,
      zShoulder,
      zNeckBase,
      neckH,
      zNeckTop,
      zHeadCenter,
      headRx,
      headRy,
      hipHalfW,
      waistHalfW,
      chestHalfW,
      shoulderHalfSpan,
      chestFwd,
      chestBack,
      bustFwd,
      waistFwd,
      waistBack,
      pelvisFwd,
      pelvisBack,
      hipHalfSpan,
      thighTopR,
      thighKneeR,
      shinTopR,
      shinAnkleR,
      upperArmR,
      forearmR,
      wristR,
      handR,
      upperArmLen,
      forearmLen,
      handLen,
      footLen,
      footHalfW,
      bustActive,
      bustRadius,
      bustLatOffset,
      neckR,
      hairDropLen,
      hairConfig: this.getHairStyleConfig(t.hairStyle, t.hairSideLocks),
      showNipples: Boolean(
        t.anatomicalDetails && !(t.clothingMask && t.clothingMask.top),
      ),
      showPelvicAnatomy: Boolean(
        t.anatomicalDetails && !(t.clothingMask && t.clothingMask.bottom),
      ),
      areolaRadius: Math.max(
        0.0045,
        bustRadius *
        (0.24 + this._clamp(t.areolaSize ?? 0.42, 0, 1) * 0.14),
      ),
      pelvicLen:
        (0.034 + this._clamp(t.pelvicAnatomySize ?? 0.45, 0, 1) * 0.028) *
        hScale,
      pelvicR:
        (0.0085 +
          this._clamp(t.pelvicAnatomySize ?? 0.45, 0, 1) * 0.0085) *
        hScale,
      colliderRadius: this._clamp(
        Math.max(shoulderHalfSpan, hipHalfW) * 1.6,
        0.34,
        0.56,
      ),
    };
    this._dirty = false;
    return this._cached;
  }
}

export class PlayerPoint {
  constructor() {
    this.x = 0;
    this.y = -18;
    this.prevX = 0;
    this.prevY = -18;
    this._savedX = 0;
    this._savedY = -18;
    this.vx = 0;
    this.vy = 0;
    this.knockbackVx = 0;
    this.knockbackVy = 0;
    this.angle = Math.PI * 0.5;
    this.baseSpeed = 35;
    this.sprintSpeed = 160;
    this.walkSpeed = 1.95;
    this.runSpeed = 4.8;
    this.keys = new Set();
    this.pulse = 0;
    this.hitBarrier = false;

    // Modo Teste: Pino (false = sem colisão) vs Física (true = corpo ativo)
    this.physicsEnabled = false;
    this.bodyAppearanceActive = false;
    this.alwaysShowModel3D = true;

    // Morfologia corporal e registro extensível de sistemas da personagem
    this.bodyMorph = new PlayerBodyMorph();
    this.systems = new PlayerSystemRegistry(this);

    const props = this.bodyMorph.computeProportions();
    this.massKg = props.traits.weightKg;
    this.radius = props.colliderRadius;
    this.hitCooldown = 0;

    // Alvo do olhar no mundo (ponteiro do mouse) e estilo de andar ("catwalk" | "natural")
    this.lookTarget = { x: 0, y: 0, active: false };
    this.walkStyle = "catwalk";

    // Controlador procedural data-driven de animações (PLAYER_ANIMATIONS)
    this.animController = new PlayerAnimationController(PLAYER_ANIMATIONS, {
      locomotionStyle: this.walkStyle,
    });
    this.animEvents = [];

    // Estado procedural de animação 3D
    this.anim = {
      activeId: "idle",
      pose: this.animController.pose,
      walkPhase: 0,
      strideBlend: 0,
      breathPhase: 0,
      blinkTimer: 2.8,
      isBlinking: false,
      eyesClosed: false,
      headLookYaw: 0,
      headLookPitch: 0,
      speedNorm: 0,
      isMoving: false,
      isSprinting: false,
      turnLean: 0,
      prevAngle: this.angle,
    };
  }

  setLookTarget(wx, wy, active = true) {
    this.lookTarget.x = wx;
    this.lookTarget.y = wy;
    this.lookTarget.active = Boolean(active);
  }

  setWalkStyle(style = "catwalk") {
    this.walkStyle = style === "natural" ? "natural" : "catwalk";
    this.animController.setLocomotionStyle(this.walkStyle);
  }

  playAnimation(id, opts = {}) {
    return this.animController.play(id, opts);
  }

  stopAnimation() {
    this.animController.stop();
  }

  consumeAnimEvents() {
    if (this.animEvents.length === 0) return [];
    const copy = this.animEvents.slice();
    this.animEvents.length = 0;
    return copy;
  }

  setPhysicsEnabled(enabled) {
    this.physicsEnabled = Boolean(enabled);
    this.bodyAppearanceActive = this.physicsEnabled;
    if (!this.physicsEnabled) {
      this.knockbackVx = 0;
      this.knockbackVy = 0;
    }
  }

  syncPrevPose() {
    this.prevX = this.x;
    this.prevY = this.y;
  }

  _normalizeAngleDiff(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  _updateAnimationState(dt, isSprint, actualMoved = 0, hScale = 1.0) {
    const safeDt = Math.min(0.05, Math.max(0.0001, dt));
    const cmdSpeed = Math.hypot(this.vx, this.vy);
    const actualSpeed = actualMoved / safeDt;
    const effectiveSpeed = this.physicsEnabled
      ? Math.min(cmdSpeed, actualSpeed)
      : cmdSpeed;

    const refWalkSpeed = this.physicsEnabled ? this.walkSpeed : 18.0;
    const speedRatio = Math.min(
      2.6,
      effectiveSpeed / Math.max(0.5, refWalkSpeed),
    );

    this.anim.isMoving = effectiveSpeed > 0.15;
    this.anim.isSprinting = Boolean(isSprint && this.anim.isMoving);
    this.anim.speedNorm +=
      (Math.min(2.0, speedRatio) - this.anim.speedNorm) *
      (1 - Math.exp(-12 * safeDt));

    const targetStride = this.anim.isMoving
      ? Math.min(1.35, Math.max(0.25, speedRatio))
      : 0;
    this.anim.strideBlend +=
      (targetStride - this.anim.strideBlend) *
      (1 - Math.exp(-11 * safeDt));

    this.animController.update(safeDt, {
      speed: effectiveSpeed,
      distanceMoved: this.physicsEnabled ? actualMoved : cmdSpeed * safeDt,
      isSprint,
      hScale,
    });

    const newEvents = this.animController.consumeEvents();
    for (let i = 0; i < newEvents.length; i++) {
      this.animEvents.push(newEvents[i]);
    }
    if (this.animEvents.length > 16) {
      this.animEvents.splice(0, this.animEvents.length - 16);
    }

    this.anim.activeId = this.animController.activeId;
    this.anim.pose = this.animController.pose;
    const activeDef = this.animController.getActiveDef();
    this.anim.eyesClosed = Boolean(activeDef && activeDef.eyesClosed);

    this.anim.walkPhase = this.animController.locomotionPhase * Math.PI * 2;
    this.anim.breathPhase =
      (this.anim.breathPhase + safeDt * 2.1) % (Math.PI * 2);

    // Piscar periódico natural dos olhos
    this.anim.blinkTimer -= safeDt;
    if (this.anim.blinkTimer <= 0) {
      if (this.anim.isBlinking) {
        this.anim.isBlinking = false;
        this.anim.blinkTimer = 2.4 + Math.random() * 2.8;
      } else {
        this.anim.isBlinking = true;
        this.anim.blinkTimer = 0.13;
      }
    }

    // Leve inclinação lateral ao fazer curva
    const dAng = this._normalizeAngleDiff(
      this.angle - this.anim.prevAngle,
    );
    const targetLean = Math.max(
      -0.22,
      Math.min(0.22, (dAng / safeDt) * 0.045),
    );
    this.anim.turnLean +=
      (targetLean - this.anim.turnLean) * (1 - Math.exp(-10 * safeDt));
    this.anim.prevAngle = this.angle;
  }

  update(
    dt,
    zoom,
    cityPolygon,
    propColliderGrid = null,
    vehicles = null,
    worldConfig = null,
    worldAudio = null,
  ) {
    this.prevX = this.x;
    this.prevY = this.y;
    this.hitCooldown = Math.max(0, this.hitCooldown - dt);

    const props = this.bodyMorph.computeProportions();
    this.massKg = props.traits.weightKg;
    this.radius = props.colliderRadius;

    const activeDef = this.animController.getActiveDef();
    const lockMovement = Boolean(activeDef && activeDef.lockMovement);
    const lockBodyTurn = Boolean(activeDef && activeDef.lockBodyTurn);
    const headLookWeight =
      activeDef && activeDef.headLookWeight !== undefined
        ? activeDef.headLookWeight
        : 1.0;

    let ix = 0;
    let iy = 0;
    if (!lockMovement) {
      if (this.keys.has("KeyW") || this.keys.has("ArrowUp")) iy -= 1;
      if (this.keys.has("KeyS") || this.keys.has("ArrowDown")) iy += 1;
      if (this.keys.has("KeyA") || this.keys.has("ArrowLeft")) ix -= 1;
      if (this.keys.has("KeyD") || this.keys.has("ArrowRight")) ix += 1;
    }

    const len = Math.hypot(ix, iy);
    if (len > 0) {
      ix /= len;
      iy /= len;
      const wDir = PERSPECTIVE.screenDirToWorld(ix, iy);
      ix = wDir.x;
      iy = wDir.y;
      if (!lockBodyTurn) {
        const targetAngle = Math.atan2(iy, ix);
        const diff = this._normalizeAngleDiff(targetAngle - this.angle);
        this.angle += diff * (1 - Math.exp(-16 * dt));
      }
    }

    // Rastreamento da cabeça pelo ponteiro do mouse + giro suave do corpo se passar do limite
    let targetHeadYaw = 0;
    let targetHeadPitch = 0;
    if (this.lookTarget.active && headLookWeight > 0.001) {
      const dxLook = this.lookTarget.x - this.x;
      const dyLook = this.lookTarget.y - this.y;
      const distLook = Math.hypot(dxLook, dyLook);

      if (distLook > 0.14) {
        const desiredWorldYaw = Math.atan2(dyLook, dxLook);
        let relYaw = this._normalizeAngleDiff(desiredWorldYaw - this.angle);

        const maxHeadYaw = 1.02; // ~58° limite natural do pescoço
        const turnThreshold = 0.9; // ~51° começa a girar o corpo

        if (len === 0 && !lockBodyTurn && Math.abs(relYaw) > turnThreshold) {
          const comfortOffset = Math.sign(relYaw) * (turnThreshold * 0.72);
          const desiredBodyAngle = desiredWorldYaw - comfortOffset;
          const bodyDiff = this._normalizeAngleDiff(
            desiredBodyAngle - this.angle,
          );
          this.angle += bodyDiff * (1 - Math.exp(-8.5 * dt));
          relYaw = this._normalizeAngleDiff(desiredWorldYaw - this.angle);
        }

        targetHeadYaw =
          Math.max(-maxHeadYaw, Math.min(maxHeadYaw, relYaw)) *
          headLookWeight;

        if (distLook < 2.2) {
          targetHeadPitch =
            0.12 * (1 - distLook / 2.2) * headLookWeight;
        }
      }
    }

    const headSmooth = 1 - Math.exp(-15 * Math.min(0.05, dt));
    this.anim.headLookYaw +=
      (targetHeadYaw - this.anim.headLookYaw) * headSmooth;
    this.anim.headLookPitch +=
      (targetHeadPitch - this.anim.headLookPitch) * headSmooth;

    const isSprint =
      !lockMovement &&
      (this.keys.has("ShiftLeft") || this.keys.has("ShiftRight"));

    let maxSpd;
    if (this.physicsEnabled) {
      maxSpd = isSprint ? this.runSpeed : this.walkSpeed;
    } else {
      const visualZoom = zoom * METRIC.VISUAL_ZOOM_RATIO;
      const zoomFactor = Math.max(1, 0.35 / Math.max(0.0005, visualZoom));
      maxSpd = (isSprint ? this.sprintSpeed : this.baseSpeed) * zoomFactor;
    }

    const accel = 1 - Math.exp(-14 * dt);
    this.vx += (ix * maxSpd - this.vx) * accel;
    this.vy += (iy * maxSpd - this.vy) * accel;

    this.x += (this.vx + this.knockbackVx) * dt;
    this.y += (this.vy + this.knockbackVy) * dt;
    this.pulse += dt * 4.0;

    const kbDrag = Math.exp(-7.5 * dt);
    this.knockbackVx *= kbDrag;
    this.knockbackVy *= kbDrag;
    if (Math.hypot(this.knockbackVx, this.knockbackVy) < 0.05) {
      this.knockbackVx = 0;
      this.knockbackVy = 0;
    }

    this.hitBarrier = false;
    if (cityPolygon && cityPolygon.length >= 3) {
      const constrained = this.constrainToCityBarrier(
        this.x,
        this.y,
        cityPolygon,
        CONSTANTS.CITY_BARRIER_OFFSET,
      );
      if (constrained.blocked) {
        this.x = constrained.x;
        this.y = constrained.y;

        const vDot = this.vx * constrained.nx + this.vy * constrained.ny;
        if (vDot > 0) {
          this.vx -= vDot * constrained.nx;
          this.vy -= vDot * constrained.ny;
        }
        this.hitBarrier = true;
      }
    }

    if (this.physicsEnabled) {
      const playerR = this.radius;

      // 1. Colisão com props
      if (propColliderGrid) {
        const near = propColliderGrid.queryBox(
          this.x - 8,
          this.x + 8,
          this.y - 8,
          this.y + 8,
        );
        for (const prop of near) {
          const col = prop.collider;
          if (!col) continue;

          if (col.type === "circle") {
            const dx = this.x - prop.x;
            const dy = this.y - prop.y;
            const minD = playerR + col.radius;
            const dSq = dx * dx + dy * dy;
            if (dSq > 1e-6 && dSq < minD * minD) {
              const d = Math.sqrt(dSq);
              this.x = prop.x + (dx / d) * minD;
              this.y = prop.y + (dy / d) * minD;
            }
          } else if (col.type === "dualCircle") {
            const posts = [
              [prop.x, prop.y],
              [prop.x2, prop.y2],
            ];
            for (const [px, py] of posts) {
              const dx = this.x - px;
              const dy = this.y - py;
              const minD = playerR + col.radius;
              const dSq = dx * dx + dy * dy;
              if (dSq > 1e-6 && dSq < minD * minD) {
                const d = Math.sqrt(dSq);
                this.x = px + (dx / d) * minD;
                this.y = py + (dy / d) * minD;
              }
            }
          } else if (col.type === "segment") {
            const abx = prop.x2 - prop.x1;
            const aby = prop.y2 - prop.y1;
            const lenSq = abx * abx + aby * aby || 1e-6;
            const t = Math.max(
              0,
              Math.min(
                1,
                ((this.x - prop.x1) * abx + (this.y - prop.y1) * aby) /
                lenSq,
              ),
            );
            const cx = prop.x1 + abx * t;
            const cy = prop.y1 + aby * t;
            const dx = this.x - cx;
            const dy = this.y - cy;
            const minD = playerR + col.radius;
            const dSq = dx * dx + dy * dy;
            if (dSq > 1e-6 && dSq < minD * minD) {
              const d = Math.sqrt(dSq);
              this.x = cx + (dx / d) * minD;
              this.y = cy + (dy / d) * minD;
            }
          } else if (col.type === "rect") {
            const hw = prop.w * 0.5;
            const hh = prop.h * 0.5;
            const cx = Math.max(
              prop.x - hw,
              Math.min(prop.x + hw, this.x),
            );
            const cy = Math.max(
              prop.y - hh,
              Math.min(prop.y + hh, this.y),
            );
            const dx = this.x - cx;
            const dy = this.y - cy;
            const dSq = dx * dx + dy * dy;
            if (dSq > 1e-6 && dSq < playerR * playerR) {
              const d = Math.sqrt(dSq);
              this.x = cx + (dx / d) * playerR;
              this.y = cy + (dy / d) * playerR;
            }
          }
        }
      }

      // 2. Colisão com prédios
      if (worldConfig && worldConfig.blockGrid) {
        const isH = worldConfig.mainOrientation === "H";
        const ps = isH ? this.x : this.y;
        const pd = isH ? this.y : this.x;
        const nearBlocks = worldConfig.blockGrid.queryBox(
          ps - 6,
          ps + 6,
          pd - 6,
          pd + 6,
        );
        for (const blk of nearBlocks) {
          for (const bd of blk.buildings || []) {
            const bx0 = isH ? bd.s : bd.d;
            const by0 = isH ? bd.d : bd.s;
            const bx1 = bx0 + (isH ? bd.w : bd.h);
            const by1 = by0 + (isH ? bd.h : bd.w);

            const cx = Math.max(bx0, Math.min(bx1, this.x));
            const cy = Math.max(by0, Math.min(by1, this.y));
            const dx = this.x - cx;
            const dy = this.y - cy;
            const dSq = dx * dx + dy * dy;

            if (dSq < playerR * playerR) {
              if (dSq > 1e-6) {
                const d = Math.sqrt(dSq);
                this.x = cx + (dx / d) * playerR;
                this.y = cy + (dy / d) * playerR;
              } else {
                const dLeft = Math.abs(this.x - bx0);
                const dRight = Math.abs(bx1 - this.x);
                const dTop = Math.abs(this.y - by0);
                const dBot = Math.abs(by1 - this.y);
                const m = Math.min(dLeft, dRight, dTop, dBot);
                if (m === dLeft) this.x = bx0 - playerR;
                else if (m === dRight) this.x = bx1 + playerR;
                else if (m === dTop) this.y = by0 - playerR;
                else this.y = by1 + playerR;
              }
            }
          }
        }
      }

      // 3. Colisão física com veículos em movimento
      if (vehicles && vehicles.length > 0) {
        for (let i = 0; i < vehicles.length; i++) {
          const v = vehicles[i];
          const maxSpan = v.length * 0.65 + playerR;
          const dx = this.x - v.x;
          const dy = this.y - v.y;
          if (dx * dx + dy * dy > maxSpan * maxSpan) continue;

          const cosA = Math.cos(v.angle);
          const sinA = Math.sin(v.angle);
          const localX = dx * cosA + dy * sinA;
          const localY = -dx * sinA + dy * cosA;
          const hl = v.length * 0.5;
          const hw = v.width * 0.5;

          const clX = Math.max(-hl, Math.min(hl, localX));
          const clY = Math.max(-hw, Math.min(hw, localY));
          const diffX = localX - clX;
          const diffY = localY - clY;
          const dSq = diffX * diffX + diffY * diffY;

          if (dSq < playerR * playerR) {
            const d = Math.sqrt(dSq) || 0.001;
            const lnx = diffX / d;
            const lny = diffY / d;
            const push = playerR - d;

            const wnx = lnx * cosA - lny * sinA;
            const wny = lnx * sinA + lny * cosA;
            this.x += wnx * push;
            this.y += wny * push;

            const vehVx = Math.cos(v.angle) * v.speed + v.impactVx;
            const vehVy = Math.sin(v.angle) * v.speed + v.impactVy;
            const relSpeed =
              (vehVx - this.vx) * wnx + (vehVy - this.vy) * wny;

            if (relSpeed > 1.2 && this.hitCooldown <= 0) {
              this.hitCooldown = 0.35;
              this.knockbackVx += wnx * Math.min(18, relSpeed * 1.15);
              this.knockbackVy += wny * Math.min(18, relSpeed * 1.15);
              v.speed = Math.max(0, v.speed * 0.72);
              v.braking = true;
              if (worldAudio && relSpeed > 3.0) {
                worldAudio.playCrashSound(this.x, this.y, relSpeed * 0.5);
              }
            }
          }
        }
      }
    }

    const actualMoved = Math.hypot(this.x - this.prevX, this.y - this.prevY);
    this._updateAnimationState(dt, isSprint, actualMoved, props.hScale);
    this.systems.update(dt, { worldConfig, worldAudio, zoom });
  }

  constrainToCityBarrier(px, py, poly, bufferMeters) {
    if (GeoUtils.isPointInPolygon(px, py, poly)) {
      return { x: px, y: py, blocked: false, nx: 0, ny: 0 };
    }
    const closest = GeoUtils.closestPointOnPolygon(px, py, poly);
    if (closest.dist <= bufferMeters) {
      return { x: px, y: py, blocked: false, nx: 0, ny: 0 };
    }
    const dx = px - closest.x;
    const dy = py - closest.y;
    const d = Math.max(1e-6, closest.dist);
    const nx = dx / d;
    const ny = dy / d;
    return {
      x: closest.x + nx * bufferMeters,
      y: closest.y + ny * bufferMeters,
      blocked: true,
      nx,
      ny,
    };
  }
}
