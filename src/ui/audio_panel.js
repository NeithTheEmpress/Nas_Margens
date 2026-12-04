import { AUDIO_CONFIG } from "../core/world_defs.js";

export class AudioControlPanel {
  constructor(audioEngine, app) {
    this.audio = audioEngine;
    this.app = app;
    this.isOpen = false;

    this.modal = document.getElementById("audioModal");
    this.channelsList = document.getElementById("audioChannelsList");
    this.statsBadge = document.getElementById("audioStatsBadge");

    this.buildChannelRows();
    this.bindEvents();
  }

  buildChannelRows() {
    this.channelsList.innerHTML = "";
    for (const ch of this.audio.channels.values()) {
      const row = document.createElement("div");
      row.className =
        "bg-slate-900/75 border border-slate-800 rounded-xl p-2.5 space-y-1.5";
      const pct = Math.round(ch.volume * 100);
      row.innerHTML = `
        <div class="flex items-center justify-between gap-2">
          <span class="font-semibold text-slate-200 truncate">${ch.label}</span>
          <div class="flex items-center gap-1">
            <button data-test="${ch.id}" title="Tocar som de teste" class="px-2 py-0.5 rounded bg-slate-800 hover:bg-emerald-500/20 text-emerald-300 border border-slate-700 text-[10px]">
              ▶ Testar
            </button>
            <button data-mute="${ch.id}" class="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-semibold">
              ON
            </button>
          </div>
        </div>
        <div class="flex items-center gap-2">
          <input data-slider="${ch.id}" type="range" min="0" max="100" value="${pct}" class="w-full accent-amber-400" />
          <span data-val="${ch.id}" class="mono text-[10px] text-amber-300 w-9 text-right">${pct}%</span>
        </div>
      `;

      const slider = row.querySelector(`[data-slider="${ch.id}"]`);
      const valEl = row.querySelector(`[data-val="${ch.id}"]`);
      const muteBtn = row.querySelector(`[data-mute="${ch.id}"]`);
      const testBtn = row.querySelector(`[data-test="${ch.id}"]`);

      slider.addEventListener("input", () => {
        const v = parseInt(slider.value, 10) / 100;
        this.audio.setCategoryVolume(ch.id, v);
        valEl.textContent = `${slider.value}%`;
      });

      muteBtn.addEventListener("click", () => {
        const nextMuted = !ch.muted;
        this.audio.setCategoryMuted(ch.id, nextMuted);
        muteBtn.textContent = nextMuted ? "MUTE" : "ON";
        muteBtn.className = nextMuted
          ? "px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/30 text-[10px] font-semibold"
          : "px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-semibold";
      });

      testBtn.addEventListener("click", () => {
        this.audio.unlock();
        const px = this.app.player ? this.app.player.x : 0;
        const py = this.app.player ? this.app.player.y : 0;
        this.audio.playTestSoundForCategory(ch.id, {
          x: px + 8,
          y: py,
        });
      });

      this.channelsList.appendChild(row);
    }
  }

  bindEvents() {
    document
      .getElementById("openAudioBtn")
      .addEventListener("click", () => this.toggle());
    document
      .getElementById("closeAudioBtn")
      .addEventListener("click", () => this.close());

    const masterSlider = document.getElementById("audioMasterSlider");
    const fxSlider = document.getElementById("audioFxSlider");
    const revSlider = document.getElementById("audioReverbSlider");
    const distSlider = document.getElementById("audioDistSlider");
    const envSelect = document.getElementById("audioEnvSelect");
    const spatialBtn = document.getElementById("audioSpatialToggleBtn");

    masterSlider.addEventListener("input", () => {
      this.audio.setMasterVolume(parseInt(masterSlider.value, 10) / 100);
      document.getElementById("audioMasterVal").textContent =
        `${masterSlider.value}%`;
    });
    fxSlider.addEventListener("input", () => {
      this.audio.setEffectsIntensity(parseInt(fxSlider.value, 10) / 100);
      document.getElementById("audioFxVal").textContent =
        `${fxSlider.value}%`;
    });
    revSlider.addEventListener("input", () => {
      this.audio.setReverbIntensity(parseInt(revSlider.value, 10) / 100);
      document.getElementById("audioReverbVal").textContent =
        `${revSlider.value}%`;
    });
    distSlider.addEventListener("input", () => {
      const d = parseInt(distSlider.value, 10);
      this.audio.setSpatialConfig({ maxDistance: d });
      document.getElementById("audioDistVal").textContent = `${d}m`;
    });
    envSelect.addEventListener("change", () => {
      if (envSelect.value === "AUTO") {
        if (this.app.worldAudio) {
          this.app.worldAudio.manualEnvOverride = null;
        }
      } else {
        if (this.app.worldAudio) {
          this.app.worldAudio.manualEnvOverride = envSelect.value;
        }
        this.audio.setAcousticEnvironment(envSelect.value);
      }
    });
    spatialBtn.addEventListener("click", () => {
      const next = !this.audio.settings.spatialEnabled;
      this.audio.setSpatialConfig({ enabled: next });
      spatialBtn.textContent = `Espacial: ${next ? "ON" : "OFF"}`;
      spatialBtn.className = next
        ? "px-3 py-1 rounded-lg bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-semibold"
        : "px-3 py-1 rounded-lg bg-slate-800 text-slate-400 border border-slate-700 font-semibold";
    });

    // Teste espacial móvel (movendo fonte sonora da direita para a esquerda e afastando)
    document
      .getElementById("audioTestSpatialBtn")
      .addEventListener("click", () => {
        this.audio.unlock();
        const px = this.app.player.x;
        const py = this.app.player.y;
        const voice = this.audio.playProcedural(
          "machinery_hum",
          "MACHINERY",
          {
            x: px + 45,
            y: py,
            duration: 2.4,
          },
        );
        if (!voice) return;
        const t0 = performance.now();
        const anim = () => {
          if (voice.disposed) return;
          const u = Math.min(1, (performance.now() - t0) / 2300);
          voice.setWorldPosition(px + (1 - 2 * u) * 55, py + u * 45);
          if (u < 1) requestAnimationFrame(anim);
        };
        requestAnimationFrame(anim);
      });

    // Teste de oclusão (simula fonte atrás de uma parede fechada abrindo gradualmente)
    document
      .getElementById("audioTestOccludedBtn")
      .addEventListener("click", () => {
        this.audio.unlock();
        const voice = this.audio.playProcedural("music_pad", "AMBIENCE", {
          x: this.app.player.x + 12,
          y: this.app.player.y,
          occlusion: 0.92,
          duration: 3.4,
        });
        if (!voice) return;
        setTimeout(() => {
          if (!voice.disposed) voice.setOcclusion(0.0, 0.9);
        }, 1500);
      });
  }

  open() {
    this.isOpen = true;
    this.modal.classList.remove("hidden");
    this.updateStats();
  }

  close() {
    this.isOpen = false;
    this.modal.classList.add("hidden");
  }

  toggle() {
    if (this.isOpen) this.close();
    else this.open();
  }

  updateStats() {
    if (!this.isOpen) return;
    const srK = (this.audio.ctx.sampleRate / 1000).toFixed(1);
    this.statsBadge.textContent = `Vozes: ${this.audio.activeVoices.size}/${AUDIO_CONFIG.MAX_GLOBAL_VOICES} • ${srK}kHz`;
  }
}
