
import { CONSTANTS } from "./global_constants.js";

export const buildRoadCfg = (opts) => {
    const curbWidth = opts.curbWidth ?? CONSTANTS.AVE_CURB_WIDTH;
    const sidewalkWidth = opts.sidewalkWidth ?? CONSTANTS.SIDEWALK_WIDTH;
    const vergeWidth = opts.vergeWidth ?? 0.45;
    const curbOuter = opts.asphaltHalf + curbWidth;
    const sidewalkOuter = curbOuter + sidewalkWidth;
    return {
        ...opts,
        curbWidth,
        sidewalkWidth,
        vergeWidth,
        curbOuter,
        sidewalkOuter,
        totalHalfWidth: sidewalkOuter + vergeWidth,
    };
};

export const AVENUE_CONFIGS = {
    AVE_2L_MEDIAN: buildRoadCfg({
        key: "AVE_2L_MEDIAN",
        label: "Avenida 2 Faixas + Canteiro",
        oneWay: false,
        lanesPerDir: 1,
        medianWidth: 2.4,
        hasMedianSidewalk: false,
        medianSidewalkWidth: 0,
        asphaltHalf: 2.4 / 2 + 1 * CONSTANTS.LANE_WIDTH,
        speedLimit: 18.0,
    }),
    AVE_3L_ONEWAY: buildRoadCfg({
        key: "AVE_3L_ONEWAY",
        label: "Avenida 3 Faixas (Mão Única)",
        oneWay: true,
        lanesPerDir: 3,
        medianWidth: 0,
        hasMedianSidewalk: false,
        medianSidewalkWidth: 0,
        asphaltHalf: (3 * CONSTANTS.LANE_WIDTH) / 2,
        speedLimit: 19.5,
    }),
    AVE_3L_WIDE: buildRoadCfg({
        key: "AVE_3L_WIDE",
        label: "Avenida 3 Faixas + Canteiro Amplo",
        oneWay: false,
        lanesPerDir: 3,
        medianWidth: 8.5,
        hasMedianSidewalk: true,
        medianSidewalkWidth: CONSTANTS.SIDEWALK_WIDTH,
        asphaltHalf: 8.5 / 2 + 3 * CONSTANTS.LANE_WIDTH,
        speedLimit: 21.0,
    }),
    STREET_2W: buildRoadCfg({
        key: "STREET_2W",
        label: "Rua Mão Dupla",
        oneWay: false,
        lanesPerDir: 1,
        medianWidth: 0,
        hasMedianSidewalk: false,
        medianSidewalkWidth: 0,
        asphaltHalf: 1 * CONSTANTS.LANE_WIDTH,
        speedLimit: 11.0,
    }),
    STREET_1W: buildRoadCfg({
        key: "STREET_1W",
        label: "Rua Mão Única",
        oneWay: true,
        lanesPerDir: 2,
        medianWidth: 0,
        hasMedianSidewalk: false,
        medianSidewalkWidth: 0,
        asphaltHalf: 1 * CONSTANTS.LANE_WIDTH,
        curbWidth: CONSTANTS.AVE_CURB_WIDTH,
        sidewalkWidth: CONSTANTS.SIDEWALK_WIDTH,
        vergeWidth: 0.45,
        speedLimit: 11.5,
    }),
    TERMINAL_ACCESS: buildRoadCfg({
        key: "TERMINAL_ACCESS",
        label: "Acesso Exclusivo Terminal Rodoviário",
        oneWay: false,
        lanesPerDir: 2,
        medianWidth: 2.0,
        hasMedianSidewalk: false,
        medianSidewalkWidth: 0,
        asphaltHalf: 2.0 / 2 + 2 * CONSTANTS.LANE_WIDTH,
        sidewalkWidth: CONSTANTS.SIDEWALK_WIDTH,
        speedLimit: 14.0,
        isBusOnly: true,
    }),
};

