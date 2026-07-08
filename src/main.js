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
  var minZoom = 0.6, maxZoom = 14;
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

  // ---- Rendering ----
  function render(withRaster) {
    if (withRaster === undefined) {
      withRaster = !interacting && options.satellite && window.Raster.ready();
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    // Ocean disc
    ctx.beginPath(); path({ type: "Sphere" });
    ctx.fillStyle = COLOR.ocean; ctx.fill();

    var data = current();

    if (withRaster) {
      var rc = window.Raster.render(projection, W, H);
      if (rc) ctx.drawImage(rc, 0, 0, W, H);
    } else if (data) {
      // Vector land fill (also the stand-in while interacting in satellite mode)
      ctx.beginPath(); path(data.land);
      ctx.fillStyle = COLOR.land; ctx.fill();
    }

    if (options.graticule) {
      ctx.beginPath(); path(graticule);
      ctx.lineWidth = 0.5; ctx.strokeStyle = COLOR.graticule; ctx.stroke();
    }

    if (data) {
      // Coastlines (subtle) then internal borders (a touch stronger)
      ctx.beginPath(); path(data.coast);
      ctx.lineWidth = 0.6; ctx.strokeStyle = COLOR.coast; ctx.stroke();
      ctx.beginPath(); path(data.borders);
      ctx.lineWidth = 0.6; ctx.strokeStyle = COLOR.border; ctx.stroke();
    }

    // Sphere outline
    ctx.beginPath(); path({ type: "Sphere" });
    ctx.lineWidth = 1; ctx.strokeStyle = COLOR.sphere; ctx.stroke();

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

  // ---- Interaction: versor drag to rotate ----
  var v0, q0, r0, haveV0 = false;

  function dragStarted(event) {
    interacting = true;
    canvas.classList.add("dragging");
    r0 = projection.rotate();
    q0 = window.versor(r0);
    var inv = projection.invert([event.x, event.y]);
    if (inv) { v0 = window.versor.cartesian(inv); haveV0 = true; }
    else { haveV0 = false; }
  }

  function dragged(event) {
    if (!haveV0) return;
    var inv = projection.rotate(r0).invert([event.x, event.y]);
    if (!inv) return;
    var v1 = window.versor.cartesian(inv);
    var q1 = window.versor.multiply(q0, window.versor.delta(v0, v1));
    projection.rotate(window.versor.rotation(q1));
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
