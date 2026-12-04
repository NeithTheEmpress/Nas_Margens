import { PERSPECTIVE } from "../core/perspective.js";
import { AUDIO_CONFIG, ACOUSTIC_ENVIRONMENTS } from "../core/world_defs.js";

export class AudioAssetManager {
  constructor(ctx, logger = null) {
    this.ctx = ctx;
    this.logger = logger;
    this.buffers = new Map();
    this.pending = new Map();
    this.noiseBuffers = new Map();
  }

  async load(key, url) {
    if (this.buffers.has(key)) return this.buffers.get(key);
    if (this.pending.has(key)) return this.pending.get(key);

    const promise = (async () => {
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const arr = await res.arrayBuffer();
        const decoded = await this.ctx.decodeAudioData(arr);
        this.buffers.set(key, decoded);
        return decoded;
      } catch (err) {
        if (this.logger) {
          this.logger.log(
            "WARN",
            `Falha ao carregar áudio "${key}" (${url})`,
            err.message,
          );
        }
        return null;
      } finally {
        this.pending.delete(key);
      }
    })();

    this.pending.set(key, promise);
    return promise;
  }

  async preloadBatch(manifest = {}) {
    const jobs = Object.entries(manifest).map(([key, url]) =>
      this.load(key, url),
    );
    return Promise.all(jobs);
  }

  getBuffer(key) {
    return this.buffers.get(key) || null;
  }

  unload(key) {
    return this.buffers.delete(key);
  }

  clearAll() {
    this.buffers.clear();
    this.noiseBuffers.clear();
  }

  getNoiseBuffer(type = "pink", durationSec = 4.0) {
    const cacheKey = `${type}_${durationSec}`;
    if (this.noiseBuffers.has(cacheKey)) {
      return this.noiseBuffers.get(cacheKey);
    }

    const sr = this.ctx.sampleRate;
    const length = Math.max(1, Math.floor(sr * durationSec));
    const buf = this.ctx.createBuffer(2, length, sr);

    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      if (type === "white") {
        for (let i = 0; i < length; i++) {
          data[i] = Math.random() * 2 - 1;
        }
      } else if (type === "brown") {
        let last = 0;
        for (let i = 0; i < length; i++) {
          const w = Math.random() * 2 - 1;
          last = (last + 0.025 * w) / 1.025;
          data[i] = Math.max(-1, Math.min(1, last * 3.4));
        }
      } else {
        // Pink Noise (Paul Kellet) - espectro natural
        let b0 = 0,
          b1 = 0,
          b2 = 0,
          b3 = 0,
          b4 = 0,
          b5 = 0,
          b6 = 0;
        for (let i = 0; i < length; i++) {
          const w = Math.random() * 2 - 1;
          b0 = 0.99886 * b0 + w * 0.0555179;
          b1 = 0.99332 * b1 + w * 0.0750759;
          b2 = 0.969 * b2 + w * 0.153852;
          b3 = 0.8665 * b3 + w * 0.3104856;
          b4 = 0.55 * b4 + w * 0.5329522;
          b5 = -0.7616 * b5 - w * 0.016898;
          data[i] =
            (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
          b6 = w * 0.115926;
        }
      }
    }

    this.noiseBuffers.set(cacheKey, buf);
    return buf;
  }
}

export class ImpulseResponseFactory {
  constructor(ctx) {
    this.ctx = ctx;
    this.cache = new Map();
  }

  getImpulse(envProfile) {
    const key = `${envProfile.id}_${envProfile.reverbDecay}_${envProfile.dampingHz}`;
    if (this.cache.has(key)) return this.cache.get(key);

    const sr = this.ctx.sampleRate;
    const decay = Math.max(0.25, envProfile.reverbDecay || 1.2);
    const length = Math.floor(sr * decay);
    const buffer = this.ctx.createBuffer(2, length, sr);

    const dampRatio = Math.max(
      0.15,
      Math.min(0.95, (envProfile.dampingHz || 3500) / 8000),
    );
    const earlyEnd = Math.min(length, Math.floor(sr * 0.065));

    for (let ch = 0; ch < 2; ch++) {
      const out = buffer.getChannelData(ch);
      let lpState = 0;
      const alpha = dampRatio;

      for (let i = 0; i < length; i++) {
        const t = i / sr;
        const env = Math.pow(Math.max(0, 1 - i / length), 2.4);
        let sample = (Math.random() * 2 - 1) * env;

        // Reflexões iniciais discretas para sensação física do espaço
        if (
          i < earlyEnd &&
          i % Math.floor(sr * (0.008 + ch * 0.003)) === 0
        ) {
          sample += (Math.random() * 2 - 1) * 0.55;
        }

        // Absorção gradual de agudos (damping)
        lpState = lpState + alpha * (sample - lpState);
        out[i] = lpState * 0.65;
      }
    }

    this.cache.set(key, buffer);
    return buffer;
  }
}

export class AudioChannel {
  constructor(engine, config) {
    this.engine = engine;
    this.ctx = engine.ctx;
    this.id = config.id;
    this.label = config.label;
    this.config = config;

    this.volume = config.defaultVolume ?? 0.8;
    this.muted = false;
    this.maxVoices = config.maxVoices || 12;
    this.reverbSendAmount = config.reverbSend ?? 0.25;
    this.delaySendAmount = config.delaySend ?? 0.0;
    this.bypassWorldAcoustics = !!config.bypassWorldAcoustics;
    this.spatialized = !!config.spatialized;

    this.voices = new Set();
    this.subchannels = new Map();

    this.inputNode = this.ctx.createGain();
    this.eqFilter = this.ctx.createBiquadFilter();
    this.eqFilter.type = "lowpass";
    this.eqFilter.frequency.value = 20000;

    this.volumeGain = this.ctx.createGain();
    this.volumeGain.gain.value = this.volume;

    this.muteGain = this.ctx.createGain();
    this.muteGain.gain.value = 1.0;

    this.inputNode.connect(this.eqFilter);
    this.eqFilter.connect(this.volumeGain);
    this.volumeGain.connect(this.muteGain);

    if (this.bypassWorldAcoustics) {
      this.muteGain.connect(engine.masterInput);
    } else {
      this.muteGain.connect(engine.worldDryBus);
    }
  }

  getSubchannel(subId = "DEFAULT") {
    const key = String(subId || "DEFAULT").toUpperCase();
    if (this.subchannels.has(key)) return this.subchannels.get(key);

    const node = this.ctx.createGain();
    node.gain.value = 1.0;
    node.connect(this.inputNode);
    this.subchannels.set(key, node);
    return node;
  }

  setSubchannelVolume(subId, value, rampSec = 0.04) {
    const node = this.getSubchannel(subId);
    const now = this.ctx.currentTime;
    const v = Math.max(0, Math.min(1.5, value));
    node.gain.cancelScheduledValues(now);
    node.gain.setValueAtTime(node.gain.value, now);
    node.gain.linearRampToValueAtTime(v, now + rampSec);
  }

  setVolume(val, rampSec = 0.04) {
    this.volume = Math.max(0, Math.min(1.5, val));
    const now = this.ctx.currentTime;
    this.volumeGain.gain.cancelScheduledValues(now);
    this.volumeGain.gain.setValueAtTime(this.volumeGain.gain.value, now);
    this.volumeGain.gain.linearRampToValueAtTime(
      this.volume,
      now + rampSec,
    );
  }

  setMuted(muted, rampSec = 0.05) {
    this.muted = Boolean(muted);
    const now = this.ctx.currentTime;
    this.muteGain.gain.cancelScheduledValues(now);
    this.muteGain.gain.setValueAtTime(this.muteGain.gain.value, now);
    this.muteGain.gain.linearRampToValueAtTime(
      this.muted ? 0 : 1.0,
      now + rampSec,
    );
  }

  setEnabled(enabled, rampSec = 0.05) {
    this.setMuted(!enabled, rampSec);
  }

  enforceVoiceLimit(incomingPriority = 50) {
    if (this.voices.size < this.maxVoices) return;

    let candidate = null;
    let lowestScore = Infinity;
    for (const v of this.voices) {
      if (v.isStopping) continue;
      const score =
        v.priority * 1000 - (this.ctx.currentTime - v.startTime);
      if (score < lowestScore) {
        lowestScore = score;
        candidate = v;
      }
    }

    if (candidate && candidate.priority <= incomingPriority) {
      candidate.stop(0.04);
    }
  }
}

