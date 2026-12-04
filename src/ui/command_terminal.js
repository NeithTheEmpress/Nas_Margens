import { ROAD_IDENTITY, AUDIO_CONFIG, ACOUSTIC_ENVIRONMENTS } from "../core/world_defs.js";

export class CommandTerminal {
  constructor(app, logger) {
    this.app = app;
    this.logger = logger;
    this.isOpen = false;
    this.history = [];
    this.historyIndex = -1;
    this.selectedSuggestionIndex = 0;
    this.currentSuggestions = [];

    this.modal = document.getElementById("terminalModal");
    this.outputEl = document.getElementById("terminalOutput");
    this.inputEl = document.getElementById("terminalInput");
    this.suggestionsEl = document.getElementById("terminalSuggestions");

    this.commands = [
      {
        name: "/help",
        syntax: "/help [comando]",
        desc: "Lista todos os comandos disponíveis ou exibe ajuda detalhada de um comando.",
        argsHint: [
          "help",
          "debug",
          "tp",
          "seed",
          "zoom",
          "speed",
          "traffic",
          "spawn",
          "clearvehicles",
          "inspect",
          "radar",
          "console",
          "clear",
          "ave1",
          "circuit",
          "bike1",
          "bike2",
          "bike3",
          "bike4",
          "terminal",
        ],
        exec: (args) => this.cmdHelp(args),
      },
      {
        name: "/debug",
        syntax: "/debug [all|network|vehicles|chunks|idm|labels|off]",
        desc: "Alterna o modo completo de depuração visual ou camadas específicas ocultas.",
        argsHint: [
          "all",
          "network",
          "vehicles",
          "chunks",
          "idm",
          "labels",
          "off",
        ],
        exec: (args) => this.cmdDebug(args),
      },
      {
        name: "/time",
        syntax:
          "/time [info | set <ano> <mes> <dia> [hora] [min] | add <horas>h]",
        desc: "Consulta ou altera a data/hora do mundo e verifica datas comemorativas.",
        argsHint: [
          "info",
          "set 2031 6 28 12 0",
          "set 2031 7 1 0 0",
          "add 12h",
        ],
        exec: (args) => this.cmdTime(args),
      },
      {
        name: "/env",
        syntax: "/env [info|day|sunset|night|dawn|auto]",
        desc: "Consulta ou força o período do dia (ciclo dia/noite) para testar iluminação.",
        argsHint: ["info", "day", "sunset", "night", "dawn", "auto"],
        exec: (args) => this.cmdEnv(args),
      },
      {
        name: "/player",
        syntax: "/player [pin|physics|toggle]",
        desc: "Alterna o jogador entre Modo Pino (sem física) e Modo Física (aparência corporal ativa).",
        argsHint: ["pin", "physics", "toggle"],
        exec: (args) => {
          const opt = (args[0] || "toggle").toLowerCase();
          if (opt === "pin") this.app.setPlayerPhysicsMode(false);
          else if (opt === "physics") this.app.setPlayerPhysicsMode(true);
          else
            this.app.setPlayerPhysicsMode(
              !this.app.player.physicsEnabled,
            );
        },
      },
      {
        name: "/repairall",
        syntax: "/repairall",
        desc: "Repara 100% da integridade e danos visuais de todos os veículos ativos.",
        argsHint: [],
        exec: () => {
          let count = 0;
          for (const v of this.app.trafficAI.vehicles) {
            if (v.integrity < 100 || v.isCrashed) {
              v.repair();
              count++;
            }
          }
          this.print(`${count} veículos reparados.`, "text-emerald-300");
        },
      },
      {
        name: "/tp",
        syntax:
          "/tp <x_m> <y_m> | <center|secondary|tertiary|uturn|exp1..4|border>",
        desc: "Teletransporta o jogador para coordenadas em metros ou pontos da rede viária.",
        argsHint: [
          "center",
          "secondary",
          "tertiary",
          "uturn",
          "exp1",
          "exp2",
          "exp3",
          "exp4",
          "border",
        ],
        exec: (args) => this.cmdTp(args),
      },
      {
        name: "/seed",
        syntax: "/seed [nova_seed]",
        desc: "Exibe a seed atual ou regenera o mundo procedural com uma nova seed.",
        argsHint: ["DOWNTOWN-2031", "RODOVIA-54", "EIXO-NORTE"],
        exec: (args) => this.cmdSeed(args),
      },
      {
        name: "/zoom",
        syntax: "/zoom <porcentagem_ou_fator>",
        desc: "Ajusta o zoom da câmera (ex: /zoom 100 para 1m=100px, /zoom 0.2 para ver a cidade).",
        argsHint: ["100", "50", "25", "10", "0.2", "150"],
        exec: (args) => this.cmdZoom(args),
      },
      {
        name: "/speed",
        syntax: "/speed <multiplicador>",
        desc: "Altera a escala de tempo da simulação (0 = pausar, 1 = normal, até 10x).",
        argsHint: ["1", "0", "2", "5", "10"],
        exec: (args) => this.cmdSpeed(args),
      },
      {
        name: "/power",
        syntax: "/power [status | off <SE-01> | on <SE-01> | tp <SE-01>]",
        desc: "Inspeciona, desliga/liga subestações ou teleporta até uma subestação.",
        argsHint: ["status", "off SE-01", "on SE-01", "tp SE-01"],
        exec: (args) => {
          const pg = this.app.worldConfig.powerGrid;
          if (!pg) return;
          const subCmd = (args[0] || "status").toLowerCase();
          if (subCmd === "status") {
            const online = pg.substations.filter((s) => s.online).length;
            const offBairros = [...pg.bairroStates.values()].filter(
              (b) => !b.energized,
            ).length;
            this.print(
              `Subestações: ${online}/${pg.substations.length} ON | Bairros sem energia: ${offBairros}`,
              "text-amber-300",
            );
            return;
          }
          if (subCmd === "tp" && args[1]) {
            const found = pg.substations.find(
              (s) => s.id.toLowerCase() === args[1].toLowerCase(),
            );
            if (!found)
              return this.print(
                "Subestação não encontrada.",
                "text-rose-400",
              );
            this.app.teleportPlayer(
              found.x,
              found.y - (found.dMax - found.dMin) * 0.5 - 6,
            );
            this.print(
              `Teleportado para ${found.id} (alimenta ${found.fedBairros.length} bairros).`,
              "text-emerald-300",
            );
            return;
          }
          if ((subCmd === "off" || subCmd === "on") && args[1]) {
            const sub = pg.setSubstationOnline(args[1], subCmd === "on");
            if (!sub)
              return this.print(
                "Subestação não encontrada.",
                "text-rose-400",
              );
            this.print(
              `${sub.id} agora está ${sub.online ? "LIGADA" : "DESLIGADA (Blecaute local!)"}.`,
              "text-amber-300",
            );
          }
        },
      },
      {
        name: "/signal",
        syntax: "/signal [status | tp]",
        desc: "Mostra o total de semáforos neurais ou teleporta ao cruzamento semaforizado mais próximo.",
        argsHint: ["status", "tp"],
        exec: (args) => {
          const sm = this.app.signalManager;
          if (!sm || sm.controllers.length === 0) {
            this.print("Nenhum semáforo nesta seed.", "text-rose-400");
            return;
          }
          const sub = (args[0] || "status").toLowerCase();
          if (sub === "tp") {
            const px = this.app.player.x;
            const py = this.app.player.y;
            let best = sm.controllers[0];
            let bestD = Infinity;
            for (const c of sm.controllers) {
              const d = Math.hypot(c.node.x - px, c.node.y - py);
              if (d < bestD) {
                bestD = d;
                best = c;
              }
            }
            this.app.teleportPlayer(best.node.x - 18, best.node.y - 18);
            this.print(
              `Teleportado para semáforo ${best.node.id} (${best.node.kind}) • Fase atual: Eixo ${best.activePhase === 0 ? "Horizontal" : "Vertical"} (${best.signalColor}).`,
              "text-emerald-300",
            );
            return;
          }
          this.print(
            `Semáforos neurais ativos: ${sm.controllers.length} cruzamentos (100% autônomos da rede elétrica).`,
            "text-cyan-300",
          );
        },
      },
      {
        name: "/traffic",
        syntax: "/traffic <quantidade>",
        desc: "Define o limite máximo de veículos IA ativos na malha viária (0 a 120).",
        argsHint: ["36", "0", "15", "60", "100"],
        exec: (args) => this.cmdTraffic(args),
      },
      {
        name: "/spawn",
        syntax: "/spawn [carro|caminhao|esportivo]",
        desc: "Gera um novo veículo IA na via mais próxima à posição atual do jogador.",
        argsHint: [
          "carro",
          "caminhao",
          "esportivo",
          "onibus",
          "pickup",
          "van",
          "taxi",
          "policia",
          "emergencia",
          "moto",
        ],
        exec: (args) => this.cmdSpawn(args),
      },
      {
        name: "/clearvehicles",
        syntax: "/clearvehicles",
        desc: "Remove imediatamente todos os veículos da malha viária.",
        argsHint: [],
        exec: () => this.cmdClearVehicles(),
      },
      {
        name: "/inspect",
        syntax: "/inspect <id_veiculo|off>",
        desc: "Foca a câmera e exibe telemetria ao vivo de um veículo pelo ID.",
        argsHint: ["off"],
        exec: (args) => this.cmdInspect(args),
      },
      {
        name: "/radar",
        syntax: "/radar [on|off]",
        desc: "Exibe ou oculta o minimapa radar viário.",
        argsHint: ["on", "off"],
        exec: (args) => this.cmdRadar(args),
      },
      {
        name: "/console",
        syntax: "/console",
        desc: "Abre o Console de Logs & Diagnóstico em tempo real (atalho Shift+T).",
        argsHint: [],
        exec: () => {
          this.app.console.open();
          this.print("Console de logs.", "text-sky-300");
        },
      },
      {
        name: "/audio",
        syntax:
          "/audio [status | panel | test <preset> [cat] | env <perfil> | vol <cat|master> <0..100> | mute <cat>]",
        desc: "Controla e testa o Motor de Áudio Espacial e categorias em tempo real.",
        argsHint: [
          "status",
          "panel",
          "test traffic_horn TRAFFIC",
          "test climate_wind CLIMATE",
          "test music_pad MUSIC",
          "env EXTERIOR_URBAN",
          "env INTERIOR_LARGE",
          "env TUNNEL_UNDERPASS",
          "vol master 80",
          "mute TRAFFIC",
        ],
        exec: (args) => {
          const audio = this.app.audio;
          if (!audio) return;
          audio.unlock();
          const sub = (args[0] || "status").toLowerCase();

          if (sub === "panel") {
            this.app.audioPanel.toggle();
            this.print("Painel de áudio alternado.", "text-amber-300");
            return;
          }

          if (sub === "status") {
            this.print(
              `AudioContext: ${audio.ctx.state} | Vozes: ${audio.activeVoices.size}/${AUDIO_CONFIG.MAX_GLOBAL_VOICES} | Ambiente: ${audio.currentEnvProfile.label} | Master: ${Math.round(audio.settings.masterVolume * 100)}%`,
              "text-amber-300",
            );
            return;
          }

          if (sub === "test") {
            const preset = args[1] || "ui_confirm";
            const cat = (args[2] || "UI").toUpperCase();
            const v = audio.playProcedural(preset, cat, {
              x: this.app.player.x + 15,
              y: this.app.player.y,
            });
            this.print(
              `Tocando preset "${preset}" no canal ${cat} (Voice #${v ? v.id : "?"}).`,
              "text-emerald-300",
            );
            return;
          }

          if (sub === "env" && args[1]) {
            const envKey = args[1].toUpperCase();
            if (envKey === "AUTO") {
              if (this.app.worldAudio)
                this.app.worldAudio.manualEnvOverride = null;
              const sel = document.getElementById("audioEnvSelect");
              if (sel) sel.value = "AUTO";
              this.print(
                "Perfil acústico voltou ao modo Automático.",
                "text-emerald-300",
              );
              return;
            }
            if (!ACOUSTIC_ENVIRONMENTS[envKey]) {
              this.print(
                `Perfis válidos: AUTO, ${Object.keys(ACOUSTIC_ENVIRONMENTS).join(", ")}`,
                "text-rose-400",
              );
              return;
            }
            if (this.app.worldAudio)
              this.app.worldAudio.manualEnvOverride = envKey;
            audio.setAcousticEnvironment(envKey);
            const sel = document.getElementById("audioEnvSelect");
            if (sel) sel.value = envKey;
            this.print(
              `Perfil acústico alterado para ${ACOUSTIC_ENVIRONMENTS[envKey].label}.`,
              "text-purple-300",
            );
            return;
          }

          if (sub === "vol" && args[1] && args[2] !== undefined) {
            const target = args[1].toUpperCase();
            const pct = Math.max(0, Math.min(150, parseFloat(args[2])));
            if (!Number.isFinite(pct)) return;
            if (target === "MASTER") {
              audio.setMasterVolume(pct / 100);
              this.print(`Master: ${pct}%`, "text-emerald-300");
            } else {
              audio.setCategoryVolume(target, pct / 100);
              this.print(`Canal ${target}: ${pct}%`, "text-emerald-300");
            }
            return;
          }

          if (sub === "mute" && args[1]) {
            const cat = args[1].toUpperCase();
            const ch = audio.getChannel(cat);
            audio.setCategoryMuted(cat, !ch.muted);
            this.print(
              `Canal ${cat}: ${ch.muted ? "MUTADO" : "ATIVO"}`,
              "text-amber-300",
            );
            return;
          }

          this.print(
            "Uso: /audio [status | panel | test <preset> [cat] | env <perfil> | vol <cat|master> <0..100> | mute <cat>]",
            "text-rose-400",
          );
        },
      },
      {
        name: "/clear",
        syntax: "/clear",
        desc: "Limpa o histórico visual de mensagens do terminal.",
        argsHint: [],
        exec: () => {
          this.outputEl.innerHTML = "";
        },
      },
    ];

    this.bindUI();
    this.print(
      "Terminal. Digite /help para ver os comandos disponíveis.",
      "text-emerald-300",
    );
  }

