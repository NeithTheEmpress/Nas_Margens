import { PERSPECTIVE } from "../core/perspective.js";
import { Environment, light } from "../render/environment.js";

export class CrashEffectsSystem {
  constructor() {
    this.particles = [];
    this.skidmarks = [];
    this.maxParticles = 550;
    this.maxSkidmarks = 320;
  }

  reset() {
    this.particles.length = 0;
    this.skidmarks.length = 0;
  }

  spawnCrashImpact(x, y, nx, ny, intensity) {
    const sparkCount = Math.min(
      22,
      Math.max(4, Math.round(intensity * 1.4)),
    );
    for (let i = 0; i < sparkCount; i++) {
      if (this.particles.length >= this.maxParticles)
        this.particles.shift();
      const ang = Math.atan2(ny, nx) + (Math.random() - 0.5) * 2.2;
      const spd =
        (3 + Math.random() * 11) * Math.min(1.8, 0.5 + intensity * 0.1);
      this.particles.push({
        kind: "SPARK",
        x,
        y,
        z: 0.45 + Math.random() * 0.35,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        vz: 2.0 + Math.random() * 4.0,
        life: 0.22 + Math.random() * 0.32,
        maxLife: 0.54,
        size: 0.11 + Math.random() * 0.1,
        color: Math.random() < 0.45 ? "#fef08a" : "#fb923c",
      });
    }

    const debrisCount = Math.min(
      10,
      Math.max(1, Math.round(intensity * 0.6)),
    );
    for (let i = 0; i < debrisCount; i++) {
      if (this.particles.length >= this.maxParticles)
        this.particles.shift();
      const ang = Math.random() * Math.PI * 2;
      const spd = 1.5 + Math.random() * 5.5;
      this.particles.push({
        kind: "DEBRIS",
        x,
        y,
        z: 0.55,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        vz: 2.2 + Math.random() * 3.5,
        life: 0.45 + Math.random() * 0.45,
        maxLife: 0.9,
        size: 0.12 + Math.random() * 0.14,
        color: Math.random() < 0.35 ? "#93c5fd" : "#334155",
      });
    }

    for (let i = 0; i < 3; i++) {
      if (this.particles.length >= this.maxParticles)
        this.particles.shift();
      this.particles.push({
        kind: "SMOKE",
        x: x + (Math.random() - 0.5) * 1.0,
        y: y + (Math.random() - 0.5) * 1.0,
        z: 0.65,
        vx: (Math.random() - 0.5) * 1.8,
        vy: (Math.random() - 0.5) * 1.8,
        vz: 1.3 + Math.random() * 1.2,
        life: 0.9 + Math.random() * 0.6,
        maxLife: 1.5,
        size: 0.55 + Math.random() * 0.5,
        color: "#cbd5e1",
      });
    }
  }

  spawnEngineSmoke(x, y, z, integrity) {
    if (this.particles.length >= this.maxParticles)
      this.particles.shift();
    const dark = integrity < 30;
    this.particles.push({
      kind: "SMOKE",
      x: x + (Math.random() - 0.5) * 0.4,
      y: y + (Math.random() - 0.5) * 0.4,
      z,
      vx: (Math.random() - 0.5) * 0.8 + 0.3,
      vy: (Math.random() - 0.5) * 0.8,
      vz: 1.5 + Math.random() * 1.2,
      life: 1.1 + Math.random() * 0.7,
      maxLife: 1.8,
      size: dark ? 0.52 : 0.38,
      color: dark ? "#334155" : "#cbd5e1",
    });
  }

  spawnFirePlume(x, y, z, intensity = 1.0) {
    if (this.particles.length >= this.maxParticles)
      this.particles.shift();
    this.particles.push({
      kind: "FLAME",
      x: x + (Math.random() - 0.5) * 0.65,
      y: y + (Math.random() - 0.5) * 0.65,
      z: z + Math.random() * 0.25,
      vx: (Math.random() - 0.5) * 0.9,
      vy: (Math.random() - 0.5) * 0.9,
      vz: 2.2 + Math.random() * 1.8 * intensity,
      life: 0.32 + Math.random() * 0.25,
      maxLife: 0.57,
      size: 0.45 + Math.random() * 0.45 * intensity,
      color:
        Math.random() < 0.35
          ? "#fef08a"
          : Math.random() < 0.7
            ? "#f97316"
            : "#ef4444",
    });

    if (Math.random() < 0.55) {
      if (this.particles.length >= this.maxParticles)
        this.particles.shift();
      this.particles.push({
        kind: "SMOKE",
        x: x + (Math.random() - 0.5) * 0.7,
        y: y + (Math.random() - 0.5) * 0.7,
        z: z + 0.7,
        vx: (Math.random() - 0.5) * 1.1 + 0.45,
        vy: (Math.random() - 0.5) * 1.1,
        vz: 2.4 + Math.random() * 1.6,
        life: 1.5 + Math.random() * 0.9,
        maxLife: 2.4,
        size: 0.75 + Math.random() * 0.55,
        color: "#0f172a",
      });
    }
  }