export class AudioVoice {
  constructor(engine, channel, opts = {}) {
    this.id = engine._nextVoiceId++;
    this.engine = engine;
    this.ctx = engine.ctx;
    this.channel = channel;

    this.subcategory = opts.subcategory || "DEFAULT";
    this.priority = opts.priority ?? 50;
    this.loop = Boolean(opts.loop);
    this.baseVolume = opts.volume ?? 1.0;
    this.startTime = this.ctx.currentTime;
    this.isPlaying = false;
    this.isStopping = false;
    this.disposed = false;

    this.spatial = {
      enabled: opts.spatial ?? channel.spatialized,
      x: opts.x ?? 0,
      y: opts.y ?? 0,
      z: opts.z ?? 0,
      refDistance: opts.refDistance ?? engine.settings.spatialRefDistance,
      maxDistance: opts.maxDistance ?? engine.settings.spatialMaxDistance,
      rolloff: opts.rolloff ?? engine.settings.spatialRolloff,
      occlusion: opts.occlusion ?? 0, // 0 = livre, 1 = totalmente obstruído
      autoOcclusion: opts.autoOcclusion !== false,
    };

    this.sourceNodes = [];
    this.extraNodes = [];

    // Cadeia acústica modular da voz
    this.voiceInput = this.ctx.createGain();
    this.envelopeGain = this.ctx.createGain();
    this.envelopeGain.gain.value = 0.0001;

    this.eqFilter = this.ctx.createBiquadFilter();
    this.eqFilter.type = opts.eqType || "peaking";
    this.eqFilter.frequency.value = opts.eqFreq || 1000;
    this.eqFilter.Q.value = opts.eqQ || 1.0;
    this.eqFilter.gain.value = opts.eqGain || 0;

    this.distortionNode = this.ctx.createWaveShaper();
    this.distortionNode.oversample = "2x";
    this.distortionAmount = opts.distortion || 0;
    this.distortionNode.curve = engine.getSaturationCurve(
      this.distortionAmount,
    );

    // Filtro de oclusão + atenuação de ar por distância
    this.occlusionFilter = this.ctx.createBiquadFilter();
    this.occlusionFilter.type = "lowpass";
    this.occlusionFilter.frequency.value = 20000;
    this.occlusionFilter.Q.value = 0.65;

    this.distanceGain = this.ctx.createGain();
    this.distanceGain.gain.value = 1.0;

    this.pannerNode = this.ctx.createStereoPanner();
    this.pannerNode.pan.value = Math.max(-1, Math.min(1, opts.pan || 0));

    this.reverbSendGain = this.ctx.createGain();
    this.reverbSendGain.gain.value = 0;

    this.delaySendGain = this.ctx.createGain();
    this.delaySendGain.gain.value = 0;

    this.voiceInput.connect(this.envelopeGain);
    this.envelopeGain.connect(this.eqFilter);
    this.eqFilter.connect(this.distortionNode);
    this.distortionNode.connect(this.occlusionFilter);
    this.occlusionFilter.connect(this.distanceGain);
    this.distanceGain.connect(this.pannerNode);

    const targetSub = channel.getSubchannel(this.subcategory);
    this.pannerNode.connect(targetSub);

    if (!channel.bypassWorldAcoustics) {
      this.pannerNode.connect(this.reverbSendGain);
      this.reverbSendGain.connect(engine.worldReverbInput);

      this.pannerNode.connect(this.delaySendGain);
      this.delaySendGain.connect(engine.worldDelayInput);
    }

    this.reverbSendScale = opts.reverbSend ?? channel.reverbSendAmount;
    this.delaySendScale = opts.delaySend ?? channel.delaySendAmount;
    this.updateEffectSends();
  }

  registerSourceNode(node) {
    this.sourceNodes.push(node);
    node.onended = () => {
      if (!this.loop && !this.disposed) {
        this.cleanup();
      }
    };
    return node;
  }

  registerAuxNode(node) {
    this.extraNodes.push(node);
    return node;
  }

  setWorldPosition(x, y, z = 0) {
    this.spatial.x = x;
    this.spatial.y = y;
    this.spatial.z = z;
  }

  setOcclusion(amount01, rampSec = 0.08) {
    this.spatial.occlusion = Math.max(0, Math.min(1, amount01));
    this._applyAcousticFilters(this._lastAirHz || 20000, rampSec);
  }

  setVolume(vol, rampSec = 0.05) {
    this.baseVolume = Math.max(0, Math.min(2, vol));
    if (this.isStopping || this.disposed) return;
    const now = this.ctx.currentTime;
    this.envelopeGain.gain.cancelScheduledValues(now);
    this.envelopeGain.gain.setValueAtTime(
      Math.max(0.0001, this.envelopeGain.gain.value),
      now,
    );
    this.envelopeGain.gain.linearRampToValueAtTime(
      Math.max(0.0001, this.baseVolume),
      now + rampSec,
    );
  }

  fadeIn(durationSec = 0.02) {
    const now = this.ctx.currentTime;
    const dur = Math.max(0.005, durationSec);
    this.envelopeGain.gain.cancelScheduledValues(now);
    this.envelopeGain.gain.setValueAtTime(0.0001, now);
    this.envelopeGain.gain.exponentialRampToValueAtTime(
      Math.max(0.0001, this.baseVolume),
      now + dur,
    );
    this.isPlaying = true;
  }

  fadeOut(durationSec = 0.15, stopAfter = true) {
    if (this.disposed || this.isStopping) return;
    this.isStopping = true;
    const now = this.ctx.currentTime;
    const dur = Math.max(0.01, durationSec);
    const cur = Math.max(0.0001, this.envelopeGain.gain.value);
    this.envelopeGain.gain.cancelScheduledValues(now);
    this.envelopeGain.gain.setValueAtTime(cur, now);
    this.envelopeGain.gain.exponentialRampToValueAtTime(
      0.0001,
      now + dur,
    );

    if (stopAfter) {
      const stopAt = now + dur + 0.02;
      for (const s of this.sourceNodes) {
        try {
          s.stop(stopAt);
        } catch (_) {}
      }
      setTimeout(() => this.cleanup(), Math.ceil((dur + 0.05) * 1000));
    }
  }

  stop(fadeOutSec = 0.08) {
    this.fadeOut(fadeOutSec, true);
  }

  updateEffectSends() {
    if (this.disposed) return;
    const fx = this.engine.settings.effectsIntensity;
    const rev = this.engine.settings.reverbIntensity;
    const now = this.ctx.currentTime;
    this.reverbSendGain.gain.setTargetAtTime(
      this.reverbSendScale * fx * rev,
      now,
      0.03,
    );
    this.delaySendGain.gain.setTargetAtTime(
      this.delaySendScale * fx,
      now,
      0.03,
    );
  }

  updateSpatial(listener, worldConfig = null) {
    if (
      this.disposed ||
      !this.spatial.enabled ||
      !this.engine.settings.spatialEnabled
    ) {
      this.distanceGain.gain.setTargetAtTime(
        1.0,
        this.ctx.currentTime,
        0.03,
      );
      this._applyAcousticFilters(20000, 0.05);
      return;
    }

    const dx = this.spatial.x - listener.x;
    const dy = this.spatial.y - listener.y;
    const dist = Math.hypot(dx, dy);
    const refD = Math.max(1, this.spatial.refDistance);
    const maxD = Math.max(refD + 1, this.spatial.maxDistance);

    let atten = 1.0;
    if (dist > refD) {
      const norm = Math.min(1, (dist - refD) / (maxD - refD));
      const inv = refD / (refD + this.spatial.rolloff * (dist - refD));
      atten = inv * Math.pow(1 - norm, 1.35);
    }
    atten = Math.max(0, Math.min(1, atten));

    // Panning alinhado ao eixo visual da câmera (PERSPECTIVE yaw)
    const right = listener.rightVec;
    const projRight =
      (dx * right.x + dy * right.y) / Math.max(refD, dist);
    const pan = Math.max(
      -AUDIO_CONFIG.SPATIAL.maxPanWidth,
      Math.min(AUDIO_CONFIG.SPATIAL.maxPanWidth, projRight),
    );

    // Oclusão espacial extensível (gancho para estruturas/portas futuras)
    let occ = this.spatial.occlusion;
    if (this.spatial.autoOcclusion && this.engine.occlusionProvider) {
      occ = Math.max(
        occ,
        this.engine.occlusionProvider(
          listener.x,
          listener.y,
          this.spatial.x,
          this.spatial.y,
          worldConfig,
        ),
      );
    }

    // Perda de definição/agudos com a distância (absorção atmosférica)
    const distRatio = Math.min(1, dist / maxD);
    const airHz =
      20000 *
      Math.pow(
        AUDIO_CONFIG.SPATIAL.airAbsorptionMinHz / 20000,
        distRatio,
      );

    const occGain = 1 - occ * 0.58;
    const now = this.ctx.currentTime;
    this.distanceGain.gain.setTargetAtTime(atten * occGain, now, 0.03);
    this.pannerNode.pan.setTargetAtTime(pan, now, 0.03);

    this._lastAirHz = airHz;
    this._applyAcousticFilters(airHz, 0.05, occ);
  }

