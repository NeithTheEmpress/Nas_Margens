/**
 * Sistema de Animações da Personagem (Data-Driven & Anti-Deslizamento)
 *
 * Para criar uma nova animação, basta adicionar um novo objeto dentro de
 * `PLAYER_ANIMATIONS = [ ... ]`. Tudo (seleção, cadência, passada em metros,
 * curvas de keyframe de cada articulação e eventos de passo/som) fica dentro
 * do próprio objeto da animação, sem depender de funções externas.
 *
 * Convenções do espaço local da personagem:
 *  - fwd: + frente, - trás (em metros * hScale)
 *  - lat: fator relativo ao hipHalfSpan (- esquerda, + direita)
 *  - z:   + cima, 0 = plano exato do chão (asfalto/calçada)
 *  - pitch do pé: + ponta do pé levantada (calcanhar no chão), - calcanhar levantado (impulso na ponta)
 *  - interp nas chaves [t, valor, interp]:
 *      "linear" -> velocidade constante (obrigatório na fase de apoio para 0% deslizamento!)
 *      "smooth" -> suavização cosseno natural (padrão, ideal para fase de balanço/ar e tronco)
 *      "step"   -> degrau imediato
 */

export const PLAYER_ANIMATIONS = [
  {
    id: "idle",
    label: "Parada (Respiração)",
    mode: "time",
    loop: true,
    priority: 1,
    selection: {
      minSpeed: 0,
      maxSpeed: 0.25,
      sprint: "any",
    },
    durationSec: 3.0,
    minRateHz: 0.25,
    maxRateHz: 0.5,
    blendInSec: 0.2,
    events: [],
    tracks: {
      pelvisZ: [
        [0.0, -0.014, "smooth"],
        [0.5, -0.017, "smooth"],
        [1.0, -0.014, "smooth"],
      ],
      pelvisLat: [
        [0.0, -0.004, "smooth"],
        [0.5, 0.005, "smooth"],
        [1.0, -0.004, "smooth"],
      ],
      pelvisYaw: [
        [0.0, -0.025, "smooth"],
        [0.5, 0.025, "smooth"],
        [1.0, -0.025, "smooth"],
      ],
      pelvisRoll: [
        [0.0, 0.012, "smooth"],
        [0.5, -0.012, "smooth"],
        [1.0, 0.012, "smooth"],
      ],
      torsoPitch: [
        [0.0, 0.012, "smooth"],
        [0.5, 0.018, "smooth"],
        [1.0, 0.012, "smooth"],
      ],
      torsoYaw: [
        [0.0, 0.015, "smooth"],
        [0.5, -0.015, "smooth"],
        [1.0, 0.015, "smooth"],
      ],
      headPitch: [
        [0.0, -0.008, "smooth"],
        [0.5, 0.008, "smooth"],
        [1.0, -0.008, "smooth"],
      ],
      hairSway: [
        [0.0, -0.002, "smooth"],
        [0.5, 0.002, "smooth"],
        [1.0, -0.002, "smooth"],
      ],
      hairLift: [
        [0.0, 0.0, "smooth"],
        [0.5, 0.003, "smooth"],
        [1.0, 0.0, "smooth"],
      ],
      breath: [
        [0.0, 0.0, "smooth"],
        [0.45, 1.0, "smooth"],
        [1.0, 0.0, "smooth"],
      ],

      footLFwd: [
        [0.0, 0.018, "smooth"],
        [1.0, 0.018, "smooth"],
      ],
      footLZ: [
        [0.0, 0.0, "linear"],
        [1.0, 0.0, "linear"],
      ],
      footLPitch: [
        [0.0, 0.0, "linear"],
        [1.0, 0.0, "linear"],
      ],
      footLLat: [
        [0.0, -0.94, "smooth"],
        [1.0, -0.94, "smooth"],
      ],

      footRFwd: [
        [0.0, -0.018, "smooth"],
        [1.0, -0.018, "smooth"],
      ],
      footRZ: [
        [0.0, 0.0, "linear"],
        [1.0, 0.0, "linear"],
      ],
      footRPitch: [
        [0.0, 0.0, "linear"],
        [1.0, 0.0, "linear"],
      ],
      footRLat: [
        [0.0, 0.94, "smooth"],
        [1.0, 0.94, "smooth"],
      ],

      armLSwing: [
        [0.0, 0.025, "smooth"],
        [0.5, 0.045, "smooth"],
        [1.0, 0.025, "smooth"],
      ],
      armLElbow: [
        [0.0, 0.16, "smooth"],
        [0.5, 0.19, "smooth"],
        [1.0, 0.16, "smooth"],
      ],
      armLLat: [
        [0.0, -1.04, "smooth"],
        [1.0, -1.04, "smooth"],
      ],

      armRSwing: [
        [0.0, 0.035, "smooth"],
        [0.5, 0.015, "smooth"],
        [1.0, 0.035, "smooth"],
      ],
      armRElbow: [
        [0.0, 0.18, "smooth"],
        [0.5, 0.15, "smooth"],
        [1.0, 0.18, "smooth"],
      ],
      armRLat: [
        [0.0, 1.04, "smooth"],
        [1.0, 1.04, "smooth"],
      ],
    },
  },

  {
    id: "walk",
    label: "Caminhada Natural",
    mode: "distance",
    loop: true,
    priority: 10,
    selection: {
      minSpeed: 0.15,
      maxSpeed: 2.95,
      sprint: false,
    },
    // Passada total por ciclo completo (2 passos = 2 * 0.54m = 1.08m para 1.66m de altura).
    // Durante toda a fase de apoio (0.00 -> 0.56), d(footFwd)/dt = -1.08 exacto -> 0% deslizamento!
    strideLengthM: 1.08,
    minRateHz: 0.4,
    maxRateHz: 2.8,
    blendInSec: 0.16,
    events: [
      { t: 0.02, type: "footstep", foot: "left", intensity: 0.88 },
      { t: 0.52, type: "footstep", foot: "right", intensity: 0.88 },
    ],
    tracks: {
      // Pêndulo invertido real: abaixa no duplo apoio (0.0 e 0.5), sobe no apoio médio (0.25 e 0.75)
      pelvisZ: [
        [0.0, -0.056, "smooth"],
        [0.08, -0.046, "smooth"],
        [0.25, -0.012, "smooth"],
        [0.42, -0.048, "smooth"],
        [0.5, -0.056, "smooth"],
        [0.58, -0.046, "smooth"],
        [0.75, -0.012, "smooth"],
        [0.92, -0.048, "smooth"],
        [1.0, -0.056, "smooth"],
      ],
      // Transferência lateral de peso sobre a perna de apoio
      pelvisLat: [
        [0.0, 0.0, "smooth"],
        [0.25, -0.022, "smooth"],
        [0.5, 0.0, "smooth"],
        [0.75, 0.022, "smooth"],
        [1.0, 0.0, "smooth"],
      ],
      // Rotação pélvica (+ = quadril esquerdo à frente)
      pelvisYaw: [
        [0.0, 0.082, "smooth"],
        [0.25, 0.0, "smooth"],
        [0.5, -0.082, "smooth"],
        [0.75, 0.0, "smooth"],
        [1.0, 0.082, "smooth"],
      ],
      // Inclinação lateral pélvica (lado da perna no ar cai levemente)
      pelvisRoll: [
        [0.0, 0.0, "smooth"],
        [0.25, 0.045, "smooth"],
        [0.5, 0.0, "smooth"],
        [0.75, -0.045, "smooth"],
        [1.0, 0.0, "smooth"],
      ],
      // Leve inclinação natural do tronco à frente
      torsoPitch: [
        [0.0, 0.055, "smooth"],
        [0.25, 0.038, "smooth"],
        [0.5, 0.055, "smooth"],
        [0.75, 0.038, "smooth"],
        [1.0, 0.055, "smooth"],
      ],
      // Contra-rotação dos ombros (oposta à pelve)
      torsoYaw: [
        [0.0, -0.095, "smooth"],
        [0.25, 0.0, "smooth"],
        [0.5, 0.095, "smooth"],
        [0.75, 0.0, "smooth"],
        [1.0, -0.095, "smooth"],
      ],
      headPitch: [
        [0.0, -0.028, "smooth"],
        [0.25, -0.015, "smooth"],
        [0.5, -0.028, "smooth"],
        [0.75, -0.015, "smooth"],
        [1.0, -0.028, "smooth"],
      ],
      hairSway: [
        [0.0, -0.014, "smooth"],
        [0.25, 0.008, "smooth"],
        [0.5, 0.014, "smooth"],
        [0.75, -0.008, "smooth"],
        [1.0, -0.014, "smooth"],
      ],
      hairLift: [
        [0.0, 0.012, "smooth"],
        [0.25, 0.004, "smooth"],
        [0.5, 0.012, "smooth"],
        [0.75, 0.004, "smooth"],
        [1.0, 0.012, "smooth"],
      ],
      breath: [
        [0.0, 0.2, "smooth"],
        [0.5, 0.7, "smooth"],
        [1.0, 0.2, "smooth"],
      ],

      // PÉ ESQUERDO: 0.00 -> 0.56 é apoio absoluto (interp linear, inclinação = -1.08)
      footLFwd: [
        [0.0, 0.22, "linear"],
        [0.05, 0.166, "linear"],
        [0.25, -0.05, "linear"],
        [0.42, -0.2336, "linear"],
        [0.56, -0.3848, "smooth"],
        [0.68, -0.21, "smooth"],
        [0.8, 0.025, "smooth"],
        [0.92, 0.195, "smooth"],
        [1.0, 0.22, "linear"],
      ],
      footLZ: [
        [0.0, 0.002, "linear"],
        [0.04, 0.0, "linear"],
        [0.46, 0.0, "smooth"],
        [0.56, 0.022, "smooth"],
        [0.68, 0.068, "smooth"],
        [0.8, 0.072, "smooth"],
        [0.93, 0.032, "smooth"],
        [1.0, 0.002, "linear"],
      ],
      footLPitch: [
        [0.0, 0.3, "smooth"],
        [0.06, 0.0, "linear"],
        [0.41, 0.0, "smooth"],
        [0.56, -0.58, "smooth"],
        [0.68, -0.26, "smooth"],
        [0.82, 0.06, "smooth"],
        [0.94, 0.27, "smooth"],
        [1.0, 0.3, "smooth"],
      ],
      footLLat: [
        [0.0, -0.74, "smooth"],
        [0.25, -0.72, "smooth"],
        [0.56, -0.76, "smooth"],
        [0.8, -0.84, "smooth"],
        [1.0, -0.74, "smooth"],
      ],

      // PÉ DIREITO: defasado exatamente em +0.50 do ciclo
      footRFwd: [
        [0.0, -0.32, "linear"],
        [0.06, -0.3848, "smooth"],
        [0.18, -0.21, "smooth"],
        [0.3, 0.025, "smooth"],
        [0.42, 0.195, "smooth"],
        [0.5, 0.22, "linear"],
        [0.55, 0.166, "linear"],
        [0.75, -0.05, "linear"],
        [0.92, -0.2336, "linear"],
        [1.0, -0.32, "linear"],
      ],
      footRZ: [
        [0.0, 0.003, "smooth"],
        [0.06, 0.022, "smooth"],
        [0.18, 0.068, "smooth"],
        [0.3, 0.072, "smooth"],
        [0.43, 0.032, "smooth"],
        [0.5, 0.002, "linear"],
        [0.54, 0.0, "linear"],
        [0.96, 0.0, "smooth"],
        [1.0, 0.003, "linear"],
      ],
      footRPitch: [
        [0.0, -0.32, "smooth"],
        [0.06, -0.58, "smooth"],
        [0.18, -0.26, "smooth"],
        [0.32, 0.06, "smooth"],
        [0.44, 0.27, "smooth"],
        [0.5, 0.3, "smooth"],
        [0.56, 0.0, "linear"],
        [0.91, 0.0, "smooth"],
        [1.0, -0.32, "smooth"],
      ],
      footRLat: [
        [0.0, 0.75, "smooth"],
        [0.06, 0.76, "smooth"],
        [0.3, 0.84, "smooth"],
        [0.5, 0.74, "smooth"],
        [0.75, 0.72, "smooth"],
        [1.0, 0.75, "smooth"],
      ],

      // BRAÇOS: balanço oposto às pernas com leve flexão de cotovelo na ida à frente
      armLSwing: [
        [0.0, -0.3, "smooth"],
        [0.25, -0.02, "smooth"],
        [0.5, 0.35, "smooth"],
        [0.75, 0.02, "smooth"],
        [1.0, -0.3, "smooth"],
      ],
      armLElbow: [
        [0.0, 0.14, "smooth"],
        [0.25, 0.24, "smooth"],
        [0.55, 0.44, "smooth"],
        [0.8, 0.26, "smooth"],
        [1.0, 0.14, "smooth"],
      ],
      armLLat: [
        [0.0, -1.06, "smooth"],
        [0.5, -1.04, "smooth"],
        [1.0, -1.06, "smooth"],
      ],

      armRSwing: [
        [0.0, 0.35, "smooth"],
        [0.25, 0.02, "smooth"],
        [0.5, -0.3, "smooth"],
        [0.75, -0.02, "smooth"],
        [1.0, 0.35, "smooth"],
      ],
      armRElbow: [
        [0.05, 0.44, "smooth"],
        [0.3, 0.26, "smooth"],
        [0.5, 0.14, "smooth"],
        [0.75, 0.24, "smooth"],
        [1.0, 0.42, "smooth"],
      ],
      armRLat: [
        [0.0, 1.04, "smooth"],
        [0.5, 1.06, "smooth"],
        [1.0, 1.04, "smooth"],
      ],
    },
  },

  {
    id: "run",
    label: "Corrida Atlética",
    mode: "distance",
    loop: true,
    priority: 20,
    selection: {
      minSpeed: 2.6,
      maxSpeed: 999,
      sprint: true,
    },
    // Passada atlética de 1.76m por ciclo (0.88m por passo), fase de apoio 0.00 -> 0.36 com voo
    strideLengthM: 1.76,
    minRateHz: 1.2,
    maxRateHz: 3.3,
    blendInSec: 0.14,
    events: [
      { t: 0.02, type: "footstep", foot: "left", intensity: 1.0 },
      { t: 0.52, type: "footstep", foot: "right", intensity: 1.0 },
    ],
    tracks: {
      pelvisZ: [
        [0.0, -0.068, "smooth"],
        [0.07, -0.092, "smooth"],
        [0.22, -0.066, "smooth"],
        [0.35, -0.04, "smooth"],
        [0.42, -0.004, "smooth"],
        [0.5, -0.068, "smooth"],
        [0.57, -0.092, "smooth"],
        [0.72, -0.066, "smooth"],
        [0.85, -0.04, "smooth"],
        [0.92, -0.004, "smooth"],
        [1.0, -0.068, "smooth"],
      ],
      pelvisLat: [
        [0.0, 0.0, "smooth"],
        [0.18, -0.016, "smooth"],
        [0.5, 0.0, "smooth"],
        [0.68, 0.016, "smooth"],
        [1.0, 0.0, "smooth"],
      ],
      pelvisYaw: [
        [0.0, 0.135, "smooth"],
        [0.25, 0.0, "smooth"],
        [0.5, -0.135, "smooth"],
        [0.75, 0.0, "smooth"],
        [1.0, 0.135, "smooth"],
      ],
      pelvisRoll: [
        [0.0, 0.0, "smooth"],
        [0.18, 0.055, "smooth"],
        [0.5, 0.0, "smooth"],
        [0.68, -0.055, "smooth"],
        [1.0, 0.0, "smooth"],
      ],
      torsoPitch: [
        [0.0, 0.185, "smooth"],
        [0.25, 0.16, "smooth"],
        [0.5, 0.185, "smooth"],
        [0.75, 0.16, "smooth"],
        [1.0, 0.185, "smooth"],
      ],
      torsoYaw: [
        [0.0, -0.175, "smooth"],
        [0.25, 0.0, "smooth"],
        [0.5, 0.175, "smooth"],
        [0.75, 0.0, "smooth"],
        [1.0, -0.175, "smooth"],
      ],
      headPitch: [
        [0.0, -0.12, "smooth"],
        [0.25, -0.1, "smooth"],
        [0.5, -0.12, "smooth"],
        [0.75, -0.1, "smooth"],
        [1.0, -0.12, "smooth"],
      ],
      hairSway: [
        [0.0, -0.025, "smooth"],
        [0.25, 0.018, "smooth"],
        [0.5, 0.025, "smooth"],
        [0.75, -0.018, "smooth"],
        [1.0, -0.025, "smooth"],
      ],
      hairLift: [
        [0.0, 0.032, "smooth"],
        [0.25, 0.045, "smooth"],
        [0.5, 0.032, "smooth"],
        [0.75, 0.045, "smooth"],
        [1.0, 0.032, "smooth"],
      ],
      breath: [
        [0.0, 0.4, "smooth"],
        [0.5, 0.9, "smooth"],
        [1.0, 0.4, "smooth"],
      ],

      // PÉ ESQUERDO CORRENDO: 0.00 -> 0.36 apoio linear (-1.76 * dt)
      footLFwd: [
        [0.0, 0.265, "linear"],
        [0.05, 0.177, "linear"],
        [0.18, -0.0518, "linear"],
        [0.28, -0.2278, "linear"],
        [0.36, -0.3686, "smooth"],
        [0.44, -0.395, "smooth"],
        [0.62, -0.19, "smooth"],
        [0.78, 0.135, "smooth"],
        [0.91, 0.275, "smooth"],
        [1.0, 0.265, "linear"],
      ],
      footLZ: [
        [0.0, 0.004, "linear"],
        [0.04, 0.0, "linear"],
        [0.3, 0.0, "smooth"],
        [0.36, 0.026, "smooth"],
        [0.44, 0.115, "smooth"],
        [0.62, 0.2, "smooth"],
        [0.78, 0.16, "smooth"],
        [0.91, 0.072, "smooth"],
        [1.0, 0.004, "linear"],
      ],
      footLPitch: [
        [0.0, 0.16, "smooth"],
        [0.05, 0.0, "linear"],
        [0.24, 0.0, "smooth"],
        [0.36, -0.72, "smooth"],
        [0.46, -0.62, "smooth"],
        [0.64, -0.32, "smooth"],
        [0.8, 0.06, "smooth"],
        [0.92, 0.18, "smooth"],
        [1.0, 0.16, "smooth"],
      ],
      footLLat: [
        [0.0, -0.56, "smooth"],
        [0.18, -0.54, "smooth"],
        [0.5, -0.62, "smooth"],
        [0.78, -0.64, "smooth"],
        [1.0, -0.56, "smooth"],
      ],

      // PÉ DIREITO CORRENDO (+0.50 defasado)
      footRFwd: [
        [0.0, -0.005, "smooth"],
        [0.12, -0.19, "smooth"],
        [0.28, 0.135, "smooth"],
        [0.41, 0.275, "smooth"],
        [0.5, 0.265, "linear"],
        [0.55, 0.177, "linear"],
        [0.68, -0.0518, "linear"],
        [0.78, -0.2278, "linear"],
        [0.86, -0.3686, "smooth"],
        [0.94, -0.395, "smooth"],
        [1.0, -0.005, "smooth"],
      ],
      footRZ: [
        [0.0, 0.14, "smooth"],
        [0.12, 0.2, "smooth"],
        [0.28, 0.16, "smooth"],
        [0.41, 0.072, "smooth"],
        [0.5, 0.004, "linear"],
        [0.54, 0.0, "linear"],
        [0.8, 0.0, "smooth"],
        [0.86, 0.026, "smooth"],
        [0.94, 0.115, "smooth"],
        [1.0, 0.14, "smooth"],
      ],
      footRPitch: [
        [0.0, -0.5, "smooth"],
        [0.14, -0.32, "smooth"],
        [0.3, 0.06, "smooth"],
        [0.42, 0.18, "smooth"],
        [0.5, 0.16, "smooth"],
        [0.55, 0.0, "linear"],
        [0.74, 0.0, "smooth"],
        [0.86, -0.72, "smooth"],
        [0.96, -0.62, "smooth"],
        [1.0, -0.5, "smooth"],
      ],
      footRLat: [
        [0.0, 0.62, "smooth"],
        [0.28, 0.64, "smooth"],
        [0.5, 0.56, "smooth"],
        [0.68, 0.54, "smooth"],
        [1.0, 0.62, "smooth"],
      ],

      // BRAÇOS DE CORRIDA (cotovelos bem flexionados e ritmo energético)
      armLSwing: [
        [0.0, -0.72, "smooth"],
        [0.25, 0.04, "smooth"],
        [0.5, 0.82, "smooth"],
        [0.75, 0.04, "smooth"],
        [1.0, -0.72, "smooth"],
      ],
      armLElbow: [
        [0.0, 1.12, "smooth"],
        [0.25, 1.28, "smooth"],
        [0.5, 1.44, "smooth"],
        [0.75, 1.28, "smooth"],
        [1.0, 1.12, "smooth"],
      ],
      armLLat: [
        [0.0, -1.06, "smooth"],
        [0.5, -1.0, "smooth"],
        [1.0, -1.06, "smooth"],
      ],

      armRSwing: [
        [0.0, 0.82, "smooth"],
        [0.25, 0.04, "smooth"],
        [0.5, -0.72, "smooth"],
        [0.75, 0.04, "smooth"],
        [1.0, 0.82, "smooth"],
      ],
      armRElbow: [
        [0.0, 1.44, "smooth"],
        [0.25, 1.28, "smooth"],
        [0.5, 1.12, "smooth"],
        [0.75, 1.28, "smooth"],
        [1.0, 1.44, "smooth"],
      ],
      armRLat: [
        [0.0, 1.0, "smooth"],
        [0.5, 1.06, "smooth"],
        [1.0, 1.0, "smooth"],
      ],
    },
  },
];

