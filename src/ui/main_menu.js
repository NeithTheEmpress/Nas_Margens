export class MainMenuController {
  constructor(app) {
    this.app = app;

    this.menuOverlay = document.getElementById("mainMenuOverlay");
    this.loadingOverlay = document.getElementById("loadingOverlay");
    this.exitModal = document.getElementById("exitConfirmModal");
    this.closedOverlay = document.getElementById("closedSessionOverlay");

    this.progressBar = document.getElementById("loadingProgressBar");
    this.percentText = document.getElementById("loadingPercentText");
    this.stageLabel = document.getElementById("loadingStageLabel");
    this.seedLabel = document.getElementById("loadingSeedLabel");
    this.elapsedLabel = document.getElementById("loadingElapsedLabel");

    this.btnCreate = document.getElementById("menuBtnCreate");
    this.btnTest = document.getElementById("menuBtnTest");
    this.btnExit = document.getElementById("menuBtnExit");

    this.exitCancelBtn = document.getElementById("exitCancelBtn");
    this.exitConfirmBtn = document.getElementById("exitConfirmBtn");
    this.reopenMenuBtn = document.getElementById("reopenMenuBtn");

    this._loadStartTime = 0;
    this.bindEvents();
  }

  bindEvents() {
    // 01: "Criar Simulações" mantido intencionalmente sem função
    this.btnCreate.addEventListener("click", () => {});

    // 02: "Modo Teste" inicia geração com barra de progresso real
    this.btnTest.addEventListener("click", () => {
      if (this.app.audio) {
        this.app.audio.unlock();
        this.app.audio.playProcedural("ui_confirm", "UI");
      }
      this.app.enterTestMode();
    });

    // 03: "Sair" abre popup customizado (sem confirm() do navegador)
    this.btnExit.addEventListener("click", () => {
      this.openExitModal();
    });

    this.exitCancelBtn.addEventListener("click", () => {
      this.closeExitModal();
    });

    this.exitConfirmBtn.addEventListener("click", () => {
      this.confirmExit();
    });

    this.reopenMenuBtn.addEventListener("click", () => {
      this.closedOverlay.classList.add("nm-overlay-hidden");
      this.menuOverlay.classList.remove("nm-overlay-hidden");
      document.body.dataset.state = "title";
    });

    this.exitModal.addEventListener("click", (e) => {
      if (e.target === this.exitModal) {
        this.closeExitModal();
      }
    });

    window.addEventListener("keydown", (e) => {
      if (
        e.key === "Escape" &&
        !this.exitModal.classList.contains("nm-overlay-hidden")
      ) {
        e.preventDefault();
        this.closeExitModal();
        return;
      }

      const menuVisible =
        !this.menuOverlay.classList.contains("nm-overlay-hidden") &&
        this.exitModal.classList.contains("nm-overlay-hidden") &&
        this.loadingOverlay.classList.contains("nm-overlay-hidden");
      if (
        menuVisible &&
        (e.key === "Enter" || e.key === " ") &&
        document.activeElement !== this.btnCreate &&
        document.activeElement !== this.btnExit
      ) {
        e.preventDefault();
        this.btnTest.click();
      }
    });
  }

  hideMenu() {
    this.menuOverlay.classList.add("nm-overlay-hidden");
  }

  showLoading(seedStr) {
    document.body.dataset.state = "loading";
    this._loadStartTime = performance.now();
    this.seedLabel.textContent = `SEED: ${seedStr}`;
    this.updateLoading(0, "Preparando ambiente...");
    this.loadingOverlay.classList.remove("nm-overlay-hidden");
  }

  updateLoading(percent, label) {
    const clamped = Math.max(0, Math.min(100, percent));
    this.progressBar.style.width = `${clamped}%`;
    this.percentText.textContent = `${Math.round(clamped)}%`;
    if (label) {
      this.stageLabel.textContent = label;
    }
    const elapsedSec = (performance.now() - this._loadStartTime) / 1000;
    this.elapsedLabel.textContent = `${elapsedSec.toFixed(2)}s`;
  }

  hideLoading() {
    this.loadingOverlay.classList.add("nm-overlay-hidden");
  }

  openExitModal() {
    this.exitModal.classList.remove("nm-overlay-hidden");
  }

  closeExitModal() {
    this.exitModal.classList.add("nm-overlay-hidden");
  }

  confirmExit() {
    this.closeExitModal();
    window.close();
    // Caso o navegador bloqueie o fechamento automático da aba, exibe tela segura
    this.menuOverlay.classList.add("nm-overlay-hidden");
    this.closedOverlay.classList.remove("nm-overlay-hidden");
    document.body.dataset.state = "closed";
  }
}
