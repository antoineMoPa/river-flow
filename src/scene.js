import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { COLUMNS, ROWS, LENGTH, createRandom, riverCenter, riverHalfWidth, riverProfile, rocks } from "./river.js";
import { createWaterMaterial } from "./water.js";

const BANK_LIMIT = 14.1;
const SEGMENTS = 238;
const BASE_Y = -1.48;
const MATERIALS = `${import.meta.env.BASE_URL}materials/`;

async function loadMaterials(renderer) {
  const loader = new THREE.TextureLoader();
  const [soil, soilNormal, riverbed, riverbedNormal, environment, scans] = await Promise.all([
    loader.loadAsync(MATERIALS + "soil.jpg"),
    loader.loadAsync(MATERIALS + "soil-normal.jpg"),
    loader.loadAsync(MATERIALS + "riverbed.jpg"),
    loader.loadAsync(MATERIALS + "riverbed-normal.jpg"),
    new HDRLoader().loadAsync(MATERIALS + "forest.hdr"),
    new GLTFLoader().loadAsync(MATERIALS + "rocks/rock_moss_set_01_1k.gltf"),
  ]);

  for (const map of [soil, soilNormal, riverbed, riverbedNormal]) {
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  }
  soil.colorSpace = riverbed.colorSpace = THREE.SRGBColorSpace;
  environment.mapping = THREE.EquirectangularReflectionMapping;
  environment.minFilter = THREE.LinearMipmapLinearFilter;
  environment.generateMipmaps = true;

  const stones = [];
  for (const rock of scans.scene.children) {
    if (!rock.isMesh) continue;
    const geometry = rock.geometry.clone();
    geometry.center();
    geometry.computeBoundingBox();
    const size = geometry.boundingBox.getSize(new THREE.Vector3());
    stones.push({ geometry, size, material: rock.material });
  }
  return { soil, soilNormal, riverbed, riverbedNormal, environment, stones };
}