  _applyAcousticFilters(airHz, rampSec = 0.05, occOverride = null) {
    const occ = occOverride ?? this.spatial.occlusion;
    const occHz = 20000 * Math.pow(340 / 20000, occ);
    const envHz = this.engine.currentEnvProfile.worldLowpassHz || 20000;
    const targetHz = Math.max(260, Math.min(airHz, occHz, envHz));
    this.occlusionFilter.frequency.setTargetAtTime(
      targetHz,
      this.ctx.currentTime,
      rampSec,
    );
  }

  cleanup() {
    if (this.disposed) return;
    this.disposed = true;
    this.isPlaying = false;

    for (const s of this.sourceNodes) {
      try {
        s.onended = null;
        s.disconnect();
      } catch (_) {}
    }
    for (const n of this.extraNodes) {
      try {
        n.disconnect();
      } catch (_) {}
    }
    for (const node of [
      this.voiceInput,
      this.envelopeGain,
      this.eqFilter,
      this.distortionNode,
      this.occlusionFilter,
      this.distanceGain,
      this.pannerNode,
      this.reverbSendGain,
      this.delaySendGain,
    ]) {
      try {
        node.disconnect();
      } catch (_) {}
    }

    this.channel.voices.delete(this);
    this.engine.activeVoices.delete(this);
  }
}