export const ZONE_CATEGORIES = {
    CENTRAL: {
        key: "CENTRAL",
        label: "Central",
        ground: "rgba(241 99 99 / 0.14)",
        border: "rgba(5 8 6 / 0.35)",
        lotBase: "#41485c",
        buildingFill: "#cbd5e1",
        radar: "rgba(250, 204, 21, 0.22)",
        blockAreaRange: [1.8, 2.6],
    },
    RESIDENCIAL: {
        key: "RESIDENCIAL",
        label: "Residencial",
        ground: "rgba(222 220 74 / 0.04)",
        border: "rgba(200 255 0 / 0.11)",
        lotBase: "rgb(60 68 26)",
        buildingFill: "#64748b",
        radar: "rgba(170 222 74 / 0.14)",
        blockAreaRange: [2.2, 3.4],
    },
    COMERCIAL: {
        key: "COMERCIAL",
        label: "Comercial",
        ground: "rgba(44 81 133 / 0.34)",
        border: "rgba(56, 189, 248, 0.40)",
        lotBase: "#3c4554",
        buildingFill: "#94a3b8",
        radar: "rgba(56, 189, 248, 0.15)",
        blockAreaRange: [2.6, 4.1],
    },
    INDUSTRIAL: {
        key: "INDUSTRIAL",
        label: "Industrial",
        ground: "rgba(126 49 35 / 0.38)",
        border: "rgba(251 79 36 / 0.4)",
        lotBase: "#474039",
        buildingFill: "#78716c",
        radar: "rgba(245, 158, 11, 0.16)",
        blockAreaRange: [4.2, 6.0],
    },
    MISTA: {
        key: "MISTA",
        label: "Mista",
        ground: "rgba(95 66 122 / 0.32)",
        border: "rgba(167, 139, 250, 0.36)",
        lotBase: "#3e4c49",
        buildingFill: "#818cf8",
        radar: "rgba(167, 139, 250, 0.14)",
        blockAreaRange: [2.0, 2.9],
    },
    INSTITUCIONAL: {
        key: "INSTITUCIONAL",
        label: "Institucional",
        ground: "rgba(60 121 139 / 0.34)",
        border: "rgba(45, 212, 191, 0.40)",
        lotBase: "#33525b",
        buildingFill: "#cbd5e1",
        radar: "rgba(45, 212, 191, 0.15)",
        blockAreaRange: [3.2, 4.9],
    },
    VERDE: {
        key: "VERDE",
        label: "Verde",
        ground: "rgba(24, 72, 32, 0.42)",
        border: "rgba(53 197 34 / 0.42)",
        lotBase: "#224e25",
        buildingFill: "#166534",
        radar: "rgba(34, 197, 94, 0.18)",
        blockAreaRange: [4.0, 6.0],
    },
};

export const SOCIOECONOMIC_ZONES = {
    CENTRAL: {
        key: "CENTRAL",
        tier: 5,
        label: "Centro Metropolitano",
        color: "#FF0000",
        groundTint: "rgba(255 0 0 / 0.34)",
        buildingHints: {
            maxFloors: 36,
            lotOccupancy: 0.78,
            avgLotSizeScale: 0.95,
            greenRatio: 0.16,
            style: "central_dense_mixed",
        },
    },
    BAIXISSIMA: {
        key: "BAIXISSIMA",
        tier: 0,
        label: "Renda Baixíssima",
        color: "#FF4800",
        groundTint: "rgba(255 94 0 / 0.34)",
        buildingHints: {
            maxFloors: 2,
            lotOccupancy: 0.88,
            avgLotSizeScale: 0.72,
            greenRatio: 0.05,
            style: "compact_informal",
        },
    },
    BAIXA: {
        key: "BAIXA",
        tier: 1,
        label: "Renda Baixa",
        color: "#FFC400",
        groundTint: "rgba(255 208 0 / 0.34)",
        buildingHints: {
            maxFloors: 4,
            lotOccupancy: 0.78,
            avgLotSizeScale: 0.88,
            greenRatio: 0.1,
            style: "popular_dense",
        },
    },
    MEDIA: {
        key: "MEDIA",
        tier: 2,
        label: "Renda Média",
        color: "#2BFF00",
        groundTint: "rgba(30 255 0 / 0.34)",
        buildingHints: {
            maxFloors: 9,
            lotOccupancy: 0.65,
            avgLotSizeScale: 1.0,
            greenRatio: 0.18,
            style: "urban_standard",
        },
    },
    ALTA: {
        key: "ALTA",
        tier: 3,
        label: "Renda Alta",
        color: "#14b8a6",
        groundTint: "rgba(20, 184, 166, 0.44)",
        buildingHints: {
            maxFloors: 18,
            lotOccupancy: 0.52,
            avgLotSizeScale: 1.28,
            greenRatio: 0.28,
            style: "upscale_modern",
        },
    },
    ALTISSIMA: {
        key: "ALTISSIMA",
        tier: 4,
        label: "Renda Altíssima",
        color: "#0011FF",
        groundTint: "rgba(38 0 255 / 0.34)",
        buildingHints: {
            maxFloors: 32,
            lotOccupancy: 0.42,
            avgLotSizeScale: 1.55,
            greenRatio: 0.36,
            style: "luxury_highrise_or_estate",
        },
    },
};