const DEFAULT_POSE = {
  pelvisZ: 0,
  pelvisLat: 0,
  pelvisYaw: 0,
  pelvisRoll: 0,
  torsoPitch: 0,
  torsoYaw: 0,
  headPitch: 0,
  hairSway: 0,
  hairLift: 0,
  breath: 0,
  footLFwd: 0,
  footLZ: 0,
  footLPitch: 0,
  footLLat: -0.94,
  footRFwd: 0,
  footRZ: 0,
  footRPitch: 0,
  footRLat: 0.94,
  armLSwing: 0,
  armLElbow: 0.16,
  armLLat: -1.04,
  armRSwing: 0,
  armRElbow: 0.16,
  armRLat: 1.04,
};

const POSE_KEYS = Object.keys(DEFAULT_POSE);

export function sampleAnimationTrack(keys, tNorm) {
  if (!keys || keys.length === 0) return 0;
  if (keys.length === 1) return keys[0][1];

  const t = ((tNorm % 1) + 1) % 1;
  if (t <= keys[0][0]) return keys[0][1];
  const lastIdx = keys.length - 1;
  if (t >= keys[lastIdx][0]) return keys[lastIdx][1];

  for (let i = 0; i < lastIdx; i++) {
    const k0 = keys[i];
    const k1 = keys[i + 1];
    if (t >= k0[0] && t <= k1[0]) {
      const span = k1[0] - k0[0];
      if (span <= 1e-6) return k1[1];
      const u = (t - k0[0]) / span;
      const interp = k0[2] || "smooth";
      if (interp === "step") return k0[1];
      if (interp === "linear") return k0[1] + (k1[1] - k0[1]) * u;
      // Smooth cosine interpolation (C1 continuous at keyframes)
      const s = 0.5 - 0.5 * Math.cos(Math.PI * u);
      return k0[1] + (k1[1] - k0[1]) * s;
    }
  }
  return keys[lastIdx][1];
}