export class ProceduralSoundFactory {
  static buildTestPreset(presetName, engine, voice, opts = {}) {
    const ctx = engine.ctx;
    const now = ctx.currentTime;

    switch (presetName) {
      case "ui_click":
      case "ui_confirm": {
        const isConfirm = presetName === "ui_confirm";
        const baseFreq = isConfirm ? 520 : 680;
        const modFreq = isConfirm ? 780 : 1020;

        const carrier = voice.registerSourceNode(ctx.createOscillator());
        const mod = voice.registerSourceNode(ctx.createOscillator());
        const modGain = voice.registerAuxNode(ctx.createGain());
        const toneFilter = voice.registerAuxNode(
          ctx.createBiquadFilter(),
        );

        carrier.type = "sine";
        carrier.frequency.setValueAtTime(baseFreq, now);
        carrier.frequency.exponentialRampToValueAtTime(
          isConfirm ? 780 : 480,
          now + 0.085,
        );

        mod.type = "triangle";
        mod.frequency.setValueAtTime(modFreq, now);
        modGain.gain.setValueAtTime(140, now);
        modGain.gain.exponentialRampToValueAtTime(5, now + 0.06);

        toneFilter.type = "lowpass";
        toneFilter.frequency.setValueAtTime(3600, now);

        mod.connect(modGain);
        modGain.connect(carrier.frequency);
        carrier.connect(toneFilter);
        toneFilter.connect(voice.voiceInput);

        const dur = isConfirm ? 0.16 : 0.095;
        carrier.start(now);
        mod.start(now);
        carrier.stop(now + dur);
        mod.stop(now + dur);
        voice.fadeIn(0.006);
        voice.fadeOut(dur - 0.02, false);
        return true;
      }

      case "music_pad": {
        const chord = opts.notes || [220, 277.18, 329.63, 415.3];
        const filter = voice.registerAuxNode(ctx.createBiquadFilter());
        filter.type = "lowpass";
        filter.Q.value = 1.4;
        filter.frequency.setValueAtTime(420, now);
        filter.frequency.exponentialRampToValueAtTime(2200, now + 1.6);
        filter.frequency.exponentialRampToValueAtTime(680, now + 3.4);
        filter.connect(voice.voiceInput);

        const dur = opts.duration || 3.6;
        for (const freq of chord) {
          for (const detune of [-7, 7]) {
            const osc = voice.registerSourceNode(ctx.createOscillator());
            const g = voice.registerAuxNode(ctx.createGain());
            osc.type = "sawtooth";
            osc.frequency.setValueAtTime(freq, now);
            osc.detune.setValueAtTime(detune, now);
            g.gain.value = 0.09;
            osc.connect(g);
            g.connect(filter);
            osc.start(now);
            osc.stop(now + dur);
          }
        }
        voice.fadeIn(0.45);
        setTimeout(() => voice.fadeOut(0.9, true), (dur - 0.95) * 1000);
        return true;
      }

      case "traffic_horn": {
        const dur = opts.duration || 0.36;
        const bp = voice.registerAuxNode(ctx.createBiquadFilter());
        bp.type = "bandpass";
        bp.frequency.value = opts.pitchMult
          ? 1050 * opts.pitchMult
          : 1050;
        bp.Q.value = 0.9;
        bp.connect(voice.voiceInput);

        const fBase = opts.isHeavy ? [220, 277.18] : [392, 493.88];
        for (const f of fBase) {
          const osc = voice.registerSourceNode(ctx.createOscillator());
          const g = voice.registerAuxNode(ctx.createGain());
          osc.type = "sawtooth";
          osc.frequency.setValueAtTime(f, now);
          g.gain.value = 0.22;
          osc.connect(g);
          g.connect(bp);
          osc.start(now);
          osc.stop(now + dur);
        }
        voice.fadeIn(0.015);
        setTimeout(() => voice.fadeOut(0.09, true), (dur - 0.1) * 1000);
        return true;
      }

      case "traffic_brake":
      case "traffic_airbrake": {
        const isAir = presetName === "traffic_airbrake";
        const dur = isAir ? 0.34 : 0.24;
        const noise = voice.registerSourceNode(ctx.createBufferSource());
        noise.buffer = engine.assets.getNoiseBuffer("pink", 1.0);

        const bp = voice.registerAuxNode(ctx.createBiquadFilter());
        bp.type = isAir ? "highpass" : "bandpass";
        bp.frequency.setValueAtTime(isAir ? 2600 : 1850, now);
        bp.Q.value = isAir ? 0.7 : 2.8;

        const g = voice.registerAuxNode(ctx.createGain());
        g.gain.setValueAtTime(isAir ? 0.35 : 0.22, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + dur);

        noise.connect(bp);
        bp.connect(g);
        g.connect(voice.voiceInput);
        noise.start(now);
        noise.stop(now + dur);
        voice.fadeIn(0.01);
        return true;
      }

      case "climate_wind": {
        const dur = opts.duration || 2.8;
        const noise = voice.registerSourceNode(ctx.createBufferSource());
        noise.buffer = engine.assets.getNoiseBuffer("pink", 4.0);
        noise.loop = true;

        const bp = voice.registerAuxNode(ctx.createBiquadFilter());
        bp.type = "bandpass";
        bp.frequency.setValueAtTime(340, now);
        bp.Q.value = 1.6;

        const lfo = voice.registerSourceNode(ctx.createOscillator());
        const lfoGain = voice.registerAuxNode(ctx.createGain());
        lfo.type = "sine";
        lfo.frequency.value = 0.45;
        lfoGain.gain.value = 220;

        lfo.connect(lfoGain);
        lfoGain.connect(bp.frequency);
        noise.connect(bp);
        bp.connect(voice.voiceInput);

        noise.start(now);
        lfo.start(now);
        noise.stop(now + dur);
        lfo.stop(now + dur);
        voice.fadeIn(0.5);
        setTimeout(() => voice.fadeOut(0.7, true), (dur - 0.75) * 1000);
        return true;
      }

      case "machinery_hum": {
        const dur = opts.duration || 1.8;
        const lp = voice.registerAuxNode(ctx.createBiquadFilter());
        lp.type = "lowpass";
        lp.frequency.value = 620;
        lp.connect(voice.voiceInput);

        for (const [freq, amp] of [
          [60, 0.36],
          [120, 0.28],
          [180, 0.14],
          [240, 0.08],
        ]) {
          const osc = voice.registerSourceNode(ctx.createOscillator());
          const g = voice.registerAuxNode(ctx.createGain());
          osc.type = "triangle";
          osc.frequency.value = freq;
          g.gain.value = amp;
          osc.connect(g);
          g.connect(lp);
          osc.start(now);
          osc.stop(now + dur);
        }
        voice.fadeIn(0.2);
        setTimeout(() => voice.fadeOut(0.35, true), (dur - 0.4) * 1000);
        return true;
      }

      case "footstep_asphalt":
      case "footstep_sidewalk":
      case "footstep_grass": {
        const isGrass = presetName === "footstep_grass";
        const isSidewalk = presetName === "footstep_sidewalk";
        const footBias = opts.foot === "right" ? 1.05 : 0.96;
        const pitchJitter = footBias * (0.96 + Math.random() * 0.08);
        const intensity = Math.max(0.45, Math.min(1.35, opts.intensity ?? 0.9));
        const dur = isGrass ? 0.18 : 0.135;

        if (!isGrass) {
          const sub = voice.registerSourceNode(ctx.createOscillator());
          const subG = voice.registerAuxNode(ctx.createGain());
          sub.type = "sine";
          const f0 = (isSidewalk ? 162 : 124) * pitchJitter;
          sub.frequency.setValueAtTime(f0, now);
          sub.frequency.exponentialRampToValueAtTime(
            44 * footBias,
            now + 0.06,
          );
          subG.gain.setValueAtTime(
            (isSidewalk ? 0.35 : 0.42) * intensity,
            now,
          );
          subG.gain.exponentialRampToValueAtTime(0.001, now + 0.078);
          sub.connect(subG);
          subG.connect(voice.voiceInput);
          sub.start(now);
          sub.stop(now + dur);
        }

        const grit = voice.registerSourceNode(ctx.createBufferSource());
        grit.buffer = engine.assets.getNoiseBuffer("pink", 1.0);
        const bp = voice.registerAuxNode(ctx.createBiquadFilter());
        bp.type = "bandpass";
        bp.frequency.value =
          ((isGrass ? 2450 : isSidewalk ? 1820 : 1280) +
            Math.random() * 240) *
          pitchJitter;
        bp.Q.value = isGrass ? 0.8 : 1.35;
        const gritG = voice.registerAuxNode(ctx.createGain());
        gritG.gain.setValueAtTime(
          (isGrass ? 0.22 : 0.29) * intensity,
          now,
        );
        gritG.gain.exponentialRampToValueAtTime(0.001, now + dur);

        grit.connect(bp);
        bp.connect(gritG);
        gritG.connect(voice.voiceInput);

        grit.start(now, Math.random() * 0.5);
        grit.stop(now + dur);
        voice.fadeIn(0.003);
        return true;
      }

      case "engine_car":
      case "engine_sport": {
        const isSport = presetName === "engine_sport";
        const baseHz = isSport ? 42 : 34;

        const oscA = voice.registerSourceNode(ctx.createOscillator());
        const oscB = voice.registerSourceNode(ctx.createOscillator());
        const oscSub = voice.registerSourceNode(ctx.createOscillator());
        const shaper = voice.registerAuxNode(ctx.createWaveShaper());
        const bodyEQ = voice.registerAuxNode(ctx.createBiquadFilter());
        const lpFilter = voice.registerAuxNode(ctx.createBiquadFilter());
        const engGain = voice.registerAuxNode(ctx.createGain());

        const roadNoise = voice.registerSourceNode(
          ctx.createBufferSource(),
        );
        const roadFilter = voice.registerAuxNode(
          ctx.createBiquadFilter(),
        );
        const roadGain = voice.registerAuxNode(ctx.createGain());

        // Onda rica sem FM estridente: dois osciladores levemente desafinados + sub-grave
        oscA.type = "sawtooth";
        oscB.type = isSport ? "sawtooth" : "triangle";
        oscSub.type = "sine";
        oscB.detune.value = isSport ? 9 : 5;

        shaper.curve = engine.getSaturationCurve(isSport ? 0.38 : 0.2);

        bodyEQ.type = "peaking";
        bodyEQ.frequency.value = isSport ? 155 : 120;
        bodyEQ.Q.value = 1.1;
        bodyEQ.gain.value = isSport ? 5.5 : 4.0;

        lpFilter.type = "lowpass";
        lpFilter.frequency.value = isSport ? 480 : 320;
        lpFilter.Q.value = isSport ? 1.4 : 0.9;

        engGain.gain.value = isSport ? 0.2 : 0.16;

        roadNoise.buffer = engine.assets.getNoiseBuffer("brown", 4.0);
        roadNoise.loop = true;
        roadFilter.type = "bandpass";
        roadFilter.frequency.value = 340;
        roadFilter.Q.value = 0.65;
        roadGain.gain.value = 0.02;

        oscA.connect(shaper);
        oscB.connect(shaper);
        oscSub.connect(bodyEQ);
        shaper.connect(bodyEQ);
        bodyEQ.connect(lpFilter);
        lpFilter.connect(engGain);
        engGain.connect(voice.voiceInput);

        roadNoise.connect(roadFilter);
        roadFilter.connect(roadGain);
        roadGain.connect(voice.voiceInput);

        oscA.start(now);
        oscB.start(now);
        oscSub.start(now);
        roadNoise.start(now, Math.random() * 2.0);
        voice.fadeIn(0.25);

        voice.procCtrl = {
          update(speedMs = 0, accel = 0) {
            if (voice.disposed || voice.isStopping) return;
            const t = ctx.currentTime;
            const kmh = Math.max(0, speedMs * 3.6);
            // Simulação de 5 marchas automáticas
            const gear =
              kmh < 24
                ? 1
                : kmh < 48
                  ? 2
                  : kmh < 76
                    ? 3
                    : kmh < 105
                      ? 4
                      : 5;
            const gearMin = [0, 0, 20, 44, 72, 100][gear];
            const gearMax = [0, 32, 58, 88, 120, 155][gear];
            const gearRatio = Math.max(
              0,
              Math.min(
                1,
                (kmh - gearMin) / Math.max(10, gearMax - gearMin),
              ),
            );
            const throttle = Math.max(0, Math.min(1, accel / 3.0));
            const rpmFactor =
              1.0 + gearRatio * (isSport ? 1.75 : 1.35) + throttle * 0.25;
            const f = baseHz * rpmFactor;

            oscA.frequency.setTargetAtTime(f, t, 0.09);
            oscB.frequency.setTargetAtTime(f * 2.0, t, 0.09);
            oscSub.frequency.setTargetAtTime(f * 0.5, t, 0.09);
            lpFilter.frequency.setTargetAtTime(
              (isSport ? 420 : 280) +
                gearRatio * (isSport ? 1150 : 620) +
                throttle * 260,
              t,
              0.09,
            );

            const spdNorm = Math.min(1.2, speedMs / 30);
            roadGain.gain.setTargetAtTime(
              Math.min(0.26, spdNorm * 0.19),
              t,
              0.1,
            );
            roadFilter.frequency.setTargetAtTime(
              220 + spdNorm * 520,
              t,
              0.1,
            );
          },
        };
        return true;
      }

      case "engine_truck_diesel":
      case "engine_heavy": {
        // Motor Diesel Pesado: sub-grave profundo (22-44Hz), sem agudos de moto, pulso de combustão + turbo sutil
        const baseHz = 23;
        const oscFundamental = voice.registerSourceNode(
          ctx.createOscillator(),
        );
        const oscHarmonic = voice.registerSourceNode(
          ctx.createOscillator(),
        );
        const subLP = voice.registerAuxNode(ctx.createBiquadFilter());
        const subGain = voice.registerAuxNode(ctx.createGain());

        // Chug diesel (ruído marrom filtrado + modulado pela rotação de disparo dos cilindros)
        const dieselNoise = voice.registerSourceNode(
          ctx.createBufferSource(),
        );
        dieselNoise.buffer = engine.assets.getNoiseBuffer("brown", 4.0);
        dieselNoise.loop = true;
        const chugBP = voice.registerAuxNode(ctx.createBiquadFilter());
        chugBP.type = "bandpass";
        chugBP.frequency.value = 125;
        chugBP.Q.value = 1.8;
        const chugPulseOsc = voice.registerSourceNode(
          ctx.createOscillator(),
        );
        const chugPulseAmt = voice.registerAuxNode(ctx.createGain());
        const chugGain = voice.registerAuxNode(ctx.createGain());

        // Assobio leve da turbina em carga
        const turboOsc = voice.registerSourceNode(ctx.createOscillator());
        const turboGain = voice.registerAuxNode(ctx.createGain());

        // Rolagem pesada de pneus
        const tireNoise = voice.registerSourceNode(
          ctx.createBufferSource(),
        );
        tireNoise.buffer = engine.assets.getNoiseBuffer("brown", 4.0);
        tireNoise.loop = true;
        const tireLP = voice.registerAuxNode(ctx.createBiquadFilter());
        tireLP.type = "lowpass";
        tireLP.frequency.value = 220;
        const tireGain = voice.registerAuxNode(ctx.createGain());

        oscFundamental.type = "triangle";
        oscFundamental.frequency.value = baseHz;
        oscHarmonic.type = "sawtooth";
        oscHarmonic.frequency.value = baseHz * 2;

        subLP.type = "lowpass";
        subLP.frequency.value = 165;
        subLP.Q.value = 0.8;
        subGain.gain.value = 0.34;

        chugPulseOsc.type = "sine";
        chugPulseOsc.frequency.value = 18;
        chugPulseAmt.gain.value = 0.16;
        chugGain.gain.value = 0.24;

        turboOsc.type = "sine";
        turboOsc.frequency.value = 1950;
        turboGain.gain.value = 0.0;

        tireGain.gain.value = 0.02;

        oscFundamental.connect(subLP);
        oscHarmonic.connect(subLP);
        subLP.connect(subGain);
        subGain.connect(voice.voiceInput);

        chugPulseOsc.connect(chugPulseAmt);
        chugPulseAmt.connect(chugGain.gain);
        dieselNoise.connect(chugBP);
        chugBP.connect(chugGain);
        chugGain.connect(voice.voiceInput);

        turboOsc.connect(turboGain);
        turboGain.connect(voice.voiceInput);

        tireNoise.connect(tireLP);
        tireLP.connect(tireGain);
        tireGain.connect(voice.voiceInput);

        oscFundamental.start(now);
        oscHarmonic.start(now);
        dieselNoise.start(now, Math.random() * 2.0);
        chugPulseOsc.start(now);
        turboOsc.start(now);
        tireNoise.start(now, Math.random() * 2.0);
        voice.fadeIn(0.32);

        voice.procCtrl = {
          update(speedMs = 0, accel = 0) {
            if (voice.disposed || voice.isStopping) return;
            const t = ctx.currentTime;
            const kmh = Math.max(0, speedMs * 3.6);
            const gear =
              kmh < 18
                ? 1
                : kmh < 34
                  ? 2
                  : kmh < 52
                    ? 3
                    : kmh < 70
                      ? 4
                      : 5;
            const gMin = [0, 0, 15, 31, 48, 66][gear];
            const gMax = [0, 22, 39, 58, 76, 98][gear];
            const gRatio = Math.max(
              0,
              Math.min(1, (kmh - gMin) / Math.max(8, gMax - gMin)),
            );
            const load = Math.max(0, Math.min(1, accel / 1.8));

            const f = baseHz * (1.0 + gRatio * 0.65 + load * 0.18);
            oscFundamental.frequency.setTargetAtTime(f, t, 0.12);
            oscHarmonic.frequency.setTargetAtTime(f * 2.0, t, 0.12);
            subLP.frequency.setTargetAtTime(
              140 + gRatio * 110 + load * 60,
              t,
              0.12,
            );

            chugPulseOsc.frequency.setTargetAtTime(
              14 + gRatio * 16,
              t,
              0.1,
            );
            chugBP.frequency.setTargetAtTime(110 + gRatio * 75, t, 0.12);

            turboGain.gain.setTargetAtTime(
              load * 0.024 * (0.4 + gRatio * 0.6),
              t,
              0.14,
            );
            turboOsc.frequency.setTargetAtTime(
              1800 + gRatio * 1450 + load * 350,
              t,
              0.14,
            );

            const spdNorm = Math.min(1.0, speedMs / 22);
            tireGain.gain.setTargetAtTime(0.02 + spdNorm * 0.24, t, 0.12);
            tireLP.frequency.setTargetAtTime(
              170 + spdNorm * 220,
              t,
              0.12,
            );
          },
        };
        return true;
      }

      case "engine_bus": {
        // Motor de Ônibus: grave abafado de motor traseiro + zumbido característico de transmissão automática
        const baseHz = 25;
        const oscLow = voice.registerSourceNode(ctx.createOscillator());
        const oscBody = voice.registerSourceNode(ctx.createOscillator());
        const bodyLP = voice.registerAuxNode(ctx.createBiquadFilter());
        const bodyGain = voice.registerAuxNode(ctx.createGain());

        // Transmissão automática / diferencial (suave, sobe com a velocidade)
        const transOsc = voice.registerSourceNode(ctx.createOscillator());
        const transBP = voice.registerAuxNode(ctx.createBiquadFilter());
        const transGain = voice.registerAuxNode(ctx.createGain());

        // Fluxo de ar/pneus do ônibus
        const airNoise = voice.registerSourceNode(
          ctx.createBufferSource(),
        );
        airNoise.buffer = engine.assets.getNoiseBuffer("brown", 4.0);
        airNoise.loop = true;
        const airLP = voice.registerAuxNode(ctx.createBiquadFilter());
        airLP.type = "lowpass";
        airLP.frequency.value = 260;
        const airGain = voice.registerAuxNode(ctx.createGain());

        oscLow.type = "sine";
        oscLow.frequency.value = baseHz;
        oscBody.type = "triangle";
        oscBody.frequency.value = baseHz * 2.0;

        bodyLP.type = "lowpass";
        bodyLP.frequency.value = 185;
        bodyGain.gain.value = 0.38;

        transOsc.type = "sine";
        transOsc.frequency.value = 190;
        transBP.type = "bandpass";
        transBP.frequency.value = 320;
        transBP.Q.value = 1.4;
        transGain.gain.value = 0.035;

        airGain.gain.value = 0.04;

        oscLow.connect(bodyLP);
        oscBody.connect(bodyLP);
        bodyLP.connect(bodyGain);
        bodyGain.connect(voice.voiceInput);

        transOsc.connect(transBP);
        transBP.connect(transGain);
        transGain.connect(voice.voiceInput);

        airNoise.connect(airLP);
        airLP.connect(airGain);
        airGain.connect(voice.voiceInput);

        oscLow.start(now);
        oscBody.start(now);
        transOsc.start(now);
        airNoise.start(now, Math.random() * 2.0);
        voice.fadeIn(0.35);

        voice.procCtrl = {
          update(speedMs = 0, accel = 0) {
            if (voice.disposed || voice.isStopping) return;
            const t = ctx.currentTime;
            const kmh = Math.max(0, speedMs * 3.6);
            const gear = kmh < 22 ? 1 : kmh < 42 ? 2 : 3;
            const gRatio = Math.min(1, (kmh % 24) / 24);
            const load = Math.max(0, Math.min(1, accel / 1.6));

            const f = baseHz * (1.0 + gRatio * 0.55 + load * 0.2);
            oscLow.frequency.setTargetAtTime(f, t, 0.14);
            oscBody.frequency.setTargetAtTime(f * 2.0, t, 0.14);
            bodyLP.frequency.setTargetAtTime(
              160 + gRatio * 90 + load * 50,
              t,
              0.14,
            );

            const spdNorm = Math.min(1.0, speedMs / 20);
            transOsc.frequency.setTargetAtTime(
              170 + spdNorm * 240,
              t,
              0.12,
            );
            transBP.frequency.setTargetAtTime(
              220 + spdNorm * 260,
              t,
              0.12,
            );
            transGain.gain.setTargetAtTime(
              0.015 + spdNorm * 0.045,
              t,
              0.12,
            );

            airGain.gain.setTargetAtTime(0.03 + spdNorm * 0.22, t, 0.12);
            airLP.frequency.setTargetAtTime(190 + spdNorm * 200, t, 0.12);
          },
        };
        return true;
      }

      case "engine_moto": {
        // Motor característico de motocicleta (giro rápido 70-185Hz)
        const baseHz = 74;
        const osc = voice.registerSourceNode(ctx.createOscillator());
        const mod = voice.registerSourceNode(ctx.createOscillator());
        const modG = voice.registerAuxNode(ctx.createGain());
        const bp = voice.registerAuxNode(ctx.createBiquadFilter());
        const g = voice.registerAuxNode(ctx.createGain());

        osc.type = "sawtooth";
        osc.frequency.value = baseHz;
        mod.type = "triangle";
        mod.frequency.value = baseHz * 1.5;
        modG.gain.value = 14;

        bp.type = "lowpass";
        bp.frequency.value = 720;
        bp.Q.value = 1.6;
        g.gain.value = 0.14;

        mod.connect(modG);
        modG.connect(osc.frequency);
        osc.connect(bp);
        bp.connect(g);
        g.connect(voice.voiceInput);

        osc.start(now);
        mod.start(now);
        voice.fadeIn(0.18);

        voice.procCtrl = {
          update(speedMs = 0, accel = 0) {
            if (voice.disposed || voice.isStopping) return;
            const t = ctx.currentTime;
            const sNorm = Math.min(1.2, Math.max(0, speedMs / 30));
            const thr = Math.max(0, Math.min(1, accel / 3.5));
            const f = baseHz * (1.0 + sNorm * 1.45 + thr * 0.25);
            osc.frequency.setTargetAtTime(f, t, 0.06);
            mod.frequency.setTargetAtTime(f * 1.5, t, 0.06);
            bp.frequency.setTargetAtTime(
              520 + sNorm * 950 + thr * 320,
              t,
              0.06,
            );
          },
        };
        return true;
      }

      case "crash_light":
      case "crash_medium":
      case "crash_heavy": {
        const isHeavy = presetName === "crash_heavy";
        const isMed = presetName === "crash_medium";
        const dur = isHeavy ? 0.85 : isMed ? 0.55 : 0.3;

        // Sub-impacto grave de lataria
        const thud = voice.registerSourceNode(ctx.createOscillator());
        const thudG = voice.registerAuxNode(ctx.createGain());
        thud.type = "sine";
        thud.frequency.setValueAtTime(isHeavy ? 115 : 150, now);
        thud.frequency.exponentialRampToValueAtTime(28, now + dur * 0.65);
        thudG.gain.setValueAtTime(
          isHeavy ? 0.85 : isMed ? 0.65 : 0.42,
          now,
        );
        thudG.gain.exponentialRampToValueAtTime(0.001, now + dur * 0.7);
        thud.connect(thudG);
        thudG.connect(voice.voiceInput);

        // Amassado metálico (ruído banda média + saturação)
        const crunch = voice.registerSourceNode(ctx.createBufferSource());
        crunch.buffer = engine.assets.getNoiseBuffer("pink", 1.2);
        const bp = voice.registerAuxNode(ctx.createBiquadFilter());
        bp.type = "bandpass";
        bp.frequency.setValueAtTime(isHeavy ? 880 : 1200, now);
        bp.frequency.exponentialRampToValueAtTime(280, now + dur);
        bp.Q.value = 0.85;
        const crunchG = voice.registerAuxNode(ctx.createGain());
        crunchG.gain.setValueAtTime(
          isHeavy ? 0.75 : isMed ? 0.55 : 0.35,
          now,
        );
        crunchG.gain.exponentialRampToValueAtTime(0.001, now + dur);
        crunch.connect(bp);
        bp.connect(crunchG);
        crunchG.connect(voice.voiceInput);

        // Cacos de vidro nas batidas médias e fortes
        if (isMed || isHeavy) {
          const glass = voice.registerSourceNode(
            ctx.createBufferSource(),
          );
          glass.buffer = engine.assets.getNoiseBuffer("white", 1.0);
          const hp = voice.registerAuxNode(ctx.createBiquadFilter());
          hp.type = "highpass";
          hp.frequency.value = 3400;
          const glassG = voice.registerAuxNode(ctx.createGain());
          glassG.gain.setValueAtTime(0.001, now);
          glassG.gain.linearRampToValueAtTime(
            isHeavy ? 0.38 : 0.24,
            now + 0.04,
          );
          glassG.gain.exponentialRampToValueAtTime(
            0.001,
            now + dur * 0.85,
          );
          glass.connect(hp);
          hp.connect(glassG);
          glassG.connect(voice.voiceInput);
          glass.start(now);
          glass.stop(now + dur);
        }

        thud.start(now);
        crunch.start(now);
        thud.stop(now + dur);
        crunch.stop(now + dur);
        voice.fadeIn(0.004);
        return true;
      }

      case "bicycle_roll": {
        const noise = voice.registerSourceNode(ctx.createBufferSource());
        noise.buffer = engine.assets.getNoiseBuffer("pink", 4.0);
        noise.loop = true;

        const bp = voice.registerAuxNode(ctx.createBiquadFilter());
        bp.type = "bandpass";
        bp.frequency.value = 1800;
        bp.Q.value = 1.4;

        const g = voice.registerAuxNode(ctx.createGain());
        g.gain.value = 0.04;

        noise.connect(bp);
        bp.connect(g);
        g.connect(voice.voiceInput);
        noise.start(now, Math.random() * 2.0);
        voice.fadeIn(0.2);

        voice.procCtrl = {
          update(speedMs = 0) {
            if (voice.disposed || voice.isStopping) return;
            const t = ctx.currentTime;
            const sNorm = Math.min(1, Math.max(0, speedMs / 8));
            g.gain.setTargetAtTime(0.015 + sNorm * 0.09, t, 0.08);
            bp.frequency.setTargetAtTime(1200 + sNorm * 1400, t, 0.08);
          },
        };
        return true;
      }

      case "substation_hum": {
        const lp = voice.registerAuxNode(ctx.createBiquadFilter());
        lp.type = "lowpass";
        lp.frequency.value = 580;
        lp.connect(voice.voiceInput);

        for (const [freq, amp] of [
          [60, 0.34],
          [120, 0.28],
          [180, 0.16],
          [240, 0.08],
        ]) {
          const osc = voice.registerSourceNode(ctx.createOscillator());
          const g = voice.registerAuxNode(ctx.createGain());
          osc.type = "triangle";
          osc.frequency.value = freq;
          g.gain.value = amp;
          osc.connect(g);
          g.connect(lp);
          osc.start(now);
        }

        const corona = voice.registerSourceNode(ctx.createBufferSource());
        corona.buffer = engine.assets.getNoiseBuffer("white", 4.0);
        corona.loop = true;
        const hp = voice.registerAuxNode(ctx.createBiquadFilter());
        hp.type = "bandpass";
        hp.frequency.value = 4200;
        hp.Q.value = 2.0;
        const cg = voice.registerAuxNode(ctx.createGain());
        cg.gain.value = 0.025;
        corona.connect(hp);
        hp.connect(cg);
        cg.connect(voice.voiceInput);
        corona.start(now, Math.random() * 2.0);
        voice.fadeIn(0.35);

        voice.procCtrl = {
          update(loadRatio = 0.5) {
            if (voice.disposed || voice.isStopping) return;
            const t = ctx.currentTime;
            const load = Math.max(0.2, Math.min(1.3, loadRatio));
            lp.frequency.setTargetAtTime(420 + load * 420, t, 0.2);
            cg.gain.setTargetAtTime(0.015 + load * 0.035, t, 0.2);
          },
        };
        return true;
      }

      case "city_ambience": {
        const brown = voice.registerSourceNode(ctx.createBufferSource());
        brown.buffer = engine.assets.getNoiseBuffer("brown", 4.0);
        brown.loop = true;
        const lp = voice.registerAuxNode(ctx.createBiquadFilter());
        lp.type = "lowpass";
        lp.frequency.value = 280;
        const bg = voice.registerAuxNode(ctx.createGain());
        bg.gain.value = 0.38;

        const wind = voice.registerSourceNode(ctx.createBufferSource());
        wind.buffer = engine.assets.getNoiseBuffer("pink", 4.0);
        wind.loop = true;
        const bp = voice.registerAuxNode(ctx.createBiquadFilter());
        bp.type = "bandpass";
        bp.frequency.value = 420;
        bp.Q.value = 1.2;
        const lfo = voice.registerSourceNode(ctx.createOscillator());
        const lfoG = voice.registerAuxNode(ctx.createGain());
        lfo.frequency.value = 0.14;
        lfoG.gain.value = 140;
        const wg = voice.registerAuxNode(ctx.createGain());
        wg.gain.value = 0.14;

        brown.connect(lp);
        lp.connect(bg);
        bg.connect(voice.voiceInput);

        lfo.connect(lfoG);
        lfoG.connect(bp.frequency);
        wind.connect(bp);
        bp.connect(wg);
        wg.connect(voice.voiceInput);

        brown.start(now);
        wind.start(now);
        lfo.start(now);
        voice.fadeIn(1.2);

        voice.procCtrl = {
          update(
            urbanDensity = 0.7,
            nightFactor = 0.0,
            zoomFactor = 1.0,
          ) {
            if (voice.disposed || voice.isStopping) return;
            const t = ctx.currentTime;
            const rumble =
              (0.14 + urbanDensity * 0.26 * (1 - nightFactor * 0.5)) *
              zoomFactor;
            const air =
              0.08 + nightFactor * 0.09 + (1 - urbanDensity) * 0.08;
            bg.gain.setTargetAtTime(rumble, t, 0.4);
            lp.frequency.setTargetAtTime(
              190 + urbanDensity * 180,
              t,
              0.4,
            );
            wg.gain.setTargetAtTime(air, t, 0.4);
          },
        };
        return true;
      }

      case "impact_heavy":
      default: {
        const dur = 0.52;
        const sub = voice.registerSourceNode(ctx.createOscillator());
        const subG = voice.registerAuxNode(ctx.createGain());
        sub.type = "sine";
        sub.frequency.setValueAtTime(140, now);
        sub.frequency.exponentialRampToValueAtTime(34, now + 0.28);
        subG.gain.setValueAtTime(0.7, now);
        subG.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
        sub.connect(subG);
        subG.connect(voice.voiceInput);

        const burst = voice.registerSourceNode(ctx.createBufferSource());
        burst.buffer = engine.assets.getNoiseBuffer("brown", 1.0);
        const lp = voice.registerAuxNode(ctx.createBiquadFilter());
        lp.type = "lowpass";
        lp.frequency.setValueAtTime(2400, now);
        lp.frequency.exponentialRampToValueAtTime(280, now + 0.42);
        const burstG = voice.registerAuxNode(ctx.createGain());
        burstG.gain.setValueAtTime(0.6, now);
        burstG.gain.exponentialRampToValueAtTime(0.001, now + dur);

        burst.connect(lp);
        lp.connect(burstG);
        burstG.connect(voice.voiceInput);

        sub.start(now);
        burst.start(now);
        sub.stop(now + dur);
        burst.stop(now + dur);
        voice.fadeIn(0.005);
        return true;
      }
    }
  }
}

