import { COLUMNS, LENGTH, STEPS_PER_SECOND, WIDTH, riverProfile, rocks } from "./river.js";
import { WAVE_PACK_SCALE } from "./wave-surface.js";

// FilterContext uses RGBA8 targets. Each signed value occupies two channels so
// velocity, curl and pressure retain subpixel precision through repeated passes.
const packed = `
const float FIELD_RANGE = 64.0;
vec2 packField(float value) {
  float code = floor(32512.5 + clamp(value / FIELD_RANGE, -1.0, 1.0) * 32000.0);
  return vec2(floor(code / 255.0), mod(code, 255.0)) / 255.0;
}
float field(vec2 bytes) {
  return (dot(bytes, vec2(65025.0, 255.0)) - 32512.0) * (FIELD_RANGE / 32000.0);
}
vec2 velocity(vec4 bytes) {
  return vec2(field(bytes.rg), field(bytes.ba));
}
vec4 packVelocity(vec2 value) {
  return vec4(packField(value.x), packField(value.y));
}
`;

const sampling = `
vec4 sampleLinear(sampler2D tex, vec2 uv, vec2 size) {
  vec2 grid = uv * size - 0.5;
  vec2 cell = floor(grid);
  vec2 t = fract(grid);
  vec2 low = (cell + 0.5) / size;
  vec2 high = low + 1.0 / size;
  return mix(
    mix(texture2D(tex, low), texture2D(tex, vec2(high.x, low.y)), t.x),
    mix(texture2D(tex, vec2(low.x, high.y)), texture2D(tex, high), t.x),
    t.y
  );
}
`;

const stencil = `
vec2 leftUV() { return v_texCoord - vec2(u_texelSize.x, 0.0); }
vec2 rightUV() { return v_texCoord + vec2(u_texelSize.x, 0.0); }
vec2 belowUV() { return v_texCoord - vec2(0.0, u_texelSize.y); }
vec2 aboveUV() { return v_texCoord + vec2(0.0, u_texelSize.y); }
`;

const mask = `
bool solid(vec2 uv) {
  return uv.y < 0.0 || uv.y > 1.0 || texture2D(u_mask, uv).r > 0.5;
}
`;

const neighbors = `
vec2 velocityAt(vec2 uv) {
  if (solid(uv)) return -velocity(texture2D(u_texture, v_texCoord));
  return velocity(texture2D(u_texture, uv));
}
`;

const pressureBoundary = `
float pressureAt(sampler2D tex, vec2 uv, float center) {
  if (uv.x < 0.0 || uv.x > 1.0) return 0.0;
  if (solid(uv)) return center;
  return field(texture2D(tex, uv).rg);
}
`;

