
import { PERSPECTIVE } from "../core/perspective.js";

export class PlayerModel3DRenderer {
  constructor(renderer) {
    this.renderer = renderer;
  }

  _projectLocal(fwd, lat, z, cosA, sinA, hipSwayLat = 0, bounceZ = 0) {
    const finalLat = lat + hipSwayLat;
    const finalZ = z + bounceZ;
    const wx = fwd * cosA - finalLat * sinA;
    const wy = fwd * sinA + finalLat * cosA;
    return {
      u: PERSPECTIVE.A * wx + PERSPECTIVE.C * wy,
      v:
        PERSPECTIVE.B * wx +
        PERSPECTIVE.D * wy -
        finalZ * PERSPECTIVE.SIN_PITCH,
      gDepth: wx * PERSPECTIVE.SIN_YAW + wy * PERSPECTIVE.COS_YAW,
    };
  }

  _lerpPt(a, b, t) {
    return {
      u: a.u + (b.u - a.u) * t,
      v: a.v + (b.v - a.v) * t,
      gDepth: a.gDepth + (b.gDepth - a.gDepth) * t,
    };
  }

  _perp(a, b) {
    const dx = b.u - a.u;
    const dy = b.v - a.v;
    const len = Math.hypot(dx, dy);
    if (len < 1e-5) return { nx: 1, ny: 0, ux: 0, uy: 1, len: 0 };
    const ux = dx / len;
    const uy = dy / len;
    return { nx: -uy, ny: ux, ux, uy, len };
  }

  _drawFullLeg3D(
    ctx,
    hipP,
    kneeP,
    ankleP,
    rTopLat,
    rKnee,
    rAnkle,
    props,
    pal,
    P,
    rightFwd,
    rightLat,
    strokeW,
    prone = 0,
  ) {
    const zHipTop = props.zPelvis + 0.016 * props.hScale;
    const latR = rTopLat;
    const frontR = Math.max(rTopLat * 1.04, props.pelvisFwd * 0.88);
    const backR = Math.max(rTopLat * 1.46, props.pelvisBack * 0.9);

    const ref0 = P(0, 0, props.zHip);
    const projectRimOffset = (edgeSide) => {
      const nx = edgeSide * rightFwd;
      const ny = edgeSide * rightLat;
      const rx = nx >= 0 ? frontR : backR;
      const ry = latR;
      const denom = Math.hypot(rx * nx, ry * ny) || 1;
      const dFwd = (rx * rx * nx) / denom;
      const dLat = (ry * ry * ny) / denom;
      const q = P(dFwd, dLat, zHipTop);
      return {
        u: hipP.u + (q.u - ref0.u),
        v: hipP.v + (q.v - ref0.v),
      };
    };

    let topL = projectRimOffset(-1);
    let topR = projectRimOffset(1);

    if (prone > 0.05) {
      const thighAxis = this._perp(hipP, kneeP);
      const rProneTop = Math.max(rTopLat * 1.18, rKnee * 1.45);
      const pTopL = {
        u: hipP.u - thighAxis.nx * rProneTop,
        v: hipP.v - thighAxis.ny * rProneTop,
      };
      const pTopR = {
        u: hipP.u + thighAxis.nx * rProneTop,
        v: hipP.v + thighAxis.ny * rProneTop,
      };
      const blend = Math.min(1, prone * 1.2);
      topL = {
        u: topL.u + (pTopL.u - topL.u) * blend,
        v: topL.v + (pTopL.v - topL.v) * blend,
      };
      topR = {
        u: topR.u + (pTopR.u - topR.u) * blend,
        v: topR.v + (pTopR.v - topR.v) * blend,
      };
    }

    const midTopU = (topL.u + topR.u) * 0.5;
    const midTopV = (topL.v + topR.v) * 0.5;

    const du1 = kneeP.u - midTopU;
    const dv1 = kneeP.v - midTopV;
    const len1 = Math.hypot(du1, dv1) || 1;

    const du2 = ankleP.u - kneeP.u;
    const dv2 = ankleP.v - kneeP.v;
    const len2 = Math.hypot(du2, dv2) || 1;

    const tu = du1 / len1 + du2 / len2;
    const tv = dv1 / len1 + dv2 / len2;
    const tLen = Math.hypot(tu, tv) || 1;

    const knRu = tv / tLen;
    const knRv = -tu / tLen;
    const anRu = dv2 / len2;
    const anRv = -du2 / len2;

    const kneeL = {
      u: kneeP.u - knRu * rKnee,
      v: kneeP.v - knRv * rKnee,
    };
    const kneeR = {
      u: kneeP.u + knRu * rKnee,
      v: kneeP.v + knRv * rKnee,
    };
    const ankleL = {
      u: ankleP.u - anRu * rAnkle,
      v: ankleP.v - anRv * rAnkle,
    };
    const ankleR = {
      u: ankleP.u + anRu * rAnkle,
      v: ankleP.v + anRv * rAnkle,
    };

    const ctrlThighL = {
      u: topL.u * 0.65 + kneeL.u * 0.35 + (topL.u - midTopU) * 0.06,
      v: topL.v * 0.6 + kneeL.v * 0.4,
    };
    const ctrlThighR = {
      u: topR.u * 0.65 + kneeR.u * 0.35 + (topR.u - midTopU) * 0.06,
      v: topR.v * 0.6 + kneeR.v * 0.4,
    };
    const ctrlShinL = {
      u: kneeL.u * 0.62 + ankleL.u * 0.38 + (kneeL.u - kneeP.u) * 0.08,
      v: kneeL.v * 0.58 + ankleL.v * 0.42,
    };
    const ctrlShinR = {
      u: kneeR.u * 0.62 + ankleR.u * 0.38 + (kneeR.u - kneeP.u) * 0.08,
      v: kneeR.v * 0.58 + ankleR.v * 0.42,
    };

    const angL = Math.atan2(ankleL.v - ankleP.v, ankleL.u - ankleP.u);
    const angR = Math.atan2(ankleR.v - ankleP.v, ankleR.u - ankleP.u);

    const buildPath = () => {
      ctx.beginPath();
      ctx.moveTo(topL.u, topL.v);
      ctx.lineTo(topR.u, topR.v);
      ctx.quadraticCurveTo(ctrlThighR.u, ctrlThighR.v, kneeR.u, kneeR.v);
      ctx.quadraticCurveTo(ctrlShinR.u, ctrlShinR.v, ankleR.u, ankleR.v);
      ctx.arc(ankleP.u, ankleP.v, rAnkle, angR, angL, false);
      ctx.quadraticCurveTo(ctrlShinL.u, ctrlShinL.v, kneeL.u, kneeL.v);
      ctx.quadraticCurveTo(ctrlThighL.u, ctrlThighL.v, topL.u, topL.v);
      ctx.closePath();
    };

    buildPath();
    ctx.fillStyle = pal.base;
    ctx.fill();

    ctx.save();
    buildPath();
    ctx.clip();
    const sTopU = topL.u + (topR.u - topL.u) * 0.7;
    const sTopV = topL.v + (topR.v - topL.v) * 0.7;
    const sKnU = kneeL.u + (kneeR.u - kneeL.u) * 0.7;
    const sKnV = kneeL.v + (kneeR.v - kneeL.v) * 0.7;
    const sAnU = ankleL.u + (ankleR.u - ankleL.u) * 0.7;
    const sAnV = ankleL.v + (ankleR.v - ankleL.v) * 0.7;
    const pad = Math.max(rTopLat, backR) + 0.05;

    ctx.fillStyle = pal.shadow;
    ctx.beginPath();
    ctx.moveTo(sTopU, sTopV - pad);
    ctx.lineTo(topR.u + pad, topR.v - pad);
    ctx.lineTo(kneeR.u + pad, kneeR.v);
    ctx.lineTo(ankleR.u + pad, ankleR.v + pad);
    ctx.lineTo(sAnU, sAnV + pad);
    ctx.lineTo(sKnU, sKnV);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    if (strokeW > 0 && pal.outline) {
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = strokeW;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(topR.u, topR.v);
      ctx.quadraticCurveTo(ctrlThighR.u, ctrlThighR.v, kneeR.u, kneeR.v);
      ctx.quadraticCurveTo(ctrlShinR.u, ctrlShinR.v, ankleR.u, ankleR.v);
      ctx.arc(ankleP.u, ankleP.v, rAnkle, angR, angL, false);
      ctx.quadraticCurveTo(ctrlShinL.u, ctrlShinL.v, kneeL.u, kneeL.v);
      ctx.quadraticCurveTo(ctrlThighL.u, ctrlThighL.v, topL.u, topL.v);
      ctx.stroke();
    }
  }

