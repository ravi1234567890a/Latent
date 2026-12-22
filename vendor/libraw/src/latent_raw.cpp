// The RAW decoder behind Latent: LibRaw for reading and demosaicing, plus the steps after it.
// Everything after demosaicing stays unclipped and in floating point, so highlights and strong colors survive.
//   raw_open -> raw_info / raw_thumb -> raw_develop -> raw_sample -> raw_render
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>
#include <emscripten/emscripten.h>
#include "libraw/libraw.h"

static LibRaw *R = nullptr;
static std::string json;
static libraw_processed_image_t *mem = nullptr;
static uint16_t *outBuf = nullptr;
static float *smpBuf = nullptr;
static int outW = 0, outH = 0, dataErrors = 0;
static float norm = 1.f / 65535.f, clipAt[4] = {1, 1, 1, 1}, chroma[4] = {0, 0, 0, 0};

static void onDataError(void *, const char *, INT64) { dataErrors++; }

static void freeAll() {
  if (mem) LibRaw::dcraw_clear_mem(mem);
  mem = nullptr;
  free(outBuf);
  outBuf = nullptr;
  free(smpBuf);
  smpBuf = nullptr;
}

static inline uint16_t half(float v) {
  union { float f; uint32_t u; } x;
  x.f = v;
  uint32_t s = (x.u >> 16) & 0x8000, m = x.u & 0x7fffff;
  int e = int((x.u >> 23) & 255) - 112;
  if (e <= 0) return e < -10 ? s : uint16_t(s | ((m | 0x800000) >> (14 - e)));
  if (e >= 31) return uint16_t(s | 0x7bff);
  return uint16_t(s | (e << 10) | (m >> 13));
}

// ---------- hue / saturation tables from DNG and DCP profiles ----------
struct Table { const float *d; int h, s, v; bool srgbV; };

static inline void applyTable(const Table &T, float &r, float &g, float &b) {
  r = std::max(r, 0.f); g = std::max(g, 0.f); b = std::max(b, 0.f);
  const float v = std::max(r, std::max(g, b)), mn = std::min(r, std::min(g, b)), gap = v - mn;
  if (v <= 1e-7f) return;
  float h = 0;
  if (gap > 0) {
    h = r == v ? (g - b) / gap : g == v ? 2.f + (b - r) / gap : 4.f + (r - g) / gap;
    if (h < 0) h += 6.f;
  }
  const float s = gap / v, hf = h * T.h / 6.f, sf = s * (T.s - 1);
  float vf = 0;
  if (T.v > 1) {
    float e = std::min(v, 1.f);
    if (T.srgbV) e = e <= .0031308f ? 12.92f * e : 1.055f * powf(e, 1 / 2.4f) - .055f;
    vf = e * (T.v - 1);
  }
  const int h0 = std::min(int(hf), T.h - 1), h1 = (h0 + 1) % T.h, s0 = std::max(0, std::min(int(sf), T.s - 2)), v0 = T.v > 1 ? std::min(int(vf), T.v - 2) : 0;
  const float fh = hf - h0, fs = T.s > 1 ? sf - s0 : 0, fv = T.v > 1 ? vf - v0 : 0;
  float o[3] = {0, 0, 0};
  for (int k = 0; k < (T.v > 1 ? 2 : 1); k++)
    for (int i = 0; i < 2; i++)
      for (int j = 0; j < 2; j++) {
        const float w = (k ? fv : 1 - fv) * (i ? fh : 1 - fh) * (j ? fs : 1 - fs);
        if (w == 0) continue;
        const float *p = T.d + ((size_t(v0 + k) * T.h + (i ? h1 : h0)) * T.s + s0 + j) * 3;
        o[0] += w * p[0]; o[1] += w * p[1]; o[2] += w * p[2];
      }
  h += o[0] * (6.f / 360.f);
  if (h < 0) h += 6.f;
  if (h >= 6.f) h -= 6.f;
  const float S = std::min(s * o[1], 1.f), V = v * o[2];
  const int i = int(h);
  const float f = h - i, p = V * (1 - S), q = V * (1 - S * f), t = V * (1 - S * (1 - f));
  switch (i) {
    case 0: r = V; g = t; b = p; break;
    case 1: r = q; g = V; b = p; break;
    case 2: r = p; g = V; b = t; break;
    case 3: r = p; g = q; b = V; break;
    case 4: r = t; g = p; b = V; break;
    default: r = V; g = p; b = q;
  }
}

