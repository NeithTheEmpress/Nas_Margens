
export const GAME_META = {
    titleTop: "NAS",
    titleMain: "MARGENS",
    versionNumber: "1.3",
    versionStage: "Alfa",
    get versionShort() {
        return `${this.versionNumber} ${this.versionStage}`;
    },
    get versionFull() {
        return `Versão ${this.versionNumber} ${this.versionStage}`;
    },
};

export function applyGameMetadata() {
    document.title = `${GAME_META.titleTop} ${GAME_META.titleMain} (${GAME_META.versionShort})`;
    document.querySelectorAll("[data-game-version]").forEach((el) => {
        const format = el.getAttribute("data-game-version");
        if (format === "eyebrow") {
            el.textContent = `${GAME_META.versionFull}`.toUpperCase();
        } else if (format === "short") {
            el.textContent = GAME_META.versionShort;
        } else {
            el.textContent = GAME_META.versionFull;
        }
    });
    document.querySelectorAll("[data-game-title-top]").forEach((el) => {
        el.textContent = GAME_META.titleTop;
    });
    document.querySelectorAll("[data-game-title-main]").forEach((el) => {
        el.textContent = GAME_META.titleMain;
    });
    const loadingEyebrow = document.getElementById("loadingEyebrow");
    if (loadingEyebrow) {
        loadingEyebrow.textContent = `${GAME_META.titleTop} ${GAME_META.titleMain} • ${GAME_META.versionShort} • Modo Teste`;
    }
}

export const METRIC = {
    LEGACY_PX_PER_METER: 100.0,
    PX_PER_METER: 2000.0 / 3.5,
};
METRIC.PRESERVE_PX_RATIO = METRIC.LEGACY_PX_PER_METER / METRIC.PX_PER_METER;
METRIC.VISUAL_ZOOM_RATIO = METRIC.PX_PER_METER / METRIC.LEGACY_PX_PER_METER;

export const CONSTANTS = {
    CHUNK_SIZE: 100,
    MAX_BRANCH_DIST: 5000,
    MIN_BRANCH_GAP: 800,

    LANE_WIDTH: 3.15,
    LANE_BASE_WIDTH: 3.5,

    SIDEWALK_WIDTH: 2.5,

    SHOULDER_WIDTH: 2.1,
    BORDER_WIDTH: 0.24,
    MEDIAN_WIDTH: 2.4,
    UTURN_SPACING: 1200,
    FILLET_RADIUS: 10.5,

    BASE_PIXELS_PER_METER: METRIC.PX_PER_METER,

    ACTIVE_TRAFFIC_RADIUS: 750,
    DESPAWN_RADIUS: 980,
    CITY_AREA_M2: 2000000000,
    CITY_BARRIER_OFFSET: 500,

    EXP_LANES_PER_DIR: 3,
    EXP_MEDIAN_WIDTH: 2.4,
    EXP_SHOULDER_WIDTH: 1.9,
    EXP_CORNER_SHIFT: 8.0,
    EXP_UTURN_SPACING: 1500,

    BIKE_LANE_WIDTH: 1.15,
    BIKE_HALF_WIDTH: 1.15,
    BIKE_DIVIDER_WIDTH: 0.16,
};

CONSTANTS.EXP_HALF_MEDIAN = CONSTANTS.EXP_MEDIAN_WIDTH / 2;
CONSTANTS.EXP_HALF_ROADWAY =
    CONSTANTS.EXP_HALF_MEDIAN +
    CONSTANTS.EXP_LANES_PER_DIR * CONSTANTS.LANE_WIDTH +
    CONSTANTS.EXP_SHOULDER_WIDTH;
CONSTANTS.EXP_TOTAL_HALF_WIDTH =
    CONSTANTS.EXP_HALF_ROADWAY + CONSTANTS.BORDER_WIDTH;
CONSTANTS.EXP_CORNER_TRIM =
    CONSTANTS.EXP_HALF_ROADWAY + CONSTANTS.EXP_CORNER_SHIFT;

CONSTANTS.LANE_SCALE = CONSTANTS.LANE_WIDTH / CONSTANTS.LANE_BASE_WIDTH;
export const LANE_K = CONSTANTS.LANE_SCALE;

CONSTANTS.AVE_CURB_WIDTH = 0.35;
CONSTANTS.AVE_CORNER_RADIUS = 6.5;
CONSTANTS.AVE_CROSSWALK_GAP = 1.4;
CONSTANTS.AVE_CROSSWALK_WIDTH = 3.8;

CONSTANTS.BIKE_MARGIN_SHIFT =
    CONSTANTS.BIKE_DIVIDER_WIDTH + CONSTANTS.BIKE_HALF_WIDTH * 2;
