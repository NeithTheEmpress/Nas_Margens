import { CONSTANTS } from "../core/global_constants.js";
import { GeoUtils, SeededRNG, SpatialGrid2D, MinHeap } from "../core/math_utils.js";
import { AVENUE_CONFIGS, ZONE_CATEGORIES, SOCIOECONOMIC_ZONES } from "../core/world_defs.js";
import { PowerGridEngine } from "../systems/power_grid_engine.js";
import { TrafficSignalManager } from "../systems/traffic_signal_manager.js";
import { UrbanPropsBuilder } from "../systems/urban_props_builder.js";

export class WorldConfig {
  constructor(seedStr, options = {}) {
    this.rng = new SeededRNG(seedStr);
    this.seedString = this.rng.seedString;
    this.seedHash = SeededRNG.hashString(this.seedString);

    this.mainOrientation = this.rng.chance(0.5) ? "H" : "V";
    this.mainLanesPerDir = 4;
    this.mainHalfRoadway =
      CONSTANTS.MEDIAN_WIDTH / 2 +
      this.mainLanesPerDir * CONSTANTS.LANE_WIDTH +
      CONSTANTS.SHOULDER_WIDTH;
    this.mainTotalHalfWidth =
      this.mainHalfRoadway + CONSTANTS.BORDER_WIDTH;

    this.hasSecondary = this.rng.chance(0.88);
    this.secondary = null;

    if (this.hasSecondary) {
      const signPos = this.rng.chance(0.5) ? 1 : -1;
      const mainPos =
        signPos * this.rng.range(180, CONSTANTS.MAX_BRANCH_DIST);
      const dir = this.rng.chance(0.5) ? 1 : -1;
      const lanesPerDir = 3;
      const halfRoadway =
        lanesPerDir * CONSTANTS.LANE_WIDTH +
        CONSTANTS.SHOULDER_WIDTH * 0.85;

      this.secondary = {
        type: "SECONDARY",
        label: "Rodovia Secundária",
        mainPos,
        dir,
        lanesPerDir,
        halfRoadway,
        totalHalfWidth: halfRoadway + CONSTANTS.BORDER_WIDTH,
      };
    }

    this.hasTertiary = this.hasSecondary && this.rng.chance(0.68);
    this.tertiary = null;

    if (this.hasTertiary) {
      let mainPos = 0;
      let attempts = 0;
      do {
        const signPos = this.rng.chance(0.5) ? 1 : -1;
        mainPos =
          signPos * this.rng.range(240, CONSTANTS.MAX_BRANCH_DIST);
        attempts++;
      } while (
        Math.abs(mainPos - this.secondary.mainPos) <
          CONSTANTS.MIN_BRANCH_GAP &&
        attempts < 40
      );

      if (
        Math.abs(mainPos - this.secondary.mainPos) <
        CONSTANTS.MIN_BRANCH_GAP
      ) {
        mainPos =
          this.secondary.mainPos +
          (this.secondary.mainPos > 0
            ? -CONSTANTS.MIN_BRANCH_GAP
            : CONSTANTS.MIN_BRANCH_GAP);
      }

      const dir = -this.secondary.dir;
      const lanesPerDir = 2;
      const halfRoadway =
        lanesPerDir * CONSTANTS.LANE_WIDTH +
        CONSTANTS.SHOULDER_WIDTH * 0.7;

      this.tertiary = {
        type: "TERTIARY",
        label: "Rodovia Terciária",
        mainPos,
        dir,
        lanesPerDir,
        halfRoadway,
        totalHalfWidth: halfRoadway + CONSTANTS.BORDER_WIDTH,
      };
    }

    this.uTurnCache = new Map();
    this.cityRng = new SeededRNG(
      `${this.seedString}::CITY-AND-EXPRESSWAYS`,
    );

    this.expressways = [];
    this.expNodes = [];
    this.expSegments = [];
    this.expMainJunctions = [];
    this.expBranchCrossings = [];

    this.zoneGrid = new SpatialGrid2D(1500);
    this.bairroGrid = new SpatialGrid2D(1500);
    this.aveNodeGrid = new SpatialGrid2D(250);
    this.aveSegGrid = new SpatialGrid2D(500);
    this.blockGrid = new SpatialGrid2D(600);

    this.urbanZones = [];
    this.bairros = [];
    this.blocks = [];
    this.majorAveSegments = [];
    this.zoneCounts = {};
    this.socioeconomicZonePoles = [];

    this.bikeCircuits = [];
    this.bikeConnectors = [];
    this.bikeSegments = [];
    this.bikeNodes = [];

    this.aveRng = new SeededRNG(`${this.seedString}::AVENUES`);
    this.avenues = [];
    this.aveNodes = [];
    this.aveSegments = [];
    this.aveMainCrossings = [];
    this.aveBranchCrossings = [];
    this.aveExpCrossings = [];

    if (!options.deferInit) {
      this.initWorldSync();
    }
  }

  initWorldSync() {
    this.cityPolygon = this.generateCityPolygon();
    this.cityAreaKm2 =
      GeoUtils.computePolygonArea(this.cityPolygon) / 1e6;
    this.cityLocalPoly = this.cityPolygon.map((p) =>
      this.mainOrientation === "H"
        ? { s: p.x, d: p.y }
        : { s: p.y, d: p.x },
    );
    this.cityBarrierVisualPoly = this.buildApproximateBarrierPolygon(
      CONSTANTS.CITY_BARRIER_OFFSET,
    );
    this.generateExpresswayNetwork();
    this.generateUrbanFabric();
    this.generateAvenues(false);
    this.finalizeBairrosMetadata();
    this.powerGrid = new PowerGridEngine(this);
    this.signalManager = new TrafficSignalManager(this);
    UrbanPropsBuilder.buildAll(this);
  }

  static async createAsync(seedStr, onProgress = () => {}) {
    const yieldFrame = () =>
      new Promise((resolve) =>
        typeof requestAnimationFrame === "function"
          ? requestAnimationFrame(() => setTimeout(resolve, 0))
          : setTimeout(resolve, 0),
      );

    const report = async (pct, label) => {
      onProgress(pct, label);
      await yieldFrame();
    };

    await report(5, "Inicializando rodovias principais e ramais...");
    const cfg = new WorldConfig(seedStr, { deferInit: true });

    await report(11, "Esculpindo perímetro urbano (2.000 km²)...");
    cfg.cityPolygon = cfg.generateCityPolygon();
    cfg.cityAreaKm2 = GeoUtils.computePolygonArea(cfg.cityPolygon) / 1e6;
    cfg.cityLocalPoly = cfg.cityPolygon.map((p) =>
      cfg.mainOrientation === "H"
        ? { s: p.x, d: p.y }
        : { s: p.y, d: p.x },
    );
    cfg.cityBarrierVisualPoly = cfg.buildApproximateBarrierPolygon(
      CONSTANTS.CITY_BARRIER_OFFSET,
    );

    await report(19, "Traçando anel e alças de vias expressas...");
    cfg.generateExpresswayNetwork();

    await report(27, "Mapeando zonas urbanas...");
    cfg.generateZonesLayer();

    await report(34, "Delimitando bairros e campo socioeconômico...");
    cfg.generateBairrosLayer();
    cfg.initSocioeconomicZoneField();

    await report(42, "Projetando avenidas arteriais e circuitos...");
    cfg.generateAvenues(true);
    const { acceptedSegs, registerAvenue, rawAvenues } = cfg._aveBuildCtx;

    await report(52, "Gerando ruas locais e quadras...");
    cfg.generateZoneStreetsAndBlocks(acceptedSegs, registerAvenue);

    await report(60, "Conectando malha viária e cruzamentos...");
    cfg.connectStreetsToNeighborsAndAvenues(acceptedSegs, registerAvenue);
    cfg.ensureStreetConnectivity(acceptedSegs, registerAvenue);

    await report(66, "Posicionando Terminal Rodoviário Central...");
    cfg.setupCentralBusTerminal(acceptedSegs, registerAvenue);
    cfg.avenues = rawAvenues;

    await report(72, "Compilando grafo de avenidas...");
    cfg.buildAveGraphFromRawAvenues();

    await report(78, "Integrando circuitos de ciclovias...");
    cfg.generateBikewayNetwork();

    await report(83, "Roteirizando linhas de transporte coletivo...");
    cfg.generateBusNetwork();
    cfg.finalizeBairrosMetadata();
    delete cfg._aveBuildCtx;

    await report(88, "Energizando subestações elétricas (69/13.8 kV)...");
    cfg.powerGrid = new PowerGridEngine(cfg);

    await report(92, "Instalando semáforos neurais e mobiliário...");
    cfg.signalManager = new TrafficSignalManager(cfg);
    UrbanPropsBuilder.buildAll(cfg);

    await report(95, "Finalizando infraestrutura base do mundo...");
    return cfg;
  }

