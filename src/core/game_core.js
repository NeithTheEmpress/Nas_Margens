import { GAME_META, CONSTANTS } from "./global_constants.js";
import { PERSPECTIVE } from "./perspective.js";
import { ROAD_IDENTITY } from "./world_defs.js";
import { Environment } from "../render/environment.js";
import { ChunkManager } from "../world/chunk_manager.js";
import { WorldTimeSystem } from "../systems/world_time_system.js";
import { EngineConsole } from "../ui/engine_console.js";
import { WorldConfig } from "../world/world_config.js";
import { NavigationNetwork } from "../navigation/navigation_network.js";
import { PedestrianNetwork } from "../navigation/pedestrian_network.js";
import { CrashEffectsSystem } from "../effects/crash_effects.js";
import { TrafficAI } from "../ai/traffic_ai.js";
import { PedestrianAI } from "../ai/pedestrian_ai.js";
import { Camera2D } from "./camera.js";
import { PlayerPoint } from "../entities/player.js";
import { Renderer } from "../render/renderer.js";
import { CommandTerminal } from "../ui/command_terminal.js";
import { AudioEngine } from "../audio/audio_engine.js";
import { AudioControlPanel } from "../ui/audio_panel.js";
import { WorldAudioDirector } from "../audio/world_audio_director.js";
import { MainMenuController } from "../ui/main_menu.js";
import {
  GAME_MODES,
  isSimulationStyleMode,
  createInitialModeState,
  enterPreviewState,
  toggleSmartphoneState,
  openPauseState,
  resumeFromPauseState,
  exitPreviewState,
  formatCleanClock,
} from "./game_modes.js";

export class GameCore {
  constructor() {
    this.canvas = document.getElementById("worldCanvas");
    this.radarCanvas = document.getElementById("radarCanvas");
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.lastTime = performance.now();
    this.lastRenderTime = this.lastTime;
    this.timeScale = 1.0;
    this.fpsSmoothed = 60;

    this.FIXED_DT = 1 / 60;
    this.MAX_FRAME_DT = 0.1;
    this.MAX_SUBSTEPS = 4;
    this.simAccumulator = 0;

    this.lockRender60Fps = true;
    this.targetRenderFps = 60;
    this.renderIntervalMs = 1000 / this.targetRenderFps;
    this.renderAccumulatorMs = this.renderIntervalMs;

    this.isGameActive = false;
    this.isLoadingWorld = false;
    this._loopRunning = false;
    this.modeState = createInitialModeState();

    this.hudAccumulator = 0;
    this.HUD_INTERVAL = 0.1;
    this._lastHudVals = Object.create(null);
    this.hudEls = {
      dateTime: document.getElementById("hudDateTime"),
      activeEvent: document.getElementById("hudActiveEvent"),
      coordsM: document.getElementById("hudCoordsM"),
      coordsPx: document.getElementById("hudCoordsPx"),
      distCenter: document.getElementById("hudDistCenter"),
      chunks: document.getElementById("hudChunks"),
      vehicles: document.getElementById("hudVehicles"),
      zoom: document.getElementById("hudZoom"),
      inspectorTitle: document.getElementById("inspectorTitle"),
      inspectorBody: document.getElementById("inspectorBody"),
    };
    this.simHudEls = {
      root: document.getElementById("simHudRoot"),
      clockText: document.getElementById("simClockText"),
      phaseLabel: document.getElementById("simPhaseLabel"),
      phone: document.getElementById("simSmartphone"),
      phoneToggleBtn: document.getElementById("simPhoneToggleBtn"),
      phoneStatusTime: document.getElementById("simPhoneStatusTime"),
      phoneBigTime: document.getElementById("simPhoneBigTime"),
      phoneDate: document.getElementById("simPhoneDate"),
      phoneCloseBtn: document.getElementById("simPhoneCloseBtn"),
      pauseBtn: document.getElementById("simPauseBtn"),
      pauseModal: document.getElementById("simPauseModal"),
      pauseModeLabel: document.getElementById("pauseModeLabel"),
      pauseClockValue: document.getElementById("pauseClockValue"),
      pauseResumeBtn: document.getElementById("pauseResumeBtn"),
      pauseExitPreviewBtn: document.getElementById("pauseExitPreviewBtn"),
    };
    this._needsPausedRedraw = false;

    this.console = new EngineConsole();
    this.environment = new Environment(this.console);
    Environment.active = this.environment;

    this.audio = new AudioEngine(this.console);
    this.audioPanel = new AudioControlPanel(this.audio, this);
    this.worldAudio = new WorldAudioDirector(this.audio, this.console);

    this.crashFX = new CrashEffectsSystem();

    this.player = new PlayerPoint();
    this.camera = new Camera2D();

    this.pointer = {
      clientX: this.width * 0.5,
      clientY: this.height * 0.5,
      active: false,
    };

    this.setupResize();
    this.terminal = new CommandTerminal(this, this.console);
    this.leftCtrlPressed = false;
    this._bindSharedInputHygiene();
    this.testModeBindEvents();
    this.bindEvents();

    this._boundLoop = (t) => this.loop(t);
    this.mainMenu = new MainMenuController(this);
  }

  async enterTestMode() {
    if (this.isLoadingWorld) return;
    const seed = document.getElementById("seedInput").value;
    this.mainMenu.hideMenu();
    await this.loadWorldAsync(seed);

    this.canvas.classList.remove("hidden");
    this.modeState = createInitialModeState();
    this.syncModeUI();

    window.dispatchEvent(new Event("resize"));
    this.isGameActive = true;
    document.body.dataset.state = "playing";
    document.body.dataset.mode = GAME_MODES.TEST;
    this.lastTime = performance.now();
    this.lastRenderTime = this.lastTime;

    this.console.log(
      "INFO",
      `Motor ${`${GAME_META.titleTop} ${GAME_META.titleMain}`} (${GAME_META.versionFull}) — Modo Teste iniciado.`,
      "Área Urbana: 2.000 km² | 1m = 571,43px",
    );

    if (!this._loopRunning) {
      this._loopRunning = true;
      requestAnimationFrame(this._boundLoop);
    }
  }

