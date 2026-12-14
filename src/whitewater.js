import * as THREE from "three";
import { COLUMNS, LENGTH, ROWS, STEPS_PER_SECOND, WIDTH, createRandom, riverCenter, riverHalfWidth, riverProfile, rockAt, rocks } from "./river.js";

const COUNT = 8000;
const RIM_THRESHOLD = 4.2;
const BUBBLE_UNIT = 0.038;
const CELLS_PER_UNIT = COLUMNS / LENGTH;
const FLOW_SCALE = STEPS_PER_SECOND / CELLS_PER_UNIT;
const CONTACT_CELL = 0.36;
const COLS = Math.ceil(LENGTH / CONTACT_CELL) + 2;
const ROWS_IN_HASH = Math.ceil(WIDTH / CONTACT_CELL) + 2;

const densityVertex = `
  attribute vec3 a_data;
  uniform vec2 u_extent;
  uniform float u_texelsPerUnit;
  varying float v_weight;
  void main() {
    gl_Position = vec4(position.xy * 2.0 / u_extent, 0.0, 1.0);
    gl_PointSize = u_texelsPerUnit * (6.0 + min(position.z, 5.0)) * 0.041;
    v_weight = 0.068 * min(a_data.x, a_data.y * 1.8);
  }
`;

const densityFragment = `
  varying float v_weight;
  void main() {
    vec2 q = gl_PointCoord * 2.0 - 1.0;
    float k = max(0.0, 1.0 - dot(q, q));
    gl_FragColor = vec4(1.0, 1.0, 1.0, v_weight * k * k);
  }
`;

const bubbleVertex = `
  attribute vec4 a_bubble;
  attribute float a_tone;
  uniform float u_size;
  varying vec3 v_world;
  varying vec3 v_normal;
  varying vec3 v_view;
  varying vec2 v_appearance;

  void main() {
    float radius = a_bubble.z * u_size * 0.5;
    float height = 0.68 + 0.23 * a_tone;
    vec3 shape = vec3(1.0, height, 1.0);
    v_world = vec3(a_bubble.x, 0.006, a_bubble.y) + position * radius * shape;
    v_normal = normal / shape;
    v_view = vec3(viewMatrix[0].z, viewMatrix[1].z, viewMatrix[2].z);
    v_appearance = vec2(a_bubble.w, a_tone);
    gl_Position = projectionMatrix * viewMatrix * vec4(v_world, 1.0);
  }
`;

