import { COLUMNS, ROWS } from "./river.js";
import { WAVE_PACK_SCALE } from "./wave-surface.js";

const FIELDS = [
  { name: "velocity" },
  { name: "vorticity", range: 0.055 },
  { name: "divergence", range: 0.026 },
  { name: "pressure", range: 0.33 },
  { name: "height", range: 0.024, scale: 1 / WAVE_PACK_SCALE },
  { name: "verticalVelocity", range: 0.067, scale: 1 / WAVE_PACK_SCALE },
];
const HUE_OFFSETS = [0, 4, 2];
const POSITIVE = [239, 150, 61];
const NEGATIVE = [69, 151, 241];
const ASINH_MAX = Math.asinh(4);

function fieldValue(bytes, offset) {
  return (bytes[offset] * 255 + bytes[offset + 1] - 32512) * 0.002;
}

function colorVelocity(pixels, i, x, z) {
  const hue = (Math.atan2(z, x) / (Math.PI * 2) + 1.47) % 1;
  const brightness = Math.min(1, Math.sqrt(Math.hypot(x, z) / 1.07));
  for (let channel = 0; channel < 3; channel++) {
    const shift = HUE_OFFSETS[channel];
    const peak = Math.max(0, Math.min(1, Math.abs((hue * 6 + shift) % 6 - 3) - 1));
    pixels[i + channel] = 12 + brightness * (58 + 174 * peak);
  }
}

function colorSigned(pixels, i, value, range) {
  const level = Math.min(1, Math.asinh(Math.abs(value) / range) / ASINH_MAX);
  const tint = value >= 0 ? POSITIVE : NEGATIVE;
  for (let channel = 0; channel < 3; channel++) {
    pixels[i + channel] = 12 + level * (tint[channel] - 12);
  }
}

export class TextureViews {
  constructor(container, solidMask) {
    this.solidMask = solidMask;
    this.views = FIELDS.map(field => {
      const canvas = container.querySelector(`[data-texture="${field.name}"]`);
      canvas.width = COLUMNS;
      canvas.height = ROWS;
      const context = canvas.getContext("2d", { alpha: false });
      const image = context.createImageData(COLUMNS, ROWS);
      for (let i = 3; i < image.data.length; i += 4) image.data[i] = 255;
      return { ...field, context, image };
    });
  }

  draw(snapshot) {
    for (const { name, range, scale = 1, context, image } of this.views) {
      const bytes = snapshot[name];
      const pixels = image.data;
      // Texture rows start at negative z. Keeping that row at the top makes +z point down.
      for (let i = 0; i < bytes.length; i += 4) {
        if (this.solidMask[i] > 127) {
          pixels[i] = pixels[i + 1] = pixels[i + 2] = 33;
        } else if (name === "velocity") {
          colorVelocity(pixels, i, fieldValue(bytes, i), fieldValue(bytes, i + 2));
        } else {
          colorSigned(pixels, i, fieldValue(bytes, i) * scale, range);
        }
      }
      context.putImageData(image, 0, 0);
    }
  }
}