// ---------- highlights ----------
// A clipped channel is rebuilt from the other two, offset by the color found just around the clipped area.
// (The idea is the "opposed" reconstruction known from open-source RAW editors, written here from its description.)
static inline float opposed(const float *c, int k) {
  const float a = cbrtf(std::max(c[(k + 1) % 3], 0.f)), b = cbrtf(std::max(c[(k + 2) % 3], 0.f)), m = (a + b) * .5f;
  return m * m * m;
}
static void measureHighlights() {
  auto &S = R->imgdata.sizes;
  const int W = S.width, H = S.height, B = 16;
  double sum[3] = {0, 0, 0};
  double n[3] = {0, 0, 0};
  for (int y = 0; y + B <= H; y += B)
    for (int x = 0; x + B <= W; x += B) {
      int hit[3] = {0, 0, 0};
      for (int j = 0; j < B; j += 3)
        for (int i = 0; i < B; i += 3) {
          const ushort *p = R->imgdata.image[size_t(y + j) * W + x + i];
          for (int k = 0; k < 3; k++) hit[k] += p[k] * norm >= clipAt[k] * .98f;
        }
      if (!(hit[0] | hit[1] | hit[2])) continue;
      for (int j = 0; j < B; j += 3)
        for (int i = 0; i < B; i += 3) {
          const ushort *p = R->imgdata.image[size_t(y + j) * W + x + i];
          const float c[3] = {p[0] * norm, p[1] * norm, p[2] * norm};
          bool any = false;
          for (int k = 0; k < 3; k++) any |= c[k] >= clipAt[k] * .97f;
          if (any) continue;
          for (int k = 0; k < 3; k++)
            if (hit[k] && c[k] > clipAt[k] * .3f) {
              sum[k] += c[k] - opposed(c, k);
              n[k]++;
            }
        }
    }
  for (int k = 0; k < 3; k++) chroma[k] = n[k] > 40 ? float(sum[k] / n[k]) : 0.f;
}
static inline void rebuild(float *c) {
  const float a = c[0] / clipAt[0], b = c[1] / clipAt[1], d = c[2] / clipAt[2];
  if (a < .96f && b < .96f && d < .96f) return;
  float o[3];
  for (int k = 0; k < 3; k++) {
    const float t = std::min(std::max((c[k] / clipAt[k] - .96f) * 33.f, 0.f), 1.f);
    o[k] = t > 0 ? c[k] + t * std::max(opposed(c, k) + chroma[k] - c[k], 0.f) : c[k];
  }
  // Nothing left to go on when all three are clipped: settle on white instead of a color cast.
  float w = (std::min(a, std::min(b, d)) - .8f) * 5.f;
  if (w > 0) {
    w = std::min(w, 1.f);
    w = w * w * (3 - 2 * w);
    const float m = std::max(o[0], std::max(o[1], o[2]));
    for (int k = 0; k < 3; k++) o[k] += (m - o[k]) * w;
  }
  for (int k = 0; k < 3; k++) c[k] = o[k];
}

struct Job { const float *m1, *m2; Table hs, look; };
// m1: camera channels (white balanced) to linear ProPhoto, 3x4. m2: ProPhoto to linear sRGB, 3x3.
static inline void pixel(const Job &J, const ushort *p, int colors, float *o) {
  float r, g, b;
  if (colors == 1) r = g = b = p[0] * norm;
  else {
    float c[4] = {p[0] * norm, p[1] * norm, p[2] * norm, colors > 3 ? p[3] * norm : 0.f};
    if (colors == 3) rebuild(c);
    const float *m = J.m1;
    r = m[0] * c[0] + m[1] * c[1] + m[2] * c[2] + m[3] * c[3];
    g = m[4] * c[0] + m[5] * c[1] + m[6] * c[2] + m[7] * c[3];
    b = m[8] * c[0] + m[9] * c[1] + m[10] * c[2] + m[11] * c[3];
    if (J.hs.d) applyTable(J.hs, r, g, b);
    if (J.look.d) applyTable(J.look, r, g, b);
  }
  const float *n = J.m2;
  o[0] = n[0] * r + n[1] * g + n[2] * b;
  o[1] = n[3] * r + n[4] * g + n[5] * b;
  o[2] = n[6] * r + n[7] * g + n[8] * b;
}

