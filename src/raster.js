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

    // Restrict the scan to the globe's bounding box for speed.
    var t = projection.translate();
    var r = projection.scale();            // orthographic: radius in px == scale
    var cx = t[0], cy = t[1];
    var x0 = Math.max(0, Math.floor(cx - r));
    var x1 = Math.min(width, Math.ceil(cx + r));
    var y0 = Math.max(0, Math.floor(cy - r));
    var y1 = Math.min(height, Math.ceil(cy + r));
    var r2 = r * r;

    var invert = projection.invert;

    for (var y = y0; y < y1; y++) {
      var dy = y + 0.5 - cy;
      var rowOff = y * width;
      for (var x = x0; x < x1; x++) {
        var dx = x + 0.5 - cx;
        if (dx * dx + dy * dy > r2) continue; // outside the disc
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
