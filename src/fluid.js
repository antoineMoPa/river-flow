import { createFilterContext, customShader } from "webgl-filters";
import { COLUMNS, ROWS, LENGTH, WIDTH, outsideWater, rockAt, rocks } from "./river.js";
import { shaders } from "./shaders.js";

const PRESSURE_ITERATIONS = 10;
const ROCK_UNIFORMS = rocks.flatMap(({ x, z, rx }) => [x, z, rx]);
const WAVE_ROCKS = rocks.flatMap(({ x, z, rx, rz }) => [x, z, rx, rz]);

export class Fluid {
  constructor() {
    const gl = document.createElement("canvas").getContext("webgl", { alpha: false, depth: false });
    if (!gl?.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT)?.precision) {
      throw new Error("The river simulation requires high-precision WebGL shaders.");
    }

    this.context = createFilterContext(gl);
    this.filters = new Map();
    gl.disable(gl.DITHER);

    const maskData = new ImageData(COLUMNS, ROWS);
    for (let row = 0; row < ROWS; row++) {
      for (let column = 0; column < COLUMNS; column++) {
        const x = ((column + 0.5) / COLUMNS - 0.5) * LENGTH;
        const z = ((row + 0.5) / ROWS - 0.5) * WIDTH;
        const index = (row * COLUMNS + column) * 4;
        maskData.data[index] = outsideWater(x, z) || rockAt(x, z) ? 255 : 0;
        maskData.data[index + 3] = 255;
      }
    }

    this.solidMask = maskData.data;
    this.mask = this.context.upload(maskData);
    this.pressure = this.pass(shaders.zero, this.mask);
    this.height = this.pass(shaders.zero, this.mask);
    this.verticalVelocity = this.pass(shaders.zero, this.mask);
    this.velocity = this.pass(shaders.drive, this.pressure, { u_time: 0, u_prime: 1, u_rocks: ROCK_UNIFORMS }, { u_mask: this.mask });
  }

  pass(shader, input, uniforms, textures) {
    if (!this.filters.has(shader)) {
      this.filters.set(shader, customShader({ ...shader, uniforms, textures, precision: "highp" }));
    }
    const filter = this.filters.get(shader);
    return this.context.run([{ ...filter, uniforms: uniforms ?? {}, textures }], input);
  }

  replace(field, shader, uniforms, textures) {
    const old = this[field];
    this[field] = this.pass(shader, old, uniforms, { u_mask: this.mask, ...textures });
    this.context.release(old);
  }

  step(time, capture = false) {
    this.replace("velocity", shaders.drive, { u_time: time, u_prime: 0, u_rocks: ROCK_UNIFORMS });
    const curl = this.pass(shaders.curl, this.velocity, {}, { u_mask: this.mask });
    this.replace("velocity", shaders.confine, {}, { u_curl: curl });
    if (!capture) this.context.release(curl);

    const divergence = this.pass(shaders.divergence, this.velocity, {}, { u_mask: this.mask });
    for (let i = 0; i < PRESSURE_ITERATIONS; i++) {
      this.replace("pressure", shaders.pressure, {}, { u_divergence: divergence });
    }
    if (!capture) this.context.release(divergence);
    this.replace("velocity", shaders.project, {}, { u_pressure: this.pressure });

    // Advance vertical velocity from the surface curvature, then integrate height.
    this.replace("verticalVelocity", shaders.waveVelocity, { u_time: time, u_waveRocks: WAVE_ROCKS }, {
      u_height: this.height,
      u_current: this.velocity,
    });
    this.replace("height", shaders.waveHeight, {}, {
      u_vertical: this.verticalVelocity,
      u_current: this.velocity,
    });

    if (capture) {
      // Read the fields from the same step while the two intermediate textures are live.
      const snapshot = {
        velocity: this.readVelocity(),
        vorticity: this.context.readPixels(curl).data,
        divergence: this.context.readPixels(divergence).data,
        pressure: this.context.readPixels(this.pressure).data,
        height: this.readHeight(),
        verticalVelocity: this.context.readPixels(this.verticalVelocity).data,
      };
      this.context.release(curl);
      this.context.release(divergence);
      return snapshot;
    }
  }

  readVelocity() {
    return this.context.readPixels(this.velocity).data;
  }

  readHeight() {
    return this.context.readPixels(this.height).data;
  }

  dispose() {
    this.context.dispose();
  }
}