export class SpatialAudioSystem {
  constructor(engine) {
    this.engine = engine;
    this.listener = {
      x: 0,
      y: 0,
      z: 0,
      rightVec: { x: 1, y: 0 },
      fwdVec: { x: 0, y: -1 },
    };
  }

  update(state = {}) {
    const lx = state.listenerX ?? this.listener.x;
    const ly = state.listenerY ?? this.listener.y;
    const lz = state.listenerZ ?? 0;

    this.listener.x = lx;
    this.listener.y = ly;
    this.listener.z = lz;

    // Alinha os ouvidos com o ângulo real da câmera (PERSPECTIVE)
    if (typeof PERSPECTIVE !== "undefined") {
      this.listener.rightVec = PERSPECTIVE.screenDirToWorld(1, 0);
      this.listener.fwdVec = PERSPECTIVE.screenDirToWorld(0, -1);
    }

    const ctxListener = this.engine.ctx.listener;
    if (ctxListener && ctxListener.positionX) {
      const now = this.engine.ctx.currentTime;
      ctxListener.positionX.setTargetAtTime(lx, now, 0.03);
      ctxListener.positionY.setTargetAtTime(ly, now, 0.03);
      ctxListener.positionZ.setTargetAtTime(lz + 8, now, 0.03);
    }

    for (const voice of this.engine.activeVoices) {
      voice.updateSpatial(this.listener, state.worldConfig || null);
    }
  }
}