export function evaluateAnimationPose(animDef, phaseNorm, context = null, outPose = null) {
  const target = outPose || { ...DEFAULT_POSE };
  const tracks = animDef && animDef.tracks;
  for (let i = 0; i < POSE_KEYS.length; i++) {
    const key = POSE_KEYS[i];
    target[key] =
      tracks && tracks[key]
        ? sampleAnimationTrack(tracks[key], phaseNorm)
        : DEFAULT_POSE[key];
  }
  if (animDef && typeof animDef.onEvaluate === "function") {
    animDef.onEvaluate(phaseNorm, target, context);
  }
  return target;
}

export class PlayerAnimationController {
  constructor(animations = PLAYER_ANIMATIONS) {
    this.registry = animations;
    this.byId = new Map();
    this.states = new Map();
    this.pose = { ...DEFAULT_POSE };
    this._scratchPose = { ...DEFAULT_POSE };

    this.activeId = "idle";
    this.locomotionPhase = 0;
    this.wasMoving = false;
    this.manualOverride = null;
    this.pendingEvents = [];

    this._lastFootstepTimeSec = -10;
    this._simClockSec = 0;

    this.syncRegistry();
  }

  syncRegistry() {
    this.byId.clear();
    for (let i = 0; i < this.registry.length; i++) {
      const anim = this.registry[i];
      if (!anim || !anim.id) continue;
      this.byId.set(anim.id, anim);
      if (!this.states.has(anim.id)) {
        this.states.set(anim.id, {
          phase: 0,
          weight: anim.id === "idle" ? 1 : 0,
          elapsedSec: 0,
        });
      }
    }
  }

