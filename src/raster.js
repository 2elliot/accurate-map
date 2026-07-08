/*
 * raster.js — reproject an equirectangular (plate carrée) Earth image onto the
 * orthographic globe.
 *
 * The satellite image is a flat lon/lat grid. To paint it on the sphere we walk
 * every output pixel inside the globe's disc, invert it through the projection to
 * get a [lon, lat], and sample the source image there. This is O(pixels), so we
 * render at CSS-pixel resolution into an offscreen canvas and let the caller blit
 * it (scaled for HiDPI). It is only invoked when the globe is at rest, never
 * during an active drag — see main.js.
 */
(function (global) {
  "use strict";

  var SPHERE_GEOM = { type: "Sphere" };
  var source = null;         // { data: Uint8ClampedArray, w, h }
  var out = null;            // offscreen canvas we render into
  var outCtx = null;
  var outImage = null;       // reused ImageData

  // Draw the loaded <img> to an offscreen canvas once and cache its pixels.
  function setSource(image) {
    var c = document.createElement("canvas");
    c.width = image.naturalWidth;
    c.height = image.naturalHeight;
    var ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(image, 0, 0);
    var img = ctx.getImageData(0, 0, c.width, c.height);
    source = { data: img.data, w: c.width, h: c.height };
  }

  function ready() { return source !== null; }

  // Render the reprojected globe at CSS size (width × height) and return the
  // offscreen canvas. projection must already be configured for CSS pixels.
  function render(projection, width, height) {
    if (!source) return null;
    width = Math.max(1, Math.round(width));
    height = Math.max(1, Math.round(height));

    if (!out) {
      out = document.createElement("canvas");
      outCtx = out.getContext("2d");
    }
    if (out.width !== width || out.height !== height) {
      out.width = width;
      out.height = height;
      outImage = outCtx.createImageData(width, height);
    }

    var dst = outImage.data;
    dst.fill(0); // transparent everywhere; we only fill the disc

    var src = source.data, sw = source.w, sh = source.h;

    // Restrict the scan to the map's projected bounding box for speed. Works for
    // any projection (disc, circle, whatever); pixels outside the map invert to
    // null and are skipped.
    var b = d3.geoPath(projection).bounds(SPHERE_GEOM);
    var x0 = Math.max(0, Math.floor(b[0][0]));
    var y0 = Math.max(0, Math.floor(b[0][1]));
    var x1 = Math.min(width, Math.ceil(b[1][0]));
    var y1 = Math.min(height, Math.ceil(b[1][1]));
    if (!isFinite(x0) || !isFinite(y0) || !isFinite(x1) || !isFinite(y1)) {
      x0 = 0; y0 = 0; x1 = width; y1 = height;
    }

    var invert = projection.invert;

    for (var y = y0; y < y1; y++) {
      var rowOff = y * width;
      for (var x = x0; x < x1; x++) {
        var ll = invert([x + 0.5, y + 0.5]);
        if (!ll) continue;
        var lon = ll[0], lat = ll[1];

        // Map lon/lat to source pixel (equirectangular).
        var sx = ((lon + 180) / 360) * sw;
        var sy = ((90 - lat) / 180) * sh;
        sx = sx < 0 ? 0 : sx >= sw ? sw - 1 : sx | 0;
        sy = sy < 0 ? 0 : sy >= sh ? sh - 1 : sy | 0;

        var si = (sy * sw + sx) * 4;
        var di = (rowOff + x) * 4;
        dst[di]     = src[si];
        dst[di + 1] = src[si + 1];
        dst[di + 2] = src[si + 2];
        dst[di + 3] = 255;
      }
    }

    outCtx.putImageData(outImage, 0, 0);
    return out;
  }

  global.Raster = { setSource: setSource, ready: ready, render: render };
})(window);
