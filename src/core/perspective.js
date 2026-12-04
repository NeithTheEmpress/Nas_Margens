
export const PERSPECTIVE = (() => {
    const state = {
        MIN_YAW_DEG: -180,
        MAX_YAW_DEG: 180,
        MIN_PITCH_DEG: 0,
        MAX_PITCH_DEG: 60,
        DEFAULT_YAW_DEG: 0,
        DEFAULT_PITCH_DEG: 50,

        YAW_DEG: 0,
        PITCH_DEG: 50,
        TARGET_YAW_DEG: 0,
        TARGET_PITCH_DEG: 50,

        COS_YAW: 1,
        SIN_YAW: 0,
        COS_PITCH: 1,
        SIN_PITCH: 0,
        TAN_PITCH: 0,

        CAM_X: 0,
        CAM_Y: 0,
        CAM_Z: 1,

        A: 1,
        B: 0,
        C: 0,
        D: 1,

        EXT_X: 0,
        EXT_Y: 0,

        recompute() {
            const yawRad = (state.YAW_DEG * Math.PI) / 180;
            const pitchRad = (state.PITCH_DEG * Math.PI) / 180;

            state.COS_YAW = Math.cos(yawRad);
            state.SIN_YAW = Math.sin(yawRad);
            state.COS_PITCH = Math.cos(pitchRad);
            state.SIN_PITCH = Math.sin(pitchRad);
            state.TAN_PITCH =
                state.COS_PITCH !== 0 ? state.SIN_PITCH / state.COS_PITCH : 0;

            state.CAM_X = state.SIN_YAW * state.SIN_PITCH;
            state.CAM_Y = state.COS_YAW * state.SIN_PITCH;
            state.CAM_Z = state.COS_PITCH;

            state.A = state.COS_YAW;
            state.B = state.SIN_YAW * state.COS_PITCH;
            state.C = -state.SIN_YAW;
            state.D = state.COS_YAW * state.COS_PITCH;

            state.EXT_X = -state.TAN_PITCH * state.SIN_YAW;
            state.EXT_Y = -state.TAN_PITCH * state.COS_YAW;
        },

        setYaw(deg, immediate = false) {
            const clamped = Math.max(
                state.MIN_YAW_DEG,
                Math.min(state.MAX_YAW_DEG, deg),
            );
            state.TARGET_YAW_DEG = clamped;
            if (immediate) {
                state.YAW_DEG = clamped;
                state.recompute();
            }
        },

        setPitch(deg, immediate = false) {
            const clamped = Math.max(
                state.MIN_PITCH_DEG,
                Math.min(state.MAX_PITCH_DEG, deg),
            );
            state.TARGET_PITCH_DEG = clamped;
            if (immediate) {
                state.PITCH_DEG = clamped;
                state.recompute();
            }
        },

        setAngles(yawDeg, pitchDeg, immediate = false) {
            state.setYaw(yawDeg, immediate);
            state.setPitch(pitchDeg, immediate);
        },

        update(dt) {
            const diffYaw = state.TARGET_YAW_DEG - state.YAW_DEG;
            const diffPitch = state.TARGET_PITCH_DEG - state.PITCH_DEG;
            if (Math.abs(diffYaw) < 0.001 && Math.abs(diffPitch) < 0.001) {
                if (diffYaw !== 0 || diffPitch !== 0) {
                    state.YAW_DEG = state.TARGET_YAW_DEG;
                    state.PITCH_DEG = state.TARGET_PITCH_DEG;
                    state.recompute();
                }
                return;
            }
            const smooth = 1 - Math.exp(-14 * dt);
            state.YAW_DEG += diffYaw * smooth;
            state.PITCH_DEG += diffPitch * smooth;
            state.recompute();
        },

        applyCanvasTransform(ctx) {
            ctx.transform(state.A, state.B, state.C, state.D, 0, 0);
        },

        worldToScreenOffset(dx, dy, z = 0) {
            return {
                u: state.A * dx + state.C * dy,
                v: state.B * dx + state.D * dy - z * state.SIN_PITCH,
            };
        },

        screenOffsetToWorld(u, v) {
            const vGround = v / state.COS_PITCH;
            return {
                dx: state.COS_YAW * u + state.SIN_YAW * vGround,
                dy: -state.SIN_YAW * u + state.COS_YAW * vGround,
            };
        },

        screenDirToWorld(ix, iy) {
            return {
                x: state.COS_YAW * ix + state.SIN_YAW * iy,
                y: -state.SIN_YAW * ix + state.COS_YAW * iy,
            };
        },

        getExtrudeSD(isH) {
            return isH
                ? { s: state.EXT_X, d: state.EXT_Y }
                : { s: state.EXT_Y, d: state.EXT_X };
        },

        getDepthWorld(x, y) {
            return x * state.SIN_YAW + y * state.COS_YAW;
        },

        getDepthSD(s, d, isH) {
            return isH
                ? s * state.SIN_YAW + d * state.COS_YAW
                : d * state.SIN_YAW + s * state.COS_YAW;
        },

        reset(immediate = false) {
            state.setAngles(
                state.DEFAULT_YAW_DEG,
                state.DEFAULT_PITCH_DEG,
                immediate,
            );
        },
    };

    state.recompute();
    return state;
})();

