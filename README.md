# River Flow

[Open the live demo](https://antoinemopa.github.io/river-flow/)

An isometric Three.js river with photo-textured soil, scanned rocks, and water shaded using the current. Scroll to turn the camera and reveal the live solver textures. Drag to pan. Pinch or hold Control or Command while scrolling to zoom. Click or tap the water to relaunch the boat. With the canvas focused, use the arrow keys to pan, plus and minus to zoom, and 0 to reset the view.

With Node.js 18 or newer, run these commands from this folder.

```sh
npm ci
npm run dev
```

Run `npm run build` to generate `dist/`. The demo needs WebGL for the fluid shaders and WebGL 2 for Three.js.

The solver advects velocity through a 234 × 108 grid. The banks and rocks are solid cells, and a pressure solve keeps the current out of them. Local forcing releases alternating vortices downstream of each rock, while vorticity confinement helps preserve the swirls as they move. The current runs at a reduced time scale, with additional damping in the fastest jets.


The surface effect comes from the standalone Rill study. The widened channel leaves room for several separate wakes across the bend. The river velocity field carries lightweight parcels past rocks. Their soft footprints accumulate into a foam texture, while larger bubbles render as reflective 3D domes and stay tangent while attached. Only the foam footprints fade before expiry.

## CC0 assets

- Soil color and normal maps. [Forest Ground 01](https://polyhaven.com/a/forrest_ground_01)
- Submerged gravel and wet-bank textures. [River Small Rocks](https://polyhaven.com/a/river_small_rocks)
- Scanned rocks. [Rock Moss Set 01](https://polyhaven.com/a/rock_moss_set_01)
- Lighting and water reflections. [Mossy Forest](https://polyhaven.com/a/mossy_forest)

All four assets are bundled locally under [Poly Haven’s CC0 license](https://polyhaven.com/license).
