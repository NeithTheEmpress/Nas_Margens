import { METRIC, CONSTANTS } from "./global_constants.js";
import { PERSPECTIVE } from "./perspective.js";

export class Camera2D {
  constructor() {
    this.x = 0;
    this.y = -18;
    this.DEFAULT_VISUAL_ZOOM = 0.75;
    this.defaultZoom =
      this.DEFAULT_VISUAL_ZOOM * METRIC.PRESERVE_PX_RATIO;
    this.zoom = this.defaultZoom;
    this.targetZoom = this.defaultZoom;
    this.minZoom = 0.00015 * METRIC.PRESERVE_PX_RATIO;
    this.maxZoom = 1.8;
  }

  setZoom(newZoom) {
    this.targetZoom = Math.max(
      this.minZoom,
      Math.min(this.maxZoom, newZoom),
    );
  }

  resetZoom(immediate = false) {
    this.setZoom(this.defaultZoom);
    if (immediate) {
      this.zoom = this.defaultZoom;
    }
  }

  getScale() {
    return CONSTANTS.BASE_PIXELS_PER_METER * this.zoom;
  }

  getVisualZoom() {
    return this.zoom * METRIC.VISUAL_ZOOM_RATIO;
  }

  getWorldViewBounds(width, height) {
    const scale = this.getScale();
    const hu = (width * 0.5) / scale;
    const hv =
      (height * 0.5) / (scale * Math.max(0.05, PERSPECTIVE.COS_PITCH));
    return {
      viewHalfW:
        Math.abs(hu * PERSPECTIVE.COS_YAW) +
        Math.abs(hv * PERSPECTIVE.SIN_YAW),
      viewHalfH:
        Math.abs(hu * PERSPECTIVE.SIN_YAW) +
        Math.abs(hv * PERSPECTIVE.COS_YAW),
    };
  }

  update(dt, targetX, targetY) {
    const smooth = 1 - Math.exp(-10 * dt);
    this.x += (targetX - this.x) * smooth;
    this.y += (targetY - this.y) * smooth;
    this.zoom += (this.targetZoom - this.zoom) * (1 - Math.exp(-12 * dt));
  }
}
