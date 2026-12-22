// GLSL for the editing engine. Working space: scene-linear sRGB primaries, half float.
import { LIGHT_GLSL, SDR_GLSL } from './light-tone.js';
export const VS = `#version 300 es
in vec2 p; out vec2 uv; void main(){ uv=p*.5+.5; gl_Position=vec4(p,0.,1.); }`;
const H = `#version 300 es
precision highp float; precision highp sampler3D; in vec2 uv; out vec4 o;
const vec3 LW=vec3(.2126,.7152,.0722);
float sat(float x){return clamp(x,0.,1.);}
vec3 enc(vec3 c){ vec3 s=sign(c); c=abs(c); return s*mix(12.92*c,1.055*pow(max(c,1e-7),vec3(1./2.4))-.055,step(.0031308,c)); }
vec3 dec(vec3 c){ vec3 s=sign(c); c=abs(c); return s*mix(c/12.92,pow((c+.055)/1.055,vec3(2.4)),step(.04045,c)); }
float enc1(float x){return enc(vec3(x)).x;}
`;
const LAB = `
vec3 cbrt3(vec3 x){return sign(x)*pow(abs(x),vec3(1./3.));}
vec3 toLab(vec3 c){ vec3 l=vec3(dot(c,vec3(.4122214708,.5363325363,.0514459929)),dot(c,vec3(.2119034982,.6806995451,.1073969566)),dot(c,vec3(.0883024619,.2817188376,.6299787005))); l=cbrt3(l);
 return vec3(dot(l,vec3(.2104542553,.7936177850,-.0040720468)),dot(l,vec3(1.9779984951,-2.4285922050,.4505937099)),dot(l,vec3(.0259040371,.7827717662,-.8086757660)));}
vec3 toRgb(vec3 c){ vec3 l=vec3(c.x+.3963377774*c.y+.2158037573*c.z,c.x-.1055613458*c.y-.0638541728*c.z,c.x-.0894841775*c.y-1.2914855480*c.z); l=l*l*l;
 return vec3(dot(l,vec3(4.0767416621,-3.3077115913,.2309699292)),dot(l,vec3(-1.2684380046,2.6097574011,-.3413193965)),dot(l,vec3(-.0041960863,-.7034186147,1.7076147010)));}
`;
// Lens mapping shared by the geometry pass. Mirrors geometry.js.
export const FS = {
  // Source tile: lens vignetting and fringe correction. rect = source uv window.
  base:
    H +
    LAB +
    `uniform sampler2D src; uniform vec4 rect; uniform vec2 ca; uniform vec3 vg; uniform float vgm; uniform vec2 dims; uniform float lod; uniform bool linearSrc; uniform vec3 df; uniform vec2 px,dfh; uniform float vgA,dfr; uniform sampler2D dn; uniform float dnA;
  vec3 S(vec2 u){ vec3 c=textureLod(src,u,lod).rgb; if(dnA>0.){ vec3 d=textureLod(dn,u,lod).rgb,r=c-d; float g=dot(r,LW); c=d+vec3(g)*(1.-dnA)+(r-g)*(1.-min(1.,dnA*1.6)); } return c; }
  void main(){ vec2 u=rect.xy+uv*rect.zw; vec2 q=(u-.5)*dims; vec3 c;
   c.g=S(u).g; vec2 r=.5+q*ca.x/dims, b=.5+q*ca.y/dims; c.r=S(r).r; c.b=S(b).b;
   float r2=dot(q,q)/(.25*dot(dims,dims)); float g=1.+(vg.x*r2+vg.y*r2*r2+vg.z*r2*r2*r2)*vgA; c/=max(g,.12);
   if(vgm!=0.) c*=1.+vgm*smoothstep(0.,1.,r2)*1.6;
   if(df.x+df.y+df.z>0.){ vec3 a=vec3(0.); float e=0.; for(int i=0;i<8;i++){ float t=float(i)*.785398; vec3 s=S(u+vec2(cos(t),sin(t))*px*dfr); a+=s; e=max(e,abs(dot(s-c,LW))); } a/=8.;
     float l=dot(c,LW), edge=smoothstep(.04,.25,e); vec3 d=c-l; float pu=sat((min(d.r,d.b)-d.g)*6.), gr=sat((d.g-max(d.r,d.b))*6.); float k=max(pu*df.x,gr*df.y); if(df.z>0.){ vec2 ab=toLab(c).yz; float ch=length(ab); k=max(k,df.z*smoothstep(.01,.04,ch)*smoothstep(.80,.94,dot(ab,dfh)/max(ch,1e-5))); } k*=edge; c=mix(c,vec3(l)+ (a-dot(a,LW))*.15,k); }
   o=vec4(max(c,0.),dot(max(c,0.),LW)); }`,
  // One a-trous wavelet step, edge aware, in a perceptual luma/chroma split.
  nr:
    H +
    `uniform sampler2D t; uniform vec2 px; uniform float st,kl,kc; 
  vec3 Y(vec3 c){ c=enc(c); float y=dot(c,vec3(.299,.587,.114)); return vec3(y,c.r-y,c.b-y);} vec3 R(vec3 y){ float r=y.y+y.x,b=y.z+y.x,g=(y.x-.299*r-.114*b)/.587; return dec(vec3(r,g,b)); }
  void main(){ vec3 c=Y(texture(t,uv).rgb); vec3 s=c; float wl=1.,wc=1.; 
   for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){ if(x==0&&y==0)continue; vec3 q=Y(texture(t,uv+vec2(x,y)*st*px).rgb); float g=exp(-float(x*x+y*y)*.35); vec3 d=q-c;
    float a=g*exp(-d.x*d.x/(kl*kl+1e-7)), b=g*exp(-(dot(d.yz,d.yz)+d.x*d.x*.35)/(kc*kc+1e-7)); s.x+=q.x*a; wl+=a; s.yz+=q.yz*b; wc+=b; }
   vec3 r=vec3(s.x/wl,s.yz/wc); vec3 l=max(R(r),0.); o=vec4(l,dot(l,LW)); }`,
  // Non-local means for deep noise reduction.
  nlm:
    H +
    `uniform sampler2D t; uniform vec2 px; uniform float k,kc; 
  void main(){ vec3 s=vec3(0.); float w=0.; vec3 sc=vec3(0.); float wc=0.;
   for(int y=-4;y<=4;y++)for(int x=-4;x<=4;x++){ vec2 f=vec2(x,y); float d=0.; for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){ vec2 g=vec2(i,j); vec3 e=enc(texture(t,uv+(f+g)*px).rgb)-enc(texture(t,uv+g*px).rgb); d+=dot(e,e); }
    d/=27.; vec3 q=enc(texture(t,uv+f*px).rgb); float a=exp(-max(d-k*k*.6,0.)/(k*k*.7+1e-7)), b=exp(-max(d-kc*kc*.6,0.)/(kc*kc+1e-7)); s+=q*a; w+=a; sc+=q*b; wc+=b; }
   s/=w; sc/=wc; vec3 y=vec3(.299,.587,.114); vec3 r=max(dec(vec3(dot(s,y))+sc-dot(sc,y)),0.); o=vec4(r,dot(r,LW)); }`,
  // Moiré: replaces false colour with the colour of the wider area. dir picks the axis, first keeps a copy of the photo's own luma.
  moire: H + `uniform sampler2D t,src; uniform vec2 dir; uniform float sg,amt; uniform bool last;
  void main(){ vec4 c=texture(t,uv); vec3 e=enc(c.rgb); float y=dot(e,vec3(.299,.587,.114)); vec2 k=e.rb-y,s=k; float w=1.,st=max(1.,sg*2.6/14.);
   for(float i=1.;i<=14.;i++) for(float d=-1.;d<2.;d+=2.){ vec3 q=enc(texture(t,uv+dir*i*st*d).rgb); float z=dot(q,vec3(.299,.587,.114)); float a=i*st/sg, g=exp(-.5*a*a-pow((z-y)/.22,2.)); s+=(q.rb-z)*g; w+=g; } s/=w;
   if(last){ c=texture(src,uv); e=enc(c.rgb); y=dot(e,vec3(.299,.587,.114)); k=e.rb-y; s=mix(k,s,amt*(1.-smoothstep(.22,.4,length(k-s)))); }
   vec3 r=vec3(s.x+y,0.,s.y+y); r.g=(y-.299*r.r-.114*r.b)/.587; r=max(dec(r),0.); o=vec4(r,dot(r,LW)); }`,
  // Puts a cleaned version in only where the mask is.
  through: H + `uniform sampler2D a,b,mask; uniform vec4 rect; uniform float opac; void main(){ o=mix(texture(a,uv),texture(b,uv),texture(mask,rect.xy+uv*rect.zw).r*opac); }`,
  // Two Gaussians at once: r = fine (sharpening), g = medium (texture).
  blur2:
    H +
    `uniform sampler2D t; uniform vec2 dir; uniform vec2 sg; uniform bool first; 
  vec2 f(vec2 u){ vec4 c=texture(t,u); return first?vec2(enc1(c.a)):c.rg; }
  void main(){ vec2 s=f(uv),w=vec2(1.); float m=max(sg.x,sg.y)*2.6; float stp=max(1.,m/14.); for(float i=1.;i<=14.;i++){ float d=i*stp; vec2 g=exp(-d*d/(2.*sg*sg)); vec2 v=f(uv+dir*d)+f(uv-dir*d); s+=v*g; w+=2.*g; } o=vec4(s/w,0.,1.); }`,
  gauss:
    H +
    `uniform sampler2D t; uniform vec2 dir; uniform float sg; void main(){ vec4 s=texture(t,uv); float w=1.; float stp=max(1.,sg*2.6/14.); for(float i=1.;i<=14.;i++){ float d=i*stp,g=exp(-d*d/(2.*sg*sg)); s+=(texture(t,uv+dir*d)+texture(t,uv-dir*d))*g; w+=2.*g; } o=s/w; }`,
  copy: H + `uniform sampler2D t; uniform vec4 rect; void main(){ o=texture(t,rect.xy+uv*rect.zw); }`,

  // The colour stage. Runs once for the photo and once more per mask, so a mask has the same tools as the photo.
  color:
    H +
    LAB +
    `
  uniform sampler2D t,orig,bl,guide,crv,mask; uniform vec4 rect; uniform bool useMask; uniform float opac; uniform int blend;
  uniform mat3 wb; uniform float ev,evBase,W; uniform float contrast,hi,sh,wh,bk,vib,satu,texa,cla,deh,sharp,sharpD,sharpM; uniform vec3 air;
  uniform float hue[8],sa[8],lu[8],bw[8]; uniform bool mono,mixOn,curveOn; uniform float hd[8];
  uniform vec4 gS,gM,gH,gG; uniform float gBlend,gBal; uniform int nP; uniform vec4 pc[8],pa[8]; uniform vec4 tint; uniform float moire,shTint; uniform int dv; uniform float dsc; uniform bool edges; uniform int lightV; uniform float cSat,hdrW;
  uniform vec4 pr[8]; uniform sampler2D smo; uniform bool smoOn; uniform int viz; // pr: per point range for hue, chroma, lightness. viz: 0 off, 1-8 point, 11-13 grading zone, 21-28 mixer band
  ${LIGHT_GLSL}
  float cv(float x,int k){ float u=(clamp(x,0.,1.)*1023.+.5)/1024.; vec4 a=texture(crv,vec2(u,.25)); return k==0?a.r:k==1?a.g:k==2?a.b:k==3?a.a:texture(crv,vec2(u,.75)).r; }
  float hdist(float a,float b){ float d=abs(a-b); return min(d,360.-d); }
  float band(int i,float h){ float a=hd[i], n=hd[(i+1)%8], p=hd[(i+7)%8]; float r=mod(n-a+360.,360.), l=mod(a-p+360.,360.); float q=mod(h-a+540.,360.)-180.; return q>=0.?1.-smoothstep(0.,1.,q/r):1.-smoothstep(0.,1.,-q/l); }
  void main(){
   vec4 s=texture(t,uv); vec3 c0=s.rgb,c=c0; vec2 su=rect.xy+uv*rect.zw; float mk=1.,vz=0.; if(useMask){ mk=texture(mask,su).r*opac; if(mk<.002&&viz==0){o=s;return;} }
   vec4 og=texture(orig,uv); vec4 g=texture(guide,su); vec2 b=texture(bl,uv).rg;
   float yo=max(dot(og.rgb,LW),1e-5), lo=log2(yo+1e-4);
   c=wb*c; c=max(c,0.); 
   // Haze: transmission follows the local minimum channel, kept edge aware by the guided base.
   if(deh!=0.){ float base=exp2(g.x*lo+g.y); float dk=min(min(c0.r,c0.g),c0.b); float hz=clamp(min(base,dk*1.6+.02)/max(max(air.r,air.g),air.b),0.,1.); if(deh>0.&&dv>1){ // remove the veil from brightness first and only partly per channel, so strong settings do not burn colour or crush shadows
     float h=max(hz-.06,0.); float tr=clamp(1.-deh*.92*h,.2,1.); vec3 q=max((c-air)/tr+air,0.); float y0=dot(c,LW), ya=dot(air,LW), y1=max((y0-ya)/tr+ya,y0*.12); vec3 z=c*y1/max(y0,1e-5); c=mix(z,q,.4)*(1.+deh*.12); float yy=dot(c,LW); c=max(mix(vec3(yy),c,1.+deh*.1),0.); }
     else if(deh>0.){ float tr=clamp(1.-deh*.85*hz,.18,1.); c=max((c-air*exp2(ev*0.))/tr+air,0.); c=mix(c,max(mix(vec3(dot(c,LW)),c,1.+deh*.18),0.),1.); } else c=mix(c,air,-deh*(.2+.35*hz)); }
   c*=exp2(ev);
   // Tone: large-scale light moves, fine detail stays.
   float lb=g.x*lo+g.y+evBase+ev; float x=enc1(exp2(lb));
   float dl=0.; 
   if(lightV>1) dl+=lightGain(x,enc1(W)); else {
   dl+=hi*(hi<0.?1.25:.8)*smoothstep(.38,.95,x)*(hi<0.?1.+.8*sat(x-1.):1.);
   dl+=sh*(sh>0.?1.7:1.3)*(1.-smoothstep(.02,.55,x))*mix(.45,1.,smoothstep(0.,.12,x)); }
   float mid=smoothstep(0.,.18,x)*(1.-smoothstep(.82,1.05,x)*.8);
   dl+=cla*.85*clamp(lo-(g.z*lo+g.w),-1.6,1.6)*mid;
   float yb=enc1(yo); 
   if(dv<2) dl+=texa*2.6*clamp(yb-b.g,-.2,.2)*(.35+.65*mid);
   else if(texa!=0.){ float d=yb-b.g; if(texa>0.) d=sign(d)*max(abs(d)-.004,0.); dl+=texa*(texa>0.?4.2:2.6)*d/(1.+pow(d/.09,2.))*(.35+.65*mid); } // strong on fine detail, gentle on hard edges, so no halos
   if(dv>1&&(sharp>0.||edges)){
    vec2 q=1./vec2(textureSize(orig,0)); float mn=yb,mx=yb,av=0.; for(int j=-1;j<2;j++) for(int i=-1;i<2;i++){ if(i==0&&j==0) continue; float n=enc1(max(dot(texture(orig,uv+vec2(i,j)*q).rgb,LW),1e-5)); mn=min(mn,n); mx=max(mx,n); av+=n*(i==0||j==0?.15:.1); }
    float d=yb-b.r, f=yb-av, th=mix(.007,0.,sharpD); float e=sharpM>0.?smoothstep(sharpM*.09,sharpM*.09+.04,max(mx-mn,abs(yb-b.g)*2.)):1.;
    if(edges){ o=vec4(dec(vec3(e)),1.); return; }
    d=sign(d)*max(abs(d)-th,0.)*2.+sign(f)*max(abs(f)-th*.6,0.)*sharpD*2.; float room=mix(.012,.07,sharpD); // how far past its neighbours a pixel may go
    float y=clamp(yb+sharp*d*e*clamp(dsc*1.4,0.,1.),max(mn-room*sharp,0.),mx+room*sharp); dl+=log2((dec(vec3(y)).x+.0015)/(dec(vec3(yb)).x+.0015)); }
   if(dv<2&&sharp>0.){ float d=yb-b.r; float e=smoothstep(sharpM*.10,sharpM*.10+.05,abs(yb-b.g)*2.+abs(d)*2.); float th=mix(.012,0.,sharpD); d=sign(d)*max(abs(d)-th,0.); float lim=mix(.05,.16,sharpD); d=clamp(d,-lim,lim); dl+=sharp*d*2.4*mix(1.,e,step(.001,sharpM))/max(yb+.12,.22); }
   c*=exp2(dl);
   // Shoulder: anything pushed past white rolls off instead of clipping. White follows the local light moves, so lifting shadows never dims it.
   float Wl=lightV>1?max(W*exp2(dl),1.):W;
   if(Wl>1.001){ float m=max(max(c.r,c.g),c.b); float M=hdrW>1.?enc1(hdrW):1., k=hdrW>1.?.8*M:.62; float v=enc1(m); float We=enc1(Wl); if(v>k&&We>M){ float r=((We-k)/(M-k)-1.)/(We-k); float v2=k+(v-k)/(1.+(v-k)*r); float sc=dec(vec3(v2)).x/m; vec3 q=c*sc; float over=smoothstep(M,We*1.1,v); c=mix(q,vec3(dec(vec3(v2)).x),over*.55); } }
   vec3 v=enc(c);
   if(lightV>1){ if(wh!=0.||bk!=0.) v=lightEnds(v); if(contrast!=0.) v=lightContrast(v); } else {
   if(wh!=0.||bk!=0.){ float y=dot(v,LW); float y2=y+wh*.22*pow(sat(y),2.2)+bk*.16*pow(sat(1.-y),3.2); v*=max(y2,0.)/max(y,1e-4); if(bk>0.) v+=bk*.05*pow(sat(1.-y),6.); }
   if(contrast!=0.){ float y=dot(v,LW); float k=contrast>0.?1.+contrast*1.15:1.+contrast*.75; vec3 z=clamp(v,0.,1.); 
     vec3 cc=contrast>0.?mix(z,mix(.5*pow(2.*z,vec3(k)),1.-.5*pow(2.-2.*z,vec3(k)),step(.5,z)),.62):.45+(z-.45)*k; cc+=v-z; float yy=dot(cc,LW); v=mix(v*yy/max(y,1e-4),cc,.7); } }
   if(curveOn){ vec3 z=clamp(v,0.,1.),ex=v-z; vec3 z0=z; z=vec3(cv(z.r,3),cv(z.g,3),cv(z.b,3)); if(cSat<1.) z=mix(clamp(setY(z0,dot(z0,LW),dot(z,LW)),0.,1.),z,cSat); z=vec3(cv(z.r,0),cv(z.g,1),cv(z.b,2)); float y=dot(z,LW); z*=cv(y,4)/max(y,1e-4); v=z+ex; }
   if(shTint!=0.) v.g-=shTint*.06*pow(sat(1.-dot(v,LW)),3.);
   c=dec(v);
   vec3 L=toLab(c); float C=length(L.yz); float hdeg=degrees(atan(L.z,L.y)); if(hdeg<0.)hdeg+=360.; vec3 Lc=L;
   // Colors are chosen from a copy with smoothed color, so noise and JPEG blocks do not decide what gets changed.
   vec2 dc=vec2(0.); if(smoOn){ vec3 a=toLab(max(wb*og.rgb,0.)), z=toLab(max(wb*texture(smo,uv).rgb,0.)); dc=(z.yz-a.yz)*min(C/max(length(a.yz),.01),2.); }
   vec2 cs=L.yz+dc; float Cs=length(cs); if(smoOn){ hdeg=degrees(atan(cs.y,cs.x)); if(hdeg<0.)hdeg+=360.; }
   if(viz>20) vz=band(viz-21,hdeg)*smoothstep(.01,.07,Cs);
   if(mixOn||mono){ float dh=0.,ds=0.,dv=0.,db=0.,wt=0.; for(int i=0;i<8;i++){ float w=band(i,hdeg); if(w>0.){dh+=hue[i]*w;ds+=sa[i]*w;dv+=lu[i]*w;db+=bw[i]*w;wt+=w;} } wt=max(wt,1e-4); dh/=wt;ds/=wt;dv/=wt;db/=wt; float cw=smoothstep(.008,.07,Cs);
     if(mono){ L.x*=1.+db*.75*smoothstep(.01,.16,Cs); L.yz=vec2(0.); C=0.; }
     else { if(smoOn){ L.yz+=dc*sat(abs(dh)+max(ds,0.)+abs(dv)); C=length(L.yz); hdeg=degrees(atan(L.z,L.y)); } hdeg+=dh*34.*cw; C*=ds>0.?1.+ds*1.1*cw:1.+ds*mix(1.,cw,.3); L.x*=1.+dv*.42*smoothstep(.01,.13,Cs); float a=radians(hdeg); L.yz=C*vec2(cos(a),sin(a)); } }
   for(int i=0;i<nP;i++){ vec4 p=pc[i],a=pa[i]; vec2 pd=vec2(length(p.yz),degrees(atan(p.z,p.y))); float cc=length(L.yz), hh=degrees(atan(L.z,L.y)); float dh=mod(hh-pd.y+540.,360.)-180.; float r=p.w; vec2 qs=L.yz+(mixOn?dc*.5:dc); float cq=smoOn?length(qs):cc, dq=smoOn?mod(degrees(atan(qs.y,qs.x))-pd.y+540.,360.)-180.:dh; vec3 d=vec3((L.x-p.x)/(.16+.5*r),(cq-pd.x)/(.05+.16*r),dq/(8.+40.*r))/vec3(pr[i].z,pr[i].y,pr[i].x); float w=exp(-dot(d,d)*1.1); if(viz==i+1) vz=w; 
     if(smoOn){ float k=w*sat(abs(a.x)+max(a.y,0.)+abs(a.z)+abs(a.w)); L.yz+=(qs-L.yz)*k; dc*=1.-k; cc=length(L.yz); hh=degrees(atan(L.z,L.y)); dh=mod(hh-pd.y+540.,360.)-180.; }
     hh+=(a.x*50.-dh*a.w*.9)*w; cc=max(0.,cc*(1.+a.y*w)-(cc-pd.x)*a.w*.7*w); L.x=L.x+(a.z*.28-(L.x-p.x)*a.w*.5)*w; float q=radians(hh); L.yz=cc*vec2(cos(q),sin(q)); }
   if(vib!=0.||satu!=0.){ C=length(L.yz); float skin=exp(-pow(hdist(degrees(atan(L.z,L.y))+(L.z<0.?360.:0.),52.)/24.,2.)); float k=1.+vib*(vib>0.?(1.-smoothstep(0.,.26,C))*1.1*(1.-.55*skin):.7)+satu*(satu>0.?1.1:1.); L.yz*=max(k,0.); }
   { float l=sat(L.x); float bal=gBal*.3, ov=mix(.08,.45,gBlend); float ws=1.-smoothstep(.5+bal-ov,.5+bal+ov*.4,l), wh2=smoothstep(.5+bal-ov*.4,.5+bal+ov,l), wm=exp(-pow((l-.5-bal*.5)/(.16+ov*.5),2.));
     if(viz>10&&viz<14) vz=viz==11?ws:viz==12?wm:wh2;
     vec3 d=gS.xyz*ws+gM.xyz*wm+gH.xyz*wh2+gG.xyz; L.yz+=d.xy*(.35+.65*smoothstep(0.,.3,l))*(1.-smoothstep(.93,1.02,l)*.6); L.x+=d.z*(l*(1.15-l)*1.6+.05); }
   if(tint.w>0.){ L.yz=mix(L.yz,L.yz*.4+tint.yz,tint.w); }
   if(dv<2&&moire>0.){ L.yz*=1.-moire*.75*smoothstep(.01,.06,abs(yb-b.r)+abs(b.r-b.g)); }
   // Keep hue when a colour leaves the display range.
   c=toRgb(L); float lum=dot(c,LW), mn=min(min(c.r,c.g),c.b); if(mn<0.&&lum>0.) c=mix(vec3(lum),c,lum/(lum-mn)); 
   if(viz>0){ c=mix(vec3(dot(c,LW))*.3,mono?max(toRgb(Lc),0.):c,sat(vz*mk)); o=vec4(c,s.a); return; } // range preview
   if(useMask){ if(blend==1) c=min(c,c0); else if(blend==2) c=max(c,c0); else if(blend==3){ vec3 a=toLab(c0),z=toLab(c); c=max(toRgb(vec3(a.x,z.yz)),0.); } else if(blend==4){ vec3 a=toLab(c0),z=toLab(c); c=max(toRgb(vec3(z.x,a.yz)),0.); } c=mix(c0,c,mk); }
   o=vec4(c,s.a); }`,

  // Depth-aware disc blur. Alpha of dpt = depth, near is 1.
  bokeh:
    H +
    `uniform sampler2D t,dpt; uniform vec4 rect; uniform vec2 px; uniform float amt,focus,range,boost,cat; uniform int shape; uniform float R; uniform vec2 dims;
  float coc(vec2 su){ float d=texture(dpt,su).r; return smoothstep(0.,1.,max(abs(d-focus)-range*.5,0.)/(.62)+0.)*1.; }
  void main(){ vec2 su=rect.xy+uv*rect.zw; float c0=min(1.,coc(su)*2.2); vec4 cc=texture(t,uv); vec3 s=cc.rgb; float w=1.; vec2 ctr=(su-.5)*2.; float rmax=R*amt;
   for(int i=1;i<=96;i++){ float r=sqrt(float(i)/96.), a=float(i)*2.399963; vec2 d=r*vec2(cos(a),sin(a)); 
     if(shape==1){ float k=6.; float an=mod(a,6.28318/k)-3.14159/k; if(r*cos(an)>.866) continue; } else if(shape==2&&r<.55) continue; else if(shape==3) d.x*=.55;
     if(cat>0.){ vec2 q=d+ctr*cat*.9; if(dot(q,q)>1.25) continue; }
     vec2 u=uv+d*rmax*px; vec2 us=su+d*rmax*px*rect.zw; float c=min(1.,coc(us)*2.2); float ds=texture(dpt,us).r, d0=texture(dpt,su).r; float use=ds<d0-.04?min(c,c0+.05):c; float k=smoothstep(r-.12,r+.02,max(use,ds<d0-.04?c0:0.)); vec3 q=texture(t,u).rgb; float l=dot(q,LW); k*=1.+boost*14.*smoothstep(.6,1.,l); s+=q*k; w+=k; }
   s/=w; o=vec4(mix(cc.rgb,s,smoothstep(.0,.08,c0)),cc.a); }`,
  // Lens blur, version 2. Works on a smaller copy: what lies behind the focus and what lies in front are blurred apart,
  // so a sharp subject does not smear into its background and a blurred foreground spreads over what is behind it.
  // lbCoc: how blurred each spot is, from -1 (far) over 0 (sharp) to 1 (near).
  lbCoc:
    H +
    `uniform sampler2D dpt,paintB,paintS; uniform vec4 rect; uniform float focus,range;
  void main(){ vec2 su=rect.xy+uv*rect.zw; float d=texture(dpt,su).r-focus; float c=min(1.,smoothstep(0.,1.,max(abs(d)-range*.5,0.)/.62)*2.2); c*=d>0.?1.:-1.;
   float b=texture(paintB,su).r, k=texture(paintS,su).r; if(c>0.) c=max(c,b); else c=-max(-c,b); o=vec4(c*(1.-k),0.,0.,1.); }`,
  // Smaller copy of one side. Colors are weighted by how much they belong to it.
  lbPre:
    H +
    `uniform sampler2D t,coc; uniform vec2 px; uniform float side,boost,rp;
  void main(){ vec4 s=vec4(0.); float n=0.; for(int y=0;y<4;y++) for(int x=0;x<4;x++){ vec2 u=uv+(vec2(x,y)-1.5)*.25*px; float c=max(0.,texture(coc,u).r*side); vec3 q=texture(t,u).rgb; float w=smoothstep(.4,1.6,c*rp)*(1.+boost*14.*smoothstep(.6,1.,dot(q,LW))); s.rgb+=q*w; s.a+=w; n+=c; }
   o=vec4(s.rgb/16.,s.a/16.); }`,
  lbSide: H + `uniform sampler2D coc; uniform float side; void main(){ o=vec4(max(0.,texture(coc,uv).r*side)); }`,
  lbMax: H + `uniform sampler2D t; uniform vec2 dir; void main(){ float m=0.; for(int i=-8;i<=8;i++) m=max(m,texture(t,uv+dir*float(i)).r); o=vec4(m); }`,
  lbGather:
    H +
    `uniform sampler2D t,coc,reach; uniform vec2 px; uniform float side,rp,cat; uniform int shape; uniform vec4 rect;
  void main(){ float own=max(0.,texture(coc,uv).r*side), R=side>0.?texture(reach,uv).r:own; if(R*rp<.4){ o=vec4(0.); return; }
   vec2 ctr=(rect.xy+uv*rect.zw-.5)*2.; vec4 s=vec4(0.); float cov=0., n=0.; float soft=max(1.2/(R*rp),.04);
   for(int i=0;i<220;i++){ float r=sqrt((float(i)+.5)/220.), a=float(i)*2.399963;
     if(shape==1){ float an=mod(a,1.0471976)-.5235988; r*=.8660254/cos(an); } else if(shape==2) r=mix(.55,1.,r);
     vec2 d=r*vec2(cos(a),sin(a)); if(shape==3) d.x*=.55;
     if(cat>0.){ vec2 q=d+ctr*cat*.9; if(dot(q,q)>1.25) continue; }
     n+=1.; vec2 u=uv+d*R*rp*px; float c=max(0.,texture(coc,u).r*side); vec4 q=texture(t,u);
     float rr=r*R; // a spot adds light here only if its own blur reaches this far
     float k=smoothstep(rr-soft*R,rr+soft*R*.25,side>0.?c:min(c,own)); if(side>0.) k*=min(16.,R*R/max(c*c,1e-4))*step(.4,c*rp);
     s+=q*k; cov+=k*step(1e-5,c); }
   if(s.a<1e-5){ vec4 q=texture(t,uv); o=side>0.||q.a<1e-5?vec4(0.):vec4(q.rgb/q.a,1.); return; }
   o=vec4(s.rgb/s.a,side>0.?sat(cov/max(n,1.)*1.25)*smoothstep(.4,1.8,R*rp):1.); }`,
  // Evens out the last grain between samples.
  lbFill:
    H +
    `uniform sampler2D t; uniform vec2 px; void main(){ vec4 s=vec4(0.); float w=0.,a=0.; for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ vec4 q=texture(t,uv+vec2(x,y)*px*1.3); float k=(x==0?2.:1.)*(y==0?2.:1.); s.rgb+=q.rgb*q.a*k; a+=q.a*k; w+=k; } o=vec4(a>0.?s.rgb/a:texture(t,uv).rgb,a/w); }`,
  lbMix:
    H +
    `uniform sampler2D t,coc,farT,nearT; uniform float rf; uniform bool map;
  void main(){ vec4 c=texture(t,uv); float k=texture(coc,uv).r; 
   if(map){ float y=enc1(sat(dot(c.rgb,LW))); vec3 g=dec(vec3(.12+.6*y)); vec3 z=k>0.?vec3(1.,.42,.08):vec3(.12,.38,1.); float a=abs(k); o=vec4(a<.004?mix(g,vec3(1.,.95,.75)*(.25+y),.35):mix(g,z*(.15+y),.35+.6*a),c.a); return; }
   vec4 f=texture(farT,uv), n=texture(nearT,uv); vec3 v=mix(c.rgb,f.rgb,f.a*smoothstep(.6,2.4,-k*rf)); v=mix(v,n.rgb,max(n.a,k>0.&&n.a>0.?smoothstep(.6,2.4,k*rf):0.)); o=vec4(v,c.a); }`,
  glowPre:
    H +
    `uniform sampler2D t; uniform float thr; void main(){ vec3 c=texture(t,uv).rgb; float l=dot(c,LW); float k=smoothstep(thr*.75,thr*.75+.35,l); o=vec4(c*k,l); }`,

  // Geometry, look, vignette, grain and display encoding.
  final:
    H +
    LAB +
    `uniform sampler2D t,glowA,glowB,maskT,grainT; uniform sampler3D lut; uniform vec4 rect,view; uniform mat3 hm; uniform vec4 crop; uniform vec2 dims; uniform float ang; uniform float proj; uniform vec4 pl; uniform int lm; uniform vec2 ls; uniform bool hq; uniform float man; uniform mat2 ori; uniform vec2 odims;
  uniform float lutAmt; uniform float vig,vMid,vRound,vFea,vHi; uniform float gr,gSize,gRough,gColor; uniform int grainV,vStyle; uniform vec2 vCen; uniform sampler2D grain2T; uniform vec3 glow; uniform bool wide; uniform int out_; uniform int show; uniform vec3 ovc; uniform float seed; uniform vec2 opx; uniform float gScale; uniform bool srcMask;
  uniform float hdrW,peak; uniform vec3 sdr;
  ${SDR_GLSL}
  // Change brightness by the vignette and keep the strength of the color. Falls back toward gray where a color would not fit.
  vec3 vigColor(vec3 v,float y,float a){ float y2=a<0.?enc(dec(vec3(y))*exp2(a*3.2)).x:1.-(1.-y)*(1.-a*.85); vec3 d=(v-y)*(a<0.?.5+.5*y2/max(y,1e-4):1.+.3*min(y2/max(y,1e-4)-1.,1.)); float m=max(max(d.r,d.g),d.b), l=-min(min(d.r,d.g),d.b); float f=min(1.,min(m>0.?max(1.-y2,0.)/m:1.,l>0.?y2/l:1.)); return y2+d*f; }
  vec2 lens(vec2 p){ float r=length(p); if(proj>0.){ float R=1.2; float a=atan(r/R)/max(r/R,1e-5); float f=2.*tan(.5*atan(r/R))/max(r/R,1e-5); p*=mix(1.,1./f/(1./(2.*tan(.5*atan(1./R))*R)),proj); r=length(p);} 
    float k=1.; if(lm==1) { float d=1.-pl.x-pl.y-pl.z; float q=r*pl.w; k=pl.x*q*q*q+pl.y*q*q+pl.z*q+d; } else if(lm==2){ float q=r*pl.w; k=1.+pl.x*q*q+pl.y*q*q*q*q; } k=mix(1.,k*ls.x,ls.y); k*=1.+man*(r*r-.35); return p*k; }
  // Catmull-Rom, so turning or warping a photo does not soften it. Nine reads through the bilinear filter.
  vec3 sharp(vec2 uv2){ vec2 z=vec2(textureSize(t,0)),p=uv2*z,b=floor(p-.5)+.5,f=p-b; vec2 w0=f*(-.5+f*(1.-.5*f)),w1=1.+f*f*(-2.5+1.5*f),w2=f*(.5+f*(2.-1.5*f)),w3=f*f*(-.5+.5*f),w12=w1+w2; vec2 a=(b-1.)/z,m=(b+w2/w12)/z,e=(b+2.)/z;
   vec3 c=texture(t,vec2(a.x,a.y)).rgb*w0.x*w0.y+texture(t,vec2(m.x,a.y)).rgb*w12.x*w0.y+texture(t,vec2(e.x,a.y)).rgb*w3.x*w0.y+texture(t,vec2(a.x,m.y)).rgb*w0.x*w12.y+texture(t,vec2(m.x,m.y)).rgb*w12.x*w12.y+texture(t,vec2(e.x,m.y)).rgb*w3.x*w12.y+texture(t,vec2(a.x,e.y)).rgb*w0.x*w3.y+texture(t,vec2(m.x,e.y)).rgb*w12.x*w3.y+texture(t,vec2(e.x,e.y)).rgb*w3.x*w3.y;
   vec3 q0=texture(t,b/z).rgb,q1=texture(t,(b+vec2(1.,0.))/z).rgb,q2=texture(t,(b+vec2(0.,1.))/z).rgb,q3=texture(t,(b+1.)/z).rgb; vec3 lo=min(min(q0,q1),min(q2,q3)),hi=max(max(q0,q1),max(q2,q3)),r=(hi-lo)*.25; return clamp(c,lo-r,hi+r); }
  void main(){ vec2 u=view.xy+vec2(uv.x,1.-uv.y)*view.zw; vec2 q=(u-.5)*crop.zw*odims; float ca=cos(ang),sa=sin(ang); q=vec2(ca*q.x-sa*q.y,sa*q.x+ca*q.y); vec2 p=q+(crop.xy-.5)*odims; float Lh=.5*max(odims.x,odims.y); p/=Lh; vec3 h=hm*vec3(p,1.); if(h.z<=.02){o=vec4(0.);return;} p=h.xy/h.z; p=lens(p); vec2 s=ori*p*Lh/dims+.5;
   vec2 fw=fwidth(s); float cov=sat(min(min(s.x,1.-s.x)/max(fw.x,1e-6)+.5,min(s.y,1.-s.y)/max(fw.y,1e-6)+.5)); if(cov<=0.){o=vec4(0.);return;}
   vec2 tu=(s-rect.xy)/rect.zw; vec3 c=hq?sharp(tu):texture(t,tu).rgb;
   if(glow.x+glow.y+glow.z>0.){ vec3 a=texture(glowA,s).rgb,b=texture(glowB,s).rgb; c=c+a*glow.x*.9*(1.-.5*sat(dot(c,LW))); c+=vec3(1.,.28,.07)*dot(b,LW)*glow.y*1.5; vec3 df=mix(texture(glowB,s).rgb,a,.5); c=mix(c,1.-(1.-min(c,1.))*(1.-min(texture(glowA,s).rgb+.0,1.)*.8),glow.z*.6); }
   vec3 v=enc(max(c,0.)); 
   vec2 e=(u-.5)*2.; 
   if(vig!=0.){ vec2 a=vec2(crop.z*odims.x,crop.w*odims.y); a/=max(a.x,a.y); if(vCen.x!=0.||vCen.y!=0.){ vec2 d=e-vCen; e=d/(1.-.5*vCen*sign(d)); } vec2 z=vRound>=0.?mix(e,e*a/min(a.x,a.y)*.86,vRound):e; float n=vRound<0.?mix(2.,7.,-vRound):2.; float r=pow(pow(abs(z.x),n)+pow(abs(z.y),n),1./n); float m0=mix(.25,1.15,vMid), f=mix(.04,1.1,vFea); float k=smoothstep(m0-f*.35,m0+f,r); float y=dot(v,LW); float am=vig; if(am<0.) am*=1.-vHi*smoothstep(.5,.95,y);
    if(vStyle==1) v=vigColor(v,y,am*k); else if(vStyle==2) v=mix(v,vec3(step(0.,am)),abs(am)*k); else if(am<0.) v=enc(dec(v)*exp2(am*3.2*k)); else v=mix(v,vec3(1.),am*k); }
   if(lutAmt>0.){ vec3 z=clamp(v,0.,1.); vec3 l=texture(lut,z*31./32.+.5/32.).rgb; v=mix(v,l+(v-z),lutAmt); }
   if(gr>0.&&grainV>1){ // Version 2: glued to the photo, and averaged by the texture's smaller copies when the photo is shown small.
    vec2 gp=(crop.xy+(u-.5)*crop.zw)*odims/(gScale*512.*mix(.55,2.6,gSize)); vec4 n1=texture(grain2T,mat2(.8,.6,-.6,.8)*gp)-.5, n2=texture(grain2T,mat2(.28,-.96,.96,.28)*gp*.41+.37)-.5; float big=texture(grain2T,gp*.13+.71).b-.5;
    vec2 w=vec2(1.-.5*gRough,.9*gRough); vec4 n=(n1*w.x+n2.gbar*w.y)/length(w)*(1.+2.*gRough*big);
    float y=sat(dot(v,LW)); v+=mix(vec3(n.r),n.gba,gColor)*gr*.5*(.35+2.6*y*(1.-y))*(1.-smoothstep(.85,1.,y)*.6); }
   else if(gr>0.){ vec2 gp=u*crop.zw*odims/gScale; float sz=mix(.7,3.4,gSize); vec2 g1=gp/(256.*sz); float n=texture(grainT,g1).r*(1.-gRough*.5)+texture(grainT,g1*.43+.31).g*gRough*.9+texture(grainT,g1*2.3+.7).b*.25; float y=sat(dot(v,LW)); n=(n-(.5*(1.-gRough*.5)+.45*gRough+.125)); v+=n*gr*.62*(.35+1.3*y*(1.-y)*2.)*(1.-smoothstep(.85,1.,y)*.6); }
   if(hdrW>1.){ float m=max(max(v.r,v.g),v.b), M=enc1(hdrW); if(m>M) v*=M/m; if(show==8) v=hdrMapColor(v); else if(show==3||show==6) v/=M; else if(out_==0||out_==1||out_==4||out_==6) v=toSdr(v,peak,sdr); }
   if(wide&&out_!=1&&out_!=5&&out_!=6){ // Edited in Display P3. Colors outside sRGB move halfway toward gray before they are cut off, which keeps detail in them without looking faded.
     vec3 l=dec(v); l=vec3(dot(l,vec3(1.2249402,-.2249402,0.)),dot(l,vec3(-.0420570,1.0420571,0.)),dot(l,vec3(-.0196376,-.0786361,1.0982735))); float y=dot(l,LW), mn=min(min(l.r,l.g),l.b); if(mn<0.) l=y>0.?max(mix(vec3(y),l,.5+.5*y/(y-mn)),0.):vec3(0.);
     float mx=max(max(l.r,l.g),l.b), top=max(1.,max(max(c.r,c.g),c.b)); if(hdrW<=1.&&mx>top&&y<top) l=mix(vec3(y),l,.5+.5*(top-y)/(mx-y)); v=enc(l); }
   if(show==1){ float mk=texture(maskT,s).r; v=mix(v,ovc,mk*.55); } else if(show==2){ float mk=texture(maskT,s).r; v=vec3(mk); } else if(show==5){ float mk=texture(maskT,s).r; v=mix(vec3(dot(v,LW)),v,mk); }
   else if(show==3){ if(max(max(v.r,v.g),v.b)>=.997) v=vec3(1.,.12,.12); else if(min(min(v.r,v.g),v.b)<=.003) v=vec3(.15,.35,1.); }
   else if(show==6) v=step(.997,v); else if(show==7) v=step(.003,v);
   else if(show==4){ vec3 l=toLab(dec(clamp(v,0.,1.))); float ch=length(l.yz); float lim=.045+.20*sin(3.14159*sat(l.x))*(.75+.25*cos(atan(l.z,l.y)-1.1)); if(ch>lim) v=vec3(.55); }
   if(out_==1&&!wide){ // Display P3
     vec3 l=dec(v); l=vec3(dot(l,vec3(.8224621,.1775380,0.)),dot(l,vec3(.0331941,.9668058,0.)),dot(l,vec3(.0170827,.0723974,.9105199))); v=enc(l); }
   if(out_==3) { o=vec4(max(v,0.),1.); return; } // display encoded, may pass 1
   if(out_==6&&wide){ v=dec(max(v,0.)); o=vec4(dot(v,vec3(1.2249402,-.2249402,0.)),dot(v,vec3(-.0420570,1.0420571,0.)),dot(v,vec3(-.0196376,-.0786361,1.0982735)),1.); return; } // linear sRGB with negative numbers for colors outside it
   if(out_==2||out_==4||out_==5||out_==6) { o=vec4(dec(max(v,0.)),1.); return; }
   float dn=fract(sin(dot(gl_FragCoord.xy+seed,vec2(12.9898,78.233)))*43758.5453)-.5; v+=dn/255.*.9; o=vec4(clamp(v,0.,1.)*cov,cov); }`,

  // Mask building. acc = running coverage, op: 0 add, 1 subtract, 2 intersect.
  maskComp:
    H +
    LAB +
    `uniform sampler2D acc,bmp,src,dpt; uniform int kind,op; uniform bool inv; uniform vec4 a,b,more[4]; uniform int nMore; uniform vec2 dims; uniform float lod;
  void main(){ float m=0.; vec2 s=vec2(uv.x,uv.y); vec2 p=(s-.5)*dims; 
   if(kind==0) m=texture(bmp,s).r; 
   else if(kind==1){ vec2 p0=(a.xy-.5)*dims,p1=(a.zw-.5)*dims; vec2 d=p1-p0; float t=dot(p-p0,d)/max(dot(d,d),1e-6); m=1.-smoothstep(0.,1.,t); }
   else if(kind==2){ vec2 q=p-(a.xy-.5)*dims; float c=cos(b.x),n=sin(b.x); q=vec2(c*q.x+n*q.y,-n*q.x+c*q.y)/max(a.zw*max(dims.x,dims.y),1e-5); float r=length(q); m=1.-smoothstep(1.-b.y,1.+1e-3,r); }
   else if(kind==3){ vec3 l=toLab(textureLod(src,s,lod).rgb); vec3 z=vec3(.45,1.6,1.6); float d=length((l-a.xyz)*z); for(int i=0;i<nMore;i++) d=min(d,length((l-more[i].xyz)*z)); float r=mix(.02,.30,a.w); m=1.-smoothstep(r*.6,r*1.4,d); }
   else if(kind==4||kind==5){ float x=kind==4?enc1(dot(textureLod(src,s,lod).rgb,LW)):texture(dpt,s).r; m=smoothstep(a.x-b.x-1e-4,a.x,x)*(1.-smoothstep(a.y,a.y+b.y+1e-4,x)); }
   else if(kind==6) m=1.;
   if(inv) m=1.-m; float A=texture(acc,uv).r; float r=op==0?max(A,m):op==1?A*(1.-m):A*m; o=vec4(r,r,r,1.); }`,
  maskEdge:
    H +
    `uniform sampler2D t; uniform float ed,soft; uniform bool inv; void main(){ float m=texture(t,uv).r; if(ed!=0.||soft>0.){ float c=.5-ed*.45; float w=max(soft*.5,.02); if(ed!=0.) m=mix(m,smoothstep(c-w,c+w,m),min(1.,abs(ed)*3.)); } if(inv)m=1.-m; o=vec4(m,m,m,1.); }`,
  // Largest value in each 4 by 4 block, to find the area a mask covers.
  maskMax:
    H +
    `uniform sampler2D t; void main(){ ivec2 q=ivec2(gl_FragCoord.xy)*4,z=textureSize(t,0)-1; float m=0.; for(int y=0;y<4;y++)for(int x=0;x<4;x++) m=max(m,texelFetch(t,min(q+ivec2(x,y),z),0).r); o=vec4(step(.0015,m)); }`,
  // Smallest or largest value within a circle.
  maskGrow:
    H +
    `uniform sampler2D t; uniform vec2 px; uniform float r,dir; void main(){ float m=texture(t,uv).r; for(int i=0;i<40;i++){ float a=float(i)*2.399963, d=i<20?1.:sqrt((float(i)-20.)/20.); float v=texture(t,uv+vec2(cos(a),sin(a))*d*r*px).r; m=dir>0.?max(m,v):min(m,v); } o=vec4(m); }`,
  maskShow: H + `uniform sampler2D t; void main(){ o=vec4(vec3(texture(t,uv).r),1.); }`,
  // A film look inside a mask.
  maskLook:
    H +
    `uniform sampler2D t,mask; uniform sampler3D lut; uniform vec4 rect; uniform float amt; void main(){ vec4 c=texture(t,uv); float k=texture(mask,rect.xy+uv*rect.zw).r*amt; if(k<.001){o=c;return;} vec3 v=enc(max(c.rgb,0.)),z=clamp(v,0.,1.); vec3 l=texture(lut,z*31./32.+.5/32.).rgb; o=vec4(max(dec(mix(v,l+(v-z),k)),0.),c.a); }`,
};
