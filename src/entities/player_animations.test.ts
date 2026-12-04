import test from "node:test";
import assert from "node:assert/strict";

import {
  PLAYER_ANIMATIONS,
  PlayerAnimationController,
  evaluateAnimationPose,
  sampleAnimationTrack,
} from "./player_animations.js";
import { PlayerBodyMorph, PlayerPoint } from "./player.js";
import { WorldAudioDirector } from "../audio/world_audio_director.js";

test("PLAYER_ANIMATIONS registry is self-contained inside array entries", () => {
  assert.ok(Array.isArray(PLAYER_ANIMATIONS));
  const ids = PLAYER_ANIMATIONS.map((a) => a.id);
  assert.deepEqual(ids, ["idle", "walk", "run"]);

  for (const anim of PLAYER_ANIMATIONS as Array<Record<string, any>>) {
    assert.ok(anim.tracks && typeof anim.tracks === "object");
    assert.ok(Array.isArray(anim.events));
    assert.equal(anim.onEvaluate, undefined);
    if (anim.mode === "distance") {
      assert.ok(typeof anim.strideLengthM === "number" && anim.strideLengthM > 0.5);
      assert.ok(anim.events.some((e: any) => e.type === "footstep" && e.foot === "left"));
      assert.ok(anim.events.some((e: any) => e.type === "footstep" && e.foot === "right"));
    }
  }
});

test("Walk and run animations enforce exact zero foot-sliding during ground stance", () => {
  const walk = PLAYER_ANIMATIONS.find((a) => a.id === "walk") as any;
  const run = PLAYER_ANIMATIONS.find((a) => a.id === "run") as any;
  assert.ok(walk && run);

  // Caminhada: apoio esquerdo em 0.05..0.42 e direito em 0.55..0.92
  const wL0 = sampleAnimationTrack(walk.tracks.footLFwd, 0.05);
  const wL1 = sampleAnimationTrack(walk.tracks.footLFwd, 0.42);
  const expectedWalkDelta = -walk.strideLengthM * (0.42 - 0.05);
  assert.ok(Math.abs((wL1 - wL0) - expectedWalkDelta) < 1e-3);
  assert.equal(sampleAnimationTrack(walk.tracks.footLZ, 0.25), 0);

  const wR0 = sampleAnimationTrack(walk.tracks.footRFwd, 0.55);
  const wR1 = sampleAnimationTrack(walk.tracks.footRFwd, 0.92);
  assert.ok(Math.abs((wR1 - wR0) - expectedWalkDelta) < 1e-3);
  assert.equal(sampleAnimationTrack(walk.tracks.footRZ, 0.75), 0);

  // Corrida: apoio esquerdo em 0.05..0.28 e direito em 0.55..0.78
  const rL0 = sampleAnimationTrack(run.tracks.footLFwd, 0.05);
  const rL1 = sampleAnimationTrack(run.tracks.footLFwd, 0.28);
  const expectedRunDelta = -run.strideLengthM * (0.28 - 0.05);
  assert.ok(Math.abs((rL1 - rL0) - expectedRunDelta) < 1e-3);
  assert.equal(sampleAnimationTrack(run.tracks.footLZ, 0.18), 0);

  const rR0 = sampleAnimationTrack(run.tracks.footRFwd, 0.55);
  const rR1 = sampleAnimationTrack(run.tracks.footRFwd, 0.78);
  assert.ok(Math.abs((rR1 - rR0) - expectedRunDelta) < 1e-3);
  assert.equal(sampleAnimationTrack(run.tracks.footRZ, 0.68), 0);
});