const current = `
${riverProfile}
vec2 channelCurrent(vec2 p) {
  float center = riverCenter(p.x);
  float halfWidth = riverHalfWidth(p.x);
  float slope = riverSlope(p.x);
  float across = (p.y - center) / halfWidth;
  float speed = 0.58 * (1.0 - 0.73 * across * across);
  return vec2(speed, speed * slope);
}

vec2 wake(vec2 offset, float radius, float phase) {
  // Two counter-rotating cores make a recirculation pocket behind the rock.
  float stretch = 1.38;
  float spread = 0.55 * radius;
  vec2 a = offset - vec2(1.75 * radius, spread);
  vec2 b = offset - vec2(1.75 * radius, -spread);
  float radius2 = radius * radius;
  vec2 aa = vec2(a.x / stretch, a.y);
  vec2 bb = vec2(b.x / stretch, b.y);
  float wa = exp(-dot(aa, aa) / radius2) * (1.0 + 0.41 * sin(phase));
  float wb = exp(-dot(bb, bb) / radius2) * (1.0 - 0.41 * sin(phase));
  return -0.84 / radius * (wa * vec2(-a.y, a.x / (stretch * stretch))
                        - wb * vec2(-b.y, b.x / (stretch * stretch)));
}

vec2 shedEddies(vec2 p, vec2 rock, float radius, float time, float index) {
  float period = 0.83 + 0.32 * radius;
  float sequence = (time + index * 0.71) / period;
  float youngest = fract(sequence) * period;
  vec2 velocity = vec2(0.0);

  // Alternate the signed circulation and release side at each shedding event.
  for (int eddy = 0; eddy < 4; eddy++) {
    float age = youngest + float(eddy) * period;
    float side = 1.0 - 2.0 * mod(floor(sequence) - float(eddy), 2.0);
    float x = rock.x + 1.33 * radius + age * (1.88 + 0.13 * index);
    float lateral = rock.y - riverCenter(rock.x);
    float z = riverCenter(x) + lateral * exp(-0.22 * age)
            + side * (0.65 * radius + 0.21 * age)
            + 0.27 * sin(age * 2.3 + index * 1.7) * min(age, 1.0);
    float core = 0.59 * radius + 0.24 + 0.21 * age;
    vec2 delta = (p - vec2(x, z)) / core;
    float envelope = smoothstep(0.0, 0.34, age) * (1.0 - smoothstep(2.0, 3.8, age));
    float profile = exp(-0.88 * dot(delta, delta));
    velocity += side * vec2(-delta.y, delta.x) * (2.50 * profile * envelope);
  }

  return velocity;
}

vec2 inletSwirl(vec2 p, float time) {
  float inlet = -0.5 * ${LENGTH}.0;
  if (p.x > inlet + 13.0) return vec2(0.0);

  const float spacing = 1.48;
  float cycle = time / spacing;
  vec2 swirl = vec2(0.0);
  for (int eddy = 0; eddy < 3; eddy++) {
    float age = (fract(cycle) + float(eddy)) * spacing;
    float signOfSpin = 1.0 - 2.0 * mod(floor(cycle) - float(eddy), 2.0);
    float x = inlet + 0.62 + age * 2.35;
    float z = riverCenter(x) + signOfSpin * (1.42 + 0.32 * sin(age * 1.50));
    vec2 offset = (p - vec2(x, z)) / (0.59 + age * 0.17);
    float fade = smoothstep(0.05, 0.45, age) * (1.0 - smoothstep(1.85, 3.45, age));
    // The perpendicular gradient of a Gaussian adds circulation without a source of flow.
    swirl += 0.28 * signOfSpin * fade * exp(-dot(offset, offset)) * vec2(-offset.y, offset.x);
  }
  return swirl;
}

vec2 targetCurrent(vec2 p, float time) {
  vec2 result = channelCurrent(p) + inletSwirl(p, time);
  for (int i = 0; i < ${rocks.length}; i++) {
    vec2 center = vec2(u_rocks[i * 3], u_rocks[i * 3 + 1]);
    float radius = u_rocks[i * 3 + 2];
    vec2 offset = p - center;
    if (offset.x < -6.0 || offset.x > 18.0 || abs(offset.y) > 9.0) continue;
    result += wake(offset, radius, time * 2.75 + float(i) * 1.7);
    result += shedEddies(p, center, radius, time, float(i));
    float lee = exp(-dot(offset - vec2(1.7 * radius, 0.0), offset - vec2(1.7 * radius, 0.0)) / (1.5 * radius * radius));
    result.x -= 0.39 * lee;
  }
  return result;
}
`;

const waveStep = `
const float WAVE_DT = ${1 / STEPS_PER_SECOND};
const float WAVE_DX = ${LENGTH / COLUMNS};
const float SHALLOW_WAVE_SPEED = 2.55;
const float DEEP_WAVE_SPEED = 4.40;

float waveValue(vec2 bytes) {
  return field(bytes) / ${WAVE_PACK_SCALE}.0;
}
vec4 packWave(float value) {
  return vec4(packField(value * ${WAVE_PACK_SCALE}.0), 0.0, 1.0);
}
vec2 waveOrigin() {
  vec2 current = velocity(texture2D(u_current, v_texCoord));
  vec2 mid = v_texCoord - 0.5 * current * u_texelSize;
  // Height and vertical velocity share the same midpoint backtrace.
  if (!solid(mid)) current = velocity(sampleLinear(u_current, mid, u_resolution));
  vec2 from = v_texCoord - current * u_texelSize;
  return solid(from) ? v_texCoord : from;
}
float endAbsorption(vec2 p) {
  float endDistance = ${LENGTH / 2}.0 - abs(p.x);
  return 1.0 - smoothstep(0.22, 2.55, endDistance);
}
`;