export class AudioEngine {
  constructor(logger = null) {
    this.logger = logger;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AudioCtx({ latencyHint: "interactive" });
    this.isUnlocked = this.ctx.state === "running";

    this._nextVoiceId = 1;
    this.activeVoices = new Set();
    this.saturationCurves = new Map();

    this.settings = {
      masterVolume: AUDIO_CONFIG.DEFAULT_MASTER_VOLUME,
      effectsIntensity: AUDIO_CONFIG.DEFAULT_EFFECTS_INTENSITY,
      reverbIntensity: AUDIO_CONFIG.DEFAULT_REVERB_INTENSITY,
      spatialEnabled: AUDIO_CONFIG.SPATIAL.enabled,
      spatialRefDistance: AUDIO_CONFIG.SPATIAL.refDistance,
      spatialMaxDistance: AUDIO_CONFIG.SPATIAL.maxDistance,
      spatialRolloff: AUDIO_CONFIG.SPATIAL.rolloffFactor,
    };

    this.assets = new AudioAssetManager(this.ctx, logger);
    this.irFactory = new ImpulseResponseFactory(this.ctx);
    this.occlusionProvider = null; // Hook futuro para paredes/edifícios/portas

    this.buildMasterAndAcousticBuses();
    this.buildCategoryChannels();

    this.spatial = new SpatialAudioSystem(this);
    this.currentEnvProfile = ACOUSTIC_ENVIRONMENTS.EXTERIOR_URBAN;
    this.setAcousticEnvironment("EXTERIOR_URBAN", true);
  }