test("Walk and run leg poses remain inside 2-bone IK reach envelope", () => {
  const morph = new PlayerBodyMorph();
  const props = morph.computeProportions();
  const h = props.hScale;
  const maxReach = (props.thighLen + props.shinLen) * 1.005;
  const soleBase = 0.011 * h;
  const ankleH = props.footH * 0.96 - soleBase;
  const heelBack = 0.02 * h;
  const toeFront = 0.076 * h;

  const calcAnkle = (footFwd: number, footZ: number, footPitch: number) => {
    if (footPitch >= 0) {
      const c = Math.cos(footPitch);
      const s = Math.sin(footPitch);
      return {
        fwd: footFwd - heelBack + c * heelBack - s * ankleH,
        z: footZ + soleBase + s * heelBack + c * ankleH,
      };
    }
    const phi = -footPitch;
    const c = Math.cos(phi);
    const s = Math.sin(phi);
    return {
      fwd: footFwd + toeFront - c * toeFront + s * ankleH,
      z: footZ + soleBase + s * toeFront + c * ankleH,
    };
  };

  for (const id of ["walk", "run"]) {
    const anim = PLAYER_ANIMATIONS.find((a) => a.id === id);
    for (let step = 0; step < 50; step++) {
      const p = step / 50;
      const pose = evaluateAnimationPose(anim, p);
      const hipZ = props.zHip + pose.pelvisZ * h;
      const aL = calcAnkle(pose.footLFwd * h, pose.footLZ * h, pose.footLPitch);
      const aR = calcAnkle(pose.footRFwd * h, pose.footRZ * h, pose.footRPitch);
      const distL = Math.hypot(aL.fwd, aL.z - hipZ);
      const distR = Math.hypot(aR.fwd, aR.z - hipZ);
      assert.ok(distL <= maxReach, `${id} left leg exceeded IK reach at phase ${p}: ${distL} > ${maxReach}`);
      assert.ok(distR <= maxReach, `${id} right leg exceeded IK reach at phase ${p}: ${distR} > ${maxReach}`);
    }
  }
});

test("PlayerAnimationController emits synchronized alternating footsteps and supports data-only custom entries", () => {
  const customEntry: any = {
    id: "wave_custom",
    mode: "oneshot",
    loop: false,
    durationSec: 0.4,
    blendInSec: 0.05,
    events: [{ t: 0.5, type: "custom_cue", foot: "right", intensity: 0.7 }],
    tracks: {
      armRSwing: [
        [0.0, 0.0, "smooth"],
        [0.5, 1.4, "smooth"],
        [1.0, 0.0, "smooth"],
      ],
    },
  };

  const ctrl = new PlayerAnimationController([...(PLAYER_ANIMATIONS as any[]), customEntry]);
  const dt = 1 / 60;

  // Parado não emite passos
  for (let i = 0; i < 30; i++) {
    ctrl.update(dt, { speed: 0, distanceMoved: 0, isSprint: false, hScale: 1 });
  }
  assert.equal(ctrl.activeId, "idle");
  assert.equal(ctrl.consumeEvents().length, 0);

  // Caminhando a 1.95 m/s por ~1.5s alterna passos esquerdo e direito no timing exato
  const walkSteps: Array<Record<string, any>> = [];
  for (let i = 0; i < 90; i++) {
    ctrl.update(dt, {
      speed: 1.95,
      distanceMoved: 1.95 * dt,
      isSprint: false,
      hScale: 1,
    });
    walkSteps.push(...ctrl.consumeEvents());
  }
  assert.equal(ctrl.activeId, "walk");
  assert.ok(walkSteps.length >= 4);
  for (let i = 1; i < walkSteps.length; i++) {
    assert.notEqual(walkSteps[i].foot, walkSteps[i - 1].foot);
    assert.equal(walkSteps[i].type, "footstep");
  }

  // Corrida usa stride maior e intensidade 1.0
  const runSteps: Array<Record<string, any>> = [];
  for (let i = 0; i < 45; i++) {
    ctrl.update(dt, {
      speed: 4.8,
      distanceMoved: 4.8 * dt,
      isSprint: true,
      hScale: 1,
    });
    runSteps.push(...ctrl.consumeEvents());
  }
  assert.equal(ctrl.activeId, "run");
  assert.ok(runSteps.some((e) => e.intensity === 1.0));

  // Toca animação customizada definida puramente no array
  assert.equal(ctrl.play("wave_custom"), true);
  let customFired = false;
  for (let i = 0; i < 20; i++) {
    ctrl.update(dt, { speed: 0, distanceMoved: 0, isSprint: false, hScale: 1 });
    const evs = ctrl.consumeEvents();
    if (evs.some((e) => e.type === "custom_cue")) customFired = true;
  }
  assert.equal(customFired, true);
});