function surface(path, material, widthSteps, heightSteps, mapUV, reversed = false) {
  const positions = [];
  const uvs = [];
  const indices = [];
  for (let along = 0; along <= widthSteps; along++) {
    for (let across = 0; across <= heightSteps; across++) {
      const point = path(along / widthSteps, across / heightSteps);
      positions.push(...point);
      uvs.push(...mapUV(point));
      if (along && across) {
        const current = along * (heightSteps + 1) + across;
        const previous = current - heightSteps - 1;
        if (reversed) indices.push(previous - 1, current - 1, previous, current - 1, current, previous);
        else indices.push(previous - 1, previous, current - 1, current - 1, previous, current);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  return mesh;
}

function shore(x, side) {
  return riverCenter(x) + riverHalfWidth(x) * side;
}

function bankHeight(x, z) {
  const distance = Math.max(0, Math.abs(z - riverCenter(x)) - riverHalfWidth(x));
  const slope = 1 - Math.exp(-distance * 0.78);
  const terrain = 0.79 + 0.25 * Math.sin(0.48 * x + 0.71 * z) + 0.15 * Math.cos(1.05 * x - z * 0.84);
  const texture = 0.105 * Math.sin(x * 3.07 + z * 2.42) * Math.cos(z * 3.4 - x * 1.7);
  return -0.04 + slope * (terrain + texture);
}

function landPath(side, inlandStart, inlandEnd) {
  return (u, v) => {
    const x = (u - 0.5) * LENGTH;
    const z = THREE.MathUtils.lerp(shore(x, side), side * BANK_LIMIT, THREE.MathUtils.lerp(inlandStart, inlandEnd, v));
    return [x, bankHeight(x, z), z];
  };
}

function addSoil(scene, { soil, soilNormal, riverbed, riverbedNormal }) {
  const ground = new THREE.MeshStandardMaterial({
    color: "#a89d8b", map: soil, normalMap: soilNormal, normalScale: new THREE.Vector2(0.66, 0.66),
    roughness: 0.94, side: THREE.DoubleSide,
  });
  const gravel = new THREE.MeshStandardMaterial({
    color: "#aaa798", map: riverbed, normalMap: riverbedNormal, normalScale: new THREE.Vector2(0.77, 0.77),
    roughness: 0.81, side: THREE.DoubleSide,
  });

  // Blend the two photos by distance from the water, with an uneven wet margin.
  const bank = ground.clone();
  bank.onBeforeCompile = shader => {
    shader.uniforms.u_gravel = { value: riverbed };
    shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 v_bank;");
    shader.vertexShader = shader.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\nv_bank = position.xz;");
    shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `#include <common>\nvarying vec2 v_bank;\nuniform sampler2D u_gravel;\n${riverProfile}`);
    shader.fragmentShader = shader.fragmentShader.replace("#include <map_fragment>", `
      #include <map_fragment>
      float edge = -riverMargin(v_bank);
      float variation = 0.21 * sin(v_bank.x * 3.7 + v_bank.y * 1.7) + 0.14 * sin(v_bank.x * 7.6 - v_bank.y);
      float wet = 1.0 - smoothstep(0.05, 0.60, edge + variation * 0.22);
      float stones = 1.0 - smoothstep(0.35, 1.63 + variation, edge);
      vec3 pebble = texture2D(u_gravel, v_bank * 0.48).rgb * vec3(0.80, 0.77, 0.69);
      diffuseColor.rgb = mix(diffuseColor.rgb, pebble, stones * 0.94);
      diffuseColor.rgb *= 1.0 - wet * 0.38;
    `);
  };

  const horizonUV = ([x, , z]) => [x * 0.46, z * 0.46];
  for (const side of [-1, 1]) {
    scene.add(surface(landPath(side, 0, 1), bank, SEGMENTS, 26, horizonUV, side < 0));

    scene.add(surface((u, v) => {
      const x = (u - 0.5) * LENGTH;
      const z = side * BANK_LIMIT;
      return [x, THREE.MathUtils.lerp(BASE_Y, bankHeight(x, z), v), z];
    }, ground, SEGMENTS, 5, ([x, y]) => [x * 0.46, y * 0.52], side < 0));
  }

  for (const end of [-1, 1]) {
    scene.add(surface((u, v) => {
      const x = end * LENGTH / 2;
      const z = (u * 2 - 1) * BANK_LIMIT;
      return [x, THREE.MathUtils.lerp(BASE_Y, bankHeight(x, z), v), z];
    }, gravel, 90, 6, ([, y, z]) => [z * 0.49, y * 0.51], end < 0));
  }
}

function addRocks(scene, stones) {
  const random = createRandom(61742);
  const heroVariants = [0, 3, 1, 4, 2, 5, 0];
  rocks.forEach((rock, index) => {
    const { geometry, size, material } = stones[heroVariants[index]];
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(rock.x, rock.height * 0.12 - 0.05, rock.z);
    mesh.scale.set(rock.rx * 2.32 / size.x, rock.height * 1.34 / size.y, rock.rz * 2.25 / size.z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
  });

  for (let variant = 0; variant < stones.length; variant++) {
    const { geometry, size, material } = stones[variant];
    const mesh = new THREE.InstancedMesh(geometry, material, 77);
    const transform = new THREE.Object3D();
    for (let i = 0; i < mesh.count; i++) {
      const side = (i + variant) % 2 ? 1 : -1;
      const x = (random() - 0.5) * (LENGTH - 0.5);
      const z = shore(x, side) + side * (0.11 + 3.23 * random() ** 2.7);
      const radius = 0.065 + 0.45 * random() ** 2.7;
      transform.position.set(x, bankHeight(x, z) + radius * 0.047, z);
      transform.rotation.set((random() - 0.5) * 0.28, random() * 6.28, (random() - 0.5) * 0.21);
      transform.scale.set(radius * (1.5 + random()) / size.x, radius * (0.55 + random()) / size.y, radius * 1.9 / size.z);
      transform.updateMatrix();
      mesh.setMatrixAt(i, transform.matrix);
    }
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
  }
}

export async function createScene(renderer) {
  const scene = new THREE.Scene();
  const assets = await loadMaterials(renderer);
  scene.environment = assets.environment;
  scene.environmentIntensity = 0.78;
  scene.add(new THREE.HemisphereLight("#edf3ff", "#9a8571", 0.75));
  const sun = new THREE.DirectionalLight("#fff1db", 2.05);
  sun.position.set(-22, 32.6, 19.8);
  sun.castShadow = true;
  sun.shadow.camera.left = sun.shadow.camera.bottom = -33;
  sun.shadow.camera.right = sun.shadow.camera.top = 33;
  sun.shadow.camera.far = 100;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.00024;
  sun.shadow.normalBias = 0.035;
  scene.add(sun);

  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(88, 62), new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexShader: `
      varying vec2 v_uv;
      void main() { v_uv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
    `,
    fragmentShader: `
      varying vec2 v_uv;
      void main() {
        vec2 p = (v_uv - 0.5) * vec2(2.65, 3.45);
        float alpha = exp(-3.3 * dot(p, p)) * (1.0 - smoothstep(0.33, 0.50, max(abs(v_uv.x - 0.5), abs(v_uv.y - 0.5))));
        gl_FragColor = vec4(0.15, 0.17, 0.14, alpha * 0.53);
      }
    `,
  }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.set(0, BASE_Y - 0.03, 0.65);
  scene.add(shadow);

  addSoil(scene, assets);
  addRocks(scene, assets.stones);

  const texture = new THREE.DataTexture(new Uint8Array(COLUMNS * ROWS * 4), COLUMNS, ROWS);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  const heightTexture = new THREE.DataTexture(new Uint8Array(COLUMNS * ROWS * 4), COLUMNS, ROWS);
  heightTexture.minFilter = THREE.LinearFilter;
  heightTexture.magFilter = THREE.LinearFilter;
  const water = createWaterMaterial(texture, heightTexture, assets.environment, assets.riverbed);
  const waterMesh = surface((u, v) => {
    const x = (u - 0.5) * LENGTH;
    return [x, 0, THREE.MathUtils.lerp(shore(x, -1), shore(x, 1), v)];
  }, water, SEGMENTS, ROWS, () => [0, 0]);
  scene.add(waterMesh);
  return { scene, texture, heightTexture, water };
}
