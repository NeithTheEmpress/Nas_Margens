export const GAME_MODES = Object.freeze({
  TEST: "test",
  PREVIEW: "preview",
  SIMULATION: "simulation",
});

export function isSimulationStyleMode(gameMode) {
  return (
    gameMode === GAME_MODES.PREVIEW || gameMode === GAME_MODES.SIMULATION
  );
}

export function createInitialModeState() {
  return {
    gameMode: GAME_MODES.TEST,
    isPaused: false,
    isSmartphoneOpen: false,
    prevTestDebugEnabled: false,
    prevTestPhysicsEnabled: false,
    prePauseTimeScale: 1.0,
  };
}

export function enterPreviewState(
  state,
  currentDebugEnabled = false,
  currentPhysicsEnabled = false,
  currentTimeScale = 1.0,
) {
  if (state.gameMode === GAME_MODES.PREVIEW) return state;
  return {
    ...state,
    gameMode: GAME_MODES.PREVIEW,
    isPaused: false,
    isSmartphoneOpen: false,
    prevTestDebugEnabled: Boolean(currentDebugEnabled),
    prevTestPhysicsEnabled: Boolean(currentPhysicsEnabled),
    prePauseTimeScale: currentTimeScale > 0 ? currentTimeScale : 1.0,
  };
}

export function toggleSmartphoneState(state) {
  if (!isSimulationStyleMode(state.gameMode) || state.isPaused) {
    return state;
  }
  return {
    ...state,
    isSmartphoneOpen: !state.isSmartphoneOpen,
  };
}

export function openPauseState(state, currentTimeScale = 1.0) {
  if (!isSimulationStyleMode(state.gameMode) || state.isPaused) {
    return state;
  }
  return {
    ...state,
    isPaused: true,
    prePauseTimeScale: currentTimeScale > 0 ? currentTimeScale : state.prePauseTimeScale || 1.0,
  };
}

export function resumeFromPauseState(state) {
  if (!state.isPaused) {
    return {
      nextState: state,
      restoredTimeScale: state.prePauseTimeScale || 1.0,
    };
  }
  const restored = state.prePauseTimeScale > 0 ? state.prePauseTimeScale : 1.0;
  return {
    nextState: {
      ...state,
      isPaused: false,
    },
    restoredTimeScale: restored,
  };
}

export function exitPreviewState(state) {
  const restoreDebug = Boolean(state.prevTestDebugEnabled);
  const restorePhysics = Boolean(state.prevTestPhysicsEnabled);
  const restoreTimeScale =
    state.prePauseTimeScale > 0 ? state.prePauseTimeScale : 1.0;
  return {
    nextState: {
      ...state,
      gameMode: GAME_MODES.TEST,
      isPaused: false,
      isSmartphoneOpen: false,
    },
    restoreDebug,
    restorePhysics,
    restoreTimeScale,
  };
}

export function formatCleanClock(snapshot) {
  if (!snapshot) return "--/-- · 08:00";
  const dayNames = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
  const monthNames = [
    "Jan",
    "Fev",
    "Mar",
    "Abr",
    "Mai",
    "Jun",
    "Jul",
    "Ago",
    "Set",
    "Out",
    "Nov",
    "Dez",
  ];
  const weekday =
    typeof snapshot.dayOfWeek === "number"
      ? dayNames[snapshot.dayOfWeek] || "Dia"
      : (snapshot.dayNameShort || "Dia");
  const month =
    typeof snapshot.month === "number"
      ? monthNames[snapshot.month - 1] || "---"
      : (snapshot.monthNameShort || "---");
  const day = String(snapshot.day ?? 1).padStart(2, "0");
  const hour = String(snapshot.hour ?? 8).padStart(2, "0");
  const minute = String(snapshot.minute ?? 0).padStart(2, "0");
  return `${weekday}, ${day} ${month} · ${hour}:${minute}`;
}