  bindUI() {
    document
      .getElementById("openTerminalBtn")
      .addEventListener("click", () => this.open());
    document
      .getElementById("closeTerminalBtn")
      .addEventListener("click", () => this.close());
    document
      .getElementById("terminalRunBtn")
      .addEventListener("click", () => this.submitInput());

    this.inputEl.addEventListener("input", () => {
      this.updateSuggestions();
    });

    this.inputEl.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        this.close();
        return;
      }

      if (e.key === "Tab") {
        e.preventDefault();
        this.applyAutocomplete();
        return;
      }

      if (e.key === "ArrowUp") {
        e.preventDefault();
        if (
          !this.suggestionsEl.classList.contains("hidden") &&
          this.currentSuggestions.length > 0
        ) {
          this.selectedSuggestionIndex =
            (this.selectedSuggestionIndex -
              1 +
              this.currentSuggestions.length) %
            this.currentSuggestions.length;
          this.renderSuggestions();
        } else if (this.history.length > 0) {
          this.historyIndex = Math.max(0, this.historyIndex - 1);
          this.inputEl.value = this.history[this.historyIndex];
          this.updateSuggestions();
        }
        return;
      }

      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (
          !this.suggestionsEl.classList.contains("hidden") &&
          this.currentSuggestions.length > 0
        ) {
          this.selectedSuggestionIndex =
            (this.selectedSuggestionIndex + 1) %
            this.currentSuggestions.length;
          this.renderSuggestions();
        } else if (this.history.length > 0) {
          if (this.historyIndex < this.history.length - 1) {
            this.historyIndex++;
            this.inputEl.value = this.history[this.historyIndex];
          } else {
            this.historyIndex = this.history.length;
            this.inputEl.value = "";
          }
          this.updateSuggestions();
        }
        return;
      }

      if (e.key === "Enter") {
        e.preventDefault();
        this.submitInput();
      }
    });
  }

  open() {
    this.isOpen = true;
    this.app.player.keys.clear();
    this.modal.classList.remove("hidden");
    this.inputEl.focus();
    this.updateSuggestions();
  }

  close() {
    this.isOpen = false;
    this.suggestionsEl.classList.add("hidden");
    this.inputEl.blur();
    this.modal.classList.add("hidden");
  }

  print(msg, colorClass = "text-slate-200") {
    const line = document.createElement("div");
    line.className = `leading-relaxed ${colorClass}`;
    line.textContent = msg;
    this.outputEl.appendChild(line);
    this.outputEl.scrollTop = this.outputEl.scrollHeight;
  }

  updateSuggestions() {
    const raw = this.inputEl.value;
    const trimmedLeft = raw.trimStart();

    if (!trimmedLeft.startsWith("/")) {
      this.suggestionsEl.classList.add("hidden");
      this.currentSuggestions = [];
      return;
    }

    const parts = trimmedLeft.split(/\s+/);
    const cmdToken = parts[0].toLowerCase();

    if (parts.length === 1) {
      this.currentSuggestions = this.commands
        .filter((c) => c.name.startsWith(cmdToken))
        .map((c) => ({
          insertText: c.name + " ",
          title: c.syntax,
          subtitle: c.desc,
        }));
    } else {
      const matchedCmd = this.commands.find((c) => c.name === cmdToken);
      const argPrefix = parts[1].toLowerCase();
      if (matchedCmd && matchedCmd.argsHint.length > 0) {
        this.currentSuggestions = matchedCmd.argsHint
          .filter((a) => a.toLowerCase().startsWith(argPrefix))
          .map((a) => ({
            insertText: `${matchedCmd.name} ${a}`,
            title: `${matchedCmd.name} ${a}`,
            subtitle: matchedCmd.desc,
          }));
      } else if (matchedCmd) {
        this.currentSuggestions = [
          {
            insertText: raw,
            title: matchedCmd.syntax,
            subtitle: matchedCmd.desc,
          },
        ];
      } else {
        this.currentSuggestions = [];
      }
    }

    this.selectedSuggestionIndex = 0;
    this.renderSuggestions();
  }

  renderSuggestions() {
    if (this.currentSuggestions.length === 0) {
      this.suggestionsEl.classList.add("hidden");
      return;
    }

    this.suggestionsEl.classList.remove("hidden");
    this.suggestionsEl.innerHTML = "";

    this.currentSuggestions.forEach((sug, idx) => {
      const item = document.createElement("div");
      const active = idx === this.selectedSuggestionIndex;
      item.className = `px-3 py-1.5 cursor-pointer flex items-center justify-between gap-3 text-xs transition ${
        active
          ? "bg-emerald-500/20 text-emerald-200"
          : "hover:bg-slate-800/80 text-slate-300"
      }`;
      item.innerHTML = `
          <span class="mono font-semibold text-emerald-300 shrink-0">${sug.title}</span>
          <span class="text-[11px] text-slate-400 truncate">${sug.subtitle}</span>
      `;
      item.addEventListener("mousedown", (e) => {
        e.preventDefault();
        this.inputEl.value = sug.insertText;
        this.inputEl.focus();
        this.updateSuggestions();
      });
      this.suggestionsEl.appendChild(item);
    });
  }

  applyAutocomplete() {
    if (this.currentSuggestions.length === 0) return;
    const chosen = this.currentSuggestions[this.selectedSuggestionIndex];
    this.inputEl.value = chosen.insertText;
    this.updateSuggestions();
  }

  submitInput() {
    const raw = this.inputEl.value.trim();
    if (!raw) return;

    this.history.push(raw);
    this.historyIndex = this.history.length;
    this.inputEl.value = "";
    this.suggestionsEl.classList.add("hidden");

    this.print(`> ${raw}`, "text-emerald-400 font-semibold");
    this.logger.log("CMD", `Comando executado: ${raw}`);

    if (!raw.startsWith("/")) {
      this.print(
        'Erro: Comandos devem começar com "/". Digite /help para ajuda.',
        "text-rose-400",
      );
      return;
    }

    const tokens = raw.split(/\s+/);
    const cmdName = tokens[0].toLowerCase();
    const args = tokens.slice(1);

    const cmd = this.commands.find((c) => c.name === cmdName);
    if (!cmd) {
      this.print(
        `Comando desconhecido "${cmdName}". Digite /help para ver a lista.`,
        "text-rose-400",
      );
      return;
    }

    try {
      cmd.exec(args);
    } catch (err) {
      this.print(
        `Falha ao executar ${cmdName}: ${err.message}`,
        "text-rose-400",
      );
      this.logger.log(
        "WARN",
        `Erro no comando ${cmdName}: ${err.message}`,
      );
    }
  }

  cmdHelp(args) {
    if (args.length > 0) {
      const target = args[0].startsWith("/")
        ? args[0].toLowerCase()
        : `/${args[0].toLowerCase()}`;
      const found = this.commands.find((c) => c.name === target);
      if (!found) {
        this.print(
          `Comando "${target}" não encontrado.`,
          "text-rose-400",
        );
        return;
      }
      this.print(`Sintaxe: ${found.syntax}`, "text-cyan-300");
      this.print(`Descrição: ${found.desc}`, "text-slate-300");
      return;
    }

    this.print("=== COMANDOS DISPONÍVEIS ===", "text-cyan-300 font-bold");
    for (const c of this.commands) {
      this.print(`${c.syntax} — ${c.desc}`, "text-slate-300");
    }
  }

  cmdDebug(args) {
    const mode = (args[0] || "").toLowerCase();
    const layers = this.app.renderer.debugLayers;

    if (!mode) {
      this.app.toggleDebugMode();
      this.print(
        `Modo completo de depuração: ${layers.enabled ? "ATIVADO" : "DESATIVADO"}`,
        "text-purple-300",
      );
      return;
    }

    if (mode === "off") {
      this.app.setDebugEnabled(false);
      this.print("Depuração visual desativada.", "text-slate-300");
      return;
    }

    if (mode === "all") {
      layers.network = true;
      layers.chunks = true;
      layers.vehicles = true;
      layers.idm = true;
      layers.labels = true;
      this.app.setDebugEnabled(true);
      this.print(
        "Todas as camadas de depuração (network, chunks, vehicles, idm, labels) ATIVADAS.",
        "text-purple-300",
      );
      return;
    }

    if (Object.prototype.hasOwnProperty.call(layers, mode)) {
      layers[mode] = !layers[mode];
      if (layers[mode] && !layers.enabled) this.app.setDebugEnabled(true);
      this.print(
        `Camada debug "${mode}": ${layers[mode] ? "ON" : "OFF"}`,
        "text-purple-300",
      );
      return;
    }

    this.print(
      "Opção inválida. Use: /debug [all|network|vehicles|chunks|idm|labels|off]",
      "text-rose-400",
    );
  }

  cmdTime(args) {
    const ts = this.app.timeSystem;
    if (!ts) return;

    const sub = (args[0] || "info").toLowerCase();

    if (sub === "info") {
      const snap = ts.getSnapshot();
      const events = ts.getActiveEvents();
      this.print(
        `Data/Hora: ${snap.dayOfWeekName}, ${snap.formattedDate} ${snap.formattedTimeFull} (Ano ${snap.isLeapYear ? "Bissexto" : "Comum"})`,
        "text-amber-300",
      );
      this.print(
        `Dia inicial da seed "${ts.seedString}": ${String(ts.startDay).padStart(2, "0")}/06/2031 • Escala: 1h real = 12h no jogo`,
        "text-slate-300",
      );
      if (events.length === 0) {
        this.print(
          "Datas comemorativas ativas: Nenhuma",
          "text-slate-400",
        );
      } else {
        for (const ev of events) {
          const pct = (ev.progress * 100).toFixed(1);
          const subTxt = ev.subEvent
            ? ` • Destaque: ${ev.subEvent.name}`
            : "";
          this.print(
            `Ativa: ${ev.name} (${pct}%)${subTxt}`,
            "text-pink-300",
          );
        }
      }
      return;
    }

    if (sub === "set") {
      const year = parseInt(args[1], 10);
      const month = parseInt(args[2], 10);
      const day = parseInt(args[3], 10);
      const hour = args[4] !== undefined ? parseInt(args[4], 10) : 8;
      const minute = args[5] !== undefined ? parseInt(args[5], 10) : 0;

      if (
        !Number.isFinite(year) ||
        !Number.isFinite(month) ||
        !Number.isFinite(day) ||
        month < 1 ||
        month > 12 ||
        day < 1 ||
        day > 31
      ) {
        this.print(
          "Uso: /time set <ano> <mes> <dia> [hora] [min]",
          "text-rose-400",
        );
        return;
      }

      ts.setDateTime(year, month, day, hour, minute, 0, {
        console: this.logger,
        worldConfig: this.app.worldConfig,
      });
      this.app.updateHUD();
      const snap = ts.getSnapshot();
      this.print(
        `Tempo ajustado para: ${snap.formattedFull}`,
        "text-emerald-300",
      );
      return;
    }

    if (sub === "add") {
      const raw = (args[1] || "").toLowerCase();
      const hours = parseFloat(raw.replace("h", ""));
      if (!Number.isFinite(hours)) {
        this.print(
          "Uso: /time add <horas>h (ex: /time add 12h)",
          "text-rose-400",
        );
        return;
      }
      ts.advanceGameSeconds(hours * 3600, {
        console: this.logger,
        worldConfig: this.app.worldConfig,
      });
      this.app.updateHUD();
      const snap = ts.getSnapshot();
      this.print(
        `Avançado +${hours}h -> ${snap.formattedFull}`,
        "text-emerald-300",
      );
      return;
    }

    this.print(
      "Subcomando inválido. Use: /time [info | set <ano> <mes> <dia> [hora] [min] | add <horas>h]",
      "text-rose-400",
    );
  }

  cmdEnv(args) {
    const env = this.app.environment;
    if (!env) return;
    const sub = (args[0] || "info").toLowerCase();

    if (sub === "info") {
      const mode =
        env.manualOverride === null
          ? "Automático (WorldTimeSystem)"
          : `Manual (${env.manualOverride.toFixed(1)}h)`;
      this.print(
        `${env.phaseIcon} Fase: ${env.phaseLabel} | Escuridão: ${(env.ambientAlpha * 100).toFixed(0)}% | Luzes: ${env.lightCount} | Faces: ${env.faceCount} | Modo: ${mode}`,
        "text-amber-300",
      );
      return;
    }

    if (sub === "auto") {
      env.setManualTime(null);
      env.update(this.app.timeSystem);
      this.print(
        "Environment sincronizado novamente com o WorldTimeSystem.",
        "text-emerald-300",
      );
      return;
    }

    const presets = { day: 12.0, sunset: 18.0, night: 22.5, dawn: 5.8 };
    if (Object.prototype.hasOwnProperty.call(presets, sub)) {
      env.setManualTime(presets[sub]);
      env.update(this.app.timeSystem);
      this.print(
        `Environment ajustado para ${env.phaseIcon} ${env.phaseLabel} (${presets[sub]}h). Use "/env auto" para voltar ao relógio.`,
        "text-amber-300",
      );
      return;
    }

    this.print(
      "Uso: /env [info|day|sunset|night|dawn|auto]",
      "text-rose-400",
    );
  }

  cmdTp(args) {
    if (args.length === 0) {
      this.print(
        "Uso: /tp <x_m> <y_m> ou /tp <center|secondary|tertiary|uturn|exp1..4|border>",
        "text-rose-400",
      );
      return;
    }

    const preset = args[0].toLowerCase();
    const cfg = this.app.worldConfig;
    const nav = this.app.navNetwork;

    if (preset === "center") {
      this.app.teleportPlayer(0, -18);
      this.print(
        "Teletransportado para o centro da Rodovia Principal (0m, -18m).",
        "text-emerald-300",
      );
      return;
    }

    if (preset === "terminal") {
      if (!cfg.busTerminal) {
        this.print(
          "Terminal rodoviário não foi gerado nesta seed.",
          "text-amber-300",
        );
        return;
      }
      const pt = nav.toWorld(cfg.busTerminal.s, cfg.busTerminal.d);
      this.app.teleportPlayer(pt.x, pt.y);
      this.print(
        `Teletransportado para o Terminal Rodoviário Central (${Math.round(pt.x)}m, ${Math.round(pt.y)}m).`,
        "text-amber-300",
      );
      return;
    }

    if (preset === "secondary") {
      if (!cfg.secondary) {
        this.print(
          "Esta seed não possui Rodovia Secundária.",
          "text-amber-300",
        );
        return;
      }
      const pt = nav.toWorld(
        cfg.secondary.mainPos,
        cfg.secondary.dir * 25,
      );
      this.app.teleportPlayer(pt.x, pt.y);
      this.print(
        `Teletransportado para o cruzamento da Secundária (${Math.round(pt.x)}m, ${Math.round(pt.y)}m).`,
        "text-sky-300",
      );
      return;
    }

    if (preset === "tertiary") {
      if (!cfg.tertiary) {
        this.print(
          "Esta seed não possui Rodovia Terciária.",
          "text-amber-300",
        );
        return;
      }
      const pt = nav.toWorld(cfg.tertiary.mainPos, cfg.tertiary.dir * 25);
      this.app.teleportPlayer(pt.x, pt.y);
      this.print(
        `Teletransportado para o cruzamento da Terciária (${Math.round(pt.x)}m, ${Math.round(pt.y)}m).`,
        "text-amber-300",
      );
      return;
    }

    if (preset === "uturn") {
      const local = nav.toLocal(this.app.player.x, this.app.player.y);
      const uTurns = cfg.getUTurnsInRange(local.s - 3000, local.s + 3000);
      if (uTurns.length === 0) {
        this.print(
          "Nenhum retorno encontrado nas proximidades.",
          "text-amber-300",
        );
        return;
      }
      uTurns.sort(
        (a, b) => Math.abs(a.pos - local.s) - Math.abs(b.pos - local.s),
      );
      const pt = nav.toWorld(uTurns[0].pos, 0);
      this.app.teleportPlayer(pt.x, pt.y);
      this.print(
        `Teletransportado para retorno #${uTurns[0].index} (${Math.round(pt.x)}m, ${Math.round(pt.y)}m).`,
        "text-purple-300",
      );
      return;
    }

    if (preset.startsWith("exp")) {
      const idx =
        Math.max(1, parseInt(preset.replace("exp", ""), 10) || 1) - 1;
      const exp = cfg.expressways[idx];
      if (!exp) {
        this.print(
          `Via Expressa ${idx + 1} não existe nesta seed (Total: ${cfg.expressways.length}).`,
          "text-amber-300",
        );
        return;
      }
      const midPt = exp.waypoints[Math.floor(exp.waypoints.length / 2)];
      const wPt = nav.toWorld(midPt.s, midPt.d);
      this.app.teleportPlayer(wPt.x, wPt.y);
      this.print(
        `Teletransportado para ${exp.label} (${Math.round(wPt.x)}m, ${Math.round(wPt.y)}m).`,
        ROAD_IDENTITY.EXPRESSWAY.uiClass,
      );
      return;
    }

    if (preset.startsWith("ave") || preset === "circuit") {
      const pool =
        preset === "circuit"
          ? cfg.avenues.filter((a) => a.role === "DISTRICT_CIRCUIT")
          : cfg.avenues;
      const idx =
        preset === "circuit"
          ? 0
          : Math.max(1, parseInt(preset.replace("ave", ""), 10) || 1) - 1;
      const ave = pool[idx];
      if (!ave) {
        this.print(
          `Avenida não encontrada nesta seed (Total: ${cfg.avenues.length}).`,
          "text-amber-300",
        );
        return;
      }
      const midS = (ave.waypoints[0].s + ave.waypoints[1].s) * 0.5;
      const midD = (ave.waypoints[0].d + ave.waypoints[1].d) * 0.5;
      const wPt = nav.toWorld(midS, midD);
      this.app.teleportPlayer(wPt.x, wPt.y);
      this.print(
        `Teletransportado para ${ave.label} (${ave.cfg.label} • ${ave.role}).`,
        ROAD_IDENTITY.AVENUE.uiClass,
      );
      return;
    }

    if (preset.startsWith("bike")) {
      const idx =
        Math.max(1, parseInt(preset.replace("bike", ""), 10) || 1) - 1;
      const circ = cfg.bikeCircuits[idx];
      if (!circ || circ.segs.length === 0) {
        this.print(
          `Circuito cicloviário ${idx + 1} não encontrado.`,
          "text-amber-300",
        );
        return;
      }
      const seg = circ.segs[0];
      this.app.teleportPlayer(
        (seg.nodeA.x + seg.nodeB.x) * 0.5,
        (seg.nodeA.y + seg.nodeB.y) * 0.5,
      );
      this.print(
        `Teletransportado para o Circuito Cicloviário ${idx + 1}.`,
        ROAD_IDENTITY.BIKEWAY.uiClass,
      );
      return;
    }

    if (preset === "border") {
      const p = cfg.cityPolygon[0];
      this.app.teleportPlayer(p.x, p.y);
      this.print(
        `Teletransportado para a fronteira urbana (${Math.round(p.x)}m, ${Math.round(p.y)}m).`,
        "text-rose-300",
      );
      return;
    }

    if (args.length >= 2) {
      const x = parseFloat(args[0]);
      const y = parseFloat(args[1]);
      if (Number.isFinite(x) && Number.isFinite(y)) {
        this.app.teleportPlayer(x, y);
        this.print(
          `Teletransportado para (${Math.round(this.app.player.x)}m, ${Math.round(this.app.player.y)}m).`,
          "text-emerald-300",
        );
        return;
      }
    }

    this.print(
      "Coordenadas inválidas. Exemplo: /tp 1200 -18 ou /tp exp1",
      "text-rose-400",
    );
  }

  cmdSeed(args) {
    if (args.length === 0) {
      this.print(
        `Seed atual: "${this.app.worldConfig.seedString}" (Hash: 0x${this.app.worldConfig.seedHash.toString(16).toUpperCase()})`,
        "text-emerald-300",
      );
      return;
    }
    const newSeed = args.join(" ");
    this.app.loadWorld(newSeed);
    this.print(
      `Mundo regenerado com a seed "${newSeed}".`,
      "text-emerald-300",
    );
  }

  cmdZoom(args) {
    const val = parseFloat(args[0]);
    if (!Number.isFinite(val) || val <= 0) {
      this.print(
        "Informe um valor válido. Ex: /zoom 100 (para 100%) ou /zoom 0.2",
        "text-rose-400",
      );
      return;
    }
    const factor = val > 2 ? val / 100 : val;
    this.app.camera.setZoom(factor);
    this.print(
      `Zoom ajustado para ${(this.app.camera.targetZoom * 100).toFixed(this.app.camera.targetZoom < 0.1 ? 2 : 0)}%.`,
      "text-cyan-300",
    );
  }

  cmdSpeed(args) {
    const mult = parseFloat(args[0]);
    if (!Number.isFinite(mult) || mult < 0 || mult > 10) {
      this.print(
        "Use um multiplicador entre 0 e 10. Ex: /speed 1 ou /speed 0",
        "text-rose-400",
      );
      return;
    }
    this.app.setTimeScale(mult);
    this.print(
      `Velocidade de simulação definida para ${mult.toFixed(1)}x.`,
      "text-amber-300",
    );
  }

  cmdTraffic(args) {
    const count = parseInt(args[0], 10);
    if (!Number.isFinite(count) || count < 0 || count > 120) {
      this.print(
        "Informe um número entre 0 e 120. Ex: /traffic 50",
        "text-rose-400",
      );
      return;
    }
    this.app.trafficAI.maxVehicles = count;
    while (this.app.trafficAI.vehicles.length > count) {
      this.app.trafficAI.vehicles.pop();
    }
    this.print(
      `Limite máximo de veículos IA definido para ${count}.`,
      "text-amber-300",
    );
  }

  cmdSpawn(args) {
    const type = (args[0] || "").toLowerCase() || null;
    const v = this.app.trafficAI.spawnNearPosition(
      this.app.player.x,
      this.app.player.y,
      type,
    );
    this.print(
      `Veículo #${v.id} (${v.modelName}) gerado em (${Math.round(v.x)}m, ${Math.round(v.y)}m).`,
      "text-emerald-300",
    );
  }

  cmdClearVehicles() {
    const total = this.app.trafficAI.vehicles.length;
    this.app.trafficAI.reset();
    this.print(
      `${total} veículos removidos da malha viária.`,
      "text-amber-300",
    );
  }

  cmdInspect(args) {
    if (!args[0] || args[0].toLowerCase() === "off") {
      this.app.setInspectedVehicle(null);
      this.print("Inspeção de veículo encerrada.", "text-slate-300");
      return;
    }
    const id = parseInt(args[0], 10);
    const found = this.app.trafficAI.vehicles.find((v) => v.id === id);
    if (!found) {
      this.print(
        `Veículo #${id} não encontrado entre os ativos.`,
        "text-rose-400",
      );
      return;
    }
    this.app.setInspectedVehicle(id);
    this.print(
      `Inspecionando veículo #${id} (${found.modelName}).`,
      "text-purple-300",
    );
  }

  cmdRadar(args) {
    const el = document.getElementById("radarContainer");
    const opt = (args[0] || "").toLowerCase();
    if (opt === "on") el.classList.remove("hidden");
    else if (opt === "off") el.classList.add("hidden");
    else el.classList.toggle("hidden");
    this.print(
      `Radar viário: ${el.classList.contains("hidden") ? "OCULTO" : "VISÍVEL"}.`,
      "text-cyan-300",
    );
  }
}