static std::string esc(const char *s, size_t max) {
  std::string o;
  for (size_t i = 0; i < max && s[i]; i++) {
    const unsigned char c = s[i];
    if (c == '"' || c == '\\') { o += '\\'; o += char(c); }
    else if (c >= 32 && c < 127) o += char(c);
  }
  return o;
}
#define ESC(a) esc(a, sizeof(a))
static void add(const char *f, ...) {
  char b[512];
  va_list a;
  va_start(a, f);
  vsnprintf(b, sizeof b, f, a);
  va_end(a);
  json += b;
}
static double fin(double v) { return std::isfinite(v) ? v : 0; }

extern "C" {
EMSCRIPTEN_KEEPALIVE int raw_open(uint8_t *buf, int len) {
  freeAll();
  if (!R) R = new LibRaw();
  R->recycle();
  dataErrors = 0;
  R->set_dataerror_handler(onDataError, nullptr);
  R->imgdata.rawparams.max_raw_memory_mb = 3000;
  return R->open_buffer(buf, len);
}

EMSCRIPTEN_KEEPALIVE const char *raw_info() {
  auto &D = R->imgdata;
  auto &C = D.color;
  auto &S = D.sizes;
  auto &O = D.other;
  json = "{";
  add("\"make\":\"%s\",\"model\":\"%s\",", ESC(D.idata.make).c_str(), ESC(D.idata.model).c_str());
  add("\"nmake\":\"%s\",\"nmodel\":\"%s\",", ESC(D.idata.normalized_make).c_str(), ESC(D.idata.normalized_model).c_str());
  add("\"unique\":\"%s\",", ESC(C.UniqueCameraModel).c_str());
  add("\"lens\":\"%s\",\"lensMaker\":\"%s\",", ESC(D.lens.Lens).c_str(), ESC(D.lens.makernotes.Lens).c_str());
  add("\"w\":%d,\"h\":%d,\"flip\":%d,\"colors\":%d,\"filters\":%u,\"dng\":%u,\"foveon\":%u,", S.width, S.height, S.flip, D.idata.colors, D.idata.filters, D.idata.dng_version, D.idata.is_foveon);
  add("\"left\":%d,\"top\":%d,\"aspect\":%g,\"fujiRotated\":%d,", S.left_margin, S.top_margin, fin(S.pixel_aspect), R->is_fuji_rotated());
  add("\"inset\":[%d,%d,%d,%d],", S.raw_inset_crops[0].cleft, S.raw_inset_crops[0].ctop, S.raw_inset_crops[0].cwidth, S.raw_inset_crops[0].cheight);
  add("\"iso\":%g,\"shutter\":%.9g,\"aperture\":%g,\"focal\":%g,\"time\":%lld,", fin(O.iso_speed), fin(O.shutter), fin(O.aperture), fin(O.focal_len), (long long)O.timestamp);
  add("\"artist\":\"%s\",", ESC(O.artist).c_str());
  auto &G = O.parsed_gps;
  if (G.gpsparsed) add("\"gps\":[%.9g,%.9g],", fin((G.latitude[0] + G.latitude[1] / 60 + G.latitude[2] / 3600) * (G.latref == 'S' ? -1 : 1)), fin((G.longitude[0] + G.longitude[1] / 60 + G.longitude[2] / 3600) * (G.longref == 'W' ? -1 : 1)));
  add("\"colorSpace\":%d,", int(D.makernotes.common.ColorSpace));
  add("\"camMul\":[%g,%g,%g,%g],", fin(C.cam_mul[0]), fin(C.cam_mul[1]), fin(C.cam_mul[2]), fin(C.cam_mul[3]));
  add("\"baseline\":%g,", C.dng_levels.baseline_exposure > -100 ? fin(C.dng_levels.baseline_exposure) : 0.0);
  json += "\"camXyz\":[";
  for (int i = 0; i < 4; i++) for (int j = 0; j < 3; j++) add("%g%s", fin(C.cam_xyz[i][j]), i == 3 && j == 2 ? "]," : ",");
  json += "\"rgbCam\":[";
  for (int i = 0; i < 3; i++) for (int j = 0; j < 4; j++) add("%g%s", fin(C.rgb_cam[i][j]), i == 2 && j == 3 ? "]," : ",");
  add("\"thumb\":[%d,%d,%d]}", D.thumbnail.twidth, D.thumbnail.theight, int(D.thumbnail.tformat));
  return json.c_str();
}

// Best embedded JPEG. Returns its size; the bytes are at raw_thumb_ptr().
EMSCRIPTEN_KEEPALIVE int raw_thumb() {
  if (R->unpack_thumb() == LIBRAW_SUCCESS && R->imgdata.thumbnail.tformat == LIBRAW_THUMBNAIL_JPEG) return R->imgdata.thumbnail.tlength;
  auto &L = R->imgdata.thumbs_list;
  int best = -1;
  long area = 0;
  for (int i = 0; i < L.thumbcount && i < LIBRAW_THUMBNAIL_MAXCOUNT; i++) {
    if (R->unpack_thumb_ex(i) != LIBRAW_SUCCESS || R->imgdata.thumbnail.tformat != LIBRAW_THUMBNAIL_JPEG) continue;
    const long a = std::max(1L, long(R->imgdata.thumbnail.twidth) * R->imgdata.thumbnail.theight);
    if (a > area) { area = a; best = i; }
  }
  if (best >= 0 && R->unpack_thumb_ex(best) == LIBRAW_SUCCESS) return R->imgdata.thumbnail.tlength;
  return 0;
}
EMSCRIPTEN_KEEPALIVE const char *raw_thumb_ptr() { return R->imgdata.thumbnail.thumb; }
EMSCRIPTEN_KEEPALIVE int raw_errors() { return dataErrors; }

// Unpack, subtract black, white balance and demosaic. Leaves white-balanced camera color in imgdata.image.
EMSCRIPTEN_KEEPALIVE int raw_develop(int halfSize, int quality) {
  auto &P = R->imgdata.params;
  P.use_camera_wb = 1;
  P.output_color = 0;
  P.no_auto_bright = 1;
  P.highlight = 1;
  P.user_qual = quality;
  P.half_size = halfSize;
  int e = R->unpack();
  if (e) return e;
  R->free_image();
  e = R->dcraw_process();
  if (e) return e;
  auto &C = R->imgdata.color;
  // LibRaw scaled each channel so that the strongest multiplier reaches 65535. Bring green's clipping point back to 1.
  const float g = R->imgdata.idata.colors == 1 ? 1.f : std::max(C.pre_mul[1], 1e-6f);
  norm = 1.f / (65535.f * g);
  for (int k = 0; k < 4; k++) clipAt[k] = std::max(C.pre_mul[k] / g, 1e-3f);
  chroma[0] = chroma[1] = chroma[2] = 0;
  if (R->imgdata.idata.colors == 3 && !R->imgdata.idata.is_foveon) measureHighlights();
  if (R->imgdata.idata.is_foveon) clipAt[0] = clipAt[1] = clipAt[2] = 1e9f;
  return 0;
}
EMSCRIPTEN_KEEPALIVE float raw_clip(int k) { return clipAt[k]; }
EMSCRIPTEN_KEEPALIVE int raw_w() { return outW; }
EMSCRIPTEN_KEEPALIVE int raw_h() { return outH; }

static Job makeJob(const float *m, const float *hs, int h, int s, int v, const float *look, int lh, int ls, int lv, int enc) {
  return {m, m + 12, {hs, h, s, v, (enc & 1) != 0}, {look, lh, ls, lv, (enc & 2) != 0}};
}

// A small averaged version in linear sRGB floats, upright, for matching to the camera's preview.
EMSCRIPTEN_KEEPALIVE float *raw_sample(int cx, int cy, int cw, int ch, int nw, int nh, const float *m, const float *hs, int h, int s, int v, const float *look, int lh, int ls, int lv, int enc) {
  const Job J = makeJob(m, hs, h, s, v, look, lh, ls, lv, enc);
  const int W = R->imgdata.sizes.width, col = R->imgdata.idata.colors, flip = R->imgdata.sizes.flip;
  free(smpBuf);
  smpBuf = (float *)calloc(size_t(nw) * nh * 3, 4);
  const int gw = flip & 4 ? nh : nw, gh = flip & 4 ? nw : nh; // grid before turning upright
  for (int y = 0; y < gh; y++)
    for (int x = 0; x < gw; x++) {
      const int x0 = cx + int64_t(x) * cw / gw, x1 = std::max(x0 + 1, cx + int(int64_t(x + 1) * cw / gw)), y0 = cy + int64_t(y) * ch / gh, y1 = std::max(y0 + 1, cy + int(int64_t(y + 1) * ch / gh));
      const int sx = std::max(1, (x1 - x0) / 10), sy = std::max(1, (y1 - y0) / 10);
      float a[3] = {0, 0, 0}, o[3];
      int n = 0;
      for (int j = y0; j < y1; j += sy)
        for (int i = x0; i < x1; i += sx) {
          pixel(J, R->imgdata.image[size_t(j) * W + i], col, o);
          a[0] += o[0]; a[1] += o[1]; a[2] += o[2];
          n++;
        }
      int ox = flip & 1 ? gw - 1 - x : x, oy = flip & 2 ? gh - 1 - y : y;
      if (flip & 4) std::swap(ox, oy);
      float *q = smpBuf + (size_t(oy) * nw + ox) * 3;
      q[0] = a[0] / n; q[1] = a[1] / n; q[2] = a[2] / n;
    }
  return smpBuf;
}

// Final conversion to half-float RGBA in linear sRGB primaries, upright. Values may exceed 1.
EMSCRIPTEN_KEEPALIVE uint16_t *raw_render(int cx, int cy, int cw, int ch, const float *m, const float *hs, int h, int s, int v, const float *look, int lh, int ls, int lv, int enc) {
  const Job J = makeJob(m, hs, h, s, v, look, lh, ls, lv, enc);
  const int W = R->imgdata.sizes.width, col = R->imgdata.idata.colors, flip = R->imgdata.sizes.flip;
  outW = flip & 4 ? ch : cw;
  outH = flip & 4 ? cw : ch;
  free(outBuf);
  outBuf = (uint16_t *)malloc(size_t(cw) * ch * 8);
  if (!outBuf) return nullptr;
  // One call per row: browsers only switch to the fast version of a function at its next call.
  auto row = [&](int oy) __attribute__((noinline)) {
    uint16_t *q = outBuf + size_t(oy) * outW * 4;
    for (int ox = 0; ox < outW; ox++, q += 4) {
      int x = ox, y = oy;
      if (flip & 4) std::swap(x, y);
      if (flip & 2) y = ch - 1 - y;
      if (flip & 1) x = cw - 1 - x;
      float o[3];
      pixel(J, R->imgdata.image[size_t(cy + y) * W + cx + x], col, o);
      // Colors outside sRGB move toward gray at the same brightness, which keeps their hue.
      const float mn = std::min(o[0], std::min(o[1], o[2]));
      if (mn < 0) {
        const float l = .2126f * o[0] + .7152f * o[1] + .0722f * o[2];
        if (l <= 0) o[0] = o[1] = o[2] = 0;
        else { const float k = l / (l - mn); for (int c = 0; c < 3; c++) o[c] = std::max(0.f, l + (o[c] - l) * k); }
      }
      q[0] = half(o[0]); q[1] = half(o[1]); q[2] = half(o[2]); q[3] = 0x3c00;
    }
  };
  for (int oy = 0; oy < outH; oy++) row(oy);
  return outBuf;
}

// The first version of the app developed RAW files this way. Photos edited then keep their look through it.
EMSCRIPTEN_KEEPALIVE uint16_t *raw_legacy(int halfSize) {
  auto &P = R->imgdata.params;
  P.use_camera_wb = 1;
  P.output_bps = 16;
  P.no_auto_bright = 1;
  P.output_color = 1;
  P.highlight = 2;
  P.user_qual = 3;
  P.half_size = halfSize;
  if (R->unpack() || R->dcraw_process()) return nullptr;
  int e = 0;
  mem = R->dcraw_make_mem_image(&e);
  if (!mem) return nullptr;
  outW = mem->width;
  outH = mem->height;
  return (uint16_t *)mem->data;
}
EMSCRIPTEN_KEEPALIVE int raw_legacy_colors() { return mem ? mem->colors : 0; }
EMSCRIPTEN_KEEPALIVE void raw_free() {
  freeAll();
  delete R;
  R = nullptr;
}
}