const bubbleFragment = `
  varying vec3 v_world;
  varying vec3 v_normal;
  varying vec3 v_view;
  varying vec2 v_appearance;
  uniform sampler2D u_environment;
  uniform vec4 u_rocks[${rocks.length}];
  ${riverProfile}

  void main() {
    if (riverMargin(v_world.xz) < 0.0 || abs(v_world.x) > ${LENGTH / 2}.0) discard;
    for (int i = 0; i < ${rocks.length}; i++) {
      vec4 rock = u_rocks[i];
      vec2 offset = (v_world.xz - rock.xy) / rock.zw;
      if (dot(offset, offset) < 1.0) discard;
    }

    vec3 normal = v_normal / length(v_normal);
    float viewAngle = max(0.0, dot(normal, v_view));
    vec3 reflected = reflect(-v_view, normal);
    vec2 reflectionUV = vec2(atan(reflected.z, reflected.x) * 0.159154943 + 0.5,
                            asin(clamp(reflected.y, -1.0, 1.0)) * 0.318309886 + 0.5);
    vec3 environment = min(texture2D(u_environment, reflectionUV, 1.25).rgb, vec3(2.8));
    float fresnel = 0.024 + 0.976 * pow(1.0 - viewAngle, 4.6);
    float softbox = pow(max(0.0, dot(reflected, vec3(-0.50, 0.74, 0.45))), 36.0);
    float meniscus = 1.0 - smoothstep(0.02, 0.28, normal.y);
    vec3 body = mix(vec3(0.10, 0.25, 0.26), vec3(0.32, 0.55, 0.52), normal.y);
    vec3 color = mix(body, environment, 0.27 + fresnel * 0.58);
    color += vec3(0.80, 0.91, 0.91) * softbox * 0.66;
    float alpha = 0.09 + 0.53 * fresnel + 0.43 * softbox + 0.22 * meniscus;
    gl_FragColor = vec4(color, min(0.94, alpha) * v_appearance.x);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function inWater(x, z) {
  return Math.abs(x) < LENGTH / 2 && Math.abs(z - riverCenter(x)) < riverHalfWidth(x) && !rockAt(x, z);
}

function keyAt(x, z) {
  const column = Math.max(1, Math.min(COLS - 2, 1 + Math.floor((x + LENGTH / 2) / CONTACT_CELL)));
  const row = Math.max(1, Math.min(ROWS_IN_HASH - 2, 1 + Math.floor((z + WIDTH / 2) / CONTACT_CELL)));
  return row * COLS + column;
}

export class RillWhitewater {
  constructor(renderer, scene, water) {
    this.renderer = renderer;
    this.random = createRandom(48735);
    this.positions = new Float32Array(COUNT * 3);
    this.data = new Float32Array(COUNT * 3);
    this.velocity = new Float32Array(COLUMNS * ROWS * 2);
    this.anchors = new Int32Array(COUNT).fill(-1);
    this.generations = new Uint32Array(COUNT);
    this.attachedTo = new Uint32Array(COUNT);
    this.visible = new Uint8Array(COUNT);
    this.next = new Int32Array(COUNT);
    this.bins = new Int32Array(COLS * ROWS_IN_HASH);
    this.target = new THREE.WebGLRenderTarget(1040, 480, {
      depthBuffer: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    water.uniforms.u_foam.value = this.target.texture;

    this.densityGeometry = new THREE.BufferGeometry();
    this.densityGeometry.setAttribute("position", new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    this.densityGeometry.setAttribute("a_data", new THREE.BufferAttribute(this.data, 3).setUsage(THREE.DynamicDrawUsage));
    const density = new THREE.Points(this.densityGeometry, new THREE.ShaderMaterial({
      uniforms: {
        u_extent: { value: new THREE.Vector2(LENGTH, WIDTH) },
        u_texelsPerUnit: { value: this.target.width / LENGTH },
      },
      vertexShader: densityVertex,
      fragmentShader: densityFragment,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    }));
    density.frustumCulled = false;
    this.densityScene = new THREE.Scene();
    this.densityScene.add(density);
    this.densityCamera = new THREE.Camera();

    this.bubbleGeometry = new THREE.InstancedBufferGeometry();
    const dome = new THREE.SphereGeometry(1, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2);
    this.bubbleGeometry.setIndex(dome.index);
    this.bubbleGeometry.setAttribute("position", dome.attributes.position);
    this.bubbleGeometry.setAttribute("normal", dome.attributes.normal);
    this.bubbleInstances = new THREE.InstancedBufferAttribute(new Float32Array(COUNT * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.tones = new THREE.InstancedBufferAttribute(new Float32Array(COUNT), 1).setUsage(THREE.DynamicDrawUsage);
    this.bubbleGeometry.setAttribute("a_bubble", this.bubbleInstances);
    this.bubbleGeometry.setAttribute("a_tone", this.tones);
    const bubbles = new THREE.Mesh(this.bubbleGeometry, new THREE.ShaderMaterial({
      uniforms: {
        u_size: { value: BUBBLE_UNIT },
        u_environment: water.uniforms.u_environment,
        u_rocks: water.uniforms.u_rocks,
      },
      vertexShader: bubbleVertex,
      fragmentShader: bubbleFragment,
      transparent: true,
      depthWrite: false,
    }));
    bubbles.frustumCulled = false;
    bubbles.renderOrder = 2;
    scene.add(bubbles);

    for (let i = 0; i < COUNT; i++) {
      this.seed(i, true);
      this.data[3 * i + 1] *= this.random();
    }
  }

  setVelocity(bytes) {
    for (let k = 0, i = 0; k < bytes.length; k += 4, i += 2) {
      this.velocity[i] = (bytes[k] * 255 + bytes[k + 1] - 32512) * 0.002 * FLOW_SCALE;
      this.velocity[i + 1] = (bytes[k + 2] * 255 + bytes[k + 3] - 32512) * 0.002 * FLOW_SCALE;
    }
  }

  seed(index, spreadAcrossRiver = false) {
    const i = index * 3;
    const random = this.random;
    const source = random();
    let life = 1.2 + random() * 4;
    let diameter = 1 + random() * 2.4;
    let x;
    let z;
    if (source < 0.78) {
      const rock = rocks[Math.floor(random() * rocks.length)];
      const angle = (random() < 0.5 ? -1 : 1) * (0.26 + random() * 2.78);
      const radius = 1.08 + random() ** 1.55 * 0.40;
      x = rock.x + Math.cos(angle) * rock.rx * radius;
      z = rock.z + Math.sin(angle) * rock.rz * radius;
      life *= source < 0.31 ? 0.36 : 1;
      diameter += random() * 2;
    }
    if (x === undefined || !inWater(x, z)) {
      x = spreadAcrossRiver || source >= 0.89 ? (random() - 0.5) * (LENGTH - 0.3) : -LENGTH / 2 + 0.19 + random() * 0.31;
      z = riverCenter(x) + (random() - 0.5) * riverHalfWidth(x) * 1.79;
      if (rockAt(x, z)) {
        x = -LENGTH / 2 + 0.19 + random() * 0.31;
        z = riverCenter(x) + (random() - 0.5) * riverHalfWidth(x) * 1.79;
      }
    }
    if (!inWater(x, z)) z = riverCenter(x);
    if (random() < 0.09) diameter += random() ** 3 * 3.5;
    if (diameter > 5.4) life = Math.min(life, 0.4 + random() * 0.5);
    this.positions.set([x, z, diameter], i);
    this.data.set([0, life, random()], i);
    this.generations[index]++;
    this.anchors[index] = -1;
  }

  step(dt) {
    const width = COLUMNS;
    const field = this.velocity;
    for (let i = 0; i < this.positions.length; i += 3) {
      const x = this.positions[i];
      const z = this.positions[i + 1];
      const life = this.data[i + 1] - dt;
      if (life <= 0 || !inWater(x, z)) {
        this.seed(i / 3);
        continue;
      }

      const gx = Math.max(0, Math.min(width - 1.001, (x / LENGTH + 0.5) * width - 0.5));
      const gz = Math.max(0, Math.min(ROWS - 1.001, (z / WIDTH + 0.5) * ROWS - 0.5));
      const column = Math.floor(gx);
      const row = Math.floor(gz);
      const u = gx - column;
      const v = gz - row;
      const a = (row * width + column) * 2;
      const b = a + width * 2;
      const travel = dt * (0.87 + this.data[i + 2] * 0.16);
      const nextX = x + travel * ((field[a] * (1 - u) + field[a + 2] * u) * (1 - v) + (field[b] * (1 - u) + field[b + 2] * u) * v);
      const nextZ = z + travel * ((field[a + 1] * (1 - u) + field[a + 3] * u) * (1 - v) + (field[b + 1] * (1 - u) + field[b + 3] * u) * v);

      if (Math.abs(nextX) >= LENGTH / 2) {
        this.seed(i / 3);
        continue;
      }
      if (inWater(nextX, nextZ)) {
        this.positions[i] = nextX;
        this.positions[i + 1] = nextZ;
      }
      this.data[i] = Math.min(1, this.data[i] + dt * 9);
      this.data[i + 1] = life;
    }
  }

  blocker(x, z, radius, skip) {
    const center = keyAt(x, z);
    for (let row = center - COLS; row <= center + COLS; row += COLS) {
      for (let k = row - 1; k <= row + 1; k++) {
        for (let j = this.bins[k]; j >= 0; j = this.next[j]) {
          if (j === skip) continue;
          const base = j * 3;
          const minDistance = radius + this.positions[base + 2] * BUBBLE_UNIT * 0.5;
          if ((x - this.positions[base]) ** 2 + (z - this.positions[base + 1]) ** 2 < minDistance ** 2) return j;
        }
      }
    }
    return -1;
  }

  resolveContacts() {
    this.bins.fill(-1);
    let bubbleCount = 0;
    for (let j = 0; j < COUNT; j++) {
      const i = j * 3;
      const diameter = this.positions[i + 2];
      this.visible[j] = 0;
      if (diameter < RIM_THRESHOLD || this.data[i] === 0) continue;

      const radius = diameter * BUBBLE_UNIT * 0.5;
      let x = this.positions[i];
      let z = this.positions[i + 1];
      let anchor = this.anchors[j];
      if (anchor < 0 || this.generations[anchor] !== this.attachedTo[j] || !this.visible[anchor]) {
        anchor = this.blocker(x, z, radius, -1);
      }

      if (anchor >= 0) {
        const base = anchor * 3;
        const cx = this.positions[base];
        const cz = this.positions[base + 1];
        const tangent = radius + this.positions[base + 2] * BUBBLE_UNIT * 0.5 + 0.0002;
        const heading = Math.atan2(z - cz, x - cx);
        let free = false;
        for (let n = 0; n < 24; n++) {
          const angle = heading + (n % 2 ? n + 1 : -n) * Math.PI / 24;
          x = cx + tangent * Math.cos(angle);
          z = cz + tangent * Math.sin(angle);
          if (inWater(x, z) && this.blocker(x, z, radius, anchor) < 0) {
            free = true;
            break;
          }
        }
        if (!free) continue; // Crowded parcels still contribute to the density pass.
        this.positions[i] = x;
        this.positions[i + 1] = z;
        this.attachedTo[j] = this.generations[anchor];
      }
      this.anchors[j] = anchor;
      this.visible[j] = 1;
      const key = keyAt(x, z);
      this.next[j] = this.bins[key];
      this.bins[key] = j;
      this.bubbleInstances.setXYZW(bubbleCount, x, z, diameter, this.data[i]);
      this.tones.setX(bubbleCount, this.data[i + 2]);
      bubbleCount++;
    }
    this.bubbleGeometry.instanceCount = bubbleCount;
    this.bubbleInstances.needsUpdate = true;
    this.tones.needsUpdate = true;
  }

  draw() {
    this.resolveContacts();
    this.densityGeometry.attributes.position.needsUpdate = true;
    this.densityGeometry.attributes.a_data.needsUpdate = true;
    const previous = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.target);
    this.renderer.render(this.densityScene, this.densityCamera);
    this.renderer.setRenderTarget(previous);
  }

  warmUp() {
    for (let i = 0; i < 79; i++) this.step(1 / STEPS_PER_SECOND);
    this.draw();
  }
}