  buildMasterAndAcousticBuses() {
    const ctx = this.ctx;

    this.masterInput = ctx.createGain();
    this.masterInput.gain.value = 1.0;

    this.worldDryBus = ctx.createGain();
    this.worldDryBus.gain.value = 1.0;

    // Reverb Dual A/B para crossfade suave entre ambientes sem cliques
    this.worldReverbInput = ctx.createGain();
    this.reverbPreDelay = ctx.createDelay(0.5);
    this.reverbPreDelay.delayTime.value = 0.025;
    this.reverbDampFilter = ctx.createBiquadFilter();
    this.reverbDampFilter.type = "lowpass";
    this.reverbDampFilter.frequency.value = 4000;

    this.convolverA = ctx.createConvolver();
    this.convolverB = ctx.createConvolver();
    this.reverbWetA = ctx.createGain();
    this.reverbWetB = ctx.createGain();
    this.reverbWetA.gain.value = 0.28;
    this.reverbWetB.gain.value = 0;
    this._activeReverbSlot = "A";

    this.worldReverbInput.connect(this.reverbPreDelay);
    this.reverbPreDelay.connect(this.reverbDampFilter);
    this.reverbDampFilter.connect(this.convolverA);
    this.reverbDampFilter.connect(this.convolverB);
    this.convolverA.connect(this.reverbWetA);
    this.convolverB.connect(this.reverbWetB);
    this.reverbWetA.connect(this.masterInput);
    this.reverbWetB.connect(this.masterInput);

    // Delay / Eco configurável por ambiente
    this.worldDelayInput = ctx.createGain();
    this.delayNode = ctx.createDelay(2.0);
    this.delayFeedback = ctx.createGain();
    this.delayDamp = ctx.createBiquadFilter();
    this.delayDamp.type = "lowpass";
    this.delayDamp.frequency.value = 2600;
    this.delayWetGain = ctx.createGain();

    this.worldDelayInput.connect(this.delayNode);
    this.delayNode.connect(this.delayDamp);
    this.delayDamp.connect(this.delayFeedback);
    this.delayFeedback.connect(this.delayNode);
    this.delayDamp.connect(this.delayWetGain);
    this.delayWetGain.connect(this.masterInput);

    this.worldDryBus.connect(this.masterInput);

    // Equalização Master + Compressor (segurança contra clipping)
    this.masterLow = ctx.createBiquadFilter();
    this.masterLow.type = "lowshelf";
    this.masterLow.frequency.value = 110;

    this.masterMid = ctx.createBiquadFilter();
    this.masterMid.type = "peaking";
    this.masterMid.frequency.value = 1200;

    this.masterHigh = ctx.createBiquadFilter();
    this.masterHigh.type = "highshelf";
    this.masterHigh.frequency.value = 7500;

    this.masterCompressor = ctx.createDynamicsCompressor();
    this.masterCompressor.threshold.value = -10;
    this.masterCompressor.knee.value = 14;
    this.masterCompressor.ratio.value = 4;
    this.masterCompressor.attack.value = 0.005;
    this.masterCompressor.release.value = 0.16;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.settings.masterVolume;

    this.masterInput.connect(this.masterLow);
    this.masterLow.connect(this.masterMid);
    this.masterMid.connect(this.masterHigh);
    this.masterHigh.connect(this.masterCompressor);
    this.masterCompressor.connect(this.masterGain);
    this.masterGain.connect(ctx.destination);
  }

  buildCategoryChannels() {
    this.channels = new Map();
    for (const cfg of Object.values(AUDIO_CONFIG.CATEGORIES)) {
      this.channels.set(cfg.id, new AudioChannel(this, cfg));
    }
  }

