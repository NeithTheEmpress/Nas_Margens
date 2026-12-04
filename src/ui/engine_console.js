export class EngineConsole {
  constructor() {
    this.logs = [];
    this.maxLogs = 400;
    this.filterLevel = "ALL";
    this.searchQuery = "";
    this.autoScroll = true;
    this.isOpen = false;

    this.modal = document.getElementById("consoleModal");
    this.listEl = document.getElementById("consoleLogList");
    this.searchEl = document.getElementById("consoleSearchInput");
    this.autoScrollBtn = document.getElementById("consoleAutoScrollBtn");

    this.bindUI();
  }

  bindUI() {
    document
      .getElementById("openConsoleBtn")
      .addEventListener("click", () => this.toggle());
    document
      .getElementById("closeConsoleBtn")
      .addEventListener("click", () => this.close());
    document
      .getElementById("consoleClearBtn")
      .addEventListener("click", () => this.clear());

    this.autoScrollBtn.addEventListener("click", () => {
      this.autoScroll = !this.autoScroll;
      this.autoScrollBtn.textContent = `Auto-Scroll: ${this.autoScroll ? "ON" : "OFF"}`;
      this.autoScrollBtn.className = this.autoScroll
        ? "px-2 py-1 rounded-lg bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-medium"
        : "px-2 py-1 rounded-lg bg-slate-800 text-slate-400 border border-slate-700 font-medium";
    });

    this.searchEl.addEventListener("input", (e) => {
      this.searchQuery = e.target.value.toLowerCase().trim();
      this.renderAll();
    });

    document.querySelectorAll(".console-filter-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.filterLevel = btn.dataset.filter;
        document.querySelectorAll(".console-filter-btn").forEach((b) => {
          b.classList.remove("bg-sky-600", "text-white", "font-semibold");
          b.classList.add("bg-slate-800");
        });
        btn.classList.remove("bg-slate-800");
        btn.classList.add("bg-sky-600", "text-white", "font-semibold");
        this.renderAll();
      });
    });
  }

  open() {
    this.isOpen = true;
    this.modal.classList.remove("hidden");
    this.renderAll();
  }

  close() {
    this.isOpen = false;
    this.modal.classList.add("hidden");
  }

  toggle() {
    if (this.isOpen) this.close();
    else this.open();
  }

  clear() {
    this.logs = [];
    this.listEl.innerHTML = "";
    this.log("INFO", "Console limpo pela usuária.");
  }

  log(level, message, details = "") {
    const now = new Date();
    const ts =
      now.toTimeString().split(" ")[0] +
      "." +
      String(now.getMilliseconds()).padStart(3, "0");
    const entry = {
      id: this.logs.length + 1,
      ts,
      level: level.toUpperCase(),
      message,
      details,
    };
    this.logs.push(entry);
    if (this.logs.length > this.maxLogs) {
      this.logs.shift();
    }
    if (this.isOpen && this.matchesFilter(entry)) {
      this.appendLogElement(entry);
      if (this.autoScroll) {
        this.listEl.scrollTop = this.listEl.scrollHeight;
      }
    }
  }

  matchesFilter(entry) {
    if (this.filterLevel !== "ALL" && entry.level !== this.filterLevel)
      return false;
    if (this.searchQuery) {
      const hay =
        `${entry.level} ${entry.message} ${entry.details}`.toLowerCase();
      if (!hay.includes(this.searchQuery)) return false;
    }
    return true;
  }

  getLevelBadgeStyle(level) {
    switch (level) {
      case "WORLD":
        return "bg-emerald-500/20 text-emerald-300 border-emerald-500/30";
      case "AI":
        return "bg-amber-500/20 text-amber-300 border-amber-500/30";
      case "DEBUG":
        return "bg-purple-500/20 text-purple-300 border-purple-500/30";
      case "CMD":
        return "bg-cyan-500/20 text-cyan-300 border-cyan-500/30";
      case "WARN":
        return "bg-rose-500/20 text-rose-300 border-rose-500/30";
      default:
        return "bg-sky-500/20 text-sky-300 border-sky-500/30";
    }
  }

  appendLogElement(entry) {
    const row = document.createElement("div");
    row.className =
      "flex items-start gap-2 py-0.5 border-b border-slate-900/80 hover:bg-slate-900/50 px-1 rounded";
    const badgeStyle = this.getLevelBadgeStyle(entry.level);
    row.innerHTML = `
      <span class="text-slate-500 shrink-0">[${entry.ts}]</span>
      <span class="px-1.5 py-0 text-[10px] rounded border shrink-0 font-semibold ${badgeStyle}">${entry.level}</span>
      <span class="text-slate-200 break-all">${this.escapeHtml(entry.message)}</span>
      ${entry.details ? `<span class="text-slate-400 text-[10px] ml-auto shrink-0">${this.escapeHtml(entry.details)}</span>` : ""}
  `;
    this.listEl.appendChild(row);
  }

  renderAll() {
    this.listEl.innerHTML = "";
    for (const entry of this.logs) {
      if (this.matchesFilter(entry)) {
        this.appendLogElement(entry);
      }
    }
    if (this.autoScroll) {
      this.listEl.scrollTop = this.listEl.scrollHeight;
    }
  }

  updateMetrics(fps, frameTimeMs, nodeCount, segCount) {
    if (!this.isOpen) return;
    document.getElementById("consoleFps").textContent =
      `${Math.round(fps)} FPS`;
    document.getElementById("consoleFrameTime").textContent =
      `${frameTimeMs.toFixed(1)} ms`;
    document.getElementById("consoleGraphStats").textContent =
      `${nodeCount} nós / ${segCount} segs`;
  }

  escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }
}
