import test from "node:test";
import assert from "node:assert/strict";

import { GAME_META, CONSTANTS, METRIC } from "./global_constants.js";
import { GeoUtils, SeededRNG, SpatialGrid2D, MinHeap } from "./math_utils.js";
import { PERSPECTIVE } from "./perspective.js";
import { WorldTimeSystem } from "../systems/world_time_system.js";
import { WorldConfig } from "../world/world_config.js";
import { NavigationNetwork, ArcSegment } from "../navigation/navigation_network.js";
import { PedestrianNetwork } from "../navigation/pedestrian_network.js";
import { TrafficSignalNeuralController } from "../systems/traffic_signal_manager.js";
import {
  GAME_MODES,
  createInitialModeState,
  enterPreviewState,
  toggleSmartphoneState,
  openPauseState,
  resumeFromPauseState,
  exitPreviewState,
  formatCleanClock,
} from "./game_modes.js";

test("GAME_META and CONSTANTS preserve architectural invariants", () => {
  const c = CONSTANTS as Record<string, any>;
  assert.equal(GAME_META.titleTop, "NAS");
  assert.equal(GAME_META.titleMain, "MARGENS");
  assert.equal(CONSTANTS.CITY_AREA_M2, 2_000_000_000);
  assert.ok(METRIC.PX_PER_METER > 500);
  assert.ok(c.EXP_TOTAL_HALF_WIDTH > c.EXP_HALF_ROADWAY);
});

test("SeededRNG and GeoUtils produce deterministic values and geometry", () => {
  const a = new SeededRNG("DOWNTOWN-2031");
  const b = new SeededRNG("DOWNTOWN-2031");
  for (let i = 0; i < 10; i++) {
    assert.equal(a.next(), b.next());
  }
  assert.equal(SeededRNG.hashString("DOWNTOWN-2031"), SeededRNG.hashString("DOWNTOWN-2031"));

  const square = [
    { x: -10, y: -10 },
    { x: 10, y: -10 },
    { x: 10, y: 10 },
    { x: -10, y: 10 },
  ];
  assert.equal(GeoUtils.computePolygonArea(square), 400);
  assert.equal(GeoUtils.isPointInPolygon(0, 0, square), true);
  assert.equal(GeoUtils.isPointInPolygon(15, 0, square), false);
  assert.equal(GeoUtils.signedDistanceToPolygon(0, 0, square), -10);
});

test("SpatialGrid2D and MinHeap maintain spatial queries and heap ordering", () => {
  const grid = new SpatialGrid2D(50);
  const item = { id: "A" };
  grid.insertBox(10, 40, 10, 40, item);
  const found = grid.queryBox(0, 20, 0, 20);
  assert.deepEqual(found, [item]);

  const heap = new MinHeap();
  heap.push({ f: 42, id: 1 });
  heap.push({ f: 7, id: 2 });
  heap.push({ f: 19, id: 3 });
  assert.equal(heap.pop().id, 2);
  assert.equal(heap.pop().id, 3);
  assert.equal(heap.pop().id, 1);
});

test("PERSPECTIVE world-to-screen and screenOffsetToWorld invert cleanly", () => {
  PERSPECTIVE.reset(true);
  const origin = PERSPECTIVE.screenOffsetToWorld(120, -45);
  const u = PERSPECTIVE.A * origin.dx + PERSPECTIVE.C * origin.dy;
  const v = PERSPECTIVE.B * origin.dx + PERSPECTIVE.D * origin.dy;
  assert.ok(Math.abs(u - 120) < 1e-6);
  assert.ok(Math.abs(v - -45) < 1e-6);
});

test("WorldTimeSystem starts in June 2031 with Pride Month active and updates dates", () => {
  const ts = new WorldTimeSystem("DOWNTOWN-2031", null);
  const snap: any = ts.getSnapshot();
  assert.equal(snap.year, 2031);
  assert.equal(snap.month, 6);
  assert.ok(snap.day >= 1 && snap.day <= 30);

  const activeJune = ts.getActiveEvents();
  assert.ok(activeJune.some((ev: any) => ev.id === "MES_DO_ORGULHO"));

  ts.setDateTime(2032, 2, 29, 14, 30, 0);
  const leapSnap: any = ts.getSnapshot();
  assert.equal(leapSnap.isLeapYear, true);
  assert.equal(leapSnap.formattedDate, "29/02/2032");
  assert.equal(ts.getActiveEvents().length, 0);
});