  play(id, { resetPhase = true, blendSec = null } = {}) {
    if (!this.byId.has(id)) return false;
    const anim = this.byId.get(id);
    const st = this.states.get(id);
    if (resetPhase && st) {
      st.phase = 0;
      st.elapsedSec = 0;
    }
    this.manualOverride = {
      id,
      durationSec: anim.loop === false ? anim.durationSec || 1.0 : Infinity,
      elapsedSec: 0,
      blendSec: blendSec ?? anim.blendInSec ?? 0.16,
    };
    return true;
  }

  clearOverride() {
    this.manualOverride = null;
  }

  _selectTargetAnimation(speed, isSprint) {
    if (this.manualOverride && this.byId.has(this.manualOverride.id)) {
      return this.byId.get(this.manualOverride.id);
    }

    let best = null;
    let bestScore = -Infinity;

    for (let i = 0; i < this.registry.length; i++) {
      const anim = this.registry[i];
      if (!anim || anim.mode === "oneshot") continue;
      const sel = anim.selection || {};
      const minSpd = sel.minSpeed ?? 0;
      const maxSpd = sel.maxSpeed ?? Infinity;

      if (speed < minSpd || speed > maxSpd) continue;

      if (sel.sprint === true && !isSprint) continue;
      if (sel.sprint === false && isSprint && speed >= 2.6) continue;

      const score = anim.priority ?? 0;
      if (score > bestScore) {
        bestScore = score;
        best = anim;
      }
    }

    return best || this.byId.get("idle") || this.registry[0];
  }