export class FaceCuller {
    static TOP = 1;
    static POS_Y = 2;
    static NEG_Y = 4;
    static NEG_X = 8;
    static POS_X = 16;
    static STROKE = 32;
    static SHADOW = 64;

    static EPSILON = 0.002;
    static MIN_WALL_PX = 0.45;

    static stats = {
        drawnFaces: 0,
        culledFaces: 0,
        culledObjects: 0,
    };

    static resetStats() {
        FaceCuller.stats.drawnFaces = 0;
        FaceCuller.stats.culledFaces = 0;
        FaceCuller.stats.culledObjects = 0;
    }

    static isNormalFacingCamera(nx, ny, nz = 0, minDot = FaceCuller.EPSILON) {
        const dot =
            nx * PERSPECTIVE.CAM_X + ny * PERSPECTIVE.CAM_Y + nz * PERSPECTIVE.CAM_Z;
        return dot > minDot;
    }

    static isQuadFrontFacing(p0, p1, p2) {
        const cross =
            (p1.x - p0.x) * (p2.y - p0.y) - (p1.y - p0.y) * (p2.x - p0.x);
        return cross > 0;
    }

    static isExtrudedBoxInView(
        x,
        y,
        w,
        h,
        zTop,
        camX,
        camY,
        tightHalfW,
        tightHalfH,
        scale,
    ) {
        const ex = PERSPECTIVE.EXT_X * zTop;
        const ey = PERSPECTIVE.EXT_Y * zTop;
        const minX = x + (ex < 0 ? ex : 0);
        const maxX = x + w + (ex > 0 ? ex : 0);
        const minY = y + (ey < 0 ? ey : 0);
        const maxY = y + h + (ey > 0 ? ey : 0);

        if (
            maxX < camX - tightHalfW - 4 ||
            minX > camX + tightHalfW + 4 ||
            maxY < camY - tightHalfH - 4 ||
            minY > camY + tightHalfH + 4
        ) {
            FaceCuller.stats.culledObjects++;
            return false;
        }

        if (
            w * scale < 0.6 &&
            h * scale < 0.6 &&
            zTop * PERSPECTIVE.SIN_PITCH * scale < 0.6
        ) {
            FaceCuller.stats.culledObjects++;
            return false;
        }

        return true;
    }

    static getBoxFaceMask(ext, dz, scale, w, h) {
        const screenW = w * scale;
        const screenH = h * scale;
        if (screenW < 0.35 && screenH < 0.35) {
            FaceCuller.stats.culledFaces += 5;
            return 0;
        }

        let mask = 0;
        const eps = FaceCuller.EPSILON;
        const minWall = FaceCuller.MIN_WALL_PX;
        const dzScale = dz * scale;

        if (PERSPECTIVE.CAM_Z > eps) {
            mask |= FaceCuller.TOP;
            FaceCuller.stats.drawnFaces++;
        } else {
            FaceCuller.stats.culledFaces++;
        }

        if (ext.y < -eps && dzScale * -ext.y >= minWall && screenW >= 0.4) {
            mask |= FaceCuller.POS_Y;
            FaceCuller.stats.drawnFaces++;
            FaceCuller.stats.culledFaces++;
        } else if (ext.y > eps && dzScale * ext.y >= minWall && screenW >= 0.4) {
            mask |= FaceCuller.NEG_Y;
            FaceCuller.stats.drawnFaces++;
            FaceCuller.stats.culledFaces++;
        } else {
            FaceCuller.stats.culledFaces += 2;
        }

        if (ext.x > eps && dzScale * ext.x >= minWall && screenH >= 0.4) {
            mask |= FaceCuller.NEG_X;
            FaceCuller.stats.drawnFaces++;
            FaceCuller.stats.culledFaces++;
        } else if (ext.x < -eps && dzScale * -ext.x >= minWall && screenH >= 0.4) {
            mask |= FaceCuller.POS_X;
            FaceCuller.stats.drawnFaces++;
            FaceCuller.stats.culledFaces++;
        } else {
            FaceCuller.stats.culledFaces += 2;
        }

        if (screenW >= 6 && screenH >= 6) {
            mask |= FaceCuller.STROKE;
        }
        if (screenW >= 2.5 || screenH >= 2.5) {
            mask |= FaceCuller.SHADOW;
        }

        return mask;
    }
}

export class ViewportCuller {
    constructor() {
        this.camX = 0;
        this.camY = 0;
        this.scale = 1;
        this.width = 1;
        this.height = 1;
        this.halfU = 1;
        this.halfV = 1;
        this.isH = true;

        this.A = 1;
        this.B = 0;
        this.C = 0;
        this.D = 1;
        this.absA = 1;
        this.absB = 0;
        this.absC = 0;
        this.absD = 1;
        this.cosY = 1;
        this.sinY = 0;
        this.cosP = 1;
        this.sinP = 0;
    }

