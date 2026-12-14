export const LENGTH = 52;
export const WIDTH = 24;
export const COLUMNS = 234;
export const ROWS = 108;
export const STEPS_PER_SECOND = 36;
export const FLOW_TIME_SCALE = 0.76;

const BEND = 1.84;
const BEND_FREQUENCY = 0.141;
const MEANDER = 0.62;
const MEANDER_FREQUENCY = 0.332;
const HALF_WIDTH = 7.65;
const WIDTH_VARIATION = 1.17;
const WIDTH_FREQUENCY = 0.205;

export function riverCenter(x) {
  return BEND * Math.sin(x * BEND_FREQUENCY) + MEANDER * Math.sin(x * MEANDER_FREQUENCY);
}

export function riverHalfWidth(x) {
  return HALF_WIDTH + WIDTH_VARIATION * Math.cos(x * WIDTH_FREQUENCY);
}

export const riverProfile = `
  float riverCenter(float x) {
    return ${BEND} * sin(x * ${BEND_FREQUENCY}) + ${MEANDER} * sin(x * ${MEANDER_FREQUENCY});
  }
  float riverHalfWidth(float x) {
    return ${HALF_WIDTH} + ${WIDTH_VARIATION} * cos(x * ${WIDTH_FREQUENCY});
  }
  float riverSlope(float x) {
    return ${BEND * BEND_FREQUENCY} * cos(x * ${BEND_FREQUENCY})
         + ${MEANDER * MEANDER_FREQUENCY} * cos(x * ${MEANDER_FREQUENCY});
  }
  float riverMargin(vec2 p) {
    return riverHalfWidth(p.x) - abs(p.y - riverCenter(p.x));
  }
`;

export const rocks = [
  { x: -19.8, offset: -3.10, rx: 1.38, rz: 1.19, height: 1.43 },
  { x: -14.2, offset: 2.57, rx: 0.79, rz: 0.63, height: 0.92 },
  { x: -8.8, offset: -1.26, rx: 1.11, rz: 0.94, height: 1.22 },
  { x: -1.0, offset: 2.62, rx: 1.42, rz: 1.14, height: 1.56 },
  { x: 5.9, offset: -3.31, rx: 0.93, rz: 0.71, height: 0.92 },
  { x: 12.0, offset: 3.76, rx: 1.19, rz: 0.96, height: 1.30 },
  { x: 18.6, offset: -1.87, rx: 1.25, rz: 1.00, height: 1.15 },
].map(rock => ({ ...rock, z: riverCenter(rock.x) + rock.offset }));

export function outsideWater(x, z) {
  return Math.abs(z - riverCenter(x)) >= riverHalfWidth(x);
}

export function rockAt(x, z) {
  return rocks.find(rock => ((x - rock.x) / rock.rx) ** 2 + ((z - rock.z) / rock.rz) ** 2 < 1);
}

export function createRandom(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