  update(dt, { speed = 0, distanceMoved = 0, isSprint = false, hScale = 1.0 } = {}) {
    const safeDt = Math.min(0.05, Math.max(0.0001, dt));
    this._simClockSec += safeDt;

    if (this.byId.size !== this.registry.length) {
      this.syncRegistry();
    }

    if (this.manualOverride) {
      this.manualOverride.elapsedSec += safeDt;
      if (this.manualOverride.elapsedSec >= this.manualOverride.durationSec) {
        this.manualOverride = null;
      }
    }

    const targetAnim = this._selectTargetAnimation(speed, isSprint);
    this.activeId = targetAnim ? targetAnim.id : "idle";

    const isMoving = speed > 0.15;
    if (isMoving && !this.wasMoving) {
      // Começa imediatamente antes do primeiro contato de calcanhar para passo natural e responsivo
      let locoWeight = 0;
      for (const anim of this.registry) {
        if (anim.mode === "distance") {
          locoWeight += this.states.get(anim.id)?.weight || 0;
        }
      }
      if (locoWeight < 0.08) {
        this.locomotionPhase = 0.96;
      }
    }
    this.wasMoving = isMoving;

    // 1. Atualiza pesos de cross-fade suave entre animações
    let weightSum = 0;
    for (let i = 0; i < this.registry.length; i++) {
      const anim = this.registry[i];
      const st = this.states.get(anim.id);
      if (!st) continue;

      const isTarget = targetAnim && anim.id === targetAnim.id;
      const blendSec = Math.max(0.05, anim.blendInSec ?? 0.16);
      const rate = 1 / blendSec;
      if (isTarget) {
        st.weight = Math.min(1, st.weight + safeDt * rate);
      } else {
        st.weight = Math.max(0, st.weight - safeDt * rate);
      }
      weightSum += st.weight;
    }

    if (weightSum > 1e-5) {
      for (const st of this.states.values()) {
        st.weight /= weightSum;
      }
    } else if (targetAnim && this.states.has(targetAnim.id)) {
      this.states.get(targetAnim.id).weight = 1;
    }

    // 2. Avança a fase compartilhada de locomoção pela distância real percorrida no mundo!
    let effStride = 0;
    let locoTotalW = 0;
    let maxRateHz = 3.2;
    for (let i = 0; i < this.registry.length; i++) {
      const anim = this.registry[i];
      if (anim.mode !== "distance") continue;
      const st = this.states.get(anim.id);
      if (!st || st.weight <= 0.001) continue;
      effStride += (anim.strideLengthM || 1.12) * hScale * st.weight;
      locoTotalW += st.weight;
      if (anim.id === this.activeId && anim.maxRateHz) {
        maxRateHz = anim.maxRateHz;
      }
    }

    const avgStride = locoTotalW > 0.001 ? effStride / locoTotalW : 1.12 * hScale;
    const prevLocoPhase = this.locomotionPhase;
    let deltaLocoPhase = 0;
    if (isMoving && avgStride > 0.05) {
      const distStep = distanceMoved > 0 ? distanceMoved : speed * safeDt;
      const rawDelta = distStep / avgStride;
      const maxDelta = maxRateHz * safeDt;
      deltaLocoPhase = Math.min(maxDelta, rawDelta);
      this.locomotionPhase = (this.locomotionPhase + deltaLocoPhase) % 1;
    }

    // 3. Atualiza fases individuais e detecta eventos sincronizados (ex: footstep)
    let dominantAnim = targetAnim;
    let dominantWeight = -1;
    for (let i = 0; i < this.registry.length; i++) {
      const anim = this.registry[i];
      const st = this.states.get(anim.id);
      if (!st) continue;

      if (st.weight > dominantWeight) {
        dominantWeight = st.weight;
        dominantAnim = anim;
      }

      if (anim.mode === "distance") {
        st.phase = this.locomotionPhase;
      } else {
        const dur = Math.max(0.1, anim.durationSec || 2.0);
        const dp = safeDt / dur;
        const prevP = st.phase;
        if (anim.loop !== false) {
          st.phase = (st.phase + dp) % 1;
        } else {
          st.phase = Math.min(1, st.phase + dp);
        }
        st.elapsedSec += safeDt;

        if (
          anim === dominantAnim &&
          st.weight >= 0.35 &&
          anim.events &&
          anim.events.length > 0
        ) {
          this._emitCrossedEvents(anim, prevP, st.phase, dp);
        }
      }
    }

    if (
      dominantAnim &&
      dominantAnim.mode === "distance" &&
      isMoving &&
      deltaLocoPhase > 0 &&
      dominantWeight >= 0.35 &&
      dominantAnim.events &&
      dominantAnim.events.length > 0
    ) {
      this._emitCrossedEvents(
        dominantAnim,
        prevLocoPhase,
        this.locomotionPhase,
        deltaLocoPhase,
      );
    }

    // 4. Mescla todas as animações com peso > 0 no pose final (zero alocações no frame)
    for (let k = 0; k < POSE_KEYS.length; k++) {
      this.pose[POSE_KEYS[k]] = 0;
    }

    let appliedW = 0;
    for (let i = 0; i < this.registry.length; i++) {
      const anim = this.registry[i];
      const st = this.states.get(anim.id);
      if (!st || st.weight <= 0.0005) continue;

      evaluateAnimationPose(
        anim,
        st.phase,
        { speed, isSprint, hScale, dt: safeDt },
        this._scratchPose,
      );
      const w = st.weight;
      appliedW += w;
      for (let k = 0; k < POSE_KEYS.length; k++) {
        const key = POSE_KEYS[k];
        this.pose[key] += this._scratchPose[key] * w;
      }
    }

    if (appliedW <= 0.0001) {
      for (let k = 0; k < POSE_KEYS.length; k++) {
        this.pose[POSE_KEYS[k]] = DEFAULT_POSE[POSE_KEYS[k]];
      }
    }

    return this.pose;
  }

  _emitCrossedEvents(anim, prevPhase, nextPhase, deltaPhase) {
    if (deltaPhase <= 0 || deltaPhase >= 0.95) return;
    const wrapped = nextPhase < prevPhase;

    for (let i = 0; i < anim.events.length; i++) {
      const ev = anim.events[i];
      const tEv = ((ev.t % 1) + 1) % 1;
      const crossed = wrapped
        ? tEv > prevPhase || tEv <= nextPhase
        : tEv > prevPhase && tEv <= nextPhase;
      if (!crossed) continue;

      if (ev.type === "footstep") {
        if (this._simClockSec - this._lastFootstepTimeSec < 0.11) {
          continue;
        }
        this._lastFootstepTimeSec = this._simClockSec;
      }

      this.pendingEvents.push({
        type: ev.type,
        foot: ev.foot || "left",
        intensity: ev.intensity ?? 1.0,
        animId: anim.id,
        phase: tEv,
      });
    }
  }

  consumeEvents() {
    if (this.pendingEvents.length === 0) return [];
    const copy = this.pendingEvents.slice();
    this.pendingEvents.length = 0;
    return copy;
  }
}