test("PlayerPoint does not skate or emit footsteps when blocked against a barrier", () => {
  const player = new PlayerPoint();
  player.setPhysicsEnabled(true);
  player.x = 0;
  player.y = 0;

  const r = player.radius;
  const blockedWorld: any = {
    mainOrientation: "H",
    blockGrid: {
      queryBox() {
        return [
          {
            buildings: [
              { s: r, d: -5, w: 5, h: 10 },
              { s: -5 - r, d: -5, w: 5, h: 10 },
              { s: -5, d: r, w: 10, h: 5 },
              { s: -5, d: -5 - r, w: 10, h: 5 },
            ],
          },
        ];
      },
    },
  };
  player.keys.add("KeyD");
  for (let i = 0; i < 40; i++) {
    player.update(1 / 60, 1, null, null, null, blockedWorld);
  }
  player.consumeAnimEvents();
  // Empurrando parede imóvel por mais 20 frames -> sem deslizamento nem passos fantasma
  for (let i = 0; i < 20; i++) {
    player.update(1 / 60, 1, null, null, null, blockedWorld);
  }
  assert.equal(player.anim.isMoving, false);
  assert.equal(player.consumeAnimEvents().length, 0);
});

test("WorldAudioDirector synchronizes footsteps to animation events and surface types", () => {
  const played: Array<{ preset: string; category: string; opts: Record<string, any> }> = [];
  const fakeAudio: any = {
    isUnlocked: true,
    settings: { spatialMaxDistance: 200 },
    occlusionProvider: null,
    setAcousticEnvironment() {},
    playProcedural(preset: string, category: string, opts: Record<string, any>) {
      played.push({ preset, category, opts });
      return { disposed: false, setWorldPosition() {}, stop() {}, procCtrl: null };
    },
  };

  const director = new WorldAudioDirector(fakeAudio, null);
  let surface = "SIDEWALK";
  director.pedNetwork = {
    classifyPoint() {
      if (surface === "SIDEWALK") return { isSafe: true, zoneType: "SIDEWALK" };
      if (surface === "CROSSWALK") return { isSafe: true, zoneType: "CROSSWALK" };
      return { isSafe: false, zoneType: null };
    },
  };
  director.chunkManager = {
    isPointOnRoad() {
      return surface === "ASPHALT";
    },
  };

  const queued = [{ type: "footstep", foot: "left", intensity: 0.88 }];
  const fakePlayer: any = {
    x: 12,
    y: 8,
    consumeAnimEvents() {
      const out = queued.slice();
      queued.length = 0;
      return out;
    },
  };
  const fakeCamera = { getVisualZoom: () => 0.25 };

  director.updatePlayerFootsteps(0.016, fakePlayer, fakeCamera);
  assert.equal(played.length, 1);
  assert.equal(played[0].preset, "footstep_sidewalk");
  assert.equal(played[0].opts.foot, "left");

  // Faixa de pedestres fica sobre o asfalto -> deve tocar footstep_asphalt
  surface = "CROSSWALK";
  queued.push({ type: "footstep", foot: "right", intensity: 1.0 });
  director.updatePlayerFootsteps(0.15, fakePlayer, fakeCamera);
  assert.equal(played.length, 2);
  assert.equal(played[1].preset, "footstep_asphalt");
  assert.equal(played[1].opts.foot, "right");

  // Gramado/área aberta
  surface = "GRASS";
  queued.push({ type: "footstep", foot: "left", intensity: 0.88 });
  director.updatePlayerFootsteps(0.15, fakePlayer, fakeCamera);
  assert.equal(played.length, 3);
  assert.equal(played[2].preset, "footstep_grass");

  // Áudio bloqueado drena eventos acumulados sem tocar
  fakeAudio.isUnlocked = false;
  director.worldConfig = {};
  queued.push({ type: "footstep", foot: "right", intensity: 0.88 });
  director.update(0.016, fakePlayer, fakeCamera, 1);
  assert.equal(queued.length, 0);
  assert.equal(played.length, 3);
});