  spawnWaterJet(x1, y1, z1, x2, y2, z2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const dz = z2 - z1;
    const dist = Math.max(1, Math.hypot(dx, dy));
    const travelTime = Math.max(0.22, Math.min(0.65, dist / 24));

    for (let i = 0; i < 3; i++) {
      if (this.particles.length >= this.maxParticles)
        this.particles.shift();
      this.particles.push({
        kind: "WATER",
        x: x1 + (Math.random() - 0.5) * 0.2,
        y: y1 + (Math.random() - 0.5) * 0.2,
        z: z1,
        vx: dx / travelTime + (Math.random() - 0.5) * 1.2,
        vy: dy / travelTime + (Math.random() - 0.5) * 1.2,
        vz: dz / travelTime + 1.8,
        life: travelTime,
        maxLife: travelTime,
        size: 0.22 + Math.random() * 0.14,
        color: Math.random() < 0.5 ? "#bae6fd" : "#38bdf8",
      });
    }

    if (Math.random() < 0.65) {
      if (this.particles.length >= this.maxParticles)
        this.particles.shift();
      this.particles.push({
        kind: "SMOKE",
        x: x2 + (Math.random() - 0.5) * 1.1,
        y: y2 + (Math.random() - 0.5) * 1.1,
        z: z2 + 0.3,
        vx: (Math.random() - 0.5) * 2.0,
        vy: (Math.random() - 0.5) * 2.0,
        vz: 2.2 + Math.random() * 1.6,
        life: 0.8 + Math.random() * 0.6,
        maxLife: 1.4,
        size: 0.65 + Math.random() * 0.5,
        color: "#e2e8f0",
      });
    }
  }

  addSkidmark(x1, y1, x2, y2, width = 0.28) {
    if (this.skidmarks.length >= this.maxSkidmarks) {
      this.skidmarks.shift();
    }
    this.skidmarks.push({
      x1,
      y1,
      x2,
      y2,
      width,
      life: 18.0,
      maxLife: 18.0,
    });
  }

  update(dt) {
    if (dt <= 0) return;

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      if (p.kind === "SPARK" || p.kind === "DEBRIS") {
        p.vz -= 18.0 * dt;
        if (p.z < 0.05) {
          p.z = 0.05;
          p.vz = Math.abs(p.vz) * 0.42;
          p.vx *= 0.72;
          p.vy *= 0.72;
        }
      } else if (p.kind === "WATER") {
        p.vz -= 9.8 * dt;
      } else if (p.kind === "SMOKE") {
        p.vx *= 0.96;
        p.vy *= 0.96;
        p.size += dt * 0.85;
      } else if (p.kind === "FLAME") {
        p.size *= 0.985;
      }
    }

    for (let i = this.skidmarks.length - 1; i >= 0; i--) {
      this.skidmarks[i].life -= dt;
      if (this.skidmarks[i].life <= 0) {
        this.skidmarks.splice(i, 1);
      }
    }
  }

  renderGroundMarks(ctx, culler) {
    if (this.skidmarks.length === 0) return;
    ctx.save();
    ctx.lineCap = "round";
    for (let i = 0; i < this.skidmarks.length; i++) {
      const s = this.skidmarks[i];
      if (culler && !culler.isSegmentVisible(s.x1, s.y1, s.x2, s.y2, 2))
        continue;
      const alpha = Math.min(0.55, (s.life / s.maxLife) * 0.55);
      ctx.strokeStyle = `rgba(12, 14, 18, ${alpha.toFixed(3)})`;
      ctx.lineWidth = s.width;
      ctx.beginPath();
      ctx.moveTo(s.x1, s.y1);
      ctx.lineTo(s.x2, s.y2);
      ctx.stroke();
    }
    ctx.restore();
  }

  renderParticles(ctx, culler) {
    if (this.particles.length === 0) return;
    const extX = PERSPECTIVE.EXT_X;
    const extY = PERSPECTIVE.EXT_Y;

    ctx.save();
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (culler && !culler.isPointVisible(p.x, p.y, 4, p.z + 2))
        continue;

      const px = p.x + extX * p.z;
      const py = p.y + extY * p.z;
      const ratio = Math.max(0, Math.min(1, p.life / p.maxLife));

      if (p.kind === "SMOKE") {
        ctx.globalAlpha = ratio * 0.52;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(px, py, p.size, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === "FLAME") {
        ctx.globalAlpha = Math.min(0.95, ratio * 1.15);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(px, py, p.size, 0, Math.PI * 2);
        ctx.fill();
        if (Environment.active) {
          light(0.62 * ratio, "#f97316", "sphere", 0, 5.5, {
            ctx,
            x: px,
            y: py,
            groundX: p.x,
            groundY: p.y,
            z: p.z,
            bloom: 0.48,
            alwaysOn: true,
          });
        }
      } else if (p.kind === "WATER") {
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(px, py, p.size, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === "SPARK" || p.kind === "EMBER") {
        ctx.globalAlpha = ratio;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(px, py, p.size, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.globalAlpha = ratio;
        ctx.fillStyle = p.color;
        ctx.fillRect(
          px - p.size * 0.5,
          py - p.size * 0.5,
          p.size,
          p.size,
        );
      }
    }
    ctx.restore();
  }
}
