// Tone math for the Light and Curve sections.
// Version 2 keeps every slider smooth and never reverses tones. Photos edited with version 1 keep it until they are updated.
export const LIGHT_KEYS = ['contrast', 'highlights', 'shadows', 'whites', 'blacks'];
export const REGION_KEYS = ['pHi', 'pLi', 'pDa', 'pSh'];
const uses = (p, keys) => keys.some((k) => p?.[k]);
// Color mixer version 2 chooses colors from smoothed color, so JPEG blocks and noise do not show. See mixSmooth in engine.js.
const usesMix = (p) => !!p?.points?.length || ['hue', 'sat', 'lum', 'bw'].some((k) => [0, 1, 2, 3, 4, 5, 6, 7].some((i) => p?.[k + i]));
// A recipe without a version was made with version 1 if it uses these controls. Otherwise it can start on version 2.
export const versionsOf = (p) => ({
  lightV: p?.lightV ?? (uses(p, LIGHT_KEYS) ? 1 : 2),
  curveV: p?.curveV ?? (uses(p, REGION_KEYS) ? 1 : 2),
  mixV: p?.mixV ?? (usesMix(p) ? 1 : 2),
  grainV: p?.grainV ?? (p?.grain ? 1 : 2),
  lbV: p?.lbV ?? (p?.lbAmount ? 1 : 2),
});
// Presets store only some settings. Add a version only where the preset sets something that depends on it.
export function stampPreset(p, builtin) {
  const o = { ...p };
  if (o.lightV == null && uses(o, LIGHT_KEYS)) o.lightV = builtin ? 2 : 1;
  if (o.curveV == null && uses(o, REGION_KEYS)) o.curveV = builtin ? 2 : 1;
  if (o.mixV == null && usesMix(o)) o.mixV = builtin ? 2 : 1;
  if (o.grainV == null && o.grain) o.grainV = builtin ? 2 : 1;
  if (o.lbV == null && o.lbAmount) o.lbV = builtin ? 2 : 1;
  return o;
}
const old = (p) => ((p.lightV ?? 1) < 2 && uses(p, LIGHT_KEYS)) || ((p.curveV ?? 1) < 2 && uses(p, REGION_KEYS));
export const isOldLight = (p) => old(p) || (p.masks || []).some((m) => old(m.p));
export function updateLight(p) {
  for (const q of [p, ...(p.masks || []).map((m) => m.p)]) q.lightV = q.curveV = 2;
}

// Region sliders. The split points say where one region hands over to the next.
export function regionCurve(p) {
  // Keep the split points in order with a gap, because a region of no width has no curve.
  const s1 = (p.pS1 ?? 25) / 100,
    s2 = Math.max((p.pS2 ?? 50) / 100, s1 + 0.05),
    s3 = Math.max((p.pS3 ?? 75) / 100, s2 + 0.05);
  const bumps = [
    [p.pSh, s1 * 0.52, s1 * 0.6],
    [p.pDa, (s1 + s2) / 2, (s2 - s1) * 0.7],
    [p.pLi, (s2 + s3) / 2, (s3 - s2) * 0.7],
    [p.pHi, 1 - (1 - s3) * 0.52, (1 - s3) * 0.6],
  ].filter((b) => b[0]);
  const N = 1024,
    raw = (x) =>
      x + bumps.reduce((a, [v, c, w]) => a + (v / 100) * 0.17 * Math.exp(-(((x - c) / w) ** 2)), 0) * Math.min(1, x * 8, (1 - x) * 8);
  // Rebuild the curve from its slope, holding the slope above zero, so tones can flatten but never swap order.
  const t = new Float64Array(N + 1);
  for (let i = 1; i <= N; i++) {
    const d = (raw(i / N) - raw((i - 1) / N)) * N;
    t[i] = t[i - 1] + (d > 0.3 ? d : 0.3 * Math.exp(d / 0.3 - 1)) / N;
  }
  return (x) => {
    const f = Math.min(1, Math.max(0, x)) * N,
      i = Math.min(N - 1, f | 0);
    return (t[i] + (t[i + 1] - t[i]) * (f - i)) / t[N];
  };
}

