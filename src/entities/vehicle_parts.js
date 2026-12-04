import { PERSPECTIVE } from "../core/perspective.js";
import { Environment, light, lightFace } from "../render/environment.js";

export const VEHICLE_PARTS = {
  createColorControl(palette) {
    return {
      palette,
      pick() {
        const item = palette[Math.floor(Math.random() * palette.length)];
        return { ...item };
      },
      apply(v, bodyColor, cabinColor, roofColor) {
        if (bodyColor) v.color = bodyColor;
        if (cabinColor) v.cabinColor = cabinColor;
        if (roofColor) v.roofColor = roofColor;
      },
    };
  },

  updateWheelAndDynamics(v, dt) {
    if (dt <= 0) return;
    const wheelR = v.isBicycle
      ? 0.32
      : v.isMoto
        ? 0.3
        : v.isHeavy
          ? 0.48
          : 0.34;
    v.wheelSpin = (v.wheelSpin + (v.speed * dt) / wheelR) % (Math.PI * 2);

    const targetGlow = v.braking || v.isCrashed ? 1 : 0;
    v.brakeGlow += (targetGlow - v.brakeGlow) * Math.min(1, dt * 14);

    let dAng = v.angle - (v.prevAngleForPhysics ?? v.angle);
    while (dAng > Math.PI) dAng -= Math.PI * 2;
    while (dAng < -Math.PI) dAng += Math.PI * 2;
    v.prevAngleForPhysics = v.angle;

    const yawRate = dAng / Math.max(0.004, dt);
    const latAccel = Math.max(-9, Math.min(9, v.speed * yawRate));

    const suspSoftness =
      v.isHeavy || v.isBus ? 1.45 : v.isBicycle ? 0.3 : 1.0;
    const springK = v.isHeavy ? 42 : 68;
    const dampingC = v.isHeavy ? 8.5 : 10.5;

    const targetPitch = Math.max(
      -0.22,
      Math.min(0.22, -v.accel * 0.022 * suspSoftness),
    );
    const pitchAcc =
      (targetPitch - v.pitch) * springK - v.pitchVel * dampingC;
    v.pitchVel += pitchAcc * dt;
    v.pitch = Math.max(-0.28, Math.min(0.28, v.pitch + v.pitchVel * dt));

    const targetRoll = Math.max(
      -0.24,
      Math.min(0.24, -latAccel * 0.024 * suspSoftness),
    );
    const rollAcc =
      (targetRoll - v.roll) * springK - v.rollVel * dampingC;
    v.rollVel += rollAcc * dt;
    v.roll = Math.max(-0.3, Math.min(0.3, v.roll + v.rollVel * dt));

    const heaveAcc =
      -v.heave * (springK * 1.3) - v.heaveVel * (dampingC * 0.9);
    v.heaveVel += heaveAcc * dt;
    v.heave = Math.max(-0.22, Math.min(0.35, v.heave + v.heaveVel * dt));

    if (v.sirenTimer !== undefined) {
      v.sirenTimer += dt;
    }
  },

  drawVehicleDamageOverlay(
    ctx,
    w,
    h,
    v,
    surface = "TOP",
    frontAtLeft = false,
  ) {
    if (
      !v ||
      (v.integrity >= 99.5 && (!v.scratches || v.scratches.length === 0))
    ) {
      return;
    }
    const dmg = 1 - Math.max(0, Math.min(1, v.integrity / 100));
    const dz = v.damageZones || {};

    ctx.save();
    if (surface === "TOP") {
      if (dz.front > 0.15) {
        ctx.fillStyle = `rgba(15, 23, 42, ${Math.min(0.55, dz.front * 0.65)})`;
        ctx.fillRect(w - 0.55, 0.08, 0.55, h - 0.16);
      }
      if (dz.rear > 0.15) {
        ctx.fillStyle = `rgba(15, 23, 42, ${Math.min(0.55, dz.rear * 0.65)})`;
        ctx.fillRect(0, 0.08, 0.52, h - 0.16);
      }
      if (dz.left > 0.15) {
        ctx.fillStyle = `rgba(15, 23, 42, ${Math.min(0.5, dz.left * 0.6)})`;
        ctx.fillRect(0.2, 0, w - 0.4, 0.34);
      }
      if (dz.right > 0.15) {
        ctx.fillStyle = `rgba(15, 23, 42, ${Math.min(0.5, dz.right * 0.6)})`;
        ctx.fillRect(0.2, h - 0.34, w - 0.4, 0.34);
      }
      if (dmg > 0.4) {
        ctx.fillStyle = `rgba(10, 12, 16, ${(dmg - 0.4) * 0.65})`;
        ctx.beginPath();
        ctx.ellipse(
          w * 0.82,
          h * 0.5,
          w * 0.14,
          h * 0.32,
          0,
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }
    }

    if (v.scratches && v.scratches.length > 0) {
      ctx.lineCap = "round";
      for (let i = 0; i < v.scratches.length; i++) {
        const sc = v.scratches[i];
        if (sc.surface !== surface) continue;
        const sx = frontAtLeft ? w - sc.u * w : sc.u * w;
        const sy = sc.v * h;
        const ang = frontAtLeft ? -sc.angle : sc.angle;
        ctx.strokeStyle = sc.dark
          ? "rgba(15, 23, 42, 0.72)"
          : "rgba(226, 232, 240, 0.68)";
        ctx.lineWidth = sc.width;
        ctx.beginPath();
        ctx.moveTo(
          sx - Math.cos(ang) * sc.len * 0.5,
          sy - Math.sin(ang) * sc.len * 0.5,
        );
        ctx.lineTo(
          sx + Math.cos(ang) * sc.len * 0.5,
          sy + Math.sin(ang) * sc.len * 0.5,
        );
        ctx.stroke();
      }
    }
    ctx.restore();
  },

  drawSideWheel(ctx, cx, cy, r, wheelSpin, detail, rimColor = "#cbd5e1") {
    ctx.fillStyle = "#090d14";
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.16, Math.PI, 0);
    ctx.lineTo(cx + r * 1.16, cy + r);
    ctx.lineTo(cx - r * 1.16, cy + r);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = "#0f172a";
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = rimColor;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.56, 0, Math.PI * 2);
    ctx.fill();

    if (detail >= 2) {
      ctx.strokeStyle = "#334155";
      ctx.lineWidth = r * 0.14;
      for (let k = 0; k < 4; k++) {
        const a = wheelSpin + (k * Math.PI) / 2;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(
          cx + Math.cos(a) * r * 0.52,
          cy + Math.sin(a) * r * 0.52,
        );
        ctx.stroke();
      }
      ctx.fillStyle = "#1e293b";
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.18, 0, Math.PI * 2);
      ctx.fill();
    }
  },

  drawPassengerCarSide(ctx, w, dz, v, spec, frontAtLeft, detail) {
    const px = (fromRear, len = 0) =>
      frontAtLeft ? w - fromRear - len : fromRear;

    ctx.fillStyle = v.color;
    ctx.fillRect(0, 0, w, dz);

    ctx.fillStyle = "rgba(0, 0, 0, 0.24)";
    ctx.fillRect(0, dz - 0.14, w, 0.14);

    if (spec.isTaxi) {
      const sq = 0.22;
      const yBand = dz * 0.42;
      for (let x = 0.45, idx = 0; x < w - 0.55; x += sq, idx++) {
        ctx.fillStyle = idx % 2 === 0 ? "#0f172a" : "#f8fafc";
        ctx.fillRect(x, yBand, sq, sq * 0.7);
        ctx.fillStyle = idx % 2 === 1 ? "#0f172a" : "#f8fafc";
        ctx.fillRect(x, yBand + sq * 0.7, sq, sq * 0.7);
      }
    } else if (spec.isPolice) {
      ctx.fillStyle = "#f8fafc";
      ctx.fillRect(w * 0.28, 0.04, w * 0.42, dz - 0.18);
    } else if (spec.isAmbulance) {
      ctx.fillStyle = "#ef4444";
      ctx.fillRect(0.2, dz * 0.48, w - 0.4, 0.14);
    } else {
      ctx.fillStyle = v.trimColor || "#1e293b";
      ctx.fillRect(0.25, dz * 0.58, w - 0.5, 0.06);
    }

    if (detail >= 2) {
      ctx.strokeStyle = "rgba(15, 23, 42, 0.35)";
      ctx.lineWidth = 0.04;
      const doorX = px(w * 0.48);
      const frontDoorX = px(w * 0.72);
      ctx.beginPath();
      ctx.moveTo(doorX, 0.05);
      ctx.lineTo(doorX, dz - 0.12);
      ctx.moveTo(frontDoorX, 0.08);
      ctx.lineTo(frontDoorX, dz - 0.12);
      ctx.stroke();

      ctx.fillStyle = "#0f172a";
      ctx.fillRect(px(w * 0.52, 0.16), dz * 0.22, 0.16, 0.06);
      ctx.fillRect(px(w * 0.31, 0.16), dz * 0.22, 0.16, 0.06);
    }

    const hlLevel = Environment.active
      ? Environment.active.headlightFactor
      : 0;
    const tailLevel = v.braking
      ? 1.0
      : hlLevel > 0.05
        ? 0.75 * hlLevel
        : 0;
    const headBroken = frontAtLeft
      ? v.brokenLights.headLeft
      : v.brokenLights.headRight;
    const tailBroken = frontAtLeft
      ? v.brokenLights.tailLeft
      : v.brokenLights.tailRight;

    if (!headBroken) {
      lightFace(hlLevel, "#fef08a", {
        ctx,
        x: px(w - 0.22, 0.22),
        y: dz * 0.22,
        w: 0.22,
        h: dz * 0.24,
        offColor: "#fef08a",
      });
    } else {
      ctx.fillStyle = "#1e293b";
      ctx.fillRect(px(w - 0.22, 0.22), dz * 0.22, 0.22, dz * 0.24);
    }

    if (!tailBroken) {
      lightFace(tailLevel, v.braking ? "#ff1e1e" : "#dc2626", {
        ctx,
        x: px(0, 0.2),
        y: dz * 0.2,
        w: 0.2,
        h: dz * 0.26,
        offColor: v.braking ? "#ff1e1e" : "#991b1b",
      });
    } else {
      ctx.fillStyle = "#1e293b";
      ctx.fillRect(px(0, 0.2), dz * 0.2, 0.2, dz * 0.26);
    }

    const isHazard = v.isCrashed || v.crashTimer > 0;
    if (
      (v.blinker !== 0 || isHazard) &&
      Math.floor(v.blinkerTimer * 6) % 2 === 0
    ) {
      const onRight = !frontAtLeft;
      if (
        isHazard ||
        (v.blinker > 0 && onRight) ||
        (v.blinker < 0 && !onRight)
      ) {
        lightFace(0.95, "#f59e0b", {
          ctx,
          x: px(w - 0.35, 0.18),
          y: dz * 0.48,
          w: 0.18,
          h: 0.12,
        });
        lightFace(0.95, "#f59e0b", {
          ctx,
          x: px(0.05, 0.18),
          y: dz * 0.48,
          w: 0.18,
          h: 0.12,
        });
      }
    }

    this.drawVehicleDamageOverlay(
      ctx,
      w,
      dz,
      v,
      frontAtLeft ? "LEFT" : "RIGHT",
      frontAtLeft,
    );

    const wheelR = spec.wheelRadius || 0.33;
    const rimCol = spec.rimColor || "#cbd5e1";
    this.drawSideWheel(
      ctx,
      px(w * 0.2),
      dz - wheelR * 0.86,
      wheelR,
      v.wheelSpin,
      detail,
      rimCol,
    );
    this.drawSideWheel(
      ctx,
      px(w * 0.78),
      dz - wheelR * 0.86,
      wheelR,
      v.wheelSpin,
      detail,
      rimCol,
    );
  },

  drawPassengerCarFront(ctx, h, dz, v, spec, detail) {
    ctx.fillStyle = v.color;
    ctx.fillRect(0, 0, h, dz);

    ctx.fillStyle = "#1e293b";
    ctx.fillRect(0, dz - 0.22, h, 0.22);

    ctx.fillStyle = "#0f172a";
    ctx.beginPath();
    ctx.roundRect(h * 0.26, dz * 0.34, h * 0.48, dz * 0.34, 0.06);
    ctx.fill();

    if (detail >= 2) {
      ctx.fillStyle = "rgba(148, 163, 184, 0.45)";
      ctx.fillRect(h * 0.28, dz * 0.42, h * 0.44, 0.04);
      ctx.fillRect(h * 0.28, dz * 0.54, h * 0.44, 0.04);
    }

    const hlLevel = Environment.active
      ? Environment.active.headlightFactor
      : 0;
    if (!v.brokenLights.headRight) {
      lightFace(hlLevel, "#fef08a", {
        ctx,
        x: 0.1,
        y: dz * 0.22,
        w: h * 0.2,
        h: dz * 0.24,
        offColor: "#fef08a",
      });
    }
    if (!v.brokenLights.headLeft) {
      lightFace(hlLevel, "#fef08a", {
        ctx,
        x: h - 0.1 - h * 0.2,
        y: dz * 0.22,
        w: h * 0.2,
        h: dz * 0.24,
        offColor: "#fef08a",
      });
    }

    const isHazard = v.isCrashed || v.crashTimer > 0;
    if (
      (v.blinker !== 0 || isHazard) &&
      Math.floor(v.blinkerTimer * 6) % 2 === 0
    ) {
      if (isHazard || v.blinker > 0) {
        lightFace(0.95, "#f59e0b", {
          ctx,
          x: 0.06,
          y: dz * 0.48,
          w: 0.18,
          h: 0.12,
        });
      }
      if (isHazard || v.blinker < 0) {
        lightFace(0.95, "#f59e0b", {
          ctx,
          x: h - 0.24,
          y: dz * 0.48,
          w: 0.18,
          h: 0.12,
        });
      }
    }

    if (detail >= 2) {
      ctx.fillStyle = "#f8fafc";
      ctx.fillRect(h * 0.39, dz - 0.17, h * 0.22, 0.1);
    }
  },

  drawPassengerCarBack(ctx, h, dz, v, spec, detail) {
    ctx.fillStyle = v.color;
    ctx.fillRect(0, 0, h, dz);

    ctx.fillStyle = "#1e293b";
    ctx.fillRect(0, dz - 0.22, h, 0.22);

    const hlLevel = Environment.active
      ? Environment.active.headlightFactor
      : 0;
    const tailLevel = v.braking
      ? 1.0
      : hlLevel > 0.05
        ? 0.78 * hlLevel
        : 0;
    const tailColor = v.braking ? "#ff1e1e" : "#dc2626";

    if (!v.brokenLights.tailLeft) {
      lightFace(tailLevel, tailColor, {
        ctx,
        x: 0.1,
        y: dz * 0.2,
        w: h * 0.24,
        h: dz * 0.26,
        offColor: v.braking ? "#ff1e1e" : "#991b1b",
      });
    }
    if (!v.brokenLights.tailRight) {
      lightFace(tailLevel, tailColor, {
        ctx,
        x: h - 0.1 - h * 0.24,
        y: dz * 0.2,
        w: h * 0.24,
        h: dz * 0.26,
        offColor: v.braking ? "#ff1e1e" : "#991b1b",
      });
    }

    if (v.braking) {
      lightFace(1.0, "#ff4d4d", {
        ctx,
        x: h * 0.38,
        y: 0.04,
        w: h * 0.24,
        h: 0.07,
      });
    }

    const isHazard = v.isCrashed || v.crashTimer > 0;
    if (
      (v.blinker !== 0 || isHazard) &&
      Math.floor(v.blinkerTimer * 6) % 2 === 0
    ) {
      if (isHazard || v.blinker < 0) {
        lightFace(0.95, "#f59e0b", {
          ctx,
          x: 0.06,
          y: dz * 0.48,
          w: 0.18,
          h: 0.12,
        });
      }
      if (isHazard || v.blinker > 0) {
        lightFace(0.95, "#f59e0b", {
          ctx,
          x: h - 0.24,
          y: dz * 0.48,
          w: 0.18,
          h: 0.12,
        });
      }
    }

    if (detail >= 2) {
      ctx.fillStyle = "#f8fafc";
      ctx.fillRect(h * 0.38, dz * 0.42, h * 0.24, 0.12);
      ctx.fillStyle = "#64748b";
      ctx.beginPath();
      ctx.arc(h * 0.22, dz - 0.08, 0.06, 0, Math.PI * 2);
      ctx.fill();
    }
  },

  renderPassengerCar(ctx, v, renderer, spec) {
    if (v.isMountedOnTowTruck && !v._drawFromTowTruck) return;

    const halfL = v.length / 2;
    const halfW = v.width / 2;
    const scale = renderer.camera.getScale();
    const detail =
      scale * v.length > 28 ? 2 : scale * v.length > 8 ? 1 : 0;

    ctx.save();
    ctx.translate(v.x, v.y);
    ctx.rotate(v.angle);

    const env = Environment.active;
    const hl = env ? env.headlightFactor : 0;
    if (env && hl > 0.02 && !v.isCrashed) {
      if (!v.brokenLights.headLeft) {
        light(0.88 * hl, "#fef08a", "cone", 0, 24, {
          ctx,
          x: halfL - 0.1,
          y: -halfW + 0.34,
          spread: 0.46,
          bloom: 0.32,
          z: 0.65,
        });
      }
      if (!v.brokenLights.headRight) {
        light(0.88 * hl, "#fef08a", "cone", 0, 24, {
          ctx,
          x: halfL - 0.1,
          y: halfW - 0.34,
          spread: 0.46,
          bloom: 0.32,
          z: 0.65,
        });
      }
      if (!v.brokenLights.tailLeft || !v.brokenLights.tailRight) {
        light(
          (v.braking ? 0.65 : 0.35) * hl,
          "#ef4444",
          "sphere",
          0,
          3.2,
          {
            ctx,
            x: -halfL - 0.3,
            y: 0,
            bloom: v.braking ? 0.55 : 0.25,
            z: 0.65,
          },
        );
      }
    }

    const cosA = Math.cos(v.angle);
    const sinA = Math.sin(v.angle);
    const ext = {
      x: PERSPECTIVE.EXT_X * cosA + PERSPECTIVE.EXT_Y * sinA,
      y: -PERSPECTIVE.EXT_X * sinA + PERSPECTIVE.EXT_Y * cosA,
    };

    const heave = v.isMountedOnTowTruck
      ? (v.towHeightOffset ?? 0.68)
      : v.heave || 0;

    if (detail === 0) {
      ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
      ctx.beginPath();
      ctx.roundRect(-halfL + 0.25, -halfW + 0.25, v.length, v.width, 0.5);
      ctx.fill();
      renderer.drawExtrudedBox(
        ctx,
        -halfL,
        -halfW,
        v.length,
        v.width,
        0.12 + heave,
        spec.bodyH + spec.cabinH + heave,
        ext,
        {
          front: "#334155",
          side: "#1e293b",
          top: v.color,
        },
      );
      ctx.restore();
      return;
    }

    const rollY = (v.roll || 0) * 0.42;
    const pitchX = (v.pitch || 0) * 0.3;
    const bodyZ0 = Math.max(0.02, 0.06 + heave);
    const bodyZ1 = Math.max(
      bodyZ0 + 0.3,
      spec.bodyH + heave + (v.pitch || 0) * 0.25,
    );
    const tailLevel = v.braking ? 1.0 : hl > 0.05 ? 0.72 * hl : 0;

    renderer.drawBox3DFaces(
      ctx,
      -halfL + pitchX * 0.3,
      -halfW + rollY * 0.4,
      v.length,
      v.width,
      bodyZ0,
      bodyZ1,
      ext,
      {
        shadow: v.isMountedOnTowTruck ? null : "rgba(0, 0, 0, 0.38)",
        radius: 0.45,
        topColor: v.color,
        top: (c, w, h) => {
          c.fillStyle = "rgba(15, 23, 42, 0.14)";
          c.fillRect(w * 0.68, 0.16, w * 0.26, h - 0.32);

          if (spec.isPickup) {
            c.fillStyle = "#1e293b";
            c.fillRect(0.22, 0.2, w * 0.36, h - 0.4);
            c.strokeStyle = "#475569";
            c.lineWidth = 0.08;
            c.strokeRect(0.22, 0.2, w * 0.36, h - 0.4);
          }

          if (spec.isPolice) {
            c.fillStyle = "#f8fafc";
            c.fillRect(w * 0.26, 0.04, w * 0.44, h - 0.08);
          }

          if (spec.hasStripe) {
            c.fillStyle = spec.stripeColor || "#f8fafc";
            c.fillRect(0, h * 0.42, w, h * 0.16);
          }
          if (spec.hasSpoiler) {
            c.fillStyle = "#0f172a";
            c.fillRect(0.08, 0.12, 0.26, h - 0.24);
          }

          if (!v.brokenLights.headLeft) {
            lightFace(hl, "#fef08a", {
              ctx: c,
              x: w - 0.22,
              y: 0.14,
              w: 0.2,
              h: 0.34,
              offColor: "#fef08a",
            });
          }
          if (!v.brokenLights.headRight) {
            lightFace(hl, "#fef08a", {
              ctx: c,
              x: w - 0.22,
              y: h - 0.48,
              w: 0.2,
              h: 0.34,
              offColor: "#fef08a",
            });
          }

          if (!v.brokenLights.tailLeft) {
            lightFace(tailLevel, v.braking ? "#ff1e1e" : "#dc2626", {
              ctx: c,
              x: 0.02,
              y: 0.14,
              w: 0.18,
              h: 0.34,
              offColor: v.braking ? "#ff1e1e" : "#991b1b",
            });
          }
          if (!v.brokenLights.tailRight) {
            lightFace(tailLevel, v.braking ? "#ff1e1e" : "#dc2626", {
              ctx: c,
              x: 0.02,
              y: h - 0.48,
              w: 0.18,
              h: 0.34,
              offColor: v.braking ? "#ff1e1e" : "#991b1b",
            });
          }

          this.drawVehicleDamageOverlay(c, w, h, v, "TOP", false);
        },
        right: (c, w, dz) =>
          this.drawPassengerCarSide(c, w, dz, v, spec, false, detail),
        left: (c, w, dz) =>
          this.drawPassengerCarSide(c, w, dz, v, spec, true, detail),
        front: (c, h, dz) =>
          this.drawPassengerCarFront(c, h, dz, v, spec, detail),
        back: (c, h, dz) =>
          this.drawPassengerCarBack(c, h, dz, v, spec, detail),
      },
    );

    const cabFrac = spec.cabinLengthFrac || 0.56;
    const cabOffFrac = spec.cabinOffsetFrac || -0.42;
    const cabW = v.length * cabFrac;
    const cabX = halfL * cabOffFrac + pitchX;
    const cabH = v.width - 0.32;
    const cabY = -halfW + 0.16 + rollY;
    const cabZTop = bodyZ1 + spec.cabinH;

    renderer.drawBox3DFaces(
      ctx,
      cabX,
      cabY,
      cabW,
      cabH,
      bodyZ1,
      cabZTop,
      ext,
      {
        topColor: v.roofColor || v.color,
        top: (c, w, h) => {
          if (spec.hasStripe) {
            c.fillStyle = spec.stripeColor || "#f8fafc";
            c.fillRect(0, h * 0.4, w, h * 0.2);
          }
          if (spec.hasSunroof) {
            c.fillStyle = "#0f172a";
            c.beginPath();
            c.roundRect(w * 0.45, h * 0.2, w * 0.28, h * 0.6, 0.08);
            c.fill();
          }
          if (spec.isTaxi) {
            c.fillStyle = "#0f172a";
            c.fillRect(w * 0.46, h * 0.28, 0.36, h * 0.44);
            lightFace(Math.max(0.45, hl), "#fef08a", {
              ctx: c,
              x: w * 0.48,
              y: h * 0.32,
              w: 0.3,
              h: h * 0.36,
              alwaysEmissive: true,
            });
          }
          if (spec.isPolice || spec.isAmbulance) {
            const phase = Math.floor((v.sirenTimer || 0) * 6) % 2 === 0;
            const barX = spec.isAmbulance ? w - 0.48 : w * 0.44;
            c.fillStyle = "#1e293b";
            c.fillRect(barX, h * 0.18, 0.34, h * 0.64);
            lightFace(1.0, phase ? "#ef4444" : "#3b82f6", {
              ctx: c,
              x: barX + 0.04,
              y: h * 0.2,
              w: 0.26,
              h: h * 0.28,
              alwaysEmissive: true,
            });
            lightFace(1.0, phase ? "#3b82f6" : "#ef4444", {
              ctx: c,
              x: barX + 0.04,
              y: h * 0.52,
              w: 0.26,
              h: h * 0.28,
              alwaysEmissive: true,
            });
          }
          if (spec.isAmbulance) {
            c.fillStyle = "#ef4444";
            c.fillRect(w * 0.34, h * 0.42, 0.8, h * 0.16);
            c.fillRect(w * 0.34 + 0.28, h * 0.26, 0.24, h * 0.48);
          }
          c.strokeStyle = "rgba(15, 23, 42, 0.25)";
          c.lineWidth = 0.06;
          c.strokeRect(0.03, 0.03, w - 0.06, h - 0.06);
        },
        front: (c, h, dz) => {
          c.fillStyle = v.color;
          c.fillRect(0, 0, h, dz);
          c.fillStyle = v.cabinColor || "#0f172a";
          c.fillRect(0.1, 0.07, h - 0.2, dz - 0.12);
          if ((v.damageZones?.front || 0) > 0.35 && detail >= 2) {
            c.strokeStyle = "rgba(241, 245, 249, 0.72)";
            c.lineWidth = 0.04;
            c.beginPath();
            c.moveTo(h * 0.3, dz * 0.3);
            c.lineTo(h * 0.52, dz * 0.65);
            c.lineTo(h * 0.7, dz * 0.25);
            c.stroke();
          } else if (detail >= 2) {
            c.fillStyle = "rgba(255, 255, 255, 0.18)";
            c.beginPath();
            c.moveTo(0.16, 0.09);
            c.lineTo(0.45, 0.09);
            c.lineTo(0.24, dz - 0.07);
            c.lineTo(0.12, dz - 0.07);
            c.closePath();
            c.fill();
          }
        },
        back: (c, h, dz) => {
          c.fillStyle = v.color;
          c.fillRect(0, 0, h, dz);
          c.fillStyle = v.cabinColor || "#0f172a";
          c.fillRect(0.12, 0.08, h - 0.24, dz - 0.14);
        },
        right: (c, w, dz) => {
          c.fillStyle = v.color;
          c.fillRect(0, 0, w, dz);
          c.fillStyle = v.cabinColor || "#0f172a";
          c.fillRect(0.14, 0.08, w - 0.28, dz - 0.13);
          c.fillStyle = v.color;
          c.fillRect(w * 0.46, 0.04, 0.14, dz - 0.04);
        },
        left: (c, w, dz) => {
          c.fillStyle = v.color;
          c.fillRect(0, 0, w, dz);
          c.fillStyle = v.cabinColor || "#0f172a";
          c.fillRect(0.14, 0.08, w - 0.28, dz - 0.13);
          c.fillStyle = v.color;
          c.fillRect(w * 0.44, 0.04, 0.14, dz - 0.04);
        },
      },
    );

    if ((spec.isPolice || spec.isAmbulance) && !v.isCrashed) {
      const phase = Math.floor((v.sirenTimer || 0) * 6) % 2 === 0;
      light(0.55, phase ? "#ef4444" : "#3b82f6", "sphere", 0, 8.5, {
        ctx,
        x: cabX + cabW * 0.5 + ext.x * cabZTop,
        y: cabY + cabH * 0.5 + ext.y * cabZTop,
        z: cabZTop,
        bloom: 0.42,
        alwaysOn: true,
      });
    }

    ctx.restore();
  },

  renderTruck(ctx, v, renderer, spec) {
    const halfL = v.length / 2;
    const halfW = v.width / 2;
    const scale = renderer.camera.getScale();
    const detail =
      scale * v.length > 26 ? 2 : scale * v.length > 8 ? 1 : 0;

    ctx.save();
    ctx.translate(v.x, v.y);
    ctx.rotate(v.angle);

    const env = Environment.active;
    const hlLevel = env ? env.headlightFactor : 0;
    if (hlLevel > 0.02 && !v.isCrashed) {
      if (!v.brokenLights.headLeft) {
        light(0.92 * hlLevel, "#fef08a", "cone", 0, 30, {
          ctx,
          x: halfL - 0.1,
          y: -halfW + 0.42,
          spread: 0.48,
          bloom: 0.34,
          z: 0.9,
        });
      }
      if (!v.brokenLights.headRight) {
        light(0.92 * hlLevel, "#fef08a", "cone", 0, 30, {
          ctx,
          x: halfL - 0.1,
          y: halfW - 0.42,
          spread: 0.48,
          bloom: 0.34,
          z: 0.9,
        });
      }
      light(
        (v.braking ? 0.7 : 0.35) * hlLevel,
        "#ef4444",
        "sphere",
        0,
        3.6,
        {
          ctx,
          x: -halfL - 0.3,
          y: 0,
          bloom: v.braking ? 0.55 : 0.25,
          z: 0.9,
        },
      );
    }

    const cosA = Math.cos(v.angle);
    const sinA = Math.sin(v.angle);
    const ext = {
      x: PERSPECTIVE.EXT_X * cosA + PERSPECTIVE.EXT_Y * sinA,
      y: -PERSPECTIVE.EXT_X * sinA + PERSPECTIVE.EXT_Y * cosA,
    };

    const zShift = v.heave || 0;
    const rollY = (v.roll || 0) * 0.52;
    const pitchX = (v.pitch || 0) * 0.28;

    if (detail === 0) {
      ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
      ctx.fillRect(-halfL + 0.25, -halfW + 0.25, v.length, v.width);
      renderer.drawExtrudedBox(
        ctx,
        -halfL,
        -halfW,
        v.length,
        v.width,
        0.15 + zShift,
        spec.bodyH + zShift,
        ext,
        {
          front: "#475569",
          side: "#334155",
          top: v.color,
        },
      );
      ctx.restore();
      return;
    }

    const cabLen = 2.45;
    const gap = 0.25;
    const cargoLen = v.length - cabLen - gap;
    const tailLevel = v.braking
      ? 1.0
      : hlLevel > 0.05
        ? 0.75 * hlLevel
        : 0;

    const drawCargoSide = (c, w, dz, frontAtLeft) => {
      const px = (fromRear, len = 0) =>
        frontAtLeft ? w - fromRear - len : fromRear;
      c.fillStyle = spec.isTanker ? "#cbd5e1" : v.color;
      c.fillRect(0, 0, w, dz);
      c.fillStyle = "#334155";
      c.fillRect(0, dz - 0.52, w, 0.52);
      c.fillStyle = spec.isTanker ? "#ef4444" : "#f59e0b";
      c.fillRect(0.2, dz - 0.62, w - 0.4, 0.08);
      if (detail >= 2) {
        c.fillStyle = "rgba(15, 23, 42, 0.12)";
        for (let rx = 0.6; rx < w - 0.5; rx += 1.1) {
          c.fillRect(rx, 0.12, 0.12, dz - 0.78);
        }
      }
      this.drawVehicleDamageOverlay(
        c,
        w,
        dz,
        v,
        frontAtLeft ? "LEFT" : "RIGHT",
        frontAtLeft,
      );
      this.drawSideWheel(
        c,
        px(w * 0.22),
        dz - 0.42,
        0.46,
        v.wheelSpin,
        detail,
        "#94a3b8",
      );
      this.drawSideWheel(
        c,
        px(w * 0.4),
        dz - 0.42,
        0.46,
        v.wheelSpin,
        detail,
        "#94a3b8",
      );
    };

    renderer.drawBox3DFaces(
      ctx,
      -halfL + pitchX * 0.25,
      -halfW + rollY,
      cargoLen,
      v.width,
      Math.max(0.03, 0.08 + zShift),
      spec.bodyH + zShift,
      ext,
      {
        shadow: "rgba(0, 0, 0, 0.36)",
        radius: spec.isTanker ? 0.85 : 0.25,
        topColor: spec.isTanker ? "#e2e8f0" : v.color,
        top: (c, w, h) => {
          if (spec.isTanker) {
            const g = c.createLinearGradient(0, 0, 0, h);
            g.addColorStop(0, "#94a3b8");
            g.addColorStop(0.35, "#f8fafc");
            g.addColorStop(0.65, "#cbd5e1");
            g.addColorStop(1, "#64748b");
            c.fillStyle = g;
            c.fillRect(0.1, 0.08, w - 0.2, h - 0.16);
            c.fillStyle = "#334155";
            for (let mx = w * 0.24; mx < w * 0.82; mx += w * 0.26) {
              c.beginPath();
              c.arc(mx, h * 0.5, 0.28, 0, Math.PI * 2);
              c.fill();
            }
          } else {
            c.strokeStyle = "rgba(15, 23, 42, 0.22)";
            c.lineWidth = 0.08;
            c.strokeRect(0.08, 0.08, w - 0.16, h - 0.16);
            if (detail >= 2) {
              c.fillStyle = "rgba(15, 23, 42, 0.08)";
              for (let rx = 0.8; rx < w - 0.5; rx += 1.2) {
                c.fillRect(rx, 0.15, 0.12, h - 0.3);
              }
            }
          }
          this.drawVehicleDamageOverlay(c, w, h, v, "TOP", false);
        },
        right: (c, w, dz) => drawCargoSide(c, w, dz, false),
        left: (c, w, dz) => drawCargoSide(c, w, dz, true),
        frontColor: "#64748b",
        back: (c, h, dz) => {
          c.fillStyle = spec.isTanker ? "#94a3b8" : "#cbd5e1";
          c.fillRect(0, 0, h, dz);
          if (spec.isTanker) {
            c.fillStyle = "#ef4444";
            c.beginPath();
            c.arc(
              h * 0.5,
              dz * 0.42,
              Math.min(h, dz) * 0.32,
              0,
              Math.PI * 2,
            );
            c.fill();
          } else {
            c.fillStyle = "#475569";
            c.fillRect(h * 0.5 - 0.04, 0.1, 0.08, dz - 0.6);
          }
          c.fillStyle = "#334155";
          c.fillRect(0, dz - 0.48, h, 0.48);
          if (!v.brokenLights.tailLeft) {
            lightFace(tailLevel, v.braking ? "#ff1e1e" : "#dc2626", {
              ctx: c,
              x: 0.14,
              y: dz - 0.36,
              w: 0.36,
              h: 0.18,
              offColor: v.braking ? "#ff1e1e" : "#991b1b",
            });
          }
          if (!v.brokenLights.tailRight) {
            lightFace(tailLevel, v.braking ? "#ff1e1e" : "#dc2626", {
              ctx: c,
              x: h - 0.5,
              y: dz - 0.36,
              w: 0.36,
              h: 0.18,
              offColor: v.braking ? "#ff1e1e" : "#991b1b",
            });
          }
          if (detail >= 2) {
            c.fillStyle = "#f8fafc";
            c.fillRect(h * 0.38, dz - 0.32, h * 0.24, 0.14);
          }
        },
      },
    );

    const cabX = halfL - cabLen + pitchX;
    const cabZTop = spec.bodyH - 0.22 + zShift;
    const drawCabSide = (c, w, dz, frontAtLeft) => {
      const px = (fromRear, len = 0) =>
        frontAtLeft ? w - fromRear - len : fromRear;
      c.fillStyle = v.cabinColor;
      c.fillRect(0, 0, w, dz);
      c.fillStyle = "#0f172a";
      c.fillRect(px(w * 0.35, w * 0.52), 0.22, w * 0.52, dz * 0.36);
      c.fillStyle = "#1e293b";
      c.fillRect(0, dz - 0.34, w, 0.34);
      this.drawSideWheel(
        c,
        px(w * 0.55),
        dz - 0.42,
        0.46,
        v.wheelSpin,
        detail,
        "#cbd5e1",
      );
    };

    renderer.drawBox3DFaces(
      ctx,
      cabX,
      -halfW + 0.06 + rollY * 0.85,
      cabLen,
      v.width - 0.12,
      Math.max(0.03, 0.08 + zShift),
      cabZTop,
      ext,
      {
        shadow: "rgba(0, 0, 0, 0.34)",
        radius: 0.35,
        topColor: v.cabinColor,
        top: (c, w, h) => {
          if (!v.brokenLights.headLeft) {
            lightFace(hlLevel, "#fef08a", {
              ctx: c,
              x: w - 0.2,
              y: 0.15,
              w: 0.18,
              h: 0.35,
              offColor: "#fef08a",
            });
          }
          if (!v.brokenLights.headRight) {
            lightFace(hlLevel, "#fef08a", {
              ctx: c,
              x: w - 0.2,
              y: h - 0.5,
              w: 0.18,
              h: 0.35,
              offColor: "#fef08a",
            });
          }
          this.drawVehicleDamageOverlay(c, w, h, v, "TOP", false);
        },
        right: (c, w, dz) => drawCabSide(c, w, dz, false),
        left: (c, w, dz) => drawCabSide(c, w, dz, true),
        backColor: "#1e293b",
        front: (c, h, dz) => {
          c.fillStyle = v.cabinColor;
          c.fillRect(0, 0, h, dz);
          c.fillStyle = "#0f172a";
          c.fillRect(0.18, 0.22, h - 0.36, dz * 0.38);
          c.fillStyle = "#cbd5e1";
          c.fillRect(h * 0.22, dz * 0.66, h * 0.56, dz * 0.18);
          c.fillStyle = "#0f172a";
          c.fillRect(0, dz - 0.3, h, 0.3);
          if (!v.brokenLights.headRight) {
            lightFace(hlLevel, "#fef08a", {
              ctx: c,
              x: 0.12,
              y: dz - 0.48,
              w: 0.34,
              h: 0.18,
              offColor: "#fef08a",
            });
          }
          if (!v.brokenLights.headLeft) {
            lightFace(hlLevel, "#fef08a", {
              ctx: c,
              x: h - 0.46,
              y: dz - 0.48,
              w: 0.34,
              h: 0.18,
              offColor: "#fef08a",
            });
          }
        },
      },
    );

    ctx.restore();
  },

  renderFireTruck(ctx, v, renderer, spec) {
    const halfL = v.length / 2;
    const halfW = v.width / 2;
    const scale = renderer.camera.getScale();
    const detail =
      scale * v.length > 24 ? 2 : scale * v.length > 8 ? 1 : 0;

    ctx.save();
    ctx.translate(v.x, v.y);
    ctx.rotate(v.angle);

    const env = Environment.active;
    const hlLevel = env ? env.headlightFactor : 0;
    if (hlLevel > 0.02 && !v.isCrashed) {
      light(0.96 * hlLevel, "#fef08a", "cone", 0, 32, {
        ctx,
        x: halfL - 0.1,
        y: -halfW + 0.42,
        spread: 0.5,
        bloom: 0.35,
        z: 0.9,
      });
      light(0.96 * hlLevel, "#fef08a", "cone", 0, 32, {
        ctx,
        x: halfL - 0.1,
        y: halfW - 0.42,
        spread: 0.5,
        bloom: 0.35,
        z: 0.9,
      });
    }

    const cosA = Math.cos(v.angle);
    const sinA = Math.sin(v.angle);
    const ext = {
      x: PERSPECTIVE.EXT_X * cosA + PERSPECTIVE.EXT_Y * sinA,
      y: -PERSPECTIVE.EXT_X * sinA + PERSPECTIVE.EXT_Y * cosA,
    };

    const zShift = v.heave || 0;
    const sirenOn =
      v.serviceTask &&
      v.serviceTask.phase !== "RETURNING" &&
      !v.isCrashed;
    const phase = Math.floor((v.sirenTimer || 0) * 7) % 2 === 0;

    if (detail === 0) {
      ctx.fillStyle = "rgba(0,0,0,0.35)";
      ctx.fillRect(-halfL + 0.25, -halfW + 0.25, v.length, v.width);
      renderer.drawExtrudedBox(
        ctx,
        -halfL,
        -halfW,
        v.length,
        v.width,
        0.12 + zShift,
        spec.bodyH + zShift,
        ext,
        { front: "#991b1b", side: "#7f1d1d", top: "#dc2626" },
      );
      ctx.restore();
      return;
    }

    const cabLen = 2.65;
    const rearLen = v.length - cabLen - 0.15;

    const drawFireBodySide = (c, w, dz, frontAtLeft) => {
      const px = (fromRear, len = 0) =>
        frontAtLeft ? w - fromRear - len : fromRear;
      c.fillStyle = "#dc2626";
      c.fillRect(0, 0, w, dz);
      // Portas metálicas dos compartimentos
      c.fillStyle = "#cbd5e1";
      for (let bx = 0.45; bx < w - 1.3; bx += 1.55) {
        c.fillRect(bx, 0.42, 1.25, dz - 0.92);
        if (detail >= 2) {
          c.strokeStyle = "#64748b";
          c.lineWidth = 0.05;
          for (let ry = 0.65; ry < dz - 0.6; ry += 0.22) {
            c.beginPath();
            c.moveTo(bx + 0.08, ry);
            c.lineTo(bx + 1.17, ry);
            c.stroke();
          }
        }
      }
      // Faixa refletiva branca/amarela
      c.fillStyle = "#f8fafc";
      c.fillRect(0.15, dz * 0.3, w - 0.3, 0.16);
      c.fillStyle = "#1e293b";
      c.fillRect(0, dz - 0.45, w, 0.45);
      this.drawSideWheel(
        c,
        px(w * 0.22),
        dz - 0.44,
        0.48,
        v.wheelSpin,
        detail,
        "#e2e8f0",
      );
      this.drawSideWheel(
        c,
        px(w * 0.45),
        dz - 0.44,
        0.48,
        v.wheelSpin,
        detail,
        "#e2e8f0",
      );
    };

    renderer.drawBox3DFaces(
      ctx,
      -halfL,
      -halfW,
      rearLen,
      v.width,
      0.08 + zShift,
      spec.bodyH + zShift,
      ext,
      {
        shadow: "rgba(0,0,0,0.38)",
        radius: 0.24,
        topColor: "#dc2626",
        top: (c, w, h) => {
          c.fillStyle = "#f8fafc";
          c.fillRect(0.15, 0.18, w - 0.3, 0.18);
          c.fillRect(0.15, h - 0.36, w - 0.3, 0.18);
          // Escada prateada no teto
          c.fillStyle = "#cbd5e1";
          c.fillRect(0.3, h * 0.32, w - 0.5, 0.14);
          c.fillRect(0.3, h * 0.68 - 0.14, w - 0.5, 0.14);
          for (let sx = 0.6; sx < w - 0.4; sx += 0.55) {
            c.fillRect(sx, h * 0.32, 0.12, h * 0.36);
          }
          // Canhão monitor de água no topo
          c.fillStyle = "#475569";
          c.beginPath();
          c.arc(w - 0.85, h * 0.5, 0.34, 0, Math.PI * 2);
          c.fill();
        },
        right: (c, w, dz) => drawFireBodySide(c, w, dz, false),
        left: (c, w, dz) => drawFireBodySide(c, w, dz, true),
        frontColor: "#b91c1c",
        back: (c, h, dz) => {
          c.fillStyle = "#b91c1c";
          c.fillRect(0, 0, h, dz);
          c.fillStyle = "#cbd5e1";
          c.fillRect(0.35, 0.4, h - 0.7, dz - 0.9);
          c.fillStyle = "#facc15";
          c.fillRect(0.2, dz - 0.48, h - 0.4, 0.14);
          lightFace(v.braking ? 1.0 : 0.75 * hlLevel, "#ef4444", {
            ctx: c,
            x: 0.14,
            y: dz - 0.34,
            w: 0.36,
            h: 0.18,
          });
          lightFace(v.braking ? 1.0 : 0.75 * hlLevel, "#ef4444", {
            ctx: c,
            x: h - 0.5,
            y: dz - 0.34,
            w: 0.36,
            h: 0.18,
          });
        },
      },
    );

    const cabX = halfL - cabLen;
    const cabTop = spec.bodyH - 0.08 + zShift;
    renderer.drawBox3DFaces(
      ctx,
      cabX,
      -halfW + 0.04,
      cabLen,
      v.width - 0.08,
      0.08 + zShift,
      cabTop,
      ext,
      {
        shadow: "rgba(0,0,0,0.34)",
        radius: 0.32,
        topColor: "#dc2626",
        top: (c, w, h) => {
          c.fillStyle = "#f8fafc";
          c.fillRect(0.2, h * 0.14, w - 0.4, h * 0.72);
          c.fillStyle = "#dc2626";
          c.fillRect(0.32, h * 0.22, w - 0.64, h * 0.56);
          // Barra de giroflex
          c.fillStyle = "#1e293b";
          c.fillRect(w * 0.45, h * 0.15, 0.42, h * 0.7);
          if (sirenOn) {
            lightFace(1.0, phase ? "#ef4444" : "#3b82f6", {
              ctx: c,
              x: w * 0.47,
              y: h * 0.17,
              w: 0.38,
              h: h * 0.32,
              alwaysEmissive: true,
            });
            lightFace(1.0, phase ? "#3b82f6" : "#ef4444", {
              ctx: c,
              x: w * 0.47,
              y: h * 0.51,
              w: 0.38,
              h: h * 0.32,
              alwaysEmissive: true,
            });
          }
        },
        right: (c, w, dz) => {
          c.fillStyle = "#dc2626";
          c.fillRect(0, 0, w, dz);
          c.fillStyle = "#0f172a";
          c.fillRect(w * 0.34, 0.22, w * 0.56, dz * 0.35);
          c.fillStyle = "#f8fafc";
          c.fillRect(0.1, dz * 0.62, w - 0.2, 0.14);
          this.drawSideWheel(
            c,
            w * 0.55,
            dz - 0.44,
            0.48,
            v.wheelSpin,
            detail,
            "#e2e8f0",
          );
        },
        left: (c, w, dz) => {
          c.fillStyle = "#dc2626";
          c.fillRect(0, 0, w, dz);
          c.fillStyle = "#0f172a";
          c.fillRect(w * 0.1, 0.22, w * 0.56, dz * 0.35);
          c.fillStyle = "#f8fafc";
          c.fillRect(0.1, dz * 0.62, w - 0.2, 0.14);
          this.drawSideWheel(
            c,
            w * 0.45,
            dz - 0.44,
            0.48,
            v.wheelSpin,
            detail,
            "#e2e8f0",
          );
        },
        front: (c, h, dz) => {
          c.fillStyle = "#dc2626";
          c.fillRect(0, 0, h, dz);
          c.fillStyle = "#0f172a";
          c.fillRect(0.16, 0.2, h - 0.32, dz * 0.38);
          c.fillStyle = "#e2e8f0";
          c.fillRect(h * 0.2, dz * 0.66, h * 0.6, dz * 0.18);
          lightFace(hlLevel, "#fef08a", {
            ctx: c,
            x: 0.12,
            y: dz - 0.48,
            w: 0.36,
            h: 0.18,
            offColor: "#fef08a",
          });
          lightFace(hlLevel, "#fef08a", {
            ctx: c,
            x: h - 0.48,
            y: dz - 0.48,
            w: 0.36,
            h: 0.18,
            offColor: "#fef08a",
          });
        },
      },
    );

    if (sirenOn) {
      light(0.75, phase ? "#ef4444" : "#3b82f6", "sphere", 0, 12.5, {
        ctx,
        x: cabX + cabLen * 0.48 + ext.x * cabTop,
        y: ext.y * cabTop,
        z: cabTop,
        bloom: 0.52,
        alwaysOn: true,
      });
    }

    ctx.restore();
  },

  renderTowTruck(ctx, v, renderer, spec) {
    const halfL = v.length / 2;
    const halfW = v.width / 2;
    const scale = renderer.camera.getScale();
    const detail =
      scale * v.length > 24 ? 2 : scale * v.length > 8 ? 1 : 0;

    const cosA = Math.cos(v.angle);
    const sinA = Math.sin(v.angle);
    const ext = {
      x: PERSPECTIVE.EXT_X * cosA + PERSPECTIVE.EXT_Y * sinA,
      y: -PERSPECTIVE.EXT_X * sinA + PERSPECTIVE.EXT_Y * cosA,
    };

    const zShift = v.heave || 0;
    const env = Environment.active;
    const hlLevel = env ? env.headlightFactor : 0;
    const cabLen = 2.55;
    const bedLen = v.length - cabLen - 0.15;
    const bedZTop = 0.72 + zShift;
    const cabZTop = spec.bodyH + zShift;
    const cabX = halfL - cabLen;
    const sirenOn =
      v.serviceTask &&
      v.serviceTask.phase !== "RETURNING" &&
      !v.isCrashed;
    const phase = Math.floor((v.sirenTimer || 0) * 5) % 2 === 0;

    const drawFlatbed = () => {
      ctx.save();
      ctx.translate(v.x, v.y);
      ctx.rotate(v.angle);

      if (hlLevel > 0.02 && !v.isCrashed) {
        light(0.92 * hlLevel, "#fef08a", "cone", 0, 28, {
          ctx,
          x: halfL - 0.1,
          y: -halfW + 0.4,
          spread: 0.48,
          bloom: 0.34,
          z: 0.85,
        });
        light(0.92 * hlLevel, "#fef08a", "cone", 0, 28, {
          ctx,
          x: halfL - 0.1,
          y: halfW - 0.4,
          spread: 0.48,
          bloom: 0.34,
          z: 0.85,
        });
      }

      renderer.drawBox3DFaces(
        ctx,
        -halfL,
        -halfW,
        bedLen,
        v.width,
        0.08 + zShift,
        bedZTop,
        ext,
        {
          shadow: "rgba(0,0,0,0.36)",
          radius: 0.15,
          topColor: "#334155",
          top: (c, w, h) => {
            c.fillStyle = "#1e293b";
            c.fillRect(0.15, 0.18, w - 0.3, h - 0.36);
            // Faixas diagonais de segurança e trilhos da prancha
            c.fillStyle = "#f59e0b";
            c.fillRect(0, 0.04, w, 0.12);
            c.fillRect(0, h - 0.16, w, 0.12);
            c.fillStyle = "#64748b";
            c.fillRect(0.2, h * 0.25, w - 0.4, 0.22);
            c.fillRect(0.2, h * 0.75 - 0.22, w - 0.4, 0.22);
            // Guincho hidráulico junto à cabine
            c.fillStyle = "#f59e0b";
            c.fillRect(w - 0.8, h * 0.22, 0.6, h * 0.56);
          },
          right: (c, w, dz) => {
            c.fillStyle = "#334155";
            c.fillRect(0, 0, w, dz);
            c.fillStyle = "#f59e0b";
            c.fillRect(0, 0, w, 0.14);
            this.drawSideWheel(
              c,
              w * 0.22,
              dz - 0.42,
              0.46,
              v.wheelSpin,
              detail,
              "#94a3b8",
            );
            this.drawSideWheel(
              c,
              w * 0.42,
              dz - 0.42,
              0.46,
              v.wheelSpin,
              detail,
              "#94a3b8",
            );
          },
          left: (c, w, dz) => {
            c.fillStyle = "#334155";
            c.fillRect(0, 0, w, dz);
            c.fillStyle = "#f59e0b";
            c.fillRect(0, 0, w, 0.14);
            this.drawSideWheel(
              c,
              w * 0.58,
              dz - 0.42,
              0.46,
              v.wheelSpin,
              detail,
              "#94a3b8",
            );
            this.drawSideWheel(
              c,
              w * 0.78,
              dz - 0.42,
              0.46,
              v.wheelSpin,
              detail,
              "#94a3b8",
            );
          },
          back: (c, h, dz) => {
            c.fillStyle = "#1e293b";
            c.fillRect(0, 0, h, dz);
            c.fillStyle = "#f59e0b";
            c.fillRect(0.1, 0.04, h - 0.2, 0.14);
            lightFace(v.braking ? 1.0 : 0.75 * hlLevel, "#ef4444", {
              ctx: c,
              x: 0.14,
              y: dz - 0.28,
              w: 0.34,
              h: 0.16,
            });
            lightFace(v.braking ? 1.0 : 0.75 * hlLevel, "#ef4444", {
              ctx: c,
              x: h - 0.48,
              y: dz - 0.28,
              w: 0.34,
              h: 0.16,
            });
          },
        },
      );
      ctx.restore();
    };

    const drawCab = () => {
      ctx.save();
      ctx.translate(v.x, v.y);
      ctx.rotate(v.angle);
      renderer.drawBox3DFaces(
        ctx,
        cabX,
        -halfW + 0.04,
        cabLen,
        v.width - 0.08,
        0.08 + zShift,
        cabZTop,
        ext,
        {
          shadow: "rgba(0,0,0,0.34)",
          radius: 0.3,
          topColor: "#f59e0b",
          top: (c, w, h) => {
            c.fillStyle = "#0f172a";
            c.fillRect(w * 0.2, h * 0.16, 0.38, h * 0.68);
            if (sirenOn && phase) {
              lightFace(1.0, "#fbbf24", {
                ctx: c,
                x: w * 0.22,
                y: h * 0.18,
                w: 0.34,
                h: h * 0.64,
                alwaysEmissive: true,
              });
            }
          },
          right: (c, w, dz) => {
            c.fillStyle = "#f59e0b";
            c.fillRect(0, 0, w, dz);
            c.fillStyle = "#0f172a";
            c.fillRect(w * 0.35, 0.22, w * 0.54, dz * 0.36);
            c.fillStyle = "#1e293b";
            c.fillRect(0, dz - 0.34, w, 0.34);
            this.drawSideWheel(
              c,
              w * 0.55,
              dz - 0.42,
              0.46,
              v.wheelSpin,
              detail,
              "#cbd5e1",
            );
          },
          left: (c, w, dz) => {
            c.fillStyle = "#f59e0b";
            c.fillRect(0, 0, w, dz);
            c.fillStyle = "#0f172a";
            c.fillRect(w * 0.11, 0.22, w * 0.54, dz * 0.36);
            c.fillStyle = "#1e293b";
            c.fillRect(0, dz - 0.34, w, 0.34);
            this.drawSideWheel(
              c,
              w * 0.45,
              dz - 0.42,
              0.46,
              v.wheelSpin,
              detail,
              "#cbd5e1",
            );
          },
          backColor: "#1e293b",
          front: (c, h, dz) => {
            c.fillStyle = "#f59e0b";
            c.fillRect(0, 0, h, dz);
            c.fillStyle = "#0f172a";
            c.fillRect(0.18, 0.2, h - 0.36, dz * 0.38);
            c.fillStyle = "#cbd5e1";
            c.fillRect(h * 0.2, dz * 0.65, h * 0.6, dz * 0.18);
            lightFace(hlLevel, "#fef08a", {
              ctx: c,
              x: 0.14,
              y: dz - 0.48,
              w: 0.34,
              h: 0.18,
              offColor: "#fef08a",
            });
            lightFace(hlLevel, "#fef08a", {
              ctx: c,
              x: h - 0.48,
              y: dz - 0.48,
              w: 0.34,
              h: 0.18,
              offColor: "#fef08a",
            });
          },
        },
      );
      if (sirenOn && phase) {
        light(0.6, "#f59e0b", "sphere", 0, 10.5, {
          ctx,
          x: cabX + 0.6 + ext.x * cabZTop,
          y: ext.y * cabZTop,
          z: cabZTop,
          bloom: 0.45,
          alwaysOn: true,
        });
      }
      ctx.restore();
    };

    const drawMountedWreck = () => {
      const tw = v.towedVehicle;
      if (!tw || !v.towedOnFlatbed || !tw.spec) return;
      tw._drawFromTowTruck = true;
      tw.spec.render(ctx, tw, renderer);
      tw._drawFromTowTruck = false;
    };

    drawFlatbed();
    if (v.towedVehicle && v.towedOnFlatbed) {
      const cabDepth = PERSPECTIVE.getDepthWorld(
        v.x + cosA * 3.8,
        v.y + sinA * 3.8,
      );
      const bedDepth = PERSPECTIVE.getDepthWorld(
        v.x - cosA * 1.25,
        v.y - sinA * 1.25,
      );
      if (cabDepth <= bedDepth) {
        drawCab();
        drawMountedWreck();
      } else {
        drawMountedWreck();
        drawCab();
      }
    } else {
      drawCab();
    }
  },

  renderBus(ctx, v, renderer, spec) {
    const halfL = v.length / 2;
    const halfW = v.width / 2;
    const scale = renderer.camera.getScale();
    const detail =
      scale * v.length > 26 ? 2 : scale * v.length > 8 ? 1 : 0;

    ctx.save();
    ctx.translate(v.x, v.y);
    ctx.rotate(v.angle);

    const env = Environment.active;
    const hlLevel = env ? env.headlightFactor : 0;
    const nightLvl = env ? env.nightFactor : 0;
    if (hlLevel > 0.02 && !v.isCrashed) {
      if (!v.brokenLights.headLeft) {
        light(0.95 * hlLevel, "#fef08a", "cone", 0, 32, {
          ctx,
          x: halfL - 0.1,
          y: -halfW + 0.42,
          spread: 0.5,
          bloom: 0.35,
          z: 0.9,
        });
      }
      if (!v.brokenLights.headRight) {
        light(0.95 * hlLevel, "#fef08a", "cone", 0, 32, {
          ctx,
          x: halfL - 0.1,
          y: halfW - 0.42,
          spread: 0.5,
          bloom: 0.35,
          z: 0.9,
        });
      }
      light(
        (v.braking ? 0.72 : 0.38) * hlLevel,
        "#ef4444",
        "sphere",
        0,
        3.8,
        {
          ctx,
          x: -halfL - 0.3,
          y: 0,
          bloom: v.braking ? 0.55 : 0.25,
          z: 0.9,
        },
      );
    }

    const cosA = Math.cos(v.angle);
    const sinA = Math.sin(v.angle);
    const ext = {
      x: PERSPECTIVE.EXT_X * cosA + PERSPECTIVE.EXT_Y * sinA,
      y: -PERSPECTIVE.EXT_X * sinA + PERSPECTIVE.EXT_Y * cosA,
    };

    const zShift = v.heave || 0;
    const rollY = (v.roll || 0) * 0.58;
    const pitchX = (v.pitch || 0) * 0.25;

    if (detail === 0) {
      ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
      ctx.fillRect(-halfL + 0.25, -halfW + 0.25, v.length, v.width);
      renderer.drawExtrudedBox(
        ctx,
        -halfL,
        -halfW,
        v.length,
        v.width,
        0.12 + zShift,
        spec.bodyH + zShift,
        ext,
        {
          front: "#1e293b",
          side: "#0f172a",
          top: v.color,
        },
      );
      ctx.restore();
      return;
    }

    const lineTag = v.busRoute
      ? String(v.busRoute.lineNumber || v.busRoute.id)
      : spec.isCoachBus
        ? "ROD"
        : spec.isInterbairroBus
          ? "IB"
          : "URB";

    const tailLevel = v.braking
      ? 1.0
      : hlLevel > 0.05
        ? 0.78 * hlLevel
        : 0;

    const drawBusSide = (c, w, dz, frontAtLeft) => {
      const px = (fromRear, len = 0) =>
        frontAtLeft ? w - fromRear - len : fromRear;
      c.fillStyle = v.color;
      c.fillRect(0, 0, w, dz);

      c.fillStyle = v.cabinColor || "#0f172a";
      c.fillRect(0, dz - 0.58, w, 0.34);

      const rows = spec.isDoubleDecker ? 2 : 1;
      const winH = spec.isDoubleDecker ? dz * 0.26 : dz * 0.38;
      for (let rIdx = 0; rIdx < rows; rIdx++) {
        const wy = rIdx === 0 ? dz * 0.14 : dz * 0.46;

        if (nightLvl > 0.1 && !v.isCrashed) {
          lightFace(0.65 * nightLvl, "#fef3c7", {
            ctx: c,
            x: 0.35,
            y: wy,
            w: w - 0.7,
            h: winH,
            baseAlpha: 0.55,
            offColor: "#0f172a",
          });
        } else {
          c.fillStyle = "#0f172a";
          c.fillRect(0.35, wy, w - 0.7, winH);
        }
        if (detail >= 2) {
          c.fillStyle = v.color;
          for (let gx = 1.6; gx < w - 1.2; gx += 1.45) {
            c.fillRect(gx, wy, 0.12, winH);
          }
        }
      }

      if (!frontAtLeft && detail >= 2) {
        c.fillStyle = "#1e293b";
        c.fillRect(px(w - 1.5, 0.85), dz * 0.18, 0.85, dz - 0.38);
        if (w > 11) {
          c.fillRect(px(w * 0.45, 0.9), dz * 0.18, 0.9, dz - 0.38);
        }
      }

      if (spec.isArticulated) {
        c.fillStyle = "#0f172a";
        c.fillRect(w * 0.48 - 0.55, 0.04, 1.1, dz - 0.2);
      }

      this.drawVehicleDamageOverlay(
        c,
        w,
        dz,
        v,
        frontAtLeft ? "LEFT" : "RIGHT",
        frontAtLeft,
      );

      const wr = 0.45;
      this.drawSideWheel(
        c,
        px(w * 0.18),
        dz - wr * 0.85,
        wr,
        v.wheelSpin,
        detail,
        "#cbd5e1",
      );
      this.drawSideWheel(
        c,
        px(w * 0.84),
        dz - wr * 0.85,
        wr,
        v.wheelSpin,
        detail,
        "#cbd5e1",
      );
      if (spec.isArticulated || spec.isDoubleDecker) {
        this.drawSideWheel(
          c,
          px(w * 0.58),
          dz - wr * 0.85,
          wr,
          v.wheelSpin,
          detail,
          "#cbd5e1",
        );
      }
    };

    renderer.drawBox3DFaces(
      ctx,
      -halfL + pitchX,
      -halfW + rollY,
      v.length,
      v.width,
      Math.max(0.03, 0.08 + zShift),
      spec.bodyH + zShift,
      ext,
      {
        shadow: "rgba(0, 0, 0, 0.40)",
        radius: 0.45,
        topColor: v.color,
        top: (c, w, h) => {
          c.fillStyle = "#e2e8f0";
          c.fillRect(w * 0.25, h * 0.22, 1.6, h * 0.56);
          if (w > 11) c.fillRect(w * 0.62, h * 0.22, 1.6, h * 0.56);
          if (spec.isArticulated) {
            c.fillStyle = "#0f172a";
            c.fillRect(w * 0.48 - 0.55, 0.04, 1.1, h - 0.08);
          }
          if (detail >= 2) {
            c.fillStyle = "#0f172a";
            c.fillRect(w - 1.25, 0.2, 0.9, h - 0.4);
            c.fillStyle = "#f8fafc";
            c.font = "bold 0.72px JetBrains Mono, monospace";
            c.textAlign = "center";
            c.textBaseline = "middle";
            c.fillText(lineTag, w * 0.5, h * 0.5);
          }
          this.drawVehicleDamageOverlay(c, w, h, v, "TOP", false);
        },
        right: (c, w, dz) => drawBusSide(c, w, dz, false),
        left: (c, w, dz) => drawBusSide(c, w, dz, true),
        front: (c, h, dz) => {
          c.fillStyle = v.color;
          c.fillRect(0, 0, h, dz);
          lightFace(0.95, "#090d14", {
            ctx: c,
            x: h * 0.16,
            y: 0.14,
            w: h * 0.68,
            h: 0.38,
          });
          if (detail >= 2) {
            c.fillStyle = "#fbbf24";
            c.font = "bold 0.28px JetBrains Mono, monospace";
            c.textAlign = "center";
            c.textBaseline = "middle";
            c.fillText(lineTag, h * 0.5, 0.34);
          }
          c.fillStyle = "#0f172a";
          c.fillRect(0.14, 0.58, h - 0.28, dz * 0.42);
          if (spec.isDoubleDecker) {
            c.fillRect(0.16, dz * 0.18, h - 0.32, dz * 0.22);
          }
          c.fillStyle = "#1e293b";
          c.fillRect(0, dz - 0.36, h, 0.36);
          if (!v.brokenLights.headRight) {
            lightFace(hlLevel, "#fef08a", {
              ctx: c,
              x: 0.14,
              y: dz - 0.54,
              w: 0.38,
              h: 0.18,
              offColor: "#fef08a",
            });
          }
          if (!v.brokenLights.headLeft) {
            lightFace(hlLevel, "#fef08a", {
              ctx: c,
              x: h - 0.52,
              y: dz - 0.54,
              w: 0.38,
              h: 0.18,
              offColor: "#fef08a",
            });
          }
        },
        back: (c, h, dz) => {
          c.fillStyle = v.color;
          c.fillRect(0, 0, h, dz);
          c.fillStyle = "#0f172a";
          c.fillRect(0.2, 0.22, h - 0.4, dz * 0.32);
          c.fillStyle = "#334155";
          c.fillRect(0.24, dz - 0.68, h - 0.48, 0.36);
          if (!v.brokenLights.tailLeft) {
            lightFace(tailLevel, v.braking ? "#ff1e1e" : "#dc2626", {
              ctx: c,
              x: 0.12,
              y: dz - 0.36,
              w: 0.38,
              h: 0.2,
              offColor: v.braking ? "#ff1e1e" : "#991b1b",
            });
          }
          if (!v.brokenLights.tailRight) {
            lightFace(tailLevel, v.braking ? "#ff1e1e" : "#dc2626", {
              ctx: c,
              x: h - 0.5,
              y: dz - 0.36,
              w: 0.38,
              h: 0.2,
              offColor: v.braking ? "#ff1e1e" : "#991b1b",
            });
          }
        },
      },
    );

    ctx.restore();
  },

  renderMotorcycle(ctx, v) {
    if (v.isMountedOnTowTruck && !v._drawFromTowTruck) return;

    ctx.save();
    ctx.translate(v.x, v.y);
    ctx.rotate(v.angle);

    const env = Environment.active;
    const hl = env ? env.headlightFactor : 0;
    if (hl > 0.02 && !v.isCrashed) {
      light(0.8 * hl, "#fef08a", "cone", 0, 18, {
        ctx,
        x: 0.9,
        y: 0,
        spread: 0.45,
        bloom: 0.34,
        z: 0.78,
      });
    }

    const cosA = Math.cos(v.angle);
    const sinA = Math.sin(v.angle);
    const lx = PERSPECTIVE.EXT_X * cosA + PERSPECTIVE.EXT_Y * sinA;
    const ly = -PERSPECTIVE.EXT_X * sinA + PERSPECTIVE.EXT_Y * cosA;
    const heave = v.isMountedOnTowTruck
      ? (v.towHeightOffset ?? 0.68)
      : v.heave || 0;
    const rollY = (v.roll || 0) * 0.75 + (v.isCrashed ? 0.28 : 0);

    if (!v.isMountedOnTowTruck) {
      ctx.fillStyle = "rgba(0, 0, 0, 0.38)";
      ctx.beginPath();
      ctx.ellipse(
        0.08,
        0.14,
        v.length * 0.48,
        v.width * 0.42,
        0,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }

    ctx.translate(lx * heave, ly * heave);

    ctx.fillStyle = "#0f172a";
    ctx.fillRect(-1.05, -0.14, 0.6, 0.28);
    ctx.fillRect(0.45, -0.13, 0.6, 0.26);

    ctx.translate(lx * 0.65, ly * 0.65 + rollY);
    ctx.fillStyle = v.color;
    ctx.beginPath();
    ctx.roundRect(-0.75, -0.22, 1.55, 0.44, 0.18);
    ctx.fill();

    ctx.fillStyle = "#1e293b";
    ctx.fillRect(-0.55, -0.16, 0.65, 0.32);

    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 0.1;
    ctx.beginPath();
    ctx.moveTo(0.48, -0.38);
    ctx.lineTo(0.48, 0.38);
    ctx.stroke();

    if (!v.brokenLights.headLeft) {
      lightFace(hl, "#fef08a", {
        ctx,
        shape: "circle",
        x: 0.78,
        y: 0,
        r: 0.12,
        offColor: "#fef08a",
      });
    }
    if (v.braking || hl > 0.05) {
      lightFace(v.braking ? 1.0 : 0.7 * hl, "#ef4444", {
        ctx,
        shape: "circle",
        x: -0.78,
        y: 0,
        r: 0.11,
      });
    }

    if (!v.isCrashed) {
      ctx.fillStyle = v.cabinColor || "#1e293b";
      ctx.beginPath();
      ctx.ellipse(-0.08, 0, 0.25, 0.32, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.translate(lx * 0.6, ly * 0.6);
      ctx.fillStyle = "#f8fafc";
      ctx.beginPath();
      ctx.arc(0.05, 0, 0.21, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(0.14, -0.14, 0.1, 0.28);
    }

    ctx.restore();
  },

  renderBicycle(ctx, v) {
    if (v.isMountedOnTowTruck && !v._drawFromTowTruck) return;

    ctx.save();
    ctx.translate(v.x, v.y);
    ctx.rotate(v.angle);

    const env = Environment.active;
    const hl = env ? env.headlightFactor : 0;
    if (hl > 0.02 && !v.isCrashed) {
      light(0.65 * hl, "#f8fafc", "cone", 0, 10, {
        ctx,
        x: 0.6,
        y: 0,
        spread: 0.42,
        bloom: 0.28,
        z: 0.85,
      });
    }

    const cosA = Math.cos(v.angle);
    const sinA = Math.sin(v.angle);
    const lx = PERSPECTIVE.EXT_X * cosA + PERSPECTIVE.EXT_Y * sinA;
    const ly = -PERSPECTIVE.EXT_X * sinA + PERSPECTIVE.EXT_Y * cosA;
    const heave = v.isMountedOnTowTruck
      ? (v.towHeightOffset ?? 0.68)
      : v.heave || 0;

    if (!v.isMountedOnTowTruck) {
      ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
      ctx.beginPath();
      ctx.ellipse(
        0.08,
        0.12,
        v.length * 0.48,
        v.width * 0.38,
        0,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }

    ctx.translate(lx * heave, ly * heave);

    ctx.fillStyle = "#0f172a";
    ctx.fillRect(-0.88, -0.09, 0.52, 0.18);
    ctx.fillRect(0.36, -0.09, 0.52, 0.18);

    ctx.translate(lx * 0.75, ly * 0.75);
    ctx.fillStyle = v.color;
    ctx.fillRect(-0.55, -0.07, 1.05, 0.14);

    if (hl > 0.05 && !v.isCrashed) {
      lightFace(0.95 * hl, "#ffffff", {
        ctx,
        shape: "circle",
        x: 0.48,
        y: 0,
        r: 0.1,
      });
      lightFace(0.85 * hl, "#ef4444", {
        ctx,
        shape: "circle",
        x: -0.58,
        y: 0,
        r: 0.09,
      });
    }

    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 0.08;
    ctx.beginPath();
    ctx.moveTo(0.42, -0.34);
    ctx.lineTo(0.42, 0.34);
    ctx.stroke();

    if (!v.isCrashed) {
      ctx.fillStyle = v.cabinColor;
      ctx.beginPath();
      ctx.ellipse(-0.08, 0, 0.2, 0.28, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.translate(lx * 0.55, ly * 0.55);
      ctx.fillStyle = "#f8fafc";
      ctx.beginPath();
      ctx.arc(0.05, 0, 0.16, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  },
};

