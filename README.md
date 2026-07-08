Vibe coded for fun :)

# Accurate Map

An interactive **true-to-scale map**. Whatever sits at the centre of the screen is
rendered at accurate scale; everything else stretches the farther it is from the
centre. Drag to re-centre, scroll to zoom, and toggle between clean country
outlines and NASA satellite imagery.

Live at **https://elliotd.net/accurate-map/**

## How it works

The map uses an **azimuthal projection** (via [`d3-geo`](https://d3js.org/))
centred on the middle of the screen. That centre point is the tangent point, so
scale is accurate there; distortion grows with distance from it. Panning re-centres
the projection, so any place can be brought to the true-scale centre. Dragging is
constrained to keep **north up** (yaw + pitch only, no roll). A live **scale bar**
reports the real ground distance per pixel at the centre of the view.

On the flat projections, zooming out **tiles the world across the whole viewport**
so it repeats in every direction rather than floating alone in a void.

Three projections are selectable:

- **Flat · equal distance** (default) — azimuthal equidistant. The world is laid
  out flat and scale is exactly true along every radius from the centre.
- **Flat · true shape** — stereographic. Flat, with shapes correct near the centre
  (scale grows outward).
- **Globe (sphere)** — orthographic. The 3D-globe view of a single hemisphere.

- **Vector layer:** Natural Earth country boundaries, always available.
- **Satellite layer (toggle):** an equirectangular NASA Blue Marble image
  reprojected onto the sphere per-pixel. It renders when the globe is at rest;
  during a drag only the (cheap) vector layer is drawn, so panning stays smooth.

Everything is a plain static site — no build step, no CDN. Libraries are vendored
in `vendor/`.

## Project layout

```
index.html            Page shell, canvas, controls, attribution
styles.css            Layout + light/dark theming
src/main.js           Projection, render loop, drag/zoom, scale bar
src/raster.js         Equirectangular -> azimuthal reprojection
vendor/               d3, topojson-client, versor (pinned, vendored)
data/                 world-atlas TopoJSON (110m default, 50m high-detail)
textures/earth.jpg    NASA Blue Marble equirectangular imagery
.nojekyll             Serve files as-is on GitHub Pages
```

## Running locally

`file://` can't `fetch()` the data, so serve the folder over HTTP:

```sh
# any static server works
python -m http.server 8000
# then open http://localhost:8000/
```

## Deploying (GitHub Pages project page)

This repo is a **project page** under the `elliotd.net` GitHub Pages user site, so
it is served at `elliotd.net/accurate-map/` automatically — no `CNAME` file and no
base-path config are needed (all asset paths are relative).

1. Push this repo (public) to the same account that owns the `*.github.io` user
   site with the `elliotd.net` custom domain.
2. Repo **Settings -> Pages ->** Source: *Deploy from a branch*, Branch: `main`,
   Folder: `/ (root)`.
3. Wait ~1-2 min for the first build, then visit
   `https://elliotd.net/accurate-map/`.

## Data sources & licenses

- **Boundaries:** [Natural Earth](https://www.naturalearthdata.com/) via the
  [`world-atlas`](https://github.com/topojson/world-atlas) TopoJSON — public domain.
- **Imagery:** NASA Blue Marble ("Whole world - land and oceans"),
  [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Whole_world_-_land_and_oceans.jpg)
  — public domain (NASA).
- **Libraries:** [d3](https://d3js.org/), [topojson-client](https://github.com/topojson/topojson-client),
  [versor](https://github.com/Fil/versor) — ISC/BSD.

## Possible follow-ups

- WebGL / three.js textured sphere for full-resolution imagery during drag.
- Search / geocoding to jump to a place.
- Pinch-to-zoom on touch devices; day/night terminator; distortion (Tissot) overlay.