// GLSL used by the color stage. Expects hi, sh, wh, bk and contrast, all -1 to 1, and sat, enc1, dec and LW.
export const LIGHT_GLSL = `
  // Highlights and Shadows: one rising curve on the large-scale light. Wx is where white sits, display encoded.
  float lightMap(float y,float Wx){
   if(sh!=0.){ float t=sat(1.-y); y+=(sh>0.?1.7:.75)*sh*y*t*t*t*t; }
   if(hi<0.){ float h=-hi, u=max(y-.35,0.)/.65, uw=(Wx-.35)/.65, a=max(mix(1.,.9,h)-(Wx-h*.455*uw*uw/(1.+uw)),0.); y+=a*pow(sat(y/Wx),6.)-h*.455*u*u/(1.+u); }
   else if(hi>0.){ float z=min(y,1.); y+=hi*.9*z*z*z*(1.-z); if(hdrW>1.) y*=1.+hi*.45*smoothstep(.5,1.,y); }
   return y; }
  float lightGain(float x,float Wx){ if(hi==0.&&sh==0.) return 0.; x=max(x,1e-3); return log2(max(dec(vec3(lightMap(x,Wx))).x,1e-7)/dec(vec3(x)).x); }
  // Move a color from brightness y to y2. Lifting near black adds light instead of multiplying, so black does not band.
  vec3 setY(vec3 v,float y,float y2){ vec3 m=v*(max(y2,0.)/max(y,1e-4)); return y2<=y?m:mix(v+(y2-y),m,smoothstep(0.,.2,y)); }
  vec3 lightEnds(vec3 v){ float y=dot(v,LW), t=sat(1.-y), t3=t*t*t; float y2=y+wh*.22*pow(sat(y),2.2)+(bk<0.?bk*.16*pow(t,3.2):bk*(.07*t3*t3+.9*sat(y)*t3*t*t)); return setY(v,y,y2); }
  vec3 lightContrast(vec3 v){ vec3 z=clamp(v,0.,1.), cc; float k=1.+contrast*1.15;
   if(contrast>0.) cc=mix(z,mix(.5*pow(2.*z,vec3(k)),1.-.5*pow(2.-2.*z,vec3(k)),step(.5,z)),.62); else cc=z-contrast*.9*z*(1.-z)*(1.-2.*z);
   cc+=v-z; float y=dot(v,LW); return mix(setY(v,y,dot(cc,LW)),cc,.7); }
`;
// GLSL for the last pass. HDR photos carry light above 1. This folds it into a normal screen's range.
// peak: brightest light in the photo. sd: brightness, highlights and contrast of the standard version, -1 to 1.
export const SDR_GLSL = `
  vec3 toSdr(vec3 v,float peak,vec3 sd){ if(peak<=1.&&sd==vec3(0.)) return v; // nothing to fold: skip the decode and encode, whose rounding differs between graphics chips
   vec3 c=dec(v)*exp2(sd.x*1.5); float P=enc1(peak*exp2(sd.x*1.5)), m=max(max(c.r,c.g),c.b), x=enc1(m), k=.6+.28*sd.y;
   if(P>1.001&&x>k){ float r=((P-k)/(1.-k)-1.)/(P-k), l=dec(vec3(k+(x-k)/(1.+(x-k)*r))).x; c=mix(c*l/m,vec3(l),smoothstep(1.,P*1.1,x)*.4); }
   v=enc(c); if(sd.z!=0.){ vec3 z=clamp(v,0.,1.); v+=sd.z*.9*z*(1.-z)*(2.*z-1.); } return v; }
  // One color per stop above white, over a gray picture.
  vec3 hdrMapColor(vec3 v){ float l=dec(vec3(max(max(v.r,v.g),v.b))).x; if(l<=1.002) return vec3(clamp(dot(v,LW),0.,1.)*.6); float s=log2(l); return s<1.?vec3(1.,.85,.25):s<2.?vec3(1.,.5,.15):s<3.?vec3(.95,.2,.35):vec3(.7,.25,.95); }
`;

// The same recipe with everything from the curve onward switched off, to read what goes into the curve.
export const beforeCurve = (p) => {
  const q = { ...p, off: { ...p.off, curve: true, mixer: true, grade: true, glow: true }, masks: [] };
  return { ...q, look: null, mono: false, vibrance: 0, saturation: 0, vig: 0, grain: 0, cSh: 0 };
};