const waveSource = `
float heightAt(vec2 uv, float center) {
  return solid(uv) ? center : waveValue(sampleLinear(u_height, uv, u_resolution).rg);
}
float waveForcing(vec2 p) {
  float center = riverCenter(p.x);
  float across = (p.y - center) / riverHalfWidth(p.x);
  float inlet = p.x + ${LENGTH / 2}.0 - 1.80;
  float alongBand = exp(-inlet * inlet * 1.05);
  float lateralBand = exp(-across * across * 2.40);
  float ripples = sin(u_time * 4.8 + across * 4.2) + 0.48 * sin(u_time * 7.6 - across * 5.4);
  float force = 0.82 * alongBand * lateralBand * ripples;

  for (int i = 0; i < ${rocks.length}; i++) {
    vec2 offset = (p - vec2(u_waveRocks[i * 4], u_waveRocks[i * 4 + 1]))
                / vec2(u_waveRocks[i * 4 + 2], u_waveRocks[i * 4 + 3]);
    if (abs(offset.x) > 3.2 || abs(offset.y) > 3.2) continue;
    vec2 bow = offset + vec2(1.32, 0.0);
    float bowPressure = exp(-dot(bow * vec2(1.35, 0.90), bow * vec2(1.35, 0.90)) * 3.25);
    vec2 behind = offset - vec2(1.30, 0.0);
    float shoulder = exp(-dot(behind, behind) * 2.05);
    float phase = u_time * 5.8 + float(i) * 1.9;
    force += bowPressure * (0.31 + 0.52 * sin(phase))
           + shoulder * (0.38 * sin(phase + offset.y * 2.4) - 0.19);
  }
  return force;
}
`;