export const MICROBIOME_ORDER = [
    "BAIXISSIMA",
    "BAIXA",
    "MEDIA",
    "ALTA",
    "ALTISSIMA",
];

export const NPC_CONFIG = {
    MAX_NPCS: 80,
    ACTIVE_SIM_RADIUS: 680,
    DESPAWN_RADIUS: 880,
    RADIUS_METERS: 0.42,
    MIN_SCREEN_PX: 3.0,
    WALK_SPEED_RANGE: [1.15, 1.65],
    CROSS_SPEED_MULT: 1.22,
    VEHICLE_CHECK_DIST: 24.0,
    SIDEWALK_LATERAL_PAD: 0.15,
    AVOIDANCE_RADIUS: 2.2,
    COLORS: [
        "#fbbf24",
        "#38bdf8",
        "#f472b6",
        "#a3e635",
        "#f8fafc",
        "#fb923c",
    ],
    SAFE_ZONES: {
        SIDEWALK: "SIDEWALK",
        MEDIAN_SIDEWALK: "MEDIAN_SIDEWALK",
        CROSSWALK: "CROSSWALK",
    },

    NEURAL_WEIGHTS: {
        hidden: [
            [0.2, 1.35, 0.9, 0.4, -0.35, 0.45],
            [0.1, 0.25, 1.45, 1.25, -0.5, -0.15],
            [0.0, 0.55, 0.3, -0.2, -0.85, 1.2],
        ],
        output: [1.15, 1.3, 0.75],
        crosswalkThreshold: 0.15,
    },
};

export const TIME_CONFIG = {
    START_YEAR: 2031,
    PRIDE_MONTH: 6,
    SEED_START_DAY_MIN: 2,
    SEED_START_DAY_MAX: 25,
    DEFAULT_START_HOUR: 8,
    DEFAULT_START_MINUTE: 0,
    DEFAULT_START_SECOND: 0,
    GAME_SECONDS_PER_REAL_SECOND: 12,
    MONTH_NAMES: [
        "Janeiro",
        "Fevereiro",
        "Março",
        "Abril",
        "Maio",
        "Junho",
        "Julho",
        "Agosto",
        "Setembro",
        "Outubro",
        "Novembro",
        "Dezembro",
    ],
    MONTH_SHORT: [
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
    ],
    WEEKDAY_NAMES: [
        "Domingo",
        "Segunda-feira",
        "Terça-feira",
        "Quarta-feira",
        "Quinta-feira",
        "Sexta-feira",
        "Sábado",
    ],
    WEEKDAY_SHORT: ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"],
};

export const DATE_RULE_HELPERS = {
    isDateInRange(month, day, startMonth, startDay, endMonth, endDay) {
        const cur = month * 100 + day;
        const start = startMonth * 100 + startDay;
        const end = endMonth * 100 + endDay;

        if (start <= end) {
            return cur >= start && cur <= end;
        }
        return cur >= start || cur <= end;
    },

    isTimeInRange(hour, minute, schedule) {
        if (schedule.allDay) return true;

        const curMin = hour * 60 + minute;
        const startMin =
            (schedule.startHour ?? 0) * 60 + (schedule.startMinute ?? 0);
        const endMin = (schedule.endHour ?? 23) * 60 + (schedule.endMinute ?? 59);

        if (startMin <= endMin) {
            return curMin >= startMin && curMin <= endMin;
        }
        return curMin >= startMin || curMin <= endMin;
    },
};

