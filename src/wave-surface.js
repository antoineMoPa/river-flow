import { COLUMNS, LENGTH, ROWS, WIDTH, riverCenter, riverHalfWidth, riverProfile } from "./river.js";

export const WAVE_PACK_SCALE = 16;

export const waveSurface = `
  uniform sampler2D u_height;
  ${riverProfile}

  float waterHeight(vec2 p) {
    vec2 uv = p / vec2(${LENGTH}.0, ${WIDTH}.0) + 0.5;
    vec2 field = texture2D(u_height, uv).rg;
    float height = (dot(field, vec2(65025.0, 255.0)) - 32512.0) * ${0.002 / WAVE_PACK_SCALE};
    return height * smoothstep(0.0, 0.50, riverMargin(p));
  }
`;

export function waterHeightAt(bytes, x, z) {
  const gx = Math.max(0, Math.min(COLUMNS - 1.001, (x / LENGTH + 0.5) * COLUMNS - 0.5));
  const gz = Math.max(0, Math.min(ROWS - 1.001, (z / WIDTH + 0.5) * ROWS - 0.5));
  const column = Math.floor(gx);
  const row = Math.floor(gz);
  const u = gx - column;
  const v = gz - row;
  const a = (row * COLUMNS + column) * 4;
  const b = a + COLUMNS * 4;
  const code = i => bytes[i] * 255 + bytes[i + 1];
  const blended = (code(a) * (1 - u) + code(a + 4) * u) * (1 - v)
                + (code(b) * (1 - u) + code(b + 4) * u) * v;
  const margin = riverHalfWidth(x) - Math.abs(z - riverCenter(x));
  const t = Math.max(0, Math.min(1, margin / 0.5));
  return (blended - 32512) * (0.002 / WAVE_PACK_SCALE) * t * t * (3 - 2 * t);
}
