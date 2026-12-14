import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { Fluid } from "./fluid.js";
import { createScene } from "./scene.js";
import { RillWhitewater } from "./whitewater.js";
import { SurfaceCurrent } from "./surface-current.js";
import { PaperBoat } from "./paper-boat.js";
import { TextureViews } from "./texture-views.js";
import { FLOW_TIME_SCALE, STEPS_PER_SECOND } from "./river.js";
import "./style.css";

const canvas = document.querySelector("#river");
const status = document.querySelector("#status");
const stage = document.querySelector(".river-stage");
const gallery = document.querySelector(".texture-views");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const SIM_STEP = 1 / STEPS_PER_SECOND;

function showError(message, error) {
  status.textContent = message;
  console.error(message, error);
}

async function start() {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.98;
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 180);
  camera.position.set(48, 48.23, 48);
  const controls = new OrbitControls(camera, canvas);
  canvas.style.touchAction = "pan-y";
  canvas.addEventListener("wheel", event => {
    if (!event.ctrlKey && !event.metaKey) event.stopImmediatePropagation();
  }, { capture: true, passive: true });
  controls.target.set(0, 0.23, 0);
  controls.enableRotate = false;
  controls.zoomToCursor = true;
  controls.minZoom = 0.63;
  controls.maxZoom = 8.0;
  controls.maxTargetRadius = 39;
  controls.keyPanSpeed = 23;
  controls.mouseButtons.LEFT = THREE.MOUSE.PAN;
  controls.touches.ONE = THREE.TOUCH.PAN;
  controls.touches.TWO = THREE.TOUCH.DOLLY_PAN;
  controls.listenToKeyEvents(canvas);
  controls.update();
  controls.saveState();

  const { scene, texture, water } = await createScene(renderer);
  const fluid = new Fluid();
  const current = new SurfaceCurrent();
  const views = new TextureViews(gallery, fluid.solidMask);
  const whitewater = new RillWhitewater(renderer, scene, water, current);
  const boat = new PaperBoat(scene, current);
  let lastTime = 0;
  let remainder = 0;
  let simTime = 0;
  let steps = 0;
  let stageVisible = true;
  let galleryVisible = false;

  function updateTexture(velocity = fluid.readVelocity()) {
    texture.image.data.set(velocity);
    current.update(velocity);
    texture.needsUpdate = true;
  }

  let firstSnapshot;
  for (let i = 0; i < 24; i++) {
    firstSnapshot = fluid.step(simTime, i === 23);
    simTime += SIM_STEP;
  }
  updateTexture(firstSnapshot.velocity);
  views.draw(firstSnapshot);
  whitewater.warmUp();
  water.uniforms.u_time.value = simTime;

  function resize() {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const aspect = width / height;
    const centerOffset = aspect < 0.9 ? 2.5 : 0.48;
    const viewHeight = Math.max(32, 56 / aspect);
    camera.left = -viewHeight * aspect / 2;
    camera.right = viewHeight * aspect / 2;
    camera.top = viewHeight / 2 + centerOffset;
    camera.bottom = -viewHeight / 2 + centerOffset;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    renderer.render(scene, camera);
  }

  function render(now) {
    const dt = lastTime ? Math.min(0.055, (now - lastTime) / 1000) : 0;
    lastTime = now;
    remainder += dt * FLOW_TIME_SCALE;

    let advanced = false;
    while (remainder >= SIM_STEP) {
      remainder -= SIM_STEP;
      simTime += SIM_STEP;
      const refresh = ++steps % 2 === 0;
      const snapshot = fluid.step(simTime, refresh && galleryVisible);
      if (refresh) updateTexture(snapshot?.velocity);
      if (snapshot) views.draw(snapshot);
      whitewater.step(SIM_STEP);
      boat.step(SIM_STEP);
      advanced = true;
    }
    if (advanced) whitewater.draw();

    water.uniforms.u_time.value = simTime;
    boat.draw(simTime);
    if (stageVisible) renderer.render(scene, camera);
  }

  controls.addEventListener("change", () => {
    if (reducedMotion.matches) renderer.render(scene, camera);
  });
  canvas.addEventListener("keydown", event => {
    if (event.key === "0") controls.reset();
    else if (event.key === "+" || event.key === "=" || event.key === "-") {
      event.preventDefault();
      const ratio = event.key === "-" ? 1 / 1.15 : 1.15;
      camera.zoom = THREE.MathUtils.clamp(camera.zoom * ratio, controls.minZoom, controls.maxZoom);
      camera.updateProjectionMatrix();
      controls.update();
      renderer.render(scene, camera);
    }
  });

  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.target === stage) stageVisible = entry.intersectionRatio > 0;
      else galleryVisible = entry.intersectionRatio > 0;
    }
  }, { threshold: 0.001 });
  observer.observe(stage);
  observer.observe(gallery);

  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  canvas.addEventListener("webglcontextlost", () => {
    renderer.setAnimationLoop(null);
    observer.disconnect();
    controls.dispose();
    fluid.dispose();
    showError("The graphics context was interrupted. Reload the page to restart the river.");
  });
  window.addEventListener("resize", resize);
  resize();
  renderer.setAnimationLoop(reducedMotion.matches ? null : render);
}

start().catch(error => {
  showError("River Flow could not load. Check that WebGL is enabled and the scene assets are available.", error);
});