  clipSDHalfPlane(poly, nx, ny, cVal) {
    if (poly.length === 0) return [];
    const out = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const da = a.s * nx + a.d * ny - cVal;
      const db = b.s * nx + b.d * ny - cVal;
      if (da <= 0) {
        out.push(a);
        if (db > 0) {
          const t = da / (da - db);
          out.push({
            s: a.s + (b.s - a.s) * t,
            d: a.d + (b.d - a.d) * t,
          });
        }
      } else if (db <= 0) {
        const t = da / (da - db);
        out.push({ s: a.s + (b.s - a.s) * t, d: a.d + (b.d - a.d) * t });
      }
    }
    return out;
  }

  buildWeightedVoronoiPolygons(seeds, rng, warpScale = 0.14) {
    let sMin = Infinity,
      sMax = -Infinity,
      dMin = Infinity,
      dMax = -Infinity;
    for (const p of this.cityLocalPoly) {
      sMin = Math.min(sMin, p.s);
      sMax = Math.max(sMax, p.s);
      dMin = Math.min(dMin, p.d);
      dMax = Math.max(dMax, p.d);
    }

    const baseBox = [
      { s: sMin - 500, d: dMin - 500 },
      { s: sMax + 500, d: dMin - 500 },
      { s: sMax + 500, d: dMax + 500 },
      { s: sMin - 500, d: dMax + 500 },
    ];

    const phaseA = rng.range(0, Math.PI * 2);
    const phaseB = rng.range(0, Math.PI * 2);

    const warpPoint = (s, d) => {
      const wx = this.mainOrientation === "H" ? s : d;
      const wy = this.mainOrientation === "H" ? d : s;
      const distEdge = GeoUtils.closestPointOnPolygon(
        wx,
        wy,
        this.cityPolygon,
      ).dist;
      const amp = Math.min(1, distEdge / 700) * (2200 * warpScale);
      if (amp < 15) return { s, d };
      return {
        s:
          s +
          amp *
            (0.62 * Math.sin(d / 820 + phaseA) +
              0.38 * Math.cos((s + d) / 460 + phaseB)),
        d:
          d +
          amp *
            (0.62 * Math.sin(s / 790 + phaseB) +
              0.38 * Math.cos((s - d) / 430 + phaseA)),
      };
    };

    for (const a of seeds) {
      let poly = baseBox;
      for (const b of seeds) {
        if (a === b) continue;
        const dx = b.s - a.s;
        const dy = b.d - a.d;
        const distSq = dx * dx + dy * dy;
        if (distSq < 1) continue;

        const rawT =
          0.5 +
          (a.weight * a.weight - b.weight * b.weight) / (2 * distSq);
        const t = Math.max(0.18, Math.min(0.82, rawT));

        const mx = a.s + dx * t;
        const my = a.d + dy * t;
        poly = this.clipSDHalfPlane(poly, dx, dy, mx * dx + my * dy);
      }

      const organic = [];
      for (let i = 0; i < poly.length; i++) {
        const p0 = poly[i];
        const p1 = poly[(i + 1) % poly.length];
        const segLen = Math.hypot(p1.s - p0.s, p1.d - p0.d);
        const subs = Math.max(1, Math.min(6, Math.ceil(segLen / 550)));
        for (let k = 0; k < subs; k++) {
          const u = k / subs;
          const wp = warpPoint(
            p0.s + (p1.s - p0.s) * u,
            p0.d + (p1.d - p0.d) * u,
          );
          const wx = this.mainOrientation === "H" ? wp.s : wp.d;
          const wy = this.mainOrientation === "H" ? wp.d : wp.s;

          if (GeoUtils.isPointInPolygon(wx, wy, this.cityPolygon)) {
            organic.push(wp);
          } else {
            const cp = GeoUtils.closestPointOnPolygon(
              wx,
              wy,
              this.cityPolygon,
            );
            organic.push(
              this.mainOrientation === "H"
                ? { s: cp.x, d: cp.y }
                : { s: cp.y, d: cp.x },
            );
          }
        }
      }

      a.poly = organic;
      let bSMin = Infinity,
        bSMax = -Infinity,
        bDMin = Infinity,
        bDMax = -Infinity;
      for (const p of a.poly) {
        bSMin = Math.min(bSMin, p.s);
        bSMax = Math.max(bSMax, p.s);
        bDMin = Math.min(bDMin, p.d);
        bDMax = Math.max(bDMax, p.d);
      }
      a.box = { sMin: bSMin, sMax: bSMax, dMin: bDMin, dMax: bDMax };
    }
  }

  estimatePolyOverlap(polyA, polyB) {
    if (!polyA || polyA.length < 3 || !polyB || polyB.length < 3)
      return 0;
    let sMin = Infinity,
      sMax = -Infinity,
      dMin = Infinity,
      dMax = -Infinity;
    for (const p of polyA) {
      if (p.s < sMin) sMin = p.s;
      if (p.s > sMax) sMax = p.s;
      if (p.d < dMin) dMin = p.d;
      if (p.d > dMax) dMax = p.d;
    }
    for (const p of polyB) {
      if (p.s < sMin) sMin = p.s;
      if (p.s > sMax) sMax = p.s;
      if (p.d < dMin) dMin = p.d;
      if (p.d > dMax) dMax = p.d;
    }
    const steps = 24;
    const ds = (sMax - sMin) / steps || 1;
    const dd = (dMax - dMin) / steps || 1;
    let countA = 0,
      countB = 0,
      countBoth = 0;
    for (let i = 0; i < steps; i++) {
      const s = sMin + (i + 0.5) * ds;
      for (let j = 0; j < steps; j++) {
        const d = dMin + (j + 0.5) * dd;
        const inA = GeoUtils.isPointInSDPoly(s, d, polyA);
        const inB = GeoUtils.isPointInSDPoly(s, d, polyB);
        if (inA) countA++;
        if (inB) countB++;
        if (inA && inB) countBoth++;
      }
    }
    const avgArea = (countA + countB) * 0.5;
    return avgArea > 0 ? countBoth / avgArea : 0;
  }

  generateUrbanFabric() {
    this.generateZonesLayer();
    this.generateBairrosLayer();
    this.initSocioeconomicZoneField();
  }

  generateZonesLayer() {
    const rng = new SeededRNG(`${this.seedString}::ZONES`);

    const counts = {
      INDUSTRIAL: 3 + Math.floor(rng.next() * 4),
      INSTITUCIONAL: 4 + Math.floor(rng.next() * 5),
      RESIDENCIAL: 8 + Math.floor(rng.next() * 9),
      COMERCIAL: 8 + Math.floor(rng.next() * 9),
      MISTA: 8 + Math.floor(rng.next() * 9),
      VERDE: 15 + Math.floor(rng.next() * 11),
    };

    let sMin = Infinity,
      sMax = -Infinity,
      dMin = Infinity,
      dMax = -Infinity;
    for (const p of this.cityLocalPoly) {
      sMin = Math.min(sMin, p.s);
      sMax = Math.max(sMax, p.s);
      dMin = Math.min(dMin, p.d);
      dMax = Math.max(dMax, p.d);
    }
    const maxCityR = Math.max(
      1,
      ...this.cityLocalPoly.map((p) => Math.hypot(p.s, p.d)),
    );

    const seeds = [];

    const centralAngle = rng.range(0, Math.PI * 2);
    const centralOffset = rng.range(220, 680);
    const centralSeed = {
      id: 0,
      s: Math.cos(centralAngle) * centralOffset,
      d: Math.sin(centralAngle) * centralOffset,
      cat: "CENTRAL",
      weight: rng.range(2800, 3900),
      poly: [],
      box: null,
      socioeconomicZone: "CENTRAL",
      socioScore: 0.92,
    };
    seeds.push(centralSeed);

    const pickOrganicPoint = (
      filterFn,
      weightRange,
      minDistSameCat,
      cat,
    ) => {
      let bestPt = null;
      let bestScore = -Infinity;
      const minCentralGap = cat === "VERDE" ? 1900 : 2500;

      for (let attempt = 0; attempt < 18; attempt++) {
        const s = rng.range(sMin, sMax);
        const d = rng.range(dMin, dMax);
        if (!this.isPointInsideCityWithMargin(s, d, 320)) continue;
        if (
          Math.hypot(s - centralSeed.s, d - centralSeed.d) < minCentralGap
        ) {
          continue;
        }
        const rNorm = Math.hypot(s, d) / maxCityR;
        if (!filterFn(s, d, rNorm)) continue;

        let minAny = Infinity;
        let minSame = Infinity;
        let touchesIndustrial = false;

        for (const other of seeds) {
          const dist = Math.hypot(other.s - s, other.d - d);
          if (dist < minAny) minAny = dist;
          if (other.cat === cat && dist < minSame) minSame = dist;
          if (
            (cat === "RESIDENCIAL" || cat === "COMERCIAL") &&
            other.cat === "INDUSTRIAL" &&
            dist < 3200
          ) {
            touchesIndustrial = true;
          }
        }

        if (touchesIndustrial) continue;
        const score =
          Math.min(minAny, minSame * 0.85) +
          (minSame >= minDistSameCat ? 2000 : 0);
        if (score > bestScore) {
          bestScore = score;
          bestPt = { s, d };
        }
      }

      if (!bestPt) {
        for (let k = 0; k < 60; k++) {
          const s = rng.range(sMin, sMax);
          const d = rng.range(dMin, dMax);
          if (
            this.isPointInsideCityWithMargin(s, d, 250) &&
            Math.hypot(s - centralSeed.s, d - centralSeed.d) >= 1800
          ) {
            bestPt = { s, d };
            break;
          }
        }
      }

      if (bestPt) {
        seeds.push({
          id: seeds.length,
          s: bestPt.s,
          d: bestPt.d,
          cat,
          weight: rng.range(weightRange[0], weightRange[1]),
          poly: [],
          box: null,
          socioeconomicZone: "MEDIA",
          socioScore: 0.5,
        });
      }
    };

    for (let i = 0; i < counts.INDUSTRIAL; i++) {
      pickOrganicPoint(
        (_, __, r) => r > 0.52,
        [2800, 4800],
        5000,
        "INDUSTRIAL",
      );
    }
    for (let i = 0; i < counts.COMERCIAL; i++) {
      pickOrganicPoint(
        (_, __, r) => r < 0.72,
        [1900, 3800],
        2600,
        "COMERCIAL",
      );
    }
    for (let i = 0; i < counts.INSTITUCIONAL; i++) {
      pickOrganicPoint(() => true, [2100, 4000], 3500, "INSTITUCIONAL");
    }
    for (let i = 0; i < counts.MISTA; i++) {
      pickOrganicPoint(
        (_, __, r) => r < 0.85,
        [1800, 3900],
        2400,
        "MISTA",
      );
    }
    for (let i = 0; i < counts.RESIDENCIAL; i++) {
      pickOrganicPoint(() => true, [2200, 5000], 2500, "RESIDENCIAL");
    }
    for (let i = 0; i < counts.VERDE; i++) {
      pickOrganicPoint(() => true, [650, 1450], 2200, "VERDE");
    }

    this.buildWeightedVoronoiPolygons(seeds, rng, 0.16);

    this.urbanZones = seeds.filter((z) => z.poly && z.poly.length >= 3);
    this.centralZone =
      this.urbanZones.find((z) => z.cat === "CENTRAL") || null;

    this.zoneCounts = {};
    for (const cat of Object.keys(ZONE_CATEGORIES)) {
      this.zoneCounts[cat] = this.urbanZones.filter(
        (z) => z.cat === cat,
      ).length;
    }

    for (const z of this.urbanZones) {
      this.zoneGrid.insertBox(
        z.box.sMin,
        z.box.sMax,
        z.box.dMin,
        z.box.dMax,
        z,
      );
    }

    this.zoneAt = (s, d) => {
      const cands = this.zoneGrid.queryBox(
        s - 50,
        s + 50,
        d - 50,
        d + 50,
      );
      for (const z of cands) {
        if (
          s >= z.box.sMin &&
          s <= z.box.sMax &&
          d >= z.box.dMin &&
          d <= z.box.dMax &&
          GeoUtils.isPointInSDPoly(s, d, z.poly)
        ) {
          return z;
        }
      }
      return null;
    };
  }

  generateBairrosLayer() {
    const rng = new SeededRNG(`${this.seedString}::BAIRROS`);
    const bairroCount = 26 + Math.floor(rng.next() * 20);

    let sMin = Infinity,
      sMax = -Infinity,
      dMin = Infinity,
      dMax = -Infinity;
    for (const p of this.cityLocalPoly) {
      sMin = Math.min(sMin, p.s);
      sMax = Math.max(sMax, p.s);
      dMin = Math.min(dMin, p.d);
      dMax = Math.max(dMax, p.d);
    }

    const BAIRRO_NAME_POOLS = {
      prefixos: [
        "Vila",
        "Jardim",
        "Parque",
        "Alto",
        "Bela",
        "Nova",
        "Porto",
        "Vale",
        "Campo",
        "Mirante",
        "Recanto",
        "Bosque",
        "Morada",
        "Portal",
        "Morro",
        "Distrito",
        "Largo",
        "Planalto",
        "Estância",
        "Cidade",
        "Várzea",
        "Monte",
      ],
      nomesSimples: [
        "Horizonte",
        "Esperança",
        "Aurora",
        "Alvorada",
        "Ipê",
        "Pinheiros",
        "Serra",
        "Lago",
        "Sol",
        "Vento",
        "União",
        "Progresso",
        "Araucária",
        "Palmeiras",
        "Jacarandá",
        "Paineiras",
        "Esmeralda",
        "Cristal",
        "Safira",
        "Diamante",
        "Bandeirantes",
        "Imigrantes",
        "Pioneiros",
        "Liberdade",
        "República",
        "Vitória",
        "Primavera",
        "Orvalho",
        "Ribeirão",
        "Cascata",
        "Florestal",
        "Verde",
        "Dourado",
        "Prata",
        "Azul",
        "Real",
        "Independência",
        "Concórdia",
        "Harmonia",
        "Alegria",
        "Paz",
        "Ventura",
        "Glória",
        "Triunfo",
        "Aliança",
        "América",
        "Atlântico",
      ],
      prefixosDe: [
        "Alto",
        "Vila",
        "Jardim",
        "Parque",
        "Vale",
        "Recanto",
        "Mirante",
        "Bosque",
        "Portal",
        "Morada",
        "Campo",
        "Chácara",
        "Encosta",
        "Beira",
        "Canto",
        "Pé",
        "Lagoa",
        "Serra",
      ],
      complementosDe: [
        "da Serra",
        "do Sol",
        "das Flores",
        "dos Ipês",
        "do Lago",
        "da Mata",
        "das Palmeiras",
        "dos Pinheiros",
        "da Boa Vista",
        "do Campo",
        "das Águas",
        "da Colina",
        "do Oriente",
        "do Poente",
        "da Alvorada",
        "dos Pássaros",
        "das Acácias",
        "dos Lírios",
        "das Rosas",
        "da Esperança",
        "do Vento",
        "da Pedra",
        "do Ribeiro",
        "dos Bandeirantes",
        "das Orquídeas",
        "do Ouro",
        "da Prata",
        "do Cedro",
        "das Araucárias",
        "da Lagoa",
        "do Bosque",
        "da Barra",
        "do Porto",
        "das Laranjeiras",
        "dos Coqueiros",
        "da Ponte",
        "do Mirante",
        "das Hortênsias",
        "dos Trabalhadores",
        "da Liberdade",
      ],
      compostos: [
        "Santa Luzia",
        "Santa Clara",
        "Santa Cecília",
        "Santa Helena",
        "Santa Rita",
        "Santa Tereza",
        "Santa Mônica",
        "Santa Bárbara",
        "São Cristóvão",
        "São Marcos",
        "São Lucas",
        "São Gabriel",
        "São Mateus",
        "São Pedro",
        "São Rafael",
        "São Vicente",
        "Boa Vista",
        "Boa Esperança",
        "Bela Vista",
        "Monte Verde",
        "Monte Alegre",
        "Monte Castelo",
        "Água Branca",
        "Água Verde",
        "Água Fria",
        "Barra Funda",
        "Barra Limpa",
        "Terra Nova",
        "Pedra Branca",
        "Pedra Azul",
        "Rio Claro",
        "Rio Branco",
        "Campo Belo",
        "Campo Grande",
        "Campo Limpo",
        "Porto Seguro",
        "Porto Novo",
        "Vila Nova",
        "Vila Rica",
        "Vila Real",
        "Vila Mariana",
        "Vila Madalena",
        "Vila Formosa",
        "Jardim Paulista",
        "Jardim América",
        "Jardim Europa",
        "Jardim Botânico",
        "Parque Industrial",
        "Alto da Glória",
        "Alto da Lapa",
        "Alto Alegre",
        "Ponta Grossa",
        "Ponta Negra",
        "Córrego Fundo",
        "Ribeirão Preto",
        "Lagoa Santa",
        "Lagoa Seca",
        "Pão de Açúcar",
        "Três Pontas",
        "Quatro Barras",
      ],
    };

    const usedNames = new Set(["Centro"]);
    const pickUniqueBairroName = () => {
      for (let attempt = 0; attempt < 80; attempt++) {
        const roll = rng.next();
        let cand;
        if (roll < 0.56) {
          const p =
            BAIRRO_NAME_POOLS.prefixos[
              Math.floor(rng.next() * BAIRRO_NAME_POOLS.prefixos.length)
            ];
          const n =
            BAIRRO_NAME_POOLS.nomesSimples[
              Math.floor(
                rng.next() * BAIRRO_NAME_POOLS.nomesSimples.length,
              )
            ];
          cand = `${p} ${n}`;
        } else if (roll < 0.88) {
          const p =
            BAIRRO_NAME_POOLS.prefixosDe[
              Math.floor(rng.next() * BAIRRO_NAME_POOLS.prefixosDe.length)
            ];
          const c =
            BAIRRO_NAME_POOLS.complementosDe[
              Math.floor(
                rng.next() * BAIRRO_NAME_POOLS.complementosDe.length,
              )
            ];
          cand = `${p} ${c}`;
        } else {
          cand =
            BAIRRO_NAME_POOLS.compostos[
              Math.floor(rng.next() * BAIRRO_NAME_POOLS.compostos.length)
            ];
        }
        if (!usedNames.has(cand)) {
          usedNames.add(cand);
          return cand;
        }
      }
      // Fallback determinístico caso raro de colisão
      for (const p of BAIRRO_NAME_POOLS.prefixos) {
        for (const n of BAIRRO_NAME_POOLS.nomesSimples) {
          const cand = `${p} ${n}`;
          if (!usedNames.has(cand)) {
            usedNames.add(cand);
            return cand;
          }
        }
      }
      return `Distrito ${usedNames.size + 1}`;
    };

    const bSeeds = [];

    let czCenter = { s: 0, d: 0 };
    let czRadius = 2800;
    if (this.centralZone && this.centralZone.poly.length >= 3) {
      let sumS = 0,
        sumD = 0;
      for (const p of this.centralZone.poly) {
        sumS += p.s;
        sumD += p.d;
      }
      czCenter = {
        s: sumS / this.centralZone.poly.length,
        d: sumD / this.centralZone.poly.length,
      };
      const area = GeoUtils.computePolygonArea(
        this.centralZone.poly.map((p) => ({ x: p.s, y: p.d })),
      );
      czRadius = Math.max(1400, Math.sqrt(area / Math.PI));
    }

    const centroAngle = rng.range(0, Math.PI * 2);
    let centroShiftFrac = rng.range(0.32, 0.42);
    const centroSeed = {
      id: 0,
      name: "Centro",
      isCentralBairro: true,
      s: czCenter.s + Math.cos(centroAngle) * czRadius * centroShiftFrac,
      d: czCenter.d + Math.sin(centroAngle) * czRadius * centroShiftFrac,
      weight:
        (this.centralZone ? this.centralZone.weight : 3200) *
        rng.range(0.95, 1.15),
      poly: [],
      box: null,
      cat: "CENTRAL",
      socioeconomicZone: "CENTRAL",
      socioScore: 0.9,
      socioBias: rng.range(0.05, 0.18),
      blockCount: 0,
    };
    bSeeds.push(centroSeed);

    for (let i = 1; i < bairroCount; i++) {
      let best = null;
      let bestDist = -1;
      for (let k = 0; k < 14; k++) {
        const s = rng.range(sMin, sMax);
        const d = rng.range(dMin, dMax);
        if (!this.isPointInsideCityWithMargin(s, d, 260)) continue;
        if (
          Math.hypot(s - centroSeed.s, d - centroSeed.d) <
          czRadius * 0.85
        ) {
          continue;
        }
        let minD = Infinity;
        for (const o of bSeeds)
          minD = Math.min(minD, Math.hypot(o.s - s, o.d - d));
        if (minD > bestDist) {
          bestDist = minD;
          best = { s, d };
        }
      }
      if (!best) continue;

      const name = pickUniqueBairroName();
      bSeeds.push({
        id: bSeeds.length,
        name,
        isCentralBairro: false,
        s: best.s,
        d: best.d,
        weight: rng.range(2400, 6200),
        poly: [],
        box: null,
        cat: "RESIDENCIAL",
        socioeconomicZone: "MEDIA",
        socioScore: 0.5,
        socioBias: rng.range(-0.18, 0.18),
        blockCount: 0,
      });
    }

    this.buildWeightedVoronoiPolygons(bSeeds, rng, 0.18);

    if (this.centralZone && centroSeed.poly.length >= 3) {
      for (let iter = 0; iter < 3; iter++) {
        const ov = this.estimatePolyOverlap(
          centroSeed.poly,
          this.centralZone.poly,
        );
        if (ov >= 0.63 && ov <= 0.77) break;
        if (ov > 0.77) {
          centroShiftFrac = Math.min(0.62, centroShiftFrac + 0.1);
          centroSeed.weight *= 0.94;
        } else {
          centroShiftFrac = Math.max(0.14, centroShiftFrac - 0.1);
          centroSeed.weight *= 1.07;
        }
        centroSeed.s =
          czCenter.s + Math.cos(centroAngle) * czRadius * centroShiftFrac;
        centroSeed.d =
          czCenter.d + Math.sin(centroAngle) * czRadius * centroShiftFrac;
        const calRng = new SeededRNG(
          `${this.seedString}::BAIRROS-CAL-${iter}`,
        );
        this.buildWeightedVoronoiPolygons(bSeeds, calRng, 0.18);
      }
    }

    this.bairros = bSeeds.filter((b) => b.poly && b.poly.length >= 3);
    this.centralBairro =
      this.bairros.find((b) => b.isCentralBairro) || null;

    for (const b of this.bairros) {
      this.bairroGrid.insertBox(
        b.box.sMin,
        b.box.sMax,
        b.box.dMin,
        b.box.dMax,
        b,
      );
    }

    this.bairroAt = (s, d) => {
      const cands = this.bairroGrid.queryBox(
        s - 50,
        s + 50,
        d - 50,
        d + 50,
      );
      for (const b of cands) {
        if (
          s >= b.box.sMin &&
          s <= b.box.sMax &&
          d >= b.box.dMin &&
          d <= b.box.dMax &&
          GeoUtils.isPointInSDPoly(s, d, b.poly)
        ) {
          return b;
        }
      }
      let best = this.bairros[0] || null;
      let bd = Infinity;
      for (const b of cands.length ? cands : this.bairros) {
        const dd = (b.s - s) ** 2 + (b.d - d) ** 2;
        if (dd < bd) {
          bd = dd;
          best = b;
        }
      }
      return best;
    };
  }

  initSocioeconomicZoneField() {
    const rng = new SeededRNG(`${this.seedString}::SOCIOECONOMIC`);
    this.socioeconomicZonePoles = [];
    this.centralSocioeconomicZonePoly = null;
    this.centralSocioeconomicZoneBox = null;

    const poleCount = 5 + Math.floor(rng.next() * 4);
    for (let i = 0; i < poleCount; i++) {
      const z =
        this.urbanZones[Math.floor(rng.next() * this.urbanZones.length)];
      if (!z) continue;
      const isWealthy =
        z.cat === "COMERCIAL" ||
        z.cat === "VERDE" ||
        z.cat === "CENTRAL" ||
        (z.cat !== "INDUSTRIAL" && rng.chance(0.55));
      this.socioeconomicZonePoles.push({
        s: z.s + rng.range(-1200, 1200),
        d: z.d + rng.range(-1200, 1200),
        strength: isWealthy
          ? rng.range(0.25, 0.45)
          : rng.range(-0.45, -0.22),
        radius: rng.range(3500, 8500),
      });
    }

    this.socioPhaseA = rng.range(0, 6.28);
    this.socioPhaseB = rng.range(0, 6.28);

    if (this.centralZone && this.centralZone.poly.length >= 3) {
      let czS = 0,
        czD = 0;
      for (const p of this.centralZone.poly) {
        czS += p.s;
        czD += p.d;
      }
      czS /= this.centralZone.poly.length;
      czD /= this.centralZone.poly.length;

      const czArea = GeoUtils.computePolygonArea(
        this.centralZone.poly.map((p) => ({ x: p.s, y: p.d })),
      );
      const czR = Math.max(1200, Math.sqrt(czArea / Math.PI));

      let cbS = czS,
        cbD = czD;
      if (this.centralBairro) {
        cbS = this.centralBairro.s;
        cbD = this.centralBairro.d;
      }

      const dirB = Math.atan2(cbD - czD, cbS - czS);
      const thetaM = dirB + rng.range(1.6, 4.6);
      const shiftDist = czR * rng.range(0.26, 0.36);
      const mcS = (czS + cbS) * 0.5 + Math.cos(thetaM) * shiftDist;
      const mcD = (czD + cbD) * 0.5 + Math.sin(thetaM) * shiftDist;

      const lobes = [
        {
          freq: 1,
          amp: rng.range(0.06, 0.14),
          phase: rng.range(0, 6.28),
        },
        {
          freq: 2,
          amp: rng.range(0.08, 0.19),
          phase: rng.range(0, 6.28),
        },
        {
          freq: 3,
          amp: rng.range(0.05, 0.13),
          phase: rng.range(0, 6.28),
        },
        {
          freq: 4,
          amp: rng.range(0.03, 0.09),
          phase: rng.range(0, 6.28),
        },
        {
          freq: 5,
          amp: rng.range(0.02, 0.06),
          phase: rng.range(0, 6.28),
        },
      ];
      const aspectS = rng.range(0.88, 1.14);
      const aspectD = rng.range(0.88, 1.14);

      const buildMicroPoly = (radiusScale) => {
        const pts = [];
        const count = 36;
        for (let i = 0; i < count; i++) {
          const th = (i / count) * Math.PI * 2;
          let r = 1.0;
          for (const l of lobes) {
            r += l.amp * Math.cos(l.freq * th + l.phase);
          }
          const rad = czR * radiusScale * Math.max(0.6, r);
          pts.push({
            s: mcS + Math.cos(th) * rad * aspectS,
            d: mcD + Math.sin(th) * rad * aspectD,
          });
        }
        return pts;
      };

      let rScale = 0.96;
      let poly = buildMicroPoly(rScale);
      for (let iter = 0; iter < 4; iter++) {
        const ovZone = this.estimatePolyOverlap(
          poly,
          this.centralZone.poly,
        );
        const ovBairro = this.centralBairro
          ? this.estimatePolyOverlap(poly, this.centralBairro.poly)
          : ovZone;
        const avgOv = (ovZone + ovBairro) * 0.5;
        if (avgOv >= 0.64 && avgOv <= 0.76) break;
        rScale *= avgOv < 0.7 ? 1.08 : 0.92;
        poly = buildMicroPoly(rScale);
      }

      this.centralSocioeconomicZonePoly = poly;
      let bSMin = Infinity,
        bSMax = -Infinity,
        bDMin = Infinity,
        bDMax = -Infinity;
      for (const p of poly) {
        bSMin = Math.min(bSMin, p.s);
        bSMax = Math.max(bSMax, p.s);
        bDMin = Math.min(bDMin, p.d);
        bDMax = Math.max(bDMax, p.d);
      }
      this.centralSocioeconomicZoneBox = {
        sMin: bSMin,
        sMax: bSMax,
        dMin: bDMin,
        dMax: bDMax,
      };
    }

    for (const z of this.urbanZones) {
      const res = this.evaluateSocioeconomicZoneAt(z.s, z.d, z.cat, null);
      z.socioScore = res.score;
      z.socioeconomicZone = res.key;
    }
    for (const b of this.bairros) {
      const z = this.zoneAt(b.s, b.d);
      const res = this.evaluateSocioeconomicZoneAt(
        b.s,
        b.d,
        z ? z.cat : "RESIDENCIAL",
        b,
      );
      b.socioScore = res.score;
      b.socioeconomicZone = res.key;
      if (z && !b.isCentralBairro) b.cat = z.cat;
    }
  }

  evaluateSocioeconomicZoneAt(
    s,
    d,
    zoneCat = "RESIDENCIAL",
    bairro = null,
  ) {
    if (
      this.centralSocioeconomicZonePoly &&
      this.centralSocioeconomicZoneBox &&
      s >= this.centralSocioeconomicZoneBox.sMin &&
      s <= this.centralSocioeconomicZoneBox.sMax &&
      d >= this.centralSocioeconomicZoneBox.dMin &&
      d <= this.centralSocioeconomicZoneBox.dMax &&
      GeoUtils.isPointInSDPoly(s, d, this.centralSocioeconomicZonePoly)
    ) {
      return { score: 0.92, key: "CENTRAL" };
    }

    const distCenter = Math.hypot(s, d);
    let score = 0.56 - Math.min(0.28, distCenter / 42000);

    if (zoneCat === "CENTRAL") score += 0.2;
    else if (zoneCat === "COMERCIAL") score += 0.14;
    else if (zoneCat === "VERDE") score += 0.1;
    else if (zoneCat === "INDUSTRIAL") score -= 0.24;
    else if (zoneCat === "MISTA") score += 0.04;

    for (const pole of this.socioeconomicZonePoles) {
      const dist = Math.hypot(s - pole.s, d - pole.d);
      if (dist < pole.radius) {
        const factor = 1 - dist / pole.radius;
        score += pole.strength * factor * factor;
      }
    }

    const wave =
      0.14 *
        Math.sin(s / 3800 + this.socioPhaseA) *
        Math.cos(d / 3600 + this.socioPhaseB) +
      0.08 * Math.sin((s + d) / 1900 + this.socioPhaseB);
    score += wave;
    if (bairro) score += bairro.socioBias * 0.65;

    const clamped = Math.max(0, Math.min(1, score));
    let key = "MEDIA";
    if (clamped < 0.22) key = "BAIXISSIMA";
    else if (clamped < 0.42) key = "BAIXA";
    else if (clamped < 0.64) key = "MEDIA";
    else if (clamped < 0.82) key = "ALTA";
    else key = "ALTISSIMA";

    return { score: clamped, key };
  }

  finalizeBairrosMetadata() {
    for (const b of this.bairros) {
      b.blockCount = 0;
      b._catVotes = {};
      b._microVotes = {};
      b._socioSum = 0;
    }
    for (const blk of this.blocks) {
      const b = this.bairros[blk.bairroId];
      if (!b) continue;
      b.blockCount++;
      b._socioSum += blk.socioScore;
      b._catVotes[blk.cat] = (b._catVotes[blk.cat] || 0) + 1;
      b._microVotes[blk.socioeconomicZone] =
        (b._microVotes[blk.socioeconomicZone] || 0) + 1;
    }
    for (const b of this.bairros) {
      if (b.blockCount > 0) {
        b.socioScore = b._socioSum / b.blockCount;

        let topMicro = b.socioeconomicZone;
        let topMicroVotes = -1;
        for (const [mk, mv] of Object.entries(b._microVotes)) {
          if (mv > topMicroVotes) {
            topMicroVotes = mv;
            topMicro = mk;
          }
        }
        b.socioeconomicZone = topMicro;

        let topCat = b.cat;
        let topVotes = -1;
        for (const [cat, votes] of Object.entries(b._catVotes)) {
          if (votes > topVotes) {
            topVotes = votes;
            topCat = cat;
          }
        }
        b.cat = topCat;
      }
      delete b._catVotes;
      delete b._microVotes;
      delete b._socioSum;
    }
  }

  getUrbanContextAt(s, d) {
    const zone = this.zoneAt ? this.zoneAt(s, d) : null;
    const bairro = this.bairroAt ? this.bairroAt(s, d) : null;
    const micro = this.evaluateSocioeconomicZoneAt(
      s,
      d,
      zone ? zone.cat : "RESIDENCIAL",
      bairro,
    );
    return {
      zone,
      bairro,
      socioeconomicZoneKey: micro.key,
      socioeconomicZone: SOCIOECONOMIC_ZONES[micro.key],
      socioScore: micro.score,
    };
  }

  generateAvenues(layoutOnly = false) {
    const rng = this.aveRng;
    const targetTotal = 24 + Math.floor(rng.next() * 14);
    const configKeys = ["AVE_2L_MEDIAN", "AVE_3L_ONEWAY", "AVE_3L_WIDE"];

    const acceptedSegs = [];
    const rawAvenues = [];

    const existingHoriz = [
      { d: 0, sMin: -60000, sMax: 60000, isTwoWay: true, type: "MAIN" },
    ];
    const existingVert = [];
    if (this.secondary) {
      existingVert.push({
        s: this.secondary.mainPos,
        dMin: this.secondary.dir > 0 ? 0 : -60000,
        dMax: this.secondary.dir > 0 ? 60000 : 0,
        isTwoWay: true,
        type: "BRANCH",
      });
    }
    if (this.tertiary) {
      existingVert.push({
        s: this.tertiary.mainPos,
        dMin: this.tertiary.dir > 0 ? 0 : -60000,
        dMax: this.tertiary.dir > 0 ? 60000 : 0,
        isTwoWay: true,
        type: "BRANCH",
      });
    }
    for (const seg of this.expSegments) {
      if (seg.isHorizLocal) {
        existingHoriz.push({
          d: seg.nodeA.d,
          sMin: Math.min(seg.nodeA.s, seg.nodeB.s),
          sMax: Math.max(seg.nodeA.s, seg.nodeB.s),
          isTwoWay: true,
          type: "EXP",
        });
      } else {
        existingVert.push({
          s: seg.nodeA.s,
          dMin: Math.min(seg.nodeA.d, seg.nodeB.d),
          dMax: Math.max(seg.nodeA.d, seg.nodeB.d),
          isTwoWay: true,
          type: "EXP",
        });
      }
    }

    const isSpanInsideCity = (
      axis,
      fixed,
      spanA,
      spanB,
      margin = 450,
    ) => {
      const minV = Math.min(spanA, spanB);
      const maxV = Math.max(spanA, spanB);
      const steps = Math.max(4, Math.ceil((maxV - minV) / 260));
      for (let i = 0; i <= steps; i++) {
        const v = minV + ((maxV - minV) * i) / steps;
        const s = axis === "H" ? v : fixed;
        const d = axis === "H" ? fixed : v;
        if (!this.isPointInsideCityWithMargin(s, d, margin)) return false;
      }
      return true;
    };

    const hasParallelConflict = (
      axis,
      fixed,
      spanA,
      spanB,
      minGap = 340,
    ) => {
      const minV = Math.min(spanA, spanB);
      const maxV = Math.max(spanA, spanB);

      if (axis === "H") {
        if (Math.abs(fixed) < 420) return true;
        for (const h of existingHoriz) {
          if (maxV >= h.sMin - 240 && minV <= h.sMax + 240) {
            if (Math.abs(fixed - h.d) < minGap) return true;
          }
        }
        for (const n of this.expNodes) {
          if (n.s >= minV - 200 && n.s <= maxV + 200) {
            if (Math.abs(fixed - n.d) < 230 && Math.abs(fixed - n.d) > 2)
              return true;
          }
        }
        for (const seg of acceptedSegs) {
          if (
            seg.axis === "H" &&
            maxV >= seg.minV - 200 &&
            minV <= seg.maxV + 200
          ) {
            if (Math.abs(fixed - seg.fixed) < minGap) return true;
          }
        }
      } else {
        for (const v of existingVert) {
          if (maxV >= v.dMin - 240 && minV <= v.dMax + 240) {
            if (Math.abs(fixed - v.s) < minGap) return true;
          }
        }
        for (const n of this.expNodes) {
          if (n.d >= minV - 200 && n.d <= maxV + 200) {
            if (Math.abs(fixed - n.s) < 230 && Math.abs(fixed - n.s) > 2)
              return true;
          }
        }
        for (const seg of acceptedSegs) {
          if (
            seg.axis === "V" &&
            maxV >= seg.minV - 200 &&
            minV <= seg.maxV + 200
          ) {
            if (Math.abs(fixed - seg.fixed) < minGap) return true;
          }
        }
      }
      return false;
    };

    const hasPerpNodeConflict = (
      axis,
      fixed,
      spanA,
      spanB,
      minCrossGap = 230,
    ) => {
      const minV = Math.min(spanA, spanB);
      const maxV = Math.max(spanA, spanB);
      const crossings = [];

      if (axis === "V") {
        for (const h of existingHoriz) {
          if (
            fixed >= h.sMin + 120 &&
            fixed <= h.sMax - 120 &&
            h.d >= minV - 2 &&
            h.d <= maxV + 2
          ) {
            crossings.push(h.d);
          }
        }
        for (const seg of acceptedSegs) {
          if (
            seg.axis === "H" &&
            fixed >= seg.minV - 2 &&
            fixed <= seg.maxV + 2 &&
            seg.fixed >= minV - 2 &&
            seg.fixed <= maxV + 2
          ) {
            if (
              Math.abs(fixed - seg.minV) < 180 &&
              Math.abs(fixed - seg.minV) > 2
            )
              return true;
            if (
              Math.abs(fixed - seg.maxV) < 180 &&
              Math.abs(fixed - seg.maxV) > 2
            )
              return true;
            crossings.push(seg.fixed);
          }
        }
      } else {
        for (const v of existingVert) {
          if (
            fixed >= v.dMin + 120 &&
            fixed <= v.dMax - 120 &&
            v.s >= minV - 2 &&
            v.s <= maxV + 2
          ) {
            crossings.push(v.s);
          }
        }
        for (const seg of acceptedSegs) {
          if (
            seg.axis === "V" &&
            fixed >= seg.minV - 2 &&
            fixed <= seg.maxV + 2 &&
            seg.fixed >= minV - 2 &&
            seg.fixed <= maxV + 2
          ) {
            if (
              Math.abs(fixed - seg.minV) < 180 &&
              Math.abs(fixed - seg.minV) > 2
            )
              return true;
            if (
              Math.abs(fixed - seg.maxV) < 180 &&
              Math.abs(fixed - seg.maxV) > 2
            )
              return true;
            crossings.push(seg.fixed);
          }
        }
      }

      crossings.sort((a, b) => a - b);
      for (let i = 1; i < crossings.length; i++) {
        const gap = crossings[i] - crossings[i - 1];
        if (gap > 2 && gap < minCrossGap) return true;
      }
      return false;
    };

    const registerAvenue = (
      role,
      configKey,
      waypoints,
      closedLoop,
      oneWayDir = 0,
    ) => {
      const idx = rawAvenues.length + 1;
      const cfg = AVENUE_CONFIGS[configKey];
      const ave = {
        id: `AVE_${idx}`,
        label: `Avenida ${idx}`,
        role,
        configKey,
        cfg,
        closedLoop,
        oneWayDir: cfg.oneWay ? 1 : 0,
        waypoints,
      };
      rawAvenues.push(ave);

      for (let i = 0; i < waypoints.length - 1; i++) {
        const a = waypoints[i];
        const b = waypoints[i + 1];
        const isH = Math.abs(a.d - b.d) < 0.5;
        const axis = isH ? "H" : "V";
        const fixed = isH ? a.d : a.s;
        const minV = isH ? Math.min(a.s, b.s) : Math.min(a.d, b.d);
        const maxV = isH ? Math.max(a.s, b.s) : Math.max(a.d, b.d);
        acceptedSegs.push({
          ave,
          axis,
          fixed,
          minV,
          maxV,
          isTwoWay: !cfg.oneWay || closedLoop,
        });
      }
      return ave;
    };

    const findHorizExpAtS = (s, side) => {
      for (const seg of this.expSegments) {
        if (!seg.isHorizLocal) continue;
        if (
          (side < 0 && seg.nodeA.d >= 0) ||
          (side > 0 && seg.nodeA.d <= 0)
        )
          continue;
        const minS = Math.min(seg.nodeA.s, seg.nodeB.s);
        const maxS = Math.max(seg.nodeA.s, seg.nodeB.s);
        if (s >= minS + 260 && s <= maxS - 260) {
          return seg.nodeA.d;
        }
      }
      return null;
    };

    const nsTarget = 5 + Math.floor(rng.next() * 4);
    const candidateS = [];

    candidateS.push(420, -450, 780, -820, 1250, -1350);
    for (let i = 0; i < 90; i++) {
      candidateS.push(rng.range(-18000, 18000));
    }

    let nsCount = 0;
    for (const sRaw of candidateS) {
      if (nsCount >= nsTarget) break;
      const s = Math.round(sRaw / 10) * 10;
      const dNorth = findHorizExpAtS(s, -1);
      const dSouth = findHorizExpAtS(s, 1);
      if (dNorth === null || dSouth === null) continue;
      if (hasParallelConflict("V", s, dNorth, dSouth, 420)) continue;
      if (hasPerpNodeConflict("V", s, dNorth, dSouth, 260)) continue;
      if (!isSpanInsideCity("V", s, dNorth, dSouth, 420)) continue;

      const cfgKey = configKeys[nsCount % 3];
      const pts =
        rng.chance(0.5) || !AVENUE_CONFIGS[cfgKey].oneWay
          ? [
              { s, d: dNorth },
              { s, d: dSouth },
            ]
          : [
              { s, d: dSouth },
              { s, d: dNorth },
            ];
      registerAvenue("EXP_CONNECTOR", cfgKey, pts, false);
      nsCount++;
    }

    const vertExpSegs = this.expSegments.filter(
      (seg) => !seg.isHorizLocal,
    );
    let ewExpCount = 0;
    for (let attempt = 0; attempt < 90 && ewExpCount < 3; attempt++) {
      const side = attempt % 2 === 0 ? -1 : 1;
      const sideSegs = vertExpSegs
        .filter((seg) =>
          side < 0
            ? Math.min(seg.nodeA.d, seg.nodeB.d) < -500
            : Math.max(seg.nodeA.d, seg.nodeB.d) > 500,
        )
        .sort((a, b) => a.nodeA.s - b.nodeA.s);
      if (sideSegs.length < 2) continue;
      const idxA = Math.floor(rng.next() * (sideSegs.length - 1));
      const sA = sideSegs[idxA];
      const sB = sideSegs[idxA + 1];
      const minDA = Math.min(sA.nodeA.d, sA.nodeB.d);
      const maxDA = Math.max(sA.nodeA.d, sA.nodeB.d);
      const minDB = Math.min(sB.nodeA.d, sB.nodeB.d);
      const maxDB = Math.max(sB.nodeA.d, sB.nodeB.d);
      const loD = Math.max(minDA, minDB) + 260;
      const hiD = Math.min(maxDA, maxDB) - 260;
      if (hiD - loD < 400) continue;

      const d = Math.round(rng.range(loD, hiD) / 10) * 10;
      const x1 = sA.nodeA.s;
      const x2 = sB.nodeA.s;
      if (Math.abs(x2 - x1) < 900) continue;
      if (hasParallelConflict("H", d, x1, x2, 380)) continue;
      if (hasPerpNodeConflict("H", d, x1, x2, 240)) continue;
      if (!isSpanInsideCity("H", d, x1, x2, 420)) continue;

      const cfgKey = configKeys[(nsCount + ewExpCount) % 3];
      const pts = rng.chance(0.5)
        ? [
            { s: x1, d },
            { s: x2, d },
          ]
        : [
            { s: x2, d },
            { s: x1, d },
          ];
      registerAvenue("EXP_CONNECTOR", cfgKey, pts, false);
      ewExpCount++;
    }

    const circuitTarget = 5 + Math.floor(rng.next() * 4);
    let circuitCount = 0;

    const hasCircuitParallelConflict = (axis, fixed, spanA, spanB) => {
      if (hasParallelConflict(axis, fixed, spanA, spanB, 340))
        return true;
      const minV = Math.min(spanA, spanB);
      const maxV = Math.max(spanA, spanB);
      for (const seg of acceptedSegs) {
        if (
          seg.ave.role === "DISTRICT_CIRCUIT" &&
          seg.axis === axis &&
          maxV >= seg.minV - 400 &&
          minV <= seg.maxV + 400
        ) {
          if (Math.abs(fixed - seg.fixed) < 1100) return true;
        }
      }
      return false;
    };

    const getMinCityDepthInS = (sStart, sEnd, side) => {
      let minDepth = Infinity;
      const steps = 6;
      for (let i = 0; i <= steps; i++) {
        const s = sStart + ((sEnd - sStart) * i) / steps;
        const ext = GeoUtils.getLineExtentS(this.cityLocalPoly, s);
        if (!ext.valid) return 0;
        const depth = side > 0 ? ext.maxD : -ext.minD;
        if (depth < minDepth) minDepth = depth;
      }
      return minDepth === Infinity ? 0 : minDepth;
    };

    const circuitBoxes = [];
    const buildIrregularLoop = (xmin, xmax, ymin, ymax) => {
      const w = xmax - xmin;
      const h = ymax - ymin;
      const corners = [
        [xmin, ymin, 1, 1],
        [xmax, ymin, -1, 1],
        [xmax, ymax, -1, -1],
        [xmin, ymax, 1, -1],
      ];
      const order = [0, 1, 2, 3];
      for (let i = 3; i > 0; i--) {
        const j = Math.floor(rng.next() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
      const nCuts = 1 + Math.floor(rng.next() * 3);
      const cut = new Map();
      for (let i = 0; i < nCuts; i++) {
        cut.set(order[i], {
          cw: Math.round((rng.range(0.22, 0.38) * w) / 10) * 10,
          ch: Math.round((rng.range(0.22, 0.38) * h) / 10) * 10,
        });
      }
      const pts = [];
      for (let k = 0; k < 4; k++) {
        const [cx, cy, ix, iy] = corners[k];
        const c = cut.get(k);
        if (!c) {
          pts.push({ s: cx, d: cy });
          continue;
        }
        const A = { s: cx, d: cy + iy * c.ch };
        const M = { s: cx + ix * c.cw, d: cy + iy * c.ch };
        const B = { s: cx + ix * c.cw, d: cy };
        if (k % 2 === 0) pts.push(A, M, B);
        else pts.push(B, M, A);
      }
      pts.push({ ...pts[0] });
      return pts;
    };

    const sampleCircuit = (i) => {
      const side = i % 2 === 0 ? -1 : 1;
      const width = Math.round(rng.range(4200, 10500) / 10) * 10;
      const s0 = Math.round(rng.range(-20000, 16000 - width) / 10) * 10;
      const s1 = s0 + width;
      const maxCityDepth = getMinCityDepthInS(s0, s1, side) - 650;
      if (maxCityDepth < 4200) return null;
      const maxCircuitDepth = Math.min(8500, maxCityDepth - 750);
      if (maxCircuitDepth < 3200) return null;
      const depth =
        Math.round(rng.range(3200, maxCircuitDepth) / 10) * 10;
      const maxNear = Math.max(750, maxCityDepth - depth);
      const dNearAbs =
        Math.round(rng.range(750, Math.min(maxNear, 11000)) / 10) * 10;
      const d0 = side * dNearAbs;
      const d1 = side * (dNearAbs + depth);
      const ymin = Math.min(d0, d1);
      const ymax = Math.max(d0, d1);
      const cx = (s0 + s1) / 2;
      const cy = (d0 + d1) / 2;
      const area = width * depth;

      let score = 1e9;
      for (const c of circuitBoxes) {
        const ox = Math.min(s1, c.xmax) - Math.max(s0, c.xmin);
        const oy = Math.min(ymax, c.ymax) - Math.max(ymin, c.ymin);
        if (
          ox > -700 &&
          oy > -700 &&
          ox * oy > 0.15 * Math.min(area, c.area)
        )
          return null;
        score = Math.min(score, Math.hypot(cx - c.cx, cy - c.cy));
      }
      return {
        score,
        s0,
        s1,
        d0,
        d1,
        box: { xmin: s0, xmax: s1, ymin, ymax, cx, cy, area },
        loopPts: buildIrregularLoop(s0, s1, ymin, ymax),
      };
    };

    for (
      let attempt = 0;
      attempt < 700 && circuitCount < circuitTarget;
      attempt++
    ) {
      let best = null;
      for (let k = 0; k < 6; k++) {
        const c = sampleCircuit(attempt + k);
        if (c && (!best || c.score > best.score)) best = c;
      }
      if (!best) continue;
      const { s0, s1, d0, d1 } = best;
      let loopPts = best.loopPts;

      let validLoop = true;
      for (let i = 0; i < loopPts.length - 1; i++) {
        const a = loopPts[i];
        const b = loopPts[i + 1];
        const isH = Math.abs(a.d - b.d) < 0.5;
        const axis = isH ? "H" : "V";
        const fixed = isH ? a.d : a.s;
        const spanA = isH ? a.s : a.d;
        const spanB = isH ? b.s : b.d;

        if (
          hasCircuitParallelConflict(axis, fixed, spanA, spanB) ||
          !isSpanInsideCity(axis, fixed, spanA, spanB, 480) ||
          hasPerpNodeConflict(axis, fixed, spanA, spanB, 240)
        ) {
          validLoop = false;
          break;
        }
      }
      if (!validLoop) continue;

      const minD = Math.min(d0, d1);
      const maxD = Math.max(d0, d1);
      const crossesVert =
        existingVert.some(
          (v) =>
            v.s > s0 + 240 &&
            v.s < s1 - 240 &&
            maxD >= v.dMin &&
            minD <= v.dMax,
        ) ||
        acceptedSegs.some(
          (seg) =>
            seg.axis === "V" &&
            seg.fixed > s0 + 240 &&
            seg.fixed < s1 - 240 &&
            maxD >= seg.minV &&
            minD <= seg.maxV,
        );
      const crossesHoriz =
        existingHoriz.some(
          (h) =>
            h.d > minD + 240 &&
            h.d < maxD - 240 &&
            s1 >= h.sMin &&
            s0 <= h.sMax,
        ) ||
        acceptedSegs.some(
          (seg) =>
            seg.axis === "H" &&
            seg.fixed > minD + 240 &&
            seg.fixed < maxD - 240 &&
            s1 >= seg.minV &&
            s0 <= seg.maxV,
        );
      if (!crossesVert && !crossesHoriz) continue;

      const cfgKey = configKeys[circuitCount % 3];
      if (rng.chance(0.5)) {
        loopPts = [...loopPts].reverse();
      }

      registerAvenue("DISTRICT_CIRCUIT", cfgKey, loopPts, true);
      circuitBoxes.push(best.box);
      circuitCount++;
    }

    const tryGridPass = (minParallelGap) => {
      for (
        let attempt = 0;
        attempt < 420 && rawAvenues.length < targetTotal;
        attempt++
      ) {
        const horizCandidates = [...existingHoriz];
        const vertCandidates = [...existingVert];
        for (const seg of acceptedSegs) {
          const entry =
            seg.axis === "H"
              ? {
                  d: seg.fixed,
                  sMin: seg.minV,
                  sMax: seg.maxV,
                  isTwoWay: seg.isTwoWay,
                }
              : {
                  s: seg.fixed,
                  dMin: seg.minV,
                  dMax: seg.maxV,
                  isTwoWay: seg.isTwoWay,
                };
          if (seg.axis === "H") horizCandidates.push(entry);
          else vertCandidates.push(entry);
        }

        const makeHoriz = attempt % 2 === 0;
        if (makeHoriz && vertCandidates.length >= 2) {
          const vA =
            vertCandidates[
              Math.floor(rng.next() * vertCandidates.length)
            ];
          const vB =
            vertCandidates[
              Math.floor(rng.next() * vertCandidates.length)
            ];
          if (vA === vB) continue;
          const s1 = vA.s;
          const s2 = vB.s;
          const span = Math.abs(s2 - s1);
          if (span < 750 || span > 9500) continue;

          const loD = Math.max(vA.dMin, vB.dMin) + 250;
          const hiD = Math.min(vA.dMax, vB.dMax) - 250;
          const minDClamp = Math.max(loD, -16000);
          const maxDClamp = Math.min(hiD, 16000);
          if (maxDClamp - minDClamp < 200) continue;

          const d = Math.round(rng.range(minDClamp, maxDClamp) / 10) * 10;
          if (hasParallelConflict("H", d, s1, s2, minParallelGap))
            continue;
          if (hasPerpNodeConflict("H", d, s1, s2, 220)) continue;
          if (!isSpanInsideCity("H", d, s1, s2, 460)) continue;

          let cfgKey = configKeys[rawAvenues.length % 3];
          if (
            AVENUE_CONFIGS[cfgKey].oneWay &&
            (!vA.isTwoWay || !vB.isTwoWay)
          ) {
            cfgKey =
              rawAvenues.length % 2 === 0
                ? "AVE_2L_MEDIAN"
                : "AVE_3L_WIDE";
          }
          const pts = rng.chance(0.5)
            ? [
                { s: s1, d },
                { s: s2, d },
              ]
            : [
                { s: s2, d },
                { s: s1, d },
              ];
          registerAvenue("GRID_CONNECTOR", cfgKey, pts, false);
        } else if (!makeHoriz && horizCandidates.length >= 2) {
          const hA =
            horizCandidates[
              Math.floor(rng.next() * horizCandidates.length)
            ];
          const hB =
            horizCandidates[
              Math.floor(rng.next() * horizCandidates.length)
            ];
          if (hA === hB) continue;
          const d1 = hA.d;
          const d2 = hB.d;
          const span = Math.abs(d2 - d1);
          if (span < 750 || span > 9500) continue;

          const loS = Math.max(hA.sMin, hB.sMin) + 250;
          const hiS = Math.min(hA.sMax, hB.sMax) - 250;
          const minSClamp = Math.max(loS, -17000);
          const maxSClamp = Math.min(hiS, 17000);
          if (maxSClamp - minSClamp < 200) continue;

          const s = Math.round(rng.range(minSClamp, maxSClamp) / 10) * 10;
          if (hasParallelConflict("V", s, d1, d2, minParallelGap))
            continue;
          if (hasPerpNodeConflict("V", s, d1, d2, 220)) continue;
          if (!isSpanInsideCity("V", s, d1, d2, 460)) continue;

          let cfgKey = configKeys[rawAvenues.length % 3];
          if (
            AVENUE_CONFIGS[cfgKey].oneWay &&
            (!hA.isTwoWay || !hB.isTwoWay)
          ) {
            cfgKey =
              rawAvenues.length % 2 === 0
                ? "AVE_2L_MEDIAN"
                : "AVE_3L_WIDE";
          }
          const pts = rng.chance(0.5)
            ? [
                { s, d: d1 },
                { s, d: d2 },
              ]
            : [
                { s, d: d2 },
                { s, d: d1 },
              ];
          registerAvenue("GRID_CONNECTOR", cfgKey, pts, false);
        }
      }
    };

    tryGridPass(340);
    if (rawAvenues.length < 22) {
      tryGridPass(260);
    }

    if (layoutOnly) {
      this._aveBuildCtx = { acceptedSegs, registerAvenue, rawAvenues };
      return;
    }

    this.generateZoneStreetsAndBlocks(acceptedSegs, registerAvenue);
    this.connectStreetsToNeighborsAndAvenues(
      acceptedSegs,
      registerAvenue,
    );
    this.ensureStreetConnectivity(acceptedSegs, registerAvenue);
    this.setupCentralBusTerminal(acceptedSegs, registerAvenue);
    this.avenues = rawAvenues;
    this.buildAveGraphFromRawAvenues();
    this.generateBikewayNetwork();
    this.generateBusNetwork();
  }

  setupCentralBusTerminal(acceptedSegs, registerAvenue) {
    this.busTerminalSpec = null;
    if (!this.blocks || this.blocks.length === 0) return;

    const branches = this.getIntersections();

    const ufParent = acceptedSegs.map((_, i) => i);
    const ufFind = (x) => {
      while (ufParent[x] !== x) {
        ufParent[x] = ufParent[ufParent[x]];
        x = ufParent[x];
      }
      return x;
    };
    const ufUnion = (a, b) => {
      a = ufFind(a);
      b = ufFind(b);
      if (a !== b) ufParent[Math.max(a, b)] = Math.min(a, b);
    };
    const ufGrid = new SpatialGrid2D(600);
    acceptedSegs.forEach((sg, idx) => {
      sg._busUfIdx = idx;
      const qb =
        sg.axis === "H"
          ? [sg.minV - 3, sg.maxV + 3, sg.fixed - 3, sg.fixed + 3]
          : [sg.fixed - 3, sg.fixed + 3, sg.minV - 3, sg.maxV + 3];
      for (const o of ufGrid.queryBox(...qb)) {
        const hit =
          sg.axis !== o.axis
            ? o.fixed >= sg.minV - 2 &&
              o.fixed <= sg.maxV + 2 &&
              sg.fixed >= o.minV - 2 &&
              sg.fixed <= o.maxV + 2
            : Math.abs(sg.fixed - o.fixed) < 2 &&
              sg.maxV >= o.minV - 2 &&
              sg.minV <= o.maxV + 2;
        if (hit) ufUnion(idx, o._busUfIdx);
      }
      ufGrid.insertBox(...qb, sg);
    });
    const compCounts = new Map();
    let bestComp = 0;
    let bestCompSize = -1;
    for (let i = 0; i < acceptedSegs.length; i++) {
      const r = ufFind(i);
      const c = (compCounts.get(r) || 0) + 1;
      compCounts.set(r, c);
      if (c > bestCompSize) {
        bestCompSize = c;
        bestComp = r;
      }
    }
    const isMainNetSeg = (sg) => ufFind(sg._busUfIdx) === bestComp;

    const candidates = this.blocks
      .filter((b) => b.sMax - b.sMin >= 120 && b.dMax - b.dMin >= 100)
      .map((b) => {
        const sMid = (b.sMin + b.sMax) * 0.5;
        const dMid = (b.dMin + b.dMax) * 0.5;
        const nearD = Math.min(Math.abs(b.dMin), Math.abs(b.dMax));
        const sideSign = b.dMin >= 0 ? 1 : -1;
        const dFace = sideSign > 0 ? b.dMin : b.dMax;
        const faceSeg = acceptedSegs.find(
          (sg) =>
            sg.axis === "H" &&
            Math.abs(sg.fixed - dFace) < 16 &&
            b.sMax >= sg.minV &&
            b.sMin <= sg.maxV &&
            isMainNetSeg(sg),
        );
        const netPenalty = faceSeg
          ? faceSeg.isTwoWay
            ? 0
            : 1200
          : 50000;
        const catBonus =
          b.cat === "CENTRAL"
            ? 0
            : b.cat === "COMERCIAL" || b.cat === "MISTA"
              ? 1200
              : 3000;
        const rowPenalty = nearD < 180 ? 0 : 2500;
        return {
          blk: b,
          score:
            Math.hypot(sMid, dMid) +
            nearD * 1.4 +
            catBonus +
            rowPenalty +
            netPenalty,
        };
      })
      .sort((a, b) => a.score - b.score);

    const isClearAccess = (blk, sAccess, dFace, strict = true) => {
      const minD = Math.min(0, dFace);
      const maxD = Math.max(0, dFace);
      const pad = strict ? 58 : 38;

      const sideSign = blk.dMin >= 0 ? 1 : -1;
      const dGate = dFace + sideSign * 26;
      const gateMidS = sAccess;
      const gateMidD = (dFace + dGate) * 0.5;
      if (!this.isPointInsideCityWithMargin(gateMidS, gateMidD, 80)) {
        return false;
      }

      for (const br of branches) {
        if (Math.abs(sAccess - br.mainPos) < br.totalHalfWidth + pad) {
          return false;
        }
      }
      for (const mj of this.expMainJunctions) {
        if (Math.abs(sAccess - mj.mainPos) < mj.halfRoadway + pad + 10) {
          return false;
        }
      }
      for (const es of this.expSegments) {
        const eMinS = Math.min(es.nodeA.s, es.nodeB.s) - 45;
        const eMaxS = Math.max(es.nodeA.s, es.nodeB.s) + 45;
        const eMinD = Math.min(es.nodeA.d, es.nodeB.d) - 45;
        const eMaxD = Math.max(es.nodeA.d, es.nodeB.d) + 45;
        if (
          sAccess >= eMinS &&
          sAccess <= eMaxS &&
          maxD >= eMinD &&
          minD <= eMaxD
        ) {
          return false;
        }
      }
      for (const sg of acceptedSegs) {
        if (sg.axis === "V") {
          if (
            sg.maxV >= minD - 10 &&
            sg.minV <= maxD + 10 &&
            Math.abs(sAccess - sg.fixed) < pad
          ) {
            return false;
          }
        } else {
          if (
            sAccess >= sg.minV - 20 &&
            sAccess <= sg.maxV + 20 &&
            Math.abs(sg.fixed) < 62
          ) {
            return false;
          }
        }
      }

      const hitBlocks = this.blockGrid
        .queryBox(sAccess - 18, sAccess + 18, minD + 2, maxD - 2)
        .filter(
          (o) =>
            o !== blk &&
            o.sMax > sAccess - 18 &&
            o.sMin < sAccess + 18 &&
            o.dMax > minD + 2 &&
            o.dMin < maxD - 2,
        );
      if (strict && hitBlocks.length > 0) return false;

      return true;
    };

    let chosen = null;
    for (const strict of [true, false]) {
      if (chosen) break;
      for (const item of candidates) {
        const blk = item.blk;
        const sideSign = blk.dMin >= 0 ? 1 : -1;
        const dFace = sideSign > 0 ? blk.dMin : blk.dMax;
        const sLo = blk.sMin + 34;
        const sHi = blk.sMax - 34;
        if (sHi <= sLo) continue;

        for (const frac of [0.5, 0.35, 0.65, 0.2, 0.8]) {
          const sAccess = Math.round((sLo + (sHi - sLo) * frac) / 5) * 5;
          if (isClearAccess(blk, sAccess, dFace, strict)) {
            chosen = { blk, sideSign, dFace, sAccess };
            break;
          }
        }
        if (chosen) break;
      }
    }

    if (!chosen) return;

    const { blk, sideSign, dFace, sAccess } = chosen;
    const dGate = dFace + sideSign * 26;

    blk.isBusTerminalLot = true;
    blk.buildings = [];

    const accessAve = registerAvenue(
      "BUS_TERMINAL_ACCESS",
      "TERMINAL_ACCESS",
      [
        { s: sAccess, d: 0 },
        { s: sAccess, d: dGate },
      ],
      false,
    );
    accessAve.label = "Acesso Terminal Rodoviário";

    this.busTerminalSpec = {
      block: blk,
      sideSign,
      sAccess,
      dFace,
      dGate,
      accessAveId: accessAve.id,
    };
  }

  generateBusNetwork() {
    const rng = new SeededRNG(`${this.seedString}::BUS-TRANSIT`);
    this.busRoutes = [];
    this.busFeederRoutes = [];
    this.buswaySegments = new Set();
    this.busTerminal = null;

    const spec = this.busTerminalSpec;
    const gateNode = this.aveNodes.find(
      (n) => n.kind === "BUS_TERMINAL_GATE",
    );
    if (!spec || !gateNode || gateNode.connections.length === 0) return;

    const gateConn = gateNode.connections[0];
    const accessSeg = gateConn.seg;
    const crossNode = gateConn.otherNode;
    const mainNode = this.aveNodes.find(
      (n) =>
        (n.kind === "MAIN_AVE_T" || n.kind === "MAIN_AVE_CROSS") &&
        Math.abs(n.s - spec.sAccess) < 2.0 &&
        Math.abs(n.d) < 2.0,
    );

    for (const s of this.aveSegments) {
      s.isBusway = false;
    }

    const blk = spec.block;
    const sideSign = spec.sideSign;
    const sAccess = spec.sAccess;
    const dGate = spec.dGate;
    const dBack = sideSign > 0 ? blk.dMax : blk.dMin;

    const enterSegDir = accessSeg.nodeB === gateNode ? 1 : -1;
    const exitSegDir = -enterSegDir;
    const latEnter = enterSegDir * (1.0 + CONSTANTS.LANE_WIDTH * 0.5);
    const latExit = exitSegDir * (1.0 + CONSTANTS.LANE_WIDTH * 0.5);

    const pEnterW = {
      x: gateNode.x + accessSeg.nx * latEnter,
      y: gateNode.y + accessSeg.ny * latEnter,
    };
    const entryS = this.mainOrientation === "H" ? pEnterW.x : pEnterW.y;
    const exitS = 2 * sAccess - entryS;
    const entryDirSign = entryS >= sAccess ? 1 : -1;

    const lotPad = 5.0;
    const apronSMin = blk.sMin + lotPad;
    const apronSMax = blk.sMax - lotPad;
    const apronDMin = Math.min(dGate, dBack - sideSign * lotPad);
    const apronDMax = Math.max(dGate, dBack - sideSign * lotPad);

    const buildingDepth = 15.0;
    const bldgSMin = apronSMin + 6;
    const bldgSMax = apronSMax - 6;
    const bldgDOuter = dBack - sideSign * (lotPad + 2);
    const bldgDInner = bldgDOuter - sideSign * buildingDepth;

    const loopNearD = dGate + sideSign * 12.0;
    const loopFarD = bldgDInner - sideSign * 9.0;
    const loopLeftS = apronSMin + 13.0;
    const loopRightS = apronSMax - 13.0;
    const loopMidD = (loopNearD + loopFarD) * 0.5;

    const platHalfD = 3.2;
    const platSMin = loopLeftS + 13;
    const platSMax = loopRightS - 13;

    const loopInS = entryDirSign > 0 ? loopRightS : loopLeftS;
    const loopOutS = entryDirSign > 0 ? loopLeftS : loopRightS;

    const toW = (s, d) =>
      this.mainOrientation === "H" ? { x: s, y: d } : { x: d, y: s };
    const dirW = (ds, dd) =>
      this.mainOrientation === "H" ? { x: ds, y: dd } : { x: dd, y: ds };
    const R = 9.0;
    const tGate = enterSegDir === 1 ? accessSeg.length - 1.0 : 1.0;
    const tExit = exitSegDir === 1 ? 1.0 : accessSeg.length - 1.0;
    const pGateInW = {
      x:
        accessSeg.nodeA.x +
        accessSeg.ux * tGate +
        accessSeg.nx * latEnter,
      y:
        accessSeg.nodeA.y +
        accessSeg.uy * tGate +
        accessSeg.ny * latEnter,
    };
    const pGateOutW = {
      x:
        accessSeg.nodeA.x + accessSeg.ux * tExit + accessSeg.nx * latExit,
      y:
        accessSeg.nodeA.y + accessSeg.uy * tExit + accessSeg.ny * latExit,
    };

    const patioStepSpecs = [
      {
        kind: "LINE",
        p0: pGateInW,
        p1: toW(entryS, loopNearD - sideSign * R),
      },
      {
        kind: "ARC",
        key: "PATIO_1",
        p0: toW(entryS, loopNearD - sideSign * R),
        t0: dirW(0, sideSign),
        p1: toW(entryS + entryDirSign * R, loopNearD),
        t1: dirW(entryDirSign, 0),
      },
      {
        kind: "LINE",
        p0: toW(entryS + entryDirSign * R, loopNearD),
        p1: toW(loopInS - entryDirSign * R, loopNearD),
      },
      {
        kind: "ARC",
        key: "PATIO_2",
        p0: toW(loopInS - entryDirSign * R, loopNearD),
        t0: dirW(entryDirSign, 0),
        p1: toW(loopInS, loopNearD + sideSign * R),
        t1: dirW(0, sideSign),
      },
      {
        kind: "LINE",
        p0: toW(loopInS, loopNearD + sideSign * R),
        p1: toW(loopInS, loopFarD - sideSign * R),
      },
      {
        kind: "ARC",
        key: "PATIO_3",
        p0: toW(loopInS, loopFarD - sideSign * R),
        t0: dirW(0, sideSign),
        p1: toW(loopInS - entryDirSign * R, loopFarD),
        t1: dirW(-entryDirSign, 0),
      },
      {
        kind: "LINE",
        isBayLane: true,
        p0: toW(loopInS - entryDirSign * R, loopFarD),
        p1: toW(loopOutS + entryDirSign * R, loopFarD),
      },
      {
        kind: "ARC",
        key: "PATIO_4",
        p0: toW(loopOutS + entryDirSign * R, loopFarD),
        t0: dirW(-entryDirSign, 0),
        p1: toW(loopOutS, loopFarD - sideSign * R),
        t1: dirW(0, -sideSign),
      },
      {
        kind: "LINE",
        p0: toW(loopOutS, loopFarD - sideSign * R),
        p1: toW(loopOutS, loopNearD + sideSign * R),
      },
      {
        kind: "ARC",
        key: "PATIO_5",
        p0: toW(loopOutS, loopNearD + sideSign * R),
        t0: dirW(0, -sideSign),
        p1: toW(loopOutS + entryDirSign * R, loopNearD),
        t1: dirW(entryDirSign, 0),
      },
      {
        kind: "LINE",
        p0: toW(loopOutS + entryDirSign * R, loopNearD),
        p1: toW(exitS - entryDirSign * R, loopNearD),
      },
      {
        kind: "ARC",
        key: "PATIO_6",
        p0: toW(exitS - entryDirSign * R, loopNearD),
        t0: dirW(entryDirSign, 0),
        p1: toW(exitS, loopNearD - sideSign * R),
        t1: dirW(0, -sideSign),
      },
      {
        kind: "LINE",
        p0: toW(exitS, loopNearD - sideSign * R),
        p1: pGateOutW,
      },
    ];

    this.busTerminal = {
      node: crossNode,
      gateNode,
      mainNode,
      accessSeg,
      enterSegDir,
      exitSegDir,
      lot: blk,
      s: (apronSMin + apronSMax) * 0.5,
      d: (apronDMin + apronDMax) * 0.5,
      sAccess,
      dFace: spec.dFace,
      dGate,
      sideSign,
      entryS,
      exitS,
      apron: {
        sMin: apronSMin,
        sMax: apronSMax,
        dMin: apronDMin,
        dMax: apronDMax,
      },
      building: {
        sMin: bldgSMin,
        sMax: bldgSMax,
        dMin: Math.min(bldgDOuter, bldgDInner),
        dMax: Math.max(bldgDOuter, bldgDInner),
      },
      boardingWalk: {
        sMin: bldgSMin + 4,
        sMax: bldgSMax - 4,
        dMin: Math.min(bldgDInner, bldgDInner - sideSign * 6.5),
        dMax: Math.max(bldgDInner, bldgDInner - sideSign * 6.5),
      },
      platforms: [
        {
          sMin: platSMin,
          sMax: platSMax,
          dMin: loopMidD - platHalfD,
          dMax: loopMidD + platHalfD,
          dCenter: loopMidD,
        },
      ],
      loopBox: {
        sMin: loopLeftS,
        sMax: loopRightS,
        dMin: Math.min(loopNearD, loopFarD),
        dMax: Math.max(loopNearD, loopFarD),
      },
      patioStepSpecs,
      patioSteps: [],
    };

    const nodes = this.aveNodes.filter(
      (n) =>
        n.connections &&
        n.connections.length >= 2 &&
        !n.isDeadEnd &&
        Number.isFinite(n.s) &&
        Number.isFinite(n.d),
    );
    if (nodes.length < 12) return;

    const findBusPath = (start, goal, opts = {}) => {
      const {
        avoidBusways = false,
        usedSet = null,
        softAvoidBusways = false,
        allowTerminalThroat = false,
      } = opts;
      const heap = new MinHeap();
      const dist = new Map([[start, 0]]);
      const prev = new Map();
      const closed = new Set();

      heap.push({
        node: start,
        f: Math.hypot(goal.s - start.s, goal.d - start.d) * 0.9,
      });

      let steps = 0;
      while (heap.length > 0 && steps < 250000) {
        steps++;
        const { node: u } = heap.pop();
        if (u === goal) break;
        if (closed.has(u)) continue;
        closed.add(u);
        const curG = dist.get(u);

        for (const c of u.connections || []) {
          const seg = c.seg;
          if (!seg || seg.length < 10 || !seg.cfg || seg.hasDeadEnd)
            continue;
          if (seg.cfg.oneWay && c.segDirFromNode !== 1) continue;
          if (seg.cfg.isBusOnly && !allowTerminalThroat) continue;
          if (avoidBusways && this.buswaySegments.has(seg)) continue;

          const v = c.otherNode;
          if (closed.has(v)) continue;

          let mult =
            seg.aveRole !== "STREET"
              ? 0.88
              : seg.cfg.oneWay
                ? 1.25
                : 1.08;
          if (usedSet && usedSet.has(seg)) mult *= 2.4;
          if (softAvoidBusways && this.buswaySegments.has(seg)) {
            mult *= 1.25;
          }

          const tentG = curG + seg.length * mult;
          if (tentG < (dist.get(v) ?? Infinity)) {
            dist.set(v, tentG);
            prev.set(v, {
              node: u,
              seg,
              dir: c.segDirFromNode,
            });
            const h =
              (Math.abs(goal.s - v.s) + Math.abs(goal.d - v.d)) * 0.85;
            heap.push({ node: v, f: tentG + h });
          }
        }
      }

      if (!prev.has(goal)) return null;
      const seq = [];
      let cur = goal;
      while (cur !== start) {
        const step = prev.get(cur);
        if (!step) return null;
        seq.push({ seg: step.seg, dir: step.dir });
        cur = step.node;
      }
      seq.reverse();
      return seq;
    };

    const bfsReachable = (startNode, reverseDir) => {
      const vis = new Set([startNode]);
      const q = [startNode];
      for (let qi = 0; qi < q.length; qi++) {
        const u = q[qi];
        for (const c of u.connections || []) {
          const seg = c.seg;
          if (!seg || seg.length < 10 || !seg.cfg || seg.hasDeadEnd)
            continue;
          if (seg.cfg.isBusOnly) continue;
          if (
            seg.cfg.oneWay &&
            c.segDirFromNode !== (reverseDir ? -1 : 1)
          ) {
            continue;
          }
          const v = c.otherNode;
          if (!vis.has(v)) {
            vis.add(v);
            q.push(v);
          }
        }
      }
      return vis;
    };

    const fwdSet = bfsReachable(crossNode, false);
    const bwdSet = bfsReachable(crossNode, true);
    const validNodes = nodes.filter(
      (n) => fwdSet.has(n) && bwdSet.has(n),
    );
    const poolNodes = validNodes.length >= 12 ? validNodes : nodes;

    let maxR = 0;
    for (const n of poolNodes)
      maxR = Math.max(maxR, Math.hypot(n.s - sAccess, n.d));

    const lineCount = 7 + Math.floor(rng.next() * 3);
    const sectors = Array.from({ length: lineCount }, () => []);
    const phaseOffset = rng.range(0, Math.PI * 2);

    for (const n of poolNodes) {
      const r = Math.hypot(n.s - sAccess, n.d);
      if (r < maxR * 0.25) continue;
      let a = Math.atan2(n.d, n.s - sAccess) - phaseOffset;
      a = ((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      const sec = Math.floor((a / (Math.PI * 2)) * lineCount) % lineCount;
      sectors[sec].push(n);
    }

    const pickSectorCandidates = (secIdx, minFrac = 0.42) => {
      const idx = (secIdx + lineCount) % lineCount;
      let pool = sectors[idx].filter(
        (n) => Math.hypot(n.s - sAccess, n.d) >= maxR * minFrac,
      );
      if (pool.length === 0) pool = [...sectors[idx]];
      if (pool.length === 0) {
        pool = [
          ...sectors[(idx + 1) % lineCount],
          ...sectors[(idx - 1 + lineCount) % lineCount],
        ].filter((n) => Math.hypot(n.s - sAccess, n.d) >= maxR * 0.25);
      }
      pool.sort(
        (a, b) =>
          Math.hypot(b.s - sAccess, b.d) - Math.hypot(a.s - sAccess, a.d),
      );
      return pool;
    };

    const linePalette = [
      "#f59e0b",
      "#fb923c",
      "#eab308",
      "#ef4444",
      "#38bdf8",
      "#22d3ee",
      "#a78bfa",
      "#34d399",
      "#f472b6",
    ];

    for (let i = 0; i < lineCount; i++) {
      const candA = pickSectorCandidates(i, 0.48);
      const candB = pickSectorCandidates(
        (i + 1 + (i % 2)) % lineCount,
        0.38,
      );
      if (candA.length === 0) continue;

      let fullSeq = null;
      let chosenA = null;
      let chosenB = null;

      for (let attempt = 0; attempt < 5 && !fullSeq; attempt++) {
        const spanA = Math.max(8, Math.floor(candA.length * 0.35));
        const idxA = Math.min(
          candA.length - 1,
          Math.floor(rng.range(0, spanA)),
        );
        const nodeA = candA[idxA];
        const used = new Set();

        const leg1 =
          findBusPath(crossNode, nodeA, { softAvoidBusways: true }) ||
          findBusPath(crossNode, nodeA, { softAvoidBusways: false });
        if (!leg1) continue;
        for (const s of leg1) used.add(s.seg);

        let nodeB = null;
        let leg2 = null;
        let leg3 = null;
        if (candB.length > 0) {
          const spanB = Math.max(8, Math.floor(candB.length * 0.35));
          const idxB = Math.min(
            candB.length - 1,
            Math.floor(rng.range(0, spanB)),
          );
          const candNodeB = candB[idxB];
          if (
            candNodeB !== nodeA &&
            Math.hypot(candNodeB.s - nodeA.s, candNodeB.d - nodeA.d) > 800
          ) {
            leg2 = findBusPath(nodeA, candNodeB, {
              usedSet: used,
              softAvoidBusways: true,
            });
            if (leg2) {
              for (const s of leg2) used.add(s.seg);
              leg3 = findBusPath(candNodeB, crossNode, {
                usedSet: used,
                softAvoidBusways: true,
              });
              if (leg3) nodeB = candNodeB;
            }
          }
        }

        if (leg2 && leg3 && nodeB) {
          fullSeq = [
            { seg: accessSeg, dir: exitSegDir },
            ...leg1,
            ...leg2,
            ...leg3,
            { seg: accessSeg, dir: enterSegDir },
          ];
          chosenA = nodeA;
          chosenB = nodeB;
        } else {
          const legBack =
            findBusPath(nodeA, crossNode, {
              usedSet: used,
              softAvoidBusways: true,
            }) || findBusPath(nodeA, crossNode, { usedSet: used });
          if (legBack) {
            fullSeq = [
              { seg: accessSeg, dir: exitSegDir },
              ...leg1,
              ...legBack,
              { seg: accessSeg, dir: enterSegDir },
            ];
            chosenA = nodeA;
          }
        }
      }

      if (!fullSeq || fullSeq.length < 6) continue;

      const lineNumber = String(
        (i + 1) * 100 + Math.floor(rng.range(1, 9)),
      );
      const bA = this.bairroAt
        ? this.bairroAt(chosenA.s, chosenA.d)
        : null;
      const bB =
        chosenB && this.bairroAt
          ? this.bairroAt(chosenB.s, chosenB.d)
          : null;
      const lineName = bB
        ? `${lineNumber} • ${bA ? bA.name : "Região"} / ${bB.name}`
        : `${lineNumber} • ${bA ? bA.name : `Setor ${i + 1}`}`;

      const routeSegs = [];
      let totalLength = 0;
      for (const step of fullSeq) {
        totalLength += step.seg.length;
        if (!step.seg.cfg.isBusOnly) {
          step.seg.isBusway = true;
          this.buswaySegments.add(step.seg);
          routeSegs.push(step.seg);
        }
      }

      this.busRoutes.push({
        id: `BUS_${lineNumber}`,
        lineNumber,
        lineName,
        segSequence: fullSeq,
        segments: [...new Set(routeSegs)],
        totalLength,
        color: linePalette[i % linePalette.length],
      });
    }

    const feederCount = 5;
    const commonNodes = nodes.filter((n) =>
      n.connections.some(
        (c) => !c.seg.cfg.isBusOnly && !this.buswaySegments.has(c.seg),
      ),
    );
    for (let i = 0; i < feederCount && commonNodes.length >= 6; i++) {
      const ang1 = phaseOffset + (i / feederCount) * Math.PI * 2;
      const ang2 = ang1 + rng.range(0.7, 1.3);
      const pickNearAng = (ang, radFrac) => {
        const tx = Math.cos(ang) * maxR * radFrac;
        const ty = Math.sin(ang) * maxR * radFrac;
        let best = null;
        let bd = Infinity;
        for (const n of commonNodes) {
          const d = Math.hypot(n.s - tx, n.d - ty);
          if (d < bd) {
            bd = d;
            best = n;
          }
        }
        return best;
      };

      const n1 = pickNearAng(ang1, rng.range(0.35, 0.72));
      const n2 = pickNearAng(ang2, rng.range(0.35, 0.75));
      if (!n1 || !n2 || n1 === n2) continue;

      const usedF = new Set();
      const f1 = findBusPath(n1, n2, { avoidBusways: true });
      if (!f1) continue;
      for (const s of f1) usedF.add(s.seg);
      const f2 = findBusPath(n2, n1, {
        avoidBusways: true,
        usedSet: usedF,
      });
      if (!f2) continue;

      const seq = [...f1, ...f2];
      const totalLength = seq.reduce((acc, s) => acc + s.seg.length, 0);
      if (totalLength < 600) continue;

      const b1 = this.bairroAt ? this.bairroAt(n1.s, n1.d) : null;
      const b2 = this.bairroAt ? this.bairroAt(n2.s, n2.d) : null;
      this.busFeederRoutes.push({
        id: `IB_${i + 1}`,
        lineNumber: `IB-${i + 1}`,
        lineName: `${b1 ? b1.name : "Bairro"} ↔ ${b2 ? b2.name : "Bairro"}`,
        segSequence: seq,
        totalLength,
        isInterbairro: true,
      });
    }

    this.busRouteCount = this.busRoutes.length;
  }

  getSegSideBikeShift(seg, sideSign) {
    if (!seg || !seg.hasBikeway) return 0;
    return seg.bikeSide === sideSign ? CONSTANTS.BIKE_MARGIN_SHIFT : 0;
  }

  getConnSideBikeShift(conn, sideSign) {
    if (!conn || !conn.seg || !conn.seg.hasBikeway) return 0;
    return conn.seg.bikeSide === conn.segDirFromNode * sideSign
      ? CONSTANTS.BIKE_MARGIN_SHIFT
      : 0;
  }

  generateZoneStreetsAndBlocks(acceptedSegs, registerAvenue) {
    const srng = new SeededRNG(`${this.seedString}::STREETS`);
    const HW2 = AVENUE_CONFIGS.STREET_2W.totalHalfWidth;
    const HW1 = AVENUE_CONFIGS.STREET_1W.totalHalfWidth;
    const streetBranches = this.getIntersections();

    this.streetZones = [];
    this.blocks = [];

    const majorGrid = new SpatialGrid2D(700);
    for (const sg of acceptedSegs) {
      if (sg.axis === "H") {
        majorGrid.insertBox(
          sg.minV - 80,
          sg.maxV + 80,
          sg.fixed - 80,
          sg.fixed + 80,
          sg,
        );
      } else {
        majorGrid.insertBox(
          sg.fixed - 80,
          sg.fixed + 80,
          sg.minV - 80,
          sg.maxV + 80,
          sg,
        );
      }
    }

    const hitsMajorRoad = (s0, s1, d0, d1) => {
      const padHighway = 40;
      const padAve = 28;
      if (
        d1 > -(this.mainTotalHalfWidth + padHighway) &&
        d0 < this.mainTotalHalfWidth + padHighway
      )
        return true;

      for (const br of streetBranches) {
        const inSide = br.dir > 0 ? d1 > -30 : d0 < 30;
        if (
          inSide &&
          s1 > br.mainPos - br.totalHalfWidth - padHighway &&
          s0 < br.mainPos + br.totalHalfWidth + padHighway
        ) {
          return true;
        }
      }

      for (const es of this.expSegments) {
        const ew = CONSTANTS.EXP_TOTAL_HALF_WIDTH + padHighway;
        const eMinS = Math.min(es.nodeA.s, es.nodeB.s) - ew;
        const eMaxS = Math.max(es.nodeA.s, es.nodeB.s) + ew;
        const eMinD = Math.min(es.nodeA.d, es.nodeB.d) - ew;
        const eMaxD = Math.max(es.nodeA.d, es.nodeB.d) + ew;
        if (s1 > eMinS && s0 < eMaxS && d1 > eMinD && d0 < eMaxD)
          return true;
      }

      const nearMajors = majorGrid.queryBox(
        s0 - 60,
        s1 + 60,
        d0 - 60,
        d1 + 60,
      );
      for (const sg of nearMajors) {
        const aw = sg.ave.cfg.totalHalfWidth + padAve;
        if (sg.axis === "H") {
          if (
            d1 > sg.fixed - aw &&
            d0 < sg.fixed + aw &&
            s1 > sg.minV - 25 &&
            s0 < sg.maxV + 25
          )
            return true;
        } else {
          if (
            s1 > sg.fixed - aw &&
            s0 < sg.fixed + aw &&
            d1 > sg.minV - 25 &&
            d0 < sg.maxV + 25
          )
            return true;
        }
      }
      return false;
    };

    const buildZoneAxis = (minCoord, maxCoord, areaRange, microScale) => {
      const linMin = Math.sqrt(areaRange[0]);
      const linMax = Math.sqrt(areaRange[1]);
      const coords = [];
      let pos = minCoord + 35;
      let idx = 0;

      while (pos < maxCoord - 35) {
        coords.push({ pos: Math.round(pos), twoWay: idx % 3 === 0 });
        const hwA = idx % 3 === 0 ? HW2 : HW1;
        const hwB = (idx + 1) % 3 === 0 ? HW2 : HW1;

        const span =
          srng.range(135, 195) * srng.range(linMin, linMax) * microScale;
        pos += hwA + hwB + Math.round(span);
        idx++;
      }
      if (coords.length >= 2) coords[coords.length - 1].twoWay = true;
      return coords;
    };

    for (const zone of this.urbanZones) {
      if (zone.cat === "VERDE") continue;

      const zCfg =
        ZONE_CATEGORIES[zone.cat] || ZONE_CATEGORIES.RESIDENCIAL;
      const microCfg =
        SOCIOECONOMIC_ZONES[zone.socioeconomicZone] ||
        SOCIOECONOMIC_ZONES.MEDIA;

      const microScale = Math.max(
        0.88,
        Math.min(1.22, microCfg.buildingHints.avgLotSizeScale * 0.92),
      );

      const sCoords = buildZoneAxis(
        zone.box.sMin,
        zone.box.sMax,
        zCfg.blockAreaRange,
        microScale,
      );
      const dCoords = buildZoneAxis(
        zone.box.dMin,
        zone.box.dMax,
        zCfg.blockAreaRange,
        microScale,
      );

      const nx = sCoords.length - 1;
      const ny = dCoords.length - 1;
      if (nx < 1 || ny < 1) continue;

      const active = Array.from({ length: nx }, () => new Uint8Array(ny));
      const zoneMargin = 10;

      for (let i = 0; i < nx; i++) {
        const s0 = sCoords[i].pos;
        const s1 = sCoords[i + 1].pos;
        const sm = (s0 + s1) * 0.5;
        for (let j = 0; j < ny; j++) {
          const d0 = dCoords[j].pos;
          const d1 = dCoords[j + 1].pos;
          const dm = (d0 + d1) * 0.5;

          if (
            !GeoUtils.isPointInsideSDPolyWithMargin(
              sm,
              dm,
              zone.poly,
              zoneMargin,
            ) ||
            !GeoUtils.isPointInSDPoly(s0 + 18, d0 + 18, zone.poly) ||
            !GeoUtils.isPointInSDPoly(s1 - 18, d0 + 18, zone.poly) ||
            !GeoUtils.isPointInSDPoly(s0 + 18, d1 - 18, zone.poly) ||
            !GeoUtils.isPointInSDPoly(s1 - 18, d1 - 18, zone.poly)
          ) {
            continue;
          }

          if (!this.isPointInsideCityWithMargin(sm, dm, 220)) continue;
          if (hitsMajorRoad(s0, s1, d0, d1)) continue;

          active[i][j] = 1;
        }
      }

      const emitStreetRun = (
        axis,
        fixedPos,
        startPos,
        endPos,
        isTwoWay,
        idxForDir,
      ) => {
        const fwd = isTwoWay || idxForDir % 2 === 0;
        const p0 =
          axis === "H"
            ? { s: startPos, d: fixedPos }
            : { s: fixedPos, d: startPos };
        const p1 =
          axis === "H"
            ? { s: endPos, d: fixedPos }
            : { s: fixedPos, d: endPos };
        const key = isTwoWay ? "STREET_2W" : "STREET_1W";
        const ave = registerAvenue(
          "STREET",
          key,
          fwd ? [p0, p1] : [p1, p0],
          false,
        );
        ave.label = `Rua ${ave.id.slice(4)}`;
        ave.zoneId = zone.id;
      };

      for (let j = 0; j <= ny; j++) {
        let i = 0;
        while (i < nx) {
          const above = j > 0 ? active[i][j - 1] : 0;
          const below = j < ny ? active[i][j] : 0;
          if (!above && !below) {
            i++;
            continue;
          }

          const isBoundary = above !== below;
          const wantTwoWay = isBoundary || dCoords[j].twoWay;
          const runStart = i;
          while (i < nx) {
            const a2 = j > 0 ? active[i][j - 1] : 0;
            const b2 = j < ny ? active[i][j] : 0;
            if (!a2 && !b2) break;
            if ((a2 !== b2) !== isBoundary) break;
            i++;
          }
          emitStreetRun(
            "H",
            dCoords[j].pos,
            sCoords[runStart].pos,
            sCoords[i].pos,
            wantTwoWay,
            j,
          );
        }
      }

      for (let i = 0; i <= nx; i++) {
        let j = 0;
        while (j < ny) {
          const left = i > 0 ? active[i - 1][j] : 0;
          const right = i < nx ? active[i][j] : 0;
          if (!left && !right) {
            j++;
            continue;
          }
          const isBoundary = left !== right;
          const wantTwoWay = isBoundary || sCoords[i].twoWay;
          const runStart = j;
          while (j < ny) {
            const l2 = i > 0 ? active[i - 1][j] : 0;
            const r2 = i < nx ? active[i][j] : 0;
            if (!l2 && !r2) break;
            if ((l2 !== r2) !== isBoundary) break;
            j++;
          }
          emitStreetRun(
            "V",
            sCoords[i].pos,
            dCoords[runStart].pos,
            dCoords[j].pos,
            wantTwoWay,
            i,
          );
        }
      }

      for (let i = 0; i < nx; i++) {
        for (let j = 0; j < ny; j++) {
          if (!active[i][j]) continue;

          const aboveEdgeTwoWay =
            j === 0 || !active[i][j - 1] || dCoords[j].twoWay;
          const belowEdgeTwoWay =
            j === ny - 1 || !active[i][j + 1] || dCoords[j + 1].twoWay;
          const leftEdgeTwoWay =
            i === 0 || !active[i - 1][j] || sCoords[i].twoWay;
          const rightEdgeTwoWay =
            i === nx - 1 || !active[i + 1][j] || sCoords[i + 1].twoWay;

          const hwL = leftEdgeTwoWay ? HW2 : HW1;
          const hwR = rightEdgeTwoWay ? HW2 : HW1;
          const hwT = aboveEdgeTwoWay ? HW2 : HW1;
          const hwB = belowEdgeTwoWay ? HW2 : HW1;

          const s0 = sCoords[i].pos + hwL;
          const s1 = sCoords[i + 1].pos - hwR;
          const d0 = dCoords[j].pos + hwT;
          const d1 = dCoords[j + 1].pos - hwB;
          if (s1 - s0 < 40 || d1 - d0 < 40) continue;

          const centerS = (s0 + s1) * 0.5;
          const centerD = (d0 + d1) * 0.5;
          const bairro = this.bairroAt(centerS, centerD);
          const micro = this.evaluateSocioeconomicZoneAt(
            centerS,
            centerD,
            zone.cat,
            bairro,
          );
          const hints = SOCIOECONOMIC_ZONES[micro.key].buildingHints;

          const blk = {
            sMin: s0,
            sMax: s1,
            dMin: d0,
            dMax: d1,
            cat: zone.cat,
            zoneId: zone.id,
            bairroId: bairro ? bairro.id : -1,
            socioeconomicZone: micro.key,
            socioScore: micro.score,
            buildings: [],
          };

          const pad = 8;
          const innerW = s1 - s0 - pad * 2;
          const innerH = d1 - d0 - pad * 2;
          if (innerW > 20 && innerH > 20) {
            const lotStep = Math.max(40, 58 * hints.avgLotSizeScale);
            const cols =
              zone.cat === "INDUSTRIAL" || zone.cat === "INSTITUCIONAL"
                ? 2
                : Math.max(2, Math.floor(innerW / lotStep));
            const rows =
              zone.cat === "INDUSTRIAL" || zone.cat === "INSTITUCIONAL"
                ? 2
                : Math.max(2, Math.floor(innerH / lotStep));
            const cellW = innerW / cols;
            const cellH = innerH / rows;
            for (let cx = 0; cx < cols; cx++) {
              for (let cy = 0; cy < rows; cy++) {
                if (srng.next() > hints.lotOccupancy) continue;
                const m =
                  zone.cat === "COMERCIAL"
                    ? 0.14
                    : zone.cat === "INDUSTRIAL"
                      ? 0.16
                      : 0.22;
                blk.buildings.push({
                  s: s0 + pad + cx * cellW + cellW * m,
                  d: d0 + pad + cy * cellH + cellH * m,
                  w: cellW * (1 - m * 2),
                  h: cellH * (1 - m * 2),
                });
              }
            }
          }

          this.blocks.push(blk);
          this.blockGrid.insertBox(s0, s1, d0, d1, blk);
        }
      }
    }
  }

  connectStreetsToNeighborsAndAvenues(acceptedSegs, registerAvenue) {
    const allSegGrid = new SpatialGrid2D(600);
    const indexSeg = (sg) => {
      const pad = 45;
      if (sg.axis === "H") {
        allSegGrid.insertBox(
          sg.minV - pad,
          sg.maxV + pad,
          sg.fixed - pad,
          sg.fixed + pad,
          sg,
        );
      } else {
        allSegGrid.insertBox(
          sg.fixed - pad,
          sg.fixed + pad,
          sg.minV - pad,
          sg.maxV + pad,
          sg,
        );
      }
    };
    for (const sg of acceptedSegs) indexSeg(sg);

    const branches = this.getIntersections();
    const staticTargets = [
      {
        axis: "H",
        fixed: 0,
        minV: -60000,
        maxV: 60000,
        halfW: this.mainTotalHalfWidth,
        kind: "HIGHWAY",
      },
    ];
    for (const br of branches) {
      staticTargets.push({
        axis: "V",
        fixed: br.mainPos,
        minV: br.dir > 0 ? 0 : -60000,
        maxV: br.dir > 0 ? 60000 : 0,
        halfW: br.totalHalfWidth,
        kind: "HIGHWAY",
      });
    }
    for (const es of this.expSegments) {
      staticTargets.push({
        axis: es.isHorizLocal ? "H" : "V",
        fixed: es.isHorizLocal ? es.nodeA.d : es.nodeA.s,
        minV: es.isHorizLocal
          ? Math.min(es.nodeA.s, es.nodeB.s)
          : Math.min(es.nodeA.d, es.nodeB.d),
        maxV: es.isHorizLocal
          ? Math.max(es.nodeA.s, es.nodeB.s)
          : Math.max(es.nodeA.d, es.nodeB.d),
        halfW: CONSTANTS.EXP_TOTAL_HALF_WIDTH,
        kind: "EXP",
      });
    }

    const hasSameAxisContinuation = (sg, side) => {
      const coord0 = side < 0 ? sg.minV : sg.maxV;
      const s = sg.axis === "H" ? coord0 : sg.fixed;
      const d = sg.axis === "V" ? coord0 : sg.fixed;

      const cands = allSegGrid.queryBox(s - 4, s + 4, d - 4, d + 4);
      for (const o of cands) {
        if (o === sg || o.axis !== sg.axis) continue;
        if (Math.abs(o.fixed - sg.fixed) > 2.5) continue;
        if (side < 0 && o.minV < coord0 - 3 && o.maxV >= coord0 - 2.5)
          return true;
        if (side > 0 && o.maxV > coord0 + 3 && o.minV <= coord0 + 2.5)
          return true;
      }

      for (const st of staticTargets) {
        if (st.axis === sg.axis) continue;
        if (
          Math.abs(coord0 - st.fixed) <= 2.5 &&
          sg.fixed >= st.minV - 2.5 &&
          sg.fixed <= st.maxV + 2.5
        ) {
          return true;
        }
      }
      return false;
    };

    const hasParallelOverlap = (axis, fixed, minV, maxV, hw, skipSg) => {
      const qb =
        axis === "H"
          ? [minV - 22, maxV + 22, fixed - hw - 32, fixed + hw + 32]
          : [fixed - hw - 32, fixed + hw + 32, minV - 22, maxV + 22];
      const cands = allSegGrid.queryBox(...qb);

      for (const o of cands) {
        if (o === skipSg) continue;
        const oHw = o.ave.cfg.totalHalfWidth;
        if (o.axis === axis) {
          if (
            maxV >= o.minV - 8 &&
            minV <= o.maxV + 8 &&
            Math.abs(fixed - o.fixed) < hw + oHw + 8
          ) {
            return true;
          }
        } else {
          if (o.fixed > minV + 2.0 && o.fixed < maxV - 2.0) {
            const gapTip =
              fixed < o.minV
                ? o.minV - fixed
                : fixed > o.maxV
                  ? fixed - o.maxV
                  : 0;
            if (gapTip > 0 && gapTip < hw + oHw + 8) return true;
          }
        }
      }

      for (const st of staticTargets) {
        if (st.axis !== axis) continue;
        if (
          maxV >= st.minV - 8 &&
          minV <= st.maxV + 8 &&
          Math.abs(fixed - st.fixed) < hw + st.halfW + 12
        ) {
          return true;
        }
      }
      return false;
    };

    const hasTargetNodeConflict = (
      target,
      hitCoord,
      incomingHw,
      minGapOverride = null,
    ) => {
      const isStatic = !target.ave;
      const targetHw = isStatic
        ? target.halfW
        : target.ave.cfg.totalHalfWidth;
      const isMajor =
        isStatic || (target.ave && target.ave.role !== "STREET");
      const minGap =
        minGapOverride !== null
          ? minGapOverride
          : isMajor
            ? incomingHw + targetHw + 36
            : incomingHw + targetHw + 24;

      if (!isStatic) {
        if (
          (Math.abs(hitCoord - target.minV) > 1.2 &&
            Math.abs(hitCoord - target.minV) < minGap) ||
          (Math.abs(hitCoord - target.maxV) > 1.2 &&
            Math.abs(hitCoord - target.maxV) < minGap)
        ) {
          return true;
        }
      } else if (target.kind === "EXP") {
        const hitS = target.axis === "H" ? hitCoord : target.fixed;
        const hitD = target.axis === "V" ? hitCoord : target.fixed;
        for (const en of this.expNodes) {
          if (Math.hypot(en.s - hitS, en.d - hitD) < 58) return true;
        }
      } else if (target.kind === "HIGHWAY" && target.axis === "H") {
        for (const mj of this.getMainRoadJunctions()) {
          if (Math.abs(mj.mainPos - hitCoord) < mj.halfRoadway + 45)
            return true;
        }
      }

      const qb =
        target.axis === "H"
          ? [
              hitCoord - minGap,
              hitCoord + minGap,
              target.fixed - 5,
              target.fixed + 5,
            ]
          : [
              target.fixed - 5,
              target.fixed + 5,
              hitCoord - minGap,
              hitCoord + minGap,
            ];
      const perpCands = allSegGrid.queryBox(...qb);
      for (const p of perpCands) {
        if (p.axis === target.axis) continue;
        if (
          target.fixed >= p.minV - 2 &&
          target.fixed <= p.maxV + 2 &&
          Math.abs(p.fixed - hitCoord) > 1.2 &&
          Math.abs(p.fixed - hitCoord) < minGap
        ) {
          return true;
        }
      }
      return false;
    };

    const blocksAlong = (axis, fixed, minV, maxV, hw) => {
      const m = hw + 2.5;
      const s0 = axis === "H" ? minV : fixed - m;
      const s1 = axis === "H" ? maxV : fixed + m;
      const d0 = axis === "H" ? fixed - m : minV;
      const d1 = axis === "H" ? fixed + m : maxV;
      return this.blockGrid
        .queryBox(s0, s1, d0, d1)
        .filter(
          (b) => b.sMax > s0 && b.sMin < s1 && b.dMax > d0 && b.dMin < d1,
        );
    };

    const crossesDeepGreenZone = (axis, fixed, spanMin, spanMax) => {
      if (spanMax - spanMin <= 140) return false;
      let greenHits = 0;
      for (const frac of [0.25, 0.5, 0.75]) {
        const v = spanMin + (spanMax - spanMin) * frac;
        const s = axis === "H" ? v : fixed;
        const d = axis === "V" ? v : fixed;
        const z = this.zoneAt ? this.zoneAt(s, d) : null;
        if (z && z.cat === "VERDE") greenHits++;
      }
      return greenHits >= 2;
    };

    const bridgeGrid = new SpatialGrid2D(400);
    const hasNearbyBridge = (
      axis,
      side,
      hitS,
      hitD,
      sameSideGap,
      anySideCheck = false,
    ) => {
      const near = bridgeGrid.queryBox(
        hitS - sameSideGap,
        hitS + sameSideGap,
        hitD - sameSideGap,
        hitD + sameSideGap,
      );
      for (const br of near) {
        if (br.axis !== axis) continue;
        if (!anySideCheck && br.side !== side) continue;
        const perpDist =
          axis === "H" ? Math.abs(br.d - hitD) : Math.abs(br.s - hitS);
        const alongDist =
          axis === "H" ? Math.abs(br.s - hitS) : Math.abs(br.d - hitD);
        if (perpDist < sameSideGap && alongDist < 240) return true;
      }
      return false;
    };

    const carveSet = new Set();
    const streetSegs = acceptedSegs.filter(
      (sg) => sg.ave.role === "STREET",
    );

    const candidates = [];
    for (const sg of streetSegs) {
      const len = sg.maxV - sg.minV;
      for (const side of [-1, 1]) {
        candidates.push({ sg, side, len, twoWay: sg.isTwoWay ? 1 : 0 });
      }
    }
    candidates.sort(
      (a, b) =>
        b.twoWay - a.twoWay ||
        b.len - a.len ||
        a.sg.fixed - b.sg.fixed ||
        a.side - b.side,
    );

    const runConnectionPass = (
      sameSideAveGap,
      sameSideStreetGap,
      minNodeGapOverride,
      maxCarveBlocks,
    ) => {
      const hwBridge = AVENUE_CONFIGS.STREET_2W.totalHalfWidth;

      for (const item of candidates) {
        const { sg, side } = item;
        if (hasSameAxisContinuation(sg, side)) continue;

        const coord0 = side < 0 ? sg.minV : sg.maxV;
        const startS = sg.axis === "H" ? coord0 : sg.fixed;
        const startD = sg.axis === "V" ? coord0 : sg.fixed;

        const maxRay = 480;
        const minRay = 4;
        const reachLo = side < 0 ? coord0 - maxRay : coord0 + minRay;
        const reachHi = side < 0 ? coord0 - minRay : coord0 + maxRay;
        const qb =
          sg.axis === "H"
            ? [reachLo, reachHi, sg.fixed - 24, sg.fixed + 24]
            : [sg.fixed - 24, sg.fixed + 24, reachLo, reachHi];

        const nearSegs = allSegGrid.queryBox(...qb);
        let bestHit = null;

        for (const o of nearSegs) {
          if (o === sg) continue;
          if (o.axis !== sg.axis) {
            const dist = (o.fixed - coord0) * side;
            if (dist < minRay || dist > maxRay) continue;
            if (sg.fixed < o.minV - 1.2 || sg.fixed > o.maxV + 1.2)
              continue;
            if (
              hasTargetNodeConflict(
                o,
                sg.fixed,
                hwBridge,
                minNodeGapOverride,
              )
            )
              continue;
            const kind = o.ave.role === "STREET" ? "STREET" : "AVENUE";
            if (!bestHit || dist < bestHit.dist) {
              bestHit = { dist, hitCoord: o.fixed, kind, target: o };
            }
          } else {
            if (Math.abs(o.fixed - sg.fixed) > 1.2) continue;
            const oCoord = side < 0 ? o.maxV : o.minV;
            const dist = (oCoord - coord0) * side;
            if (dist < minRay || dist > maxRay) continue;
            if (!bestHit || dist < bestHit.dist) {
              bestHit = {
                dist,
                hitCoord: oCoord,
                kind: "COLLINEAR",
                target: o,
              };
            }
          }
        }

        for (const st of staticTargets) {
          if (st.axis === sg.axis) continue;
          const dist = (st.fixed - coord0) * side;
          if (dist < minRay || dist > maxRay) continue;
          if (sg.fixed < st.minV - 1 || sg.fixed > st.maxV + 1) continue;
          if (
            hasTargetNodeConflict(
              st,
              sg.fixed,
              hwBridge,
              minNodeGapOverride,
            )
          )
            continue;
          if (!bestHit || dist < bestHit.dist) {
            bestHit = {
              dist,
              hitCoord: st.fixed,
              kind: st.kind,
              target: st,
            };
          }
        }

        if (!bestHit) continue;

        const spanMin = Math.min(coord0, bestHit.hitCoord);
        const spanMax = Math.max(coord0, bestHit.hitCoord);
        const hitS = sg.axis === "H" ? bestHit.hitCoord : sg.fixed;
        const hitD = sg.axis === "V" ? bestHit.hitCoord : sg.fixed;
        const midS =
          sg.axis === "H" ? (spanMin + spanMax) * 0.5 : sg.fixed;
        const midD =
          sg.axis === "V" ? (spanMin + spanMax) * 0.5 : sg.fixed;

        if (!this.isPointInsideCityWithMargin(midS, midD, 80)) continue;
        if (crossesDeepGreenZone(sg.axis, sg.fixed, spanMin, spanMax))
          continue;

        const isMajorTarget =
          bestHit.kind !== "STREET" && bestHit.kind !== "COLLINEAR";
        const gapLimit = isMajorTarget
          ? sameSideAveGap
          : sameSideStreetGap;
        if (hasNearbyBridge(sg.axis, side, hitS, hitD, gapLimit, false))
          continue;

        if (
          hasParallelOverlap(
            sg.axis,
            sg.fixed,
            spanMin,
            spanMax,
            hwBridge,
            sg,
          )
        ) {
          continue;
        }

        const hitBlocks = blocksAlong(
          sg.axis,
          sg.fixed,
          spanMin,
          spanMax,
          hwBridge,
        );
        if (hitBlocks.length > maxCarveBlocks) continue;
        for (const b of hitBlocks) carveSet.add(b);

        const pA = { s: startS, d: startD };
        const pB = { s: hitS, d: hitD };
        const bridgeAve = registerAvenue(
          "STREET",
          "STREET_2W",
          [pA, pB],
          false,
        );
        bridgeAve.label = `Rua ${bridgeAve.id.slice(4)} (conexão)`;
        const newSeg = acceptedSegs[acceptedSegs.length - 1];
        indexSeg(newSeg);

        const brEntry = {
          axis: sg.axis,
          side,
          s: hitS,
          d: hitD,
        };
        bridgeGrid.insertPoint(hitS, hitD, brEntry);
      }
    };

    runConnectionPass(240, 260, null, 0);

    runConnectionPass(340, 340, 44, 1);

    if (carveSet.size > 0) {
      this.blocks = this.blocks.filter((b) => !carveSet.has(b));
      this.blockGrid = new SpatialGrid2D(600);
      for (const b of this.blocks) {
        this.blockGrid.insertBox(b.sMin, b.sMax, b.dMin, b.dMax, b);
      }
    }
  }

  ensureStreetConnectivity(acceptedSegs, registerAvenue) {
    const HW = AVENUE_CONFIGS.STREET_2W.totalHalfWidth;
    const parent = [0];
    const find = (x) => {
      while (parent[x] !== x) {
        parent[x] = parent[parent[x]];
        x = parent[x];
      }
      return x;
    };
    const union = (a, b) => {
      a = find(a);
      b = find(b);
      if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
    };
    const branches = this.getIntersections();
    const gH = new SpatialGrid2D(600);
    const gV = new SpatialGrid2D(600);
    const addSeg = (sg) => {
      sg._ci = parent.length;
      parent.push(sg._ci);
      const H = sg.axis === "H";
      const [x0, x1, y0, y1] = H
        ? [sg.minV - 2, sg.maxV + 2, sg.fixed - 2, sg.fixed + 2]
        : [sg.fixed - 2, sg.fixed + 2, sg.minV - 2, sg.maxV + 2];
      for (const o of (H ? gV : gH).queryBox(x0, x1, y0, y1)) {
        if (o.axis === sg.axis) continue;
        if (
          o.fixed >= sg.minV - 1 &&
          o.fixed <= sg.maxV + 1 &&
          sg.fixed >= o.minV - 1 &&
          sg.fixed <= o.maxV + 1
        )
          union(sg._ci, o._ci);
      }
      for (const o of (H ? gH : gV).queryBox(x0, x1, y0, y1)) {
        if (o.axis !== sg.axis) continue;
        if (
          o.fixed >= sg.minV - 1 &&
          o.fixed <= sg.maxV + 1 &&
          sg.fixed >= o.minV - 1 &&
          sg.fixed <= o.maxV + 1
        )
          union(sg._ci, o._ci);
      }

      if (!H && sg.minV <= 1 && sg.maxV >= -1) union(sg._ci, 0);
      if (H) {
        for (const br of branches)
          if (
            sg.fixed * br.dir > 10 &&
            br.mainPos >= sg.minV - 1 &&
            br.mainPos <= sg.maxV + 1
          )
            union(sg._ci, 0);
      }
      for (const e of this.expSegments) {
        if (H && !e.isHorizLocal) {
          const lo = Math.min(e.nodeA.d, e.nodeB.d),
            hi = Math.max(e.nodeA.d, e.nodeB.d);
          if (
            sg.fixed >= lo - 1 &&
            sg.fixed <= hi + 1 &&
            e.nodeA.s >= sg.minV - 1 &&
            e.nodeA.s <= sg.maxV + 1
          )
            union(sg._ci, 0);
        } else if (!H && e.isHorizLocal) {
          const lo = Math.min(e.nodeA.s, e.nodeB.s),
            hi = Math.max(e.nodeA.s, e.nodeB.s);
          if (
            sg.fixed >= lo - 1 &&
            sg.fixed <= hi + 1 &&
            e.nodeA.d >= sg.minV - 1 &&
            e.nodeA.d <= sg.maxV + 1
          )
            union(sg._ci, 0);
        }
      }
      (H ? gH : gV).insertBox(x0, x1, y0, y1, sg);
    };
    for (const sg of acceptedSegs) addSeg(sg);

    const groups = () => {
      const m = new Map();
      for (const sg of acceptedSegs) {
        const r = find(sg._ci);
        if (!m.has(r)) m.set(r, []);
        m.get(r).push(sg);
      }
      return m;
    };
    let grp = groups();
    if (!grp.has(find(0))) {
      let best = null;
      for (const [r, l] of grp)
        if (!best || l.length > best.l.length) best = { r, l };
      if (best) union(0, best.r);
      grp = groups();
    }
    const mainRep = find(0);
    const gMain = new SpatialGrid2D(600);
    const addMain = (sg) => {
      const H = sg.axis === "H";
      if (H)
        gMain.insertBox(
          sg.minV - 2,
          sg.maxV + 2,
          sg.fixed - 2,
          sg.fixed + 2,
          sg,
        );
      else
        gMain.insertBox(
          sg.fixed - 2,
          sg.fixed + 2,
          sg.minV - 2,
          sg.maxV + 2,
          sg,
        );
    };
    for (const sg of grp.get(mainRep) || []) addMain(sg);

    const comps = [...grp.entries()]
      .filter(([r]) => r !== mainRep)
      .map(([, l]) => l)
      .sort((a, b) => b.length - a.length || a[0]._ci - b[0]._ci);

    const gExp = new SpatialGrid2D(600);
    for (const e of this.expSegments) {
      let t = null;
      if (e.isHorizLocal)
        t = {
          axis: "H",
          fixed: e.nodeA.d,
          minV: Math.min(e.nodeA.s, e.nodeB.s),
          maxV: Math.max(e.nodeA.s, e.nodeB.s),
        };
      else if (Math.abs(e.nodeA.s - e.nodeB.s) < 1)
        t = {
          axis: "V",
          fixed: e.nodeA.s,
          minV: Math.min(e.nodeA.d, e.nodeB.d),
          maxV: Math.max(e.nodeA.d, e.nodeB.d),
        };
      if (!t) continue;
      t.exp = e;
      if (t.axis === "H")
        gExp.insertBox(
          t.minV - 2,
          t.maxV + 2,
          t.fixed - 2,
          t.fixed + 2,
          t,
        );
      else
        gExp.insertBox(
          t.fixed - 2,
          t.fixed + 2,
          t.minV - 2,
          t.maxV + 2,
          t,
        );
    }
    const cast = (x, y, ds, dd, maxLen) => {
      const x1 = x + ds * maxLen,
        y1 = y + dd * maxLen;
      let best = null;
      const qb = [
        Math.min(x, x1) - 2,
        Math.max(x, x1) + 2,
        Math.min(y, y1) - 2,
        Math.max(y, y1) + 2,
      ];
      for (const T of [
        ...gMain.queryBox(...qb),
        ...gExp.queryBox(...qb),
      ]) {
        let t;
        if (ds !== 0) {
          if (T.axis !== "V") continue;
          t = (T.fixed - x) * ds;
          if (y < T.minV - 1 || y > T.maxV + 1) continue;
        } else {
          if (T.axis !== "H") continue;
          t = (T.fixed - y) * dd;
          if (x < T.minV - 1 || x > T.maxV + 1) continue;
        }
        if (t <= 2 || t > maxLen) continue;
        if (!best || t < best.t) best = { t, T };
      }
      return best;
    };
    const hitsRoot = (xa, ya, xb, yb, skip) => {
      const sMn = Math.min(xa, xb),
        sMx = Math.max(xa, xb),
        dMn = Math.min(ya, yb),
        dMx = Math.max(ya, yb);
      const mw = this.mainTotalHalfWidth + 4;
      if (dMx > -mw && dMn < mw) return true;
      for (const br of branches) {
        const inSide = br.dir > 0 ? dMx > -30 : dMn < 30;
        if (
          inSide &&
          sMx > br.mainPos - br.totalHalfWidth - 4 &&
          sMn < br.mainPos + br.totalHalfWidth + 4
        )
          return true;
      }
      const ew = CONSTANTS.EXP_TOTAL_HALF_WIDTH + 4;
      for (const e of this.expSegments) {
        if (e === skip) continue;
        if (
          sMx > Math.min(e.nodeA.s, e.nodeB.s) - ew &&
          sMn < Math.max(e.nodeA.s, e.nodeB.s) + ew &&
          dMx > Math.min(e.nodeA.d, e.nodeB.d) - ew &&
          dMn < Math.max(e.nodeA.d, e.nodeB.d) + ew
        )
          return true;
      }
      return false;
    };
    const blocksOnPath = (x, y, ds, dd, t) => {
      const m = HW + 4;
      const sa = ds ? Math.min(x, x + ds * t) : x - m,
        sb = ds ? Math.max(x, x + ds * t) : x + m;
      const da = dd ? Math.min(y, y + dd * t) : y - m,
        db = dd ? Math.max(y, y + dd * t) : y + m;
      return this.blockGrid
        .queryBox(sa, sb, da, db)
        .filter(
          (b) => b.sMax > sa && b.sMin < sb && b.dMax > da && b.dMin < db,
        );
    };

    const report = {
      isolatedComponents: comps.length,
      bridged: 0,
      unresolved: 0,
      carvedBlocks: 0,
    };
    const carve = new Set();
    for (const comp of comps) {
      const stride = Math.max(1, Math.ceil(comp.length / 120));
      const pick = new Set();
      comp.forEach((sg, i) => {
        if (i % stride === 0) pick.add(sg);
      });
      for (const ax of ["H", "V"]) {
        const l = comp.filter((q) => q.axis === ax);
        if (!l.length) continue;
        pick.add(l.reduce((a, b) => (b.fixed < a.fixed ? b : a)));
        pick.add(l.reduce((a, b) => (b.fixed > a.fixed ? b : a)));
      }
      let best = null;
      for (const maxLen of [1800, 6000]) {
        for (const sg of pick) {
          const H = sg.axis === "H";
          const span = sg.maxV - sg.minV;
          const ts = [sg.minV, sg.maxV];
          for (let k = 1; k <= 3; k++)
            ts.push(Math.round(sg.minV + (span * k) / 4));
          for (const v of ts) {
            const rays = H
              ? [
                  [v, sg.fixed, 0, 1],
                  [v, sg.fixed, 0, -1],
                ]
              : [
                  [sg.fixed, v, 1, 0],
                  [sg.fixed, v, -1, 0],
                ];
            if (v === sg.minV)
              rays.push(H ? [v, sg.fixed, -1, 0] : [sg.fixed, v, 0, -1]);
            if (v === sg.maxV)
              rays.push(H ? [v, sg.fixed, 1, 0] : [sg.fixed, v, 0, 1]);
            for (const [x, y, ds, dd] of rays) {
              const hit = cast(x, y, ds, dd, maxLen);
              if (!hit) continue;
              const ex = ds ? hit.T.fixed : x,
                ey = dd ? hit.T.fixed : y;
              if (hitsRoot(x, y, ex, ey, hit.T.exp)) continue;
              if (
                !this.isPointInsideCityWithMargin(
                  (x + ex) / 2,
                  (y + ey) / 2,
                  0,
                )
              )
                continue;
              const bl = blocksOnPath(x, y, ds, dd, hit.t);
              const score = hit.t + 600 * bl.length;
              if (!best || score < best.score)
                best = { score, x, y, ex, ey, bl, T: hit.T };
            }
          }
        }
        if (best) break;
      }
      if (!best) {
        report.unresolved++;
        continue;
      }
      for (const b of best.bl) carve.add(b);
      const ave = registerAvenue(
        "STREET",
        "STREET_2W",
        [
          { s: best.x, d: best.y },
          { s: best.ex, d: best.ey },
        ],
        false,
      );
      ave.label = `Rua ${ave.id.slice(4)} (ligação)`;
      ave.isConnector = true;
      const cs = acceptedSegs[acceptedSegs.length - 1];
      addSeg(cs);
      union(cs._ci, best.T._ci);
      union(cs._ci, comp[0]._ci);
      for (const sg of comp) addMain(sg);
      addMain(cs);
      report.bridged++;
    }
    if (carve.size) {
      this.blocks = this.blocks.filter((b) => !carve.has(b));
      for (const z of this.streetZones || [])
        if (z.lots) z.lots = z.lots.filter((b) => !carve.has(b));
      this.blockGrid = new SpatialGrid2D(600);
      for (const b of this.blocks)
        this.blockGrid.insertBox(b.sMin, b.sMax, b.dMin, b.dMax, b);
      report.carvedBlocks = carve.size;
    }
    this.connectivityReport = report;
    if (report.isolatedComponents)
      console.info("[Conectividade]", report);
  }

  getOrCreateAveNode(s, d) {
    const candidates = this.aveNodeGrid.queryBox(
      s - 2,
      s + 2,
      d - 2,
      d + 2,
    );
    for (const n of candidates) {
      if (Math.hypot(n.s - s, n.d - d) < 1.2) return n;
    }
    const w =
      this.mainOrientation === "H" ? { x: s, y: d } : { x: d, y: s };
    const node = {
      id: `AN_${this.aveNodes.length + 1}`,
      s,
      d,
      x: w.x,
      y: w.y,
      kind: "AVE_T",
      cornerR: CONSTANTS.AVE_CORNER_RADIUS,
      connections: [],
      crosswalks: [],
    };
    this.aveNodes.push(node);
    this.aveNodeGrid.insertPoint(s, d, node);
    return node;
  }

  createAveSegment(nodeA, nodeB, aveObj) {
    const ds = nodeB.s - nodeA.s;
    const dd = nodeB.d - nodeA.d;
    const length = Math.hypot(ds, dd);
    if (length < 8) return;

    const isHoriz = Math.abs(ds) >= Math.abs(dd);
    const us = isHoriz ? (ds >= 0 ? 1 : -1) : 0;
    const ud = isHoriz ? 0 : dd >= 0 ? 1 : -1;
    const isH = this.mainOrientation === "H";
    const ux = isH ? us : ud;
    const uy = isH ? ud : us;

    const seg = {
      id: `AS_${this.aveSegments.length + 1}`,
      index: this.aveSegments.length,
      aveId: aveObj.id,
      aveRole: aveObj.role,
      cfg: aveObj.cfg,
      oneWayDir: aveObj.oneWayDir,
      nodeA,
      nodeB,
      length,
      us,
      ud,
      ux,
      uy,
      nx: -uy,
      ny: ux,
      isHorizLocal: isHoriz,
      trimA: 0,
      trimB: 0,
      geoTrimA: 0,
      geoTrimB: 0,
    };

    this.aveSegments.push(seg);
    const pad = seg.cfg.totalHalfWidth + 15;
    this.aveSegGrid.insertBox(
      Math.min(nodeA.s, nodeB.s) - pad,
      Math.max(nodeA.s, nodeB.s) + pad,
      Math.min(nodeA.d, nodeB.d) - pad,
      Math.max(nodeA.d, nodeB.d) + pad,
      seg,
    );

    nodeA.connections.push({
      seg,
      otherNode: nodeB,
      segDirFromNode: 1,
      us,
      ud,
    });
    nodeB.connections.push({
      seg,
      otherNode: nodeA,
      segDirFromNode: -1,
      us: -us,
      ud: -ud,
    });
  }

  buildAveGraphFromRawAvenues() {
    this.aveNodes = [];
    this.aveSegments = [];
    this.aveNodeGrid = new SpatialGrid2D(250);
    this.aveSegGrid = new SpatialGrid2D(500);
    this.aveMainCrossings = [];
    this.aveBranchCrossings = [];
    this.aveExpCrossings = [];

    const rawPieces = [];
    const pieceGridH = new SpatialGrid2D(600);
    const pieceGridV = new SpatialGrid2D(600);

    for (const ave of this.avenues) {
      for (let i = 0; i < ave.waypoints.length - 1; i++) {
        const p0 = ave.waypoints[i];
        const p1 = ave.waypoints[i + 1];
        const len = Math.hypot(p1.s - p0.s, p1.d - p0.d);
        if (len < 10) continue;
        const isH = Math.abs(p1.d - p0.d) < 0.5;
        const piece = {
          ave,
          p0,
          p1,
          len,
          us: (p1.s - p0.s) / len,
          ud: (p1.d - p0.d) / len,
          isH,
          minS: Math.min(p0.s, p1.s),
          maxS: Math.max(p0.s, p1.s),
          minD: Math.min(p0.d, p1.d),
          maxD: Math.max(p0.d, p1.d),
        };
        rawPieces.push(piece);
        if (isH)
          pieceGridH.insertBox(
            piece.minS - 5,
            piece.maxS + 5,
            p0.d - 5,
            p0.d + 5,
            piece,
          );
        else
          pieceGridV.insertBox(
            p0.s - 5,
            p0.s + 5,
            piece.minD - 5,
            piece.maxD + 5,
            piece,
          );
      }
    }

    const branches = this.getIntersections();

    for (const piece of rawPieces) {
      const splitsT = [0, piece.len];

      if (!piece.isH && piece.minD <= 1 && piece.maxD >= -1) {
        splitsT.push((0 - piece.p0.d) / piece.ud);
      }

      if (piece.isH) {
        for (const br of branches) {
          if (
            piece.p0.d * br.dir > 10 &&
            br.mainPos >= piece.minS - 1 &&
            br.mainPos <= piece.maxS + 1
          ) {
            splitsT.push((br.mainPos - piece.p0.s) / piece.us);
          }
        }
      }

      for (const expSeg of this.expSegments) {
        if (piece.isH && !expSeg.isHorizLocal) {
          const es = expSeg.nodeA.s;
          const dMin = Math.min(expSeg.nodeA.d, expSeg.nodeB.d);
          const dMax = Math.max(expSeg.nodeA.d, expSeg.nodeB.d);
          if (
            piece.p0.d >= dMin - 1 &&
            piece.p0.d <= dMax + 1 &&
            es >= piece.minS - 1 &&
            es <= piece.maxS + 1
          ) {
            splitsT.push((es - piece.p0.s) / piece.us);
          }
        } else if (!piece.isH && expSeg.isHorizLocal) {
          const ed = expSeg.nodeA.d;
          const sMin = Math.min(expSeg.nodeA.s, expSeg.nodeB.s);
          const sMax = Math.max(expSeg.nodeA.s, expSeg.nodeB.s);
          if (
            piece.p0.s >= sMin - 1 &&
            piece.p0.s <= sMax + 1 &&
            ed >= piece.minD - 1 &&
            ed <= piece.maxD + 1
          ) {
            splitsT.push((ed - piece.p0.d) / piece.ud);
          }
        }
      }

      const perpCands = piece.isH
        ? pieceGridV.queryBox(
            piece.minS - 2,
            piece.maxS + 2,
            piece.p0.d - 2,
            piece.p0.d + 2,
          )
        : pieceGridH.queryBox(
            piece.p0.s - 2,
            piece.p0.s + 2,
            piece.minD - 2,
            piece.maxD + 2,
          );

      for (const other of perpCands) {
        if (piece.isH) {
          const os = other.p0.s;
          if (
            piece.p0.d >= other.minD - 1 &&
            piece.p0.d <= other.maxD + 1 &&
            os >= piece.minS - 1 &&
            os <= piece.maxS + 1
          ) {
            splitsT.push((os - piece.p0.s) / piece.us);
          }
        } else {
          const od = other.p0.d;
          if (
            piece.p0.s >= other.minS - 1 &&
            piece.p0.s <= other.maxS + 1 &&
            od >= piece.minD - 1 &&
            od <= piece.maxD + 1
          ) {
            splitsT.push((od - piece.p0.d) / piece.ud);
          }
        }
      }

      const clamped = splitsT
        .map((t) => Math.max(0, Math.min(piece.len, t)))
        .sort((a, b) => a - b);
      const uniqueT = [clamped[0]];
      for (let i = 1; i < clamped.length; i++) {
        if (clamped[i] - uniqueT[uniqueT.length - 1] > 1.2)
          uniqueT.push(clamped[i]);
        else if (i === clamped.length - 1 && uniqueT.length > 1)
          uniqueT[uniqueT.length - 1] = clamped[i];
      }

      for (let i = 0; i < uniqueT.length - 1; i++) {
        const nA = this.getOrCreateAveNode(
          piece.p0.s + piece.us * uniqueT[i],
          piece.p0.d + piece.ud * uniqueT[i],
        );
        const nB = this.getOrCreateAveNode(
          piece.p0.s + piece.us * uniqueT[i + 1],
          piece.p0.d + piece.ud * uniqueT[i + 1],
        );
        if (nA !== nB) this.createAveSegment(nA, nB, piece.ave);
      }
    }

    this.finalizeAveGraph();
    this.majorAveSegments = this.aveSegments.filter(
      (s) => s.aveRole !== "STREET",
    );
  }

  finalizeAveGraph() {
    const branches = this.getIntersections();
    for (const node of this.aveNodes) {
      if (node.connections.length === 1) {
        const seg = node.connections[0].seg;
        if (seg.cfg.oneWay && seg.aveRole === "STREET") {
          seg.cfg = AVENUE_CONFIGS.STREET_2W;
          seg.oneWayDir = 0;
        }
      }
    }
    for (const node of this.aveNodes) {
      const hasHoriz = node.connections.some((c) => Math.abs(c.ud) < 0.1);
      const hasVert = node.connections.some((c) => Math.abs(c.us) < 0.1);
      const isOnMain = Math.abs(node.d) < 1.5 && hasVert;
      const branchHit = hasHoriz
        ? branches.find(
            (b) =>
              Math.abs(node.s - b.mainPos) < 1.5 && node.d * b.dir > 10,
          )
        : null;

      let expHit = null;
      for (const es of this.expSegments) {
        if (
          es.isHorizLocal &&
          hasVert &&
          Math.abs(node.d - es.nodeA.d) < 1.5
        ) {
          const sMin = Math.min(es.nodeA.s, es.nodeB.s);
          const sMax = Math.max(es.nodeA.s, es.nodeB.s);
          if (node.s >= sMin - 1.5 && node.s <= sMax + 1.5) {
            expHit = es;
            break;
          }
        } else if (
          !es.isHorizLocal &&
          hasHoriz &&
          Math.abs(node.s - es.nodeA.s) < 1.5
        ) {
          const dMin = Math.min(es.nodeA.d, es.nodeB.d);
          const dMax = Math.max(es.nodeA.d, es.nodeB.d);
          if (node.d >= dMin - 1.5 && node.d <= dMax + 1.5) {
            expHit = es;
            break;
          }
        }
      }

      if (isOnMain) {
        const negD = node.connections.some((c) => c.ud < -0.5);
        const posD = node.connections.some((c) => c.ud > 0.5);
        node.kind = negD && posD ? "MAIN_AVE_CROSS" : "MAIN_AVE_T";
        node.side = posD && !negD ? 1 : negD && !posD ? -1 : 0;
        node.otherAsphaltHalf = this.mainHalfRoadway;
        node.otherTotalHalf = this.mainTotalHalfWidth;
        node.otherMedianHalf = CONSTANTS.MEDIAN_WIDTH / 2;

        const aveHalf = Math.max(
          ...node.connections.map((c) => c.seg.cfg.asphaltHalf),
        );
        const aveLanes = Math.max(
          ...node.connections.map((c) => c.seg.cfg.lanesPerDir),
        );
        this.aveMainCrossings.push({
          node,
          type: "AVENUE",
          mainPos: node.s,
          dir: node.side,
          crossBoth: node.kind === "MAIN_AVE_CROSS",
          halfRoadway: aveHalf,
          lanesPerDir: aveLanes,
        });
      } else if (branchHit) {
        const negS = node.connections.some((c) => c.us < -0.5);
        const posS = node.connections.some((c) => c.us > 0.5);
        node.kind = negS && posS ? "BRANCH_AVE_CROSS" : "BRANCH_AVE_T";
        node.branch = branchHit;
        node.side = posS && !negS ? 1 : negS && !posS ? -1 : 0;
        node.otherAsphaltHalf = branchHit.halfRoadway;
        node.otherTotalHalf = branchHit.totalHalfWidth;
        node.otherMedianHalf = 0;

        const aveHalf = Math.max(
          ...node.connections.map((c) => c.seg.cfg.asphaltHalf),
        );
        this.aveBranchCrossings.push({
          node,
          branch: branchHit,
          d: node.d,
          crossBoth: node.kind === "BRANCH_AVE_CROSS",
          side: node.side,
          halfRoadway: aveHalf,
        });
      } else if (expHit) {
        node.expSeg = expHit;
        const perpNeg = expHit.isHorizLocal
          ? node.connections.some((c) => c.ud < -0.5)
          : node.connections.some((c) => c.us < -0.5);
        const perpPos = expHit.isHorizLocal
          ? node.connections.some((c) => c.ud > 0.5)
          : node.connections.some((c) => c.us > 0.5);
        node.kind = perpNeg && perpPos ? "EXP_AVE_CROSS" : "EXP_AVE_T";
        node.side =
          perpPos && !perpNeg ? 1 : perpNeg && !perpPos ? -1 : 0;
        node.otherAsphaltHalf = CONSTANTS.EXP_HALF_ROADWAY;
        node.otherTotalHalf = CONSTANTS.EXP_TOTAL_HALF_WIDTH;
        node.otherMedianHalf = CONSTANTS.EXP_HALF_MEDIAN;

        const aveHalf = Math.max(
          ...node.connections.map((c) => c.seg.cfg.asphaltHalf),
        );
        const dx = node.s - expHit.nodeA.s;
        const dy = node.d - expHit.nodeA.d;
        const tOnExp = dx * expHit.us + dy * expHit.ud;
        this.aveExpCrossings.push({
          node,
          expSeg: expHit,
          tOnExp,
          crossBoth: node.kind === "EXP_AVE_CROSS",
          side: node.side,
          halfRoadway: aveHalf,
        });
      } else if (node.connections.length === 4 && hasHoriz && hasVert) {
        node.kind = "AVE_CROSS";
      } else if (node.connections.length === 3 && hasHoriz && hasVert) {
        node.kind = "AVE_T";
        for (const c of node.connections) {
          c.isBar = node.connections.some(
            (o) => o !== c && c.us * o.us + c.ud * o.ud < -0.9,
          );
        }
      } else if (node.connections.length >= 3) {
        node.kind = "AVE_PASS";
      } else if (node.connections.length === 2) {
        const c1 = node.connections[0];
        const c2 = node.connections[1];
        const dot = c1.us * c2.us + c1.ud * c2.ud;
        if (Math.abs(dot) < 0.2) {
          node.kind = "AVE_CORNER_90";
          const aveHalf = Math.max(
            c1.seg.cfg.asphaltHalf,
            c2.seg.cfg.asphaltHalf,
          );
          const trim = aveHalf + CONSTANTS.AVE_CORNER_RADIUS;
          node.trimAve = trim;
          node.cornerGeom = {
            c1,
            c2,
            trim,
            aveHalf,
            centerS: node.s + (c1.us + c2.us) * trim,
            centerD: node.d + (c1.ud + c2.ud) * trim,
            a1: Math.atan2(-c2.ud, -c2.us),
            a2: Math.atan2(-c1.ud, -c1.us),
            anticlockwise: c2.us * c1.ud - c2.ud * c1.us < 0,
          };
        } else {
          node.kind = "AVE_PASS";
        }
      } else if (
        this.busTerminalSpec &&
        Math.hypot(
          node.s - this.busTerminalSpec.sAccess,
          node.d - this.busTerminalSpec.dGate,
        ) < 2.0
      ) {
        node.kind = "BUS_TERMINAL_GATE";
        node.isDeadEnd = false;
      } else if (node.connections.length === 1) {
        node.kind = "AVE_DEAD_END";
        node.isDeadEnd = true;
        const onlyConn = node.connections[0];
        node.deadEndType = "CUL_DE_SAC";
        node.culDeSacRadius = Math.max(
          9.5,
          onlyConn.seg.cfg.asphaltHalf + 4.2,
        );
      }

      const maxOuterOffset = node.connections.length
        ? Math.max(
            ...node.connections.map(
              (c) => c.seg.cfg.totalHalfWidth - c.seg.cfg.asphaltHalf,
            ),
          )
        : 5.8;
      node.cornerR = Math.max(
        CONSTANTS.AVE_CORNER_RADIUS,
        maxOuterOffset + 1.5,
      );

      if (node.kind === "AVE_CORNER_90" && node.cornerGeom) {
        const aveHalf = node.cornerGeom.aveHalf;
        const newTrim = aveHalf + node.cornerR;
        node.trimAve = newTrim;
        node.cornerGeom.trim = newTrim;
        node.cornerGeom.centerS =
          node.s +
          (node.cornerGeom.c1.us + node.cornerGeom.c2.us) * newTrim;
        node.cornerGeom.centerD =
          node.d +
          (node.cornerGeom.c1.ud + node.cornerGeom.c2.ud) * newTrim;
      }

      for (const c of node.connections) {
        let trimVal = 0;
        let geoTrim = 0;
        let crosswalkDist = 0;
        let stopDist = 0;

        if (node.kind === "AVE_CORNER_90") {
          trimVal = node.trimAve;
          geoTrim = node.trimAve;
        } else if (
          node.kind === "MAIN_AVE_CROSS" ||
          node.kind === "MAIN_AVE_T" ||
          node.kind === "BRANCH_AVE_CROSS" ||
          node.kind === "BRANCH_AVE_T" ||
          node.kind === "EXP_AVE_CROSS" ||
          node.kind === "EXP_AVE_T"
        ) {
          crosswalkDist =
            node.otherAsphaltHalf +
            CONSTANTS.FILLET_RADIUS +
            CONSTANTS.AVE_CROSSWALK_GAP +
            CONSTANTS.AVE_CROSSWALK_WIDTH / 2;
          stopDist =
            crosswalkDist +
            CONSTANTS.AVE_CROSSWALK_WIDTH / 2 +
            CONSTANTS.AVE_CROSSWALK_GAP;
          trimVal = stopDist;
        } else if (node.kind === "AVE_CROSS" || node.kind === "AVE_T") {
          const perpConns = node.connections.filter(
            (o) => Math.abs(c.us * o.us + c.ud * o.ud) < 0.2,
          );
          const perpAsphaltHalf = perpConns.length
            ? Math.max(...perpConns.map((o) => o.seg.cfg.asphaltHalf))
            : c.seg.cfg.asphaltHalf;
          geoTrim = perpAsphaltHalf + node.cornerR;
          crosswalkDist =
            geoTrim +
            CONSTANTS.AVE_CROSSWALK_GAP +
            CONSTANTS.AVE_CROSSWALK_WIDTH / 2;
          stopDist =
            crosswalkDist +
            CONSTANTS.AVE_CROSSWALK_WIDTH / 2 +
            CONSTANTS.AVE_CROSSWALK_GAP;
          trimVal = stopDist;
        } else if (node.kind === "BUS_TERMINAL_GATE") {
          trimVal = 1.0;
          geoTrim = 1.0;
        } else if (node.kind === "AVE_DEAD_END") {
          trimVal = (node.culDeSacRadius || 10) + 2.5;
          geoTrim = (node.culDeSacRadius || 10) * 0.35;
        }

        c.crosswalkDist = crosswalkDist;
        c.stopDist = stopDist;
        c.trimVal = trimVal;
        c.geoTrim = geoTrim;

        if (c.segDirFromNode === 1) {
          c.seg.trimA = trimVal;
          c.seg.geoTrimA = geoTrim;
        } else {
          c.seg.trimB = trimVal;
          c.seg.geoTrimB = geoTrim;
        }
      }

      if (
        node.kind === "AVE_CROSS" ||
        node.kind === "AVE_T" ||
        node.kind === "MAIN_AVE_CROSS" ||
        node.kind === "MAIN_AVE_T" ||
        node.kind === "BRANCH_AVE_CROSS" ||
        node.kind === "BRANCH_AVE_T" ||
        node.kind === "EXP_AVE_CROSS" ||
        node.kind === "EXP_AVE_T"
      ) {
        for (const c of node.connections) {
          if (c.crosswalkDist <= 0) continue;
          const cfg = c.seg.cfg;
          const sCenter = node.s + c.us * c.crosswalkDist;
          const dCenter = node.d + c.ud * c.crosswalkDist;
          const ps = -c.ud;
          const pd = c.us;
          const sidewalkLat = cfg.curbOuter + cfg.sidewalkWidth / 2;

          node.crosswalks.push({
            id: `CW_${node.id}_${c.seg.id}`,
            kind: "AVE_ARM",
            sCenter,
            dCenter,
            us: c.us,
            ud: c.ud,
            ps,
            pd,
            asphaltHalf: cfg.asphaltHalf,
            sidewalkLat,
            medianHalf: cfg.medianWidth / 2,
            hasMedianSidewalk: cfg.hasMedianSidewalk,
            width: CONSTANTS.AVE_CROSSWALK_WIDTH,
            stopDist: c.stopDist,
            crosswalkDist: c.crosswalkDist,
            conn: c,
          });
        }
      }

      if (
        node.kind === "MAIN_AVE_CROSS" ||
        node.kind === "BRANCH_AVE_CROSS" ||
        node.kind === "EXP_AVE_CROSS"
      ) {
        const refConn = node.connections[0];
        const aveCfg = refConn.seg.cfg;
        const isAveVert = Math.abs(refConn.us) < 0.1;
        const sidewalkLat =
          aveCfg.curbOuter +
          (aveCfg.sidewalkWidth ?? CONSTANTS.SIDEWALK_WIDTH) / 2;
        const perpUs = isAveVert ? 1 : 0;
        const perpUd = isAveVert ? 0 : 1;
        const alongUs = isAveVert ? 0 : 1;
        const alongUd = isAveVert ? 1 : 0;

        const flareR = CONSTANTS.FILLET_RADIUS;
        const cwHalfW = CONSTANTS.AVE_CROSSWALK_WIDTH * 0.5;

        for (const sideSign of [-1, 1]) {
          const hasBike = node.connections.some((c) => {
            if (!c.seg.hasBikeway) return false;
            const bS = c.seg.bikeSide * -c.seg.ud;
            const bD = c.seg.bikeSide * c.seg.us;
            return bS * perpUs * sideSign + bD * perpUd * sideSign > 0.5;
          });
          const bShift = hasBike ? CONSTANTS.BIKE_MARGIN_SHIFT : 0;
          const distFromAveCenter =
            aveCfg.asphaltHalf + bShift + flareR + cwHalfW;

          const sCenter = node.s + perpUs * sideSign * distFromAveCenter;
          const dCenter = node.d + perpUd * sideSign * distFromAveCenter;
          node.crosswalks.push({
            id: `CW_PERP_${node.id}_${sideSign > 0 ? "P" : "N"}`,
            kind: "PERP_CROSSING",
            sCenter,
            dCenter,
            us: perpUs,
            ud: perpUd,
            ps: alongUs,
            pd: alongUd,
            asphaltHalf: node.otherAsphaltHalf,
            sidewalkLat:
              node.otherTotalHalf + CONSTANTS.SIDEWALK_WIDTH * 0.5,
            medianHalf: node.otherMedianHalf,
            hasMedianSidewalk: false,
            width: CONSTANTS.AVE_CROSSWALK_WIDTH,
            sideSign,
          });
        }
      }
    }

    for (const seg of this.expSegments) {
      if (!seg.uTurns || seg.uTurns.length === 0) continue;
      seg.uTurns = seg.uTurns.filter(
        (u) =>
          !this.aveExpCrossings.some(
            (c) => c.expSeg === seg && Math.abs(u.t - c.tOnExp) < 140,
          ),
      );
    }

    for (const seg of this.aveSegments) {
      if (seg.trimA + seg.trimB > seg.length * 0.82) {
        const k =
          (seg.length * 0.82) / Math.max(1, seg.trimA + seg.trimB);
        seg.trimA *= k;
        seg.trimB *= k;
        const cA = seg.nodeA.connections.find((c) => c.seg === seg);
        const cB = seg.nodeB.connections.find((c) => c.seg === seg);
        if (cA) cA.trimVal = seg.trimA;
        if (cB) cB.trimVal = seg.trimB;
      }
    }

    for (const seg of this.aveSegments) {
      const cA = seg.nodeA.connections.find((c) => c.seg === seg);
      const cB = seg.nodeB.connections.find((c) => c.seg === seg);
      if (!cA || !cB) continue;
      if (cA.crosswalkDist > 0 && cB.crosswalkDist > 0) {
        const minSpan =
          cA.crosswalkDist +
          cB.crosswalkDist +
          CONSTANTS.AVE_CROSSWALK_WIDTH +
          1.5;
        if (minSpan > seg.length) {
          const dropConn = cA.crosswalkDist <= cB.crosswalkDist ? cA : cB;
          const dropNode = dropConn === cA ? seg.nodeA : seg.nodeB;
          dropNode.crosswalks = dropNode.crosswalks.filter(
            (cw) => cw.conn !== dropConn,
          );
          dropConn.crosswalkDist = 0;
          dropConn.stopDist = 0;
          dropConn.trimVal = dropConn.geoTrim;
          if (dropConn.segDirFromNode === 1) seg.trimA = dropConn.trimVal;
          else seg.trimB = dropConn.trimVal;
        }
      }
    }

    this.deadEndNodes = [];
    this.deadEndSegments = [];
    const remDeg = new Map();
    const peelQueue = [];

    for (const seg of this.aveSegments) {
      seg.hasDeadEnd = false;
    }
    for (const node of this.aveNodes) {
      for (const c of node.connections) c.leadsToDeadEnd = false;
      const isExternalJunction =
        node.kind.startsWith("MAIN_") ||
        node.kind.startsWith("BRANCH_") ||
        node.kind.startsWith("EXP_") ||
        node.kind === "BUS_TERMINAL_GATE";
      const deg = node.connections.length + (isExternalJunction ? 2 : 0);
      remDeg.set(node, deg);
      if (node.isDeadEnd) {
        this.deadEndNodes.push(node);
        peelQueue.push(node);
      }
    }

    const peeledSegs = new Set();
    while (peelQueue.length > 0) {
      const u = peelQueue.shift();
      for (const c of u.connections) {
        if (peeledSegs.has(c.seg)) continue;
        peeledSegs.add(c.seg);
        c.seg.hasDeadEnd = true;
        this.deadEndSegments.push(c.seg);

        const v = c.otherNode;
        const revC = v.connections.find((oc) => oc.seg === c.seg);
        if (revC) revC.leadsToDeadEnd = true;

        const nextDeg = (remDeg.get(v) || 0) - 1;
        remDeg.set(v, nextDeg);
        if (nextDeg === 1 && !v.isDeadEnd) {
          peelQueue.push(v);
        }
      }
    }
  }

  generateBikewayNetwork() {
    const rng = new SeededRNG(`${this.seedString}::BIKEWAYS`);
    this.bikeCircuits = [];
    this.bikeConnectors = [];
    this.bikeSegments = [];
    this.bikeNodes = [];

    for (const seg of this.aveSegments) {
      seg.hasBikeway = false;
      seg.bikeSide = 0;
      seg.bikeRole = null;
    }
    for (const node of this.aveNodes) {
      node.bikeConnections = [];
      node.bikeCornerSide = null;
    }

    const visited = new Set();
    let mainCompSet = new Set();

    for (const startNode of this.aveNodes) {
      if (visited.has(startNode)) continue;
      const comp = new Set();
      const queue = [startNode];
      visited.add(startNode);

      while (queue.length > 0) {
        const u = queue.shift();
        comp.add(u);
        for (const c of u.connections) {
          if (c.seg.hasDeadEnd || c.seg.length < 8 || c.seg.cfg.isBusOnly)
            continue;
          if (!visited.has(c.otherNode)) {
            visited.add(c.otherNode);
            queue.push(c.otherNode);
          }
        }
      }
      if (comp.size > mainCompSet.size) {
        mainCompSet = comp;
      }
    }

    const mainCompList = [...mainCompSet].filter(
      (n) =>
        n.connections.filter(
          (c) => !c.seg.hasDeadEnd && c.seg.length >= 8,
        ).length >= 2 &&
        n.kind !== "MAIN_AVE_T" &&
        n.kind !== "BRANCH_AVE_T" &&
        n.kind !== "EXP_AVE_T",
    );
    if (mainCompList.length < 12) return;

    const NUM_SECTORS = 36;
    const sectorNodes = Array.from({ length: NUM_SECTORS }, () => []);
    const sectorMaxR = new Float64Array(NUM_SECTORS);
    for (const n of mainCompList) {
      let ang = Math.atan2(n.d, n.s);
      if (ang < 0) ang += Math.PI * 2;
      const sec =
        Math.floor((ang / (Math.PI * 2)) * NUM_SECTORS) % NUM_SECTORS;
      sectorNodes[sec].push(n);
      const r = Math.hypot(n.s, n.d);
      if (r > sectorMaxR[sec]) sectorMaxR[sec] = r;
    }

    const sortedSectorR = [...sectorMaxR]
      .filter((r) => r > 0)
      .sort((a, b) => a - b);
    const outerLimitR =
      sortedSectorR.length > 0
        ? sortedSectorR[Math.floor(sortedSectorR.length * 0.65)] - 600
        : 18000;

    const pickNodeNearPolar = (theta, targetR) => {
      const tx = Math.cos(theta) * targetR;
      const ty = Math.sin(theta) * targetR;
      let normAng = theta % (Math.PI * 2);
      if (normAng < 0) normAng += Math.PI * 2;
      const baseSec =
        Math.floor((normAng / (Math.PI * 2)) * NUM_SECTORS) % NUM_SECTORS;

      let bestN = null;
      let bestD = Infinity;
      for (let off = -2; off <= 2; off++) {
        const sIdx = (baseSec + off + NUM_SECTORS) % NUM_SECTORS;
        for (const n of sectorNodes[sIdx]) {
          const d = Math.hypot(n.s - tx, n.d - ty);
          if (d < bestD) {
            bestD = d;
            bestN = n;
          }
        }
      }
      if (!bestN) {
        for (const n of mainCompList) {
          const d = Math.hypot(n.s - tx, n.d - ty);
          if (d < bestD) {
            bestD = d;
            bestN = n;
          }
        }
      }
      return bestN;
    };

    const findAStar = (startNode, goalNode, costFn) => {
      if (!startNode || !goalNode || startNode === goalNode) return null;
      const heap = new MinHeap();
      const gScore = new Map([[startNode, 0]]);
      const cameFrom = new Map();
      const closed = new Set();

      heap.push({
        node: startNode,
        f:
          Math.hypot(goalNode.s - startNode.s, goalNode.d - startNode.d) *
          0.92,
      });

      let steps = 0;
      while (heap.length > 0 && steps < 45000) {
        steps++;
        const { node: cur } = heap.pop();
        if (cur === goalNode) {
          const edges = [];
          let ptr = cur;
          while (cameFrom.has(ptr)) {
            const prev = cameFrom.get(ptr);
            edges.push(prev);
            ptr = prev.fromNode;
          }
          edges.reverse();
          return edges;
        }
        if (closed.has(cur)) continue;
        closed.add(cur);

        const curG = gScore.get(cur);
        for (const c of cur.connections) {
          if (c.seg.hasDeadEnd || c.seg.length < 8 || c.seg.cfg.isBusOnly)
            continue;
          const next = c.otherNode;
          if (!mainCompSet.has(next) || closed.has(next)) continue;

          const stepCost = costFn(c.seg, cur, next);
          const tentG = curG + stepCost;
          if (tentG < (gScore.get(next) ?? Infinity)) {
            gScore.set(next, tentG);
            cameFrom.set(next, {
              fromNode: cur,
              toNode: next,
              conn: c,
              seg: c.seg,
            });
            const h =
              Math.hypot(goalNode.s - next.s, goalNode.d - next.d) * 0.92;
            heap.push({ node: next, f: tentG + h });
          }
        }
      }
      return null;
    };

    const allBikeSegSet = new Set();
    const allBikeNodeSet = new Set();

    const ringRadii = [];
    let rCursor = rng.range(2800, 4200);
    while (rCursor <= outerLimitR && ringRadii.length < 7) {
      ringRadii.push(rCursor);
      rCursor += rng.range(3000, 5000);
    }
    if (ringRadii.length === 0) ringRadii.push(2800);

    for (let k = 0; k < ringRadii.length; k++) {
      const targetR = ringRadii[k];
      const prevR = k > 0 ? ringRadii[k - 1] : 0;
      const wpCount = targetR > 9000 ? 12 : 10;
      const phase = rng.range(0, Math.PI / wpCount);

      const waypoints = [];
      for (let w = 0; w < wpCount; w++) {
        const theta = phase + (w / wpCount) * Math.PI * 2;
        const secIdx =
          Math.floor(
            ((((theta % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) /
              (Math.PI * 2)) *
              NUM_SECTORS,
          ) % NUM_SECTORS;
        const secLimit = (sectorMaxR[secIdx] || targetR) - 550;
        const wpR = Math.max(
          prevR + 1200,
          Math.min(targetR + rng.range(-350, 350), secLimit),
        );
        const bestN = pickNodeNearPolar(theta, wpR);
        if (bestN && waypoints[waypoints.length - 1] !== bestN) {
          waypoints.push(bestN);
        }
      }
      if (
        waypoints.length > 1 &&
        waypoints[0] === waypoints[waypoints.length - 1]
      ) {
        waypoints.pop();
      }
      if (waypoints.length < 4) continue;

      const rawEdges = [];
      const currentCircuitSegs = new Set();
      let validLoop = true;

      for (let i = 0; i < waypoints.length; i++) {
        const a = waypoints[i];
        const b = waypoints[(i + 1) % waypoints.length];
        const leg = findAStar(a, b, (seg) => {
          const roleMult =
            seg.aveRole !== "STREET" ? 0.85 : seg.cfg.oneWay ? 1.1 : 1.0;
          const midS = (seg.nodeA.s + seg.nodeB.s) * 0.5;
          const midD = (seg.nodeA.d + seg.nodeB.d) * 0.5;
          const midR = Math.hypot(midS, midD);

          let cost = seg.length * roleMult;
          cost +=
            (seg.length * 0.9 * Math.abs(midR - targetR)) /
            Math.max(600, targetR);
          if (midR < prevR + 600) cost += seg.length * 2.5;
          if (
            seg.nodeA.kind.startsWith("EXP_") ||
            seg.nodeB.kind.startsWith("EXP_")
          ) {
            cost += 900;
          }
          if (allBikeSegSet.has(seg)) cost += 3500;
          if (currentCircuitSegs.has(seg)) cost += 3000;
          return cost;
        });
        if (!leg) {
          validLoop = false;
          break;
        }
        for (const e of leg) {
          rawEdges.push(e);
          currentCircuitSegs.add(e.seg);
        }
      }
      if (!validLoop || rawEdges.length < 6) continue;

      const cleanStack = [];
      for (const e of rawEdges) {
        if (
          cleanStack.length > 0 &&
          cleanStack[cleanStack.length - 1].seg === e.seg
        ) {
          cleanStack.pop();
        } else {
          cleanStack.push(e);
        }
      }
      while (
        cleanStack.length >= 2 &&
        cleanStack[0].seg === cleanStack[cleanStack.length - 1].seg
      ) {
        cleanStack.shift();
        cleanStack.pop();
      }
      if (cleanStack.length < 6) continue;

      const cSegs = [];
      const cNodes = [];
      for (const e of cleanStack) {
        cSegs.push(e.seg);
        cNodes.push(e.fromNode);
        e.seg.hasBikeway = true;
        if (!e.seg.bikeRole) e.seg.bikeRole = "BIKE_CIRCUIT";
        allBikeSegSet.add(e.seg);
        allBikeNodeSet.add(e.fromNode);
        allBikeNodeSet.add(e.toNode);
      }
      this.bikeCircuits.push({
        id: `BC_${this.bikeCircuits.length + 1}`,
        targetRadius: targetR,
        segs: cSegs,
        nodes: cNodes,
      });
    }

    if (this.bikeCircuits.length === 0) return;

    const addConnectorLeg = (u, v) => {
      if (!u || !v || u === v) return;
      const path = findAStar(u, v, (seg) => {
        let cost = seg.length * (seg.aveRole !== "STREET" ? 0.85 : 1.0);
        if (allBikeSegSet.has(seg)) cost += 2200;
        if (
          seg.nodeA.kind.startsWith("EXP_") ||
          seg.nodeB.kind.startsWith("EXP_")
        ) {
          cost += 900;
        }
        return cost;
      });
      if (!path || path.length === 0) return;

      let startIdx = 0;
      while (
        startIdx < path.length &&
        allBikeSegSet.has(path[startIdx].seg)
      ) {
        startIdx++;
      }
      if (startIdx >= path.length) return;

      let endIdx = startIdx;
      while (
        endIdx < path.length - 1 &&
        !allBikeNodeSet.has(path[endIdx].toNode)
      ) {
        endIdx++;
      }
      if (!allBikeNodeSet.has(path[endIdx].toNode)) return;

      const subEdges = path.slice(startIdx, endIdx + 1);
      const newSegs = subEdges.filter((e) => !allBikeSegSet.has(e.seg));
      const totalLen = subEdges.reduce((acc, e) => acc + e.seg.length, 0);
      if (newSegs.length === 0 || totalLen < 80) return;

      const connSegs = [];
      for (const e of subEdges) {
        e.seg.hasBikeway = true;
        if (!e.seg.bikeRole) e.seg.bikeRole = "BIKE_CONNECTOR";
        allBikeSegSet.add(e.seg);
        allBikeNodeSet.add(e.fromNode);
        allBikeNodeSet.add(e.toNode);
        connSegs.push(e.seg);
      }
      this.bikeConnectors.push({
        id: `BL_${this.bikeConnectors.length + 1}`,
        segs: connSegs,
      });
    };

    const pickClosestRingNodeAtAngle = (nodes, ang) => {
      let best = nodes[0];
      let bestDiff = Infinity;
      for (const n of nodes) {
        let diff = Math.abs(Math.atan2(n.d, n.s) - ang);
        if (diff > Math.PI) diff = Math.PI * 2 - diff;
        if (diff < bestDiff) {
          bestDiff = diff;
          best = n;
        }
      }
      return best;
    };

    const spokeCount = 8 + Math.floor(rng.next() * 5);
    const spokePhase = rng.range(0, Math.PI * 2);

    for (let s = 0; s < spokeCount; s++) {
      let angle =
        spokePhase +
        (s / spokeCount) * Math.PI * 2 +
        rng.range(-0.18, 0.18);
      let prevNode = pickClosestRingNodeAtAngle(
        this.bikeCircuits[0].nodes,
        angle,
      );

      for (let c = 1; c < this.bikeCircuits.length; c++) {
        angle += rng.range(-0.14, 0.14);
        const nextNode = pickClosestRingNodeAtAngle(
          this.bikeCircuits[c].nodes,
          angle,
        );
        addConnectorLeg(prevNode, nextNode);
        prevNode = nextNode;
      }
    }

    const innerNodes = this.bikeCircuits[0].nodes;
    const crossCenterCount = 2 + Math.floor(rng.next() * 3);
    for (let s = 0; s < crossCenterCount; s++) {
      const ang =
        spokePhase +
        (s / crossCenterCount) * Math.PI +
        rng.range(-0.2, 0.2);
      const u = pickClosestRingNodeAtAngle(innerNodes, ang);
      const v = pickClosestRingNodeAtAngle(innerNodes, ang + Math.PI);
      addConnectorLeg(u, v);
    }

    let changed = true;
    while (changed) {
      changed = false;
      for (const n of [...allBikeNodeSet]) {
        const activeBikeConns = n.connections.filter((c) =>
          allBikeSegSet.has(c.seg),
        );
        if (activeBikeConns.length === 1) {
          const deadSeg = activeBikeConns[0].seg;
          deadSeg.hasBikeway = false;
          deadSeg.bikeRole = null;
          allBikeSegSet.delete(deadSeg);
          changed = true;
        }
        if (activeBikeConns.length <= 1) {
          allBikeNodeSet.delete(n);
        }
      }
    }

    for (const seedSeg of allBikeSegSet) {
      if (seedSeg.bikeSide !== 0) continue;
      seedSeg.bikeSide = 1;
      const q = [seedSeg];

      while (q.length > 0) {
        const curSeg = q.shift();
        for (const endNode of [curSeg.nodeA, curSeg.nodeB]) {
          const c1 = endNode.connections.find((c) => c.seg === curSeg);
          if (!c1) continue;

          const others = endNode.connections.filter(
            (c) => c !== c1 && allBikeSegSet.has(c.seg),
          );
          for (const c2 of others) {
            if (c2.seg.bikeSide !== 0) continue;
            const dot = c1.us * c2.us + c1.ud * c2.ud;

            if (dot < -0.9) {
              c2.seg.bikeSide =
                -curSeg.bikeSide *
                (c1.segDirFromNode * c2.segDirFromNode);
              q.push(c2.seg);
            } else if (endNode.kind === "AVE_CORNER_90") {
              const cross = c1.us * c2.ud - c1.ud * c2.us;
              const c1LocalSide = c1.segDirFromNode * curSeg.bikeSide;
              const isC1Outer = c1LocalSide * cross < 0;
              const c2LocalSide = isC1Outer
                ? Math.sign(cross)
                : -Math.sign(cross);
              c2.seg.bikeSide = c2.segDirFromNode * (c2LocalSide || 1);
              q.push(c2.seg);
            }
          }
        }
      }
    }

    this.bikeSegments = [...allBikeSegSet];
    for (const n of this.aveNodes) {
      n.bikeConnections = n.connections.filter((c) => c.seg.hasBikeway);
      if (n.bikeConnections.length > 0) this.bikeNodes.push(n);
    }

    this.trimBlocksForBikeways();
    this.recomputeAveIntersectionsForBikeways();
  }

  trimBlocksForBikeways() {
    const shift = CONSTANTS.BIKE_MARGIN_SHIFT;
    let removedAny = false;

    for (const seg of this.bikeSegments) {
      if (seg.aveRole !== "STREET") continue;
      const totalW = seg.cfg.totalHalfWidth + shift;

      if (seg.isHorizLocal) {
        const dSign = seg.bikeSide * seg.us;
        const s0 = Math.min(seg.nodeA.s, seg.nodeB.s);
        const s1 = Math.max(seg.nodeA.s, seg.nodeB.s);
        const dBase = seg.nodeA.d;
        const dLim = dBase + dSign * totalW;
        const dMinQ = Math.min(dBase, dLim) - 2;
        const dMaxQ = Math.max(dBase, dLim) + 2;

        for (const blk of this.blockGrid.queryBox(s0, s1, dMinQ, dMaxQ)) {
          if (blk.sMax <= s0 + 1 || blk.sMin >= s1 - 1) continue;
          if (dSign > 0 && blk.dMin < dLim && blk.dMax > dBase) {
            blk.dMin = Math.max(blk.dMin, dLim);
          } else if (dSign < 0 && blk.dMax > dLim && blk.dMin < dBase) {
            blk.dMax = Math.min(blk.dMax, dLim);
          } else {
            continue;
          }
          if (blk.dMax - blk.dMin < 20) {
            blk._drop = true;
            removedAny = true;
          } else {
            blk.buildings = blk.buildings.filter(
              (b) => b.d >= blk.dMin + 4 && b.d + b.h <= blk.dMax - 4,
            );
          }
        }
      } else {
        const sSign = seg.bikeSide * -seg.ud;
        const d0 = Math.min(seg.nodeA.d, seg.nodeB.d);
        const d1 = Math.max(seg.nodeA.d, seg.nodeB.d);
        const sBase = seg.nodeA.s;
        const sLim = sBase + sSign * totalW;
        const sMinQ = Math.min(sBase, sLim) - 2;
        const sMaxQ = Math.max(sBase, sLim) + 2;

        for (const blk of this.blockGrid.queryBox(sMinQ, sMaxQ, d0, d1)) {
          if (blk.dMax <= d0 + 1 || blk.dMin >= d1 - 1) continue;
          if (sSign > 0 && blk.sMin < sLim && blk.sMax > sBase) {
            blk.sMin = Math.max(blk.sMin, sLim);
          } else if (sSign < 0 && blk.sMax > sLim && blk.sMin < sBase) {
            blk.sMax = Math.min(blk.sMax, sLim);
          } else {
            continue;
          }
          if (blk.sMax - blk.sMin < 20) {
            blk._drop = true;
            removedAny = true;
          } else {
            blk.buildings = blk.buildings.filter(
              (b) => b.s >= blk.sMin + 4 && b.s + b.w <= blk.sMax - 4,
            );
          }
        }
      }
    }

    if (removedAny) {
      this.blocks = this.blocks.filter((b) => !b._drop);
      this.blockGrid = new SpatialGrid2D(600);
      for (const b of this.blocks) {
        this.blockGrid.insertBox(b.sMin, b.sMax, b.dMin, b.dMax, b);
      }
    }
  }

  recomputeAveIntersectionsForBikeways() {
    for (const node of this.aveNodes) {
      if (node.kind === "AVE_CORNER_90" && node.cornerGeom) {
        const g = node.cornerGeom;
        const c1 = g.c1;
        const c2 = g.c2;
        if (c1.seg.hasBikeway && c2.seg.hasBikeway) {
          const b1S = c1.seg.bikeSide * -c1.seg.ud;
          const b1D = c1.seg.bikeSide * c1.seg.us;
          const b2S = c2.seg.bikeSide * -c2.seg.ud;
          const b2D = c2.seg.bikeSide * c2.seg.us;
          const c1Inner = b1S * c2.us + b1D * c2.ud > 0.5;
          const c2Inner = b2S * c1.us + b2D * c1.ud > 0.5;

          if (c1Inner && c2Inner) {
            node.bikeCornerSide = "INNER";
            node.cornerR += CONSTANTS.BIKE_MARGIN_SHIFT;
          } else if (!c1Inner && !c2Inner) {
            node.bikeCornerSide = "OUTER";
          } else {
            node.bikeCornerSide = "CROSS";
            node.cornerR += CONSTANTS.BIKE_MARGIN_SHIFT;
          }

          const newTrim = g.aveHalf + node.cornerR;
          node.trimAve = newTrim;
          g.trim = newTrim;
          g.centerS = node.s + (c1.us + c2.us) * newTrim;
          g.centerD = node.d + (c1.ud + c2.ud) * newTrim;
          for (const c of [c1, c2]) {
            c.trimVal = newTrim;
            c.geoTrim = newTrim;
            if (c.segDirFromNode === 1) {
              c.seg.trimA = newTrim;
              c.seg.geoTrimA = newTrim;
            } else {
              c.seg.trimB = newTrim;
              c.seg.geoTrimB = newTrim;
            }
          }
        }
      }

      if (node.kind === "AVE_CROSS" || node.kind === "AVE_T") {
        for (const c of node.connections) {
          const perpConns = node.connections.filter(
            (o) => Math.abs(c.us * o.us + c.ud * o.ud) < 0.2,
          );
          const perpAsphaltHalf = perpConns.length
            ? Math.max(...perpConns.map((o) => o.seg.cfg.asphaltHalf))
            : c.seg.cfg.asphaltHalf;

          let extraShift = 0;
          for (const p of perpConns) {
            if (!p.seg.hasBikeway) continue;
            const bS = p.seg.bikeSide * -p.seg.ud;
            const bD = p.seg.bikeSide * p.seg.us;
            if (bS * c.us + bD * c.ud > 0.5) {
              extraShift = Math.max(
                extraShift,
                CONSTANTS.BIKE_MARGIN_SHIFT,
              );
            }
          }

          c.geoTrim = perpAsphaltHalf + extraShift + node.cornerR;
          c.crosswalkDist =
            c.geoTrim +
            CONSTANTS.AVE_CROSSWALK_GAP +
            CONSTANTS.AVE_CROSSWALK_WIDTH / 2;
          c.stopDist =
            c.crosswalkDist +
            CONSTANTS.AVE_CROSSWALK_WIDTH / 2 +
            CONSTANTS.AVE_CROSSWALK_GAP;
          c.trimVal = c.stopDist;

          if (c.segDirFromNode === 1) {
            c.seg.trimA = c.trimVal;
            c.seg.geoTrimA = c.geoTrim;
          } else {
            c.seg.trimB = c.trimVal;
            c.seg.geoTrimB = c.geoTrim;
          }
        }
      }

      for (const cw of node.crosswalks) {
        if (cw.kind === "AVE_ARM" && cw.conn) {
          const c = cw.conn;
          cw.sCenter = node.s + c.us * c.crosswalkDist;
          cw.dCenter = node.d + c.ud * c.crosswalkDist;
          cw.crosswalkDist = c.crosswalkDist;
          cw.stopDist = c.stopDist;
          cw.bikeShiftNeg = this.getConnSideBikeShift(c, -1);
          cw.bikeShiftPos = this.getConnSideBikeShift(c, 1);
          cw.bikeSide = c.seg.hasBikeway
            ? c.seg.bikeSide * c.segDirFromNode
            : 0;
        } else if (cw.kind === "PERP_CROSSING") {
          const hasShift = node.connections.some((c) => {
            if (!c.seg.hasBikeway) return false;
            const bS = c.seg.bikeSide * -c.seg.ud;
            const bD = c.seg.bikeSide * c.seg.us;
            return (
              bS * cw.us * cw.sideSign + bD * cw.ud * cw.sideSign > 0.5
            );
          });
          if (hasShift) {
            cw.sCenter +=
              cw.us * cw.sideSign * CONSTANTS.BIKE_MARGIN_SHIFT;
            cw.dCenter +=
              cw.ud * cw.sideSign * CONSTANTS.BIKE_MARGIN_SHIFT;
          }
        }
      }
    }

    for (const list of [
      this.aveMainCrossings,
      this.aveBranchCrossings,
      this.aveExpCrossings,
    ]) {
      for (const entry of list) {
        if (entry.node.connections.some((c) => c.seg.hasBikeway)) {
          entry.halfRoadway += CONSTANTS.BIKE_MARGIN_SHIFT;
        }
      }
    }

    for (const seg of this.aveSegments) {
      if (seg.trimA + seg.trimB > seg.length * 0.82) {
        const k =
          (seg.length * 0.82) / Math.max(1, seg.trimA + seg.trimB);
        seg.trimA *= k;
        seg.trimB *= k;
        const cA = seg.nodeA.connections.find((c) => c.seg === seg);
        const cB = seg.nodeB.connections.find((c) => c.seg === seg);
        if (cA) cA.trimVal = seg.trimA;
        if (cB) cB.trimVal = seg.trimB;
      }
    }
  }

  generateCityPolygon() {
    const count = 64;
    const lobes = [
      {
        freq: 1,
        amp: this.cityRng.range(0.06, 0.14),
        phase: this.cityRng.range(0, Math.PI * 2),
      },
      {
        freq: 2,
        amp: this.cityRng.range(0.07, 0.18),
        phase: this.cityRng.range(0, Math.PI * 2),
      },
      {
        freq: 3,
        amp: this.cityRng.range(0.05, 0.12),
        phase: this.cityRng.range(0, Math.PI * 2),
      },
      {
        freq: 4,
        amp: this.cityRng.range(0.04, 0.09),
        phase: this.cityRng.range(0, Math.PI * 2),
      },
      {
        freq: 5,
        amp: this.cityRng.range(0.02, 0.06),
        phase: this.cityRng.range(0, Math.PI * 2),
      },
      {
        freq: 7,
        amp: this.cityRng.range(0.01, 0.04),
        phase: this.cityRng.range(0, Math.PI * 2),
      },
    ];

    const rawPts = [];
    for (let i = 0; i < count; i++) {
      const theta = (i / count) * Math.PI * 2;
      let r = 1.0;
      for (const lobe of lobes) {
        r += lobe.amp * Math.cos(lobe.freq * theta + lobe.phase);
      }
      r += this.cityRng.range(-0.035, 0.035);
      r = Math.max(0.62, Math.min(1.48, r));
      rawPts.push({
        x: Math.cos(theta) * r,
        y: Math.sin(theta) * r,
      });
    }

    const rawArea = GeoUtils.computePolygonArea(rawPts);
    const scale = Math.sqrt(CONSTANTS.CITY_AREA_M2 / rawArea);
    return rawPts.map((p) => ({ x: p.x * scale, y: p.y * scale }));
  }

  buildApproximateBarrierPolygon(offsetMeters) {
    const poly = this.cityPolygon;
    const n = poly.length;
    const out = [];
    for (let i = 0; i < n; i++) {
      const prev = poly[(i - 1 + n) % n];
      const curr = poly[i];
      const next = poly[(i + 1) % n];
      const d1x = curr.x - prev.x,
        d1y = curr.y - prev.y;
      const d2x = next.x - curr.x,
        d2y = next.y - curr.y;
      const len1 = Math.hypot(d1x, d1y) || 1;
      const len2 = Math.hypot(d2x, d2y) || 1;

      let nx = d1y / len1 + d2y / len2;
      let ny = -(d1x / len1 + d2x / len2);
      const nLen = Math.hypot(nx, ny) || 1;
      nx /= nLen;
      ny /= nLen;

      if (nx * curr.x + ny * curr.y < 0) {
        nx = -nx;
        ny = -ny;
      }
      out.push({
        x: curr.x + nx * offsetMeters,
        y: curr.y + ny * offsetMeters,
      });
    }
    return out;
  }

  isPointInsideCityWithMargin(sVal, dVal, margin) {
    const wx = this.mainOrientation === "H" ? sVal : dVal;
    const wy = this.mainOrientation === "H" ? dVal : sVal;
    if (!GeoUtils.isPointInPolygon(wx, wy, this.cityPolygon))
      return false;
    const closest = GeoUtils.closestPointOnPolygon(
      wx,
      wy,
      this.cityPolygon,
    );
    return closest.dist >= margin;
  }

  generateExpresswayNetwork() {
    const expCount = 2 + Math.floor(this.cityRng.next() * 3);
    let northSplit = false;
    let southSplit = false;
    if (expCount === 3) {
      if (this.cityRng.chance(0.5)) northSplit = true;
      else southSplit = true;
    } else if (expCount === 4) {
      northSplit = true;
      southSplit = true;
    }

    const forbiddenS = [0];
    if (this.secondary) forbiddenS.push(this.secondary.mainPos);
    if (this.tertiary) forbiddenS.push(this.tertiary.mainPos);

    const pickSafeS = (targetMin, targetMax, minGap = 1500) => {
      const preferred = this.cityRng.range(targetMin, targetMax);
      if (forbiddenS.every((fs) => Math.abs(preferred - fs) >= minGap)) {
        forbiddenS.push(preferred);
        return preferred;
      }
      for (let step = 200; step <= 8000; step += 200) {
        for (const sign of [1, -1]) {
          const cand = preferred + sign * step;
          if (
            cand >= targetMin - 1500 &&
            cand <= targetMax + 1500 &&
            forbiddenS.every((fs) => Math.abs(cand - fs) >= minGap)
          ) {
            forbiddenS.push(cand);
            return cand;
          }
        }
      }
      forbiddenS.push(preferred);
      return preferred;
    };

    const buildSideCorridor = (side, isSplit, labelPrefix) => {
      const sSamples = [];
      for (let s = -36000; s <= 36000; s += 400) {
        const ext = GeoUtils.getLineExtentS(this.cityLocalPoly, s);
        if (!ext.valid) continue;
        const depth = side > 0 ? ext.maxD : -ext.minD;
        if (depth >= 6000) sSamples.push(s);
      }
      const sCityMin = sSamples.length ? sSamples[0] : -16000;
      const sCityMax = sSamples.length
        ? sSamples[sSamples.length - 1]
        : 16000;

      const sStart = pickSafeS(sCityMin + 1400, sCityMin + 3400, 1600);
      const sEnd = pickSafeS(sCityMax - 3400, sCityMax - 1400, 1600);
      const sMid = isSplit ? pickSafeS(-3200, 3200, 1800) : null;

      const rawBreaks = [sStart];
      const targetStep = this.cityRng.range(3600, 5200);
      let cur = sStart + targetStep;
      while (cur < sEnd - 2200) {
        const nearForbidden = forbiddenS.some(
          (fs) => Math.abs(cur - fs) < 1200,
        );
        if (!nearForbidden) {
          rawBreaks.push(cur);
        } else {
          const shifted = cur + 1350;
          if (
            shifted < sEnd - 2000 &&
            forbiddenS.every((fs) => Math.abs(shifted - fs) >= 1100)
          ) {
            rawBreaks.push(shifted);
          }
        }
        cur += targetStep;
      }
      rawBreaks.push(sEnd);

      if (isSplit && sMid !== null) {
        const filtered = [sStart];
        for (let i = 1; i < rawBreaks.length - 1; i++) {
          if (Math.abs(rawBreaks[i] - sMid) >= 1800) {
            filtered.push(rawBreaks[i]);
          }
        }
        filtered.push(sEnd);
        rawBreaks.length = 0;
        rawBreaks.push(...filtered);
      }

      const spans = [];
      for (let i = 0; i < rawBreaks.length - 1; i++) {
        const a = rawBreaks[i];
        const b = rawBreaks[i + 1];
        let minBound = Infinity;
        for (let s = a - 450; s <= b + 450; s += 250) {
          const ext = GeoUtils.getLineExtentS(this.cityLocalPoly, s);
          const depth = ext.valid
            ? side > 0
              ? ext.maxD
              : -ext.minD
            : 3500;
          if (depth < minBound) minBound = depth;
        }
        const inset = this.cityRng.range(1100, 2400);
        let absD = Math.max(3600, minBound - inset);

        while (absD > 3200) {
          let ok = true;
          const testSamples = 6;
          for (let k = 0; k <= testSamples; k++) {
            const ts = a + (b - a) * (k / testSamples);
            if (!this.isPointInsideCityWithMargin(ts, side * absD, 750)) {
              ok = false;
              break;
            }
          }
          if (ok) break;
          absD -= 450;
        }
        spans.push({ s0: a, s1: b, absD });
      }

      const merged = [];
      for (const sp of spans) {
        if (
          merged.length > 0 &&
          Math.abs(merged[merged.length - 1].absD - sp.absD) < 1050
        ) {
          const prev = merged[merged.length - 1];
          prev.s1 = sp.s1;
          prev.absD = Math.min(prev.absD, sp.absD);
        } else {
          merged.push({ ...sp });
        }
      }

      for (let i = 0; i < merged.length; i++) {
        const sp = merged[i];
        const checkVert = (sPos, dMaxAbs) => {
          let safeD = dMaxAbs;
          while (safeD > 3000) {
            let ok = true;
            for (let dd = 800; dd <= safeD; dd += 500) {
              if (
                !this.isPointInsideCityWithMargin(sPos, side * dd, 700)
              ) {
                ok = false;
                break;
              }
            }
            if (ok) break;
            safeD -= 450;
          }
          return safeD;
        };
        if (i === 0) sp.absD = checkVert(sp.s0, sp.absD);
        if (i === merged.length - 1) sp.absD = checkVert(sp.s1, sp.absD);
        if (i > 0) {
          const prev = merged[i - 1];
          const stepS = sp.s0;
          const maxAllowed = checkVert(
            stepS,
            Math.max(prev.absD, sp.absD),
          );
          if (prev.absD > maxAllowed) prev.absD = maxAllowed;
          if (sp.absD > maxAllowed) sp.absD = maxAllowed;
        }
      }

      if (!isSplit || sMid === null) {
        const pts = [{ s: sStart, d: 0, kind: "MAIN_T" }];
        for (let i = 0; i < merged.length; i++) {
          const sp = merged[i];
          pts.push({ s: sp.s0, d: side * sp.absD, kind: "CORNER_90" });
          pts.push({ s: sp.s1, d: side * sp.absD, kind: "CORNER_90" });
        }
        pts.push({ s: sEnd, d: 0, kind: "MAIN_T" });

        const expObj = {
          id: `EXP_${labelPrefix}`,
          label: `Via Expressa ${labelPrefix}`,
          side,
          waypoints: pts,
        };
        this.expressways.push(expObj);
        this.addPolylineToExpGraph(pts, expObj);
      } else {
        let midIdx = merged.findIndex(
          (sp) => sMid >= sp.s0 && sMid <= sp.s1,
        );
        if (midIdx < 0) midIdx = Math.floor(merged.length / 2);
        const midD = side * merged[midIdx].absD;

        const ptsWest = [{ s: sStart, d: 0, kind: "MAIN_T" }];
        for (let i = 0; i <= midIdx; i++) {
          const sp = merged[i];
          ptsWest.push({
            s: sp.s0,
            d: side * sp.absD,
            kind: "CORNER_90",
          });
          if (i < midIdx) {
            ptsWest.push({
              s: sp.s1,
              d: side * sp.absD,
              kind: "CORNER_90",
            });
          }
        }
        ptsWest.push({ s: sMid, d: midD, kind: "EXP_T" });
        ptsWest.push({ s: sMid, d: 0, kind: "MAIN_T" });

        const ptsEast = [{ s: sMid, d: midD, kind: "EXP_T" }];
        for (let i = midIdx; i < merged.length; i++) {
          const sp = merged[i];
          if (i > midIdx) {
            ptsEast.push({
              s: sp.s0,
              d: side * sp.absD,
              kind: "CORNER_90",
            });
          }
          ptsEast.push({
            s: sp.s1,
            d: side * sp.absD,
            kind: "CORNER_90",
          });
        }
        ptsEast.push({ s: sEnd, d: 0, kind: "MAIN_T" });

        const expW = {
          id: `EXP_${labelPrefix}O`,
          label: `Via Expressa ${labelPrefix}-Oeste`,
          side,
          waypoints: ptsWest,
        };
        const expE = {
          id: `EXP_${labelPrefix}L`,
          label: `Via Expressa ${labelPrefix}-Leste`,
          side,
          waypoints: ptsEast,
        };
        this.expressways.push(expW, expE);
        this.addPolylineToExpGraph(ptsWest, expW);
        this.addPolylineToExpGraph(ptsEast, expE);
      }
    };

    buildSideCorridor(-1, northSplit, northSplit ? "N" : "Norte");
    buildSideCorridor(1, southSplit, southSplit ? "S" : "Sul");

    this.finalizeExpGraph();
  }

  getOrCreateExpNode(s, d, kind) {
    for (const n of this.expNodes) {
      if (Math.hypot(n.s - s, n.d - d) < 1.0) {
        if (kind === "EXP_T" || kind === "MAIN_T" || kind === "CROSS_4") {
          n.kind = kind;
        }
        return n;
      }
    }
    const w =
      this.mainOrientation === "H" ? { x: s, y: d } : { x: d, y: s };
    const node = {
      id: `EN_${this.expNodes.length + 1}`,
      s,
      d,
      x: w.x,
      y: w.y,
      kind,
      connections: [],
    };
    this.expNodes.push(node);
    return node;
  }

  addPolylineToExpGraph(waypoints, expObj) {
    const clean = [];
    for (const pt of waypoints) {
      if (clean.length >= 2) {
        const p0 = clean[clean.length - 2];
        const p1 = clean[clean.length - 1];
        const collinear =
          (Math.abs(p0.s - p1.s) < 0.5 && Math.abs(p1.s - pt.s) < 0.5) ||
          (Math.abs(p0.d - p1.d) < 0.5 && Math.abs(p1.d - pt.d) < 0.5);
        if (collinear && p1.kind !== "EXP_T") {
          clean[clean.length - 1] = pt;
          continue;
        }
      }
      clean.push(pt);
    }

    const branches = this.getIntersections();

    for (let i = 0; i < clean.length - 1; i++) {
      const pA = clean[i];
      const pB = clean[i + 1];
      const isHoriz = Math.abs(pA.d - pB.d) < 0.5;

      const splits = [];
      if (isHoriz) {
        const minS = Math.min(pA.s, pB.s);
        const maxS = Math.max(pA.s, pB.s);
        for (const inter of branches) {
          const sameSide =
            (inter.dir > 0 && pA.d > 0) || (inter.dir < 0 && pA.d < 0);
          if (
            sameSide &&
            inter.mainPos > minS + 50 &&
            inter.mainPos < maxS - 50
          ) {
            splits.push({
              s: inter.mainPos,
              d: pA.d,
              kind: "CROSS_4",
              inter,
            });
          }
        }
        splits.sort((u, v) => (pB.s > pA.s ? u.s - v.s : v.s - u.s));
      }

      const chain = [pA, ...splits, pB];
      for (let k = 0; k < chain.length - 1; k++) {
        const a = chain[k];
        const b = chain[k + 1];
        const nodeA = this.getOrCreateExpNode(a.s, a.d, a.kind);
        const nodeB = this.getOrCreateExpNode(b.s, b.d, b.kind);
        if (a.kind === "CROSS_4") nodeA.branch = a.inter;
        if (b.kind === "CROSS_4") nodeB.branch = b.inter;

        this.createExpSegment(nodeA, nodeB, expObj);
      }
    }
  }

  createExpSegment(nodeA, nodeB, expObj) {
    const ds = nodeB.s - nodeA.s;
    const dd = nodeB.d - nodeA.d;
    const length = Math.hypot(ds, dd);
    if (length < 10) return;

    const us = ds / length;
    const ud = dd / length;
    const isH = this.mainOrientation === "H";
    const ux = isH ? us : ud;
    const uy = isH ? ud : us;

    const segIdx = this.expSegments.length;
    const seg = {
      id: `ES_${segIdx + 1}`,
      index: segIdx,
      expId: expObj.id,
      nodeA,
      nodeB,
      length,
      us,
      ud,

      ux,
      uy,
      nx: -uy,
      ny: ux,
      isHorizLocal: Math.abs(ud) < 0.01,
      trimA: 0,
      trimB: 0,
      uTurns: [],
    };

    this.expSegments.push(seg);
    nodeA.connections.push({
      seg,
      otherNode: nodeB,
      segDirFromNode: 1,
      us,
      ud,
    });
    nodeB.connections.push({
      seg,
      otherNode: nodeA,
      segDirFromNode: -1,
      us: -us,
      ud: -ud,
    });
  }

  finalizeExpGraph() {
    this.expMainJunctions = [];
    this.expBranchCrossings = [];

    for (const node of this.expNodes) {
      if (node.kind === "MAIN_T") {
        node.side = node.connections[0]
          ? node.connections[0].ud >= 0
            ? 1
            : -1
          : 1;
        node.trimExp =
          this.mainHalfRoadway + CONSTANTS.FILLET_RADIUS + 2.0;
        node.trimMain =
          CONSTANTS.EXP_HALF_ROADWAY + CONSTANTS.FILLET_RADIUS + 2.0;
        this.expMainJunctions.push({
          node,
          type: "EXPRESSWAY",
          mainPos: node.s,
          dir: node.side,
          halfRoadway: CONSTANTS.EXP_HALF_ROADWAY,
          lanesPerDir: CONSTANTS.EXP_LANES_PER_DIR,
        });
      } else if (node.kind === "CROSS_4" && node.branch) {
        node.trimExp =
          node.branch.halfRoadway + CONSTANTS.FILLET_RADIUS + 2.0;
        node.trimBranch =
          CONSTANTS.EXP_HALF_ROADWAY + CONSTANTS.FILLET_RADIUS + 2.0;
        this.expBranchCrossings.push(node);
      } else if (node.kind === "EXP_T") {
        node.trimExp =
          CONSTANTS.EXP_HALF_ROADWAY + CONSTANTS.FILLET_RADIUS + 2.0;

        for (const c of node.connections) {
          const hasCollinearOpposite = node.connections.some(
            (o) => o !== c && c.us * o.us + c.ud * o.ud < -0.9,
          );
          c.isBar = hasCollinearOpposite;
        }
      } else {
        node.trimExp = CONSTANTS.EXP_CORNER_TRIM;
        if (node.connections.length === 2) {
          const c1 = node.connections[0];
          const c2 = node.connections[1];
          const trim = node.trimExp;
          node.cornerGeom = {
            c1,
            c2,
            trim,

            centerS: node.s + (c1.us + c2.us) * trim,
            centerD: node.d + (c1.ud + c2.ud) * trim,
            a1: Math.atan2(-c2.ud, -c2.us),
            a2: Math.atan2(-c1.ud, -c1.us),
            anticlockwise: c2.us * c1.ud - c2.ud * c1.us < 0,
          };
        }
      }

      for (const c of node.connections) {
        const trimVal = node.trimExp || CONSTANTS.EXP_CORNER_TRIM;
        if (c.segDirFromNode === 1) c.seg.trimA = trimVal;
        else c.seg.trimB = trimVal;
      }
    }

    for (const seg of this.expSegments) {
      const usableStart = seg.trimA + 300;
      const usableEnd = seg.length - seg.trimB - 300;
      const usableLen = usableEnd - usableStart;
      if (usableLen < 450) continue;

      const spacing = CONSTANTS.EXP_UTURN_SPACING;
      const count = Math.max(1, Math.floor(usableLen / spacing));
      const step = usableLen / (count + 1);

      for (let i = 1; i <= count; i++) {
        const rProb = SeededRNG.hash2D(
          this.seedHash,
          seg.index * 19 + i,
          707,
        );
        if (rProb > 0.85) continue;
        const rJit = SeededRNG.hash2D(
          this.seedHash,
          seg.index * 31 + i,
          809,
        );
        const posT =
          usableStart +
          i * step +
          (rJit - 0.5) * Math.min(260, step * 0.35);
        if (
          posT > seg.trimA + 180 &&
          posT < seg.length - seg.trimB - 180
        ) {
          seg.uTurns.push({
            id: `EU_${seg.id}_${i}`,
            seg,
            t: posT,
            length: 30,
          });
        }
      }
      seg.uTurns.sort((a, b) => a.t - b.t);
    }
  }

  getUTurnsInRange(minS, maxS) {
    const spacing = CONSTANTS.UTURN_SPACING;
    const startIdx = Math.floor(minS / spacing) - 1;
    const endIdx = Math.ceil(maxS / spacing) + 1;
    const list = [];

    for (let idx = startIdx; idx <= endIdx; idx++) {
      if (this.uTurnCache.has(idx)) {
        const cached = this.uTurnCache.get(idx);
        if (cached) list.push(cached);
        continue;
      }

      const r1 = SeededRNG.hash2D(this.seedHash, idx, 101);
      const r2 = SeededRNG.hash2D(this.seedHash, idx, 202);

      if (r1 > 0.78) {
        this.uTurnCache.set(idx, null);
        continue;
      }

      const jitter = (r2 - 0.5) * (spacing * 0.42);
      const centerPos = idx * spacing + jitter;

      if (Math.abs(centerPos) < 120) {
        this.uTurnCache.set(idx, null);
        continue;
      }

      const secClearance = this.secondary
        ? this.secondary.halfRoadway + CONSTANTS.FILLET_RADIUS + 140
        : 0;
      const terClearance = this.tertiary
        ? this.tertiary.halfRoadway + CONSTANTS.FILLET_RADIUS + 140
        : 0;
      const conflictSec =
        this.secondary &&
        Math.abs(centerPos - this.secondary.mainPos) < secClearance;
      const conflictTer =
        this.tertiary &&
        Math.abs(centerPos - this.tertiary.mainPos) < terClearance;
      const conflictExp = this.expMainJunctions.some(
        (mj) =>
          Math.abs(centerPos - mj.mainPos) <
          CONSTANTS.EXP_HALF_ROADWAY + CONSTANTS.FILLET_RADIUS + 140,
      );
      const conflictAve = this.aveMainCrossings.some(
        (ac) =>
          Math.abs(centerPos - ac.mainPos) <
          ac.halfRoadway + CONSTANTS.FILLET_RADIUS + 140,
      );

      if (conflictSec || conflictTer || conflictExp || conflictAve) {
        this.uTurnCache.set(idx, null);
        continue;
      }

      const uTurn = {
        id: `uturn_${idx}`,
        index: idx,
        pos: centerPos,
        length: 34,
      };
      this.uTurnCache.set(idx, uTurn);
      list.push(uTurn);
    }

    return list;
  }

  getIntersections() {
    const list = [];
    if (this.secondary) list.push(this.secondary);
    if (this.tertiary) list.push(this.tertiary);
    return list;
  }

  getMainRoadJunctions() {
    return [
      ...this.getIntersections(),
      ...this.expMainJunctions,
      ...this.aveMainCrossings,
    ];
  }

  getHighwaySidewalkIntervals() {
    if (this._highwaySidewalkIntervals) {
      return this._highwaySidewalkIntervals;
    }

    const step = 25;
    const isValidUrbanNonGreen = (s, d) => {
      if (!this.isPointInsideCityWithMargin(s, d, 0)) return false;
      const z = this.zoneAt ? this.zoneAt(s, d) : null;
      return !z || z.cat !== "VERDE";
    };

    const mainSides = { "-1": [], 1: [] };
    for (const side of [-1, 1]) {
      const latD = side * (this.mainTotalHalfWidth + 1.0);
      let curStart = null;
      for (let s = -32000; s <= 32000; s += step) {
        const ok = isValidUrbanNonGreen(s, latD);
        if (ok && curStart === null) {
          curStart = s;
        } else if (!ok && curStart !== null) {
          mainSides[side].push({
            a: curStart,
            b: s - step,
            fadeA: true,
            fadeB: true,
          });
          curStart = null;
        }
      }
      if (curStart !== null) {
        mainSides[side].push({
          a: curStart,
          b: 32000,
          fadeA: true,
          fadeB: true,
        });
      }
    }

    const branches = this.getIntersections().map((br) => {
      const sides = { "-1": [], 1: [] };
      const startAbs = Math.ceil(this.mainTotalHalfWidth);
      for (const side of [-1, 1]) {
        const latS = br.mainPos + side * (br.totalHalfWidth + 1.0);
        let curStart = null;
        let prevD = null;
        for (let dAbs = startAbs; dAbs <= 32000; dAbs += step) {
          const d = br.dir * dAbs;
          const ok = isValidUrbanNonGreen(latS, d);
          if (ok && curStart === null) {
            curStart = d;
          } else if (!ok && curStart !== null) {
            const a = Math.min(curStart, prevD);
            const b = Math.max(curStart, prevD);
            const nearMainA =
              br.dir > 0 && Math.abs(a - this.mainTotalHalfWidth) <= step;
            const nearMainB =
              br.dir < 0 && Math.abs(b + this.mainTotalHalfWidth) <= step;
            sides[side].push({
              a,
              b,
              fadeA: !nearMainA,
              fadeB: !nearMainB,
            });
            curStart = null;
          }
          prevD = d;
        }
      }
      return { branch: br, sides };
    });

    this._highwaySidewalkIntervals = { main: mainSides, branches };
    return this._highwaySidewalkIntervals;
  }

  hasMainHighwaySidewalkAt(s, side) {
    const intervals = this.getHighwaySidewalkIntervals().main[side] || [];
    return intervals.some((iv) => s >= iv.a - 2 && s <= iv.b + 2);
  }

  hasBranchHighwaySidewalkAt(branch, d, side) {
    const bInfo = this.getHighwaySidewalkIntervals().branches.find(
      (b) => b.branch === branch,
    );
    if (!bInfo) return false;
    const intervals = bInfo.sides[side] || [];
    return intervals.some((iv) => d >= iv.a - 2 && d <= iv.b + 2);
  }

  hasCrossRoadSidewalk(node, conn) {
    if (node.kind === "EXP_AVE_CROSS" || node.kind === "EXP_AVE_T") {
      return true;
    }
    if (node.kind === "MAIN_AVE_CROSS" || node.kind === "MAIN_AVE_T") {
      const side = conn.ud >= 0 ? 1 : -1;
      return this.hasMainHighwaySidewalkAt(node.s, side);
    }
    if (
      (node.kind === "BRANCH_AVE_CROSS" ||
        node.kind === "BRANCH_AVE_T") &&
      node.branch
    ) {
      const side = conn.us >= 0 ? 1 : -1;
      return this.hasBranchHighwaySidewalkAt(node.branch, node.d, side);
    }
    return false;
  }

  getDirectionName(orientation, dirSign) {
    if (orientation === "H") {
      return dirSign > 0 ? "Sul (Baixo)" : "Norte (Cima)";
    } else {
      return dirSign > 0 ? "Leste (Direita)" : "Oeste (Esquerda)";
    }
  }
}
