import { applyGameMetadata } from "./core/global_constants.js";
import { GameCore } from "./core/game_core.js";

function bootstrap() {
  applyGameMetadata();
  const app = new GameCore();
  window.app = app;

  const params = new URLSearchParams(window.location.search);
  if (params.get("autostart") === "1") {
    app.enterTestMode();
  }
}

if (document.readyState === "loading") {
  window.addEventListener("DOMContentLoaded", bootstrap);
} else {
  bootstrap();
}