  async unlock() {
    if (this.ctx.state === "suspended") {
      try {
        await this.ctx.resume();
        this.isUnlocked = this.ctx.state === "running";
        if (this.isUnlocked && this.logger) {
          this.logger.log("INFO", "AudioContext desbloqueado e ativo.");
        }
      } catch (_) {}
    } else {
      this.isUnlocked = this.ctx.state === "running";
    }
    return this.isUnlocked;
  }

  getChannel(categoryId) {
    const key = String(categoryId || "UI").toUpperCase();
    return this.channels.get(key) || this.channels.get("UI");
  }

  getSaturationCurve(amount = 0) {
    const drive = Math.max(0, Math.min(1, amount));
    const qKey = Math.round(drive * 20);
    if (this.saturationCurves.has(qKey))
      return this.saturationCurves.get(qKey);

    const n = 256;
    const curve = new Float32Array(n);
    const k = 1 + drive * 18;
    const norm = Math.tanh(k);
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / (n - 1) - 1;
      curve[i] = drive === 0 ? x : Math.tanh(x * k) / norm;
    }
    this.saturationCurves.set(qKey, curve);
    return curve;
  }

  setMasterVolume(val, rampSec = 0.05) {
    this.settings.masterVolume = Math.max(0, Math.min(1.5, val));
    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
    this.masterGain.gain.linearRampToValueAtTime(
      this.settings.masterVolume,
      now + rampSec,
    );
  }

  setCategoryVolume(categoryId, val, rampSec = 0.05) {
    this.getChannel(categoryId).setVolume(val, rampSec);
  }

  setCategoryMuted(categoryId, muted, rampSec = 0.05) {
    this.getChannel(categoryId).setMuted(muted, rampSec);
  }

  setEffectsIntensity(val) {
    this.settings.effectsIntensity = Math.max(0, Math.min(2.0, val));
    for (const v of this.activeVoices) v.updateEffectSends();
    this.setAcousticEnvironment(this.currentEnvProfile.id, true);
  }

  setReverbIntensity(val) {
    this.settings.reverbIntensity = Math.max(0, Math.min(2.5, val));
    for (const v of this.activeVoices) v.updateEffectSends();
    this.setAcousticEnvironment(this.currentEnvProfile.id, true);
  }

  setSpatialConfig(partial = {}) {
    if (partial.enabled !== undefined) {
      this.settings.spatialEnabled = Boolean(partial.enabled);
    }
    if (partial.maxDistance !== undefined) {
      this.settings.spatialMaxDistance = Math.max(
        20,
        partial.maxDistance,
      );
    }
    if (partial.refDistance !== undefined) {
      this.settings.spatialRefDistance = Math.max(1, partial.refDistance);
    }
    if (partial.rolloff !== undefined) {
      this.settings.spatialRolloff = Math.max(0.1, partial.rolloff);
    }
  }

  setAcousticEnvironment(envId, immediate = false) {
    const profile =
      ACOUSTIC_ENVIRONMENTS[envId] ||
      ACOUSTIC_ENVIRONMENTS.EXTERIOR_URBAN;
    this.currentEnvProfile = profile;

    const now = this.ctx.currentTime;
    const ramp = immediate ? 0.04 : profile.transitionSec || 0.8;
    const fx = this.settings.effectsIntensity;
    const revScale = this.settings.reverbIntensity;
    const targetWet = Math.min(1.5, profile.reverbWet * fx * revScale);

    this.reverbPreDelay.delayTime.setTargetAtTime(
      profile.reverbPreDelay,
      now,
      0.05,
    );
    this.reverbDampFilter.frequency.setTargetAtTime(
      profile.dampingHz,
      now,
      0.08,
    );
    this.delayNode.delayTime.setTargetAtTime(
      profile.delayTime,
      now,
      0.08,
    );
    this.delayFeedback.gain.setTargetAtTime(
      profile.delayFeedback * Math.min(1, fx),
      now,
      0.08,
    );
    this.delayWetGain.gain.setTargetAtTime(
      profile.delayWet * fx,
      now,
      0.08,
    );

    const ir = this.irFactory.getImpulse(profile);
    if (this._activeReverbSlot === "A") {
      this.convolverB.buffer = ir;
      this.reverbWetA.gain.cancelScheduledValues(now);
      this.reverbWetB.gain.cancelScheduledValues(now);
      this.reverbWetA.gain.setValueAtTime(
        this.reverbWetA.gain.value,
        now,
      );
      this.reverbWetB.gain.setValueAtTime(
        this.reverbWetB.gain.value,
        now,
      );
      this.reverbWetA.gain.linearRampToValueAtTime(0, now + ramp);
      this.reverbWetB.gain.linearRampToValueAtTime(targetWet, now + ramp);
      this._activeReverbSlot = "B";
    } else {
      this.convolverA.buffer = ir;
      this.reverbWetA.gain.cancelScheduledValues(now);
      this.reverbWetB.gain.cancelScheduledValues(now);
      this.reverbWetA.gain.setValueAtTime(
        this.reverbWetA.gain.value,
        now,
      );
      this.reverbWetB.gain.setValueAtTime(
        this.reverbWetB.gain.value,
        now,
      );
      this.reverbWetB.gain.linearRampToValueAtTime(0, now + ramp);
      this.reverbWetA.gain.linearRampToValueAtTime(targetWet, now + ramp);
      this._activeReverbSlot = "A";
    }
  }

  _enforceGlobalVoiceLimit(incomingPriority = 50) {
    if (this.activeVoices.size < AUDIO_CONFIG.MAX_GLOBAL_VOICES) return;
    let candidate = null;
    let lowestScore = Infinity;
    for (const v of this.activeVoices) {
      if (v.isStopping) continue;
      const score =
        v.priority * 1000 - (this.ctx.currentTime - v.startTime);
      if (score < lowestScore) {
        lowestScore = score;
        candidate = v;
      }
    }
    if (candidate && candidate.priority <= incomingPriority) {
      candidate.stop(0.03);
    }
  }

  playBuffer(bufferOrKey, categoryId = "UI", opts = {}) {
    if (!this.isUnlocked) this.unlock();
    const buffer =
      typeof bufferOrKey === "string"
        ? this.assets.getBuffer(bufferOrKey)
        : bufferOrKey;
    if (!buffer) return null;

    const channel = this.getChannel(categoryId);
    const prio = opts.priority ?? 50;
    channel.enforceVoiceLimit(prio);
    this._enforceGlobalVoiceLimit(prio);

    const voice = new AudioVoice(this, channel, opts);
    channel.voices.add(voice);
    this.activeVoices.add(voice);

    const src = voice.registerSourceNode(this.ctx.createBufferSource());
    src.buffer = buffer;
    src.loop = Boolean(opts.loop);
    src.playbackRate.value = opts.playbackRate ?? 1.0;
    src.connect(voice.voiceInput);

    const now = this.ctx.currentTime;
    src.start(now, opts.offset || 0);
    voice.fadeIn(opts.fadeIn ?? 0.015);
    voice.updateSpatial(this.spatial.listener);
    return voice;
  }

  playProcedural(presetName, categoryId = "UI", opts = {}) {
    if (!this.isUnlocked) this.unlock();
    const channel = this.getChannel(categoryId);
    const prio = opts.priority ?? 50;
    channel.enforceVoiceLimit(prio);
    this._enforceGlobalVoiceLimit(prio);

    const voice = new AudioVoice(this, channel, opts);
    channel.voices.add(voice);
    this.activeVoices.add(voice);

    ProceduralSoundFactory.buildTestPreset(presetName, this, voice, opts);
    voice.updateSpatial(this.spatial.listener);
    return voice;
  }

  playTestSoundForCategory(categoryId, opts = {}) {
    const map = {
      UI: "ui_confirm",
      MUSIC: "music_pad",
      VOICE: "ui_confirm",
      AMBIENCE: "climate_wind",
      CLIMATE: "climate_wind",
      TRAFFIC: "traffic_horn",
      MACHINERY: "machinery_hum",
      FOOTSTEPS: "footstep_asphalt",
      INTERACTION: "ui_click",
      COMBAT: "impact_heavy",
    };
    const preset = map[categoryId] || "ui_confirm";
    return this.playProcedural(preset, categoryId, opts);
  }

  stopAll(fadeOutSec = 0.12) {
    for (const v of [...this.activeVoices]) {
      v.stop(fadeOutSec);
    }
  }

  update(dt, listenerState = {}) {
    if (!this.isUnlocked) return;
    this.spatial.update(listenerState);
  }
}