  async loadWorldAsync(seedStr) {
    if (this.isLoadingWorld) return;
    this.isLoadingWorld = true;

    const cleanSeed =
      (seedStr || "").trim() ||
      `DOWNTOWN-${Math.floor(1000 + Math.random() * 9000)}`;
    document.getElementById("seedInput").value = cleanSeed;

    this.mainMenu.showLoading(cleanSeed);

    const yieldFrame = () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => setTimeout(resolve, 0)),
      );

    this.worldConfig = await WorldConfig.createAsync(
      cleanSeed,
      (pct, label) => {
        this.mainMenu.updateLoading(pct, label);
      },
    );

    this.mainMenu.updateLoading(
      96,
      "Construindo malha de navegação e calçadas...",
    );
    await yieldFrame();

    this.timeSystem = new WorldTimeSystem(cleanSeed, this.console);
    this.environment.reset();
    this.environment.update(this.timeSystem);

    this.chunkManager = new ChunkManager(this.worldConfig, this.console);
    this.navNetwork = new NavigationNetwork(this.worldConfig);
    this.pedNetwork = new PedestrianNetwork(
      this.worldConfig,
      this.navNetwork,
    );
    this.trafficAI = new TrafficAI(
      this.worldConfig,
      this.navNetwork,
      this.console,
    );
    this.pedestrianAI = new PedestrianAI(this.pedNetwork);
    this.trafficAI.pedestrianAI = this.pedestrianAI;

    this.signalManager = this.worldConfig.signalManager;
    this.trafficAI.signalManager = this.signalManager;

    if (this.worldAudio) {
      this.worldAudio.attachWorld(
        this.worldConfig,
        this.chunkManager,
        this.navNetwork,
        this.pedNetwork,
        this.trafficAI,
        this.environment,
      );
    }

    this.crashFX.reset();
    this.trafficAI.crashFX = this.crashFX;
    this.trafficAI.worldAudio = this.worldAudio;

    this.mainMenu.updateLoading(
      98,
      "Gerando texturas procedurais e populando IA...",
    );
    await yieldFrame();

    const prevLayers = this.renderer
      ? { ...this.renderer.debugLayers }
      : null;
    const prevRadarRange = this.renderer
      ? this.renderer.radarRadiusMeters
      : 35000;
    this.renderer = new Renderer(
      this.canvas,
      this.radarCanvas,
      this.worldConfig,
      this.chunkManager,
      this.navNetwork,
      this.trafficAI,
      this.pedNetwork,
      this.pedestrianAI,
      this.camera,
      this.player,
      this.environment,
    );
    this.renderer.crashFX = this.crashFX;
    if (prevLayers) {
      this.renderer.debugLayers = prevLayers;
    }
    this.renderer.radarRadiusMeters = prevRadarRange;

    this.setInspectedVehicle(null);

    if (this.worldConfig.mainOrientation === "H") {
      this.player.x = 0;
      this.player.y = -18;
    } else {
      this.player.x = -18;
      this.player.y = 0;
    }
    this.player.vx = 0;
    this.player.vy = 0;
    this.player.syncPrevPose();
    this.camera.x = this.player.x;
    this.camera.y = this.player.y;

    this.trafficAI.populateInitial(this.player.x, this.player.y);
    this.pedestrianAI.populateInitial(this.player.x, this.player.y);
    this.simAccumulator = 0;
    this.updateInfraSummaryHUD();
    this.updateHUD();

    this.mainMenu.updateLoading(100, "Cidade pronta! Abrindo mundo...");
    await new Promise((r) => setTimeout(r, 240));

    this.mainMenu.hideLoading();
    this.isLoadingWorld = false;
    this.lastTime = performance.now();
    this.lastRenderTime = this.lastTime;

    this.showToast(`Mundo gerado com Seed: ${cleanSeed}`);
    const tSnap = this.timeSystem.getSnapshot();
    this.console.log(
      "WORLD",
      `Mundo gerado com seed "${cleanSeed}" | Início: ${tSnap.formattedFull} | Cidade: ${this.worldConfig.cityAreaKm2.toFixed(2)} km² | Vias Expressas: ${this.worldConfig.expressways.length} | Avenidas: ${this.worldConfig.avenues.length}`,
    );
  }

  setPlayerPhysicsMode(enabled, { silent = false } = {}) {
    this.player.setPhysicsEnabled(enabled);
    const btn = document.getElementById("togglePlayerPhysicsBtn");
    const badge = document.getElementById("playerBodyBadge");
    if (btn) {
      btn.textContent = enabled
        ? "Física (Corpo Ativo)"
        : "Pino (Sem Física)";
      btn.className = enabled
        ? "px-2.5 py-1.5 rounded-xl text-[11px] font-semibold bg-emerald-600 hover:bg-emerald-500 text-white border border-emerald-400/60 transition active:scale-95"
        : "px-2.5 py-1.5 rounded-xl text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600/70 transition active:scale-95";
    }
    if (badge) {
      badge.textContent = enabled
        ? "Corpo: Ativado (Colisão ON)"
        : "Corpo: Desativado (Pino)";
      badge.className = enabled
        ? "mono text-[10px] text-emerald-300"
        : "mono text-[10px] text-slate-400";
    }
    if (!silent) {
      this.showToast(
        enabled
          ? "Player com Física ATIVADA (Aparência corporal ativa)"
          : "Player em modo Pino (Sem colisão)",
      );
      this.console.log(
        "INFO",
        `Modo do Player alterado: ${enabled ? "Física + Aparência Corporal Ativa" : "Pino (Sem Física/Colisão)"}`,
      );
    }
  }

  enterPreviewMode() {
    if (
      !this.isGameActive ||
      this.isLoadingWorld ||
      this.modeState.gameMode === GAME_MODES.PREVIEW
    ) {
      return;
    }

    const prevDebug = this.renderer
      ? Boolean(this.renderer.debugLayers.enabled)
      : false;
    const prevPhysics = Boolean(this.player.physicsEnabled);

    this.modeState = enterPreviewState(
      this.modeState,
      prevDebug,
      prevPhysics,
      this.timeScale,
    );

    if (this.terminal && this.terminal.isOpen) this.terminal.close();
    if (this.console && this.console.isOpen) this.console.close();
    if (this.audioPanel && this.audioPanel.isOpen) this.audioPanel.close();
    if (this.renderer) {
      this.renderer.tapeMeasure.pointA = null;
      this.renderer.tapeMeasure.pointB = null;
      this.renderer.tapeMeasure.hoverWorld = null;
    }
    this.setInspectedVehicle(null);
    this.setDebugEnabled(false);
    this.setPlayerPhysicsMode(true, { silent: true });

    this.player.keys.clear();
    this.leftCtrlPressed = false;
    if (document.activeElement && document.activeElement.blur) {
      document.activeElement.blur();
    }

    this.syncModeUI();
    this.updateHUD();
    document.body.dataset.state = "playing";
    document.body.dataset.mode = GAME_MODES.PREVIEW;

    this.console.log(
      "INFO",
      "Preview da HUD e mecânicas iniciado (ESC para pausar/encerrar, C para celular).",
    );
  }

  syncModeUI() {
    const isSim = isSimulationStyleMode(this.modeState.gameMode);
    document.querySelectorAll("[data-game-hud]").forEach((el) => {
      el.classList.toggle("hidden", isSim);
    });
    document.querySelectorAll("[data-sim-hud]").forEach((el) => {
      el.classList.toggle("hidden", !isSim);
    });
    this.syncSmartphoneDOM();
    this.syncPauseModalDOM();
  }

  syncSmartphoneDOM() {
    const phone = this.simHudEls.phone;
    const btn = this.simHudEls.phoneToggleBtn;
    if (!phone) return;
    const isVisible =
      isSimulationStyleMode(this.modeState.gameMode) &&
      this.modeState.isSmartphoneOpen;
    phone.classList.toggle("nm-phone-hidden", !isVisible);
    phone.setAttribute("aria-hidden", isVisible ? "false" : "true");
    if (btn) {
      btn.setAttribute("aria-expanded", isVisible ? "true" : "false");
    }
  }

  syncPauseModalDOM() {
    const modal = this.simHudEls.pauseModal;
    if (!modal) return;
    const isOpen =
      isSimulationStyleMode(this.modeState.gameMode) &&
      this.modeState.isPaused;
    modal.classList.toggle("nm-overlay-hidden", !isOpen);
    modal.setAttribute("aria-hidden", isOpen ? "false" : "true");
    if (this.simHudEls.pauseModeLabel) {
      this.simHudEls.pauseModeLabel.textContent =
        this.modeState.gameMode === GAME_MODES.PREVIEW
          ? "Modo Preview"
          : "Simulação";
    }
    if (this.simHudEls.pauseExitPreviewBtn) {
      this.simHudEls.pauseExitPreviewBtn.textContent =
        this.modeState.gameMode === GAME_MODES.PREVIEW
          ? "Encerrar Preview"
          : "Voltar ao Menu Principal";
    }
    if (isOpen && this.simHudEls.pauseClockValue && this.timeSystem) {
      this.simHudEls.pauseClockValue.textContent = formatCleanClock(
        this.timeSystem.getSnapshot(),
      );
    }
  }

  toggleSmartphone(forceState = null) {
    if (
      !this.isGameActive ||
      this.isLoadingWorld ||
      !isSimulationStyleMode(this.modeState.gameMode) ||
      this.modeState.isPaused
    ) {
      return;
    }
    this.modeState =
      forceState === null
        ? toggleSmartphoneState(this.modeState)
        : { ...this.modeState, isSmartphoneOpen: Boolean(forceState) };

    if (this.audio) {
      this.audio.unlock();
      this.audio.playProcedural("ui_click", "UI");
    }
    this.syncSmartphoneDOM();
    this.updateHUD();
  }

  openPauseModal() {
    if (
      !this.isGameActive ||
      this.isLoadingWorld ||
      !isSimulationStyleMode(this.modeState.gameMode) ||
      this.modeState.isPaused
    ) {
      return;
    }
    this.modeState = openPauseState(this.modeState, this.timeScale);
    this.timeScale = 0;
    this._needsPausedRedraw = true;
    this.player.keys.clear();
    this.leftCtrlPressed = false;
    if (this.audio && this.audio.ctx && this.audio.ctx.state === "running") {
      this.audio.ctx.suspend().catch(() => { });
    }
    document.body.dataset.state = "paused";
    this.syncPauseModalDOM();
    if (this.simHudEls.pauseResumeBtn) {
      this.simHudEls.pauseResumeBtn.focus();
    }
  }

  resumeSimulation() {
    if (!this.modeState.isPaused) return;
    const { nextState, restoredTimeScale } = resumeFromPauseState(
      this.modeState,
    );
    this.modeState = nextState;
    this.timeScale = restoredTimeScale;
    if (this.audio && this.audio.ctx && this.audio.ctx.state === "suspended") {
      this.audio.ctx.resume().catch(() => { });
    }
    document.body.dataset.state = "playing";
    this.syncPauseModalDOM();
    this.lastTime = performance.now();
    this.lastRenderTime = this.lastTime;
    if (this.canvas && this.canvas.focus) {
      this.canvas.focus();
    }
  }

  exitPreviewMode() {
    if (this.modeState.gameMode !== GAME_MODES.PREVIEW) return;
    const {
      nextState,
      restoreDebug,
      restorePhysics,
      restoreTimeScale,
    } = exitPreviewState(this.modeState);

    this.modeState = nextState;
    this.timeScale = restoreTimeScale;
    this.player.keys.clear();
    this.leftCtrlPressed = false;
    if (this.audio && this.audio.ctx && this.audio.ctx.state === "suspended") {
      this.audio.ctx.resume().catch(() => { });
    }

    this.setDebugEnabled(restoreDebug);
    this.setPlayerPhysicsMode(restorePhysics, { silent: true });
    this.syncModeUI();
    document.body.dataset.state = "playing";
    document.body.dataset.mode = GAME_MODES.TEST;
    this.lastTime = performance.now();
    this.lastRenderTime = this.lastTime;
    this.showToast("Preview encerrado — Modo Teste restaurado");
  }

  setupResize() {
    const updateSize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      this.width = window.innerWidth;
      this.height = window.innerHeight;
      this.canvas.width = Math.floor(this.width * dpr);
      this.canvas.height = Math.floor(this.height * dpr);
      const ctx = this.canvas.getContext("2d", { alpha: false });
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this._needsPausedRedraw = true;
    };
    updateSize();
    window.addEventListener("resize", updateSize);
  }

  screenToWorld(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const scale = this.camera.getScale();
    const u = (sx - this.width * 0.5) / scale;
    const v = (sy - this.height * 0.5) / scale;
    const ground = PERSPECTIVE.screenOffsetToWorld(u, v);
    return {
      x: this.camera.x + ground.dx,
      y: this.camera.y + ground.dy,
    };
  }

  loadWorld(seedStr) {
    this.loadWorldAsync(seedStr);
  }

  teleportPlayer(xMeters, yMeters) {
    this.setInspectedVehicle(null);
    const constrained = this.player.constrainToCityBarrier(
      xMeters,
      yMeters,
      this.worldConfig.cityPolygon,
      CONSTANTS.CITY_BARRIER_OFFSET,
    );
    this.player.x = constrained.x;
    this.player.y = constrained.y;
    this.player.vx = 0;
    this.player.vy = 0;
    this.player.syncPrevPose();
    this.camera.x = constrained.x;
    this.camera.y = constrained.y;
    if (constrained.blocked) {
      this.showToast("Limitado pela barreira urbana (+500m)");
    }
    this.console.log(
      "WORLD",
      `Jogador reposicionado para (${Math.round(constrained.x)}m, ${Math.round(constrained.y)}m)`,
    );
  }

  resetView(immediate = false) {
    PERSPECTIVE.reset(immediate);
    this.camera.resetZoom(immediate);
    const zoomPct = Math.round(this.camera.DEFAULT_VISUAL_ZOOM * 100);
    this.showToast(
      `Visualização resetada (Yaw 0°, Pitch 42°, Zoom ${zoomPct}%)`,
    );
  }

  _setHudText(key, el, text) {
    if (this._lastHudVals[key] !== text) {
      this._lastHudVals[key] = text;
      el.textContent = text;
    }
  }

  setTimeScale(scale) {
    this.timeScale = scale;
    const badge = document.getElementById("hudSimSpeedBadge");
    if (Math.abs(scale - 1.0) > 0.01) {
      badge.textContent =
        scale === 0 ? "PAUSADO" : `${scale.toFixed(1)}x`;
      badge.classList.remove("hidden");
    } else {
      badge.classList.add("hidden");
    }
  }

  setDebugEnabled(enabled) {
    this.renderer.debugLayers.enabled = enabled;
    const dot = document.getElementById("debugDot");
    dot.className = enabled
      ? "w-2 h-2 rounded-full bg-purple-400 shadow-[0_0_8px_#c084fc]"
      : "w-2 h-2 rounded-full bg-slate-500";
    this.console.log(
      "DEBUG",
      `Modo completo de depuração visual: ${enabled ? "ON" : "OFF"}`,
    );
  }

  toggleDebugMode() {
    const next = !this.renderer.debugLayers.enabled;
    this.setDebugEnabled(next);
    this.showToast(
      next
        ? "Modo completo de depuração ATIVADO"
        : "Modo de depuração oculto",
    );
  }

  setInspectedVehicle(vehicleId) {
    this.renderer.inspectedVehicleId = vehicleId;
    const card = document.getElementById("inspectorCard");
    if (vehicleId === null) {
      card.classList.add("hidden");
    } else {
      card.classList.remove("hidden");
    }
  }

  updateInspectorHUD() {
    const id = this.renderer.inspectedVehicleId;
    if (id === null) return;

    const v = this.trafficAI.vehicles.find((item) => item.id === id);
    if (!v) {
      this.setInspectedVehicle(null);
      return;
    }

    this.hudEls.inspectorTitle.textContent = `Veículo #${v.id} • ${v.modelName}`;
    this.hudEls.inspectorBody.innerHTML = `
<div>Estado IA: <span class="text-purple-300 font-semibold">${v.aiState}</span></div>
<div>Velocidade: <span class="text-emerald-300">${(v.speed * 3.6).toFixed(1)} km/h</span> (${v.speed.toFixed(1)} m/s)</div>
<div>Aceleração IDM: <span class="${v.accel < -1 ? "text-rose-400" : "text-slate-200"}">${v.accel.toFixed(2)} m/s²</span></div>
<div>Dist. Segura (s*): <span class="text-amber-300">${v.safeDistSStar.toFixed(1)} m</span></div>
<div>Líder à frente: <span class="text-slate-200">${v.leaderId ? `#${v.leaderId} (${v.leaderGap.toFixed(1)}m)` : "Livre"}</span></div>
<div>Segmento: <span class="text-cyan-300">${v.getSegmentLabel()}</span></div>
<div>Coordenadas: <span class="text-slate-300">${Math.round(v.x)}m, ${Math.round(v.y)}m</span></div>
<div>Integridade: <span class="${v.integrity > 60 ? "text-emerald-300" : v.integrity > 25 ? "text-amber-300" : "text-rose-400"} font-semibold">${v.integrity.toFixed(1)}%${v.isCrashed ? " (BATIDO)" : ""}</span></div>
    `;
  }

  updateInfraSummaryHUD() {
    const cfg = this.worldConfig;
    const isH = cfg.mainOrientation === "H";
    const mainDirLabel = isH
      ? "Horizontal (Oeste ↔ Leste)"
      : "Vertical (Norte ↔ Sul)";

    let html = `
      <div class="flex items-center justify-between">
          <span class="text-slate-400">Rodovia Principal:</span>
          <span class="font-semibold text-emerald-300">${mainDirLabel}</span>
      </div>
  `;

    if (cfg.secondary) {
      const km = (cfg.secondary.mainPos / 1000).toFixed(2);
      const dirName = cfg.getDirectionName(
        cfg.mainOrientation,
        cfg.secondary.dir,
      );
      html += `
          <div class="flex items-center justify-between">
              <span class="text-slate-400">Rodovia Secundária:</span>
              <span class="font-medium text-sky-300">${km} km • ${dirName}</span>
          </div>
      `;
    } else {
      html += `
          <div class="flex items-center justify-between">
              <span class="text-slate-400">Secundária:</span>
              <span class="text-slate-500">Não gerada nesta seed</span>
          </div>
      `;
    }

    if (cfg.tertiary) {
      const km = (cfg.tertiary.mainPos / 1000).toFixed(2);
      const dirName = cfg.getDirectionName(
        cfg.mainOrientation,
        cfg.tertiary.dir,
      );
      html += `
          <div class="flex items-center justify-between">
              <span class="text-slate-400">Rodovia Terciária:</span>
              <span class="font-medium text-amber-300">${km} km • ${dirName}</span>
          </div>
      `;
    } else {
      html += `
          <div class="flex items-center justify-between">
              <span class="text-slate-400">Terciária:</span>
              <span class="text-slate-500">Não gerada nesta seed</span>
          </div>
      `;
    }

    html += `
      <div class="flex items-center justify-between pt-1 mt-0.5 border-t border-slate-800/80">
          <span class="text-slate-400">Área Urbana:</span>
          <span class="font-medium text-rose-300">${cfg.cityAreaKm2.toFixed(0)} km² (Barreira +500m)</span>
      </div>
      <div class="flex items-center justify-between">
          <span class="text-slate-400">Vias Expressas:</span>
          <span class="font-semibold ${ROAD_IDENTITY.EXPRESSWAY.uiClass}">${cfg.expressways.length} vias integradas</span>
      </div>
      <div class="flex items-center justify-between">
          <span class="text-slate-400">Avenidas Urbanas:</span>
          <span class="font-semibold ${ROAD_IDENTITY.AVENUE.uiClass}">${cfg.avenues.length} avenidas integradas</span>
      </div>
      <div class="flex items-center justify-between">
    <span class="text-slate-400">Ciclovias:</span>
    <span class="font-semibold ${ROAD_IDENTITY.BIKEWAY.uiClass}">${cfg.bikeCircuits.length} circuitos • ${cfg.bikeConnectors.length} ligações</span>
</div>
      <div class="flex items-center justify-between">
          <span class="text-slate-400">Transporte coletivo:</span>
          <span class="font-semibold text-amber-300">${cfg.busRoutes ? cfg.busRoutes.length : 0} linhas exclusivas • ${cfg.busFeederRoutes ? cfg.busFeederRoutes.length : 0} interbairros</span>
      </div>
  `;
    html += `
      <div class="flex items-center justify-between">
          <span class="text-slate-400">Bairros / Zonas / Quadras:</span>
          <span class="font-semibold text-emerald-300">${cfg.bairros.length} bairros • ${cfg.urbanZones.length} zonas • ${cfg.blocks.length} qd</span>
      </div>
    `;
    const zc = cfg.zoneCounts;
    html += `
      <div class="text-[10px] text-slate-400 pt-1 border-t border-slate-800/60">
        Cen:${zc.CENTRAL || 0} • Ind:${zc.INDUSTRIAL || 0} • Inst:${zc.INSTITUCIONAL || 0} • Res:${zc.RESIDENCIAL || 0} • Com:${zc.COMERCIAL || 0} • Mis:${zc.MISTA || 0} • Vd:${zc.VERDE || 0}
      </div>
    `;

    document.getElementById("infraSummary").innerHTML = html;
  }

  fixedUpdate(fixedDt) {
    if (this.modeState.isPaused) return;

    if (this.pointer && this.pointer.active && this.canvas) {
      const worldPt = this.screenToWorld(
        this.pointer.clientX,
        this.pointer.clientY,
      );
      this.player.setLookTarget(worldPt.x, worldPt.y, true);
    }

    this.player.update(
      fixedDt,
      this.camera.zoom,
      this.worldConfig.cityPolygon,
      this.worldConfig.propColliderGrid,
      this.trafficAI ? this.trafficAI.vehicles : null,
      this.worldConfig,
      this.worldAudio,
    );

    const simDt = fixedDt * this.timeScale;
    if (simDt > 0) {
      if (this.timeSystem) {
        this.timeSystem.update(simDt, {
          console: this.console,
          worldConfig: this.worldConfig,
        });
      }

      const subSteps =
        this.timeScale > 1.5 ? Math.ceil(this.timeScale) : 1;
      const stepDt = simDt / subSteps;

      for (let s = 0; s < subSteps; s++) {
        const isFirst = s === 0;
        this.trafficAI.update(
          stepDt,
          this.camera.x,
          this.camera.y,
          isFirst,
        );
        this.pedestrianAI.update(
          stepDt,
          this.camera.x,
          this.camera.y,
          this.trafficAI.vehicles,
          this.trafficAI.vehicleGrid,
          isFirst,
        );
        this.crashFX.update(stepDt);
      }

      if (this.worldConfig.powerGrid && this.environment) {
        this.worldConfig.powerGrid.update(
          simDt,
          this.environment.hourFloat,
        );
      }
    }
  }

  applyRenderInterpolation(alpha) {
    if (alpha >= 0.999) return;

    const p = this.player;
    p._savedX = p.x;
    p._savedY = p.y;
    p.x = p.prevX + (p.x - p.prevX) * alpha;
    p.y = p.prevY + (p.y - p.prevY) * alpha;

    const vehicles = this.trafficAI.vehicles;
    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      v._savedX = v.x;
      v._savedY = v.y;
      v._savedAngle = v.angle;
      v.x = v.prevX + (v.x - v.prevX) * alpha;
      v.y = v.prevY + (v.y - v.prevY) * alpha;
      let da = v.angle - v.prevAngle;
      if (da > Math.PI) da -= Math.PI * 2;
      else if (da < -Math.PI) da += Math.PI * 2;
      v.angle = v.prevAngle + da * alpha;
    }

    const npcs = this.pedestrianAI.npcs;
    for (let i = 0; i < npcs.length; i++) {
      const n = npcs[i];
      n._savedX = n.x;
      n._savedY = n.y;
      n.x = n.prevX + (n.x - n.prevX) * alpha;
      n.y = n.prevY + (n.y - n.prevY) * alpha;
    }
  }

  restorePhysicsPoses(alpha) {
    if (alpha >= 0.999) return;

    this.player.x = this.player._savedX;
    this.player.y = this.player._savedY;

    const vehicles = this.trafficAI.vehicles;
    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      v.x = v._savedX;
      v.y = v._savedY;
      v.angle = v._savedAngle;
    }

    const npcs = this.pedestrianAI.npcs;
    for (let i = 0; i < npcs.length; i++) {
      const n = npcs[i];
      n.x = n._savedX;
      n.y = n._savedY;
    }
  }

  _bindSharedInputHygiene() {
    window.addEventListener("mousemove", (e) => {
      this.pointer.clientX = e.clientX;
      this.pointer.clientY = e.clientY;
      this.pointer.active = true;
    });

    window.addEventListener("pointerdown", () => {
      if (this.audio && !this.audio.isUnlocked) {
        this.audio.unlock();
      }
    });

    window.addEventListener("keydown", (e) => {
      if (this.audio && !this.audio.isUnlocked) {
        this.audio.unlock();
      }
      if (e.code === "ControlLeft") {
        this.leftCtrlPressed = true;
      }
    });

    window.addEventListener("keyup", (e) => {
      if (e.code === "ControlLeft") {
        this.leftCtrlPressed = false;
      }
      this.player.keys.delete(e.code);
    });

    window.addEventListener("blur", () => {
      this.leftCtrlPressed = false;
      this.player.keys.clear();
    });
  }

  bindEvents() {
    window.addEventListener("keydown", (e) => {
      if (
        !this.isGameActive ||
        this.isLoadingWorld ||
        !isSimulationStyleMode(this.modeState.gameMode)
      ) {
        return;
      }

      const activeTag = document.activeElement
        ? document.activeElement.tagName
        : "";
      const isTypingInInput =
        activeTag === "INPUT" || activeTag === "TEXTAREA";
      if (isTypingInInput) return;

      if (e.key === "Escape" && !e.repeat) {
        e.preventDefault();
        if (this.modeState.isPaused) {
          this.resumeSimulation();
        } else {
          this.openPauseModal();
        }
        return;
      }

      if (this.modeState.isPaused) return;

      if (
        e.code === "KeyC" &&
        !e.shiftKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey &&
        !e.repeat
      ) {
        e.preventDefault();
        this.toggleSmartphone();
        return;
      }

      this.player.keys.add(e.code);
    });

    this.canvas.addEventListener(
      "wheel",
      (e) => {
        if (
          !this.isGameActive ||
          this.isLoadingWorld ||
          !isSimulationStyleMode(this.modeState.gameMode) ||
          this.modeState.isPaused
        ) {
          return;
        }
        e.preventDefault();
        const rawDelta =
          Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
        if (rawDelta === 0) return;
        const factor = rawDelta > 0 ? 0.85 : 1.18;
        this.camera.setZoom(this.camera.targetZoom * factor);
      },
      { passive: false },
    );

    if (this.simHudEls.phoneToggleBtn) {
      this.simHudEls.phoneToggleBtn.addEventListener("click", (e) => {
        e.currentTarget.blur();
        this.toggleSmartphone();
      });
    }

    if (this.simHudEls.phoneCloseBtn) {
      this.simHudEls.phoneCloseBtn.addEventListener("click", (e) => {
        e.currentTarget.blur();
        this.toggleSmartphone(false);
      });
    }

    if (this.simHudEls.pauseBtn) {
      this.simHudEls.pauseBtn.addEventListener("click", (e) => {
        e.currentTarget.blur();
        this.openPauseModal();
      });
    }

    if (this.simHudEls.pauseResumeBtn) {
      this.simHudEls.pauseResumeBtn.addEventListener("click", (e) => {
        e.currentTarget.blur();
        this.resumeSimulation();
      });
    }

    if (this.simHudEls.pauseExitPreviewBtn) {
      this.simHudEls.pauseExitPreviewBtn.addEventListener("click", (e) => {
        e.currentTarget.blur();
        this.exitPreviewMode();
      });
    }

    if (this.simHudEls.pauseModal) {
      this.simHudEls.pauseModal.addEventListener("click", (e) => {
        if (e.target === this.simHudEls.pauseModal) {
          this.resumeSimulation();
        }
      });
    }
  }

  testModeBindEvents() {
    this.canvas.addEventListener("mousemove", (e) => {
      if (
        !this.isGameActive ||
        this.isLoadingWorld ||
        this.modeState.gameMode !== GAME_MODES.TEST
      ) {
        return;
      }
      const tm = this.renderer.tapeMeasure;
      if (tm.pointA && !tm.pointB) {
        tm.hoverWorld = this.screenToWorld(e.clientX, e.clientY);
      }
    });

    this.canvas.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      if (
        !this.isGameActive ||
        this.isLoadingWorld ||
        this.modeState.gameMode !== GAME_MODES.TEST
      ) {
        return;
      }
      const tm = this.renderer.tapeMeasure;
      const worldPt = this.screenToWorld(e.clientX, e.clientY);
      if (!tm.pointA) {
        tm.pointA = worldPt;
        tm.pointB = null;
        tm.hoverWorld = worldPt;
      } else if (!tm.pointB) {
        tm.pointB = worldPt;
        tm.hoverWorld = null;
      } else {
        tm.pointA = null;
        tm.pointB = null;
        tm.hoverWorld = null;
      }
    });

    window.addEventListener("keydown", (e) => {
      if (
        !this.isGameActive ||
        this.isLoadingWorld ||
        this.modeState.gameMode !== GAME_MODES.TEST
      ) {
        return;
      }

      const activeTag = document.activeElement
        ? document.activeElement.tagName
        : "";
      const isTypingInInput =
        activeTag === "INPUT" || activeTag === "TEXTAREA";

      if (e.key === "Escape") {
        if (this.terminal.isOpen) {
          e.preventDefault();
          this.terminal.close();
          return;
        }
        if (this.console.isOpen) {
          e.preventDefault();
          this.console.close();
          return;
        }
        if (this.audioPanel && this.audioPanel.isOpen) {
          e.preventDefault();
          this.audioPanel.close();
          return;
        }
      }

      if (isTypingInInput) {
        if (
          document.activeElement.id === "seedInput" &&
          e.key === "Enter"
        ) {
          this.loadWorld(document.getElementById("seedInput").value);
          document.activeElement.blur();
        }
        return;
      }

      if (e.code === "KeyT" && e.shiftKey && !e.repeat) {
        e.preventDefault();
        this.console.toggle();
        return;
      }

      if (
        e.code === "KeyT" &&
        !e.shiftKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.repeat
      ) {
        e.preventDefault();
        this.terminal.open();
        return;
      }

      if (e.code === "KeyG" && !e.repeat) {
        e.preventDefault();
        this.toggleDebugMode();
        return;
      }

      if (e.code === "KeyM" && !e.repeat) {
        e.preventDefault();
        this.audioPanel.toggle();
        return;
      }

      this.player.keys.add(e.code);
    });

    this.canvas.addEventListener("click", (e) => {
      if (
        !this.isGameActive ||
        this.isLoadingWorld ||
        this.modeState.gameMode !== GAME_MODES.TEST
      ) {
        return;
      }
      const { x: wx, y: wy } = this.screenToWorld(e.clientX, e.clientY);

      let closest = null;
      let minDist = Infinity;
      for (const v of this.trafficAI.vehicles) {
        const d = Math.hypot(v.x - wx, v.y - wy);
        const hitRadius = Math.max(
          5,
          (v.length || 4.5) * 0.65,
          (v.width || 1.9) * 1.5,
        );
        if (d < hitRadius && d < minDist) {
          minDist = d;
          closest = v;
        }
      }

      if (closest) {
        this.setInspectedVehicle(closest.id);
        this.console.log(
          "DEBUG",
          `Veículo #${closest.id} selecionado para inspeção.`,
        );
      } else if (this.renderer.inspectedVehicleId !== null) {
        this.setInspectedVehicle(null);
      }
    });

    document
      .getElementById("closeInspectorBtn")
      .addEventListener("click", () => {
        this.setInspectedVehicle(null);
      });

    this.canvas.addEventListener(
      "wheel",
      (e) => {
        if (
          !this.isGameActive ||
          this.isLoadingWorld ||
          this.modeState.gameMode !== GAME_MODES.TEST
        ) {
          return;
        }
        e.preventDefault();
        const rawDelta =
          Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
        if (rawDelta === 0) return;
        const stepDir = rawDelta > 0 ? 1 : -1;
        if (this.leftCtrlPressed && e.ctrlKey) {
          PERSPECTIVE.setPitch(
            PERSPECTIVE.TARGET_PITCH_DEG + stepDir * 4.5,
          );
          return;
        }
        if (e.shiftKey) {
          PERSPECTIVE.setYaw(PERSPECTIVE.TARGET_YAW_DEG + stepDir * 7.5);
          return;
        }
        const factor = rawDelta > 0 ? 0.85 : 1.18;
        this.camera.setZoom(this.camera.targetZoom * factor);
      },
      { passive: false },
    );

    this.canvas.addEventListener("mousedown", (e) => {
      if (
        !this.isGameActive ||
        this.isLoadingWorld ||
        this.modeState.gameMode !== GAME_MODES.TEST
      ) {
        return;
      }
      if (e.button === 1) {
        e.preventDefault();
        this.resetView();
      }
    });

    this.canvas.addEventListener("auxclick", (e) => {
      if (e.button === 1) {
        e.preventDefault();
      }
    });

    document.getElementById("zoomInBtn").addEventListener("click", () => {
      this.camera.setZoom(this.camera.targetZoom * 1.3);
    });
    document
      .getElementById("zoomOutBtn")
      .addEventListener("click", () => {
        this.camera.setZoom(this.camera.targetZoom * 0.75);
      });

    document
      .getElementById("radarScaleBtn")
      .addEventListener("click", () => {
        const btn = document.getElementById("radarScaleBtn");
        if (this.renderer.radarRadiusMeters > 10000) {
          this.renderer.radarRadiusMeters = 6000;
          btn.textContent = "±6 km";
        } else {
          this.renderer.radarRadiusMeters = 35000;
          btn.textContent = "±35 km";
        }
      });

    document
      .getElementById("applySeedBtn")
      .addEventListener("click", () => {
        this.loadWorld(document.getElementById("seedInput").value);
      });

    document
      .getElementById("randomSeedBtn")
      .addEventListener("click", () => {
        const prefixes = [
          "RODOVIA",
          "DOWNTOWN",
          "HORIZONTE",
          "EIXO",
          "NORTE",
          "SUL",
          "VIA",
          "LESTE",
          "OESTE",
          "CENTRO",
          "NORDESTE",
          "SUDESTE",
          "PLANALTO",
          "VALE",
          "SERRA",
          "LITORAL",
          "COSTA",
          "BAIXADA",
          "MORRO",
          "CAMPO",
          "CERRADO",
          "PAMPA",
          "MATA",
          "BOSQUE",
          "RIO",
          "LAGO",
          "LAGOA",
          "AVENIDA",
          "RUA",
          "ALAMEDA",
          "BOULEVARD",
          "MARGINAL",
          "EXPRESSA",
          "PERIMETRAL",
          "ANEL",
          "CONTORNO",
          "TREVO",
          "VIADUTO",
          "PONTE",
          "TUNEL",
          "CORREDOR",
          "RAMAL",
          "RADIAL",
          "TRANSVERSAL",
          "COLETORA",
          "TRONCO",
          "TRAVESSA",
          "ESTRADA",
          "PISTA",
          "ROTATORIA",
          "DESVIO",
          "ROTA",
          "TRAJETO",
          "MARCO",
          "ATALHO",
          "DISTRITO",
          "SETOR",
          "BAIRRO",
          "QUADRA",
          "VILA",
          "JARDIM",
          "PARQUE",
          "PRACA",
          "LARGO",
          "ORLA",
          "PORTO",
          "CAIS",
          "TERMINAL",
          "ESTACAO",
          "FERROVIA",
          "METRO",
          "AEROPORTO",
          "MERCADO",
          "COMERCIO",
          "INDUSTRIA",
          "POLO",
          "ZONA",
          "SUBURBIO",
          "CIDADE",
          "CAPITAL",
          "ESPLANADA",
          "IPE",
          "PINHEIROS",
          "CEDRO",
          "ARAUCARIA",
          "JACARANDA",
          "PALMEIRAS",
          "PAINEIRAS",
          "BURI",
          "MANGUEIRA",
          "RIBEIRAO",
          "CORREGO",
          "CASCATA",
          "PEDRA",
          "MIRANTE",
          "ALVORADA",
          "AURORA",
          "ESPERANCA",
          "PROGRESSO",
          "UNIAO",
          "LIBERDADE",
          "REPUBLICA",
          "ATLANTICA",
          "BANDEIRANTES",
          "IMIGRANTES",
          "PAULISTA",
          "INTERIOR",
        ];
        const p = prefixes[Math.floor(Math.random() * prefixes.length)];
        const num = Math.floor(1000 + Math.random() * 8999);
        this.loadWorld(`${p}-${num}`);
      });

    document
      .getElementById("toggleDebugBtn")
      .addEventListener("click", () => {
        this.toggleDebugMode();
      });

    document
      .getElementById("togglePlayerPhysicsBtn")
      .addEventListener("click", () => {
        this.setPlayerPhysicsMode(!this.player.physicsEnabled);
      });

    const enterPreviewBtn = document.getElementById("enterPreviewBtn");
    if (enterPreviewBtn) {
      enterPreviewBtn.addEventListener("click", (e) => {
        e.currentTarget.blur();
        this.enterPreviewMode();
      });
    }
  }

  showToast(msg) {
    const banner = document.getElementById("toastBanner");
    const text = document.getElementById("toastText");
    text.textContent = msg;
    banner.style.opacity = "1";
    clearTimeout(this.toastTimeout);
    this.toastTimeout = setTimeout(() => {
      banner.style.opacity = "0";
    }, 2400);
  }

  updateHUD() {
    if (this.timeSystem) {
      const tSnap = this.timeSystem.getSnapshot();
      const phaseSuffix = this.environment
        ? ` ${this.environment.phaseIcon}`
        : "";
      this._setHudText(
        "dateTime",
        this.hudEls.dateTime,
        `${tSnap.formattedFull}${phaseSuffix}`,
      );

      if (isSimulationStyleMode(this.modeState.gameMode)) {
        const cleanClock = formatCleanClock(tSnap);
        const hm = `${String(tSnap.hour).padStart(2, "0")}:${String(tSnap.minute).padStart(2, "0")}`;
        if (this.simHudEls.clockText) {
          this._setHudText("simClock", this.simHudEls.clockText, cleanClock);
        }
        if (this.simHudEls.phaseLabel && this.environment) {
          this._setHudText(
            "simPhase",
            this.simHudEls.phaseLabel,
            this.environment.phaseLabel,
          );
        }
        if (this.simHudEls.phoneStatusTime) {
          this._setHudText(
            "simPhoneStatus",
            this.simHudEls.phoneStatusTime,
            hm,
          );
        }
        if (this.simHudEls.phoneBigTime) {
          this._setHudText("simPhoneBig", this.simHudEls.phoneBigTime, hm);
        }
        if (this.simHudEls.phoneDate) {
          this._setHudText(
            "simPhoneDate",
            this.simHudEls.phoneDate,
            `${tSnap.dayNameShort || "Dia"}, ${String(tSnap.day).padStart(2, "0")}/${String(tSnap.month).padStart(2, "0")}/${tSnap.year}`,
          );
        }
        if (this.modeState.isPaused && this.simHudEls.pauseClockValue) {
          this._setHudText(
            "simPauseClock",
            this.simHudEls.pauseClockValue,
            cleanClock,
          );
        }
      }

      const activeEvents = this.timeSystem.getActiveEvents();
      let eventLabel = "Nenhuma";
      if (activeEvents.length > 0) {
        const ev = activeEvents[0];
        eventLabel =
          ev.subEvent && ev.subEvent.isPeakDay
            ? `${ev.shortName} (Dia 28!)`
            : ev.shortName;
        if (activeEvents.length > 1) {
          eventLabel += ` (+${activeEvents.length - 1})`;
        }
      }
      this._setHudText(
        "activeEvent",
        this.hudEls.activeEvent,
        eventLabel,
      );
    }

    const pxM = Math.round(this.player.x);
    const pyM = Math.round(this.player.y);
    const distMeters = Math.hypot(this.player.x, this.player.y);
    const distKm = (distMeters / 1000).toFixed(2);
    const zoomPct = this.renderer.getVisualZoom() * 100;
    const zoomLabel =
      zoomPct >= 10
        ? `${Math.round(zoomPct)}%`
        : zoomPct >= 1
          ? `${zoomPct.toFixed(1)}%`
          : `${zoomPct.toFixed(2)}%`;

    const pxPerM = CONSTANTS.BASE_PIXELS_PER_METER;
    this._setHudText("m", this.hudEls.coordsM, `${pxM}m, ${pyM}m`);
    this._setHudText(
      "px",
      this.hudEls.coordsPx,
      `${Math.round(this.player.x * pxPerM)}px, ${Math.round(this.player.y * pxPerM)}px`,
    );
    this._setHudText(
      "dist",
      this.hudEls.distCenter,
      `${distKm} km (${Math.round(distMeters)} m)`,
    );
    this._setHudText(
      "ch",
      this.hudEls.chunks,
      String(this.chunkManager.activeChunks.size),
    );
    this._setHudText(
      "veh",
      this.hudEls.vehicles,
      String(this.trafficAI.vehicles.length),
    );
    this._setHudText("zoom", this.hudEls.zoom, zoomLabel);
  }

  loop(now) {
    if (!this.isGameActive || this.isLoadingWorld) {
      this.lastTime = now;
      requestAnimationFrame(this._boundLoop);
      return;
    }

    if (this.modeState.isPaused) {
      if (this._needsPausedRedraw && this.renderer && this.chunkManager) {
        this._needsPausedRedraw = false;
        this.renderer.render(this.width, this.height);
      }
      this.lastTime = now;
      this.lastRenderTime = now;
      requestAnimationFrame(this._boundLoop);
      return;
    }

    const rawFrameMs = Math.max(1, now - this.lastTime);
    this.lastTime = now;
    const clampedDt = Math.min(this.MAX_FRAME_DT, rawFrameMs / 1000);

    this.simAccumulator += clampedDt;
    let substeps = 0;
    while (
      this.simAccumulator >= this.FIXED_DT &&
      substeps < this.MAX_SUBSTEPS
    ) {
      this.fixedUpdate(this.FIXED_DT);
      this.simAccumulator -= this.FIXED_DT;
      substeps++;
    }
    if (
      substeps === this.MAX_SUBSTEPS &&
      this.simAccumulator > this.FIXED_DT
    ) {
      this.simAccumulator = 0;
    }

    this.renderAccumulatorMs += rawFrameMs;
    if (
      this.lockRender60Fps &&
      this.renderAccumulatorMs < this.renderIntervalMs - 2.2
    ) {
      requestAnimationFrame(this._boundLoop);
      return;
    }
    if (this.lockRender60Fps) {
      this.renderAccumulatorMs = Math.max(
        0,
        Math.min(
          this.renderIntervalMs,
          this.renderAccumulatorMs - this.renderIntervalMs,
        ),
      );
    }

    const renderDt = Math.min(
      0.05,
      Math.max(0.001, (now - this.lastRenderTime) / 1000),
    );
    this.lastRenderTime = now;

    const instantFps = 1 / renderDt;
    this.fpsSmoothed = this.fpsSmoothed * 0.9 + instantFps * 0.1;

    const cpuStart = performance.now();
    const alpha =
      this.timeScale === 0
        ? 1
        : Math.min(1, Math.max(0, this.simAccumulator / this.FIXED_DT));

    this.applyRenderInterpolation(alpha);
    PERSPECTIVE.update(renderDt);
    const inspectedId = this.renderer.inspectedVehicleId;
    let followedVehicle = null;
    if (inspectedId !== null) {
      followedVehicle = this.trafficAI.vehicles.find(
        (v) => v.id === inspectedId,
      );
      if (!followedVehicle) {
        this.setInspectedVehicle(null);
      }
    }
    this.camera.update(
      renderDt,
      followedVehicle ? followedVehicle.x : this.player.x,
      followedVehicle ? followedVehicle.y : this.player.y,
    );

    if (this.environment) {
      this.environment.update(this.timeSystem);
    }

    if (this.audio) {
      if (this.worldAudio) {
        this.worldAudio.update(
          renderDt,
          this.player,
          this.camera,
          this.timeScale,
        );
      }
      this.audio.update(renderDt, {
        listenerX: this.player.x,
        listenerY: this.player.y,
        worldConfig: this.worldConfig,
      });
      if (this.audioPanel && this.audioPanel.isOpen) {
        this.audioPanel.updateStats();
      }
    }

    const { viewHalfW, viewHalfH } = this.camera.getWorldViewBounds(
      this.width,
      this.height,
    );

    this.chunkManager.update(
      this.camera.x,
      this.camera.y,
      viewHalfW,
      viewHalfH,
    );
    this.renderer.render(this.width, this.height);
    this.restorePhysicsPoses(alpha);

    this.hudAccumulator += renderDt;
    if (this.hudAccumulator >= this.HUD_INTERVAL) {
      this.hudAccumulator %= this.HUD_INTERVAL;
      this.updateHUD();
      this.updateInspectorHUD();

      const isH = this.worldConfig.mainOrientation === "H";
      const minS = isH
        ? this.camera.x - viewHalfW
        : this.camera.y - viewHalfH;
      const maxS = isH
        ? this.camera.x + viewHalfW
        : this.camera.y + viewHalfH;
      const stats = this.navNetwork.getGraphStats(minS, maxS);
      const cpuMs = performance.now() - cpuStart;
      this.console.updateMetrics(
        this.fpsSmoothed,
        cpuMs,
        stats.nodeCount,
        stats.segCount,
      );
    }

    requestAnimationFrame(this._boundLoop);
  }
}