export const COMMEMORATIVE_DATES = {
    MES_DO_ORGULHO: {
        id: "MES_DO_ORGULHO",
        name: "Mês do Orgulho LGBTQIA+",
        shortName: "Mês do Orgulho",
        category: "CULTURAL",
        recurrence: "ANNUAL",
        description:
            "Celebrado anualmente durante todo o mês de junho em memória da Rebelião de Stonewall (28 de junho de 1969).",
        schedule: {
            startMonth: 6,
            startDay: 1,
            endMonth: 6,
            endDay: 30,
            allDay: true,
            startHour: 0,
            startMinute: 0,
            endHour: 23,
            endMinute: 59,
            peakDay: 28,
        },
        checkDateCondition(snapshot) {
            const s = this.schedule;
            return DATE_RULE_HELPERS.isDateInRange(
                snapshot.month,
                snapshot.day,
                s.startMonth,
                s.startDay,
                s.endMonth,
                s.endDay,
            );
        },
        checkTimeCondition(snapshot) {
            return DATE_RULE_HELPERS.isTimeInRange(
                snapshot.hour,
                snapshot.minute,
                this.schedule,
            );
        },
        isActive(snapshot) {
            return (
                this.checkDateCondition(snapshot) && this.checkTimeCondition(snapshot)
            );
        },
        getSubEvent(snapshot) {
            if (!this.isActive(snapshot)) return null;
            if (snapshot.day === this.schedule.peakDay) {
                return {
                    id: "DIA_INTERNACIONAL_DO_ORGULHO",
                    name: "Dia Internacional do Orgulho LGBTQIA+",
                    isPeakDay: true,
                };
            }
            return null;
        },
        getProgress(snapshot) {
            if (!this.checkDateCondition(snapshot)) return 0;
            const s = this.schedule;
            const startMs = Date.UTC(
                snapshot.year,
                s.startMonth - 1,
                s.startDay,
                0,
                0,
                0,
            );
            const endMs = Date.UTC(
                snapshot.year,
                s.endMonth - 1,
                s.endDay,
                23,
                59,
                59,
            );
            const total = Math.max(1, endMs - startMs);
            return Math.max(
                0,
                Math.min(1, (snapshot.timestampMs - startMs) / total),
            );
        },
        getModifiers(snapshot) {
            const subEvent = this.getSubEvent(snapshot);
            const isPeak = Boolean(subEvent && subEvent.isPeakDay);
            return {
                themeColor: "#ec4899",
                palette: [
                    "#ef4444",
                    "#f97316",
                    "#eab308",
                    "#22c55e",
                    "#3b82f6",
                    "#a855f7",
                ],
                isPeakDay: isPeak,
                subEventName: subEvent ? subEvent.name : null,
                pedestrianActivityMultiplier: isPeak ? 1.25 : 1.1,
            };
        },
        onStart(snapshot, context) {
            if (context && context.console) {
                context.console.log(
                    "WORLD",
                    `Bem vindas ao mês do orgulho: ${this.name}`,
                    `${snapshot.formattedDate} ${snapshot.formattedTime}`,
                );
            }
        },
        onUpdate(snapshot, dtGame, context) {
            if (
                context &&
                context.console &&
                snapshot.day === this.schedule.peakDay &&
                !this._loggedPeakYear?.[snapshot.year]
            ) {
                this._loggedPeakYear = this._loggedPeakYear || {};
                this._loggedPeakYear[snapshot.year] = true;
                context.console.log(
                    "WORLD",
                    "Dia Internacional do Orgulho queer (28 de junho)",
                    `Ano ${snapshot.year}`,
                );
            }
        },
        onEnd(snapshot, context) {
            if (context && context.console) {
                context.console.log(
                    "WORLD",
                    `Evento comemorativo encerrado: ${this.name}`,
                    `${snapshot.formattedDate} ${snapshot.formattedTime}`,
                );
            }
        },
    },
};

