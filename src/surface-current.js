import { COLUMNS, LENGTH, ROWS, STEPS_PER_SECOND, WIDTH } from "./river.js";

const FIELD_TO_WORLD = 0.002 * STEPS_PER_SECOND * LENGTH / COLUMNS;

export class SurfaceCurrent {
  constructor() {
    this.values = new Float32Array(COLUMNS * ROWS * 2);
  }

  update(bytes) {
    for (let k = 0, i = 0; k < bytes.length; k += 4, i += 2) {
      this.values[i] = (bytes[k] * 255 + bytes[k + 1] - 32512) * FIELD_TO_WORLD;
      this.values[i + 1] = (bytes[k + 2] * 255 + bytes[k + 3] - 32512) * FIELD_TO_WORLD;
    }
  }

  sample(x, z, result) {
    const gx = Math.max(0, Math.min(COLUMNS - 1.001, (x / LENGTH + 0.5) * COLUMNS - 0.5));
    const gz = Math.max(0, Math.min(ROWS - 1.001, (z / WIDTH + 0.5) * ROWS - 0.5));
    const column = Math.floor(gx);
    const row = Math.floor(gz);
    const u = gx - column;
    const v = gz - row;
    const a = (row * COLUMNS + column) * 2;
    const b = a + COLUMNS * 2;
    const field = this.values;
    result[0] = (field[a] * (1 - u) + field[a + 2] * u) * (1 - v) + (field[b] * (1 - u) + field[b + 2] * u) * v;
    result[1] = (field[a + 1] * (1 - u) + field[a + 3] * u) * (1 - v) + (field[b + 1] * (1 - u) + field[b + 3] * u) * v;
  }
}
