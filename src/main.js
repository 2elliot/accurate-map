/*
 * main.js — the accurate-to-scale globe.
 *
 * Uses an orthographic projection: a view of the sphere from infinitely far away.
 * The point at the centre of the screen is tangent to the sphere, so scale is
 * exact there; distortion grows toward the limb as the surface curves away.
 * Dragging rotates the globe so any point can be brought to the true-scale centre.
 */
(function () {
  "use strict";

  var canvas = document.getElementById("globe");
  var ctx = canvas.getContext("2d");

  // ---- Colours (a dark ocean globe reads well over either page theme) ----
  var COLOR = {
    ocean: "#0f2b45",
    land: "#3d7f5c",
    coast: "rgba(255,255,255,0.30)",
    border: "rgba(255,255,255,0.42)",
    graticule: "rgba(255,255,255,0.12)",
    sphere: "rgba(255,255,255,0.55)"
  };

  var EARTH_RADIUS_KM = 6371;
  var NICE_KM = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000];

  // ---- State ----
  var dpr = 1, W = 0, H = 0;
  var zoom = 1;                 // scale multiplier over the fit-to-screen base
  var minZoom = 0.35, maxZoom = 14;
  var interacting = false;      // true during drag/zoom -> skip the raster layer
  var rasterTimer = null;

  var options = { satellite: false, graticule: true, detail: false };
  var initialRotate = [-12, -25]; // centre roughly on lon 12, lat 25

  var SPHERE = { type: "Sphere" };

  // Available projections. All are azimuthal (accurate at the tangent point that
  // sits at screen centre); they differ only in how the rest of the world is
  // flattened around it. "equidistant" is the default: scale is exactly true
  // along every radius from the centre. "orthographic" is the 3D-globe look.
  var PROJ = {
    equidistant:   { make: d3.geoAzimuthalEquidistant, clip: 168,  inset: 14 },
    stereographic: { make: d3.geoStereographic,        clip: 150,  inset: 14 },
    orthographic:  { make: d3.geoOrthographic,         clip: 90,   inset: 12 }
  };
  var projType = "equidistant";
  var projection, path;

  function buildProjection(rotate) {
    var cfg = PROJ[projType];
    projection = cfg.make().precision(0.3);
    if (cfg.clip != null) projection.clipAngle(cfg.clip);
    projection.rotate(rotate || initialRotate.slice());
    path = d3.geoPath(projection, ctx);
  }
  buildProjection();
  var graticule = d3.geoGraticule10();

  // ---- Map data, keyed by resolution ----
  var world = { "110m": null, "50m": null };

  function decode(topo) {
    var obj = topo.objects.countries;
    return {
      land: topojson.feature(topo, obj),                       // filled land
      coast: topojson.mesh(topo, obj),                         // all boundaries
      borders: topojson.mesh(topo, obj, function (a, b) { return a !== b; })
    };
  }

  function current() {
    return options.detail && world["50m"] ? world["50m"] : world["110m"];
  }

  // ---- Sizing / HiDPI ----
  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = W + "px";
    canvas.style.height = H + "px";
    applyProjection();
    render();
    scheduleRaster();
  }

  // Fit the whole sphere to the viewport (projection-agnostic), then keep the
  // centre fixed and apply the user's zoom on top of that base scale.
  function applyProjection() {
    var inset = PROJ[projType].inset;
    var savedRotate = projection.rotate();
    projection.fitExtent([[inset, inset], [W - inset, H - inset]], SPHERE);
    var base = projection.scale();
    projection.rotate(savedRotate).translate([W / 2, H / 2]).scale(base * zoom);
  }

  // Draw one copy of the world (land/imagery + graticule + borders), shifted by
  // (ox, oy) pixels. Used once for the globe, or many times for the tiled flat map.
  function drawWorld(ox, oy, data, rasterCanvas) {
    ctx.save();
    ctx.translate(ox, oy);

    if (rasterCanvas) {
      ctx.drawImage(rasterCanvas, 0, 0, W, H);
    } else if (data) {
      ctx.beginPath(); path(data.land);
      ctx.fillStyle = COLOR.land; ctx.fill();
    }

    if (options.graticule) {
      ctx.beginPath(); path(graticule);
      ctx.lineWidth = 0.5; ctx.strokeStyle = COLOR.graticule; ctx.stroke();
    }

    if (data) {
      ctx.beginPath(); path(data.coast);
      ctx.lineWidth = 0.6; ctx.strokeStyle = COLOR.coast; ctx.stroke();
      ctx.beginPath(); path(data.borders);
      ctx.lineWidth = 0.6; ctx.strokeStyle = COLOR.border; ctx.stroke();
    }

    ctx.restore();
  }

  // When zoomed out on a flat projection, repeat the world disc across the whole
  // viewport so it "loops" in every direction instead of floating in a void.
  // Returns the list of pixel offsets to draw the world at.
  function tileOffsets(flat) {
    if (!flat || zoom >= 0.999) return [[0, 0]];
    var b = path.bounds(SPHERE);
    var d = b[1][0] - b[0][0]; // disc diameter in px
    if (!isFinite(d) || d <= 1) return [[0, 0]];
    var nx = Math.min(6, Math.ceil((W / 2) / d) + 1);
    var ny = Math.min(6, Math.ceil((H / 2) / d) + 1);
    var offsets = [];
    for (var i = -nx; i <= nx; i++) {
      for (var j = -ny; j <= ny; j++) offsets.push([i * d, j * d]);
    }
    return offsets;
  }

  // ---- Rendering ----
  function render(withRaster) {
    if (withRaster === undefined) {
      withRaster = !interacting && options.satellite && window.Raster.ready();
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    var flat = projType !== "orthographic";

    // Ocean: fill the whole plane for a flat map; just the disc for the globe.
    ctx.fillStyle = COLOR.ocean;
    if (flat) {
      ctx.fillRect(0, 0, W, H);
    } else {
      ctx.beginPath(); path(SPHERE); ctx.fill();
    }

    var data = current();
    // Reproject the satellite image once, then reuse for every tile.
    var rasterCanvas = withRaster ? window.Raster.render(projection, W, H) : null;

    var offsets = tileOffsets(flat);
    for (var k = 0; k < offsets.length; k++) {
      drawWorld(offsets[k][0], offsets[k][1], data, rasterCanvas);
    }

    // Outline only makes sense for the single globe, not the tiled flat plane.
    if (!flat) {
      ctx.beginPath(); path(SPHERE);
      ctx.lineWidth = 1; ctx.strokeStyle = COLOR.sphere; ctx.stroke();
    }

    updateScaleBar();
  }

  // Render the (slower) satellite layer shortly after interaction stops.
  function scheduleRaster() {
    if (rasterTimer) clearTimeout(rasterTimer);
    if (!options.satellite || !window.Raster.ready()) return;
    rasterTimer = setTimeout(function () {
      interacting = false;
      render(true);
    }, 160);
  }

  // ---- Scale bar: true ground distance per pixel at the centre ----
  var scalebarEl = document.getElementById("scalebar");
  var scalebarBar = scalebarEl.querySelector(".scalebar__bar");
  var scalebarLabel = document.getElementById("scalebar-label");

  function updateScaleBar() {
    var a = projection.invert([W / 2, H / 2]);
    var b = projection.invert([W / 2 + 60, H / 2]);
    if (!a || !b) { scalebarEl.hidden = true; return; }
    var kmPerPixel = (d3.geoDistance(a, b) * EARTH_RADIUS_KM) / 60;
    if (!isFinite(kmPerPixel) || kmPerPixel <= 0) { scalebarEl.hidden = true; return; }

    // Pick a "nice" distance whose bar is a comfortable on-screen width.
    var targetPx = 120, best = NICE_KM[0], bestErr = Infinity;
    for (var i = 0; i < NICE_KM.length; i++) {
      var px = NICE_KM[i] / kmPerPixel;
      var err = Math.abs(px - targetPx);
      if (px >= 44 && px <= 220 && err < bestErr) { bestErr = err; best = NICE_KM[i]; }
    }
    var widthPx = best / kmPerPixel;
    scalebarEl.hidden = false;
    scalebarBar.style.width = Math.round(widthPx) + "px";
    scalebarLabel.textContent = best.toLocaleString("en-US") + " km";
  }

  // ---- Interaction: drag to re-centre (north stays up) ----
  // A free 3D trackball lets the map roll, so "up" drifts. Instead we drive only
  // longitude (yaw) and latitude (pitch) and pin roll to 0, so north is always up
  // and the latitude is clamped at the poles.
  var dragStart = null;

  function dragStarted(event) {
    interacting = true;
    canvas.classList.add("dragging");
    dragStart = { x: event.x, y: event.y, rotate: projection.rotate() };
  }

  function dragged(event) {
    if (!dragStart) return;
    var degPerPx = 57.29578 / projection.scale(); // true scale at the centre
    var lambda = dragStart.rotate[0] + (event.x - dragStart.x) * degPerPx;
    var phi = dragStart.rotate[1] - (event.y - dragStart.y) * degPerPx;
    phi = Math.max(-90, Math.min(90, phi));
    projection.rotate([lambda, phi, 0]);
    render(false);
  }

  function dragEnded() {
    canvas.classList.remove("dragging");
    interacting = false;
    render();
    scheduleRaster();
  }

  // ---- Interaction: wheel to zoom ----
  function onWheel(event) {
    event.preventDefault();
    var factor = Math.exp(-event.deltaY * 0.0015);
    var next = Math.max(minZoom, Math.min(maxZoom, zoom * factor));
    if (next === zoom) return;
    zoom = next;
    interacting = true;
    applyProjection();
    render(false);
    scheduleRaster();
  }

  // Initial layer state can be deep-linked via the URL hash, e.g.
  // #satellite, #detail, #nogrid (combine with commas: #satellite,detail).
  function applyHashState(sat, grat, detail) {
    var tokens = (location.hash || "").replace(/^#/, "").split(/[,&]/);
    tokens.forEach(function (tok) {
      switch (tok.trim().toLowerCase()) {
        case "satellite": options.satellite = true; sat.checked = true; break;
        case "detail": options.detail = true; detail.checked = true; break;
        case "nogrid": options.graticule = false; grat.checked = false; break;
        case "flat": case "equidistant": projType = "equidistant"; break;
        case "stereographic": case "trueshape": projType = "stereographic"; break;
        case "globe": case "orthographic": projType = "orthographic"; break;
        default:
          var m = tok.trim().match(/^z([0-9.]+)$/); // #z0.5 sets initial zoom
          if (m) zoom = Math.max(minZoom, Math.min(maxZoom, parseFloat(m[1])));
      }
    });
  }

  // ---- Wire up controls ----
  function initControls() {
    var sat = document.getElementById("toggle-satellite");
    var grat = document.getElementById("toggle-graticule");
    var detail = document.getElementById("toggle-detail");
    var reset = document.getElementById("reset-view");

    sat.disabled = true; // enabled once the texture is decoded
    sat.parentElement.title = "Loading imagery...";
    applyHashState(sat, grat, detail);
    buildProjection(); // rebuild in case the hash chose a projection

    var projSel = document.getElementById("projection");
    projSel.value = projType;
    projSel.addEventListener("change", function () {
      var rot = projection.rotate();
      projType = projSel.value;
      buildProjection(rot); // keep current centre when switching projection
      applyProjection();
      render();
      scheduleRaster();
    });

    sat.addEventListener("change", function () {
      options.satellite = sat.checked;
      render();
      scheduleRaster();
    });
    grat.addEventListener("change", function () {
      options.graticule = grat.checked; render();
    });
    detail.addEventListener("change", function () {
      options.detail = detail.checked;
      ensureDetail().then(function () { render(); });
    });
    reset.addEventListener("click", function () {
      zoom = 1;
      projection.rotate(initialRotate.slice());
      applyProjection();
      render();
      scheduleRaster();
    });

    d3.select(canvas).call(
      d3.drag()
        .on("start", dragStarted)
        .on("drag", dragged)
        .on("end", dragEnded)
    );
    canvas.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("resize", resize);
  }

  // Lazily fetch the high-detail (50m) dataset the first time it's requested.
  var detailPromise = null;
  function ensureDetail() {
    if (!options.detail || world["50m"]) return Promise.resolve();
    if (!detailPromise) {
      detailPromise = d3.json("./data/countries-50m.json").then(function (topo) {
        world["50m"] = decode(topo);
      });
    }
    return detailPromise;
  }

  // ---- Boot ----
  function hideLoading() {
    var el = document.getElementById("loading");
    el.classList.add("hidden");
    setTimeout(function () { el.remove(); }, 500);
  }

  function loadTexture() {
    var img = new Image();
    img.onload = function () {
      window.Raster.setSource(img);
      var sat = document.getElementById("toggle-satellite");
      sat.disabled = false;
      sat.parentElement.title = "";
      if (options.satellite) scheduleRaster();
    };
    img.onerror = function () {
      var sat = document.getElementById("toggle-satellite");
      sat.parentElement.title = "Imagery failed to load";
    };
    img.src = "./textures/earth.jpg";
  }

  function boot() {
    initControls();
    d3.json("./data/countries-110m.json").then(function (topo) {
      world["110m"] = decode(topo);
      resize();          // sizes canvas + first render
      hideLoading();
      loadTexture();     // decode imagery in the background
      ensureDetail().then(function () { render(); }); // if #detail was deep-linked
    }).catch(function (err) {
      var el = document.getElementById("loading");
      el.textContent = "Failed to load map data.";
      console.error(err);
    });
  }

  boot();
})();