export const ROAD_IDENTITY = {
    EXPRESSWAY: {
        radar: "#0f766e",
        node: "#2dd4bf",
        sign: "#0f766e",
        uiClass: "text-teal-300",
    },
    AVENUE: {
        radar: "#60a5fa",
        node: "#93c5fd",
        uiClass: "text-sky-300",
    },
    BIKEWAY: {
        radar: "#ef4444",
        node: "#f87171",
        uiClass: "text-rose-300",
    },
};

export const ENVIRONMENT_CONFIG = {
    LIGHTMAP_SCALE: 0.5,
    MAX_LIGHTS_PER_FRAME: 1400,
    MAX_FACES_PER_FRAME: 700,

    KEYFRAMES: [
        [0.0, 5, 10, 28, 0.8, 1.0, 1.0, 1.0],
        [4.5, 6, 11, 32, 0.78, 1.0, 1.0, 1.0],
        [5.5, 42, 26, 72, 0.48, 0.75, 0.85, 0.9],
        [6.35, 255, 146, 92, 0.24, 0.25, 0.35, 0.3],
        [7.5, 255, 210, 150, 0.06, 0.0, 0.0, 0.0],
        [8.25, 0, 0, 0, 0.0, 0.0, 0.0, 0.0],
        [16.25, 0, 0, 0, 0.0, 0.0, 0.0, 0.0],
        [17.25, 255, 185, 105, 0.12, 0.1, 0.2, 0.1],
        [18.0, 255, 128, 62, 0.26, 0.45, 0.85, 0.85],
        [18.75, 68, 34, 96, 0.52, 0.85, 1.0, 1.0],
        [19.75, 10, 16, 42, 0.74, 1.0, 1.0, 1.0],
        [21.0, 5, 10, 28, 0.8, 1.0, 1.0, 1.0],
        [24.0, 5, 10, 28, 0.8, 1.0, 1.0, 1.0],
    ],
};

export const AUDIO_CONFIG = {
    MAX_GLOBAL_VOICES: 48,
    DEFAULT_MASTER_VOLUME: 0.85,
    DEFAULT_EFFECTS_INTENSITY: 1.0,
    DEFAULT_REVERB_INTENSITY: 1.0,
    SPATIAL: {
        enabled: true,
        mode: "stereo",
        refDistance: 14,
        maxDistance: 450,
        rolloffFactor: 1.35,
        airAbsorptionMinHz: 950,
        maxPanWidth: 0.92,
    },
    CATEGORIES: {
        UI: {
            id: "UI",
            label: "Interface (UI)",
            defaultVolume: 0.75,
            spatialized: false,
            bypassWorldAcoustics: true,
            maxVoices: 10,
            reverbSend: 0.0,
            delaySend: 0.0,
            subcategories: ["MENU", "HUD", "ALERT"],
        },
        MUSIC: {
            id: "MUSIC",
            label: "Música",
            defaultVolume: 0.55,
            spatialized: false,
            bypassWorldAcoustics: true,
            maxVoices: 4,
            reverbSend: 0.08,
            delaySend: 0.0,
            subcategories: ["SCORE", "DIEGETIC_RADIO"],
        },
        VOICE: {
            id: "VOICE",
            label: "Vozes & Diálogos",
            defaultVolume: 0.9,
            spatialized: true,
            bypassWorldAcoustics: false,
            maxVoices: 8,
            reverbSend: 0.25,
            delaySend: 0.05,
            subcategories: ["DIALOGUE", "CROWD", "ANNOUNCEMENT"],
        },
        AMBIENCE: {
            id: "AMBIENCE",
            label: "Ambientação Geral",
            defaultVolume: 0.68,
            spatialized: true,
            bypassWorldAcoustics: false,
            maxVoices: 8,
            reverbSend: 0.35,
            delaySend: 0.0,
            subcategories: ["CITY_BED", "NATURE", "INTERIOR_BED"],
        },
        CLIMATE: {
            id: "CLIMATE",
            label: "Clima (Chuva/Vento)",
            defaultVolume: 0.72,
            spatialized: true,
            bypassWorldAcoustics: false,
            maxVoices: 8,
            reverbSend: 0.45,
            delaySend: 0.12,
            subcategories: ["WIND", "RAIN", "THUNDER"],
        },
        TRAFFIC: {
            id: "TRAFFIC",
            label: "Tráfego Urbano",
            defaultVolume: 0.78,
            spatialized: true,
            bypassWorldAcoustics: false,
            maxVoices: 18,
            reverbSend: 0.32,
            delaySend: 0.08,
            subcategories: ["ENGINE", "TIRES", "HORN", "BRAKE", "SIREN"],
        },
        MACHINERY: {
            id: "MACHINERY",
            label: "Máquinas & Energia",
            defaultVolume: 0.65,
            spatialized: true,
            bypassWorldAcoustics: false,
            maxVoices: 10,
            reverbSend: 0.4,
            delaySend: 0.04,
            subcategories: ["SUBSTATION", "HVAC", "INDUSTRIAL"],
        },
        FOOTSTEPS: {
            id: "FOOTSTEPS",
            label: "Passos & Movimento",
            defaultVolume: 0.72,
            spatialized: true,
            bypassWorldAcoustics: false,
            maxVoices: 12,
            reverbSend: 0.28,
            delaySend: 0.0,
            subcategories: ["ASPHALT", "SIDEWALK", "INTERIOR"],
        },
        INTERACTION: {
            id: "INTERACTION",
            label: "Interações & Portas",
            defaultVolume: 0.82,
            spatialized: true,
            bypassWorldAcoustics: false,
            maxVoices: 10,
            reverbSend: 0.36,
            delaySend: 0.04,
            subcategories: ["DOOR", "SWITCH", "OBJECT"],
        },
        COMBAT: {
            id: "COMBAT",
            label: "Combate & Impactos",
            defaultVolume: 0.85,
            spatialized: true,
            bypassWorldAcoustics: false,
            maxVoices: 14,
            reverbSend: 0.55,
            delaySend: 0.18,
            subcategories: ["IMPACT", "BLAST", "WEAPON"],
        },
    },
};

