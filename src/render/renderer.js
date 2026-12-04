import { CONSTANTS, LANE_K } from "../core/global_constants.js";
import { SeededRNG } from "../core/math_utils.js";
import { PERSPECTIVE, FaceCuller, ViewportCuller } from "../core/perspective.js";
import { AVENUE_CONFIGS, ZONE_CATEGORIES, SOCIOECONOMIC_ZONES, NPC_CONFIG, ROAD_IDENTITY } from "../core/world_defs.js";
import { Environment, light } from "./environment.js";
import { TextureGenerator, SPRITE_DEFS, MaterialLibrary, SpriteRenderer } from "./materials.js";
import { UrbanPropsBuilder } from "../systems/urban_props_builder.js";
import { PlayerModel3DRenderer } from "./player_model_3d.js";

export class Renderer {
  constructor(
    canvas,
    radarCanvas,
    worldConfig,
    chunkManager,
    navNetwork,
    trafficAI,
    pedNetwork,
    pedAI,
    camera,
    player,
    environment,
  ) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: false });
    this.radarCanvas = radarCanvas;
    this.radarCache = null;
    this.radarCacheRadius = null;
    this.rctx = radarCanvas.getContext("2d");
    this.config = worldConfig;
    this.chunks = chunkManager;
    this.nav = navNetwork;
    this.traffic = trafficAI;
    this.pedNet = pedNetwork;
    this.pedAI = pedAI;
    this.camera = camera;
    this.player = player;
    this.env = environment;
    this.crashFX = null;

    this.culler = new ViewportCuller();

    this.debugLayers = {
      enabled: false,
      network: true,
      chunks: true,
      vehicles: true,
      idm: true,
      labels: true,
    };

    this.tapeMeasure = {
      pointA: null,
      pointB: null,
      hoverWorld: null,
    };

    this.radarRadiusMeters = 35000;
    this.inspectedVehicleId = null;
    this.grassPattern = TextureGenerator.createGrassPattern(this.ctx);
    this.grassGridPattern = TextureGenerator.createGrassGridPattern(
      this.ctx,
    );
    this.asphaltPattern = TextureGenerator.createAsphaltPattern(this.ctx);
    this.materials = new MaterialLibrary(this.ctx);
    this.sprites = new SpriteRenderer(this.materials);
    this.playerModel = new PlayerModel3DRenderer(this);

    this._drawPool = [];
    this._drawActive = [];
    this._sidewalkTransCache = new Map();
    this._depthSortFn = (a, b) => a.depth - b.depth;
  }

  mat(key) {
    return this.materials.get(key, this.camera.zoom);
  }

  spr(category, name, opts) {
    return this.sprites.draw(this.ctx, category, name, {
      scale: this.camera.getScale(),
      zoom: this.camera.zoom,
      ...opts,
    });
  }

  getVisualZoom() {
    return this.camera.getVisualZoom();
  }

  drawAnchoredDashedLine(ctx, x1, y1, x2, y2, dashArray) {
    const period = dashArray[0] + dashArray[1];
    const isHorizontalSeg = Math.abs(y2 - y1) < 1e-6;
    const isVerticalSeg = Math.abs(x2 - x1) < 1e-6;
    let phase = 0;
    if (isHorizontalSeg) {
      const startCoord = Math.min(x1, x2);
      phase = ((startCoord % period) + period) % period;
      if (x2 < x1) phase = -phase;
    } else if (isVerticalSeg) {
      const startCoord = Math.min(y1, y2);
      phase = ((startCoord % period) + period) % period;
      if (y2 < y1) phase = -phase;
    }

    ctx.setLineDash(dashArray);
    ctx.lineDashOffset = phase;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineDashOffset = 0;
  }

  render(width, height) {
    FaceCuller.resetStats();
    const ctx = this.ctx;
    const scale = this.camera.getScale();
    const isH = this.config.mainOrientation === "H";

    this.culler.update(this.camera, width, height, isH);
    const { viewHalfW, viewHalfH } = this.camera.getWorldViewBounds(
      width,
      height,
    );

    if (this.env) {
      this.env.beginFrame(ctx, width, height);
    }

    ctx.save();
    ctx.fillStyle = "#2d5228";
    ctx.fillRect(0, 0, width, height);

    ctx.translate(width * 0.5, height * 0.5);
    ctx.scale(scale, scale);
    PERSPECTIVE.applyCanvasTransform(ctx);
    ctx.translate(-this.camera.x, -this.camera.y);

    if (this.env) {
      this.env.setWorldTransform(ctx);
    }

    this.renderTerrain(ctx, viewHalfW, viewHalfH);

    this.renderRoadInfrastructure(ctx, viewHalfW, viewHalfH);

    this.renderCityBoundary(ctx, scale);

    if (this.crashFX) {
      this.crashFX.renderGroundMarks(ctx, this.culler);
    }

    if (this.debugLayers.enabled) {
      if (this.debugLayers.chunks) this.renderDebugChunks(ctx, scale);
      if (this.debugLayers.network)
        this.renderDebugNetwork(ctx, viewHalfW, viewHalfH);
    }

    this.renderDepthSortedWorld(ctx, viewHalfW, viewHalfH);

    if (this.crashFX) {
      this.crashFX.renderParticles(ctx, this.culler);
    }

    this.renderEnvironmentLights(ctx, viewHalfW, viewHalfH);

    if (this.debugLayers.enabled || this.inspectedVehicleId !== null) {
      this.renderDebugVehicles(ctx);
    }

    ctx.restore();

    if (this.env) {
      this.env.renderLightingOverlay(ctx, width, height);
    }

    this.renderTapeMeasure(ctx, width, height);
    this.renderRadar();
  }

  renderEnvironmentLights(ctx, viewHalfW, viewHalfH) {
    const env = this.env;
    if (!env || env.streetLightFactor <= 0.02) return;

    const sl = env.streetLightFactor;
    const cfg = this.config;
    const isH = cfg.mainOrientation === "H";
    const t = cfg.busTerminal;
    if (!t || !t.apron) return;

    const minS =
      (isH ? this.camera.x - viewHalfW : this.camera.y - viewHalfH) - 80;
    const maxS =
      (isH ? this.camera.x + viewHalfW : this.camera.y + viewHalfH) + 80;
    const minD =
      (isH ? this.camera.y - viewHalfH : this.camera.x - viewHalfW) - 80;
    const maxD =
      (isH ? this.camera.y + viewHalfH : this.camera.x + viewHalfW) + 80;

    if (
      t.apron.sMax < minS ||
      t.apron.sMin > maxS ||
      t.apron.dMax < minD ||
      t.apron.dMin > maxD
    ) {
      return;
    }

    const wx = isH ? t.s : t.d;
    const wy = isH ? t.d : t.s;

    ctx.save();
    if (!isH) ctx.transform(0, 1, 1, 0, 0, 0);

    light(0.75 * sl, "#38bdf8", "cube", 0, 60, {
      ctx,
      x: t.s,
      y: t.d,
      groundX: wx,
      groundY: wy,
      z: 7.5,
      depth: PERSPECTIVE.getDepthWorld(wx, wy),
      ownerId: "TERMINAL_1",
      width: (t.apron.sMax - t.apron.sMin) * 1.1,
      height: (t.apron.dMax - t.apron.dMin) * 1.1,
      bloom: 0.22,
    });

    ctx.restore();
  }


  drawExtrudedBox(ctx, x, y, w, h, zBase, zTop, ext, colors) {
    const dz = zTop - zBase;
    const scale = this.camera.getScale();
    const mask = FaceCuller.getBoxFaceMask(ext, dz, scale, w, h);
    if (mask === 0) return;

    const bx0 = x + ext.x * zBase;
    const by0 = y + ext.y * zBase;
    const tx0 = x + ext.x * zTop;
    const ty0 = y + ext.y * zTop;

    if (mask & FaceCuller.SHADOW && colors.shadow && zBase < 0.25) {
      ctx.fillStyle = colors.shadow;
      ctx.fillRect(x + 1.4, y + 1.4, w, h);
    }

    if (mask & FaceCuller.POS_Y) {
      ctx.fillStyle = colors.front;
      ctx.beginPath();
      ctx.moveTo(bx0, by0 + h);
      ctx.lineTo(bx0 + w, by0 + h);
      ctx.lineTo(tx0 + w, ty0 + h);
      ctx.lineTo(tx0, ty0 + h);
      ctx.closePath();
      ctx.fill();
    } else if (mask & FaceCuller.NEG_Y) {
      ctx.fillStyle = colors.front;
      ctx.beginPath();
      ctx.moveTo(bx0, by0);
      ctx.lineTo(bx0 + w, by0);
      ctx.lineTo(tx0 + w, ty0);
      ctx.lineTo(tx0, ty0);
      ctx.closePath();
      ctx.fill();
    }

    if (mask & FaceCuller.NEG_X) {
      ctx.fillStyle = colors.side;
      ctx.beginPath();
      ctx.moveTo(bx0, by0);
      ctx.lineTo(bx0, by0 + h);
      ctx.lineTo(tx0, ty0 + h);
      ctx.lineTo(tx0, ty0);
      ctx.closePath();
      ctx.fill();
    } else if (mask & FaceCuller.POS_X) {
      ctx.fillStyle = colors.side;
      ctx.beginPath();
      ctx.moveTo(bx0 + w, by0);
      ctx.lineTo(bx0 + w, by0 + h);
      ctx.lineTo(tx0 + w, ty0 + h);
      ctx.lineTo(tx0 + w, ty0);
      ctx.closePath();
      ctx.fill();
    }

    if (mask & FaceCuller.TOP) {
      ctx.fillStyle = colors.top;
      ctx.fillRect(tx0, ty0, w, h);
      if (mask & FaceCuller.STROKE && colors.stroke) {
        ctx.strokeStyle = colors.stroke;
        ctx.lineWidth = 0.25;
        ctx.strokeRect(tx0, ty0, w, h);
      }
    }
  }

  drawBox3DFaces(ctx, x, y, w, h, zBase, zTop, ext, faces) {
    const dz = zTop - zBase;
    if (dz <= 0.001) return;

    const scale = this.camera.getScale();
    const mask = FaceCuller.getBoxFaceMask(ext, dz, scale, w, h);
    if (mask === 0) return;

    const tx0 = x + ext.x * zTop;
    const ty0 = y + ext.y * zTop;
    const allowFaceClip =
      !faces.noClip && scale * Math.max(w, h) > 22 && scale * dz > 5;

    if (mask & FaceCuller.SHADOW && faces.shadow && zBase < 0.35) {
      ctx.fillStyle = faces.shadow;
      ctx.beginPath();
      ctx.roundRect(x + 0.28, y + 0.28, w, h, faces.radius || 0.45);
      ctx.fill();
    }

    const drawFace = (ox, oy, ux, uy, faceW, faceFn, fallbackColor) => {
      if (!faceFn && !fallbackColor) return;
      ctx.save();
      ctx.transform(ux, uy, -ext.x, -ext.y, ox, oy);
      if (allowFaceClip) {
        ctx.beginPath();
        ctx.rect(0, 0, faceW, dz);
        ctx.clip();
      }
      if (fallbackColor) {
        ctx.fillStyle = fallbackColor;
        ctx.fillRect(0, 0, faceW, dz);
      }
      if (faceFn) faceFn(ctx, faceW, dz);
      ctx.restore();
    };

    if (mask & FaceCuller.POS_Y) {
      drawFace(tx0, ty0 + h, 1, 0, w, faces.right, faces.rightColor);
    } else if (mask & FaceCuller.NEG_Y) {
      drawFace(tx0 + w, ty0, -1, 0, w, faces.left, faces.leftColor);
    }

    if (mask & FaceCuller.NEG_X) {
      drawFace(tx0, ty0, 0, 1, h, faces.back, faces.backColor);
    } else if (mask & FaceCuller.POS_X) {
      drawFace(tx0 + w, ty0 + h, 0, -1, h, faces.front, faces.frontColor);
    }

    if (mask & FaceCuller.TOP) {
      if (!faces.topClip && !faces.top && faces.topColor) {
        ctx.fillStyle = faces.topColor;
        ctx.fillRect(tx0, ty0, w, h);
      } else {
        ctx.save();
        ctx.translate(tx0, ty0);
        if (faces.topClip === true) {
          ctx.beginPath();
          ctx.rect(0, 0, w, h);
          ctx.clip();
        }
        if (faces.topColor) {
          ctx.fillStyle = faces.topColor;
          ctx.fillRect(0, 0, w, h);
        }
        if (faces.top) faces.top(ctx, w, h);
        ctx.restore();
      }
    }
  }

  renderDepthSortedWorld(ctx, viewHalfW, viewHalfH) {
    const cfg = this.config;
    const isH = cfg.mainOrientation === "H";
    const scale = this.camera.getScale();
    const visZoom = this.getVisualZoom();
    const lod = visZoom < 0.018 ? 0 : visZoom < 0.06 ? 1 : 2;

    const active = this._drawActive;
    const pool = this._drawPool;
    active.length = 0;
    let poolIdx = 0;

    const pushItem = (depth, kind, ref) => {
      let item = pool[poolIdx];
      if (!item) {
        item = { depth: 0, kind: 0, ref: null };
        pool.push(item);
      }
      poolIdx++;
      item.depth = depth;
      item.kind = kind;
      item.ref = ref;
      active.push(item);
    };

    if (lod >= 2) {
      const bSD = this.culler.getSDBounds(2, 48);
      const visBlocks = cfg.blockGrid.queryBox(
        bSD.minS,
        bSD.maxS,
        bSD.minD,
        bSD.maxD,
      );
      for (let bi = 0; bi < visBlocks.length; bi++) {
        const blk = visBlocks[bi];
        if (!blk.buildings || blk.buildings.length === 0) continue;
        if (
          !this.culler.isSDBoxVisible(
            blk.sMin,
            blk.sMax,
            blk.dMin,
            blk.dMax,
            48,
          )
        ) {
          continue;
        }

        for (let j = 0; j < blk.buildings.length; j++) {
          const bd = blk.buildings[j];
          let c3d = bd._3d;
          if (!c3d) {
            const zCfg =
              ZONE_CATEGORIES[blk.cat] || ZONE_CATEGORIES.RESIDENCIAL;
            const socioCfg =
              SOCIOECONOMIC_ZONES[blk.socioeconomicZone] ||
              SOCIOECONOMIC_ZONES.MEDIA;
            const maxFloors = socioCfg.buildingHints.maxFloors || 4;
            const hHash = SeededRNG.hash2D(
              cfg.seedHash,
              Math.round(bd.s),
              Math.round(bd.d),
            );
            const floors =
              blk.cat === "INDUSTRIAL"
                ? 1 + Math.floor(hHash * 2)
                : 1 + Math.floor(Math.pow(hHash, 1.35) * maxFloors);
            const heightM = Math.min(48, floors * 3.1 + 1.8);
            const bx = isH ? bd.s : bd.d;
            const by = isH ? bd.d : bd.s;
            const bw = isH ? bd.w : bd.h;
            const bh = isH ? bd.h : bd.w;

            c3d = {
              bx,
              by,
              bw,
              bh,
              cx: bx + bw * 0.5,
              cy: by + bh * 0.5,
              zTop: 0.22 + heightM,
              colors: {
                shadow: "rgba(0,0,0,0.28)",
                front: "#334155",
                side: "#475569",
                top: zCfg.buildingFill,
                stroke: "rgba(15, 23, 42, 0.35)",
              },
            };
            bd._3d = c3d;
          }

          if (
            (c3d.bw * scale < 0.6 &&
              c3d.bh * scale < 0.6 &&
              c3d.zTop * PERSPECTIVE.SIN_PITCH * scale < 0.6) ||
            !this.culler.isBoxVisible(
              c3d.bx,
              c3d.by,
              c3d.bx + c3d.bw,
              c3d.by + c3d.bh,
              c3d.zTop,
            )
          ) {
            FaceCuller.stats.culledObjects++;
            continue;
          }
          pushItem(PERSPECTIVE.getDepthWorld(c3d.cx, c3d.cy), 0, c3d);
        }
      }
    }

    const t = cfg.busTerminal;
    if (t && t.building) {
      const bldg = t.building;
      const bx = isH ? bldg.sMin : bldg.dMin;
      const by = isH ? bldg.dMin : bldg.sMin;
      const bw = isH ? bldg.sMax - bldg.sMin : bldg.dMax - bldg.dMin;
      const bh = isH ? bldg.dMax - bldg.dMin : bldg.sMax - bldg.sMin;
      if (this.culler.isBoxVisible(bx, by, bx + bw, by + bh, 7.2)) {
        pushItem(
          PERSPECTIVE.getDepthWorld(bx + bw * 0.5, by + bh * 0.5),
          1,
          { bx, by, bw, bh },
        );
      }
    }

    const hasHeadlights = this.env && this.env.headlightFactor > 0.02;
    const vehLightPad = hasHeadlights ? 28 : 1;
    const vehicles = this.traffic.vehicles;
    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      if (v.isMountedOnTowTruck) continue; // <-- ADICIONE ESTA LINHA
      const rPad = Math.max(v.length, v.width) * 0.55 + vehLightPad;
      if (
        !this.culler.isBoxVisible(
          v.x - rPad,
          v.y - rPad,
          v.x + rPad,
          v.y + rPad,
          v.bodyH + (v.cabinH || 0),
        )
      ) {
        continue;
      }
      pushItem(PERSPECTIVE.getDepthWorld(v.x, v.y), 2, v);
    }

    if (this.pedAI && this.pedAI.npcs.length > 0) {
      const npcs = this.pedAI.npcs;
      for (let i = 0; i < npcs.length; i++) {
        const npc = npcs[i];
        if (!this.culler.isPointVisible(npc.x, npc.y, 1.5, 1.8)) {
          continue;
        }
        pushItem(PERSPECTIVE.getDepthWorld(npc.x, npc.y), 3, npc);
      }
    }

    if (
      this.culler.isPointVisible(this.player.x, this.player.y, 4, 2.5)
    ) {
      pushItem(
        PERSPECTIVE.getDepthWorld(this.player.x, this.player.y),
        4,
        this.player,
      );
    }

    if (lod >= 1 && cfg.propGrid) {
      const hasStreetLights =
        this.env && this.env.streetLightFactor > 0.02;
      const queryPad = hasStreetLights ? 36 : 8;
      const pWB = this.culler.getWorldBounds(queryPad, 12);
      const visProps = cfg.propGrid.queryBox(
        pWB.minX,
        pWB.maxX,
        pWB.minY,
        pWB.maxY,
      );
      for (let i = 0; i < visProps.length; i++) {
        const p = visProps[i];
        const pPad = hasStreetLights ? p.cullPad || 18 : 5;
        const pZ = p.sprite.heightM || 10;
        if (!this.culler.isPointVisible(p.x, p.y, pPad, pZ)) continue;
        pushItem(PERSPECTIVE.getDepthWorld(p.x, p.y), 5, p);
      }
    }

    const signSD = this.culler.getSDBounds(8, 5);
    if (visZoom >= 0.06 && signSD.maxS - signSD.minS <= 35000) {
      const halfW = cfg.mainTotalHalfWidth;
      const roadClear =
        CONSTANTS.FILLET_RADIUS + CONSTANTS.BORDER_WIDTH + 3.0;
      const junctions = cfg.getMainRoadJunctions();
      const inters = cfg.getIntersections();

      const pushSign = (name, s, side, label, seed) => {
        const dd = side * (halfW + 1.2);
        const wx = isH ? s : dd;
        const wy = isH ? dd : s;
        if (!this.culler.isPointVisible(wx, wy, 7, 5)) return;
        pushItem(PERSPECTIVE.getDepthWorld(wx, wy), 6, {
          name,
          wx,
          wy,
          ang: isH ? 0 : Math.PI * 0.5,
          label,
          seed,
        });
      };

      const firstKm = Math.ceil(signSD.minS / 1000) * 1000;
      for (let s = firstKm; s <= signSD.maxS; s += 1000) {
        const blocked = junctions.some(
          (j) =>
            j.dir === 1 &&
            Math.abs(s - j.mainPos) < j.halfRoadway + roadClear + 2.2,
        );
        if (!blocked) {
          const km = Math.round(s / 1000);
          pushSign("kmMarker", s, 1, `KM ${km}`, km);
        }
      }

      const signGapS = (name, hw) =>
        hw + roadClear + SPRITE_DEFS.signs[name].w * 0.5;
      for (const inter of inters) {
        const name =
          inter.type === "SECONDARY"
            ? "junctionSecondary"
            : "junctionTertiary";
        const s = inter.mainPos - signGapS(name, inter.halfRoadway);
        if (s >= signSD.minS - 12 && s <= signSD.maxS + 12) {
          pushSign(
            name,
            s,
            inter.dir,
            inter.type === "SECONDARY" ? "SECUNDÁRIA" : "TERCIÁRIA",
            Math.round(inter.mainPos),
          );
        }
      }
      for (const mj of cfg.expMainJunctions) {
        const s = mj.mainPos - signGapS("expressway", mj.halfRoadway);
        if (s >= signSD.minS - 12 && s <= signSD.maxS + 12) {
          pushSign(
            "expressway",
            s,
            mj.dir,
            "EXPRESSA",
            Math.round(mj.mainPos),
          );
        }
      }
    }

    active.sort(this._depthSortFn);

    const extObj = { x: PERSPECTIVE.EXT_X, y: PERSPECTIVE.EXT_Y };
    for (let i = 0; i < active.length; i++) {
      const item = active[i];
      if (item.kind === 0) {
        const c3d = item.ref;
        if (this.env) {
          const bid = `B_${i}`;
          this.env.setContextObject(item.depth, bid);
          this.env.registerBoxOccluder(
            c3d.bx,
            c3d.by,
            c3d.bw,
            c3d.bh,
            0.22,
            c3d.zTop,
            item.depth,
            bid,
            true,
          );
        }
        this.drawExtrudedBox(
          ctx,
          c3d.bx,
          c3d.by,
          c3d.bw,
          c3d.bh,
          0.22,
          c3d.zTop,
          extObj,
          c3d.colors,
        );
      } else if (item.kind === 2) {
        const v = item.ref;
        if (this.env) {
          const vid = `V_${v.id}`;
          this.env.setContextObject(item.depth, vid);
          if (v.bodyH >= 0.7) {
            this.env.registerOrientedOccluder(
              v.x,
              v.y,
              v.length,
              v.width,
              v.angle,
              0.08,
              v.bodyH + (v.cabinH || 0),
              item.depth,
              vid,
              v.bodyH >= 2.0,
            );
          }
        }
        this.drawSingleVehicle3Q(ctx, v);
      } else if (item.kind === 3) {
        this.drawSingleNPC3Q(ctx, item.ref);
      } else if (item.kind === 4) {
        if (this.env) this.env.setContextObject(item.depth, "PLAYER");
        this.renderPlayer(ctx);
      } else if (item.kind === 1) {
        const { bx, by, bw, bh } = item.ref;
        const termH = 7.2;
        if (this.env) {
          this.env.setContextObject(item.depth, "TERMINAL_1");
          this.env.registerBoxOccluder(
            bx,
            by,
            bw,
            bh,
            0.25,
            termH,
            item.depth,
            "TERMINAL_1",
            true,
          );
        }
        this.drawExtrudedBox(ctx, bx, by, bw, bh, 0.25, termH, extObj, {
          shadow: "rgba(0,0,0,0.32)",
          front: "#0f172a",
          side: "#1e293b",
          top: "#334155",
          stroke: "#94a3b8",
        });
        const rx = bx + PERSPECTIVE.EXT_X * termH;
        const ry = by + PERSPECTIVE.EXT_Y * termH;
        ctx.fillStyle = "#38bdf8";
        if (isH) {
          ctx.fillRect(rx + 8, ry + 1.2, bw - 16, 0.9);
          ctx.fillRect(rx + 8, ry + bh - 2.1, bw - 16, 0.9);
        } else {
          ctx.fillRect(rx + 1.2, ry + 8, 0.9, bh - 16);
          ctx.fillRect(rx + bw - 2.1, ry + 8, 0.9, bh - 16);
        }
        if (visZoom > 0.03) {
          ctx.fillStyle = "#f8fafc";
          ctx.font = "bold 4.2px Inter, sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(
            "TERMINAL RODOVIÁRIO CENTRAL",
            rx + bw * 0.5,
            ry + bh * 0.5,
          );
        }
      } else if (item.kind === 5) {
        if (this.env) this.env.setContextObject(item.depth, `P_${i}`);
        UrbanPropsBuilder.renderProp(ctx, item.ref, this, this.env);
      } else if (item.kind === 6) {
        if (this.env) this.env.setContextObject(item.depth, `SIGN_${i}`);
        this.drawRoadSign3D(ctx, item.ref);
      }

      if (this.env) this.env.setContextObject(null, null);
      item.ref = null;
    }
  }

  drawRoadSign3D(ctx, item) {
    const def = SPRITE_DEFS.signs[item.name];
    if (!def) return;

    const scale = this.camera.getScale();
    const screenW = def.w * scale;
    const detail = screenW >= 40 ? 2 : screenW >= 14 ? 1 : 0;

    const cosA = Math.cos(item.ang);
    const sinA = Math.sin(item.ang);
    const extX = PERSPECTIVE.EXT_X;
    const extY = PERSPECTIVE.EXT_Y;

    for (const px of def.postX) {
      const bx = item.wx + cosA * px;
      const by = item.wy + sinA * px;
      const tx = bx + extX * (def.legH + 0.15);
      const ty = by + extY * (def.legH + 0.15);

      ctx.strokeStyle = "rgba(0, 0, 0, 0.28)";
      ctx.lineWidth = def.postW;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(bx + 0.55, by + 0.45);
      ctx.stroke();

      ctx.fillStyle = "#475569";
      ctx.beginPath();
      ctx.arc(bx, by, def.postW * 0.85, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = "#cbd5e1";
      ctx.lineWidth = def.postW;
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(tx, ty);
      ctx.stroke();
    }

    const extLocal = {
      x: extX * cosA + extY * sinA,
      y: -extX * sinA + extY * cosA,
    };
    const thickness = 0.14;
    const zBase = def.legH;
    const zTop = def.legH + def.h;

    if (Environment.active) {
      Environment.active.registerOrientedOccluder(
        item.wx,
        item.wy,
        def.w,
        thickness,
        item.ang,
        zBase,
        zTop,
        PERSPECTIVE.getDepthWorld(item.wx, item.wy),
        null,
        false,
      );
    }

    const drawSignFace = (c, faceW, dz) => {
      c.fillStyle = "#e2e8f0";
      c.fillRect(0, 0, faceW, dz);
      c.fillStyle = detail >= 1 ? this.mat(def.face) : def.flat;
      c.fillRect(0.14, 0.14, faceW - 0.28, dz - 0.28);
      c.strokeStyle = "#f8fafc";
      c.lineWidth = 0.09;
      c.strokeRect(0.26, 0.26, faceW - 0.52, dz - 0.52);

      if (item.label && detail >= 2) {
        c.fillStyle = "#ffffff";
        c.font = `bold ${def.font}px ${def.family}`;
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText(item.label, faceW * 0.5, dz * 0.52);
      }
    };

    ctx.save();
    ctx.translate(item.wx, item.wy);
    ctx.rotate(item.ang);
    this.drawBox3DFaces(
      ctx,
      -def.w * 0.5,
      -thickness * 0.5,
      def.w,
      thickness,
      zBase,
      zTop,
      extLocal,
      {
        topColor: "#cbd5e1",
        frontColor: "#94a3b8",
        backColor: "#94a3b8",
        right: drawSignFace,
        left: drawSignFace,
      },
    );
    ctx.restore();
  }

  drawSingleVehicle3Q(ctx, v) {
    if (v.isMountedOnTowTruck && !v._drawFromTowTruck) return;
    if (v.spec && typeof v.spec.render === "function") {
      v.spec.render(ctx, v, this);
    }
  }

  drawSingleNPC3Q(ctx, npc) {
    const scale = this.camera.getScale();
    const r = Math.max(
      NPC_CONFIG.RADIUS_METERS,
      NPC_CONFIG.MIN_SCREEN_PX / scale,
    );
    const zHead = 1.65;

    ctx.save();
    ctx.fillStyle = "rgba(0, 0, 0, 0.36)";
    ctx.beginPath();
    ctx.ellipse(npc.x, npc.y, r * 1.15, r * 0.85, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = npc.color;
    ctx.lineWidth = r * 1.2;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(
      npc.x + PERSPECTIVE.EXT_X * 0.3,
      npc.y + PERSPECTIVE.EXT_Y * 0.3,
    );
    ctx.lineTo(
      npc.x + PERSPECTIVE.EXT_X * (zHead - 0.3),
      npc.y + PERSPECTIVE.EXT_Y * (zHead - 0.3),
    );
    ctx.stroke();

    ctx.fillStyle = npc.color;
    ctx.strokeStyle =
      npc.state === "WAIT_CROSSWALK" ? "#f43f5e" : "#0f172a";
    ctx.lineWidth = Math.max(0.08, 1.1 / scale);
    ctx.beginPath();
    ctx.arc(
      npc.x + PERSPECTIVE.EXT_X * zHead,
      npc.y + PERSPECTIVE.EXT_Y * zHead,
      r * 0.9,
      0,
      Math.PI * 2,
    );
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  renderSignageUpright(ctx, width, height, viewHalfW, viewHalfH) {
    if (this.getVisualZoom() < 0.08) return;
    const cfg = this.config;
    const isH = cfg.mainOrientation === "H";
    const scale = this.camera.getScale();
    const minS =
      (isH ? this.camera.x - viewHalfW : this.camera.y - viewHalfH) - 40;
    const maxS =
      (isH ? this.camera.x + viewHalfW : this.camera.y + viewHalfH) + 40;
    if (maxS - minS > 35000) return;

    const halfW = cfg.mainTotalHalfWidth;
    const roadClear =
      CONSTANTS.FILLET_RADIUS + CONSTANTS.BORDER_WIDTH + 3.0;
    const junctions = cfg.getMainRoadJunctions();
    const inters = cfg.getIntersections();

    const drawUprightSign = (name, s, side, label, seed) => {
      const dd = side * (halfW + 1.2);
      const wx = isH ? s : dd;
      const wy = isH ? dd : s;
      const p = PERSPECTIVE.worldToScreenOffset(
        wx - this.camera.x,
        wy - this.camera.y,
        0,
      );
      const sx = width * 0.5 + p.u * scale;
      const sy = height * 0.5 + p.v * scale;
      if (sx < -120 || sx > width + 120 || sy < -120 || sy > height + 120)
        return;

      ctx.save();
      ctx.translate(sx, sy);
      ctx.scale(scale, scale);
      this.spr("signs", name, {
        x: 0,
        y: 0,
        rot: 0,
        outward: 1,
        label,
        seed,
      });
      ctx.restore();
    };

    const firstKm = Math.ceil(minS / 1000) * 1000;
    for (let s = firstKm; s <= maxS; s += 1000) {
      const blocked = junctions.some(
        (j) =>
          j.dir === 1 &&
          Math.abs(s - j.mainPos) < j.halfRoadway + roadClear + 2.2,
      );
      if (!blocked) {
        const km = Math.round(s / 1000);
        drawUprightSign("kmMarker", s, 1, `KM ${km}`, km);
      }
    }

    const signGapS = (name, hw) =>
      hw + roadClear + SPRITE_DEFS.signs[name].w / 2;
    for (const inter of inters) {
      const name =
        inter.type === "SECONDARY"
          ? "junctionSecondary"
          : "junctionTertiary";
      const s = inter.mainPos - signGapS(name, inter.halfRoadway);
      if (s >= minS - 12 && s <= maxS + 12) {
        drawUprightSign(
          name,
          s,
          inter.dir,
          inter.type === "SECONDARY" ? "SECUNDÁRIA" : "TERCIÁRIA",
          Math.round(inter.mainPos),
        );
      }
    }
    for (const mj of cfg.expMainJunctions) {
      const s = mj.mainPos - signGapS("expressway", mj.halfRoadway);
      if (s >= minS - 12 && s <= maxS + 12) {
        drawUprightSign(
          "expressway",
          s,
          mj.dir,
          "EXPRESSA",
          Math.round(mj.mainPos),
        );
      }
    }
  }

  renderTapeMeasure(ctx, width, height) {
    const { pointA, pointB, hoverWorld } = this.tapeMeasure;
    if (!pointA) return;

    const target = pointB || hoverWorld;
    if (!target) return;

    const scale = this.camera.getScale();
    const toScreen = (pt) => {
      const p = PERSPECTIVE.worldToScreenOffset(
        pt.x - this.camera.x,
        pt.y - this.camera.y,
        0,
      );
      return {
        x: width * 0.5 + p.u * scale,
        y: height * 0.5 + p.v * scale,
      };
    };

    const pA = toScreen(pointA);
    const pB = toScreen(target);
    const isLocked = Boolean(pointB);

    const distMeters = Math.hypot(
      target.x - pointA.x,
      target.y - pointA.y,
    );
    const distPx = distMeters * CONSTANTS.BASE_PIXELS_PER_METER;
    const distLabel =
      distMeters >= 1000
        ? `${(distMeters / 1000).toFixed(2)} km (${distMeters.toFixed(1)} m)`
        : `${distMeters.toFixed(2)} m`;
    const subLabel = `${Math.round(distPx).toLocaleString("pt-BR")} px`;

    ctx.save();

    ctx.strokeStyle = isLocked ? "#facc15" : "rgba(250, 204, 21, 0.85)";
    ctx.lineWidth = 2.5;
    ctx.setLineDash(isLocked ? [] : [8, 6]);
    ctx.beginPath();
    ctx.moveTo(pA.x, pA.y);
    ctx.lineTo(pB.x, pB.y);
    ctx.stroke();
    ctx.setLineDash([]);

    const screenLen = Math.hypot(pB.x - pA.x, pB.y - pA.y);
    if (screenLen > 24) {
      const ux = (pB.x - pA.x) / screenLen;
      const uy = (pB.y - pA.y) / screenLen;
      const nx = -uy;
      const ny = ux;
      ctx.strokeStyle = "rgba(250, 204, 21, 0.7)";
      ctx.lineWidth = 1.5;
      const step = 20;
      for (let d = step; d < screenLen - 8; d += step) {
        const tick = d % (step * 5) === 0 ? 6 : 3.5;
        const tx = pA.x + ux * d;
        const ty = pA.y + uy * d;
        ctx.beginPath();
        ctx.moveTo(tx - nx * tick, ty - ny * tick);
        ctx.lineTo(tx + nx * tick, ty + ny * tick);
        ctx.stroke();
      }
    }

    for (const pt of [pA, pB]) {
      ctx.fillStyle = "#facc15";
      ctx.strokeStyle = "#0f172a";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    const midX = (pA.x + pB.x) * 0.5;
    const midY = (pA.y + pB.y) * 0.5 - 16;

    ctx.font = "bold 12px JetBrains Mono, monospace";
    const w1 = ctx.measureText(distLabel).width;
    ctx.font = "10px JetBrains Mono, monospace";
    const w2 = ctx.measureText(subLabel).width;
    const boxW = Math.max(w1, w2) + 16;
    const boxH = 36;

    ctx.fillStyle = "rgba(2, 6, 23, 0.9)";
    ctx.strokeStyle = isLocked
      ? "rgba(250, 204, 21, 0.85)"
      : "rgba(250, 204, 21, 0.45)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(midX - boxW * 0.5, midY - boxH * 0.5, boxW, boxH, 8);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#fde047";
    ctx.font = "bold 12px JetBrains Mono, monospace";
    ctx.fillText(distLabel, midX, midY - 7);

    ctx.fillStyle = "#cbd5e1";
    ctx.font = "10px JetBrains Mono, monospace";
    ctx.fillText(subLabel, midX, midY + 8);

    ctx.restore();
  }

  renderTerrain(ctx, viewHalfW, viewHalfH) {
    const visZoom = this.getVisualZoom();
    if (visZoom <= 0.04) return;

    const b = this.culler.getWorldBounds(2, 0);
    const w = b.maxX - b.minX;
    const h = b.maxY - b.minY;

    if (this.grassPattern) {
      ctx.fillStyle = this.grassPattern;
      ctx.fillRect(b.minX, b.minY, w, h);
    }

    if (visZoom > 0.05 && this.grassGridPattern) {
      ctx.fillStyle = this.grassGridPattern;
      ctx.fillRect(b.minX, b.minY, w, h);
    }

    if (visZoom > 0.08) {
      const cSize = CONSTANTS.CHUNK_SIZE;
      for (const chunk of this.chunks.activeChunks.values()) {
        if (
          !this.culler.isBoxVisible(
            chunk.worldX - 3,
            chunk.worldY - 3,
            chunk.worldX + cSize + 3,
            chunk.worldY + cSize + 3,
          )
        ) {
          continue;
        }
        for (let i = 0; i < chunk.tufts.length; i++) {
          const t = chunk.tufts[i];
          if (!this.culler.isPointVisible(t.x, t.y, t.radius)) continue;
          ctx.fillStyle =
            t.tone > 0.5
              ? "rgba(67, 118, 52, 0.45)"
              : "rgba(32, 66, 28, 0.42)";
          ctx.beginPath();
          ctx.arc(t.x, t.y, t.radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  renderCityBoundary(ctx, scale) {
    const poly = this.config.cityPolygon;
    if (!poly || poly.length < 3) return;

    ctx.save();
    ctx.strokeStyle = "rgba(220, 38, 38, 0.65)";
    ctx.lineWidth = 1.6 / scale;
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(poly[0].x, poly[0].y);
    for (let i = 1; i < poly.length; i++) {
      ctx.lineTo(poly[i].x, poly[i].y);
    }
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }

  renderUrbanZonesAndBlocks(ctx, minS, maxS, minD, maxD, lod) {
    const cfg = this.config;
    const isH = cfg.mainOrientation === "H";
    const extSD = PERSPECTIVE.getExtrudeSD(isH);
    const scale = this.camera.getScale();
    const showBlockCurb =
      (Math.abs(extSD.s) * 0.22 * scale >= FaceCuller.MIN_WALL_PX ||
        Math.abs(extSD.d) * 0.22 * scale >= FaceCuller.MIN_WALL_PX) &&
      lod >= 2;

    const visZones = cfg.zoneGrid.queryBox(minS, maxS, minD, maxD);
    for (const z of visZones) {
      if (!z.poly || z.poly.length < 3) continue;
      if (
        z.box &&
        !this.culler.isSDBoxVisible(
          z.box.sMin,
          z.box.sMax,
          z.box.dMin,
          z.box.dMax,
        )
      ) {
        continue;
      }
      const zCfg = ZONE_CATEGORIES[z.cat] || ZONE_CATEGORIES.RESIDENCIAL;

      ctx.beginPath();
      ctx.moveTo(z.poly[0].s, z.poly[0].d);
      for (let i = 1; i < z.poly.length; i++)
        ctx.lineTo(z.poly[i].s, z.poly[i].d);
      ctx.closePath();

      ctx.fillStyle = zCfg.ground;
      ctx.fill();

      if (lod <= 1 || this.debugLayers.enabled) {
        ctx.strokeStyle = zCfg.border;
        ctx.lineWidth = lod === 0 ? 18 : 3.5;
        ctx.stroke();
      }
    }

    if (lod === 0 || this.debugLayers.enabled) {
      const visBairros = cfg.bairroGrid.queryBox(minS, maxS, minD, maxD);
      ctx.save();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
      ctx.lineWidth = lod === 0 ? 28 : 4.5;
      ctx.setLineDash([45, 25]);
      for (const b of visBairros) {
        if (!b.poly || b.poly.length < 3) continue;
        if (
          b.box &&
          !this.culler.isSDBoxVisible(
            b.box.sMin,
            b.box.sMax,
            b.box.dMin,
            b.box.dMax,
          )
        ) {
          continue;
        }
        ctx.beginPath();
        ctx.moveTo(b.poly[0].s, b.poly[0].d);
        for (let i = 1; i < b.poly.length; i++)
          ctx.lineTo(b.poly[i].s, b.poly[i].d);
        ctx.closePath();
        ctx.stroke();
      }
      ctx.restore();
    }

    if (lod === 0) return;

    const visBlocks = cfg.blockGrid.queryBox(minS, maxS, minD, maxD);
    for (const blk of visBlocks) {
      if (
        !this.culler.isSDBoxVisible(
          blk.sMin,
          blk.sMax,
          blk.dMin,
          blk.dMax,
          0.3,
        )
      ) {
        continue;
      }
      const zCfg =
        ZONE_CATEGORIES[blk.cat] || ZONE_CATEGORIES.RESIDENCIAL;

      if (showBlockCurb) {
        ctx.fillStyle = "#334155";
        ctx.fillRect(
          blk.sMin,
          blk.dMin,
          blk.sMax - blk.sMin,
          blk.dMax - blk.dMin,
        );
      }

      ctx.fillStyle = zCfg.lotBase;
      ctx.fillRect(
        blk.sMin + extSD.s * 0.22,
        blk.dMin + extSD.d * 0.22,
        blk.sMax - blk.sMin,
        blk.dMax - blk.dMin,
      );

      if (
        this.debugLayers.enabled &&
        blk.socioeconomicZone &&
        SOCIOECONOMIC_ZONES[blk.socioeconomicZone]
      ) {
        ctx.fillStyle =
          SOCIOECONOMIC_ZONES[blk.socioeconomicZone].groundTint;
        ctx.fillRect(
          blk.sMin + extSD.s * 0.22,
          blk.dMin + extSD.d * 0.22,
          blk.sMax - blk.sMin,
          blk.dMax - blk.dMin,
        );
      }
    }
  }

  renderRoadInfrastructure(ctx, viewHalfW, viewHalfH) {
    const cfg = this.config;
    const isH = cfg.mainOrientation === "H";
    const sd = this.culler.getSDBounds(2, 0.5);
    const minS = sd.minS;
    const maxS = sd.maxS;
    const minD = sd.minD;
    const maxD = sd.maxD;

    const visZoom = this.getVisualZoom();
    const lod = visZoom < 0.018 ? 0 : visZoom < 0.06 ? 1 : 2;

    ctx.save();
    if (!isH) ctx.transform(0, 1, 1, 0, 0, 0);

    this.renderUrbanZonesAndBlocks(ctx, minS, maxS, minD, maxD, lod);

    const intersections = cfg.getIntersections();
    const mainJunctions = cfg.getMainRoadJunctions();
    const filletR = CONSTANTS.FILLET_RADIUS;

    const visExpSegs = [];
    for (const seg of cfg.expSegments) {
      const sMin = Math.min(seg.nodeA.s, seg.nodeB.s) - 42;
      const sMax = Math.max(seg.nodeA.s, seg.nodeB.s) + 42;
      const dMin = Math.min(seg.nodeA.d, seg.nodeB.d) - 42;
      const dMax = Math.max(seg.nodeA.d, seg.nodeB.d) + 42;
      if (this.culler.isSDBoxVisible(sMin, sMax, dMin, dMax, 0.8)) {
        visExpSegs.push(seg);
      }
    }

    const visExpNodes = [];
    for (const n of cfg.expNodes) {
      if (
        this.culler.isSDBoxVisible(
          n.s - 48,
          n.s + 48,
          n.d - 48,
          n.d + 48,
          0.8,
        )
      ) {
        visExpNodes.push(n);
      }
    }

    const rawVisAveSegs = cfg.aveSegGrid.queryBox(
      minS - 20,
      maxS + 20,
      minD - 20,
      maxD + 20,
    );
    const visAveSegs = [];
    for (let i = 0; i < rawVisAveSegs.length; i++) {
      const seg = rawVisAveSegs[i];
      if (lod === 0 && seg.aveRole === "STREET") continue;
      const pad =
        seg.cfg.totalHalfWidth +
        (seg.hasBikeway ? CONSTANTS.BIKE_MARGIN_SHIFT : 0) +
        2;
      const s0 = Math.min(seg.nodeA.s, seg.nodeB.s) - pad;
      const s1 = Math.max(seg.nodeA.s, seg.nodeB.s) + pad;
      const d0 = Math.min(seg.nodeA.d, seg.nodeB.d) - pad;
      const d1 = Math.max(seg.nodeA.d, seg.nodeB.d) + pad;
      if (this.culler.isSDBoxVisible(s0, s1, d0, d1, 0.5)) {
        visAveSegs.push(seg);
      }
    }

    const visAveNodes = [];
    if (lod > 0) {
      const rawVisAveNodes = cfg.aveNodeGrid.queryBox(
        minS - 26,
        maxS + 26,
        minD - 26,
        maxD + 26,
      );
      for (let i = 0; i < rawVisAveNodes.length; i++) {
        const n = rawVisAveNodes[i];
        const r = (n.cornerR || 12) + 22;
        if (
          this.culler.isSDBoxVisible(
            n.s - r,
            n.s + r,
            n.d - r,
            n.d + r,
            0.5,
          )
        ) {
          visAveNodes.push(n);
        }
      }
    }

    if (lod >= 1) {
      this.drawHighwayAndExpresswaySidewalks(
        ctx,
        minS,
        maxS,
        minD,
        maxD,
        visExpSegs,
        visExpNodes,
        intersections,
      );
    }

    ctx.fillStyle = this.mat("#475569");
    this.traceUnifiedRoadPolygon(
      ctx,
      minS,
      maxS,
      minD,
      maxD,
      cfg.mainTotalHalfWidth,
      mainJunctions,
      filletR + CONSTANTS.BORDER_WIDTH,
      true,
    );
    ctx.fill();
    this.drawExpresswaySurfacePass(
      ctx,
      visExpSegs,
      visExpNodes,
      CONSTANTS.EXP_TOTAL_HALF_WIDTH,
      filletR + CONSTANTS.BORDER_WIDTH,
      true,
    );
    if (lod >= 2)
      this.drawAvenueLayerPass(ctx, visAveSegs, visAveNodes, "VERGE");

    if (lod >= 1) {
      this.drawAvenueLayerPass(ctx, visAveSegs, visAveNodes, "SIDEWALK");
      if (lod >= 2)
        this.drawAvenueLayerPass(ctx, visAveSegs, visAveNodes, "CURB");
    }

    ctx.fillStyle = this.mat("asphalt");
    this.traceUnifiedRoadPolygon(
      ctx,
      minS,
      maxS,
      minD,
      maxD,
      cfg.mainHalfRoadway,
      mainJunctions,
      filletR,
      false,
    );
    ctx.fill();
    this.drawAvenueLayerPass(ctx, visAveSegs, visAveNodes, "ASPHALT");

    if (lod >= 2) {
      const extSD = PERSPECTIVE.getExtrudeSD(isH);
      ctx.save();
      ctx.strokeStyle = "rgba(15, 23, 42, 0.35)";
      ctx.lineWidth = 0.45 * LANE_K;
      for (const seg of visAveSegs) {
        const tA = seg.geoTrimA || 0;
        const tB = seg.geoTrimB || 0;
        const s1 = seg.nodeA.s + seg.us * tA;
        const d1 = seg.nodeA.d + seg.ud * tA;
        const s2 = seg.nodeB.s - seg.us * tB;
        const d2 = seg.nodeB.d - seg.ud * tB;
        for (const side of [-1, 1]) {
          const normDot =
            -seg.ud * side * extSD.s + seg.us * side * extSD.d;
          if (normDot >= 0) continue;
          const sh = this.config.getSegSideBikeShift(seg, side);
          const lat = (seg.cfg.asphaltHalf + sh) * side;
          ctx.beginPath();
          ctx.moveTo(s1 + -seg.ud * lat, d1 + seg.us * lat);
          ctx.lineTo(s2 + -seg.ud * lat, d2 + seg.us * lat);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    this.renderBusInfrastructure(ctx, minS, maxS, minD, maxD);

    ctx.fillStyle = this.mat("asphaltExpressway");
    this.drawExpresswaySurfacePass(
      ctx,
      visExpSegs,
      visExpNodes,
      CONSTANTS.EXP_HALF_ROADWAY,
      filletR,
      false,
    );
    if (lod >= 1)
      this.drawExpresswaySurfaceBlends(
        ctx,
        visExpSegs,
        visExpNodes,
        visAveNodes,
      );
    this.drawBikewayAsphaltPass(ctx, visAveSegs, visAveNodes);

    if (lod >= 2) {
      ctx.fillStyle = this.mat("rgba(15, 17, 21, 0.22)");
      for (const dir of [-1, 1]) {
        for (let lane = 0; lane < this.config.mainLanesPerDir; lane++) {
          const dCenter = this.nav.getMainLaneOffset(dir, lane);
          ctx.fillRect(
            minS,
            dCenter - 1.0 * LANE_K,
            maxS - minS,
            0.55 * LANE_K,
          );
          ctx.fillRect(
            minS,
            dCenter + 0.45 * LANE_K,
            maxS - minS,
            0.55 * LANE_K,
          );
        }
      }
      this.drawExpresswayTireTracks(ctx, visExpSegs, visExpNodes);
      this.drawAvenueTireTracks(ctx, visAveSegs);
    }

    if (lod >= 1) {
      for (const inter of intersections)
        this.renderBranchMarkings(ctx, inter, minD, maxD, filletR);
      this.renderMainRoadMarkings(
        ctx,
        minS,
        maxS,
        mainJunctions,
        filletR,
      );
      this.renderExpresswayMarkings(
        ctx,
        visExpSegs,
        visExpNodes,
        filletR,
      );
      this.renderAvenueMarkings(ctx, visAveSegs, visAveNodes);
      this.renderBikewayMarkings(ctx, visAveSegs, visAveNodes, lod);
    }
    if (lod >= 2) this.renderAvenueCrosswalks(ctx, visAveNodes);

    this.renderMedianAndUTurns(ctx, minS, maxS, mainJunctions, filletR);
    this.renderExpresswayMediansAndUTurns(
      ctx,
      visExpSegs,
      visExpNodes,
      filletR,
    );
    this.renderAvenueMedians(ctx, visAveSegs, visAveNodes);

    if (lod >= 1 && cfg.powerGrid) {
      const wb = this.culler.getWorldBounds(10, 0);
      const visSubs = cfg.powerGrid.substationGrid.queryBox(
        wb.minX,
        wb.maxX,
        wb.minY,
        wb.maxY,
      );
      for (const sub of visSubs) {
        if (
          !this.culler.isSDBoxVisible(
            sub.sMin,
            sub.sMax,
            sub.dMin,
            sub.dMax,
          )
        ) {
          continue;
        }
        ctx.fillStyle = this.mat("gravel");
        ctx.fillRect(
          sub.sMin + 3,
          sub.dMin + 3,
          sub.sMax - sub.sMin - 6,
          sub.dMax - sub.dMin - 6,
        );
      }
    }

    ctx.restore();
  }

  traceUnifiedRoadPolygon(
    ctx,
    minS,
    maxS,
    minD,
    maxD,
    mainHalfW,
    junctions,
    radius,
    isBorder,
  ) {
    ctx.beginPath();
    ctx.rect(minS, -mainHalfW, maxS - minS, mainHalfW * 2);

    for (const inter of junctions) {
      if (inter.type === "AVENUE") {
        continue;
      }
      if (inter.type === "EXPRESSWAY") {
        const halfW = isBorder
          ? CONSTANTS.EXP_TOTAL_HALF_WIDTH
          : CONSTANTS.EXP_HALF_ROADWAY;
        const yEdge = inter.dir * mainHalfW;
        const xLeft = inter.mainPos - halfW;
        const xRight = inter.mainPos + halfW;

        ctx.moveTo(xLeft - radius, yEdge);
        ctx.quadraticCurveTo(
          xLeft,
          yEdge,
          xLeft,
          yEdge + inter.dir * radius,
        );
        ctx.lineTo(xRight, yEdge + inter.dir * radius);
        ctx.quadraticCurveTo(xRight, yEdge, xRight + radius, yEdge);
        ctx.closePath();
        continue;
      }

      const halfW = isBorder ? inter.totalHalfWidth : inter.halfRoadway;
      const dEnd = inter.dir > 0 ? Math.max(0, maxD) : Math.min(0, minD);
      if ((inter.dir > 0 && dEnd <= 0) || (inter.dir < 0 && dEnd >= 0))
        continue;

      const yEdge = inter.dir * mainHalfW;
      const xLeft = inter.mainPos - halfW;
      const xRight = inter.mainPos + halfW;

      ctx.moveTo(xLeft - radius, yEdge);
      ctx.quadraticCurveTo(
        xLeft,
        yEdge,
        xLeft,
        yEdge + inter.dir * radius,
      );
      ctx.lineTo(xLeft, dEnd);
      ctx.lineTo(xRight, dEnd);
      ctx.lineTo(xRight, yEdge + inter.dir * radius);
      ctx.quadraticCurveTo(xRight, yEdge, xRight + radius, yEdge);
      ctx.closePath();
    }
  }

  drawFragmentedSidewalkTransition(
    ctx,
    originS,
    originD,
    dirS,
    dirD,
    width,
    transLen,
    seedId,
  ) {
    const tileMat = this.mat("sidewalkTile");
    const zoom = this.getVisualZoom();

    ctx.save();
    ctx.translate(originS, originD);
    ctx.rotate(Math.atan2(dirD, dirS));

    if (zoom <= 0.035) {
      const steps = 5;
      const stepLen = transLen / steps;
      for (let i = 0; i < steps; i++) {
        ctx.globalAlpha = 0.85 * (1 - (i + 0.5) / steps);
        ctx.fillStyle = tileMat;
        ctx.fillRect(i * stepLen, -width * 0.5, stepLen * 0.9, width);
      }
      ctx.restore();
      return;
    }

    const withBorder = zoom > 0.12 ? 1 : 0;
    const isPattern = typeof tileMat !== "string" ? 1 : 0;
    const key = `${seedId}_${width.toFixed(1)}_${transLen.toFixed(1)}_${withBorder}_${isPattern}`;

    let cached = this._sidewalkTransCache.get(key);
    if (!cached) {
      const pxPerM = 18;
      const padM = 1.0;
      const offCanvas = document.createElement("canvas");
      offCanvas.width = Math.ceil((transLen + padM) * pxPerM);
      offCanvas.height = Math.ceil((width + padM * 2) * pxPerM);
      const octx = offCanvas.getContext("2d");

      octx.translate(0, (width * 0.5 + padM) * pxPerM);
      octx.scale(pxPerM, pxPerM);

      const rows = Math.max(2, Math.round(width / 1.05));
      const cols = Math.max(5, Math.round(transLen / 1.15));
      const cellW = transLen / cols;
      const cellH = width / rows;
      const seedK =
        (this.config.seedHash + Math.abs(seedId) * 131) % 10000;

      for (let c = 0; c < cols; c++) {
        const progress = (c + 0.5) / cols;
        const keepProb = Math.pow(1 - progress, 1.35) * 0.95;

        for (let r = 0; r < rows; r++) {
          const h1 = SeededRNG.hash2D(seedK, c * 17 + r, r * 31 + seedId);
          if (h1 > keepProb) continue;

          const h2 = SeededRNG.hash2D(seedK + 7, c * 29, r * 13);
          const h3 = SeededRNG.hash2D(seedK + 19, r * 41, c * 11);

          const sizeScale = Math.max(
            0.32,
            1.0 - progress * 0.55 - h2 * 0.18,
          );
          const tw = cellW * sizeScale * 0.88;
          const th = cellH * sizeScale * 0.88;

          const cx = (c + 0.5 + (h2 - 0.5) * 0.3) * cellW;
          const cy = -width * 0.5 + (r + 0.5 + (h3 - 0.5) * 0.28) * cellH;
          const rot = (h2 - 0.5) * 0.36 * progress;

          octx.save();
          octx.translate(cx, cy);
          octx.rotate(rot);
          octx.globalAlpha = Math.max(0.24, 1.0 - progress * 0.66);
          octx.fillStyle = tileMat;
          octx.fillRect(-tw * 0.5, -th * 0.5, tw, th);

          if (withBorder) {
            octx.strokeStyle = "rgba(51, 65, 85, 0.28)";
            octx.lineWidth = 0.06;
            octx.strokeRect(-tw * 0.5, -th * 0.5, tw, th);
          }
          octx.restore();
        }
      }

      cached = {
        canvas: offCanvas,
        w: transLen + padM,
        h: width + padM * 2,
        y: -(width * 0.5 + padM),
      };
      if (this._sidewalkTransCache.size > 250) {
        this._sidewalkTransCache.clear();
      }
      this._sidewalkTransCache.set(key, cached);
    }

    ctx.drawImage(cached.canvas, 0, cached.y, cached.w, cached.h);
    ctx.restore();
  }

  drawHighwayAndExpresswaySidewalks(
    ctx,
    minS,
    maxS,
    minD,
    maxD,
    visExpSegs,
    visExpNodes,
    branches,
  ) {
    const cfg = this.config;
    const SW = CONSTANTS.SIDEWALK_WIDTH;
    const tile = this.mat("sidewalkTile");
    const swData = cfg.getHighwaySidewalkIntervals();
    const transLen = 18.0;

    const drawSegmentedSpan = (aVis, bVis, cuts, drawRectFn) => {
      let cursor = aVis;
      for (const c of cuts) {
        if (c.end <= cursor) continue;
        if (c.start >= bVis) break;
        if (c.start > cursor) {
          drawRectFn(cursor, Math.min(bVis, c.start));
        }
        cursor = Math.max(cursor, c.end);
      }
      if (cursor < bVis) {
        drawRectFn(cursor, bVis);
      }
    };

    ctx.save();

    ctx.globalAlpha = 1;
    ctx.fillStyle = tile;
    this.drawExpresswaySurfacePass(
      ctx,
      visExpSegs,
      visExpNodes,
      CONSTANTS.EXP_TOTAL_HALF_WIDTH + SW,
      CONSTANTS.FILLET_RADIUS + CONSTANTS.BORDER_WIDTH,
      true,
      SW,
    );

    for (const side of [-1, 1]) {
      const latBase = side * cfg.mainTotalHalfWidth;
      const dMinRect = side > 0 ? latBase : latBase - SW;
      const dCenter = dMinRect + SW * 0.5;
      const intervals = swData.main[side] || [];

      const mainCuts = [];
      for (const ac of cfg.aveMainCrossings) {
        if (ac.node.kind !== "MAIN_AVE_CROSS" && ac.dir !== side)
          continue;
        const conn =
          ac.node.connections.find((c) => c.ud * side > 0.5) ||
          ac.node.connections[0];
        if (!conn) continue;

        const seg = conn.seg;
        const sSign = seg.hasBikeway ? seg.bikeSide * -seg.ud : 0;
        const gapNeg =
          seg.cfg.asphaltHalf +
          (sSign < 0 ? CONSTANTS.BIKE_MARGIN_SHIFT : 0) +
          CONSTANTS.FILLET_RADIUS;
        const gapPos =
          seg.cfg.asphaltHalf +
          (sSign > 0 ? CONSTANTS.BIKE_MARGIN_SHIFT : 0) +
          CONSTANTS.FILLET_RADIUS;

        mainCuts.push({
          start: ac.mainPos - gapNeg,
          end: ac.mainPos + gapPos,
        });
      }
      mainCuts.sort((a, b) => a.start - b.start);

      for (let idx = 0; idx < intervals.length; idx++) {
        const iv = intervals[idx];
        if (iv.b + transLen < minS || iv.a - transLen > maxS) continue;

        const aVis = Math.max(iv.a, minS);
        const bVis = Math.min(iv.b, maxS);
        if (bVis > aVis) {
          ctx.globalAlpha = 1;
          ctx.fillStyle = tile;
          drawSegmentedSpan(aVis, bVis, mainCuts, (x0, x1) => {
            ctx.fillRect(x0, dMinRect, x1 - x0, SW);
          });
        }

        if (iv.fadeA && iv.a >= minS - transLen && iv.a <= maxS + 5) {
          this.drawFragmentedSidewalkTransition(
            ctx,
            iv.a,
            dCenter,
            -1,
            0,
            SW,
            transLen,
            100 + idx * 7 + (side > 0 ? 1 : 0),
          );
        }
        if (iv.fadeB && iv.b >= minS - 5 && iv.b <= maxS + transLen) {
          this.drawFragmentedSidewalkTransition(
            ctx,
            iv.b,
            dCenter,
            1,
            0,
            SW,
            transLen,
            200 + idx * 7 + (side > 0 ? 1 : 0),
          );
        }
      }
    }

    swData.branches.forEach((bInfo, bIdx) => {
      const br = bInfo.branch;
      for (const side of [-1, 1]) {
        const latBase = br.mainPos + side * br.totalHalfWidth;
        const sMinRect = side > 0 ? latBase : latBase - SW;
        const sCenter = sMinRect + SW * 0.5;
        const intervals = bInfo.sides[side] || [];

        const branchCuts = [];
        for (const bc of cfg.aveBranchCrossings) {
          if (bc.branch !== br) continue;
          if (bc.node.kind !== "BRANCH_AVE_CROSS" && bc.side !== side)
            continue;
          const conn =
            bc.node.connections.find((c) => c.us * side > 0.5) ||
            bc.node.connections[0];
          if (!conn) continue;

          const seg = conn.seg;
          const dSign = seg.hasBikeway ? seg.bikeSide * seg.us : 0;
          const gapNeg =
            seg.cfg.asphaltHalf +
            (dSign < 0 ? CONSTANTS.BIKE_MARGIN_SHIFT : 0) +
            CONSTANTS.FILLET_RADIUS;
          const gapPos =
            seg.cfg.asphaltHalf +
            (dSign > 0 ? CONSTANTS.BIKE_MARGIN_SHIFT : 0) +
            CONSTANTS.FILLET_RADIUS;

          branchCuts.push({
            start: bc.d - gapNeg,
            end: bc.d + gapPos,
          });
        }
        branchCuts.sort((a, b) => a.start - b.start);

        for (let idx = 0; idx < intervals.length; idx++) {
          const iv = intervals[idx];
          if (iv.b + transLen < minD || iv.a - transLen > maxD) continue;

          const aVis = Math.max(iv.a, minD);
          const bVis = Math.min(iv.b, maxD);
          if (bVis > aVis) {
            ctx.globalAlpha = 1;
            ctx.fillStyle = tile;
            drawSegmentedSpan(aVis, bVis, branchCuts, (y0, y1) => {
              ctx.fillRect(sMinRect, y0, SW, y1 - y0);
            });
          }

          if (iv.fadeA && iv.a >= minD - transLen && iv.a <= maxD + 5) {
            this.drawFragmentedSidewalkTransition(
              ctx,
              sCenter,
              iv.a,
              0,
              -1,
              SW,
              transLen,
              300 + bIdx * 31 + idx * 5 + (side > 0 ? 1 : 0),
            );
          }
          if (iv.fadeB && iv.b >= minD - 5 && iv.b <= maxD + transLen) {
            this.drawFragmentedSidewalkTransition(
              ctx,
              sCenter,
              iv.b,
              0,
              1,
              SW,
              transLen,
              400 + bIdx * 31 + idx * 5 + (side > 0 ? 1 : 0),
            );
          }
        }
      }
    });

    ctx.restore();
  }

  drawExpresswaySurfacePass(
    ctx,
    visSegs,
    visNodes,
    halfW,
    filletRadius,
    isBorder,
    extra = 0,
  ) {
    const expW = CONSTANTS.EXP_HALF_ROADWAY;
    const rInner = Math.max(
      1.0,
      CONSTANTS.EXP_CORNER_SHIFT -
      (isBorder ? CONSTANTS.BORDER_WIDTH : 0) -
      extra,
    );
    const rOuter =
      CONSTANTS.EXP_CORNER_SHIFT +
      2 * expW +
      (isBorder ? CONSTANTS.BORDER_WIDTH : 0) +
      extra;

    const mainClear = isBorder
      ? this.config.mainTotalHalfWidth
      : this.config.mainHalfRoadway + filletRadius * 0.5;

    for (const seg of visSegs) {
      const trimA =
        seg.nodeA.kind === "CORNER_90"
          ? CONSTANTS.EXP_CORNER_TRIM
          : seg.nodeA.kind === "MAIN_T"
            ? mainClear
            : 0;
      const trimB =
        seg.nodeB.kind === "CORNER_90"
          ? CONSTANTS.EXP_CORNER_TRIM
          : seg.nodeB.kind === "MAIN_T"
            ? mainClear
            : 0;
      const extA = seg.nodeA.kind === "EXP_T" ? 2.0 : 0;
      const extB = seg.nodeB.kind === "EXP_T" ? 2.0 : 0;

      const s1 = seg.nodeA.s + seg.us * (trimA - extA);
      const d1 = seg.nodeA.d + seg.ud * (trimA - extA);
      const s2 = seg.nodeB.s - seg.us * (trimB - extB);
      const d2 = seg.nodeB.d - seg.ud * (trimB - extB);

      const xMin = Math.min(s1, s2) - (seg.isHorizLocal ? 0 : halfW);
      const yMin = Math.min(d1, d2) - (seg.isHorizLocal ? halfW : 0);
      const w = Math.abs(s2 - s1) + (seg.isHorizLocal ? 0 : halfW * 2);
      const h = Math.abs(d2 - d1) + (seg.isHorizLocal ? halfW * 2 : 0);
      if (w > 0 && h > 0) {
        ctx.fillRect(xMin, yMin, w, h);
      }
    }

    for (const node of visNodes) {
      if (node.kind === "CORNER_90" && node.cornerGeom) {
        const g = node.cornerGeom;
        ctx.beginPath();
        ctx.arc(
          g.centerS,
          g.centerD,
          rOuter,
          g.a1,
          g.a2,
          g.anticlockwise,
        );
        ctx.arc(
          g.centerS,
          g.centerD,
          rInner,
          g.a2,
          g.a1,
          !g.anticlockwise,
        );
        ctx.closePath();
        ctx.fill();
      } else if (extra > 0) {
      } else if (node.kind === "EXP_T") {
        const stem = node.connections.find((c) => !c.isBar);
        if (stem) {
          this.fillTFillets(
            ctx,
            node.s,
            node.d,
            stem.us,
            stem.ud,
            expW,
            halfW,
            filletRadius,
          );
        }
      } else if (node.kind === "CROSS_4" && node.branch) {
        const brHalf = isBorder
          ? node.branch.totalHalfWidth
          : node.branch.halfRoadway;
        this.fillCross4Fillets(
          ctx,
          node.s,
          node.d,
          brHalf,
          halfW,
          filletRadius,
        );
      }
    }
  }

  drawExpresswaySurfaceBlends(ctx, visExpSegs, visExpNodes, visAveNodes) {
    const expW = CONSTANTS.EXP_HALF_ROADWAY;
    const blendLen = 36;
    const baseRgb = "rgba(38, 41, 48,";
    const grainMat = this.mat("asphaltGrain");

    const paintLinearBlend = (
      cx,
      cy,
      axisAngle,
      x0,
      x1,
      halfW,
      stops,
    ) => {
      if (x1 <= x0) return;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(axisAngle);
      const grad = ctx.createLinearGradient(x0, 0, x1, 0);
      for (const [at, alpha] of stops) {
        grad.addColorStop(at, `${baseRgb}${alpha})`);
      }
      ctx.fillStyle = grad;
      ctx.fillRect(x0, -halfW, x1 - x0, halfW * 2);

      if (grainMat && this.getVisualZoom() > 0.05) {
        ctx.fillStyle = grainMat;
        ctx.fillRect(x0 - 4, -halfW, x1 - x0 + 8, halfW * 2);
      }
      ctx.restore();
    };

    for (const node of visExpNodes) {
      if (node.kind === "MAIN_T" && node.connections.length > 0) {
        const c = node.connections[0];
        const angle = Math.atan2(c.ud, c.us);
        const startD =
          this.config.mainHalfRoadway + CONSTANTS.FILLET_RADIUS * 0.45;
        paintLinearBlend(
          node.s,
          node.d,
          angle,
          startD,
          startD + blendLen,
          expW,
          [
            [0, 1.0],
            [0.35, 0.58],
            [0.72, 0.2],
            [1, 0],
          ],
        );
      } else if (node.kind === "CROSS_4" && node.branch) {
        const brHalf = node.branch.halfRoadway;
        paintLinearBlend(
          node.s,
          node.d,
          0,
          -(brHalf + blendLen),
          brHalf + blendLen,
          expW,
          [
            [0, 0],
            [0.24, 0.45],
            [0.36, 0.96],
            [0.64, 0.96],
            [0.76, 0.45],
            [1, 0],
          ],
        );
      }
    }

    for (const node of visAveNodes) {
      if (
        (node.kind === "EXP_AVE_CROSS" || node.kind === "EXP_AVE_T") &&
        node.expSeg
      ) {
        const expSeg = node.expSeg;
        const angle = Math.atan2(expSeg.ud, expSeg.us);
        const aveHalf = Math.max(
          ...node.connections.map((c) => c.seg.cfg.asphaltHalf),
        );
        const spanHalf = aveHalf + blendLen;
        const centerStop = Math.max(
          0.2,
          Math.min(0.42, aveHalf / spanHalf),
        );
        paintLinearBlend(
          node.s,
          node.d,
          angle,
          -spanHalf,
          spanHalf,
          expW,
          [
            [0, 0],
            [0.5 - centerStop * 0.65, 0.42],
            [0.5 - centerStop * 0.32, 0.96],
            [0.5 + centerStop * 0.32, 0.96],
            [0.5 + centerStop * 0.65, 0.42],
            [1, 0],
          ],
        );
      }
    }
  }

  hasCrossRoadSidewalk(node, conn) {
    if (node.kind === "EXP_AVE_CROSS" || node.kind === "EXP_AVE_T") {
      return true;
    }
    if (node.kind === "MAIN_AVE_CROSS" || node.kind === "MAIN_AVE_T") {
      const side = conn.ud >= 0 ? 1 : -1;
      return this.config.hasMainHighwaySidewalkAt(node.s, side);
    }
    if (
      (node.kind === "BRANCH_AVE_CROSS" ||
        node.kind === "BRANCH_AVE_T") &&
      node.branch
    ) {
      const side = conn.us >= 0 ? 1 : -1;
      return this.config.hasBranchHighwaySidewalkAt(
        node.branch,
        node.d,
        side,
      );
    }
    return false;
  }

  renderBusInfrastructure(ctx, minS, maxS, minD, maxD) {
    const cfg = this.config;
    const isH = cfg.mainOrientation === "H";
    const extSD = PERSPECTIVE.getExtrudeSD(isH);
    const extObj = { x: extSD.s, y: extSD.d };

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    const t = cfg.busTerminal;
    if (
      t &&
      t.apron &&
      t.apron.sMax >= minS - 80 &&
      t.apron.sMin <= maxS + 80 &&
      t.apron.dMax >= minD - 80 &&
      t.apron.dMin <= maxD + 80
    ) {
      const lot = t.lot;
      const ap = t.apron;
      const bldg = t.building;
      const lotW = lot.sMax - lot.sMin;
      const lotH = lot.dMax - lot.dMin;
      const apW = ap.sMax - ap.sMin;
      const apH = ap.dMax - ap.dMin;

      ctx.fillStyle = this.mat("sidewalkTile");
      ctx.fillRect(lot.sMin, lot.dMin, lotW, lotH);

      ctx.fillStyle = this.mat("concreteCurb");
      ctx.beginPath();
      ctx.roundRect(
        ap.sMin - 1.0,
        ap.dMin - 1.0,
        apW + 2.0,
        apH + 2.0,
        4.0,
      );
      ctx.fill();

      ctx.fillStyle = this.mat("asphalt");
      ctx.beginPath();
      ctx.roundRect(ap.sMin, ap.dMin, apW, apH, 3.2);
      ctx.fill();

      const termHalf = AVENUE_CONFIGS.TERMINAL_ACCESS.asphaltHalf;
      ctx.fillRect(
        t.sAccess - termHalf,
        Math.min(t.dFace, t.dGate),
        termHalf * 2,
        Math.abs(t.dGate - t.dFace) + 2.0,
      );

      const lb = t.loopBox;
      ctx.strokeStyle = this.mat("paintYellowSoft");
      ctx.lineWidth = 0.24 * LANE_K;
      ctx.setLineDash([3.5, 4.0]);
      ctx.beginPath();
      ctx.roundRect(
        lb.sMin,
        lb.dMin,
        lb.sMax - lb.sMin,
        lb.dMax - lb.dMin,
        8.0,
      );
      ctx.stroke();
      ctx.setLineDash([]);

      for (const plat of t.platforms) {
        const pW = plat.sMax - plat.sMin;
        const pH = plat.dMax - plat.dMin;

        ctx.strokeStyle = this.mat("paintYellow");
        ctx.lineWidth = 0.22 * LANE_K;
        const bayStep = 22.0;
        for (
          let bx = plat.sMin + 6;
          bx <= plat.sMax - 18;
          bx += bayStep
        ) {
          ctx.strokeRect(bx, plat.dMin - 3.8, 18.5, 3.6);
          ctx.strokeRect(bx, plat.dMax + 0.2, 18.5, 3.6);
        }

        this.drawExtrudedBox(
          ctx,
          plat.sMin,
          plat.dMin,
          pW,
          pH,
          0,
          0.42,
          extObj,
          {
            shadow: "rgba(0,0,0,0.22)",
            front: "#475569",
            side: "#64748b",
            top: this.mat("sidewalkTile"),
            stroke: "#cbd5e1",
          },
        );

        this.drawExtrudedBox(
          ctx,
          plat.sMin + 2,
          plat.dMin + 0.8,
          pW - 4,
          pH - 1.6,
          0.42,
          2.5,
          extObj,
          {
            front: "rgba(15, 23, 42, 0.55)",
            side: "rgba(30, 41, 59, 0.55)",
            top: "rgba(30, 41, 59, 0.92)",
            stroke: "#cbd5e1",
          },
        );
      }

      const bldgNearD = t.sideSign > 0 ? bldg.dMin : bldg.dMax;
      const platEdgeD =
        t.sideSign > 0 ? t.platforms[0].dMax : t.platforms[0].dMin;
      const cwMidS = (bldg.sMin + bldg.sMax) * 0.5;
      const cwD0 = Math.min(bldgNearD, platEdgeD);
      const cwD1 = Math.max(bldgNearD, platEdgeD);
      ctx.fillStyle = this.mat("#f8fafc");
      for (let x = cwMidS - 5; x <= cwMidS + 5; x += 1.4) {
        ctx.fillRect(x, cwD0 + 0.6, 0.7, Math.max(1, cwD1 - cwD0 - 1.2));
      }

      if (t.boardingWalk) {
        const bw = t.boardingWalk;
        this.drawExtrudedBox(
          ctx,
          bw.sMin,
          bw.dMin,
          bw.sMax - bw.sMin,
          bw.dMax - bw.dMin,
          0,
          0.28,
          extObj,
          {
            front: "#475569",
            side: "#64748b",
            top: this.mat("sidewalkTile"),
            stroke: "#94a3b8",
          },
        );
      }
    }
    ctx.restore();
  }

  drawAvenueLayerPass(ctx, visSegs, visNodes, layer) {
    if (layer === "VERGE") ctx.fillStyle = "#64748b";
    else if (layer === "SIDEWALK")
      ctx.fillStyle = this.mat("sidewalkTile");
    else if (layer === "CURB") ctx.fillStyle = this.mat("concreteCurb");
    else ctx.fillStyle = this.mat("asphalt");

    const getLayerHalf = (cfg) => {
      if (layer === "VERGE") return cfg.totalHalfWidth;
      if (layer === "SIDEWALK") return cfg.sidewalkOuter;
      if (layer === "CURB") return cfg.curbOuter;
      return cfg.asphaltHalf;
    };
    const getLayerOff = (cfg) => getLayerHalf(cfg) - cfg.asphaltHalf;
    const isNonSidewalkNode = (node) =>
      node.kind === "MAIN_AVE_CROSS" ||
      node.kind === "MAIN_AVE_T" ||
      node.kind === "BRANCH_AVE_CROSS" ||
      node.kind === "BRANCH_AVE_T" ||
      node.kind === "EXP_AVE_CROSS" ||
      node.kind === "EXP_AVE_T";

    const fillSegStrip = (seg, s1, d1, s2, d2, side, lat0, lat1) => {
      if (seg.isHorizLocal) {
        const xMin = Math.min(s1, s2);
        const w = Math.abs(s2 - s1);
        const dA = seg.nodeA.d + side * seg.us * lat0;
        const dB = seg.nodeA.d + side * seg.us * lat1;
        if (w > 0)
          ctx.fillRect(xMin, Math.min(dA, dB), w, Math.abs(dB - dA));
      } else {
        const yMin = Math.min(d1, d2);
        const h = Math.abs(d2 - d1);
        const sA = seg.nodeA.s + side * -seg.ud * lat0;
        const sB = seg.nodeA.s + side * -seg.ud * lat1;
        if (h > 0)
          ctx.fillRect(Math.min(sA, sB), yMin, Math.abs(sB - sA), h);
      }
    };

    for (const seg of visSegs) {
      const cfg = seg.cfg;
      let trimA = seg.geoTrimA || 0;
      let trimB = seg.geoTrimB || 0;

      if (isNonSidewalkNode(seg.nodeA)) {
        const connA = seg.nodeA.connections.find((c) => c.seg === seg);
        const hasSwA =
          connA && this.hasCrossRoadSidewalk(seg.nodeA, connA);
        trimA =
          layer === "ASPHALT"
            ? 0
            : layer === "CURB"
              ? seg.nodeA.otherAsphaltHalf + CONSTANTS.FILLET_RADIUS
              : hasSwA
                ? seg.nodeA.otherAsphaltHalf + CONSTANTS.FILLET_RADIUS
                : seg.nodeA.otherTotalHalf + CONSTANTS.FILLET_RADIUS;
      }
      if (isNonSidewalkNode(seg.nodeB)) {
        const connB = seg.nodeB.connections.find((c) => c.seg === seg);
        const hasSwB =
          connB && this.hasCrossRoadSidewalk(seg.nodeB, connB);
        trimB =
          layer === "ASPHALT"
            ? 0
            : layer === "CURB"
              ? seg.nodeB.otherAsphaltHalf + CONSTANTS.FILLET_RADIUS
              : hasSwB
                ? seg.nodeB.otherAsphaltHalf + CONSTANTS.FILLET_RADIUS
                : seg.nodeB.otherTotalHalf + CONSTANTS.FILLET_RADIUS;
      }

      const s1 = seg.nodeA.s + seg.us * trimA;
      const d1 = seg.nodeA.d + seg.ud * trimA;
      const s2 = seg.nodeB.s - seg.us * trimB;
      const d2 = seg.nodeB.d - seg.ud * trimB;

      if (layer === "ASPHALT") {
        const shNeg = this.config.getSegSideBikeShift(seg, -1);
        const shPos = this.config.getSegSideBikeShift(seg, 1);
        if (seg.isHorizLocal) {
          const dNeg =
            seg.nodeA.d + -1 * seg.us * (cfg.asphaltHalf + shNeg);
          const dPos =
            seg.nodeA.d + 1 * seg.us * (cfg.asphaltHalf + shPos);
          const xMin = Math.min(s1, s2);
          const w = Math.abs(s2 - s1);
          const yMin = Math.min(dNeg, dPos);
          const h = Math.abs(dPos - dNeg);
          if (w > 0 && h > 0) ctx.fillRect(xMin, yMin, w, h);
        } else {
          const sNeg =
            seg.nodeA.s + -1 * -seg.ud * (cfg.asphaltHalf + shNeg);
          const sPos =
            seg.nodeA.s + 1 * -seg.ud * (cfg.asphaltHalf + shPos);
          const xMin = Math.min(sNeg, sPos);
          const w = Math.abs(sPos - sNeg);
          const yMin = Math.min(d1, d2);
          const h = Math.abs(d2 - d1);
          if (w > 0 && h > 0) ctx.fillRect(xMin, yMin, w, h);
        }
      } else {
        for (const side of [-1, 1]) {
          const sh = this.config.getSegSideBikeShift(seg, side);
          if (layer === "CURB") {
            fillSegStrip(
              seg,
              s1,
              d1,
              s2,
              d2,
              side,
              cfg.asphaltHalf + sh,
              cfg.curbOuter + sh,
            );
          } else if (layer === "SIDEWALK") {
            fillSegStrip(
              seg,
              s1,
              d1,
              s2,
              d2,
              side,
              cfg.curbOuter + sh,
              cfg.sidewalkOuter + sh,
            );
          } else {
            fillSegStrip(
              seg,
              s1,
              d1,
              s2,
              d2,
              side,
              cfg.sidewalkOuter + sh,
              cfg.totalHalfWidth + sh,
            );
          }
        }
      }
    }

    for (const node of visNodes) {
      if (node.kind === "AVE_CORNER_90" && node.cornerGeom) {
        const g = node.cornerGeom;
        const cfg = g.c1.seg.cfg;
        const asp = cfg.asphaltHalf;
        const off = getLayerOff(cfg);
        const outerShift =
          node.bikeCornerSide === "OUTER"
            ? CONSTANTS.BIKE_MARGIN_SHIFT
            : 0;
        const innerShift =
          node.bikeCornerSide === "INNER"
            ? CONSTANTS.BIKE_MARGIN_SHIFT
            : 0;

        const rOuter = g.trim + asp + outerShift + off;
        const rInner = Math.max(0.5, g.trim - asp - innerShift - off);
        ctx.beginPath();
        ctx.arc(
          g.centerS,
          g.centerD,
          rOuter,
          g.a1,
          g.a2,
          g.anticlockwise,
        );
        ctx.arc(
          g.centerS,
          g.centerD,
          rInner,
          g.a2,
          g.a1,
          !g.anticlockwise,
        );
        ctx.closePath();
        ctx.fill();
      } else if (node.kind === "AVE_CROSS") {
        const horiz = node.connections.find((c) => Math.abs(c.ud) < 0.1);
        const vert = node.connections.find((c) => Math.abs(c.us) < 0.1);
        if (!horiz || !vert) continue;

        const connW = node.connections.find((c) => c.us < -0.5);
        const connE = node.connections.find((c) => c.us > 0.5);
        const connN = node.connections.find((c) => c.ud < -0.5);
        const connS = node.connections.find((c) => c.ud > 0.5);

        const R = node.cornerR;
        const V_asp = vert.seg.cfg.asphaltHalf;
        const H_asp = horiz.seg.cfg.asphaltHalf;
        const Vw = getLayerHalf(vert.seg.cfg);
        const Hw = getLayerHalf(horiz.seg.cfg);
        const rx = Math.max(0.4, R - getLayerOff(vert.seg.cfg));
        const ry = Math.max(0.4, R - getLayerOff(horiz.seg.cfg));
        const cx = node.s;
        const cy = node.d;

        const qShift = (sx, sy) => {
          const hC = sx < 0 ? connW : connE;
          const vC = sy < 0 ? connN : connS;
          return {
            vs:
              vC &&
                vC.seg.hasBikeway &&
                vC.seg.bikeSide * -vC.seg.ud === sx
                ? CONSTANTS.BIKE_MARGIN_SHIFT
                : 0,
            hs:
              hC &&
                hC.seg.hasBikeway &&
                hC.seg.bikeSide * hC.seg.us === sy
                ? CONSTANTS.BIKE_MARGIN_SHIFT
                : 0,
          };
        };

        const tl = qShift(-1, -1),
          tr = qShift(1, -1),
          br = qShift(1, 1),
          bl = qShift(-1, 1);
        const xTL = cx - V_asp - tl.vs - R,
          yTL = cy - H_asp - tl.hs - R;
        const xTR = cx + V_asp + tr.vs + R,
          yTR = cy - H_asp - tr.hs - R;
        const xBR = cx + V_asp + br.vs + R,
          yBR = cy + H_asp + br.hs + R;
        const xBL = cx - V_asp - bl.vs - R,
          yBL = cy + H_asp + bl.hs + R;

        const yN = cy - (connN ? connN.geoTrim : H_asp + R);
        const yS = cy + (connS ? connS.geoTrim : H_asp + R);
        const xW = cx - (connW ? connW.geoTrim : V_asp + R);
        const xE = cx + (connE ? connE.geoTrim : V_asp + R);

        ctx.beginPath();
        ctx.moveTo(cx - Vw - tl.vs, yN);
        ctx.lineTo(cx + Vw + tr.vs, yN);
        ctx.lineTo(cx + Vw + tr.vs, yTR);
        ctx.ellipse(xTR, yTR, rx, ry, 0, Math.PI, Math.PI / 2, true);
        ctx.lineTo(xE, cy - Hw - tr.hs);
        ctx.lineTo(xE, cy + Hw + br.hs);
        ctx.lineTo(xBR, cy + Hw + br.hs);
        ctx.ellipse(xBR, yBR, rx, ry, 0, -Math.PI / 2, Math.PI, true);
        ctx.lineTo(cx + Vw + br.vs, yS);
        ctx.lineTo(cx - Vw - bl.vs, yS);
        ctx.lineTo(cx - Vw - bl.vs, yBL);
        ctx.ellipse(xBL, yBL, rx, ry, 0, 0, -Math.PI / 2, true);
        ctx.lineTo(xW, cy + Hw + bl.hs);
        ctx.lineTo(xW, cy - Hw - tl.hs);
        ctx.lineTo(xTL, cy - Hw - tl.hs);
        ctx.ellipse(xTL, yTL, rx, ry, 0, Math.PI / 2, 0, true);
        ctx.closePath();
        ctx.fill();
      } else if (node.kind === "AVE_T") {
        const stem = node.connections.find((c) => !c.isBar);
        const bars = node.connections.filter((c) => c.isBar);
        const bar = bars[0];
        if (!stem || !bar) continue;

        const R = node.cornerR;
        const B_asp = bar.seg.cfg.asphaltHalf;
        const S_asp = stem.seg.cfg.asphaltHalf;
        const Bw = getLayerHalf(bar.seg.cfg);
        const Sw = getLayerHalf(stem.seg.cfg);
        const rx = Math.max(0.4, R - getLayerOff(bar.seg.cfg));
        const ry = Math.max(0.4, R - getLayerOff(stem.seg.cfg));

        const ps = -stem.ud;
        const pd = stem.us;
        const barNeg = bars.find((b) => b.us * ps + b.ud * pd < -0.5);
        const barPos = bars.find((b) => b.us * ps + b.ud * pd > 0.5);

        const hasBikeToward = (conn, dS, dD) => {
          if (!conn || !conn.seg.hasBikeway) return 0;
          const bS = conn.seg.bikeSide * -conn.seg.ud;
          const bD = conn.seg.bikeSide * conn.seg.us;
          return bS * dS + bD * dD > 0.5
            ? CONSTANTS.BIKE_MARGIN_SHIFT
            : 0;
        };

        const sNeg = hasBikeToward(stem, -ps, -pd);
        const sPos = hasBikeToward(stem, ps, pd);
        const bStemNeg = hasBikeToward(barNeg, stem.us, stem.ud);
        const bStemPos = hasBikeToward(barPos, stem.us, stem.ud);
        const bBackNeg = hasBikeToward(barNeg, -stem.us, -stem.ud);
        const bBackPos = hasBikeToward(barPos, -stem.us, -stem.ud);

        const yTopBar = -(barNeg ? barNeg.geoTrim : S_asp + R);
        const yBotBar = +(barPos ? barPos.geoTrim : S_asp + R);
        const xStem = +(stem.geoTrim || B_asp + R);

        ctx.save();
        ctx.translate(node.s, node.d);
        ctx.rotate(Math.atan2(stem.ud, stem.us));
        ctx.beginPath();
        ctx.moveTo(-(Bw + bBackNeg), yTopBar);
        ctx.lineTo(Bw + bStemNeg, yTopBar);
        ctx.lineTo(Bw + bStemNeg, -(S_asp + sNeg + R));
        ctx.ellipse(
          B_asp + bStemNeg + R,
          -(S_asp + sNeg + R),
          rx,
          ry,
          0,
          Math.PI,
          Math.PI / 2,
          true,
        );
        ctx.lineTo(xStem, -(Sw + sNeg));
        ctx.lineTo(xStem, Sw + sPos);
        ctx.lineTo(B_asp + bStemPos + R, Sw + sPos);
        ctx.ellipse(
          B_asp + bStemPos + R,
          S_asp + sPos + R,
          rx,
          ry,
          0,
          -Math.PI / 2,
          Math.PI,
          true,
        );
        ctx.lineTo(Bw + bStemPos, yBotBar);
        ctx.lineTo(-(Bw + bBackPos), yBotBar);
        if (bBackNeg > bBackPos) {
          const yNear = Math.min(yBotBar - 0.5, S_asp + sPos);
          const yMid = (yNear + yBotBar) * 0.5;
          ctx.bezierCurveTo(
            -(Bw + bBackPos),
            yMid,
            -(Bw + bBackNeg),
            yMid,
            -(Bw + bBackNeg),
            yNear,
          );
        } else if (bBackPos > bBackNeg) {
          const yNear = Math.max(yTopBar + 0.5, -(S_asp + sNeg));
          const yMid = (yNear + yTopBar) * 0.5;
          ctx.lineTo(-(Bw + bBackPos), yNear);
          ctx.bezierCurveTo(
            -(Bw + bBackPos),
            yMid,
            -(Bw + bBackNeg),
            yMid,
            -(Bw + bBackNeg),
            yTopBar,
          );
        }
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      } else if (isNonSidewalkNode(node)) {
        const flareR = CONSTANTS.FILLET_RADIUS;
        const baseH = node.otherAsphaltHalf;
        const totH = node.otherTotalHalf;
        const flareEnd = baseH + flareR;

        if (layer === "ASPHALT") {
          for (const c of node.connections) {
            const cfg = c.seg.cfg;
            const halfNeg =
              cfg.asphaltHalf + this.config.getConnSideBikeShift(c, -1);
            const halfPos =
              cfg.asphaltHalf + this.config.getConnSideBikeShift(c, 1);

            ctx.save();
            ctx.translate(node.s, node.d);
            ctx.rotate(Math.atan2(c.ud, c.us));
            ctx.beginPath();
            ctx.moveTo(baseH, -(halfNeg + flareR));
            ctx.quadraticCurveTo(baseH, -halfNeg, flareEnd, -halfNeg);
            ctx.lineTo(flareEnd, halfPos);
            ctx.quadraticCurveTo(baseH, halfPos, baseH, halfPos + flareR);
            ctx.closePath();
            ctx.fill();
            ctx.restore();
          }
        } else if (layer === "CURB") {
          ctx.fillStyle = this.mat("concreteCurb");
          for (const c of node.connections) {
            const cfg = c.seg.cfg;
            ctx.save();
            ctx.translate(node.s, node.d);
            ctx.rotate(Math.atan2(c.ud, c.us));
            for (const side of [-1, 1]) {
              const sh = this.config.getConnSideBikeShift(c, side);
              const aspEdge = cfg.asphaltHalf + sh;
              const curbOut = cfg.curbOuter + sh;
              const hwReachY = aspEdge + flareR;

              ctx.beginPath();
              ctx.moveTo(flareEnd, side * curbOut);
              ctx.quadraticCurveTo(
                totH,
                side * curbOut,
                totH,
                side * hwReachY,
              );
              ctx.lineTo(baseH, side * hwReachY);
              ctx.lineTo(baseH, side * aspEdge);
              ctx.lineTo(flareEnd, side * aspEdge);
              ctx.closePath();
              ctx.fill();
            }
            ctx.restore();
          }
        } else if (layer === "SIDEWALK" || layer === "VERGE") {
          const hwSwOutX = totH + CONSTANTS.SIDEWALK_WIDTH;
          for (const c of node.connections) {
            const cfg = c.seg.cfg;
            const swW = cfg.sidewalkWidth ?? CONSTANTS.SIDEWALK_WIDTH;
            const swLatBase = cfg.curbOuter + swW * 0.5;
            if (this.hasCrossRoadSidewalk(node, c)) {
              ctx.save();
              ctx.translate(node.s, node.d);
              ctx.rotate(Math.atan2(c.ud, c.us));
              ctx.fillStyle =
                layer === "VERGE" ? "#64748b" : this.mat("sidewalkTile");
              const pad = layer === "VERGE" ? cfg.vergeWidth : 0;

              for (const side of [-1, 1]) {
                const sh = this.config.getConnSideBikeShift(c, side);
                const aspEdge = cfg.asphaltHalf + sh;
                const curbOut = cfg.curbOuter + sh;
                const swOut = cfg.sidewalkOuter + sh;
                const hwReachY = aspEdge + flareR;

                ctx.beginPath();
                ctx.moveTo(flareEnd, side * (swOut + pad));
                ctx.quadraticCurveTo(
                  hwSwOutX + pad,
                  side * (swOut + pad),
                  hwSwOutX,
                  side * hwReachY,
                );
                ctx.lineTo(totH, side * hwReachY);
                ctx.quadraticCurveTo(
                  totH,
                  side * curbOut,
                  flareEnd,
                  side * curbOut,
                );
                ctx.closePath();
                ctx.fill();
              }
              ctx.restore();
            } else if (layer === "SIDEWALK") {
              const trimSW = totH + flareR;
              const ps = -c.ud;
              const pd = c.us;
              for (const side of [-1, 1]) {
                const sh = this.config.getConnSideBikeShift(c, side);
                const swLat = swLatBase + sh;
                this.drawFragmentedSidewalkTransition(
                  ctx,
                  node.s + c.us * trimSW + ps * side * swLat,
                  node.d + c.ud * trimSW + pd * side * swLat,
                  -c.us,
                  -c.ud,
                  swW,
                  6.5,
                  c.seg.index * 23 + (side > 0 ? 1 : 0),
                );
              }
            }
          }
        }
      } else if (
        node.kind === "AVE_DEAD_END" &&
        node.connections.length === 1
      ) {
        const c = node.connections[0];
        const cfg = c.seg.cfg;
        const R_cul = node.culDeSacRadius || cfg.asphaltHalf + 4.2;
        if (node.deadEndType === "CUL_DE_SAC") {
          const extraR = getLayerHalf(cfg) - cfg.asphaltHalf;
          ctx.beginPath();
          ctx.arc(node.s, node.d, R_cul + extraR, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  drawBikewayAsphaltPass(ctx, visSegs, visNodes) {
    const bikeHalf = CONSTANTS.BIKE_HALF_WIDTH;
    const divW = CONSTANTS.BIKE_DIVIDER_WIDTH;
    if (this.getVisualZoom() >= 0.06) {
      const divW = CONSTANTS.BIKE_DIVIDER_WIDTH;
      const getDividerTrim = (node, fallbackTrim) =>
        node.otherAsphaltHalf
          ? node.otherAsphaltHalf + CONSTANTS.FILLET_RADIUS
          : fallbackTrim || 0;

      ctx.fillStyle = this.mat("concreteCurb");
      for (const seg of visSegs) {
        if (!seg.hasBikeway) continue;
        const trimA = getDividerTrim(seg.nodeA, seg.geoTrimA);
        const trimB = getDividerTrim(seg.nodeB, seg.geoTrimB);
        const s1 = seg.nodeA.s + seg.us * trimA;
        const d1 = seg.nodeA.d + seg.ud * trimA;
        const s2 = seg.nodeB.s - seg.us * trimB;
        const d2 = seg.nodeB.d - seg.ud * trimB;

        const lat0 = seg.cfg.asphaltHalf;
        const lat1 = lat0 + divW;
        if (seg.isHorizLocal) {
          const dA = seg.nodeA.d + seg.bikeSide * seg.us * lat0;
          const dB = seg.nodeA.d + seg.bikeSide * seg.us * lat1;
          const w = Math.abs(s2 - s1);
          if (w > 0)
            ctx.fillRect(
              Math.min(s1, s2),
              Math.min(dA, dB),
              w,
              Math.abs(dB - dA),
            );
        } else {
          const sA = seg.nodeA.s + seg.bikeSide * -seg.ud * lat0;
          const sB = seg.nodeA.s + seg.bikeSide * -seg.ud * lat1;
          const h = Math.abs(d2 - d1);
          if (h > 0)
            ctx.fillRect(
              Math.min(sA, sB),
              Math.min(d1, d2),
              Math.abs(sB - sA),
              h,
            );
        }
      }
    }
    ctx.fillStyle = this.mat("asphaltBike");

    for (const seg of visSegs) {
      if (!seg.hasBikeway) continue;
      const trimA = seg.geoTrimA || 0;
      const trimB = seg.geoTrimB || 0;
      const s1 = seg.nodeA.s + seg.us * trimA;
      const d1 = seg.nodeA.d + seg.ud * trimA;
      const s2 = seg.nodeB.s - seg.us * trimB;
      const d2 = seg.nodeB.d - seg.ud * trimB;

      const lat0 = seg.cfg.asphaltHalf + divW;
      const lat1 = lat0 + bikeHalf * 2;
      if (seg.isHorizLocal) {
        const dA = seg.nodeA.d + seg.bikeSide * seg.us * lat0;
        const dB = seg.nodeA.d + seg.bikeSide * seg.us * lat1;
        const w = Math.abs(s2 - s1);
        if (w > 0)
          ctx.fillRect(
            Math.min(s1, s2),
            Math.min(dA, dB),
            w,
            Math.abs(dB - dA),
          );
      } else {
        const sA = seg.nodeA.s + seg.bikeSide * -seg.ud * lat0;
        const sB = seg.nodeA.s + seg.bikeSide * -seg.ud * lat1;
        const h = Math.abs(d2 - d1);
        if (h > 0)
          ctx.fillRect(
            Math.min(sA, sB),
            Math.min(d1, d2),
            Math.abs(sB - sA),
            h,
          );
      }
    }

    for (const node of visNodes) {
      const bConns = (node.connections || []).filter(
        (c) => c.seg.hasBikeway,
      );
      if (bConns.length === 0) continue;

      if (
        node.kind === "AVE_CORNER_90" &&
        node.cornerGeom &&
        bConns.length === 2
      ) {
        const g = node.cornerGeom;
        const asp = g.c1.seg.cfg.asphaltHalf;
        const rCenter =
          node.bikeCornerSide === "INNER"
            ? g.trim - (asp + divW + bikeHalf)
            : g.trim + (asp + divW + bikeHalf);
        if (rCenter > 1) {
          ctx.beginPath();
          ctx.arc(
            g.centerS,
            g.centerD,
            rCenter + bikeHalf,
            g.a1,
            g.a2,
            g.anticlockwise,
          );
          ctx.arc(
            g.centerS,
            g.centerD,
            Math.max(0.2, rCenter - bikeHalf),
            g.a2,
            g.a1,
            !g.anticlockwise,
          );
          ctx.closePath();
          ctx.fill();
        }
        continue;
      }

      const getBikeCenterSD = (conn) => {
        const seg = conn.seg;
        const off = seg.cfg.asphaltHalf + divW + bikeHalf;
        return {
          s: seg.nodeA.s + seg.bikeSide * -seg.ud * off,
          d: seg.nodeA.d + seg.bikeSide * seg.us * off,
        };
      };

      for (const c of bConns) {
        const isH = Math.abs(c.ud) < 0.1;
        const ctr = getBikeCenterSD(c);
        const trimArm =
          c.geoTrim > 0
            ? c.geoTrim
            : node.otherAsphaltHalf
              ? node.otherAsphaltHalf + CONSTANTS.FILLET_RADIUS
              : 10;
        const startCoord = isH
          ? node.s + c.us * trimArm
          : node.d + c.ud * trimArm;

        const perpBikes = bConns.filter(
          (o) => Math.abs(c.us * o.us + c.ud * o.ud) < 0.2,
        );
        let endCoord = isH ? node.s : node.d;
        if (perpBikes.length > 0) {
          const coords = perpBikes.map((p) => {
            const pCtr = getBikeCenterSD(p);
            return isH ? pCtr.s : pCtr.d;
          });

          endCoord =
            c.us + c.ud > 0
              ? Math.min(...coords) - bikeHalf
              : Math.max(...coords) + bikeHalf;
        } else {
          const opp = bConns.find(
            (o) => c.us * o.us + c.ud * o.ud < -0.9,
          );
          if (opp) {
            endCoord = isH ? node.s : node.d;
          }
        }

        const a = Math.min(startCoord, endCoord);
        const b = Math.max(startCoord, endCoord);
        if (b > a) {
          if (isH) ctx.fillRect(a, ctr.d - bikeHalf, b - a, bikeHalf * 2);
          else ctx.fillRect(ctr.s - bikeHalf, a, bikeHalf * 2, b - a);
        }
      }
    }
  }

  drawBikeLaneStencil(ctx, x, y, angle, isH) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(0.82, isH ? 0.82 : -0.82);

    ctx.fillStyle = this.mat("#f8fafc");
    ctx.beginPath();
    ctx.moveTo(2.25, 0);
    ctx.lineTo(1.3, -0.44);
    ctx.lineTo(1.3, 0.44);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = this.mat("#f8fafc");
    ctx.lineWidth = 0.085;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    ctx.beginPath();
    ctx.arc(-0.68, 0.16, 0.25, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0.48, 0.16, 0.25, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(-0.68, 0.16);
    ctx.lineTo(-0.14, 0.16);
    ctx.lineTo(0.3, -0.2);
    ctx.lineTo(-0.24, -0.18);
    ctx.closePath();
    ctx.moveTo(-0.14, 0.16);
    ctx.lineTo(-0.26, -0.28);
    ctx.moveTo(-0.38, -0.28);
    ctx.lineTo(-0.14, -0.28);
    ctx.moveTo(0.48, 0.16);
    ctx.lineTo(0.28, -0.26);
    ctx.moveTo(0.18, -0.34);
    ctx.lineTo(0.38, -0.32);
    ctx.stroke();

    ctx.restore();
  }

  renderBikewayMarkings(ctx, visSegs, visNodes, lod) {
    const isH = this.config.mainOrientation === "H";
    const worldRightSign = isH ? 1 : -1;
    const bikeHalf = CONSTANTS.BIKE_HALF_WIDTH;
    const laneHalf = CONSTANTS.BIKE_LANE_WIDTH * 0.5;
    const divW = CONSTANTS.BIKE_DIVIDER_WIDTH;

    for (const seg of visSegs) {
      if (!seg.hasBikeway) continue;
      const tStart = Math.max(0, seg.trimA - 0.8);
      const tEnd = Math.min(seg.length, seg.length - (seg.trimB - 0.8));
      if (tEnd <= tStart + 1) continue;

      const latCenter =
        seg.bikeSide * (seg.cfg.asphaltHalf + divW + bikeHalf);
      const latPos = latCenter + worldRightSign * laneHalf;
      const latNeg = latCenter - worldRightSign * laneHalf;

      const drawLine = (lat, a, b, dashed) => {
        const x1 = seg.nodeA.s + seg.us * a + -seg.ud * lat;
        const y1 = seg.nodeA.d + seg.ud * a + seg.us * lat;
        const x2 = seg.nodeA.s + seg.us * b + -seg.ud * lat;
        const y2 = seg.nodeA.d + seg.ud * b + seg.us * lat;
        if (dashed)
          this.drawAnchoredDashedLine(ctx, x1, y1, x2, y2, [2.0, 2.5]);
        else {
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
        }
      };

      ctx.strokeStyle = this.mat("rgba(248, 250, 252, 0.88)");
      ctx.lineWidth = 0.08;
      ctx.setLineDash([]);
      drawLine(latCenter - bikeHalf + 0.08, tStart, tEnd, false);
      drawLine(latCenter + bikeHalf - 0.08, tStart, tEnd, false);

      ctx.strokeStyle = this.mat("rgba(248, 250, 252, 0.92)");
      ctx.lineWidth = 0.08;
      drawLine(latCenter, tStart, tEnd, true);

      const cA = seg.nodeA.connections.find((c) => c.seg === seg);
      const cB = seg.nodeB.connections.find((c) => c.seg === seg);
      const stopA = cA ? cA.stopDist : 0;
      const stopB = cB ? cB.stopDist : 0;

      if (stopA > 0 && seg.length > stopA + stopB + 8) {
        ctx.strokeStyle = this.mat("#ffffff");
        ctx.lineWidth = 0.28;
        const sx = seg.nodeA.s + seg.us * stopA;
        const sy = seg.nodeA.d + seg.ud * stopA;
        ctx.beginPath();
        ctx.moveTo(
          sx + -seg.ud * (latNeg - laneHalf + 0.1),
          sy + seg.us * (latNeg - laneHalf + 0.1),
        );
        ctx.lineTo(
          sx + -seg.ud * (latNeg + laneHalf - 0.06),
          sy + seg.us * (latNeg + laneHalf - 0.06),
        );
        ctx.stroke();

        if (lod >= 2) {
          const tSym = stopA + 3.0;
          this.drawBikeLaneStencil(
            ctx,
            seg.nodeA.s + seg.us * tSym + -seg.ud * latNeg,
            seg.nodeA.d + seg.ud * tSym + seg.us * latNeg,
            Math.atan2(-seg.ud, -seg.us),
            isH,
          );
        }
      }

      if (stopB > 0 && seg.length > stopA + stopB + 8) {
        ctx.strokeStyle = this.mat("#ffffff");
        ctx.lineWidth = 0.28;
        const tStopB = seg.length - stopB;
        const sx = seg.nodeA.s + seg.us * tStopB;
        const sy = seg.nodeA.d + seg.ud * tStopB;
        ctx.beginPath();
        ctx.moveTo(
          sx + -seg.ud * (latPos - laneHalf + 0.06),
          sy + seg.us * (latPos - laneHalf + 0.06),
        );
        ctx.lineTo(
          sx + -seg.ud * (latPos + laneHalf - 0.1),
          sy + seg.us * (latPos + laneHalf - 0.1),
        );
        ctx.stroke();

        if (lod >= 2) {
          const tSym = tStopB - 3.0;
          this.drawBikeLaneStencil(
            ctx,
            seg.nodeA.s + seg.us * tSym + -seg.ud * latPos,
            seg.nodeA.d + seg.ud * tSym + seg.us * latPos,
            Math.atan2(seg.ud, seg.us),
            isH,
          );
        }
      }

      if (lod >= 2 && seg.length - stopA - stopB > 36) {
        const firstT = tStart + 18;
        const lastT = tEnd - 18;
        for (let t = firstT; t <= lastT; t += 55) {
          this.drawBikeLaneStencil(
            ctx,
            seg.nodeA.s + seg.us * t + -seg.ud * latPos,
            seg.nodeA.d + seg.ud * t + seg.us * latPos,
            Math.atan2(seg.ud, seg.us),
            isH,
          );
          this.drawBikeLaneStencil(
            ctx,
            seg.nodeA.s + seg.us * t + -seg.ud * latNeg,
            seg.nodeA.d + seg.ud * t + seg.us * latNeg,
            Math.atan2(-seg.ud, -seg.us),
            isH,
          );
        }
      }
    }

    for (const node of visNodes) {
      const bConns = (node.connections || []).filter(
        (c) => c.seg.hasBikeway,
      );
      if (bConns.length === 0) continue;

      if (
        node.kind === "AVE_CORNER_90" &&
        node.cornerGeom &&
        bConns.length === 2
      ) {
        const g = node.cornerGeom;
        const asp = g.c1.seg.cfg.asphaltHalf;
        const rCenter =
          node.bikeCornerSide === "INNER"
            ? g.trim - (asp + divW + bikeHalf)
            : g.trim + (asp + divW + bikeHalf);
        if (rCenter > 1) {
          ctx.strokeStyle = this.mat("rgba(248, 250, 252, 0.90)");
          ctx.lineWidth = 0.08;
          ctx.setLineDash([2.0, 2.5]);
          ctx.beginPath();
          ctx.arc(
            g.centerS,
            g.centerD,
            rCenter,
            g.a1,
            g.a2,
            g.anticlockwise,
          );
          ctx.stroke();
          ctx.setLineDash([]);
        }
      } else if (
        node.kind === "AVE_CROSS" ||
        node.kind === "AVE_T" ||
        node.kind === "MAIN_AVE_CROSS" ||
        node.kind === "BRANCH_AVE_CROSS" ||
        node.kind === "EXP_AVE_CROSS"
      ) {
        ctx.strokeStyle = this.mat("rgba(248, 250, 252, 0.88)");
        ctx.lineWidth = 0.09;
        for (const c of bConns) {
          const opp = bConns.find(
            (o) => c.us * o.us + c.ud * o.ud < -0.9,
          );
          if (!opp || c.seg.index > opp.seg.index) continue;
          const isHSeg = Math.abs(c.ud) < 0.1;
          const off = c.seg.cfg.asphaltHalf + divW + bikeHalf;
          const cFixed = isHSeg
            ? c.seg.nodeA.d + c.seg.bikeSide * c.seg.us * off
            : c.seg.nodeA.s + c.seg.bikeSide * -c.seg.ud * off;
          const span = (node.otherAsphaltHalf || 10) + 4;
          if (isHSeg) {
            this.drawAnchoredDashedLine(
              ctx,
              node.s - span,
              cFixed - bikeHalf + 0.08,
              node.s + span,
              cFixed - bikeHalf + 0.08,
              [1.2, 1.2],
            );
            this.drawAnchoredDashedLine(
              ctx,
              node.s - span,
              cFixed + bikeHalf - 0.08,
              node.s + span,
              cFixed + bikeHalf - 0.08,
              [1.2, 1.2],
            );
          } else {
            this.drawAnchoredDashedLine(
              ctx,
              cFixed - bikeHalf + 0.08,
              node.d - span,
              cFixed - bikeHalf + 0.08,
              node.d + span,
              [1.2, 1.2],
            );
            this.drawAnchoredDashedLine(
              ctx,
              cFixed + bikeHalf - 0.08,
              node.d - span,
              cFixed + bikeHalf - 0.08,
              node.d + span,
              [1.2, 1.2],
            );
          }
        }
      }
    }
  }

  drawAvenueTireTracks(ctx, visSegs) {
    ctx.fillStyle = this.mat("rgba(15, 17, 21, 0.22)");
    for (const seg of visSegs) {
      const trimA = seg.trimA || 0;
      const trimB = seg.trimB || 0;
      const t1 = Math.min(seg.length, trimA);
      const t2 = Math.max(t1, seg.length - trimB);
      if (t2 <= t1) continue;

      const s1 = seg.nodeA.s + seg.us * t1;
      const d1 = seg.nodeA.d + seg.ud * t1;
      const len = t2 - t1;
      const dirs = seg.cfg.oneWay ? [1] : [-1, 1];

      for (const dir of dirs) {
        for (let lane = 0; lane < seg.cfg.lanesPerDir; lane++) {
          const lat = this.nav.getAveLaneOffset(seg.cfg, dir, lane);
          if (seg.isHorizLocal) {
            const xMin = Math.min(s1, s1 + seg.us * len);
            ctx.fillRect(
              xMin,
              d1 + lat - 1.0 * LANE_K,
              len,
              0.55 * LANE_K,
            );
            ctx.fillRect(
              xMin,
              d1 + lat + 0.45 * LANE_K,
              len,
              0.55 * LANE_K,
            );
          } else {
            const yMin = Math.min(d1, d1 + seg.ud * len);
            const sPos = s1 + -seg.ud * lat;
            ctx.fillRect(sPos - 1.0 * LANE_K, yMin, 0.55 * LANE_K, len);
            ctx.fillRect(sPos + 0.45 * LANE_K, yMin, 0.55 * LANE_K, len);
          }
        }
      }
    }
  }

  drawBusLaneStencil(ctx, x, y, angle, isH) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(0.76, isH ? 0.76 : -0.76);
    ctx.rotate(Math.PI / 2);

    ctx.fillStyle = "rgba(251, 191, 36, 0.78)";
    ctx.beginPath();
    ctx.roundRect(-0.92, -1.05, 1.84, 1.92, 0.24);
    ctx.fill();

    ctx.fillRect(-1.14, -0.48, 0.18, 0.42);
    ctx.fillRect(0.96, -0.48, 0.18, 0.42);
    ctx.fillRect(-1.02, -0.32, 0.14, 0.08);
    ctx.fillRect(0.88, -0.32, 0.14, 0.08);

    ctx.fillRect(-0.8, 0.85, 0.34, 0.28);
    ctx.fillRect(0.46, 0.85, 0.34, 0.28);

    ctx.fillStyle = "#262930";
    ctx.fillRect(-0.46, -0.92, 0.92, 0.16);
    ctx.beginPath();
    ctx.roundRect(-0.74, -0.66, 1.48, 0.82, 0.12);
    ctx.fill();

    ctx.beginPath();
    ctx.arc(-0.58, 0.48, 0.14, 0, Math.PI * 2);
    ctx.arc(0.58, 0.48, 0.14, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillRect(-0.32, 0.4, 0.64, 0.07);
    ctx.fillRect(-0.32, 0.53, 0.64, 0.07);

    ctx.restore();
  }

  renderAvenueMarkings(ctx, visSegs, visNodes) {
    for (const seg of visSegs) {
      const cfg = seg.cfg;
      const tStart = Math.max(0, seg.trimA - 1.2);
      const tEnd = Math.min(seg.length, seg.length - (seg.trimB - 1.2));
      if (tEnd <= tStart) continue;

      const drawLine = (lat, isDashed) => {
        const x1 = seg.nodeA.s + seg.us * tStart + -seg.ud * lat;
        const y1 = seg.nodeA.d + seg.ud * tStart + seg.us * lat;
        const x2 = seg.nodeA.s + seg.us * tEnd + -seg.ud * lat;
        const y2 = seg.nodeA.d + seg.ud * tEnd + seg.us * lat;
        if (isDashed) {
          this.drawAnchoredDashedLine(ctx, x1, y1, x2, y2, [3.2, 4.4]);
        } else {
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
        }
      };

      ctx.strokeStyle = this.mat("#f1f5f9");
      ctx.lineWidth = 0.11 * LANE_K;
      ctx.setLineDash([]);
      drawLine(-(cfg.asphaltHalf - 0.18), false);
      drawLine(cfg.asphaltHalf - 0.18, false);

      if (seg.isBusway || seg.cfg.isBusOnly) {
        const busLat = this.nav.getAveLaneOffset(cfg, 1, 0);
        const busLatNeg = this.nav.getAveLaneOffset(cfg, -1, 0);
        ctx.strokeStyle = this.mat("paintYellowSoft");
        ctx.lineWidth = 0.11 * LANE_K;
        ctx.setLineDash([]);
        drawLine(busLat + CONSTANTS.LANE_WIDTH * 0.46, false);
        if (!cfg.oneWay) {
          drawLine(busLatNeg - CONSTANTS.LANE_WIDTH * 0.46, false);
        }
        if (this.getVisualZoom() > 0.08 && tEnd - tStart > 28) {
          const isH = this.config.mainOrientation === "H";
          const segAngle = Math.atan2(seg.ud, seg.us);
          for (let t = tStart + 18; t <= tEnd - 18; t += 48) {
            this.drawBusLaneStencil(
              ctx,
              seg.nodeA.s + seg.us * t + -seg.ud * busLat,
              seg.nodeA.d + seg.ud * t + seg.us * busLat,
              segAngle,
              isH,
            );
            if (!cfg.oneWay) {
              this.drawBusLaneStencil(
                ctx,
                seg.nodeA.s + seg.us * t + -seg.ud * busLatNeg,
                seg.nodeA.d + seg.ud * t + seg.us * busLatNeg,
                segAngle + Math.PI,
                isH,
              );
            }
          }
        }
      }

      if (cfg.oneWay) {
        if (this.getVisualZoom() > 0.04) {
          ctx.strokeStyle = this.mat("rgba(248, 250, 252, 0.88)");
          ctx.lineWidth = 0.1 * LANE_K;
          for (let div = 1; div < cfg.lanesPerDir; div++) {
            if (cfg.key === "STREET_1W") break;
            drawLine(
              (div - cfg.lanesPerDir / 2) * CONSTANTS.LANE_WIDTH,
              true,
            );
          }
        }
        if (this.getVisualZoom() > 0.08) {
          ctx.fillStyle = this.mat("rgba(248, 250, 252, 0.72)");
          const segAngle = Math.atan2(seg.ud, seg.us);
          for (let t = tStart + 24; t <= tEnd - 24; t += 52) {
            for (let l = 0; l < cfg.lanesPerDir; l++) {
              const lat =
                (l - (cfg.lanesPerDir - 1) / 2) * CONSTANTS.LANE_WIDTH;
              const ax = seg.nodeA.s + seg.us * t + -seg.ud * lat;
              const ay = seg.nodeA.d + seg.ud * t + seg.us * lat;
              ctx.save();
              ctx.translate(ax, ay);
              ctx.rotate(segAngle);
              ctx.beginPath();
              ctx.moveTo(1.45, 0);
              ctx.lineTo(0.2, -0.58);
              ctx.lineTo(0.2, -0.18);
              ctx.lineTo(-1.45, -0.18);
              ctx.lineTo(-1.45, 0.18);
              ctx.lineTo(0.2, 0.18);
              ctx.lineTo(0.2, 0.58);
              ctx.closePath();
              ctx.fill();
              ctx.restore();
            }
          }
        }
      } else {
        const halfMed = cfg.medianWidth * 0.5;
        if (cfg.medianWidth <= 0) {
          if (this.getVisualZoom() > 0.03) {
            ctx.strokeStyle = this.mat("rgba(248, 250, 252, 0.92)");
            ctx.lineWidth = 0.1 * LANE_K;
            drawLine(0, true);
          }
        } else {
          ctx.strokeStyle = this.mat("#f1f5f9");
          ctx.lineWidth = 0.11 * LANE_K;
          ctx.setLineDash([]);
          drawLine(-halfMed, false);
          drawLine(halfMed, false);
        }

        if (cfg.lanesPerDir > 1 && this.getVisualZoom() > 0.04) {
          ctx.strokeStyle = this.mat("rgba(248, 250, 252, 0.88)");
          ctx.lineWidth = 0.1 * LANE_K;
          for (let div = 1; div < cfg.lanesPerDir; div++) {
            const dOff = halfMed + div * CONSTANTS.LANE_WIDTH;
            drawLine(-dOff, true);
            drawLine(dOff, true);
          }
        }
      }
    }

    for (const node of visNodes) {
      if (node.kind === "AVE_CORNER_90" && node.cornerGeom) {
        const g = node.cornerGeom;
        const cfg = g.c1.seg.cfg;
        const drawArcLine = (r, color, w, dashed) => {
          if (r <= 0.5) return;
          ctx.strokeStyle = this.mat(color);
          ctx.lineWidth = w * LANE_K;
          if (dashed) ctx.setLineDash([3.2, 4.4]);
          else ctx.setLineDash([]);
          ctx.beginPath();
          ctx.arc(g.centerS, g.centerD, r, g.a1, g.a2, g.anticlockwise);
          ctx.stroke();
          ctx.setLineDash([]);
        };

        drawArcLine(
          g.trim - (cfg.asphaltHalf - 0.18),
          "#f1f5f9",
          0.11,
          false,
        );
        drawArcLine(
          g.trim + (cfg.asphaltHalf - 0.18),
          "#f1f5f9",
          0.11,
          false,
        );
        if (cfg.oneWay) {
          if (this.getVisualZoom() > 0.04 && cfg.key !== "STREET_1W") {
            drawArcLine(
              g.trim - CONSTANTS.LANE_WIDTH * 0.5,
              "rgba(248,250,252,0.88)",
              0.1,
              true,
            );
            drawArcLine(
              g.trim + CONSTANTS.LANE_WIDTH * 0.5,
              "rgba(248,250,252,0.88)",
              0.1,
              true,
            );
          }
        } else {
          const halfMed = cfg.medianWidth * 0.5;
          if (cfg.medianWidth <= 0) {
            drawArcLine(g.trim, "rgba(248,250,252,0.92)", 0.1, true);
          } else {
            drawArcLine(g.trim - halfMed, "#f1f5f9", 0.11, false);
            drawArcLine(g.trim + halfMed, "#f1f5f9", 0.11, false);
          }
        }
      }
    }
  }

  renderAvenueCrosswalks(ctx, visNodes) {
    if (this.getVisualZoom() < 0.03) return;
    const stripePaint = this.mat("#f8fafc");
    const stopPaint = this.mat("#ffffff");

    for (const node of visNodes) {
      if (!node.crosswalks || node.crosswalks.length === 0) continue;

      for (const cw of node.crosswalks) {
        const cwAngle = Math.atan2(cw.ud, cw.us);

        ctx.save();
        ctx.translate(cw.sCenter, cw.dCenter);
        ctx.rotate(cwAngle);

        ctx.fillStyle = stripePaint;
        const drawStripeSpan = (latStart, latEnd) => {
          for (let p = latStart; p < latEnd - 0.25; p += 0.88) {
            const barW = Math.min(0.38, latEnd - p);
            ctx.fillRect(-cw.width * 0.5, p, cw.width, barW);
          }
        };

        if (cw.medianHalf > 0.4) {
          drawStripeSpan(
            -(cw.asphaltHalf - 0.28),
            -(cw.medianHalf + 0.22),
          );
          drawStripeSpan(cw.medianHalf + 0.22, cw.asphaltHalf - 0.28);
        } else {
          drawStripeSpan(-(cw.asphaltHalf - 0.28), cw.asphaltHalf - 0.28);
        }

        if (cw.bikeSide) {
          const bStart =
            cw.asphaltHalf + CONSTANTS.BIKE_DIVIDER_WIDTH + 0.14;
          const bEnd =
            cw.asphaltHalf + CONSTANTS.BIKE_MARGIN_SHIFT - 0.14;
          if (cw.bikeSide > 0) drawStripeSpan(bStart, bEnd);
          else drawStripeSpan(-bEnd, -bStart);
        }

        if (cw.kind === "AVE_ARM" && cw.conn) {
          const seg = cw.conn.seg;
          const cfg = seg.cfg;
          const stopX = cw.width * 0.5 + CONSTANTS.AVE_CROSSWALK_GAP;
          const incomingDir = -cw.conn.segDirFromNode;

          const otherNode =
            cw.conn.segDirFromNode === 1 ? seg.nodeB : seg.nodeA;
          const otherConn = otherNode.connections.find(
            (c) => c.seg === seg,
          );
          const otherBlockDist =
            otherConn && otherConn.crosswalkDist > 0
              ? otherConn.crosswalkDist + cw.width * 0.5 + 0.5
              : otherConn
                ? otherConn.geoTrim + 0.5
                : 0;

          if (cw.stopDist + otherBlockDist <= seg.length) {
            ctx.strokeStyle = stopPaint;
            ctx.lineWidth = 0.36 * LANE_K;
            ctx.setLineDash([]);

            if (cfg.oneWay) {
              if (incomingDir === 1) {
                ctx.beginPath();
                ctx.moveTo(stopX, -(cfg.asphaltHalf - 0.22));
                ctx.lineTo(stopX, cfg.asphaltHalf - 0.22);
                ctx.stroke();
              }
            } else {
              const approachLatSign =
                this.config.mainOrientation === "H" ? -1 : 1;
              const yA = approachLatSign * (cw.medianHalf + 0.22);
              const yB = approachLatSign * (cfg.asphaltHalf - 0.22);
              ctx.beginPath();
              ctx.moveTo(stopX, yA);
              ctx.lineTo(stopX, yB);
              ctx.stroke();
            }
          }
        }

        ctx.restore();
      }
    }
  }

  renderAvenueMedians(ctx, visSegs, visNodes) {
    const curbW = CONSTANTS.AVE_CURB_WIDTH;
    const isH = this.config.mainOrientation === "H";
    const extSD = PERSPECTIVE.getExtrudeSD(isH);
    const zMed = 0.16;

    for (const seg of visSegs) {
      const cfg = seg.cfg;
      if (cfg.oneWay || cfg.medianWidth <= 0) continue;

      const halfMed = cfg.medianWidth * 0.5;
      const tStart = Math.max(0, seg.trimA - 0.8);
      const tEnd = Math.min(seg.length, seg.length - (seg.trimB - 0.8));
      const len = tEnd - tStart;
      if (len <= 1.0) continue;

      const segAng = Math.atan2(seg.ud, seg.us);
      const cosA = Math.cos(segAng);
      const sinA = Math.sin(segAng);
      const lx = extSD.s * cosA + extSD.d * sinA;
      const ly = -extSD.s * sinA + extSD.d * cosA;

      ctx.save();
      ctx.translate(
        seg.nodeA.s + seg.us * tStart,
        seg.nodeA.d + seg.ud * tStart,
      );
      ctx.rotate(segAng);

      ctx.fillStyle = "#475569";
      ctx.beginPath();
      ctx.roundRect(0, -halfMed + 0.06, len, (halfMed - 0.06) * 2, 0.55);
      ctx.fill();

      ctx.translate(lx * zMed, ly * zMed);

      ctx.fillStyle = this.mat("concreteCurb");
      ctx.beginPath();
      ctx.roundRect(0, -halfMed + 0.06, len, (halfMed - 0.06) * 2, 0.55);
      ctx.fill();

      const innerH = halfMed - 0.06 - curbW;
      if (innerH > 0.2 && len > curbW * 2) {
        ctx.fillStyle = this.mat("#274923");
        ctx.beginPath();
        ctx.roundRect(curbW, -innerH, len - curbW * 2, innerH * 2, 0.4);
        ctx.fill();
      }

      if (cfg.hasMedianSidewalk) {
        const medSwHalf = cfg.medianSidewalkWidth * 0.5;
        ctx.fillStyle = this.mat("concreteCurb");
        ctx.fillRect(0, -(medSwHalf + 0.14), len, (medSwHalf + 0.14) * 2);

        ctx.fillStyle = this.mat("sidewalkTile");
        ctx.fillRect(0, -medSwHalf, len, medSwHalf * 2);
      }

      ctx.restore();
    }

    for (const node of visNodes) {
      if (node.kind === "AVE_CORNER_90" && node.cornerGeom) {
        const g = node.cornerGeom;
        const cfg = g.c1.seg.cfg;
        if (cfg.oneWay || cfg.medianWidth <= 0) continue;

        const halfMed = cfg.medianWidth * 0.5;
        const rCenter = g.trim;
        ctx.lineCap = "butt";

        ctx.strokeStyle = "#475569";
        ctx.lineWidth = (halfMed - 0.06) * 2;
        ctx.beginPath();
        ctx.arc(
          g.centerS,
          g.centerD,
          rCenter,
          g.a1,
          g.a2,
          g.anticlockwise,
        );
        ctx.stroke();

        ctx.save();
        ctx.translate(extSD.s * zMed, extSD.d * zMed);

        ctx.strokeStyle = this.mat("concreteCurb");
        ctx.lineWidth = (halfMed - 0.06) * 2;
        ctx.beginPath();
        ctx.arc(
          g.centerS,
          g.centerD,
          rCenter,
          g.a1,
          g.a2,
          g.anticlockwise,
        );
        ctx.stroke();

        const innerW = (halfMed - 0.06 - curbW) * 2;
        if (innerW > 0.35) {
          ctx.strokeStyle = this.mat("#274923");
          ctx.lineWidth = innerW;
          ctx.beginPath();
          ctx.arc(
            g.centerS,
            g.centerD,
            rCenter,
            g.a1,
            g.a2,
            g.anticlockwise,
          );
          ctx.stroke();
        }

        if (cfg.hasMedianSidewalk) {
          ctx.strokeStyle = this.mat("concreteCurb");
          ctx.lineWidth = cfg.medianSidewalkWidth + 0.28;
          ctx.beginPath();
          ctx.arc(
            g.centerS,
            g.centerD,
            rCenter,
            g.a1,
            g.a2,
            g.anticlockwise,
          );
          ctx.stroke();

          ctx.strokeStyle = this.mat("sidewalkTile");
          ctx.lineWidth = cfg.medianSidewalkWidth;
          ctx.beginPath();
          ctx.arc(
            g.centerS,
            g.centerD,
            rCenter,
            g.a1,
            g.a2,
            g.anticlockwise,
          );
          ctx.stroke();
        }

        ctx.restore();
      }
    }
  }

  renderNPCs(ctx) {
    if (!this.pedAI || this.pedAI.npcs.length === 0) return;
    const scale = this.camera.getScale();
    const r = Math.max(
      NPC_CONFIG.RADIUS_METERS,
      NPC_CONFIG.MIN_SCREEN_PX / scale,
    );

    ctx.save();
    for (const npc of this.pedAI.npcs) {
      ctx.fillStyle = "rgba(0, 0, 0, 0.36)";
      ctx.beginPath();
      ctx.arc(npc.x + r * 0.18, npc.y + r * 0.22, r, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = npc.color;
      ctx.strokeStyle =
        npc.state === "WAIT_CROSSWALK" ? "#f43f5e" : "#0f172a";
      ctx.lineWidth = Math.max(0.08, 1.1 / scale);
      ctx.beginPath();
      ctx.arc(npc.x, npc.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  fillTFillets(ctx, cx, cy, stemUs, stemUd, baseHalfW, stemHalfW, r) {
    const perpS = -stemUd;
    const perpD = stemUs;
    ctx.beginPath();

    const p1s = cx + stemUs * baseHalfW - perpS * (stemHalfW + r);
    const p1d = cy + stemUd * baseHalfW - perpD * (stemHalfW + r);
    const p2s = cx + stemUs * baseHalfW - perpS * stemHalfW;
    const p2d = cy + stemUd * baseHalfW - perpD * stemHalfW;
    const p3s = cx + stemUs * (baseHalfW + r) - perpS * stemHalfW;
    const p3d = cy + stemUd * (baseHalfW + r) - perpD * stemHalfW;

    const p4s = cx + stemUs * (baseHalfW + r) + perpS * stemHalfW;
    const p4d = cy + stemUd * (baseHalfW + r) + perpD * stemHalfW;
    const p5s = cx + stemUs * baseHalfW + perpS * stemHalfW;
    const p5d = cy + stemUd * baseHalfW + perpD * stemHalfW;
    const p6s = cx + stemUs * baseHalfW + perpS * (stemHalfW + r);
    const p6d = cy + stemUd * baseHalfW + perpD * (stemHalfW + r);

    ctx.moveTo(p1s, p1d);
    ctx.quadraticCurveTo(p2s, p2d, p3s, p3d);
    ctx.lineTo(p4s, p4d);
    ctx.quadraticCurveTo(p5s, p5d, p6s, p6d);
    ctx.closePath();
    ctx.fill();
  }

  fillCross4Fillets(ctx, cx, cy, brHalfW, expHalfW, r) {
    const corners = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ];
    for (const [sx, sy] of corners) {
      ctx.beginPath();
      ctx.moveTo(cx + sx * brHalfW, cy + sy * expHalfW);
      ctx.lineTo(cx + sx * (brHalfW + r), cy + sy * expHalfW);
      ctx.quadraticCurveTo(
        cx + sx * brHalfW,
        cy + sy * expHalfW,
        cx + sx * brHalfW,
        cy + sy * (expHalfW + r),
      );
      ctx.closePath();
      ctx.fill();
    }
  }

  drawExpresswayTireTracks(ctx, visSegs, visNodes) {
    ctx.fillStyle = this.mat("rgba(15, 17, 21, 0.22)");
    for (const seg of visSegs) {
      const trimA =
        seg.nodeA.kind === "CORNER_90" ? CONSTANTS.EXP_CORNER_TRIM : 0;
      const trimB =
        seg.nodeB.kind === "CORNER_90" ? CONSTANTS.EXP_CORNER_TRIM : 0;
      const s1 = seg.nodeA.s + seg.us * trimA;
      const d1 = seg.nodeA.d + seg.ud * trimA;
      const s2 = seg.nodeB.s - seg.us * trimB;
      const d2 = seg.nodeB.d - seg.ud * trimB;

      for (const dir of [-1, 1]) {
        for (let lane = 0; lane < CONSTANTS.EXP_LANES_PER_DIR; lane++) {
          const lat = this.nav.getExpLaneOffset(dir, lane);
          if (seg.isHorizLocal) {
            const xMin = Math.min(s1, s2);
            const len = Math.abs(s2 - s1);
            ctx.fillRect(
              xMin,
              d1 + lat - 1.0 * LANE_K,
              len,
              0.55 * LANE_K,
            );
            ctx.fillRect(
              xMin,
              d1 + lat + 0.45 * LANE_K,
              len,
              0.55 * LANE_K,
            );
          } else {
            const yMin = Math.min(d1, d2);
            const len = Math.abs(d2 - d1);
            ctx.fillRect(
              s1 - lat - 1.0 * LANE_K,
              yMin,
              0.55 * LANE_K,
              len,
            );
            ctx.fillRect(
              s1 - lat + 0.45 * LANE_K,
              yMin,
              0.55 * LANE_K,
              len,
            );
          }
        }
      }
    }
  }

  renderMainRoadMarkings(ctx, minS, maxS, junctions, filletR) {
    const halfMed = CONSTANTS.MEDIAN_WIDTH / 2;
    const outerEdge =
      halfMed + this.config.mainLanesPerDir * CONSTANTS.LANE_WIDTH;

    const interGaps = junctions
      .map((inter) => ({
        start: inter.mainPos - inter.halfRoadway - filletR * 0.75,
        end: inter.mainPos + inter.halfRoadway + filletR * 0.75,
      }))
      .sort((a, b) => a.start - b.start);

    ctx.strokeStyle = this.mat("#f59e0b");
    ctx.lineWidth = 0.12 * LANE_K;
    ctx.setLineDash([]);
    for (const side of [-1, 1]) {
      const yYellow = side * halfMed;
      let cursor = minS;
      ctx.beginPath();
      for (const g of interGaps) {
        if (g.start > cursor) {
          ctx.moveTo(cursor, yYellow);
          ctx.lineTo(Math.min(maxS, g.start), yYellow);
        }
        cursor = Math.max(cursor, g.end);
      }
      if (cursor < maxS) {
        ctx.moveTo(cursor, yYellow);
        ctx.lineTo(maxS, yYellow);
      }
      ctx.stroke();
    }

    ctx.strokeStyle = this.mat("#f1f5f9");
    ctx.lineWidth = 0.12 * LANE_K;
    for (const side of [-1, 1]) {
      const yLine = side * outerEdge;
      const gaps = junctions
        .filter((inter) => inter.crossBoth || inter.dir === side)
        .map((inter) => ({
          start: inter.mainPos - inter.halfRoadway - filletR,
          end: inter.mainPos + inter.halfRoadway + filletR,
        }))
        .sort((a, b) => a.start - b.start);

      let cursor = minS;
      ctx.beginPath();
      for (const g of gaps) {
        if (g.start > cursor) {
          ctx.moveTo(cursor, yLine);
          ctx.lineTo(Math.min(maxS, g.start), yLine);
        }
        cursor = Math.max(cursor, g.end);
      }
      if (cursor < maxS) {
        ctx.moveTo(cursor, yLine);
        ctx.lineTo(maxS, yLine);
      }
      ctx.stroke();

      for (const inter of junctions) {
        if (inter.dir !== side || inter.type === "AVENUE") continue;
        const yEdge = inter.dir * this.config.mainHalfRoadway;
        for (const sSide of [-1, 1]) {
          const xEdge = inter.mainPos + sSide * inter.halfRoadway;
          const cx = xEdge + sSide * filletR;
          const cy = yEdge + inter.dir * filletR;
          ctx.beginPath();
          const startAngle = inter.dir > 0 ? -Math.PI / 2 : Math.PI / 2;
          const endAngle = sSide > 0 ? Math.PI : 0;
          const anticlockwise = sSide * inter.dir > 0;
          ctx.arc(cx, cy, filletR, startAngle, endAngle, anticlockwise);
          ctx.stroke();
        }
      }
    }

    if (this.getVisualZoom() > 0.04) {
      ctx.strokeStyle = this.mat("rgba(248, 250, 252, 0.88)");
      ctx.lineWidth = 0.1 * LANE_K;
      for (const side of [-1, 1]) {
        const divGaps = junctions
          .filter((inter) => inter.crossBoth || inter.dir === side)
          .map((inter) => ({
            start: inter.mainPos - inter.halfRoadway - filletR * 0.75,
            end: inter.mainPos + inter.halfRoadway + filletR * 0.75,
          }))
          .sort((a, b) => a.start - b.start);

        for (let div = 1; div < this.config.mainLanesPerDir; div++) {
          const yDiv = side * (halfMed + div * CONSTANTS.LANE_WIDTH);
          let cursor = minS;
          for (const g of divGaps) {
            if (g.start > cursor) {
              this.drawAnchoredDashedLine(
                ctx,
                cursor,
                yDiv,
                Math.min(maxS, g.start),
                yDiv,
                [3.5, 4.8],
              );
            }
            cursor = Math.max(cursor, g.end);
          }
          if (cursor < maxS) {
            this.drawAnchoredDashedLine(
              ctx,
              cursor,
              yDiv,
              maxS,
              yDiv,
              [3.5, 4.8],
            );
          }
        }
      }
    }
  }

  renderBranchMarkings(ctx, inter, minD, maxD, filletR) {
    const yStart =
      inter.dir * (this.config.mainHalfRoadway + filletR * 0.65);
    const yEnd =
      inter.dir > 0 ? Math.max(yStart, maxD) : Math.min(yStart, minD);
    if (
      (inter.dir > 0 && yEnd <= yStart) ||
      (inter.dir < 0 && yEnd >= yStart)
    )
      return;

    const isH = this.config.mainOrientation === "H";
    const laneEdge = inter.lanesPerDir * CONSTANTS.LANE_WIDTH;

    const dMin = Math.min(yStart, yEnd);
    const dMax = Math.max(yStart, yEnd);
    const crossGaps = [
      ...this.config.expBranchCrossings
        .filter((cn) => cn.branch === inter)
        .map((cn) => ({
          start: cn.d - CONSTANTS.EXP_HALF_ROADWAY - filletR * 0.75,
          end: cn.d + CONSTANTS.EXP_HALF_ROADWAY + filletR * 0.75,
          halfW: CONSTANTS.EXP_HALF_ROADWAY,
          d: cn.d,
          crossBoth: true,
          side: 0,
          node: null,
          hasPerpCrosswalk: false,
        })),
      ...this.config.aveBranchCrossings
        .filter((ac) => ac.branch === inter)
        .map((ac) => ({
          start: ac.d - ac.halfRoadway - filletR * 0.75,
          end: ac.d + ac.halfRoadway + filletR * 0.75,
          halfW: ac.halfRoadway,
          d: ac.d,
          crossBoth: ac.crossBoth,
          side: ac.side,
          node: ac.node,
          hasPerpCrosswalk: ac.node.kind === "BRANCH_AVE_CROSS",
        })),
    ].sort((a, b) => a.start - b.start);

    const drawSplitVerticalLine = (
      xCoord,
      sideFilter = 0,
      extraPad = 0,
    ) => {
      let cursor = dMin;
      ctx.beginPath();
      for (const g of crossGaps) {
        if (sideFilter !== 0 && !g.crossBoth && g.side !== sideFilter) {
          continue;
        }
        const gStart = g.start - extraPad;
        const gEnd = g.end + extraPad;
        if (gStart > cursor) {
          ctx.moveTo(xCoord, cursor);
          ctx.lineTo(xCoord, Math.min(dMax, gStart));
        }
        cursor = Math.max(cursor, gEnd);
      }
      if (cursor < dMax) {
        ctx.moveTo(xCoord, cursor);
        ctx.lineTo(xCoord, dMax);
      }
      ctx.stroke();
    };

    ctx.strokeStyle = this.mat("#f59e0b");
    ctx.lineWidth = 0.1 * LANE_K;
    ctx.setLineDash([]);
    drawSplitVerticalLine(inter.mainPos - 0.14 * LANE_K);
    drawSplitVerticalLine(inter.mainPos + 0.14 * LANE_K);

    ctx.strokeStyle = this.mat("#f1f5f9");
    ctx.lineWidth = 0.11 * LANE_K;
    drawSplitVerticalLine(inter.mainPos - laneEdge, -1, filletR * 0.25);
    drawSplitVerticalLine(inter.mainPos + laneEdge, 1, filletR * 0.25);

    if (inter.lanesPerDir > 1 && this.getVisualZoom() > 0.04) {
      ctx.strokeStyle = this.mat("rgba(248, 250, 252, 0.85)");
      ctx.lineWidth = 0.1 * LANE_K;
      for (const sSide of [-1, 1]) {
        for (let div = 1; div < inter.lanesPerDir; div++) {
          const xDiv = inter.mainPos + sSide * div * CONSTANTS.LANE_WIDTH;
          let cursor = dMin;
          for (const g of crossGaps) {
            if (g.start > cursor) {
              this.drawAnchoredDashedLine(
                ctx,
                xDiv,
                cursor,
                xDiv,
                Math.min(dMax, g.start),
                [3.2, 4.4],
              );
            }
            cursor = Math.max(cursor, g.end);
          }
          if (cursor < dMax) {
            this.drawAnchoredDashedLine(
              ctx,
              xDiv,
              cursor,
              xDiv,
              dMax,
              [3.2, 4.4],
            );
          }
        }
      }
    }

    const stopY = inter.dir * (this.config.mainHalfRoadway + 2.5);
    const entryTravelDir = -inter.dir;
    const entrySideSign = isH ? -entryTravelDir : entryTravelDir;
    const entryStart =
      entrySideSign > 0
        ? inter.mainPos + 0.28
        : inter.mainPos - laneEdge + 0.2;
    const entryEnd =
      entrySideSign > 0
        ? inter.mainPos + laneEdge - 0.2
        : inter.mainPos - 0.28;

    ctx.strokeStyle = this.mat("#ffffff");
    ctx.lineWidth = 0.36 * LANE_K;
    ctx.beginPath();
    ctx.moveTo(entryStart, stopY);
    ctx.lineTo(entryEnd, stopY);
    ctx.stroke();

    const topSideSign = isH ? -1 : 1;
    const botSideSign = -topSideSign;

    for (const g of crossGaps) {
      let stopTopY = g.d - (g.halfW + 2.2);
      let stopBotY = g.d + (g.halfW + 2.2);

      if (g.hasPerpCrosswalk && g.node) {
        const cws = g.node.crosswalks.filter(
          (cw) => cw.kind === "PERP_CROSSING",
        );
        if (cws.length > 0) {
          const minCw = Math.min(...cws.map((cw) => cw.dCenter));
          const maxCw = Math.max(...cws.map((cw) => cw.dCenter));
          const pad =
            CONSTANTS.AVE_CROSSWALK_WIDTH * 0.5 +
            CONSTANTS.AVE_CROSSWALK_GAP;
          stopTopY = minCw - pad;
          stopBotY = maxCw + pad;
        }
      }

      const xTopStart =
        topSideSign > 0
          ? inter.mainPos + 0.28
          : inter.mainPos - laneEdge + 0.2;
      const xTopEnd =
        topSideSign > 0
          ? inter.mainPos + laneEdge - 0.2
          : inter.mainPos - 0.28;
      const xBotStart =
        botSideSign > 0
          ? inter.mainPos + 0.28
          : inter.mainPos - laneEdge + 0.2;
      const xBotEnd =
        botSideSign > 0
          ? inter.mainPos + laneEdge - 0.2
          : inter.mainPos - 0.28;

      ctx.beginPath();
      ctx.moveTo(xTopStart, stopTopY);
      ctx.lineTo(xTopEnd, stopTopY);
      ctx.moveTo(xBotStart, stopBotY);
      ctx.lineTo(xBotEnd, stopBotY);
      ctx.stroke();
    }
  }

  renderExpresswayMarkings(ctx, visSegs, visNodes, filletR) {
    const halfMed = CONSTANTS.EXP_HALF_MEDIAN;
    const laneEdge =
      halfMed + CONSTANTS.EXP_LANES_PER_DIR * CONSTANTS.LANE_WIDTH;
    const laneDivs = Array.from(
      { length: Math.max(0, CONSTANTS.EXP_LANES_PER_DIR - 1) },
      (_, i) => halfMed + (i + 1) * CONSTANTS.LANE_WIDTH,
    );
    const expW = CONSTANTS.EXP_HALF_ROADWAY;

    for (const seg of visSegs) {
      const trimA =
        seg.nodeA.kind === "CORNER_90"
          ? CONSTANTS.EXP_CORNER_TRIM
          : seg.nodeA.kind === "MAIN_T"
            ? this.config.mainHalfRoadway + filletR * 0.75
            : seg.trimA - 1.5;
      const trimB =
        seg.nodeB.kind === "CORNER_90"
          ? CONSTANTS.EXP_CORNER_TRIM
          : seg.nodeB.kind === "MAIN_T"
            ? this.config.mainHalfRoadway + filletR * 0.75
            : seg.trimB - 1.5;

      const tStart = Math.max(0, trimA);
      const tEnd = Math.min(seg.length, seg.length - trimB);
      if (tEnd <= tStart) continue;

      const uGaps = seg.uTurns.map((u) => ({
        start: u.t - u.length / 2,
        end: u.t + u.length / 2,
      }));
      const aveGaps = this.config.aveExpCrossings
        .filter((ac) => ac.expSeg === seg)
        .map((ac) => {
          const latSide = seg.isHorizLocal
            ? ac.side * seg.us
            : ac.side * -seg.ud;
          return {
            start: ac.tOnExp - ac.halfRoadway - filletR,
            end: ac.tOnExp + ac.halfRoadway + filletR,
            crossBoth: ac.crossBoth,
            latSide,
          };
        });

      const drawSegLine = (lat, isDashed, skipUTurns, skipAve = true) => {
        const latSign = Math.sign(lat);
        const filteredAveGaps = skipAve
          ? aveGaps.filter((g) => g.crossBoth || g.latSide === latSign)
          : [];
        const gaps = [
          ...(skipUTurns ? uGaps : []),
          ...filteredAveGaps,
        ].sort((a, b) => a.start - b.start);
        const drawSpan = (a, b) => {
          if (b <= a) return;
          const x1 = seg.nodeA.s + seg.us * a + -seg.ud * lat;
          const y1 = seg.nodeA.d + seg.ud * a + seg.us * lat;
          const x2 = seg.nodeA.s + seg.us * b + -seg.ud * lat;
          const y2 = seg.nodeA.d + seg.ud * b + seg.us * lat;
          if (isDashed) {
            this.drawAnchoredDashedLine(ctx, x1, y1, x2, y2, [3.5, 4.8]);
          } else {
            ctx.beginPath();
            ctx.moveTo(x1, y1);
            ctx.lineTo(x2, y2);
            ctx.stroke();
          }
        };

        if (gaps.length === 0) {
          drawSpan(tStart, tEnd);
        } else {
          let cursor = tStart;
          for (const g of gaps) {
            if (g.start > cursor)
              drawSpan(cursor, Math.min(tEnd, g.start));
            cursor = Math.max(cursor, g.end);
          }
          if (cursor < tEnd) drawSpan(cursor, tEnd);
        }
      };

      ctx.strokeStyle = this.mat("paintExpressway");
      ctx.lineWidth = 0.12 * LANE_K;
      ctx.setLineDash([]);
      drawSegLine(-halfMed, false, true);
      drawSegLine(halfMed, false, true);

      ctx.strokeStyle = this.mat("#f1f5f9");
      ctx.lineWidth = 0.12 * LANE_K;
      drawSegLine(-laneEdge, false, false);
      drawSegLine(laneEdge, false, false);

      if (this.getVisualZoom() > 0.04) {
        ctx.strokeStyle = this.mat("rgba(248, 250, 252, 0.88)");
        ctx.lineWidth = 0.1 * LANE_K;
        for (const div of laneDivs) {
          drawSegLine(-div, true, false);
          drawSegLine(div, true, false);
        }
      }
    }

    for (const node of visNodes) {
      if (node.kind === "CORNER_90" && node.cornerGeom) {
        const g = node.cornerGeom;
        const trim = g.trim;

        const drawCornerArc = (r, color, width, dashed) => {
          if (r <= 0.5) return;
          ctx.strokeStyle = this.mat(color);
          ctx.lineWidth = width * LANE_K;
          if (dashed) ctx.setLineDash([3.5, 4.8]);
          else ctx.setLineDash([]);
          ctx.beginPath();
          ctx.arc(g.centerS, g.centerD, r, g.a1, g.a2, g.anticlockwise);
          ctx.stroke();
          ctx.setLineDash([]);
        };

        drawCornerArc(trim - laneEdge, "#f1f5f9", 0.12, false);
        drawCornerArc(trim + laneEdge, "#f1f5f9", 0.12, false);
        drawCornerArc(trim - halfMed, "paintExpressway", 0.12, false);
        drawCornerArc(trim + halfMed, "paintExpressway", 0.12, false);
        if (this.getVisualZoom() > 0.04) {
          for (const div of laneDivs) {
            drawCornerArc(
              trim - div,
              "rgba(248, 250, 252, 0.88)",
              0.1,
              true,
            );
            drawCornerArc(
              trim + div,
              "rgba(248, 250, 252, 0.88)",
              0.1,
              true,
            );
          }
        }
      } else if (node.kind === "EXP_T") {
        const stem = node.connections.find((c) => !c.isBar);
        if (stem) {
          const perpS = -stem.ud;
          const perpD = stem.us;
          ctx.strokeStyle = this.mat("#f1f5f9");
          ctx.lineWidth = 0.12 * LANE_K;
          for (const side of [-1, 1]) {
            const p1s =
              node.s + stem.us * expW + side * perpS * (expW + filletR);
            const p1d =
              node.d + stem.ud * expW + side * perpD * (expW + filletR);
            const cs = node.s + stem.us * expW + side * perpS * expW;
            const cd = node.d + stem.ud * expW + side * perpD * expW;
            const p2s =
              node.s + stem.us * (expW + filletR) + side * perpS * expW;
            const p2d =
              node.d + stem.ud * (expW + filletR) + side * perpD * expW;
            ctx.beginPath();
            ctx.moveTo(p1s, p1d);
            ctx.quadraticCurveTo(cs, cd, p2s, p2d);
            ctx.stroke();
          }
        }
      } else if (node.kind === "CROSS_4" && node.branch) {
        const brHalf = node.branch.halfRoadway;
        const leftLatSign = this.config.mainOrientation === "H" ? 1 : -1;
        const rightLatSign = -leftLatSign;

        ctx.strokeStyle = this.mat("#ffffff");
        ctx.lineWidth = 0.36 * LANE_K;
        ctx.beginPath();
        ctx.moveTo(
          node.s - brHalf - 2.2,
          node.d + leftLatSign * (halfMed + 0.25),
        );
        ctx.lineTo(
          node.s - brHalf - 2.2,
          node.d + leftLatSign * (laneEdge - 0.25),
        );
        ctx.moveTo(
          node.s + brHalf + 2.2,
          node.d + rightLatSign * (halfMed + 0.25),
        );
        ctx.lineTo(
          node.s + brHalf + 2.2,
          node.d + rightLatSign * (laneEdge - 0.25),
        );
        ctx.stroke();
      } else if (node.kind === "MAIN_T") {
        const stopD = node.side * (this.config.mainHalfRoadway + 2.5);
        const sSign =
          (this.config.mainOrientation === "H" ? 1 : -1) * node.side;
        const x1 = node.s + sSign * (halfMed + 0.25);
        const x2 = node.s + sSign * (laneEdge - 0.25);
        ctx.strokeStyle = this.mat("#ffffff");
        ctx.lineWidth = 0.36 * LANE_K;
        ctx.beginPath();
        ctx.moveTo(x1, stopD);
        ctx.lineTo(x2, stopD);
        ctx.stroke();
      }
    }
  }

  renderMedianAndUTurns(ctx, minS, maxS, junctions, filletR) {
    const cfg = this.config;
    const halfMed = CONSTANTS.MEDIAN_WIDTH / 2;
    const curbW = 0.2 * LANE_K;
    const uTurns =
      maxS - minS < 30000 ? cfg.getUTurnsInRange(minS, maxS) : [];

    const cuts = uTurns.map((u) => ({
      kind: "UTURN",
      start: u.pos - u.length / 2,
      end: u.pos + u.length / 2,
      u,
    }));

    for (const inter of junctions) {
      const openingHalfSpan = inter.halfRoadway + filletR + 4.0;
      cuts.push({
        kind: "INTERSECTION",
        start: inter.mainPos - openingHalfSpan,
        end: inter.mainPos + openingHalfSpan,
        inter,
      });
    }

    cuts.sort((a, b) => a.start - b.start);

    let cursor = minS;
    for (const cut of cuts) {
      if (cut.start > cursor) {
        this.drawMedianSegment(
          ctx,
          cursor,
          Math.min(maxS, cut.start),
          halfMed,
          curbW,
        );
      }
      if (cut.kind === "UTURN") {
        this.drawUTurnGeometry(ctx, cut.u, halfMed);
      } else if (cut.kind === "INTERSECTION") {
        this.drawIntersectionMedianOpening(ctx, cut, halfMed);
      }
      cursor = Math.max(cursor, cut.end);
    }
    if (cursor < maxS) {
      this.drawMedianSegment(ctx, cursor, maxS, halfMed, curbW);
    }
  }

  renderExpresswayMediansAndUTurns(ctx, visSegs, visNodes, filletR) {
    const halfMed = CONSTANTS.EXP_HALF_MEDIAN;
    const curbW = 0.18 * LANE_K;
    const isH = this.config.mainOrientation === "H";
    const extSD = PERSPECTIVE.getExtrudeSD(isH);

    for (const seg of visSegs) {
      const trimA =
        seg.nodeA.kind === "CORNER_90"
          ? CONSTANTS.EXP_CORNER_TRIM
          : seg.nodeA.kind === "MAIN_T"
            ? this.config.mainHalfRoadway + filletR + 3.0
            : seg.trimA + 1.5;
      const trimB =
        seg.nodeB.kind === "CORNER_90"
          ? CONSTANTS.EXP_CORNER_TRIM
          : seg.nodeB.kind === "MAIN_T"
            ? this.config.mainHalfRoadway + filletR + 3.0
            : seg.trimB + 1.5;

      const tStart = Math.max(0, trimA);
      const tEnd = Math.min(seg.length, seg.length - trimB);
      if (tEnd <= tStart) continue;

      const segAng = Math.atan2(seg.ud, seg.us);
      const drawExpBarrierPart = (a, b) => {
        const len = b - a;
        if (len <= 0.5) return;
        ctx.save();
        ctx.translate(seg.nodeA.s + seg.us * a, seg.nodeA.d + seg.ud * a);
        ctx.rotate(segAng);
        this.drawMedianSegment(ctx, 0, len, halfMed, curbW, segAng);
        ctx.restore();
      };

      const medCuts = [
        ...seg.uTurns.map((u) => ({
          kind: "UTURN",
          start: u.t - u.length / 2,
          end: u.t + u.length / 2,
          u,
        })),
        ...this.config.aveExpCrossings
          .filter((ac) => ac.expSeg === seg)
          .map((ac) => ({
            kind: "AVE",
            start: ac.tOnExp - ac.halfRoadway - filletR - 2.0,
            end: ac.tOnExp + ac.halfRoadway + filletR + 2.0,
          })),
      ].sort((a, b) => a.start - b.start);

      let cursor = tStart;
      for (const c of medCuts) {
        if (c.start > cursor) {
          drawExpBarrierPart(cursor, Math.min(tEnd, c.start));
        }
        if (
          c.kind === "UTURN" &&
          c.u.t >= tStart &&
          c.u.t <= tEnd &&
          this.getVisualZoom() > 0.03
        ) {
          ctx.save();
          ctx.translate(
            seg.nodeA.s + seg.us * c.u.t,
            seg.nodeA.d + seg.ud * c.u.t,
          );
          ctx.rotate(segAng);
          this.drawUTurnGeometry(
            ctx,
            { pos: 0, length: c.u.length },
            halfMed,
            "paintExpressway",
          );
          ctx.restore();
        } else if (c.kind === "AVE") {
          ctx.save();
          ctx.translate(seg.nodeA.s, seg.nodeA.d);
          ctx.rotate(segAng);
          ctx.strokeStyle = this.mat("paintWhiteSoft");
          ctx.lineWidth = 0.12 * LANE_K;
          this.drawAnchoredDashedLine(
            ctx,
            c.start + 1.0,
            -halfMed + 0.25,
            c.start + 1.0,
            halfMed - 0.25,
            [1.1, 1.1],
          );
          this.drawAnchoredDashedLine(
            ctx,
            c.end - 1.0,
            -halfMed + 0.25,
            c.end - 1.0,
            halfMed - 0.25,
            [1.1, 1.1],
          );
          ctx.restore();
        }
        cursor = Math.max(cursor, c.end);
      }
      if (cursor < tEnd) {
        drawExpBarrierPart(cursor, tEnd);
      }
    }

    for (const node of visNodes) {
      if (node.kind === "CORNER_90" && node.cornerGeom) {
        const g = node.cornerGeom;
        const rCenter = g.trim;
        const zMed = 0.18;

        ctx.strokeStyle = "#475569";
        ctx.lineWidth = (halfMed - 0.08) * 2;
        ctx.lineCap = "butt";
        ctx.beginPath();
        ctx.arc(
          g.centerS,
          g.centerD,
          rCenter,
          g.a1,
          g.a2,
          g.anticlockwise,
        );
        ctx.stroke();

        ctx.save();
        ctx.translate(extSD.s * zMed, extSD.d * zMed);

        ctx.strokeStyle = this.mat("#94a3b8");
        ctx.lineWidth = (halfMed - 0.08) * 2;
        ctx.beginPath();
        ctx.arc(
          g.centerS,
          g.centerD,
          rCenter,
          g.a1,
          g.a2,
          g.anticlockwise,
        );
        ctx.stroke();

        const innerW = (halfMed - 0.08 - curbW) * 2;
        if (innerW > 0.25) {
          ctx.strokeStyle = this.mat("#274923");
          ctx.lineWidth = innerW;
          ctx.beginPath();
          ctx.arc(
            g.centerS,
            g.centerD,
            rCenter,
            g.a1,
            g.a2,
            g.anticlockwise,
          );
          ctx.stroke();
        }

        ctx.translate(extSD.s * 0.4, extSD.d * 0.4);
        ctx.strokeStyle = this.mat("#cbd5e1");
        ctx.lineWidth = 0.14 * LANE_K;
        ctx.beginPath();
        ctx.arc(
          g.centerS,
          g.centerD,
          rCenter,
          g.a1,
          g.a2,
          g.anticlockwise,
        );
        ctx.stroke();
        ctx.restore();
      } else if (node.kind === "CROSS_4" && node.branch) {
        const openHalf = node.branch.halfRoadway + filletR + 1.5;
        ctx.strokeStyle = this.mat("paintWhiteSoft");
        ctx.lineWidth = 0.12 * LANE_K;
        this.drawAnchoredDashedLine(
          ctx,
          node.s - openHalf,
          node.d - halfMed + 0.25,
          node.s - openHalf,
          node.d + halfMed - 0.25,
          [1.1, 1.1],
        );
        this.drawAnchoredDashedLine(
          ctx,
          node.s + openHalf,
          node.d - halfMed + 0.25,
          node.s + openHalf,
          node.d + halfMed - 0.25,
          [1.1, 1.1],
        );

        ctx.strokeStyle = this.mat("rgba(248, 250, 252, 0.45)");
        ctx.lineWidth = 0.11 * LANE_K;
        const laneEdge = node.branch.lanesPerDir * CONSTANTS.LANE_WIDTH;
        this.drawAnchoredDashedLine(
          ctx,
          node.s - laneEdge,
          node.d - halfMed,
          node.s - laneEdge,
          node.d + halfMed,
          [2.2, 2.5],
        );
        this.drawAnchoredDashedLine(
          ctx,
          node.s + laneEdge,
          node.d - halfMed,
          node.s + laneEdge,
          node.d + halfMed,
          [2.2, 2.5],
        );
      }
    }
  }

  drawMedianSegment(ctx, s1, s2, halfMed, curbW, segAngle = 0) {
    const len = s2 - s1;
    if (len <= 0) return;

    const isH = this.config.mainOrientation === "H";
    const extSD = PERSPECTIVE.getExtrudeSD(isH);
    const cosA = Math.cos(segAngle);
    const sinA = Math.sin(segAngle);
    const lx = extSD.s * cosA + extSD.d * sinA;
    const ly = -extSD.s * sinA + extSD.d * cosA;
    const zCurb = 0.18;
    const zRail = 0.68;

    ctx.fillStyle = "#475569";
    ctx.beginPath();
    ctx.roundRect(s1, -halfMed + 0.08, len, (halfMed - 0.08) * 2, 0.55);
    ctx.fill();

    ctx.save();
    ctx.translate(lx * zCurb, ly * zCurb);
    ctx.fillStyle = this.mat("#94a3b8");
    ctx.beginPath();
    ctx.roundRect(s1, -halfMed + 0.08, len, (halfMed - 0.08) * 2, 0.55);
    ctx.fill();

    const innerH = halfMed - 0.08 - curbW;
    if (innerH > 0.18 && len > curbW * 2) {
      ctx.fillStyle = this.mat("#274923");
      ctx.beginPath();
      ctx.roundRect(
        s1 + curbW,
        -innerH,
        len - curbW * 2,
        innerH * 2,
        0.4,
      );
      ctx.fill();
    }
    ctx.restore();

    if (innerH > 0.18 && len > curbW * 2) {
      if (this.getVisualZoom() > 0.25 && len < 12000) {
        const step = 4.0;
        const firstPost = Math.ceil((s1 + 2) / step) * step;
        ctx.strokeStyle = "#475569";
        ctx.lineWidth = 0.1 * LANE_K;
        ctx.beginPath();
        for (let p = firstPost; p <= s2 - 2; p += step) {
          ctx.moveTo(p + lx * zCurb, ly * zCurb);
          ctx.lineTo(p + lx * zRail, ly * zRail);
        }
        ctx.stroke();

        ctx.save();
        ctx.translate(lx * zRail, ly * zRail);
        for (let p = firstPost; p <= s2 - 2; p += step) {
          this.spr("barriers", "guardPost", { x: p, y: 0 });
        }
        ctx.restore();
      }

      ctx.save();
      ctx.translate(lx * zRail, ly * zRail);
      this.spr("barriers", "guardRail", {
        x1: s1 + 1.5,
        x2: s2 - 1.5,
        y: 0,
      });
      ctx.restore();
    }
  }

  drawIntersectionMedianOpening(ctx, cut, halfMed) {
    const { start, end, inter } = cut;

    ctx.strokeStyle = this.mat("rgba(245, 158, 11, 0.85)");
    ctx.lineWidth = 0.12 * LANE_K;
    this.drawAnchoredDashedLine(
      ctx,
      start + 1.2,
      -halfMed + 0.3,
      start + 1.2,
      halfMed - 0.3,
      [1.1, 1.1],
    );
    this.drawAnchoredDashedLine(
      ctx,
      end - 1.2,
      -halfMed + 0.3,
      end - 1.2,
      halfMed - 0.3,
      [1.1, 1.1],
    );

    ctx.strokeStyle = this.mat("rgba(248, 250, 252, 0.45)");
    ctx.lineWidth = 0.11 * LANE_K;
    const xLeft =
      inter.mainPos - inter.lanesPerDir * CONSTANTS.LANE_WIDTH;
    const xRight =
      inter.mainPos + inter.lanesPerDir * CONSTANTS.LANE_WIDTH;
    this.drawAnchoredDashedLine(
      ctx,
      xLeft,
      -halfMed,
      xLeft,
      halfMed,
      [2.2, 2.5],
    );
    this.drawAnchoredDashedLine(
      ctx,
      xRight,
      -halfMed,
      xRight,
      halfMed,
      [2.2, 2.5],
    );
  }


  drawUTurnGeometry(
    ctx,
    u,
    halfMed,
    markingMaterial = "paintYellowSoft",
  ) {
    const sStart = u.pos - u.length / 2;
    const sEnd = u.pos + u.length / 2;

    ctx.strokeStyle = this.mat(markingMaterial);
    ctx.lineWidth = 0.24 * LANE_K;
    this.drawAnchoredDashedLine(
      ctx,
      sStart + 1.2,
      -halfMed + 0.5,
      sStart + 1.2,
      halfMed - 0.5,
      [1.2, 1.2],
    );
    this.drawAnchoredDashedLine(
      ctx,
      sEnd - 1.2,
      -halfMed + 0.5,
      sEnd - 1.2,
      halfMed - 0.5,
      [1.2, 1.2],
    );

    ctx.strokeStyle = this.mat("rgba(248, 250, 252, 0.45)");
    ctx.lineWidth = 0.2 * LANE_K;
    ctx.setLineDash([1.8, 2.2]);
    ctx.lineDashOffset = 0;
    ctx.beginPath();
    ctx.arc(u.pos, 0, halfMed * 0.9, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  renderSignage(ctx, minS, maxS, intersections, isH) {
    if (this.getVisualZoom() < 0.08 || maxS - minS > 35000) return;

    const cfg = this.config;
    const halfW = cfg.mainTotalHalfWidth;
    const roadClear =
      CONSTANTS.FILLET_RADIUS + CONSTANTS.BORDER_WIDTH + 3.0;

    const place = (name, s, side, label, seed) => {
      const def = SPRITE_DEFS.signs[name];
      const dd = side * (halfW + 0.6 + def.legH + def.h);
      this.spr("signs", name, {
        x: isH ? s : dd,
        y: isH ? dd : s,
        rot: isH ? 0 : Math.PI / 2,
        outward: isH ? side : -side,
        label,
        seed,
      });
    };

    const junctions = cfg.getMainRoadJunctions();
    const kmStep = 1000;
    const firstKm = Math.ceil(minS / kmStep) * kmStep;
    for (let s = firstKm; s <= maxS; s += kmStep) {
      const blocked = junctions.some(
        (j) =>
          j.dir === 1 &&
          Math.abs(s - j.mainPos) < j.halfRoadway + roadClear + 2.2,
      );
      if (blocked) continue;
      const kmNum = Math.round(s / 1000);
      place("kmMarker", s, 1, `KM ${kmNum}`, kmNum);
    }

    const signGapS = (name, halfRoadway) =>
      halfRoadway + roadClear + SPRITE_DEFS.signs[name].w / 2;
    for (const inter of intersections) {
      const isSec = inter.type === "SECONDARY";
      const name = isSec ? "junctionSecondary" : "junctionTertiary";
      const s = inter.mainPos - signGapS(name, inter.halfRoadway);
      if (s < minS - 12 || s > maxS + 12) continue;
      place(
        name,
        s,
        inter.dir,
        isSec ? "SECUNDÁRIA" : "TERCIÁRIA",
        Math.round(inter.mainPos),
      );
    }
    for (const mj of cfg.expMainJunctions) {
      const s = mj.mainPos - signGapS("expressway", mj.halfRoadway);
      if (s < minS - 12 || s > maxS + 12) continue;
      place("expressway", s, mj.dir, "EXPRESSA", Math.round(mj.mainPos));
    }
  }

  renderDebugChunks(ctx, scale) {
    const size = CONSTANTS.CHUNK_SIZE;
    const sd = this.culler.getSDBounds(10, 0);

    ctx.save();
    ctx.strokeStyle = "rgba(16, 185, 129, 0.28)";
    ctx.lineWidth = 1.2 / scale;
    ctx.setLineDash([8 / scale, 6 / scale]);

    for (const chunk of this.chunks.activeChunks.values()) {
      if (
        !this.culler.isBoxVisible(
          chunk.worldX,
          chunk.worldY,
          chunk.worldX + size,
          chunk.worldY + size,
        )
      ) {
        continue;
      }
      ctx.strokeRect(chunk.worldX, chunk.worldY, size, size);

      if (this.debugLayers.labels && this.getVisualZoom() > 0.05) {
        ctx.fillStyle = "rgba(16, 185, 129, 0.72)";
        ctx.font = `${Math.max(10, 11 / scale)}px JetBrains Mono, monospace`;
        ctx.textAlign = "left";
        ctx.textBaseline = "top";
        ctx.fillText(
          `Chunk (${chunk.cx}, ${chunk.cy}) [${chunk.worldX}m, ${chunk.worldY}m]`,
          chunk.worldX + 2,
          chunk.worldY + 2,
        );
      }
    }
    ctx.setLineDash([]);

    for (const inter of this.config.getMainRoadJunctions()) {
      const halfMed = CONSTANTS.MEDIAN_WIDTH / 2;
      const openSpan = inter.halfRoadway + CONSTANTS.FILLET_RADIUS + 4.0;
      if (
        inter.mainPos + openSpan < sd.minS ||
        inter.mainPos - openSpan > sd.maxS
      ) {
        continue;
      }
      const pMin = this.nav.toWorld(inter.mainPos - openSpan, -halfMed);
      const pMax = this.nav.toWorld(inter.mainPos + openSpan, halfMed);
      const x = Math.min(pMin.x, pMax.x);
      const y = Math.min(pMin.y, pMax.y);
      const w = Math.abs(pMax.x - pMin.x);
      const h = Math.abs(pMax.y - pMin.y);

      if (!this.culler.isBoxVisible(x, y, x + w, y + h)) continue;
      ctx.fillStyle = "rgba(245, 158, 11, 0.14)";
      ctx.strokeStyle = "rgba(245, 158, 11, 0.85)";
      ctx.lineWidth = 1.5 / scale;
      ctx.fillRect(x, y, w, h);
      ctx.strokeRect(x, y, w, h);
    }

    const bPoly = this.config.cityBarrierVisualPoly;
    if (bPoly && bPoly.length >= 3) {
      ctx.strokeStyle = "rgba(244, 63, 94, 0.55)";
      ctx.lineWidth = 1.5 / scale;
      ctx.setLineDash([10 / scale, 6 / scale]);
      ctx.beginPath();
      ctx.moveTo(bPoly[0].x, bPoly[0].y);
      for (let i = 1; i < bPoly.length; i++) {
        ctx.lineTo(bPoly[i].x, bPoly[i].y);
      }
      ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.restore();
  }

  renderDebugNetwork(ctx, viewHalfW, viewHalfH) {
    const cfg = this.config;
    const scale = this.camera.getScale();
    const sd = this.culler.getSDBounds(15, 0);
    const minS = sd.minS;
    const maxS = sd.maxS;
    const minD = sd.minD;
    const maxD = sd.maxD;

    ctx.save();
    ctx.lineWidth = 2.0 / scale;

    for (const dir of [-1, 1]) {
      ctx.strokeStyle =
        dir > 0 ? "rgba(56, 189, 248, 0.9)" : "rgba(244, 114, 182, 0.9)";
      ctx.fillStyle = ctx.strokeStyle;
      for (let lane = 0; lane < this.config.mainLanesPerDir; lane++) {
        const d = this.nav.getMainLaneOffset(dir, lane);
        const p1 = this.nav.toWorld(minS, d);
        const p2 = this.nav.toWorld(maxS, d);
        if (!this.culler.isSegmentVisible(p1.x, p1.y, p2.x, p2.y, 2))
          continue;
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();

        if (this.getVisualZoom() > 0.05) {
          const step = 25;
          const firstArrow = Math.ceil(minS / step) * step;
          const tangent = this.nav.toWorld(dir, 0);
          const ang = Math.atan2(tangent.y, tangent.x);
          for (let s = firstArrow; s <= maxS; s += step) {
            const ap = this.nav.toWorld(s, d);
            if (!this.culler.isPointVisible(ap.x, ap.y, 2)) continue;
            this.drawDirectionArrow(ctx, ap.x, ap.y, ang, 0.85);
          }
        }
      }
    }

    for (const inter of cfg.getIntersections()) {
      const dEnd = inter.dir > 0 ? Math.max(0, maxD) : Math.min(0, minD);
      const dStart = inter.dir * (cfg.mainHalfRoadway + 10);
      if (
        !this.culler.isSDBoxVisible(
          inter.mainPos - inter.halfRoadway - 20,
          inter.mainPos + inter.halfRoadway + 20,
          Math.min(dStart, dEnd),
          Math.max(dStart, dEnd),
        )
      ) {
        continue;
      }
      for (const flow of [-1, 1]) {
        ctx.strokeStyle =
          flow > 0
            ? "rgba(52, 211, 153, 0.9)"
            : "rgba(251, 191, 36, 0.9)";
        ctx.fillStyle = ctx.strokeStyle;
        for (let lane = 0; lane < inter.lanesPerDir; lane++) {
          const s = this.nav.getBranchLaneOffset(inter, flow, lane);
          const p1 = this.nav.toWorld(s, dStart);
          const p2 = this.nav.toWorld(s, dEnd);
          ctx.beginPath();
          ctx.moveTo(p1.x, p1.y);
          ctx.lineTo(p2.x, p2.y);
          ctx.stroke();

          if (this.getVisualZoom() > 0.05) {
            const tangent = this.nav.toWorld(0, inter.dir * flow);
            const ang = Math.atan2(tangent.y, tangent.x);
            const dMin = Math.min(dStart, dEnd);
            const dMax = Math.max(dStart, dEnd);
            for (
              let dd = Math.ceil(dMin / 25) * 25;
              dd <= dMax;
              dd += 25
            ) {
              const ap = this.nav.toWorld(s, dd);
              if (!this.culler.isPointVisible(ap.x, ap.y, 2)) continue;
              this.drawDirectionArrow(ctx, ap.x, ap.y, ang, 0.8);
            }
          }
        }
      }

      if (
        this.culler.isSDBoxVisible(
          inter.mainPos - 35,
          inter.mainPos + 35,
          -35,
          35,
        )
      ) {
        for (const mainDir of [-1, 1]) {
          for (let ml = 0; ml < this.config.mainLanesPerDir; ml++) {
            const cOut = this.nav.buildBranchTurnCurve(
              inter,
              "MAIN_TO_BRANCH",
              mainDir,
              ml,
              0,
            );
            this.drawDebugBezierCurve(
              ctx,
              cOut,
              "rgba(34, 211, 238, 0.65)",
              scale,
            );
          }
          for (let bl = 0; bl < inter.lanesPerDir; bl++) {
            const cIn = this.nav.buildBranchTurnCurve(
              inter,
              "BRANCH_TO_MAIN",
              mainDir,
              mainDir === inter.dir ? this.config.mainLanesPerDir - 1 : 0,
              bl,
            );
            this.drawDebugBezierCurve(
              ctx,
              cIn,
              "rgba(251, 146, 60, 0.65)",
              scale,
            );
          }
        }
      }
    }

    for (const seg of cfg.expSegments) {
      if (
        !this.culler.isSegmentVisible(
          seg.nodeA.x,
          seg.nodeA.y,
          seg.nodeB.x,
          seg.nodeB.y,
          CONSTANTS.EXP_HALF_ROADWAY,
        )
      ) {
        continue;
      }
      for (const dir of [-1, 1]) {
        ctx.strokeStyle =
          dir > 0
            ? "rgba(45, 212, 191, 0.9)"
            : "rgba(167, 139, 250, 0.9)";
        ctx.fillStyle = ctx.strokeStyle;
        for (let lane = 0; lane < CONSTANTS.EXP_LANES_PER_DIR; lane++) {
          const lat = this.nav.getExpLaneOffset(dir, lane);
          const p1 = this.nav.getExpSegmentWorldPos(seg, seg.trimA, lat);
          const p2 = this.nav.getExpSegmentWorldPos(
            seg,
            seg.length - seg.trimB,
            lat,
          );
          ctx.beginPath();
          ctx.moveTo(p1.x, p1.y);
          ctx.lineTo(p2.x, p2.y);
          ctx.stroke();
        }
      }
      for (const u of seg.uTurns) {
        const ux = seg.nodeA.x + seg.ux * u.t;
        const uy = seg.nodeA.y + seg.uy * u.t;
        if (!this.culler.isPointVisible(ux, uy, 25)) continue;
        for (const dir of [-1, 1]) {
          const c = this.nav.buildExpUTurnCurve(u, dir);
          this.drawDebugBezierCurve(
            ctx,
            c,
            "rgba(192, 132, 252, 0.9)",
            scale,
          );
        }
      }
    }

    for (const node of cfg.expNodes) {
      if (!this.culler.isPointVisible(node.x, node.y, 45)) continue;
      if (node.kind === "CORNER_90" && node.connections.length === 2) {
        const [c1, c2] = node.connections;
        for (let l = 0; l < CONSTANTS.EXP_LANES_PER_DIR; l++) {
          this.drawDebugBezierCurve(
            ctx,
            this.nav.buildExpCornerCurve(node, c1, c2, l),
            "rgba(45, 212, 191, 0.85)",
            scale,
          );
          this.drawDebugBezierCurve(
            ctx,
            this.nav.buildExpCornerCurve(node, c2, c1, l),
            "rgba(167, 139, 250, 0.85)",
            scale,
          );
        }
      } else if (node.kind === "MAIN_T") {
        for (const mainDir of [-1, 1]) {
          this.drawDebugBezierCurve(
            ctx,
            this.nav.buildMainToExpCurve(node, mainDir, 1, 0),
            "rgba(45, 212, 191, 0.75)",
            scale,
          );
          this.drawDebugBezierCurve(
            ctx,
            this.nav.buildExpToMainCurve(node, 0, mainDir, 1),
            "rgba(251, 146, 60, 0.75)",
            scale,
          );
        }
      }
    }

    if (maxS - minS < 30000) {
      for (const u of cfg.getUTurnsInRange(minS, maxS)) {
        for (const dir of [-1, 1]) {
          const curve = this.nav.buildUTurnCurve(u, dir);
          this.drawDebugBezierCurve(
            ctx,
            curve,
            "rgba(192, 132, 252, 0.95)",
            scale,
          );
        }
      }
    }

    const visAveSegs = cfg.aveSegGrid.queryBox(minS, maxS, minD, maxD);
    for (const seg of visAveSegs) {
      if (
        !this.culler.isSegmentVisible(
          seg.nodeA.x,
          seg.nodeA.y,
          seg.nodeB.x,
          seg.nodeB.y,
          seg.cfg.totalHalfWidth + 4,
        )
      ) {
        continue;
      }
      const dirs = seg.cfg.oneWay ? [1] : [-1, 1];
      for (const dir of dirs) {
        ctx.strokeStyle =
          dir > 0
            ? "rgba(96, 165, 250, 0.85)"
            : "rgba(244, 114, 182, 0.85)";
        for (let lane = 0; lane < seg.cfg.lanesPerDir; lane++) {
          const lat = this.nav.getAveLaneOffset(seg.cfg, dir, lane);
          const p1 = this.nav.getAveSegmentWorldPos(seg, seg.trimA, lat);
          const p2 = this.nav.getAveSegmentWorldPos(
            seg,
            seg.length - seg.trimB,
            lat,
          );
          ctx.beginPath();
          ctx.moveTo(p1.x, p1.y);
          ctx.lineTo(p2.x, p2.y);
          ctx.stroke();
        }
      }
      if (seg.hasBikeway) {
        for (const bDir of [-1, 1]) {
          ctx.strokeStyle =
            bDir > 0
              ? "rgba(248, 113, 113, 0.95)"
              : "rgba(251, 146, 60, 0.95)";
          const lat = this.nav.getBikeLaneOffset(seg, bDir);
          const p1 = this.nav.getAveSegmentWorldPos(seg, seg.trimA, lat);
          const p2 = this.nav.getAveSegmentWorldPos(
            seg,
            seg.length - seg.trimB,
            lat,
          );
          ctx.beginPath();
          ctx.moveTo(p1.x, p1.y);
          ctx.lineTo(p2.x, p2.y);
          ctx.stroke();
        }
      }
    }

    if (this.pedNet && this.getVisualZoom() > 0.03) {
      for (const e of this.pedNet.edges) {
        if (
          !this.culler.isSegmentVisible(
            e.nodeA.x,
            e.nodeA.y,
            e.nodeB.x,
            e.nodeB.y,
            2,
          )
        ) {
          continue;
        }
        ctx.strokeStyle = e.isDeadEnd
          ? "rgba(249, 115, 22, 0.85)"
          : e.kind === NPC_CONFIG.SAFE_ZONES.CROSSWALK
            ? "rgba(250, 204, 21, 0.9)"
            : e.kind === NPC_CONFIG.SAFE_ZONES.MEDIAN_SIDEWALK
              ? "rgba(52, 211, 153, 0.9)"
              : "rgba(167, 243, 208, 0.72)";
        ctx.lineWidth =
          e.kind === NPC_CONFIG.SAFE_ZONES.CROSSWALK
            ? 2.2 / scale
            : 1.5 / scale;
        if (e.isDeadEnd) ctx.setLineDash([3 / scale, 3 / scale]);
        ctx.beginPath();
        ctx.moveTo(e.nodeA.x, e.nodeA.y);
        ctx.lineTo(e.nodeB.x, e.nodeB.y);
        ctx.stroke();
        if (e.isDeadEnd) ctx.setLineDash([]);
      }
    }

    for (const node of this.nav.nodes) {
      if (!this.culler.isPointVisible(node.x, node.y, 4)) continue;
      ctx.fillStyle =
        node.kind === "AVE_DEAD_END"
          ? "#f43f5e"
          : node.kind === "EXIT_RAMP"
            ? "#22d3ee"
            : node.kind.startsWith("EXP") ||
              node.kind === "CORNER_90" ||
              node.kind === "CROSS_4" ||
              node.kind === "MAIN_T"
              ? ROAD_IDENTITY.EXPRESSWAY.node
              : "#fb923c";
      ctx.beginPath();
      ctx.arc(node.x, node.y, 4.5 / scale, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  drawDebugBezierCurve(ctx, curve, color, scale) {
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(curve.p0.x, curve.p0.y);
    ctx.bezierCurveTo(
      curve.p1.x,
      curve.p1.y,
      curve.p2.x,
      curve.p2.y,
      curve.p3.x,
      curve.p3.y,
    );
    ctx.stroke();

    if (this.getVisualZoom() > 0.25) {
      ctx.fillStyle = "rgba(255, 255, 255, 0.6)";
      ctx.beginPath();
      ctx.arc(curve.p1.x, curve.p1.y, 2.5 / scale, 0, Math.PI * 2);
      ctx.arc(curve.p2.x, curve.p2.y, 2.5 / scale, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  drawDirectionArrow(ctx, x, y, angle, size) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(size, 0);
    ctx.lineTo(-size * 0.7, -size * 0.55);
    ctx.lineTo(-size * 0.35, 0);
    ctx.lineTo(-size * 0.7, size * 0.55);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  renderDebugVehicles(ctx) {
    const scale = this.camera.getScale();
    const showAll = this.debugLayers.enabled;

    ctx.save();
    for (const v of this.traffic.vehicles) {
      const isInspected = v.id === this.inspectedVehicleId;
      if (!showAll && !isInspected) continue;

      if (isInspected) {
        ctx.strokeStyle = "#c084fc";
        ctx.lineWidth = 2.5 / scale;
        ctx.beginPath();
        ctx.arc(
          v.x,
          v.y,
          Math.max(v.length, v.width) * 0.85,
          0,
          Math.PI * 2,
        );
        ctx.stroke();

        if (v.mode === "BEZIER" && v.bezier) {
          this.drawDebugBezierCurve(ctx, v.bezier, "#f0abfc", scale);
        }
      }

      if (this.debugLayers.vehicles || isInspected) {
        ctx.save();
        ctx.translate(v.x, v.y);
        ctx.rotate(v.angle);
        ctx.strokeStyle = isInspected
          ? "#e879f9"
          : v.braking
            ? "#f43f5e"
            : "#38bdf8";
        ctx.lineWidth = 1.5 / scale;
        ctx.strokeRect(-v.length / 2, -v.width / 2, v.length, v.width);

        const vecLen = v.speed * 0.65;
        ctx.strokeStyle = "#10b981";
        ctx.beginPath();
        ctx.moveTo(v.length / 2, 0);
        ctx.lineTo(v.length / 2 + vecLen, 0);
        ctx.stroke();
        ctx.restore();
      }

      if (this.debugLayers.idm || isInspected) {
        const cosA = Math.cos(v.angle);
        const sinA = Math.sin(v.angle);
        const frontX = v.x + cosA * (v.length * 0.5);
        const frontY = v.y + sinA * (v.length * 0.5);
        const safeEndX = frontX + cosA * v.safeDistSStar;
        const safeEndY = frontY + sinA * v.safeDistSStar;

        ctx.strokeStyle = v.braking
          ? "rgba(244, 63, 94, 0.85)"
          : "rgba(250, 204, 21, 0.65)";
        ctx.lineWidth = 2.0 / scale;
        ctx.beginPath();
        ctx.moveTo(frontX, frontY);
        ctx.lineTo(safeEndX, safeEndY);
        ctx.stroke();

        if (v.leaderId !== null) {
          const leader = this.traffic.vehicles.find(
            (o) => o.id === v.leaderId,
          );
          if (leader) {
            ctx.strokeStyle = "rgba(244, 63, 94, 0.5)";
            ctx.setLineDash([3 / scale, 3 / scale]);
            ctx.beginPath();
            ctx.moveTo(frontX, frontY);
            ctx.lineTo(leader.x, leader.y);
            ctx.stroke();
            ctx.setLineDash([]);
          }
        }
      }

      if (
        (this.debugLayers.labels && this.getVisualZoom() > 0.14) ||
        isInspected
      ) {
        const zLabel = v.isBus ? 2.8 : v.isHeavy ? 2.6 : 1.8;
        const kmh = Math.round(v.speed * 3.6);
        const text = `#${v.id} | ${kmh}km/h | ${Math.round(v.integrity)}% | ${v.aiState}`;
        const fontSize = Math.max(9, 10.5 / scale);
        ctx.font = `bold ${fontSize}px JetBrains Mono, monospace`;
        const textW = ctx.measureText(text).width;
        const pad = 3 / scale;
        const lx = v.x + PERSPECTIVE.EXT_X * zLabel - textW / 2 - pad;
        const ly =
          v.y +
          PERSPECTIVE.EXT_Y * zLabel -
          v.width * 0.9 -
          fontSize -
          pad * 2;

        ctx.fillStyle = isInspected
          ? "rgba(88, 28, 135, 0.92)"
          : "rgba(2, 6, 23, 0.82)";
        ctx.fillRect(lx, ly, textW + pad * 2, fontSize + pad * 1.6);

        ctx.fillStyle = isInspected
          ? "#f5d0fe"
          : v.braking
            ? "#fda4af"
            : "#e2e8f0";
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        ctx.fillText(
          text,
          v.x + PERSPECTIVE.EXT_X * zLabel,
          ly + pad * 0.6,
        );
      }
    }
    ctx.restore();
  }

  renderVehicles(ctx) {
    for (const v of this.traffic.vehicles) {
      ctx.save();
      ctx.translate(v.x, v.y);
      ctx.rotate(v.angle);

      if (v.isBicycle) {
        ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
        ctx.beginPath();
        ctx.ellipse(
          0.08,
          0.12,
          v.length * 0.48,
          v.width * 0.38,
          0,
          0,
          Math.PI * 2,
        );
        ctx.fill();

        ctx.fillStyle = "#0f172a";
        ctx.fillRect(-0.88, -0.09, 0.52, 0.18);
        ctx.fillRect(0.36, -0.09, 0.52, 0.18);

        ctx.fillStyle = v.color;
        ctx.fillRect(-0.55, -0.07, 1.05, 0.14);

        ctx.strokeStyle = "#cbd5e1";
        ctx.lineWidth = 0.08;
        ctx.beginPath();
        ctx.moveTo(0.42, -0.34);
        ctx.lineTo(0.42, 0.34);
        ctx.stroke();

        ctx.fillStyle = v.cabinColor;
        ctx.beginPath();
        ctx.ellipse(-0.08, 0, 0.2, 0.28, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#f8fafc";
        ctx.beginPath();
        ctx.arc(0.02, 0, 0.14, 0, Math.PI * 2);
        ctx.fill();

        ctx.restore();
        continue;
      }

      const halfL = v.length / 2;
      const halfW = v.width / 2;

      ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
      ctx.beginPath();
      ctx.roundRect(-halfL + 0.25, -halfW + 0.3, v.length, v.width, 0.55);
      ctx.fill();

      ctx.fillStyle = v.color;
      ctx.beginPath();
      ctx.roundRect(-halfL, -halfW, v.length, v.width, 0.55);
      ctx.fill();

      if (v.isHeavy) {
        ctx.fillStyle = "#0f172a";
        ctx.beginPath();
        ctx.roundRect(
          halfL - 2.1,
          -halfW + 0.18,
          1.9,
          v.width - 0.36,
          0.35,
        );
        ctx.fill();

        ctx.strokeStyle = "rgba(15, 23, 42, 0.28)";
        ctx.lineWidth = 0.14;
        ctx.strokeRect(
          -halfL + 0.25,
          -halfW + 0.2,
          v.length - 2.6,
          v.width - 0.4,
        );
      } else {
        ctx.fillStyle = v.cabinColor;
        ctx.beginPath();
        ctx.roundRect(
          -halfL * 0.45,
          -halfW + 0.24,
          v.length * 0.58,
          v.width - 0.48,
          0.4,
        );
        ctx.fill();
      }

      if (v.isBus) {
        ctx.fillStyle = "rgba(224,242,254,0.88)";
        const winStart = -halfL + 1.0;
        const winEnd = halfL - 2.4;
        for (let wx = winStart; wx < winEnd; wx += 1.55) {
          ctx.fillRect(wx, -halfW + 0.28, 1.12, 0.34);
          ctx.fillRect(wx, halfW - 0.62, 1.12, 0.34);
        }
        ctx.fillStyle = "#0f172a";
        ctx.fillRect(halfL - 1.65, -halfW + 0.18, 1.25, v.width - 0.36);
        ctx.fillStyle = "#f8fafc";
        ctx.font = "0.72px Inter, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(
          v.busRoute
            ? v.busRoute.lineNumber || v.busRoute.id
            : v.isInterbairroBus
              ? "INTERBAIRROS"
              : "ÔNIBUS",
          0,
          0.22,
        );
      }

      ctx.fillStyle = "#fef08a";
      ctx.fillRect(halfL - 0.15, -halfW + 0.22, 0.18, 0.36);
      ctx.fillRect(halfL - 0.15, halfW - 0.58, 0.18, 0.36);

      ctx.fillStyle = v.braking ? "#ff1e1e" : "#991b1b";
      ctx.fillRect(-halfL - 0.05, -halfW + 0.22, 0.16, 0.38);
      ctx.fillRect(-halfL - 0.05, halfW - 0.6, 0.16, 0.38);

      if (v.blinker !== 0 && Math.floor(v.blinkerTimer * 6) % 2 === 0) {
        ctx.fillStyle = "#f59e0b";
        const sideY = v.blinker > 0 ? halfW - 0.25 : -halfW - 0.05;
        ctx.fillRect(halfL - 0.4, sideY, 0.3, 0.3);
        ctx.fillRect(-halfL + 0.1, sideY, 0.3, 0.3);
      }

      ctx.restore();
    }
  }

  renderPlayer(ctx) {
    const p = this.player;
    const scale = this.camera.getScale();
    const show3DModel =
      (p.alwaysShowModel3D || p.bodyAppearanceActive) && scale >= 4.5;

    const r = Math.max(p.radius || 0.48, 5.5 / scale);
    const pulseR = r * (1.85 + Math.sin(p.pulse) * 0.32);

    const primary = p.hitBarrier ? "#f43f5e" : "#10b981";
    const bright = p.hitBarrier ? "#fda4af" : "#6ee7b7";
    const pulseColor = p.hitBarrier
      ? "rgba(244, 63, 94, 0.22)"
      : p.physicsEnabled
        ? "rgba(16, 185, 129, 0.12)"
        : "rgba(16, 185, 129, 0.24)";
    const ringStroke = p.hitBarrier
      ? "rgba(251, 113, 133, 0.85)"
      : p.physicsEnabled
        ? "rgba(52, 211, 153, 0.48)"
        : "rgba(52, 211, 153, 0.85)";

    ctx.save();
    ctx.translate(p.x, p.y);

    // Anel tático no chão (mais sutil quando em Física / Corpo Ativo)
    if (!p.physicsEnabled || !show3DModel || p.hitBarrier) {
      ctx.fillStyle = pulseColor;
      ctx.strokeStyle = ringStroke;
      ctx.lineWidth = Math.max(0.03, 1.1 / scale);
      ctx.beginPath();
      ctx.arc(0, 0, show3DModel ? r * 1.35 : pulseR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Seta direcional no chão quando em movimento
    if (
      Math.hypot(p.vx, p.vy) > 0.8 &&
      (!show3DModel || !p.physicsEnabled)
    ) {
      const arrowDist = show3DModel ? r * 1.45 : pulseR;
      ctx.save();
      ctx.rotate(p.angle);
      ctx.fillStyle = bright;
      ctx.beginPath();
      ctx.moveTo(arrowDist + r * 0.72, 0);
      ctx.lineTo(arrowDist - r * 0.08, -r * 0.42);
      ctx.lineTo(arrowDist - r * 0.08, r * 0.42);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // Sombra suave sob os pés (ou alongada ao longo do corpo quando deitada no chão)
    const pose = p.anim && p.anim.pose ? p.anim.pose : null;
    const pelvisZNorm = show3DModel && pose ? pose.pelvisZ || 0 : 0;
    const prone = show3DModel && pose ? Math.max(0, Math.min(1, pose.prone || 0)) : 0;
    const shadowLiftScale = Math.max(0.84, Math.min(1.08, 1 - pelvisZNorm * 1.4));

    ctx.fillStyle = show3DModel
      ? "rgba(0, 0, 0, 0.22)"
      : "rgba(0, 0, 0, 0.36)";
    ctx.beginPath();
    if (show3DModel && prone > 0.05) {
      ctx.save();
      ctx.rotate(p.angle);
      ctx.ellipse(
        0.04 * prone,
        0.06 * prone,
        0.24 + prone * 0.44,
        0.15 + prone * 0.14,
        0,
        0,
        Math.PI * 2,
      );
      ctx.fill();
      ctx.restore();
    } else {
      ctx.ellipse(
        0,
        0.02,
        show3DModel ? 0.24 * shadowLiftScale : r * 0.85,
        show3DModel ? 0.15 * shadowLiftScale : r * 0.62,
        0,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }

    if (show3DModel && this.playerModel) {
      this.playerModel.render(ctx, p, scale);
    } else {
      const zScale = r / 0.48;
      const zHead = 1.72 * zScale;
      const hx = PERSPECTIVE.EXT_X * zHead;
      const hy = PERSPECTIVE.EXT_Y * zHead;
      ctx.strokeStyle = "#475569";
      ctx.lineWidth = r * 1.1;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(
        PERSPECTIVE.EXT_X * 0.2 * zScale,
        PERSPECTIVE.EXT_Y * 0.2 * zScale,
      );
      ctx.lineTo(hx, hy);
      ctx.stroke();

      ctx.fillStyle = p.hitBarrier ? primary : "#cbd5e1";
      ctx.strokeStyle = "#0f172a";
      ctx.lineWidth = Math.max(0.05, 1.3 / scale);
      ctx.beginPath();
      ctx.arc(hx, hy, r * 0.82, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    ctx.restore();
  }

  renderRadar() {
    const rctx = this.rctx;
    const w = this.radarCanvas.width;
    const h = this.radarCanvas.height;
    const cx = w / 2;
    const cy = h / 2;
    const radarRadiusMeters = this.radarRadiusMeters;
    const mToRadarPx = w / 2 / radarRadiusMeters;

    if (!this.radarCache || this.radarCacheRadius !== radarRadiusMeters) {
      const cache = document.createElement("canvas");
      cache.width = w;
      cache.height = h;
      const cctx = cache.getContext("2d");

      cctx.fillStyle = "#0f1b14";
      cctx.fillRect(0, 0, w, h);

      const isH = this.config.mainOrientation === "H";
      for (const b of this.config.bairros) {
        if (!b.poly || b.poly.length < 3) continue;
        const zCfg =
          ZONE_CATEGORIES[b.cat] || ZONE_CATEGORIES.RESIDENCIAL;
        cctx.fillStyle = zCfg.radar;
        cctx.beginPath();
        for (let i = 0; i < b.poly.length; i++) {
          const wx = isH ? b.poly[i].s : b.poly[i].d;
          const wy = isH ? b.poly[i].d : b.poly[i].s;
          const rx = cx + wx * mToRadarPx;
          const ry = cy + wy * mToRadarPx;
          if (i === 0) cctx.moveTo(rx, ry);
          else cctx.lineTo(rx, ry);
        }
        cctx.closePath();
        cctx.fill();
      }

      cctx.strokeStyle = "rgba(148, 163, 184, 0.12)";
      cctx.lineWidth = 1;
      const ringStep = radarRadiusMeters > 10000 ? 10000 : 2000;
      for (let km = ringStep; km < radarRadiusMeters; km += ringStep) {
        cctx.beginPath();
        cctx.arc(cx, cy, km * mToRadarPx, 0, Math.PI * 2);
        cctx.stroke();
      }

      const poly = this.config.cityPolygon;
      if (poly && poly.length >= 3) {
        cctx.strokeStyle = "rgba(239, 68, 68, 0.72)";
        cctx.lineWidth = 1.1;
        cctx.beginPath();
        cctx.moveTo(
          cx + poly[0].x * mToRadarPx,
          cy + poly[0].y * mToRadarPx,
        );
        for (let i = 1; i < poly.length; i++) {
          cctx.lineTo(
            cx + poly[i].x * mToRadarPx,
            cy + poly[i].y * mToRadarPx,
          );
        }
        cctx.closePath();
        cctx.stroke();
      }

      cctx.strokeStyle = "#94a3b8";
      cctx.lineWidth = 2.6;
      cctx.beginPath();
      if (isH) {
        cctx.moveTo(0, cy);
        cctx.lineTo(w, cy);
      } else {
        cctx.moveTo(cx, 0);
        cctx.lineTo(cx, h);
      }
      cctx.stroke();

      if (this.config.secondary) {
        const sec = this.config.secondary;
        const posPx = sec.mainPos * mToRadarPx;
        cctx.strokeStyle = "#38bdf8";
        cctx.lineWidth = 1.8;
        cctx.beginPath();
        if (isH) {
          cctx.moveTo(cx + posPx, cy);
          cctx.lineTo(cx + posPx, sec.dir > 0 ? h : 0);
        } else {
          cctx.moveTo(cx, cy + posPx);
          cctx.lineTo(sec.dir > 0 ? w : 0, cy + posPx);
        }
        cctx.stroke();
      }
      if (this.config.tertiary) {
        const ter = this.config.tertiary;
        const posPx = ter.mainPos * mToRadarPx;
        cctx.strokeStyle = "#fbbf24";
        cctx.lineWidth = 1.4;
        cctx.beginPath();
        if (isH) {
          cctx.moveTo(cx + posPx, cy);
          cctx.lineTo(cx + posPx, ter.dir > 0 ? h : 0);
        } else {
          cctx.moveTo(cx, cy + posPx);
          cctx.lineTo(ter.dir > 0 ? w : 0, cy + posPx);
        }
        cctx.stroke();
      }

      cctx.strokeStyle = ROAD_IDENTITY.EXPRESSWAY.radar;
      cctx.lineWidth = 1.7;
      for (const seg of this.config.expSegments) {
        cctx.beginPath();
        cctx.moveTo(
          cx + seg.nodeA.x * mToRadarPx,
          cy + seg.nodeA.y * mToRadarPx,
        );
        cctx.lineTo(
          cx + seg.nodeB.x * mToRadarPx,
          cy + seg.nodeB.y * mToRadarPx,
        );
        cctx.stroke();
      }

      cctx.strokeStyle = ROAD_IDENTITY.AVENUE.radar;
      cctx.lineWidth = 1.1;
      for (const seg of this.config.majorAveSegments) {
        cctx.beginPath();
        cctx.moveTo(
          cx + seg.nodeA.x * mToRadarPx,
          cy + seg.nodeA.y * mToRadarPx,
        );
        cctx.lineTo(
          cx + seg.nodeB.x * mToRadarPx,
          cy + seg.nodeB.y * mToRadarPx,
        );
        cctx.stroke();
      }

      if (
        this.config.buswaySegments &&
        this.config.buswaySegments.size > 0
      ) {
        cctx.strokeStyle = "#f59e0b";
        cctx.lineWidth = 1.4;
        for (const seg of this.config.buswaySegments) {
          cctx.beginPath();
          cctx.moveTo(
            cx + seg.nodeA.x * mToRadarPx,
            cy + seg.nodeA.y * mToRadarPx,
          );
          cctx.lineTo(
            cx + seg.nodeB.x * mToRadarPx,
            cy + seg.nodeB.y * mToRadarPx,
          );
          cctx.stroke();
        }
      }
      if (this.config.busTerminal) {
        const tw = isH
          ? { x: this.config.busTerminal.s, y: this.config.busTerminal.d }
          : {
            x: this.config.busTerminal.d,
            y: this.config.busTerminal.s,
          };
        cctx.fillStyle = "#fbbf24";
        cctx.fillRect(
          cx + tw.x * mToRadarPx - 2.5,
          cy + tw.y * mToRadarPx - 2.5,
          5,
          5,
        );
      }

      cctx.strokeStyle = ROAD_IDENTITY.BIKEWAY.radar;
      cctx.lineWidth = 1.1;
      for (const seg of this.config.bikeSegments) {
        cctx.beginPath();
        cctx.moveTo(
          cx + seg.nodeA.x * mToRadarPx,
          cy + seg.nodeA.y * mToRadarPx,
        );
        cctx.lineTo(
          cx + seg.nodeB.x * mToRadarPx,
          cy + seg.nodeB.y * mToRadarPx,
        );
        cctx.stroke();
      }

      cctx.fillStyle = "rgba(255, 255, 255, 0.55)";
      cctx.beginPath();
      cctx.arc(cx, cy, 2, 0, Math.PI * 2);
      cctx.fill();

      this.radarCache = cache;
      this.radarCacheRadius = radarRadiusMeters;
    }

    rctx.clearRect(0, 0, w, h);
    rctx.drawImage(this.radarCache, 0, 0);

    const px = Math.max(
      4,
      Math.min(w - 4, cx + this.player.x * mToRadarPx),
    );
    const py = Math.max(
      4,
      Math.min(h - 4, cy + this.player.y * mToRadarPx),
    );
    rctx.fillStyle = "#10b981";
    rctx.strokeStyle = "#ffffff";
    rctx.lineWidth = 1.5;
    rctx.beginPath();
    rctx.arc(px, py, 3.5, 0, Math.PI * 2);
    rctx.fill();
    rctx.stroke();
  }
}