  _drawSmoothLimb(
    ctx,
    p0,
    p1,
    p2,
    r0,
    r1,
    r2,
    baseColor,
    shadowColor,
    outlineColor,
    strokeW,
    isArm = false,
    isNearSide = true,
  ) {
    const d01 = this._perp(p0, p1);
    const d12 = this._perp(p1, p2);
    const d02 = this._perp(p0, p2);

    let mx = d01.nx + d12.nx;
    let my = d01.ny + d12.ny;
    const mLen = Math.hypot(mx, my);
    if (mLen > 1e-4) {
      mx /= mLen;
      my /= mLen;
    } else {
      mx = d02.nx;
      my = d02.ny;
    }

    const n0x = d01.len > 1e-4 ? d01.nx : d02.nx;
    const n0y = d01.len > 1e-4 ? d01.ny : d02.ny;
    const n2x = d12.len > 1e-4 ? d12.nx : d02.nx;
    const n2y = d12.len > 1e-4 ? d12.ny : d02.ny;

    const L0 = { u: p0.u + n0x * r0, v: p0.v + n0y * r0 };
    const L1 = { u: p1.u + mx * r1, v: p1.v + my * r1 };
    const L2 = { u: p2.u + n2x * r2, v: p2.v + n2y * r2 };

    const R0 = { u: p0.u - n0x * r0, v: p0.v - n0y * r0 };
    const R1 = { u: p1.u - mx * r1, v: p1.v - my * r1 };
    const R2 = { u: p2.u - n2x * r2, v: p2.v - n2y * r2 };

    const L01 = this._lerpPt(L0, L1, 0.5);
    const L12 = this._lerpPt(L1, L2, 0.5);
    const R01 = this._lerpPt(R0, R1, 0.5);
    const R12 = this._lerpPt(R1, R2, 0.5);

    const buildPath = () => {
      ctx.beginPath();
      ctx.moveTo(L0.u, L0.v);
      ctx.lineTo(L01.u, L01.v);
      ctx.quadraticCurveTo(L1.u, L1.v, L12.u, L12.v);
      ctx.lineTo(L2.u, L2.v);
      ctx.arc(
        p2.u,
        p2.v,
        r2,
        Math.atan2(L2.v - p2.v, L2.u - p2.u),
        Math.atan2(R2.v - p2.v, R2.u - p2.u),
        true,
      );
      ctx.lineTo(R12.u, R12.v);
      ctx.quadraticCurveTo(R1.u, R1.v, R01.u, R01.v);
      ctx.lineTo(R0.u, R0.v);
      ctx.arc(
        p0.u,
        p0.v,
        r0,
        Math.atan2(R0.v - p0.v, R0.u - p0.u),
        Math.atan2(L0.v - p0.v, L0.u - p0.u),
        true,
      );
      ctx.closePath();
    };

    buildPath();
    ctx.fillStyle = baseColor;
    ctx.fill();

    ctx.save();
    buildPath();
    ctx.clip();
    ctx.fillStyle = shadowColor;
    ctx.globalAlpha = 0.58;
    ctx.beginPath();
    ctx.moveTo(p0.u - n0x * (r0 * 0.25), p0.v - n0y * (r0 * 0.25));
    ctx.lineTo(p1.u - mx * (r1 * 0.25), p1.v - my * (r1 * 0.25));
    ctx.lineTo(p2.u - n2x * (r2 * 0.25), p2.v - n2y * (r2 * 0.25));
    ctx.lineTo(R2.u - n2x * r2 * 0.5, R2.v - n2y * r2 * 0.5);
    ctx.lineTo(R1.u - mx * r1 * 0.5, R1.v - my * r1 * 0.5);
    ctx.lineTo(R0.u - n0x * r0 * 0.5, R0.v - n0y * r0 * 0.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    if (strokeW > 0 && outlineColor) {
      ctx.strokeStyle = outlineColor;
      ctx.lineWidth = strokeW;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.beginPath();
      if (isArm) {
        const startL = isNearSide ? this._lerpPt(L0, L1, 0.28) : L0;
        const startR = isNearSide ? this._lerpPt(R0, R1, 0.28) : R0;
        ctx.moveTo(startL.u, startL.v);
        ctx.lineTo(L01.u, L01.v);
        ctx.quadraticCurveTo(L1.u, L1.v, L12.u, L12.v);
        ctx.lineTo(L2.u, L2.v);
        ctx.moveTo(R2.u, R2.v);
        ctx.lineTo(R12.u, R12.v);
        ctx.quadraticCurveTo(R1.u, R1.v, R01.u, R01.v);
        ctx.lineTo(startR.u, startR.v);
      } else {
        ctx.moveTo(L0.u, L0.v);
        ctx.lineTo(L01.u, L01.v);
        ctx.quadraticCurveTo(L1.u, L1.v, L12.u, L12.v);
        ctx.lineTo(L2.u, L2.v);
        ctx.moveTo(R2.u, R2.v);
        ctx.lineTo(R12.u, R12.v);
        ctx.quadraticCurveTo(R1.u, R1.v, R01.u, R01.v);
        ctx.lineTo(R0.u, R0.v);
      }
      ctx.stroke();
    }
  }

  _drawCuteFoot(ctx, ankleP, heelP, toeP, footHalfW, pal, strokeW) {
    const dir = this._perp(heelP, toeP);
    const wHeel = footHalfW * 0.62;
    const wToe = footHalfW * 0.78;
    const archP = this._lerpPt(heelP, toeP, 0.55);

    ctx.fillStyle = pal.shadow;
    ctx.beginPath();
    ctx.moveTo(heelP.u + dir.nx * wHeel, heelP.v + dir.ny * wHeel);
    ctx.quadraticCurveTo(
      archP.u + dir.nx * wToe * 0.88,
      archP.v + dir.ny * wToe * 0.88,
      toeP.u + dir.nx * wToe,
      toeP.v + dir.ny * wToe,
    );
    ctx.arc(
      toeP.u,
      toeP.v,
      wToe,
      Math.atan2(dir.ny, dir.nx),
      Math.atan2(-dir.ny, -dir.nx),
      true,
    );
    ctx.quadraticCurveTo(
      archP.u - dir.nx * wToe * 0.88,
      archP.v - dir.ny * wToe * 0.88,
      heelP.u - dir.nx * wHeel,
      heelP.v - dir.ny * wHeel,
    );
    ctx.arc(
      heelP.u,
      heelP.v,
      wHeel,
      Math.atan2(-dir.ny, -dir.nx),
      Math.atan2(dir.ny, dir.nx),
      true,
    );
    ctx.closePath();
    ctx.fill();

    if (strokeW > 0 && pal.outline) {
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = strokeW * 0.88;
      ctx.stroke();
    }
  }

  _drawCuteHand(ctx, wristP, handP, handR, handLen, pal, strokeW) {
    const dir = this._perp(wristP, handP);
    const rot = Math.atan2(dir.uy, dir.ux);
    const rx = Math.max(handR, handLen * 0.54);
    const ry = handR * 0.84;

    ctx.save();
    ctx.translate(handP.u, handP.v);
    ctx.rotate(rot);
    ctx.fillStyle = pal.base;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    if (strokeW > 0 && pal.outline) {
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = strokeW * 0.85;
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawTorso3D(
    ctx,
    rims,
    neckBaseP,
    neckTopP,
    crotchP,
    chestCenterP,
    bustLP,
    bustRP,
    nippleLP,
    nippleRP,
    pelvisBaseP,
    pelvisTipP,
    testisLP,
    testisRP,
    props,
    facingCam,
    pal,
    strokeW,
    prone = 0,
  ) {
    const { shL, shR, chL, chR, buL, buR, waL, waR, hiL, hiR } = rims;

    // Vetor de coluna em tela: funciona tanto em pé quanto deitada no chão
    const sp = this._perp(chestCenterP, neckTopP);

    const nTopL = {
      u: neckTopP.u - sp.nx * props.neckR * 0.88 + sp.ux * props.neckR * 0.45,
      v: neckTopP.v - sp.ny * props.neckR * 0.88 + sp.uy * props.neckR * 0.45,
    };
    const nTopR = {
      u: neckTopP.u + sp.nx * props.neckR * 0.88 + sp.ux * props.neckR * 0.45,
      v: neckTopP.v + sp.ny * props.neckR * 0.88 + sp.uy * props.neckR * 0.45,
    };
    const nBaseL = {
      u: neckBaseP.u - sp.nx * props.neckR * 0.98,
      v: neckBaseP.v - sp.ny * props.neckR * 0.98,
    };
    const nBaseR = {
      u: neckBaseP.u + sp.nx * props.neckR * 0.98,
      v: neckBaseP.v + sp.ny * props.neckR * 0.98,
    };
    const shNeckMidL = {
      u: (nBaseL.u + shL.u) * 0.5,
      v: (nBaseL.v + shL.v) * 0.5,
    };
    const shNeckMidR = {
      u: (nBaseR.u + shR.u) * 0.5,
      v: (nBaseR.v + shR.v) * 0.5,
    };

    const hipCenterU = (hiL.u + hiR.u) * 0.5;
    const hipCenterV = (hiL.v + hiR.v) * 0.5;
    const cDist =
      (crotchP.u - hipCenterU) * sp.ux + (crotchP.v - hipCenterV) * sp.uy;

    const hipJoinL = {
      u: hiL.u * 0.94 + crotchP.u * 0.06 + sp.ux * (cDist * 0.82),
      v: hiL.v * 0.94 + crotchP.v * 0.06 + sp.uy * (cDist * 0.82),
    };
    const hipJoinR = {
      u: hiR.u * 0.94 + crotchP.u * 0.06 + sp.ux * (cDist * 0.82),
      v: hiR.v * 0.94 + crotchP.v * 0.06 + sp.uy * (cDist * 0.82),
    };

    const buildPath = () => {
      ctx.beginPath();
      ctx.moveTo(nTopL.u, nTopL.v);
      ctx.quadraticCurveTo(
        nBaseL.u,
        nBaseL.v,
        shNeckMidL.u,
        shNeckMidL.v,
      );
      ctx.quadraticCurveTo(shL.u, shL.v, chL.u, chL.v);
      ctx.quadraticCurveTo(
        (chL.u + buL.u) * 0.52,
        (chL.v + buL.v) * 0.48,
        buL.u,
        buL.v,
      );
      ctx.quadraticCurveTo(buL.u, (buL.v + waL.v) * 0.52, waL.u, waL.v);
      ctx.quadraticCurveTo(
        (waL.u + hiL.u) * 0.35 + hiL.u * 0.65,
        (waL.v + hiL.v) * 0.5 - sp.uy * 0.02,
        hipJoinL.u,
        hipJoinL.v,
      );
      ctx.quadraticCurveTo(
        (hipJoinL.u + crotchP.u) * 0.5,
        (hipJoinL.v + crotchP.v) * 0.5 - sp.uy * 0.004,
        crotchP.u,
        crotchP.v,
      );
      ctx.quadraticCurveTo(
        (hipJoinR.u + crotchP.u) * 0.5,
        (hipJoinR.v + crotchP.v) * 0.5 - sp.uy * 0.004,
        hipJoinR.u,
        hipJoinR.v,
      );
      ctx.quadraticCurveTo(
        (waR.u + hiR.u) * 0.35 + hiR.u * 0.65,
        (waR.v + hiR.v) * 0.5 - sp.uy * 0.02,
        waR.u,
        waR.v,
      );
      ctx.quadraticCurveTo(buR.u, (buR.v + waR.v) * 0.52, buR.u, buR.v);
      ctx.quadraticCurveTo(
        (chR.u + buR.u) * 0.52,
        (chR.v + buR.v) * 0.48,
        chR.u,
        chR.v,
      );
      ctx.quadraticCurveTo(shR.u, shR.v, shNeckMidR.u, shNeckMidR.v);
      ctx.quadraticCurveTo(nBaseR.u, nBaseR.v, nTopR.u, nTopR.v);
      ctx.closePath();
    };

    buildPath();
    ctx.fillStyle = pal.base;
    ctx.fill();

    ctx.save();
    buildPath();
    ctx.clip();

    ctx.fillStyle = pal.shadow;
    ctx.globalAlpha = 0.5;
    ctx.beginPath();
    ctx.moveTo(
      neckTopP.u + sp.nx * props.neckR * 0.35 + sp.ux * props.neckR * 0.6,
      neckTopP.v + sp.ny * props.neckR * 0.35 + sp.uy * props.neckR * 0.6,
    );
    ctx.lineTo(
      shR.u * 0.55 + neckBaseP.u * 0.45,
      chR.v * 0.55 + chR.v * 0.45,
    );
    ctx.quadraticCurveTo(
      waR.u * 0.65 + neckBaseP.u * 0.35,
      waR.v * 0.65 + (waL.v + waR.v) * 0.175,
      hipJoinR.u * 0.65 + crotchP.u * 0.35 - sp.ux * 0.04,
      hipJoinR.v * 0.65 + crotchP.v * 0.35 - sp.uy * 0.04,
    );
    ctx.lineTo(hiR.u + sp.nx * 0.08 - sp.ux * 0.04, hiR.v + sp.ny * 0.08 - sp.uy * 0.04);
    ctx.lineTo(
      shR.u + sp.nx * 0.08 + sp.ux * props.neckR,
      shR.v + sp.ny * 0.08 + sp.uy * props.neckR,
    );
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = pal.deepShadow;
    ctx.globalAlpha = 0.16;
    ctx.beginPath();
    ctx.ellipse(
      neckBaseP.u + sp.ux * props.neckR * 0.25,
      neckBaseP.v + sp.uy * props.neckR * 0.25,
      props.neckR * 1.1,
      props.neckR * 0.5,
      Math.atan2(sp.ny, sp.nx),
      0,
      Math.PI * 2,
    );
    ctx.fill();

    const showFrontChest = prone < 0.45;
    if (showFrontChest && props.bustActive && facingCam > -0.15) {
      const frontArcFade = Math.max(
        0,
        Math.min(1, (facingCam - 0.12) / 0.42),
      );
      const arcRx =
        props.bustRadius * (0.55 + Math.max(0, facingCam) * 0.45);
      const arcRy = props.bustRadius * 0.9;

      const drawBustAndNipple = (bp, np) => {
        const relDepth = bp.gDepth - chestCenterP.gDepth;
        if (relDepth <= 0.004) return;
        const visAlpha =
          Math.min(1, relDepth / 0.035) * (1 - prone * 2.0);

        if (frontArcFade > 0.02 && visAlpha > 0.01) {
          ctx.globalAlpha = visAlpha * frontArcFade * 0.52;
          ctx.strokeStyle = pal.deepShadow;
          ctx.lineWidth = Math.max(
            strokeW * 1.15,
            props.bustRadius * 0.16,
          );
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.ellipse(
            bp.u,
            bp.v + props.bustRadius * 0.16,
            arcRx,
            arcRy,
            0,
            0.24 * Math.PI,
            0.78 * Math.PI,
          );
          ctx.stroke();
        }

        if (props.showNipples && visAlpha > 0.01) {
          const nRel = np.gDepth - chestCenterP.gDepth;
          if (nRel > 0.008) {
            const foreshorten = Math.max(
              0.22,
              Math.min(1, 0.22 + Math.max(0, facingCam) * 0.78),
            );
            const arRx = props.areolaRadius * foreshorten;
            const arRy = props.areolaRadius;

            ctx.globalAlpha = visAlpha * 0.72;
            ctx.fillStyle = pal.shadow;
            ctx.beginPath();
            ctx.ellipse(np.u, np.v, arRx, arRy, 0, 0, Math.PI * 2);
            ctx.fill();

            ctx.globalAlpha = visAlpha * 0.85;
            ctx.fillStyle = pal.deepShadow;
            ctx.beginPath();
            ctx.ellipse(
              np.u,
              np.v,
              arRx * 0.42,
              arRy * 0.42,
              0,
              0,
              Math.PI * 2,
            );
            ctx.fill();
          }
        }
      };

      drawBustAndNipple(bustLP, nippleLP);
      drawBustAndNipple(bustRP, nippleRP);
    } else if (showFrontChest && props.showNipples && facingCam > -0.1) {
      const foreshorten = Math.max(
        0.22,
        Math.min(1, 0.22 + Math.max(0, facingCam) * 0.78),
      );
      for (const np of [nippleLP, nippleRP]) {
        if (np.gDepth - chestCenterP.gDepth <= 0.008) continue;
        ctx.globalAlpha = 0.65 * (1 - prone * 2.0);
        ctx.fillStyle = pal.shadow;
        ctx.beginPath();
        ctx.ellipse(
          np.u,
          np.v,
          props.areolaRadius * foreshorten,
          props.areolaRadius,
          0,
          0,
          Math.PI * 2,
        );
        ctx.fill();
        ctx.fillStyle = pal.deepShadow;
        ctx.beginPath();
        ctx.ellipse(
          np.u,
          np.v,
          props.areolaRadius * 0.42 * foreshorten,
          props.areolaRadius * 0.42,
          0,
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }
    }

    ctx.restore();

    if (strokeW > 0 && pal.outline) {
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = strokeW;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";

      ctx.beginPath();
      ctx.moveTo(nTopL.u, nTopL.v);
      ctx.quadraticCurveTo(
        nBaseL.u,
        nBaseL.v,
        shNeckMidL.u,
        shNeckMidL.v,
      );
      ctx.quadraticCurveTo(shL.u, shL.v, chL.u, chL.v);
      ctx.quadraticCurveTo(
        (chL.u + buL.u) * 0.52,
        (chL.v + buL.v) * 0.48,
        buL.u,
        buL.v,
      );
      ctx.quadraticCurveTo(buL.u, (buL.v + waL.v) * 0.52, waL.u, waL.v);
      ctx.quadraticCurveTo(
        (waL.u + hiL.u) * 0.35 + hiL.u * 0.65,
        (waL.v + hiL.v) * 0.5 - sp.uy * 0.02,
        hipJoinL.u,
        hipJoinL.v,
      );

      ctx.moveTo(nTopR.u, nTopR.v);
      ctx.quadraticCurveTo(
        nBaseR.u,
        nBaseR.v,
        shNeckMidR.u,
        shNeckMidR.v,
      );
      ctx.quadraticCurveTo(shR.u, shR.v, chR.u, chR.v);
      ctx.quadraticCurveTo(
        (chR.u + buR.u) * 0.52,
        (chR.v + buR.v) * 0.48,
        buR.u,
        buR.v,
      );
      ctx.quadraticCurveTo(buR.u, (buR.v + waR.v) * 0.52, waR.u, waR.v);
      ctx.quadraticCurveTo(
        (waR.u + hiR.u) * 0.35 + hiR.u * 0.65,
        (waR.v + hiR.v) * 0.5 - sp.uy * 0.02,
        hipJoinR.u,
        hipJoinR.v,
      );
      ctx.stroke();

      const frontFactor = Math.abs(facingCam);
      if (
        prone < 0.4 &&
        frontFactor > 0.25 &&
        (!props.showPelvicAnatomy || facingCam <= -0.15)
      ) {
        ctx.save();
        ctx.globalAlpha = Math.min(1, (frontFactor - 0.25) / 0.45);
        ctx.beginPath();
        ctx.moveTo(
          crotchP.u - sp.nx * props.hipHalfW * 0.22 + sp.ux * 0.008,
          crotchP.v - sp.ny * props.hipHalfW * 0.22 + sp.uy * 0.008,
        );
        ctx.quadraticCurveTo(
          crotchP.u - sp.ux * 0.006,
          crotchP.v - sp.uy * 0.006,
          crotchP.u + sp.nx * props.hipHalfW * 0.22 + sp.ux * 0.008,
          crotchP.v + sp.ny * props.hipHalfW * 0.22 + sp.uy * 0.008,
        );
        ctx.stroke();
        ctx.restore();
      }
    }

    if (showFrontChest && props.showPelvicAnatomy && facingCam > -0.12) {
      const vis = Math.min(1, (facingCam + 0.12) * 3.0) * (1 - prone * 2.0);
      if (vis > 0.01) {
        const tRad = props.pelvicR * 0.9;
        ctx.save();
        ctx.globalAlpha = vis;

        const drawTestis = (tp) => {
          ctx.fillStyle = pal.shadow;
          ctx.beginPath();
          ctx.arc(tp.u, tp.v, tRad, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = pal.base;
          ctx.beginPath();
          ctx.arc(
            tp.u - tRad * 0.14,
            tp.v - tRad * 0.14,
            tRad * 0.72,
            0,
            Math.PI * 2,
          );
          ctx.fill();

          if (strokeW > 0 && pal.outline) {
            ctx.strokeStyle = pal.outline;
            ctx.lineWidth = strokeW * 0.72;
            ctx.beginPath();
            ctx.arc(tp.u, tp.v, tRad, 0.15 * Math.PI, 0.88 * Math.PI);
            ctx.stroke();
          }
        };

        if (testisLP.gDepth <= testisRP.gDepth) {
          drawTestis(testisLP);
          drawTestis(testisRP);
        } else {
          drawTestis(testisRP);
          drawTestis(testisLP);
        }

        this._drawSmoothLimb(
          ctx,
          pelvisBaseP,
          this._lerpPt(pelvisBaseP, pelvisTipP, 0.5),
          pelvisTipP,
          props.pelvicR,
          props.pelvicR * 0.95,
          props.pelvicR * 0.86,
          pal.base,
          pal.shadow,
          pal.outline,
          strokeW * 0.8,
          true,
          true,
        );

        if (strokeW > 0 && pal.outline) {
          ctx.strokeStyle = pal.outline;
          ctx.lineWidth = strokeW * 0.72;
          ctx.beginPath();
          ctx.arc(
            pelvisTipP.u,
            pelvisTipP.v,
            props.pelvicR * 0.86,
            0.1 * Math.PI,
            0.9 * Math.PI,
          );
          ctx.stroke();
        }

        ctx.restore();
      }
    }
  }

  _drawAnimeHead(ctx, headP, headRx, headRy, fem, pal, strokeW) {
    const cx = headP.u;
    const cy = headP.v;
    const topY = cy - headRy * 0.96;
    const cheekY = cy + headRy * 0.2;
    const chinY = cy + headRy * 0.94;
    const cheekW = headRx * (1.02 - fem * 0.03);
    const chinW = headRx * (0.34 - fem * 0.13);

    const buildHeadPath = () => {
      ctx.beginPath();
      ctx.moveTo(cx, topY);
      ctx.bezierCurveTo(
        cx - headRx * 0.92,
        topY,
        cx - cheekW * 1.05,
        cy - headRy * 0.28,
        cx - cheekW,
        cheekY,
      );
      ctx.quadraticCurveTo(
        cx - cheekW * 0.72,
        chinY - headRy * 0.12,
        cx - chinW,
        chinY - headRy * 0.02,
      );
      ctx.quadraticCurveTo(
        cx,
        chinY + headRy * 0.05,
        cx + chinW,
        chinY - headRy * 0.02,
      );
      ctx.quadraticCurveTo(
        cx + cheekW * 0.72,
        chinY - headRy * 0.12,
        cx + cheekW,
        cheekY,
      );
      ctx.bezierCurveTo(
        cx + cheekW * 1.05,
        cy - headRy * 0.28,
        cx + headRx * 0.92,
        topY,
        cx,
        topY,
      );
      ctx.closePath();
    };

    buildHeadPath();
    ctx.fillStyle = pal.base;
    ctx.fill();

    ctx.save();
    buildHeadPath();
    ctx.clip();
    ctx.fillStyle = pal.shadow;
    ctx.globalAlpha = 0.4;
    ctx.beginPath();
    ctx.ellipse(
      cx + headRx * 0.78,
      cy + headRy * 0.16,
      headRx * 0.55,
      headRy * 0.95,
      0.1,
      0,
      Math.PI * 2,
    );
    ctx.fill();
    ctx.restore();

    if (strokeW > 0 && pal.outline) {
      buildHeadPath();
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = strokeW;
      ctx.lineJoin = "round";
      ctx.stroke();
    }
  }

  _drawAnimeFace(
    ctx,
    headP,
    eyeLP,
    eyeRP,
    mouthP,
    headRx,
    headRy,
    facingCam,
    isBlinking,
    fem,
    pal,
    strokeW,
  ) {
    if (facingCam <= -0.15) return;

    const foreshorten = Math.max(
      0.32,
      Math.min(1, 0.34 + Math.max(0, facingCam) * 0.66),
    );
    const eyeW = headRx * (0.19 + fem * 0.02) * foreshorten;
    const eyeH = headRy * (0.18 + fem * 0.03);

    const drawEye = (ep, isRightSide) => {
      if (ep.gDepth < headP.gDepth + headRx * 0.14) return;

      if (isBlinking) {
        ctx.strokeStyle = pal.eyePupil;
        ctx.lineWidth = Math.max(strokeW * 1.4, eyeH * 0.22);
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(ep.u - eyeW * 1.05, ep.v + eyeH * 0.12);
        ctx.quadraticCurveTo(
          ep.u,
          ep.v - eyeH * 0.22,
          ep.u + eyeW * 1.05,
          ep.v + eyeH * 0.12,
        );
        ctx.stroke();
        return;
      }

      ctx.fillStyle = pal.eyeSclera;
      ctx.beginPath();
      ctx.ellipse(ep.u, ep.v, eyeW, eyeH, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = pal.eyeIris;
      ctx.beginPath();
      ctx.ellipse(
        ep.u + (isRightSide ? -eyeW * 0.05 : eyeW * 0.05),
        ep.v + eyeH * 0.05,
        eyeW * 0.72,
        eyeH * 0.8,
        0,
        0,
        Math.PI * 2,
      );
      ctx.fill();

      ctx.fillStyle = pal.eyePupil;
      ctx.beginPath();
      ctx.ellipse(
        ep.u + (isRightSide ? -eyeW * 0.05 : eyeW * 0.05),
        ep.v + eyeH * 0.07,
        eyeW * 0.38,
        eyeH * 0.44,
        0,
        0,
        Math.PI * 2,
      );
      ctx.fill();

      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(
        ep.u - eyeW * 0.26,
        ep.v - eyeH * 0.34,
        Math.max(eyeW, eyeH) * 0.21,
        0,
        Math.PI * 2,
      );
      ctx.arc(
        ep.u + eyeW * 0.22,
        ep.v + eyeH * 0.26,
        Math.max(eyeW, eyeH) * 0.1,
        0,
        Math.PI * 2,
      );
      ctx.fill();

      ctx.strokeStyle = pal.eyePupil;
      ctx.lineWidth = Math.max(strokeW * 1.35, eyeH * 0.2);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.ellipse(
        ep.u,
        ep.v - eyeH * 0.06,
        eyeW * 1.06,
        eyeH * 0.92,
        0,
        Math.PI * 1.12,
        Math.PI * 1.88,
      );
      ctx.stroke();
    };

    if (facingCam > 0.1) {
      ctx.fillStyle = "rgba(148, 163, 184, 0.30)";
      if (eyeLP.gDepth >= headP.gDepth + headRx * 0.14) {
        ctx.beginPath();
        ctx.ellipse(
          eyeLP.u - eyeW * 0.15,
          eyeLP.v + eyeH * 1.32,
          eyeW * 0.82,
          eyeH * 0.3,
          0,
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }
      if (eyeRP.gDepth >= headP.gDepth + headRx * 0.14) {
        ctx.beginPath();
        ctx.ellipse(
          eyeRP.u + eyeW * 0.15,
          eyeRP.v + eyeH * 1.32,
          eyeW * 0.82,
          eyeH * 0.3,
          0,
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }
    }

    drawEye(eyeLP, false);
    drawEye(eyeRP, true);

    if (facingCam > 0.15 && mouthP) {
      const mW = headRx * 0.11 * foreshorten;
      ctx.strokeStyle = pal.deepShadow;
      ctx.lineWidth = Math.max(strokeW * 0.85, headRx * 0.028);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(mouthP.u - mW, mouthP.v);
      ctx.quadraticCurveTo(
        mouthP.u,
        mouthP.v + headRy * 0.032,
        mouthP.u + mW,
        mouthP.v,
      );
      ctx.stroke();
    }
  }

  _hairlineYFrac(alpha) {
    const a = Math.abs(alpha);
    if (a <= 0.95) {
      const norm = a / 0.95;
      const wave = Math.cos(alpha * 7.0) * 0.055 * (1 - norm * norm);
      return -0.24 + wave;
    }
    if (a <= 1.9) {
      const t = (a - 0.95) / (1.9 - 0.95);
      const s = t * t * (3 - 2 * t);
      return -0.24 + s * 0.8;
    }
    return 0.56;
  }

  _drawSingleSideLock3D(
    ctx,
    headP,
    sideAngle,
    rightFwd,
    rightLat,
    facingCam,
    sideCam,
    headRx,
    headRy,
    hairDropLen,
    pal,
    strokeW,
  ) {
    const nx = Math.cos(sideAngle);
    const ny = Math.sin(sideAngle);
    const uFrac = nx * rightFwd + ny * rightLat;
    const depthFrac = nx * facingCam + ny * sideCam;

    const Rh = headRx * 1.07;
    const rootU = headP.u + uFrac * Rh;
    const rootV = headP.v - headRy * 0.24;
    const lockLen = Math.min(
      headRy * 1.42,
      hairDropLen * 0.62 + headRy * 0.62,
    );
    const tipU = rootU - uFrac * headRx * 0.08;
    const tipV = rootV + lockLen;

    const widthScale = 0.55 + Math.max(0, depthFrac) * 0.45;
    const wRoot = headRx * 0.16 * widthScale;

    ctx.fillStyle = pal.hairBase;
    ctx.beginPath();
    ctx.moveTo(rootU - wRoot, rootV);
    ctx.quadraticCurveTo(
      rootU - wRoot * 1.15,
      (rootV + tipV) * 0.54,
      tipU,
      tipV,
    );
    ctx.quadraticCurveTo(
      rootU + wRoot * 1.15,
      (rootV + tipV) * 0.5,
      rootU + wRoot,
      rootV,
    );
    ctx.closePath();
    ctx.fill();

    if (strokeW > 0 && pal.outline) {
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = strokeW * 0.78;
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(rootU - wRoot * 0.92, rootV + headRy * 0.24);
      ctx.quadraticCurveTo(
        rootU - wRoot * 1.15,
        (rootV + tipV) * 0.54,
        tipU,
        tipV,
      );
      ctx.quadraticCurveTo(
        rootU + wRoot * 1.15,
        (rootV + tipV) * 0.5,
        rootU + wRoot * 0.92,
        rootV + headRy * 0.24,
      );
      ctx.stroke();
    }
  }

  _drawBackHair3D(
    ctx,
    headP,
    templeBackLP,
    templeBackRP,
    occiputP,
    hairBotLP,
    hairBotRP,
    hairBotCenterP,
    headRx,
    headRy,
    hairStyle,
    hairCfg,
    swayU,
    pal,
    strokeW,
  ) {
    if (hairStyle === "short" && !hairCfg.backDrape) return;

    if (hairCfg.tied) {
      const bunU = occiputP.u;
      const bunV = occiputP.v - headRy * 0.06;
      ctx.fillStyle = pal.hairBase;
      ctx.beginPath();
      ctx.arc(bunU, bunV, headRx * 0.4, 0, Math.PI * 2);
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(bunU - headRx * 0.24, bunV);
      ctx.quadraticCurveTo(
        hairBotCenterP.u - headRx * 0.36 + swayU * 0.5,
        (bunV + hairBotCenterP.v) * 0.5,
        hairBotCenterP.u + swayU,
        hairBotCenterP.v,
      );
      ctx.quadraticCurveTo(
        hairBotCenterP.u + headRx * 0.36 + swayU * 0.5,
        (bunV + hairBotCenterP.v) * 0.5,
        bunU + headRx * 0.24,
        bunV,
      );
      ctx.closePath();
      ctx.fill();

      if (strokeW > 0 && pal.outline) {
        ctx.strokeStyle = pal.outline;
        ctx.lineWidth = strokeW * 0.85;
        ctx.stroke();
      }
      return;
    }

    const topLeftU = Math.min(templeBackLP.u, templeBackRP.u, occiputP.u);
    const topRightU = Math.max(
      templeBackLP.u,
      templeBackRP.u,
      occiputP.u,
    );
    const topV = headP.v + headRy * 0.04;

    const botLeftU =
      Math.min(hairBotLP.u, hairBotRP.u, hairBotCenterP.u) + swayU;
    const botRightU =
      Math.max(hairBotLP.u, hairBotRP.u, hairBotCenterP.u) + swayU;
    const botMidU = (botLeftU + botRightU) * 0.5;
    const botV = Math.max(headP.v + headRy * 0.72, hairBotCenterP.v);

    const buildBackPath = () => {
      ctx.beginPath();
      ctx.moveTo(topLeftU, topV);
      ctx.lineTo(topRightU, topV);
      ctx.quadraticCurveTo(
        (topRightU + botRightU) * 0.5 + swayU * 0.3,
        (topV + botV) * 0.5,
        botRightU,
        botV,
      );
      ctx.quadraticCurveTo(botMidU, botV + headRy * 0.14, botLeftU, botV);
      ctx.quadraticCurveTo(
        (topLeftU + botLeftU) * 0.5 + swayU * 0.3,
        (topV + botV) * 0.5,
        topLeftU,
        topV,
      );
      ctx.closePath();
    };

    buildBackPath();
    ctx.fillStyle = pal.hairBase;
    ctx.fill();

    ctx.save();
    buildBackPath();
    ctx.clip();
    ctx.fillStyle = pal.hairDark;
    ctx.globalAlpha = 0.22;
    ctx.fillRect(
      Math.min(topLeftU, botLeftU) - 0.1,
      headP.v + headRy * 0.55,
      Math.max(topRightU, botRightU) - Math.min(topLeftU, botLeftU) + 0.2,
      botV - headP.v,
    );
    ctx.restore();

    if (strokeW > 0 && pal.outline) {
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = strokeW * 0.88;
      ctx.beginPath();
      ctx.moveTo(topRightU, topV);
      ctx.quadraticCurveTo(
        (topRightU + botRightU) * 0.5 + swayU * 0.3,
        (topV + botV) * 0.5,
        botRightU,
        botV,
      );
      ctx.quadraticCurveTo(botMidU, botV + headRy * 0.14, botLeftU, botV);
      ctx.quadraticCurveTo(
        (topLeftU + botLeftU) * 0.5 + swayU * 0.3,
        (topV + botV) * 0.5,
        topLeftU,
        topV,
      );
      ctx.stroke();
    }
  }

  _drawHairCap3D(
    ctx,
    headP,
    rightFwd,
    rightLat,
    facingCam,
    sideCam,
    foreheadP,
    headRx,
    headRy,
    hairStyle,
    hairCfg,
    pal,
    strokeW,
  ) {
    const cx = headP.u;
    const cy = headP.v;
    const Rh = headRx * 1.1;
    const Rv = headRy * 1.07;

    const hairlinePts = [];
    const steps = 26;
    for (let i = 0; i <= steps; i++) {
      const phi = Math.PI * (1 - i / steps);
      const uFrac = Math.cos(phi);
      const depthFrac = Math.sin(phi);
      const nx = uFrac * rightFwd + depthFrac * facingCam;
      const ny = uFrac * rightLat + depthFrac * sideCam;
      const alpha = Math.atan2(ny, nx);
      const yF = this._hairlineYFrac(alpha);

      hairlinePts.push({
        u: cx + uFrac * Rh,
        v: cy + yF * Rv + depthFrac * headRy * 0.04,
      });
    }

    const leftRim = hairlinePts[0];
    const rightRim = hairlinePts[hairlinePts.length - 1];

    ctx.fillStyle = pal.hairBase;
    ctx.beginPath();
    ctx.moveTo(leftRim.u, leftRim.v);
    for (let i = 1; i < hairlinePts.length; i++) {
      ctx.lineTo(hairlinePts[i].u, hairlinePts[i].v);
    }

    if (rightRim.v > cy) {
      ctx.lineTo(cx + Rh, cy);
    }
    const domeSteps = 16;
    for (let i = 1; i < domeSteps; i++) {
      const t = (Math.PI * i) / domeSteps;
      ctx.lineTo(cx + Math.cos(t) * Rh, cy - Math.sin(t) * Rv);
    }
    if (leftRim.v > cy) {
      ctx.lineTo(cx - Rh, cy);
    }
    ctx.closePath();
    ctx.fill();

    const sheenShift = (foreheadP.u - cx) * 0.25;
    ctx.strokeStyle = pal.hairLight;
    ctx.lineWidth = Math.max(headRy * 0.11, 0.008);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.ellipse(
      cx + sheenShift,
      cy - headRy * 0.56,
      headRx * 0.5,
      headRy * 0.14,
      0,
      Math.PI * 1.15,
      Math.PI * 1.85,
    );
    ctx.stroke();

    if (strokeW > 0 && pal.outline) {
      const mergeBackSeam =
        facingCam <= -0.25 && hairStyle !== "short" && !hairCfg.tied;
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = strokeW * 0.88;
      ctx.lineJoin = "round";
      ctx.beginPath();
      if (!mergeBackSeam) {
        ctx.moveTo(leftRim.u, leftRim.v);
        for (let i = 1; i < hairlinePts.length; i++) {
          ctx.lineTo(hairlinePts[i].u, hairlinePts[i].v);
        }
      } else {
        ctx.moveTo(rightRim.u, rightRim.v);
      }
      if (rightRim.v > cy) {
        ctx.lineTo(cx + Rh, cy);
      }
      for (let i = 1; i < domeSteps; i++) {
        const t = (Math.PI * i) / domeSteps;
        ctx.lineTo(cx + Math.cos(t) * Rh, cy - Math.sin(t) * Rv);
      }
      if (leftRim.v > cy) {
        ctx.lineTo(cx - Rh, cy);
      }
      ctx.lineTo(leftRim.u, leftRim.v);
      ctx.stroke();
    }
  }

  render(ctx, player, scale) {
    const props = player.bodyMorph.computeProportions();
    const pal = props.traits.palette;
    const anim = player.anim;
    const pose = anim.pose || {};
    const h = props.hScale;

    const cosA = Math.cos(player.angle);
    const sinA = Math.sin(player.angle);

    const facingCam =
      cosA * PERSPECTIVE.SIN_YAW + sinA * PERSPECTIVE.COS_YAW;
    const sideCam =
      -sinA * PERSPECTIVE.SIN_YAW + cosA * PERSPECTIVE.COS_YAW;

    const rightFwd =
      cosA * PERSPECTIVE.COS_YAW - sinA * PERSPECTIVE.SIN_YAW;
    const rightLat =
      -sinA * PERSPECTIVE.COS_YAW - cosA * PERSPECTIVE.SIN_YAW;

    const prone = Math.max(0, Math.min(1, pose.prone ?? 0));
    const pelvisZ = (pose.pelvisZ ?? 0) * h;
    const pelvisLat = (pose.pelvisLat ?? 0) * h;
    const pelvisYaw = pose.pelvisYaw ?? 0;
    const pelvisRoll = pose.pelvisRoll ?? 0;
    const torsoPitch = pose.torsoPitch ?? 0;
    const torsoYaw = pose.torsoYaw ?? 0;
    const totalHeadPitch = (pose.headPitch ?? 0) + (anim.headLookPitch ?? 0);
    const totalHeadYaw = (pose.headYaw ?? 0) + (anim.headLookYaw ?? 0);
    const hairSway = (pose.hairSway ?? 0) * h;
    const hairLift = (pose.hairLift ?? 0) * h;
    const breathVal =
      pose.breath !== undefined
        ? pose.breath
        : 0.5 + 0.5 * Math.sin(anim.breathPhase);
    const breath = (breathVal - 0.5) * 0.008 * h;

    const P = (fwd, lat, z) =>
      this._projectLocal(fwd, lat, z, cosA, sinA, 0, 0);

    // Projeção da coluna: suporta inclinação suave ao andar e inclinação completa até o chão (prone)
    const spineH = Math.max(0.1, props.zShoulder - props.zHip);
    const zDropFactor = 0.5 + 0.5 * prone;
    const getSpineFrame = (z) => {
      const dz = Math.max(0, z - props.zHip);
      const tSpine = Math.min(1.15, dz / spineH);
      const yaw = pelvisYaw + (torsoYaw - pelvisYaw) * Math.min(1, tSpine);
      const roll = pelvisRoll * (1 - tSpine * 1.25);
      const fwdOff = dz * Math.sin(torsoPitch);
      const latOff = pelvisLat * (1 - tSpine * 0.25);
      const zOff = pelvisZ - dz * (1 - Math.cos(torsoPitch)) * zDropFactor;
      return { yaw, roll, fwdOff, latOff, zOff };
    };

    const PTorso = (fwd, lat, z) => {
      const sf = getSpineFrame(z);
      const cy = Math.cos(sf.yaw);
      const sy = Math.sin(sf.yaw);
      return P(
        sf.fwdOff + fwd * cy - lat * sy,
        sf.latOff + fwd * sy + lat * cy,
        Math.max(
          prone > 0.3 ? 0.03 * h : -99,
          z + sf.zOff + lat * Math.sin(-sf.roll),
        ),
      );
    };

    // Direção perpendicular à coluna em tela para que o contorno do tronco nunca achate quando deitada
    let rimRightFwd = rightFwd;
    let rimRightLat = rightLat;
    if (prone > 0.01) {
      const spWX = cosA * Math.sin(torsoPitch);
      const spWY = sinA * Math.sin(torsoPitch);
      const spWZ = Math.cos(torsoPitch);
      const spU = PERSPECTIVE.A * spWX + PERSPECTIVE.C * spWY;
      const spV =
        PERSPECTIVE.B * spWX +
        PERSPECTIVE.D * spWY -
        spWZ * PERSPECTIVE.SIN_PITCH;
      const spLen = Math.hypot(spU, spV);
      if (spLen > 1e-4) {
        const sU = -spV / spLen;
        const sV = spU / spLen;
        const g = PERSPECTIVE.screenOffsetToWorld(sU, sV);
        const gLen = Math.hypot(g.dx, g.dy) || 1;
        const gx = g.dx / gLen;
        const gy = g.dy / gLen;
        rimRightFwd = gx * cosA + gy * sinA;
        rimRightLat = -gx * sinA + gy * cosA;
      }
    }

    const cosPitchAbs = Math.max(0.28, Math.abs(Math.cos(torsoPitch)));
    const rim = (fwdDepth, backDepth, latRadius, z, sideDir) => {
      const sf = getSpineFrame(z);
      const dirFwd = sideDir * rimRightFwd;
      const dirLat = sideDir * rimRightLat;
      const cy = Math.cos(sf.yaw);
      const sy = Math.sin(sf.yaw);
      const localDirFwd = dirFwd * cy + dirLat * sy;
      const localDirLat = -dirFwd * sy + dirLat * cy;
      const effFwd = fwdDepth * cosPitchAbs + 0.045 * h * (1 - cosPitchAbs);
      const effBack =
        backDepth * cosPitchAbs + 0.045 * h * (1 - cosPitchAbs);
      const activeFwd = localDirFwd >= 0 ? effFwd : effBack;
      const denom =
        Math.hypot(activeFwd * localDirFwd, latRadius * localDirLat) || 1;
      const lFwd = (activeFwd * activeFwd * localDirFwd) / denom;
      const lLat = (latRadius * latRadius * localDirLat) / denom;
      return P(
        sf.fwdOff + lFwd * cy - lLat * sy,
        sf.latOff + lFwd * sy + lLat * cy,
        Math.max(
          prone > 0.3 ? 0.03 * h : -99,
          z + sf.zOff + lLat * Math.sin(-sf.roll),
        ),
      );
    };

    const neckR = props.neckR ?? 0.038 * h;
    const shFwd = Math.max(neckR * 1.16, props.chestFwd * 0.58);
    const shBack = Math.max(neckR * 1.1, props.chestBack * 0.68);

    // --- 1. Tronco ---
    const rims = {
      shL: rim(
        shFwd,
        shBack,
        props.shoulderHalfSpan * 0.92,
        props.zShoulder + breath,
        -1,
      ),
      shR: rim(
        shFwd,
        shBack,
        props.shoulderHalfSpan * 0.92,
        props.zShoulder + breath,
        1,
      ),
      chL: rim(
        props.chestFwd,
        props.chestBack,
        props.chestHalfW,
        props.zChest + breath,
        -1,
      ),
      chR: rim(
        props.chestFwd,
        props.chestBack,
        props.chestHalfW,
        props.zChest + breath,
        1,
      ),
      buL: rim(
        props.bustFwd,
        props.chestBack * 0.94,
        props.chestHalfW * 0.96,
        props.zBust + breath,
        -1,
      ),
      buR: rim(
        props.bustFwd,
        props.chestBack * 0.94,
        props.chestHalfW * 0.96,
        props.zBust + breath,
        1,
      ),
      waL: rim(
        props.waistFwd,
        props.waistBack,
        props.waistHalfW,
        props.zWaist + breath * 0.4,
        -1,
      ),
      waR: rim(
        props.waistFwd,
        props.waistBack,
        props.waistHalfW,
        props.zWaist + breath * 0.4,
        1,
      ),
      hiL: rim(
        props.pelvisFwd,
        props.pelvisBack * 0.92,
        props.hipHalfW,
        props.zPelvis,
        -1,
      ),
      hiR: rim(
        props.pelvisFwd,
        props.pelvisBack * 0.92,
        props.hipHalfW,
        props.zPelvis,
        1,
      ),
    };

    const chestCenterP = PTorso(0, 0, props.zBust + breath);
    const bustFwdPos = props.bustFwd * 0.76;
    const bustLP = PTorso(
      bustFwdPos,
      -props.bustLatOffset,
      props.zBust - props.bustRadius * 0.18 + breath,
    );
    const bustRP = PTorso(
      bustFwdPos,
      props.bustLatOffset,
      props.zBust - props.bustRadius * 0.18 + breath,
    );

    const nippleFwd = props.bustFwd * 0.88;
    const nippleZ =
      props.zBust -
      (props.bustActive ? props.bustRadius * 0.04 : 0) +
      breath;
    const nippleLP = PTorso(nippleFwd, -props.bustLatOffset, nippleZ);
    const nippleRP = PTorso(nippleFwd, props.bustLatOffset, nippleZ);

    const crotchP = PTorso(props.pelvisFwd * 0.46, 0, props.zCrotch);
    const pelvisBaseP = PTorso(
      props.pelvisFwd * 0.76,
      0,
      props.zCrotch + 0.042 * h,
    );
    const pelvisTipP = PTorso(
      props.pelvisFwd * 1.02,
      0,
      props.zCrotch + 0.032 * h - props.pelvicLen,
    );
    const testisLP = PTorso(
      props.pelvisFwd * 0.7,
      -props.pelvicR * 0.82,
      props.zCrotch + 0.014 * h,
    );
    const testisRP = PTorso(
      props.pelvisFwd * 0.7,
      props.pelvicR * 0.82,
      props.zCrotch + 0.014 * h,
    );

    const neckBaseP = PTorso(0.002, 0, props.zNeckBase + breath);
    const neckTopP = PTorso(0.006, 0, props.zNeckTop + breath);

    // --- 2. Base 3D Unificada da Cabeça + Rosto + Cabelo ---
    const headPitchWorld = torsoPitch + totalHeadPitch;
    const headNeckFwd =
      0.008 + Math.sin(headPitchWorld) * props.headRy * 0.12;
    const headSf = getSpineFrame(props.zHeadCenter + breath);
    const headCosS = Math.cos(headSf.yaw);
    const headSinS = Math.sin(headSf.yaw);
    const headZFinal = Math.max(
      prone > 0.3 ? props.headRx * 0.92 : -99,
      props.zHeadCenter + breath + headSf.zOff,
    );
    const headP = P(
      headSf.fwdOff + headNeckFwd * headCosS,
      headSf.latOff + headNeckFwd * headSinS,
      headZFinal,
    );

    // Base ortonormal 3D da cabeça (em pé = idêntico ao yaw do mundo; deitada = segue a inclinação do tronco)
    const sinTP = Math.sin(torsoPitch * prone);
    const cosTP = Math.cos(torsoPitch * prone);
    const up3 = { x: cosA * sinTP, y: sinA * sinTP, z: cosTP };
    const fwd0 = { x: cosA * cosTP, y: sinA * cosTP, z: -sinTP };
    const lat0 = { x: -sinA, y: cosA, z: 0 };

    const cosHY = Math.cos(totalHeadYaw);
    const sinHY = Math.sin(totalHeadYaw);
    const fwd3 = {
      x: fwd0.x * cosHY + lat0.x * sinHY,
      y: fwd0.y * cosHY + lat0.y * sinHY,
      z: fwd0.z * cosHY + lat0.z * sinHY,
    };
    const lat3 = {
      x: -fwd0.x * sinHY + lat0.x * cosHY,
      y: -fwd0.y * sinHY + lat0.y * cosHY,
      z: -fwd0.z * sinHY + lat0.z * cosHY,
    };

    const upU = PERSPECTIVE.A * up3.x + PERSPECTIVE.C * up3.y;
    const upV =
      PERSPECTIVE.B * up3.x +
      PERSPECTIVE.D * up3.y -
      up3.z * PERSPECTIVE.SIN_PITCH;
    const headScreenTilt =
      prone > 0.01 ? Math.atan2(upU, -upV) * prone : 0;
    const cosT = Math.cos(headScreenTilt);
    const sinT = Math.sin(headScreenTilt);

    const projectHeadVec = (wx, wy, wz) => {
      const pu = PERSPECTIVE.A * wx + PERSPECTIVE.C * wy;
      const pv =
        PERSPECTIVE.B * wx +
        PERSPECTIVE.D * wy -
        wz * PERSPECTIVE.SIN_PITCH;
      return {
        uTilt: pu * cosT + pv * sinT,
        vTilt: -pu * sinT + pv * cosT,
        gDepth: wx * PERSPECTIVE.SIN_YAW + wy * PERSPECTIVE.COS_YAW,
      };
    };

    const PHead = (lFwd, lLat, lUp) => {
      const wx = lFwd * fwd3.x + lLat * lat3.x + lUp * up3.x;
      const wy = lFwd * fwd3.y + lLat * lat3.y + lUp * up3.y;
      const wz = lFwd * fwd3.z + lLat * lat3.z + lUp * up3.z;
      const pr = projectHeadVec(wx, wy, wz);
      return {
        u: headP.u + pr.uTilt,
        v: headP.v + pr.vTilt,
        gDepth: headP.gDepth + pr.gDepth,
      };
    };

    const hWorldAng = player.angle + totalHeadYaw;
    const hCosA = Math.cos(hWorldAng);
    const hSinA = Math.sin(hWorldAng);
    const upFaceCam =
      hCosA * PERSPECTIVE.SIN_YAW + hSinA * PERSPECTIVE.COS_YAW;
    const upSideCam =
      -hSinA * PERSPECTIVE.SIN_YAW + hCosA * PERSPECTIVE.COS_YAW;

    const proneFaceDot =
      fwd3.x * PERSPECTIVE.CAM_X +
      fwd3.y * PERSPECTIVE.CAM_Y +
      fwd3.z * PERSPECTIVE.CAM_Z;
    const proneSideDot =
      lat3.x * PERSPECTIVE.CAM_X +
      lat3.y * PERSPECTIVE.CAM_Y +
      lat3.z * PERSPECTIVE.CAM_Z;

    const headFacingCam =
      upFaceCam * (1 - prone) + proneFaceDot * prone;
    const headSideCam =
      upSideCam * (1 - prone) + proneSideDot * prone;

    const pf = projectHeadVec(fwd3.x, fwd3.y, fwd3.z);
    const pl = projectHeadVec(lat3.x, lat3.y, lat3.z);
    const rNorm = Math.hypot(pf.uTilt, pl.uTilt) || 1;
    const headRightFwd = pf.uTilt / rNorm;
    const headRightLat = pl.uTilt / rNorm;

    const eyeFwdRel = props.headRx * 0.76 * Math.cos(totalHeadPitch);
    const eyeDz =
      -props.headRy * 0.06 -
      Math.sin(totalHeadPitch) * props.headRx * 0.45;
    const eyeLat = props.headRx * 0.4;
    const eyeLP = PHead(eyeFwdRel, -eyeLat, eyeDz);
    const eyeRP = PHead(eyeFwdRel, eyeLat, eyeDz);
    const mouthP = PHead(
      props.headRx * 0.84 * Math.cos(totalHeadPitch),
      0,
      -props.headRy * 0.48 -
      Math.sin(totalHeadPitch) * props.headRx * 0.35,
    );

    // --- 3. Cabelo 3D (sincronizado ao PHead) ---
    const hairStyle = props.traits.hairStyle;
    const hairCfg = props.hairConfig;
    const swayU = hairSway + anim.turnLean * 0.12;
    const botHairZ =
      Math.max(
        props.zWaist - 0.04,
        props.zHeadCenter - props.hairDropLen + hairLift * 0.45,
      ) + breath;
    const botHairDz = botHairZ - (props.zHeadCenter + breath);

    const foreheadP = PHead(
      props.headRx * 0.88,
      0,
      props.headRy * 0.25,
    );
    const occiputP = PHead(-props.headRx * 1.09, 0, 0);
    const templeBackLP = PHead(
      -props.headRx * 0.05,
      -props.headRx * 1.08,
      0,
    );
    const templeBackRP = PHead(
      -props.headRx * 0.05,
      props.headRx * 1.08,
      0,
    );
    const hairBackTrail = hairLift * 1.15;
    const hairBotLP = PHead(
      -props.headRx * 0.22 - hairBackTrail,
      -props.headRx * 1.05,
      botHairDz,
    );
    const hairBotRP = PHead(
      -props.headRx * 0.22 - hairBackTrail,
      props.headRx * 1.05,
      botHairDz,
    );
    const hairBotCenterP = PHead(
      -props.headRx * 1.02 - hairBackTrail * 1.35,
      0,
      botHairDz,
    );

    const sideAngleL = -1.18;
    const sideAngleR = 1.18;
    const lockDepthL =
      Math.cos(sideAngleL) * headFacingCam +
      Math.sin(sideAngleL) * headSideCam;
    const lockDepthR =
      Math.cos(sideAngleR) * headFacingCam +
      Math.sin(sideAngleR) * headSideCam;

    // --- 4. Pernas com IK (suporta splay lateral 3D quando deitada no chão) ---
    const buildLegIK = (sideSign) => {
      const isLeft = sideSign < 0;
      const hipBaseLat = sideSign * props.hipHalfSpan * 0.94;
      const hipFwd = -hipBaseLat * Math.sin(pelvisYaw);
      const hipLat = pelvisLat + hipBaseLat * Math.cos(pelvisYaw);
      const hipZ =
        props.zHip +
        pelvisZ +
        hipBaseLat * Math.sin(-pelvisRoll) +
        0.004 * h;

      const footFwd =
        (isLeft ? pose.footLFwd ?? 0 : pose.footRFwd ?? 0) * h;
      const footZ = Math.max(
        0,
        (isLeft ? pose.footLZ ?? 0 : pose.footRZ ?? 0) * h,
      );
      const footPitch = isLeft
        ? pose.footLPitch ?? 0
        : pose.footRPitch ?? 0;
      const footLatNorm = isLeft
        ? pose.footLLat ?? -0.94
        : pose.footRLat ?? 0.94;
      const footLat = footLatNorm * props.hipHalfSpan;
      const kneeSplay = isLeft
        ? pose.kneeSplayL ?? 0
        : pose.kneeSplayR ?? 0;

      const soleH = props.footH * 0.96;
      const soleBase = 0.011 * h;
      const ankleH = soleH - soleBase;
      const heelBack = 0.02 * h;
      const toeFront = 0.076 * h;
      const footSpan = heelBack + toeFront;

      let heelFwd, heelZ, toeFwd, toeZ, ankleFwd, ankleZ;
      if (footPitch >= 0) {
        const c = Math.cos(footPitch);
        const s = Math.sin(footPitch);
        heelFwd = footFwd - heelBack;
        heelZ = footZ + soleBase;
        ankleFwd = heelFwd + c * heelBack - s * ankleH;
        ankleZ = heelZ + s * heelBack + c * ankleH;
        toeFwd = heelFwd + c * footSpan;
        toeZ = heelZ + s * footSpan;
      } else {
        const phi = -footPitch;
        const c = Math.cos(phi);
        const s = Math.sin(phi);
        toeFwd = footFwd + toeFront;
        toeZ = footZ + soleBase;
        heelFwd = toeFwd - c * footSpan;
        heelZ = toeZ + s * footSpan;
        ankleFwd = toeFwd - c * toeFront + s * ankleH;
        ankleZ = toeZ + s * toeFront + c * ankleH;
      }

      const dFwd = ankleFwd - hipFwd;
      const dLat = footLat - hipLat;
      const dZ = ankleZ - hipZ;
      const L1 = props.thighLen;
      const L2 = props.shinLen;
      const minD = Math.abs(L1 - L2) + 0.02 * h;
      const maxD = (L1 + L2) * 0.996;

      let kneeFwd, kneeLat, kneeZ;
      if (Math.abs(kneeSplay) < 0.01) {
        const rawDist = Math.hypot(dFwd, dZ) || 1e-4;
        const dSag = Math.max(minD, Math.min(maxD, rawDist));
        const uFwd = dFwd / rawDist;
        const uZ = dZ / rawDist;
        const cosAlpha = Math.max(
          -1,
          Math.min(
            1,
            (L1 * L1 + dSag * dSag - L2 * L2) / (2 * L1 * dSag),
          ),
        );
        const sinAlpha = Math.sqrt(Math.max(0, 1 - cosAlpha * cosAlpha));
        const pFwd = -uZ;
        const pZ = uFwd;

        kneeFwd = hipFwd + L1 * (uFwd * cosAlpha + pFwd * sinAlpha);
        kneeZ = hipZ + L1 * (uZ * cosAlpha + pZ * sinAlpha);
        kneeLat =
          hipLat * 0.54 + footLat * 0.46 + sideSign * 0.004 * h;
      } else {
        const rawDist = Math.hypot(dFwd, dLat, dZ) || 1e-4;
        const dSag = Math.max(minD, Math.min(maxD, rawDist));
        const uFwd = dFwd / rawDist;
        const uLat = dLat / rawDist;
        const uZ = dZ / rawDist;
        const cosAlpha = Math.max(
          -1,
          Math.min(
            1,
            (L1 * L1 + dSag * dSag - L2 * L2) / (2 * L1 * dSag),
          ),
        );
        const sinAlpha = Math.sqrt(Math.max(0, 1 - cosAlpha * cosAlpha));

        const hFwd = 1.0;
        const hLat = sideSign * kneeSplay * 2.2;
        const hZ = Math.max(0.08, 0.38 - kneeSplay * 0.24);
        const dot = hFwd * uFwd + hLat * uLat + hZ * uZ;
        let pFwd = hFwd - dot * uFwd;
        let pLat = hLat - dot * uLat;
        let pZ = hZ - dot * uZ;
        const pLen = Math.hypot(pFwd, pLat, pZ) || 1;
        pFwd /= pLen;
        pLat /= pLen;
        pZ /= pLen;

        kneeFwd = hipFwd + L1 * (uFwd * cosAlpha + pFwd * sinAlpha);
        kneeLat = hipLat + L1 * (uLat * cosAlpha + pLat * sinAlpha);
        kneeZ = Math.max(
          0.045 * h,
          hipZ + L1 * (uZ * cosAlpha + pZ * sinAlpha),
        );
      }

      const hipP = P(hipFwd, hipLat, hipZ);
      const kneeP = P(kneeFwd, kneeLat, kneeZ);
      const ankleP = P(ankleFwd, footLat, ankleZ);
      const heelP = P(heelFwd, footLat, heelZ);
      const toeP = P(toeFwd, footLat, toeZ);

      return {
        hipP,
        kneeP,
        ankleP,
        heelP,
        toeP,
        gDepth: (hipP.gDepth + kneeP.gDepth + ankleP.gDepth) / 3,
      };
    };

    const legL = buildLegIK(-1);
    const legR = buildLegIK(1);

    // --- 5. Braços FK (suporta abertura lateral e apoio no chão quando deitada) ---
    const buildArmFK = (sideSign, isFarInProfile) => {
      const isLeft = sideSign < 0;
      const swingAng = isLeft ? pose.armLSwing ?? 0 : pose.armRSwing ?? 0;
      const elbowBend = Math.max(
        0.08,
        isLeft ? pose.armLElbow ?? 0.16 : pose.armRElbow ?? 0.16,
      );
      const customAbduct = isLeft
        ? pose.armLAbduct ?? 0
        : pose.armRAbduct ?? 0;
      const elbowYaw = isLeft
        ? pose.armLElbowYaw ?? 0
        : pose.armRElbowYaw ?? 0;

      const latFactor = isFarInProfile && prone < 0.3 ? 0.74 : 0.98;
      const shoulderLatLocal = sideSign * (props.chestHalfW * latFactor);
      const shZLocal =
        (isFarInProfile && prone < 0.3
          ? props.zChest
          : props.zShoulder - 0.015 * h) + breath;

      const sf = getSpineFrame(shZLocal);
      const cy = Math.cos(sf.yaw);
      const sy = Math.sin(sf.yaw);
      const shFwd = sf.fwdOff - shoulderLatLocal * sy;
      const shLat = sf.latOff + shoulderLatLocal * cy;
      const shZ = Math.max(
        prone > 0.3 ? 0.06 * h : -99,
        shZLocal + sf.zOff + shoulderLatLocal * Math.sin(-sf.roll),
      );

      const uLen = props.upperArmLen;
      const fLen = props.forearmLen;

      let elbowFwd, elbowLat, elbowZ, wristFwd, wristLat, wristZ, handFwd, handLat, handZ;

      if (Math.abs(customAbduct) < 0.01 && Math.abs(elbowYaw) < 0.01) {
        const abduct = 0.09 + Math.abs(swingAng) * 0.04;
        elbowFwd = shFwd + uLen * Math.sin(swingAng);
        elbowLat = shLat + sideSign * uLen * Math.sin(abduct);
        elbowZ = shZ - uLen * Math.cos(swingAng) * Math.cos(abduct);

        const forearmAng = swingAng + elbowBend;
        wristFwd = elbowFwd + fLen * Math.sin(forearmAng);
        wristLat = elbowLat - sideSign * 0.012 * elbowBend * h;
        wristZ = elbowZ - fLen * Math.cos(forearmAng);

        handFwd = wristFwd + props.handLen * 0.54 * Math.sin(forearmAng);
        handLat = wristLat;
        handZ = wristZ - props.handLen * 0.54 * Math.cos(forearmAng);
      } else {
        const abduct = customAbduct || 0.09 + Math.abs(swingAng) * 0.04;
        elbowFwd =
          shFwd + uLen * Math.sin(swingAng) * Math.cos(abduct * 0.45);
        elbowLat = shLat + sideSign * uLen * Math.sin(abduct);
        elbowZ = Math.max(
          prone > 0.3 ? 0.04 * h : -99,
          shZ - uLen * Math.cos(swingAng) * Math.cos(abduct),
        );

        const forearmAng = swingAng + elbowBend * (1 - prone * 0.35);
        wristFwd =
          elbowFwd + fLen * Math.sin(forearmAng) * Math.cos(elbowYaw);
        wristLat =
          elbowLat +
          sideSign *
          (fLen * Math.sin(abduct * 0.35) - fLen * Math.sin(elbowYaw)) -
          sideSign * 0.012 * elbowBend * h;
        wristZ = Math.max(
          prone > 0.3 ? 0.03 * h : -99,
          elbowZ - fLen * Math.cos(forearmAng) * (prone > 0.3 ? 0.4 : 1),
        );

        const wDx = wristFwd - elbowFwd;
        const wDy = wristLat - elbowLat;
        const wDz = wristZ - elbowZ;
        const wLen = Math.hypot(wDx, wDy, wDz) || 1;
        const hRatio = (props.handLen * 0.54) / wLen;
        handFwd = wristFwd + wDx * hRatio;
        handLat = wristLat + wDy * hRatio;
        handZ = Math.max(
          prone > 0.3 ? 0.025 * h : -99,
          wristZ + wDz * hRatio,
        );
      }

      const shoulderP = P(shFwd, shLat, shZ);
      const elbowP = P(elbowFwd, elbowLat, elbowZ);
      const wristP = P(wristFwd, wristLat, wristZ);
      const handP = P(handFwd, handLat, handZ);

      return {
        shoulderP,
        elbowP,
        wristP,
        handP,
        gDepth: (shoulderP.gDepth + elbowP.gDepth + wristP.gDepth) / 3,
      };
    };

    const rightIsNear = sideCam >= 0;
    const inProfile = Math.abs(sideCam) > 0.35;
    const armL = buildArmFK(-1, inProfile && rightIsNear);
    const armR = buildArmFK(1, inProfile && !rightIsNear);

    const strokeW = Math.max(
      0.006,
      Math.min(0.018, 0.58 / Math.max(8, scale)),
    );

    const drawLeg = (leg) => {
      this._drawCuteFoot(
        ctx,
        leg.ankleP,
        leg.heelP,
        leg.toeP,
        props.footHalfW,
        pal,
        strokeW,
      );
      this._drawFullLeg3D(
        ctx,
        leg.hipP,
        leg.kneeP,
        leg.ankleP,
        props.thighTopR,
        props.thighKneeR,
        props.shinAnkleR,
        props,
        pal,
        P,
        rimRightFwd,
        rimRightLat,
        strokeW,
        prone,
      );
    };

    const drawArm = (arm, isNearSide) => {
      this._drawCuteHand(
        ctx,
        arm.wristP,
        arm.handP,
        props.handR,
        props.handLen,
        pal,
        strokeW,
      );
      this._drawSmoothLimb(
        ctx,
        arm.shoulderP,
        arm.elbowP,
        arm.wristP,
        props.upperArmR,
        props.forearmR,
        props.wristR,
        pal.base,
        pal.shadow,
        pal.outline,
        strokeW,
        true,
        isNearSide,
      );
    };

    const drawLockByAngle = (ang) =>
      this._drawSingleSideLock3D(
        ctx,
        headP,
        ang,
        headRightFwd,
        headRightLat,
        headFacingCam,
        headSideCam,
        props.headRx,
        props.headRy,
        props.hairDropLen,
        pal,
        strokeW,
      );

    ctx.save();
    const cosP = Math.max(0.05, PERSPECTIVE.COS_PITCH);
    ctx.transform(
      PERSPECTIVE.COS_YAW,
      -PERSPECTIVE.SIN_YAW,
      PERSPECTIVE.SIN_YAW / cosP,
      PERSPECTIVE.COS_YAW / cosP,
      0,
      0,
    );

    const farArm = rightIsNear ? armL : armR;
    const nearArm = rightIsNear ? armR : armL;
    const hairBehindBack = headFacingCam > -0.22;

    if (hairBehindBack) {
      ctx.save();
      if (Math.abs(headScreenTilt) > 1e-4) {
        ctx.translate(headP.u, headP.v);
        ctx.rotate(headScreenTilt);
        ctx.translate(-headP.u, -headP.v);
      }
      this._drawBackHair3D(
        ctx,
        headP,
        templeBackLP,
        templeBackRP,
        occiputP,
        hairBotLP,
        hairBotRP,
        hairBotCenterP,
        props.headRx,
        props.headRy,
        hairStyle,
        hairCfg,
        swayU,
        pal,
        strokeW,
      );
      ctx.restore();
    }

    if (farArm.gDepth < 0.015) {
      drawArm(farArm, false);
    }

    if (legL.gDepth <= legR.gDepth) {
      drawLeg(legL);
      drawLeg(legR);
    } else {
      drawLeg(legR);
      drawLeg(legL);
    }

    this._drawTorso3D(
      ctx,
      rims,
      neckBaseP,
      neckTopP,
      crotchP,
      chestCenterP,
      bustLP,
      bustRP,
      nippleLP,
      nippleRP,
      pelvisBaseP,
      pelvisTipP,
      testisLP,
      testisRP,
      props,
      facingCam,
      pal,
      strokeW,
      prone,
    );

    if (farArm.gDepth >= 0.015 && farArm.gDepth <= nearArm.gDepth) {
      drawArm(farArm, true);
    }
    drawArm(nearArm, true);
    if (farArm.gDepth >= 0.015 && farArm.gDepth > nearArm.gDepth) {
      drawArm(farArm, true);
    }

    // Cabeça + Rosto + Cabelo frontal/lateral rotacionados juntos pelo headScreenTilt
    ctx.save();
    if (Math.abs(headScreenTilt) > 1e-4) {
      ctx.translate(headP.u, headP.v);
      ctx.rotate(headScreenTilt);
      ctx.translate(-headP.u, -headP.v);
    }

    if (hairCfg.sideLocks) {
      if (lockDepthL < -0.08) drawLockByAngle(sideAngleL);
      if (lockDepthR < -0.08) drawLockByAngle(sideAngleR);
    }

    this._drawAnimeHead(
      ctx,
      headP,
      props.headRx,
      props.headRy,
      props.fem,
      pal,
      strokeW,
    );

    this._drawAnimeFace(
      ctx,
      headP,
      eyeLP,
      eyeRP,
      mouthP,
      props.headRx,
      props.headRy,
      headFacingCam,
      anim.isBlinking || anim.eyesClosed,
      props.fem,
      pal,
      strokeW,
    );

    if (!hairBehindBack) {
      this._drawBackHair3D(
        ctx,
        headP,
        templeBackLP,
        templeBackRP,
        occiputP,
        hairBotLP,
        hairBotRP,
        hairBotCenterP,
        props.headRx,
        props.headRy,
        hairStyle,
        hairCfg,
        swayU,
        pal,
        strokeW,
      );
    }

    this._drawHairCap3D(
      ctx,
      headP,
      headRightFwd,
      headRightLat,
      headFacingCam,
      headSideCam,
      foreheadP,
      props.headRx,
      props.headRy,
      hairStyle,
      hairCfg,
      pal,
      strokeW,
    );

    if (hairCfg.sideLocks) {
      if (lockDepthL >= -0.08) drawLockByAngle(sideAngleL);
      if (lockDepthR >= -0.08) drawLockByAngle(sideAngleR);
    }

    ctx.restore();
    ctx.restore();
  }
}