export const ACOUSTIC_ENVIRONMENTS = {
    EXTERIOR_OPEN: {
        id: "EXTERIOR_OPEN",
        label: "Exterior Aberto",
        reverbWet: 0.14,
        reverbDecay: 1.15,
        reverbPreDelay: 0.018,
        dampingHz: 5200,
        worldLowpassHz: 20000,
        delayTime: 0.22,
        delayFeedback: 0.14,
        delayWet: 0.05,
        transitionSec: 1.2,
    },
    EXTERIOR_URBAN: {
        id: "EXTERIOR_URBAN",
        label: "Exterior Urbano",
        reverbWet: 0.28,
        reverbDecay: 1.65,
        reverbPreDelay: 0.028,
        dampingHz: 3900,
        worldLowpassHz: 18500,
        delayTime: 0.19,
        delayFeedback: 0.24,
        delayWet: 0.12,
        transitionSec: 1.0,
    },
    INTERIOR_SMALL: {
        id: "INTERIOR_SMALL",
        label: "Interior Pequeno",
        reverbWet: 0.38,
        reverbDecay: 0.72,
        reverbPreDelay: 0.008,
        dampingHz: 3200,
        worldLowpassHz: 15500,
        delayTime: 0.055,
        delayFeedback: 0.12,
        delayWet: 0.08,
        transitionSec: 0.7,
    },
    INTERIOR_LARGE: {
        id: "INTERIOR_LARGE",
        label: "Interior Grande",
        reverbWet: 0.56,
        reverbDecay: 2.65,
        reverbPreDelay: 0.035,
        dampingHz: 2800,
        worldLowpassHz: 16500,
        delayTime: 0.24,
        delayFeedback: 0.32,
        delayWet: 0.18,
        transitionSec: 0.9,
    },
    TUNNEL_UNDERPASS: {
        id: "TUNNEL_UNDERPASS",
        label: "Túnel / Subterrâneo",
        reverbWet: 0.72,
        reverbDecay: 3.1,
        reverbPreDelay: 0.022,
        dampingHz: 2100,
        worldLowpassHz: 13000,
        delayTime: 0.14,
        delayFeedback: 0.42,
        delayWet: 0.28,
        transitionSec: 0.8,
    },
};
