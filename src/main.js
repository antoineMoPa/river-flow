import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { Fluid } from "./fluid.js";
import { createScene } from "./scene.js";
import { RillWhitewater } from "./whitewater.js";
import { SurfaceCurrent } from "./surface-current.js";
import { PaperBoat } from "./paper-boat.js";
import { TextureViews } from "./texture-views.js";
import { waterHeightAt } from "./wave-surface.js";
import { FLOW_TIME_SCALE, STEPS_PER_SECOND } from "./river.js";
import "./style.css";

const canvas = document.querySelector("#river");
const status = document.querySelector("#status");
const stage = document.querySelector(".river-stage");
const scrollSection = document.querySelector(".river-scroll");
const gallery = document.querySelector(".texture-views");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const SIM_STEP = 1 / STEPS_PER_SECOND;
const SCROLL_TURN = Math.PI * 23 / 180;
const SCROLL_ZOOM = 1.18;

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

  const { scene, texture, heightTexture, water } = await createScene(renderer);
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
  let scrollProgress = 0;
  const cameraOffset = new THREE.Vector3();

  function updateTextures(velocity = fluid.readVelocity(), height = fluid.readHeight()) {
    texture.image.data.set(velocity);
    current.update(velocity);
    texture.needsUpdate = true;
    heightTexture.image.data.set(height);
    heightTexture.needsUpdate = true;
  }

  let firstSnapshot;
  for (let i = 0; i < 24; i++) {
    firstSnapshot = fluid.step(simTime, i === 23);
    simTime += SIM_STEP;
  }
  updateTextures(firstSnapshot.velocity, firstSnapshot.height);
  boat.draw(simTime, heightTexture.image.data);
  views.draw(firstSnapshot);
  whitewater.warmUp();
  water.uniforms.u_time.value = simTime;

  function updateScrollCamera() {
    const travel = scrollSection.clientHeight - stage.clientHeight;
    const distance = -scrollSection.getBoundingClientRect().top;
    const progress = reducedMotion.matches || travel <= 0 ? 0 : THREE.MathUtils.smoothstep(distance, 0, travel);
    if (progress === scrollProgress) return;

    // Apply just the scroll delta so manual panning and zooming carry through.
    const delta = progress - scrollProgress;
    cameraOffset.copy(camera.position).sub(controls.target);
    cameraOffset.applyAxisAngle(camera.up, SCROLL_TURN * delta);
    camera.position.copy(controls.target).add(cameraOffset);
    camera.zoom = THREE.MathUtils.clamp(camera.zoom * SCROLL_ZOOM ** delta, controls.minZoom, controls.maxZoom);
    scrollProgress = progress;
    camera.updateProjectionMatrix();
    controls.update();
    camera.updateMatrixWorld();
  }

  function resize() {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const aspect = width / height;
    const centerOffset = aspect < 0.9 ? 2.5 : 0.48;
    const viewHeight = Math.max(37, 65 / aspect);
    camera.left = -viewHeight * aspect / 2;
    camera.right = viewHeight * aspect / 2;
    camera.top = viewHeight / 2 + centerOffset;
    camera.bottom = -viewHeight / 2 + centerOffset;
    camera.updateProjectionMatrix();
    updateScrollCamera();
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
      if (refresh) updateTextures(snapshot?.velocity, snapshot?.height);
      if (snapshot) views.draw(snapshot);
      whitewater.step(SIM_STEP);
      boat.step(SIM_STEP);
      advanced = true;
    }
    if (advanced) whitewater.draw();

    water.uniforms.u_time.value = simTime;
    boat.draw(simTime, heightTexture.image.data);
    if (stageVisible) renderer.render(scene, camera);
  }

  const raycaster = new THREE.Raycaster();
  const surface = new THREE.Plane(new THREE.Vector3(0, 1, 0));
  const pointer = new THREE.Vector2();
  const point = new THREE.Vector3();
  const pointers = new Set();
  let tap;

  function launchAt(clientX, clientY) {
    const bounds = canvas.getBoundingClientRect();
    pointer.set(
      (clientX - bounds.left) * 2 / bounds.width - 1,
      1 - (clientY - bounds.top) * 2 / bounds.height,
    );
    raycaster.setFromCamera(pointer, camera);
    surface.constant = 0;
    if (!raycaster.ray.intersectPlane(surface, point)) return;
    // Refine the water-plane hit using the displayed height at that location.
    surface.constant = -waterHeightAt(heightTexture.image.data, point.x, point.z);
    if (raycaster.ray.intersectPlane(surface, point) && boat.launch(point.x, point.z)) {
      boat.draw(simTime, heightTexture.image.data);
      if (reducedMotion.matches) renderer.render(scene, camera);
    }
  }

  canvas.addEventListener("pointerdown", event => {
    pointers.add(event.pointerId);
    tap = pointers.size === 1 && event.button === 0
      ? { id: event.pointerId, x: event.clientX, y: event.clientY }
      : undefined;
  });
  canvas.addEventListener("pointermove", event => {
    if (tap?.id === event.pointerId && Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > 5) tap = undefined;
  });
  canvas.addEventListener("pointerup", event => {
    pointers.delete(event.pointerId);
    if (tap?.id !== event.pointerId) return;
    if (Math.hypot(event.clientX - tap.x, event.clientY - tap.y) <= 5) launchAt(event.clientX, event.clientY);
    tap = undefined;
  });
  for (const type of ["pointercancel", "lostpointercapture"]) {
    canvas.addEventListener(type, event => {
      pointers.delete(event.pointerId);
      if (tap?.id === event.pointerId) tap = undefined;
    });
  }

  controls.addEventListener("change", () => {
    if (reducedMotion.matches) renderer.render(scene, camera);
  });
  canvas.addEventListener("keydown", event => {
    if (event.key === "0") {
      controls.reset();
      scrollProgress = 0;
      updateScrollCamera();
    } else if (event.key === "+" || event.key === "=" || event.key === "-") {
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

  function updateMotion() {
    lastTime = 0;
    updateScrollCamera();
    renderer.setAnimationLoop(reducedMotion.matches ? null : render);
    if (reducedMotion.matches) renderer.render(scene, camera);
  }

  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  canvas.addEventListener("webglcontextlost", () => {
    renderer.setAnimationLoop(null);
    observer.disconnect();
    window.removeEventListener("scroll", updateScrollCamera);
    window.removeEventListener("resize", resize);
    reducedMotion.removeEventListener("change", updateMotion);
    controls.dispose();
    fluid.dispose();
    showError("The graphics context was interrupted. Reload the page to restart the river.");
  });
  window.addEventListener("resize", resize);
  window.addEventListener("scroll", updateScrollCamera, { passive: true });
  reducedMotion.addEventListener("change", updateMotion);
  resize();
  updateMotion();
}

start().catch(error => {
  showError("River Flow could not load. Check that WebGL is enabled and the scene assets are available.", error);
});