test("WorldConfig.createAsync builds full modular city topology deterministically", async () => {
  const cfg = await WorldConfig.createAsync("DOWNTOWN-2031");
  assert.ok(cfg.cityAreaKm2 !== undefined && Math.abs(cfg.cityAreaKm2 - 2000) < 5);
  assert.ok(cfg.expressways.length >= 2);
  assert.ok(cfg.avenues.length >= 4);
  assert.ok(cfg.bairros.length > 0);
  assert.ok(cfg.blocks.length > 0);
  assert.ok(cfg.powerGrid && cfg.powerGrid.substations.length > 0);
  assert.ok(cfg.signalManager && cfg.signalManager.controllers.length > 0);

  const nav = new NavigationNetwork(cfg);
  assert.ok(nav.nodes.length > 0);
  const curve = new ArcSegment(
    "TEST",
    "ARC",
    { x: 0, y: 0 },
    { x: 5, y: 0 },
    { x: 10, y: 5 },
    { x: 10, y: 10 },
  );
  const mid = curve.sampleAtDistance(curve.length * 0.5);
  assert.ok(Number.isFinite(mid.x) && Number.isFinite(mid.y));

  const pedNet = new PedestrianNetwork(cfg, nav);
  assert.ok(pedNet.nodes.length > 0);
  assert.ok(pedNet.edges.length > 0);

  // Substation toggle blacks out a bairro when all its feeding substations go offline
  const sub = cfg.powerGrid.substations[0];
  if (sub && sub.fedBairros.length > 0) {
    const targetBairroId = sub.fedBairros[0];
    const bState = cfg.powerGrid.getBairroPowerState(targetBairroId) as any;
    const feederIds = [...(bState.fedBySubstationIds || [sub.id])];
    for (const fid of feederIds) {
      cfg.powerGrid.setSubstationOnline(fid, false);
    }
    assert.equal(cfg.powerGrid.getBairroPowerState(targetBairroId).energized, false);
    for (const fid of feederIds) {
      cfg.powerGrid.setSubstationOnline(fid, true);
    }
    assert.equal(cfg.powerGrid.getBairroPowerState(targetBairroId).energized, true);
  }
  const sensors = {
    axes: [
      { queue: 0, approaching: 0, pedWait: 0, buses: 0 },
      { queue: 3, approaching: 2, pedWait: 1, buses: 0 },
    ],
  };
  const ctrl = cfg.signalManager.controllers[0];
  if (ctrl) {
    assert.equal(ctrl.gridIndependent, true);
    ctrl.update(5.0, sensors);
    assert.ok(["GREEN", "YELLOW", "RED"].includes(ctrl.getLightForAxis(0)));
  } else {
    const dummyCtrl = new TrafficSignalNeuralController({ id: "TEST", s: 0, d: 0, x: 0, y: 0, kind: "AVE_CROSS", connections: [] });
    assert.equal(dummyCtrl.gridIndependent, true);
    dummyCtrl.update(2.0, sensors);
    assert.equal(dummyCtrl.getLightForAxis(0), "GREEN");
  }
});

test("Preview mode, smartphone toggle, pause, and exit transitions behave deterministically", () => {
  const initial = createInitialModeState();
  assert.equal(initial.gameMode, GAME_MODES.TEST);

  // Smartphone does not open in test mode
  assert.equal(toggleSmartphoneState(initial).isSmartphoneOpen, false);

  // Enter preview stores prior debug/physics state
  const preview = enterPreviewState(initial, true, false, 1.5);
  assert.equal(preview.gameMode, GAME_MODES.PREVIEW);
  assert.equal(preview.prevTestDebugEnabled, true);
  assert.equal(preview.prevTestPhysicsEnabled, false);
  assert.equal(preview.isPaused, false);

  // Toggle smartphone ON and OFF with C in preview mode
  const phoneOn = toggleSmartphoneState(preview);
  assert.equal(phoneOn.isSmartphoneOpen, true);
  const phoneOff = toggleSmartphoneState(phoneOn);
  assert.equal(phoneOff.isSmartphoneOpen, false);

  // Opening pause freezes timeScale and blocks smartphone toggle
  const paused = openPauseState(phoneOn, 1.5);
  assert.equal(paused.isPaused, true);
  assert.equal(paused.prePauseTimeScale, 1.5);
  assert.equal(toggleSmartphoneState(paused).isSmartphoneOpen, true);

  // Resume restores saved timeScale
  const resumed = resumeFromPauseState(paused);
  assert.equal(resumed.nextState.isPaused, false);
  assert.equal(resumed.restoredTimeScale, 1.5);

  // Exit preview returns to TEST mode and exposes saved debug/physics flags
  const exited = exitPreviewState(paused);
  assert.equal(exited.nextState.gameMode, GAME_MODES.TEST);
  assert.equal(exited.nextState.isPaused, false);
  assert.equal(exited.nextState.isSmartphoneOpen, false);
  assert.equal(exited.restoreDebug, true);
  assert.equal(exited.restorePhysics, false);
  assert.equal(exited.restoreTimeScale, 1.5);

  assert.equal(
    formatCleanClock({ dayOfWeek: 4, day: 19, month: 6, hour: 8, minute: 5 }),
    "Qui, 19 Jun · 08:05",
  );
});
