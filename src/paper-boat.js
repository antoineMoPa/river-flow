import * as THREE from "three";
import { LENGTH, riverCenter, riverHalfWidth, rocks } from "./river.js";
import { waterHeightAt } from "./wave-surface.js";

const START_X = -LENGTH / 2 + 7.4;
const HULL_CLEARANCE = 0.54;

function makePaperBoat() {
  const bow = [0.56, 0.17, 0];
  const stern = [-0.56, 0.17, 0];
  const keel = [0.0, -0.062, 0];
  const crown = [0.015, 0.39, 0];
  const bowPocket = [0.25, 0.035, 0];
  const sternPocket = [-0.27, 0.035, 0];
  const positions = [];
  const colors = [];
  const paper = new THREE.Color();

  function fold(a, b, c, tone) {
    positions.push(...a, ...b, ...c);
    paper.set(tone);
    for (let i = 0; i < 3; i++) colors.push(paper.r, paper.g, paper.b);
  }

  for (const side of [-1, 1]) {
    const foreRim = [0.20, 0.16, side * 0.235];
    const aftRim = [-0.22, 0.16, side * 0.235];
    const foreCrease = [0.25, 0.025, side * 0.095];
    const aftCrease = [-0.27, 0.025, side * 0.095];
    const midFold = [-0.025, 0.16, side * 0.23];

    // The triangular flaps meet at the raised centre crease.
    fold(bow, foreRim, foreCrease, "#f3e2b9");
    fold(foreRim, midFold, foreCrease, "#fff2cf");
    fold(midFold, aftRim, aftCrease, "#e3cc9e");
    fold(aftRim, stern, aftCrease, "#f5e5c1");
    fold(midFold, aftCrease, foreCrease, "#eedbb2");
    fold(bow, foreCrease, keel, "#cdb488");
    fold(foreCrease, aftCrease, keel, "#c8ae7f");
    fold(aftCrease, stern, keel, "#cdb488");

    // Recessed interior faces make the raised fold and open ends readable from above.
    fold(bow, foreRim, bowPocket, "#b9a381");
    fold(foreRim, crown, midFold, "#fff5d9");
    fold(foreRim, bowPocket, crown, "#e0caa6");
    fold(midFold, crown, aftRim, "#deca9f");
    fold(aftRim, crown, sternPocket, "#e6d4b3");
    fold(aftRim, sternPocket, stern, "#b6a181");
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    roughness: 0.94,
  }));
}

function makeContactShadow() {
  const geometry = new THREE.PlaneGeometry(1.48, 0.75).rotateX(-Math.PI / 2);
  return new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexShader: `
      varying vec2 v_uv;
      void main() {
        v_uv = uv * 2.0 - 1.0;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 v_uv;
      void main() {
        float distance = dot(v_uv, v_uv);
        float opacity = exp(-3.1 * distance) * (1.0 - smoothstep(0.32, 1.0, distance));
        gl_FragColor = vec4(0.017, 0.033, 0.036, 0.37 * opacity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  }));
}

function bankMargin(x, z) {
  return riverHalfWidth(x) - Math.abs(z - riverCenter(x)) - HULL_CLEARANCE;
}

export class PaperBoat {
  constructor(scene, current) {
    this.mesh = makePaperBoat();
    this.shadow = makeContactShadow();
    this.current = current;
    this.flow = new Float32Array(2);
    this.upcomingFlow = new Float32Array(2);
    this.contact = new Float32Array(2);
    scene.add(this.shadow, this.mesh);
    this.launch();
    this.draw(0);
  }

  launch(x = START_X, z = riverCenter(x) + 0.82) {
    if (Math.abs(x) > LENGTH / 2 - HULL_CLEARANCE || this.blocked(x, z)) return false;
    this.x = x;
    this.z = z;
    this.vx = 0;
    this.vz = 0;
    this.current.sample(x, z, this.flow);
    this.heading = Math.hypot(...this.flow) > 0.10 ? Math.atan2(-this.flow[1], this.flow[0]) : 0;
    return true;
  }

  blocked(x, z) {
    if (bankMargin(x, z) < 0) {
      const nx = bankMargin(x + 0.04, z) - bankMargin(x - 0.04, z);
      const nz = z > riverCenter(x) ? -0.08 : 0.08;
      const distance = Math.hypot(nx, nz);
      this.contact[0] = nx / distance;
      this.contact[1] = nz / distance;
      return true;
    }

    for (const rock of rocks) {
      const rx = rock.rx + HULL_CLEARANCE;
      const rz = rock.rz + HULL_CLEARANCE;
      const dx = (x - rock.x) / rx;
      const dz = (z - rock.z) / rz;
      if (dx * dx + dz * dz >= 1) continue;
      const nx = dx / rx;
      const nz = dz / rz;
      const distance = Math.hypot(nx, nz);
      this.contact[0] = distance > 0 ? nx / distance : -1;
      this.contact[1] = distance > 0 ? nz / distance : 0;
      return true;
    }
    return false;
  }

  step(dt) {
    this.current.sample(this.x, this.z, this.flow);
    const response = 1 - Math.exp(-5.6 * dt);
    this.vx += (this.flow[0] - this.vx) * response;
    this.vz += (this.flow[1] - this.vz) * response;

    let x = this.x + this.vx * dt;
    let z = this.z + this.vz * dt;
    const touchesObstacle = this.blocked(x, z);
    let canFloat = !touchesObstacle;
    if (touchesObstacle) {
      const [nx, nz] = this.contact;
      const towardObstacle = Math.min(0, this.vx * nx + this.vz * nz);
      this.vx -= towardObstacle * nx;
      this.vz -= towardObstacle * nz;
      x = this.x + this.vx * dt;
      z = this.z + this.vz * dt;
      canFloat = !this.blocked(x, z);
    }
    if (canFloat) {
      this.x = x;
      this.z = z;
    }

    if (Math.abs(this.x) > LENGTH / 2 - HULL_CLEARANCE) {
      this.launch();
      return;
    }
    // Translation has inertia. Steering uses the water beside and just ahead of the hull.
    let steerX = this.flow[0];
    let steerZ = this.flow[1];
    if (touchesObstacle) {
      steerX = this.vx;
      steerZ = this.vz;
    } else {
      const lookAhead = 0.58 / Math.max(Math.hypot(steerX, steerZ), 4);
      this.current.sample(this.x + steerX * lookAhead, this.z + steerZ * lookAhead, this.upcomingFlow);
      steerX = 0.76 * steerX + 0.24 * this.upcomingFlow[0];
      steerZ = 0.76 * steerZ + 0.24 * this.upcomingFlow[1];
    }

    const steerSpeed = Math.hypot(steerX, steerZ);
    if (steerSpeed > 0.1) {
      const turn = Math.atan2(-steerZ, steerX) - this.heading;
      const steeringRate = 7 + 2.4 * Math.min(3, steerSpeed);
      this.heading += Math.atan2(Math.sin(turn), Math.cos(turn)) * (1 - Math.exp(-steeringRate * dt));
    }
  }

  draw(time, heightBytes) {
    const surface = heightBytes ? waterHeightAt(heightBytes, this.x, this.z) : 0;
    const swell = time * 3.0 + this.x * 0.58 - this.z * 0.43;
    this.shadow.position.set(this.x, surface + 0.009, this.z);
    this.shadow.rotation.y = this.heading;
    this.mesh.position.set(this.x, surface + 0.042 + Math.sin(swell) * 0.013, this.z);
    this.mesh.rotation.set(Math.cos(swell * 0.78) * 0.047, this.heading, Math.sin(swell) * 0.055, "YXZ");
  }
}