export const shaders = {
  zero: {
    source: "gl_FragColor = packVelocity(vec2(0.0));",
    helpers: packed,
  },
  drive: {
    helpers: packed + mask + sampling + current,
    source: `
      if (solid(v_texCoord)) {
        gl_FragColor = packVelocity(vec2(0.0));
      } else {
        vec2 world = (v_texCoord - 0.5) * vec2(${LENGTH}.0, ${WIDTH}.0);
        vec2 value = velocity(texture2D(u_texture, v_texCoord));
        vec2 from = v_texCoord - value * u_texelSize;
        vec2 transported = solid(from) ? value * 0.45 : velocity(sampleLinear(u_texture, from, u_resolution));
        vec2 target = targetCurrent(world, u_time);
        float strength = max(u_prime, mix(0.077, 0.82, 1.0 - smoothstep(0.0, 0.05, v_texCoord.x)));
        gl_FragColor = packVelocity(mix(transported, target, strength));
      }
    `,
  },
  waveVelocity: {
    helpers: packed + mask + sampling + riverProfile + waveStep + waveSource,
    source: `
      if (solid(v_texCoord)) {
        gl_FragColor = packWave(0.0);
      } else {
        vec2 world = (v_texCoord - 0.5) * vec2(${LENGTH}.0, ${WIDTH}.0);
        vec2 from = waveOrigin();
        float height = heightAt(from, 0.0);
        vec2 dx = vec2(u_texelSize.x, 0.0);
        vec2 dz = vec2(0.0, u_texelSize.y);
        float laplacian = heightAt(from - dx, height) + heightAt(from + dx, height)
                        + heightAt(from - dz, height) + heightAt(from + dz, height)
                        - 4.0 * height;
        laplacian /= WAVE_DX * WAVE_DX;
        float speed = mix(SHALLOW_WAVE_SPEED, DEEP_WAVE_SPEED, smoothstep(0.1, 3.4, riverMargin(world)));
        float vertical = waveValue(sampleLinear(u_texture, from, u_resolution).rg);
        vertical += WAVE_DT * (speed * speed * laplacian + waveForcing(world));
        vertical *= exp(-WAVE_DT * (0.51 + 3.20 * endAbsorption(world)));
        gl_FragColor = packWave(clamp(vertical, -0.90, 0.90));
      }
    `,
  },
  waveHeight: {
    helpers: packed + mask + sampling + waveStep,
    source: `
      if (solid(v_texCoord)) {
        gl_FragColor = packWave(0.0);
      } else {
        vec2 world = (v_texCoord - 0.5) * vec2(${LENGTH}.0, ${WIDTH}.0);
        float height = waveValue(sampleLinear(u_texture, waveOrigin(), u_resolution).rg);
        float vertical = waveValue(texture2D(u_vertical, v_texCoord).rg);
        height += WAVE_DT * vertical;
        height *= exp(-WAVE_DT * (0.13 + 2.7 * endAbsorption(world)));
        gl_FragColor = packWave(clamp(height, -0.22, 0.22));
      }
    `,
  },
  curl: {
    source: `
      float curl = velocityAt(rightUV()).y - velocityAt(leftUV()).y
                - velocityAt(aboveUV()).x + velocityAt(belowUV()).x;
      gl_FragColor = vec4(packField(solid(v_texCoord) ? 0.0 : curl * 0.5), 0.0, 1.0);
    `,
    helpers: packed + stencil + mask + neighbors,
  },
  confine: {
    source: `
      float left = abs(field(texture2D(u_curl, leftUV()).rg));
      float right = abs(field(texture2D(u_curl, rightUV()).rg));
      float below = abs(field(texture2D(u_curl, belowUV()).rg));
      float above = abs(field(texture2D(u_curl, aboveUV()).rg));
      vec2 gradient = 0.5 * vec2(right - left, above - below);
      float curl = field(texture2D(u_curl, v_texCoord).rg);
      vec2 force = vec2(gradient.y, -gradient.x) * curl / (length(gradient) + 0.15);
      vec2 value = velocity(texture2D(u_texture, v_texCoord));
      gl_FragColor = packVelocity(solid(v_texCoord) ? vec2(0.0) : value + force * 0.16);
    `,
    helpers: packed + stencil + mask,
  },
  divergence: {
    source: `
      float divergence = velocityAt(rightUV()).x - velocityAt(leftUV()).x
                      + velocityAt(aboveUV()).y - velocityAt(belowUV()).y;
      gl_FragColor = vec4(packField(solid(v_texCoord) ? 0.0 : divergence * 0.5), 0.0, 1.0);
    `,
    helpers: packed + stencil + mask + neighbors,
  },
  pressure: {
    source: `
      float center = field(texture2D(u_texture, v_texCoord).rg);
      float sum = pressureAt(u_texture, leftUV(), center)
                + pressureAt(u_texture, rightUV(), center)
                + pressureAt(u_texture, belowUV(), center)
                + pressureAt(u_texture, aboveUV(), center);
      float divergence = field(texture2D(u_divergence, v_texCoord).rg);
      gl_FragColor = vec4(packField(solid(v_texCoord) ? 0.0 : (sum - divergence) * 0.25), 0.0, 1.0);
    `,
    helpers: packed + stencil + mask + pressureBoundary,
  },
  project: {
    source: `
      float center = field(texture2D(u_pressure, v_texCoord).rg);
      float left = pressureAt(u_pressure, leftUV(), center);
      float right = pressureAt(u_pressure, rightUV(), center);
      float below = pressureAt(u_pressure, belowUV(), center);
      float above = pressureAt(u_pressure, aboveUV(), center);
      vec2 value = velocity(texture2D(u_texture, v_texCoord)) - 0.5 * vec2(right - left, above - below);
      // Dampen fast jets before enforcing the solid boundaries.
      float speed = length(value);
      if (speed > 0.72) {
        float excess = speed - 0.72;
        value *= (0.72 + excess / (1.0 + excess * 1.34)) / speed;
      }
      if (solid(leftUV())) value.x = max(value.x, 0.0);
      if (solid(rightUV())) value.x = min(value.x, 0.0);
      if (solid(belowUV())) value.y = max(value.y, 0.0);
      if (solid(aboveUV())) value.y = min(value.y, 0.0);
      gl_FragColor = packVelocity(solid(v_texCoord) ? vec2(0.0) : value);
    `,
    helpers: packed + stencil + mask + pressureBoundary,
  },
};