    update(camera, width, height, isH = true) {
        this.camX = camera.x;
        this.camY = camera.y;
        this.scale = Math.max(1e-5, camera.getScale());
        this.width = width;
        this.height = height;
        this.halfU = (width * 0.5) / this.scale;
        this.halfV = (height * 0.5) / this.scale;
        this.isH = isH;

        this.A = PERSPECTIVE.A;
        this.B = PERSPECTIVE.B;
        this.C = PERSPECTIVE.C;
        this.D = PERSPECTIVE.D;
        this.absA = Math.abs(this.A);
        this.absB = Math.abs(this.B);
        this.absC = Math.abs(this.C);
        this.absD = Math.abs(this.D);
        this.cosY = PERSPECTIVE.COS_YAW;
        this.sinY = PERSPECTIVE.SIN_YAW;
        this.cosP = Math.max(0.05, PERSPECTIVE.COS_PITCH);
        this.sinP = PERSPECTIVE.SIN_PITCH;
    }

    getWorldBounds(padM = 0, zMax = 0) {
        const uLim = this.halfU + padM;
        const vMin = -(this.halfV + padM);
        const vMax = this.halfV + padM + zMax * this.sinP;

        const kx = Math.abs(this.cosY) * uLim;
        const syInvC = this.sinY / this.cosP;
        const vx1 = syInvC * vMin;
        const vx2 = syInvC * vMax;

        const ky = Math.abs(this.sinY) * uLim;
        const cyInvC = this.cosY / this.cosP;
        const vy1 = cyInvC * vMin;
        const vy2 = cyInvC * vMax;

        return {
            minX: this.camX - kx + Math.min(vx1, vx2),
            maxX: this.camX + kx + Math.max(vx1, vx2),
            minY: this.camY - ky + Math.min(vy1, vy2),
            maxY: this.camY + ky + Math.max(vy1, vy2),
        };
    }

    getSDBounds(padM = 0, zMax = 0) {
        const b = this.getWorldBounds(padM, zMax);
        return this.isH
            ? { minS: b.minX, maxS: b.maxX, minD: b.minY, maxD: b.maxY }
            : { minS: b.minY, maxS: b.maxY, minD: b.minX, maxD: b.maxX };
    }

    isPointVisible(wx, wy, padM = 0, zMax = 0) {
        const dx = wx - this.camX;
        const dy = wy - this.camY;
        const u = this.A * dx + this.C * dy;
        if (Math.abs(u) > this.halfU + padM) return false;
        const v = this.B * dx + this.D * dy;
        if (
            v + padM < -this.halfV ||
            v - padM - zMax * this.sinP > this.halfV
        ) {
            return false;
        }
        return true;
    }

    isBoxVisible(minX, minY, maxX, maxY, zMax = 0, padM = 0) {
        const cx = (minX + maxX) * 0.5;
        const cy = (minY + maxY) * 0.5;
        const hx = (maxX - minX) * 0.5 + padM;
        const hy = (maxY - minY) * 0.5 + padM;

        const dx = cx - this.camX;
        const dy = cy - this.camY;

        const u = this.A * dx + this.C * dy;
        const ru = this.absA * hx + this.absC * hy;
        if (u + ru < -this.halfU || u - ru > this.halfU) return false;

        const v = this.B * dx + this.D * dy;
        const rv = this.absB * hx + this.absD * hy;
        if (v + rv < -this.halfV || v - rv - zMax * this.sinP > this.halfV) {
            return false;
        }
        return true;
    }

    isSDBoxVisible(sMin, sMax, dMin, dMax, zMax = 0, padM = 0) {
        return this.isH
            ? this.isBoxVisible(sMin, dMin, sMax, dMax, zMax, padM)
            : this.isBoxVisible(dMin, sMin, dMax, sMax, zMax, padM);
    }

    isSegmentVisible(x1, y1, x2, y2, halfWidth = 0, zMax = 0) {
        const dx1 = x1 - this.camX;
        const dy1 = y1 - this.camY;
        const dx2 = x2 - this.camX;
        const dy2 = y2 - this.camY;
        const pad = halfWidth * 1.42;

        const u1 = this.A * dx1 + this.C * dy1;
        const u2 = this.A * dx2 + this.C * dy2;
        if (
            Math.max(u1, u2) + pad < -this.halfU ||
            Math.min(u1, u2) - pad > this.halfU
        ) {
            return false;
        }

        const v1 = this.B * dx1 + this.D * dy1;
        const v2 = this.B * dx2 + this.D * dy2;
        if (
            Math.max(v1, v2) + pad < -this.halfV ||
            Math.min(v1, v2) - pad - zMax * this.sinP > this.halfV
        ) {
            return false;
        }
        return true;
    }
}
