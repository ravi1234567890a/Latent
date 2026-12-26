// WebGL2 compositor. Preview, scopes, thumbnails and export all go through render(), so they always match.
import { val, srcTime, end, videoTracks, clipsOn, prevClip, nextClip, seqEnd, clamp } from './model.js';
import { LOGS, LOGN, logTable, curveFn, isId, hueTable, bent, RANGE } from './color.js';
import { hasNodes, stepsOf, windowsOf, KEYDEF } from './nodes.js';
export { curveFn };

const VS = `#version 300 es
in vec2 p; out vec2 uv; void main(){ uv=p; gl_Position=vec4(p*2.-1.,0.,1.); }`;
const HEAD = `#version 300 es
precision highp float; precision highp sampler3D; in vec2 uv; out vec4 o;
float luma(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);}
vec3 rgb2hsv(vec3 c){vec4 K=vec4(0.,-1./3.,2./3.,-1.);vec4 p=mix(vec4(c.bg,K.wz),vec4(c.gb,K.xy),step(c.b,c.g));vec4 q=mix(vec4(p.xyw,c.r),vec4(c.r,p.yzx),step(p.x,c.r));float d=q.x-min(q.w,q.y);return vec3(abs(q.z+(q.w-q.y)/(6.*d+1e-10)),d/(q.x+1e-10),q.x);}
vec3 hsv2rgb(vec3 c){vec3 p=abs(fract(c.xxx+vec3(1.,2./3.,1./3.))*6.-3.);return c.z*mix(vec3(1.),clamp(p-1.,0.,1.),c.y);}
`;
// Everything below works with premultiplied alpha.
const SRC =
  HEAD +
  `uniform sampler2D t; uniform vec2 seq,size,anchor; uniform vec2 pos,scl; uniform float rot; uniform vec4 crop; uniform float round_; uniform int turn; uniform bool flipY;
void main(){ vec2 q=(vec2(uv.x,1.-uv.y)-.5)*seq-pos; float c=cos(-rot),s=sin(-rot); q=mat2(c,s,-s,c)*q; q=q/scl+anchor; vec2 u=q/size+.5;
 vec2 lo=crop.xz, hi=1.-crop.yw; vec2 aa=1./(size*abs(scl)); vec2 e=smoothstep(lo-aa*.5,lo+aa*.5,u)*(1.-smoothstep(hi-aa*.5,hi+aa*.5,u)); float a=e.x*e.y;
 if(round_>0.){ vec2 hs=(hi-lo)*size*.5, cc=(u-(lo+hi)*.5)*size; float r=round_*min(hs.x,hs.y); vec2 d=abs(cc)-hs+r; float sd=length(max(d,0.))-r; a*=1.-smoothstep(-.7,.7,sd*min(scl.x,scl.y)); }
 vec2 w=u; if(turn==1)w=vec2(u.y,1.-u.x); else if(turn==2)w=1.-u; else if(turn==3)w=vec2(1.-u.y,u.x);
 if(flipY)w.y=1.-w.y; vec4 x=texture(t,clamp(w,0.,1.)); o=x*a; }`;
const COLOR =
  HEAD +
  `uniform sampler2D t,curve,logT,hue; uniform sampler3D lut; uniform bool hasLut,hasCurve,hasHsl,hasLog,hasHue; uniform vec3 logM[3],lutLo,lutHi; uniform vec2 px; uniform float seed;
uniform float temp,tint,ex,con,hi,sh,wh,bl,sat,vib,fade,sharp,clar,lutAmt,lutN,vig,vigMid,vigF,grain; uniform float piv,hrot; uniform vec3 lift,gam,gain,offs; uniform vec3 hsl[8];
float lg(float v){return texture(logT,vec2(v*(1.-1./LOGN)+.5/LOGN,.5)).r;}
// Camera log goes to scene light, takes the exposure there, then the Rec.709 colors, and rolls bright light off toward white.
vec3 un(vec4 s){ vec3 c=s.a>0.?s.rgb/s.a:vec3(0.); if(!hasLog)return c; c=clamp(c,0.,1.); c=vec3(lg(c.r),lg(c.g),lg(c.b))*exp2(ex); c=vec3(dot(logM[0],c),dot(logM[1],c),dot(logM[2],c));
 float y=max(luma(c),0.), m=min(c.r,min(c.g,c.b)); if(m<0.) c=y+(c-y)*(y/max(y-m,1e-6)); c=mix(c,.25+.75*(1.-exp(-(c-.25)/.75)),step(.25,c)); return pow(max(c,0.),vec3(1./2.2)); }
void main(){ vec4 s=texture(t,uv); if(s.a<=0.){o=s;return;} vec3 c=un(s);
 if(sharp!=0.||clar!=0.){ vec3 b=vec3(0.),B=vec3(0.); for(int i=0;i<8;i++){float a=float(i)*.7854; vec2 d=vec2(cos(a),sin(a)); b+=un(texture(t,uv+d*px*1.3)); B+=un(texture(t,uv+d*px*14.))+un(texture(t,uv+d*px*7.));} c+=(c-b/8.)*sharp*1.6; float m=1.-abs(luma(c)*2.-1.); c+=(luma(c)-luma(B/16.))*clar*m*1.2; }
 c*=vec3(1.+temp*.28+tint*.1,1.-tint*.16,1.-temp*.28+tint*.1);
 if(ex!=0.&&!hasLog) c=pow(pow(max(c,0.),vec3(2.2))*exp2(ex),vec3(1./2.2));
 float L=luma(c); float mh=smoothstep(.35,.95,L), ms=1.-smoothstep(.05,.6,L);
 c+=c*mh*hi*(hi<0.?.45:.35); c+=ms*sh*(.28*(c+.12)); c+=smoothstep(.55,1.,L)*wh*.25; c+=(1.-smoothstep(0.,.4,L))*bl*.2;
 float pg=con!=0.&&abs(piv-.5)>.004?log(.5)/log(clamp(piv,.05,.95)):1.; if(pg!=1.)c=pow(max(c,0.),vec3(pg));
 c=con>=0.?mix(c,smoothstep(vec3(0.),vec3(1.),c),con*.9):mix(c,vec3(.45)+(c-.45)*.35,-con);
 if(pg!=1.)c=pow(max(c,0.),vec3(1./pg));
 c=max(c+offs,0.); c=max(c+lift*(1.-c),0.); c=pow(c,1./max(vec3(.1),1.+gam)); c*=1.+gain;
 if(hasCurve){ c=clamp(c,0.,1.); c=vec3(texture(curve,vec2(c.r*.99902+.00049,.5)).r,texture(curve,vec2(c.g*.99902+.00049,.5)).g,texture(curve,vec2(c.b*.99902+.00049,.5)).b); }
 L=luma(c); float mx=max(c.r,max(c.g,c.b)), mn=min(c.r,min(c.g,c.b)); float S=mx>0.?(mx-mn)/mx:0.; c=mix(vec3(L),c,sat*(1.+vib*(1.-S)*(vib>0.?1.:.8)));
 if(hrot!=0.){ float Y=luma(c); vec3 h=rgb2hsv(clamp(c,0.,1.)); h.x=fract(h.x+hrot+1.); c=hsv2rgb(h); c+=Y-luma(c); }
 if(hasHsl){ vec3 h=rgb2hsv(clamp(c,0.,1.)); float w=0.; vec3 a=vec3(0.); float H=h.x*360.; float ce[8]=float[8](0.,30.,60.,120.,180.,220.,275.,320.); float wd[8]=float[8](28.,28.,38.,52.,42.,42.,42.,36.);
  for(int i=0;i<8;i++){ float d=abs(H-ce[i]); d=min(d,360.-d); float k=max(0.,1.-d/wd[i]); w+=k; a+=hsl[i]*k; } if(w>0.)a/=max(w,1.); float g=smoothstep(.04,.2,h.y); h.x=fract(h.x+a.x*g/12.); h.y=clamp(h.y*(1.+a.y*g),0.,1.); c=hsv2rgb(h); c*=1.+a.z*g*.6; }
 if(hasHue){ vec3 h=rgb2hsv(clamp(c,0.,1.)); float g=smoothstep(.03,.15,h.y); vec3 a=texture(hue,vec2(h.x*.998+.001,.25)).rgb; float ls=texture(hue,vec2(clamp(luma(c),0.,1.)*.998+.001,.75)).r, ss=texture(hue,vec2(h.y*.998+.001,.75)).g;
  h.x=fract(h.x+a.r*g*.25+1.); c=hsv2rgb(h); float Y=luma(c); c=max(Y+(c-Y)*(1.+a.g)*(1.+ls)*(1.+ss),0.)*(1.+a.b*g*.7); }
 if(hasLut){ vec3 q=clamp((c-lutLo)/(lutHi-lutLo),0.,1.)*(lutN-1.)/lutN+.5/lutN; c=mix(c,texture(lut,q).rgb,lutAmt); }
 c=mix(c,c*(1.-.18*fade)+.14*fade,step(.001,fade));
 if(vig!=0.){ vec2 d=(uv-.5)*vec2(px.y/px.x,1.); d.x*=mix(px.x/px.y,1.,.35); float r=length(d)*1.35; float v=smoothstep(vigMid*.9,vigMid*.9+.15+vigF*.9,r); c=vig<0.?c*(1.+vig*v):mix(c,vec3(1.),vig*v); }
 if(grain>0.){ float n=noise(uv/px*.7+seed*37.)+noise(uv/px*1.3-seed*91.)-1.; c+=n*grain*.22*(1.-.6*luma(clamp(c,0.,1.))); }
 c=clamp(c,0.,1.); o=vec4(c*s.a,s.a); }`.replaceAll('LOGN', LOGN + '.');
// Color ranges: KEY finds the wanted colors, FIX changes them through that matte.
const KEY =
  HEAD +
  `uniform sampler2D t; uniform vec3 H,S,V; uniform bool inv; void main(){ vec4 x=texture(t,uv); vec3 c=x.a>0.?clamp(x.rgb/x.a,0.,1.):vec3(0.), h=rgb2hsv(c); float d=abs(h.x*360.-H.x); d=min(d,360.-d);
 float k=H.y>=180.?1.:(1.-smoothstep(H.y,H.y+H.z+.01,d))*smoothstep(.01,.05,h.y); float y=luma(c);
 k*=smoothstep(S.x-S.z-1e-3,S.x,h.y)*(1.-smoothstep(S.y,S.y+S.z+1e-3,h.y))*smoothstep(V.x-V.z-1e-3,V.x,y)*(1.-smoothstep(V.y,V.y+V.z+1e-3,y)); if(inv)k=1.-k; o=vec4(k,k,k,1.); }`;
const FIX =
  HEAD +
  `uniform sampler2D t,m; uniform float temp,tint,ex,con,sat,hue,amt; uniform bool show; void main(){ vec4 s=texture(t,uv); if(s.a<=0.){o=s;return;} vec3 b=s.rgb/s.a,c=b; float k=texture(m,uv).r;
 c*=vec3(1.+temp*.28+tint*.1,1.-tint*.16,1.-temp*.28+tint*.1); if(ex!=0.) c=pow(pow(max(c,0.),vec3(2.2))*exp2(ex),vec3(1./2.2));
 c=con>=0.?mix(c,smoothstep(vec3(0.),vec3(1.),c),con*.9):mix(c,vec3(.45)+(c-.45)*.35,-con);
 if(hue!=0.){ vec3 h=rgb2hsv(clamp(c,0.,1.)); float Y=luma(c); h.x=fract(h.x+hue+1.); c=hsv2rgb(h); c*=Y/max(luma(c),1e-3); }
 float Y=luma(c); c=Y+(c-Y)*sat; c=clamp(mix(b,c,k*amt),0.,1.); if(show) c=mix(vec3(.12+luma(b)*.35),c,k); o=vec4(c*s.a,s.a); }`;
// Grade nodes. MATTE joins a node's color key (t) and its windows (m). JOIN puts the node's result (t) back: over the
// result so far (a), or, for parallel nodes, as the change it made to its input (s). SEE shows what a node touches.
const MATTE =
  HEAD +
  `uniform sampler2D t,m; uniform bool hasK,hasM; uniform float lo,hi; void main(){ float k=1.; if(hasK)k=clamp((texture(t,uv).r-lo)/max(.01,1.-lo-hi),0.,1.); if(hasM)k*=texture(m,uv).r; o=vec4(k,k,k,1.); }`;
const JOIN =
  HEAD +
  `uniform sampler2D t,a,s,m; uniform bool hasM,add; uniform float amt; void main(){ vec4 x=texture(t,uv),y=texture(a,uv); float k=amt*(hasM?texture(m,uv).r:1.); o=add?clamp(y+(x-texture(s,uv))*k,0.,1.):mix(y,x,k); }`;
const SEE =
  HEAD +
  `uniform sampler2D t,m; uniform bool hasM,bw; void main(){ vec4 s=texture(t,uv); float k=hasM?texture(m,uv).r:1.; vec3 c=s.a>0.?s.rgb/s.a:vec3(0.); o=vec4(bw?vec3(k)*s.a:mix(vec3(.12+luma(c)*.35),c,k)*s.a,s.a); }`;
const BLUR =
  HEAD +
  `uniform sampler2D t; uniform vec2 dir; uniform float r; void main(){ vec4 s=vec4(0.); float w=0.; float n=min(r,24.); float st=max(1.,r/24.); for(float i=-n;i<=n;i++){ float k=exp(-4.5*(i*i)/(n*n+.01)); s+=texture(t,uv+dir*i*st)*k; w+=k; } o=s/w; }`;
const COPY = HEAD + `uniform sampler2D t; void main(){ o=texture(t,uv); }`;
const SHOW =
  HEAD +
  `uniform sampler2D t; uniform bool flip; void main(){ vec4 c=texture(t,flip?vec2(uv.x,1.-uv.y):uv); o=vec4(c.rgb+(hash(gl_FragCoord.xy*.0137)-.5)*.0038,1.); }`; // under half a step of noise, so gradients do not band and exact values stay exact
const BLEND =
  HEAD +
  `uniform sampler2D t,d,m; uniform bool hasMask; uniform float op; uniform int mode;
float mx(vec3 c){return max(c.r,max(c.g,c.b));} float mn(vec3 c){return min(c.r,min(c.g,c.b));}
vec3 SAT(vec3 c,float s){float a=mn(c),z=mx(c);return z>a?(c-a)*s/(z-a):vec3(0.);}
vec3 LUM(vec3 c,float l){c+=l-luma(c);float a=mn(c),z=mx(c);if(a<0.)c=l+(c-l)*l/max(l-a,1e-5);if(z>1.)c=l+(c-l)*(1.-l)/max(z-l,1e-5);return c;}
vec3 B(vec3 b,vec3 s){ if(mode==1)return b*s; if(mode==2)return 1.-(1.-b)*(1.-s); if(mode==3)return mix(2.*b*s,1.-2.*(1.-b)*(1.-s),step(.5,b)); if(mode==4)return mix(b-(1.-2.*s)*b*(1.-b),b+(2.*s-1.)*(sqrt(b)-b),step(.5,s)); if(mode==5)return mix(2.*b*s,1.-2.*(1.-b)*(1.-s),step(.5,s));
 if(mode==6)return min(b+s,1.); if(mode==7)return min(b,s); if(mode==8)return max(b,s); if(mode==9)return abs(b-s); if(mode==10)return min(b/max(1.-s,1e-4),1.); if(mode==11)return 1.-min((1.-b)/max(s,1e-4),1.);
 if(mode==12){float l=luma(b);return clamp(s+(l-luma(s)),0.,1.);} if(mode==13)return clamp(b+(luma(s)-luma(b)),0.,1.); if(mode==14)return max(b-s,0.);
 if(mode==16)return max(b+s-1.,0.); if(mode==17)return luma(b)<luma(s)?b:s; if(mode==18)return luma(b)>luma(s)?b:s; if(mode==19)return mix(1.-min((1.-b)/max(2.*s,1e-4),1.),min(b/max(2.-2.*s,1e-4),1.),step(.5,s)); if(mode==20)return clamp(b+2.*s-1.,0.,1.); if(mode==21)return mix(min(b,2.*s),max(b,2.*s-1.),step(.5,s)); if(mode==22)return step(1.,b+s); if(mode==23)return b+s-2.*b*s; if(mode==24)return min(b/max(s,1e-4),1.);
 if(mode==25)return LUM(SAT(s,mx(b)-mn(b)),luma(b)); if(mode==26)return LUM(SAT(b,mx(s)-mn(s)),luma(b)); return s; }
void main(){ vec4 s=texture(t,uv), b=texture(d,uv); float k=op*(hasMask?texture(m,uv).r:1.); s*=k; if(mode==0){ o=s+b*(1.-s.a); return; } if(mode==15){ o=hash(gl_FragCoord.xy*.0173)<s.a?vec4(s.rgb/s.a,1.):b; return; }
 vec3 cs=s.a>0.?s.rgb/s.a:vec3(0.), cb=b.a>0.?b.rgb/b.a:vec3(0.); vec3 c=mix(cs,B(cb,cs),b.a); o=vec4(c*s.a+b.rgb*(1.-s.a), s.a+b.a*(1.-s.a)); }`;
// Optical flow, worked out for the moment being drawn: where must each point have been in frame A and be in frame B?
const PACK =
  HEAD +
  `uniform sampler2D t,d; uniform vec2 px; void main(){ float a=0.,b=0.; for(int j=0;j<4;j++)for(int i=0;i<4;i++){ vec2 u=uv+(vec2(i,j)-1.5)*.25*px; a+=luma(texture(t,u).rgb); b+=luma(texture(d,u).rgb); } o=vec4(a/16.,b/16.,0.,1.); }`;
const HALVE = HEAD + `uniform sampler2D t; void main(){ o=texture(t,uv); }`;
const FLOW =
  HEAD +
  `uniform sampler2D t,flow; uniform bool first; uniform vec2 px,fpx; uniform float u,fine;
float E(vec2 v){ float e=0.; vec2 a=uv-v*u,b=uv+v*(1.-u); for(int j=-2;j<=2;j++)for(int i=-2;i<=2;i++){ vec2 q=vec2(i,j)*px; e+=abs(texture(t,a+q).r-texture(t,b+q).g); } return e/25.+length(v)*.02; }
void main(){ vec2 v=vec2(0.); float e=E(v);
 if(first){ for(int j=-4;j<=4;j++)for(int i=-4;i<=4;i++){ vec2 c=vec2(i,j)*px; float k=E(c); if(k<e){e=k;v=c;} } }
 else for(int i=0;i<5;i++){ vec2 q=i==0?vec2(0.):i==1?vec2(fpx.x,0.):i==2?vec2(-fpx.x,0.):i==3?vec2(0.,fpx.y):vec2(0.,-fpx.y); vec2 c=texture(flow,uv+q).rg; float k=E(c); if(k<e){e=k;v=c;} }
 float s=1.; for(int n=0;n<4;n++){ if(s<fine)break; vec2 z=v; for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){ if(i==0&&j==0)continue; vec2 c=z+vec2(i,j)*px*s; float k=E(c); if(k<e){e=k;v=c;} } s*=.5; }
 o=vec4(v,0.,1.); }`;
const SMOOTHF =
  HEAD +
  `uniform sampler2D t; uniform vec2 px; void main(){ vec2 m=texture(t,uv).rg,s=m; float w=1.; for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){ vec2 v=texture(t,uv+vec2(i,j)*px).rg; float k=exp(-length((v-m)/px)*.7); s+=v*k; w+=k; } o=vec4(s/w,0.,1.); }`;
const WARP =
  HEAD +
  `uniform sampler2D t,d,flow; uniform float u; uniform bool hasFlow; void main(){ vec4 A=texture(t,uv),B=texture(d,uv); if(!hasFlow){ o=mix(A,B,u); return; }
 vec2 v=texture(flow,uv).rg,p=uv-v*u,q=uv+v*(1.-u); vec4 a=texture(t,p),b=texture(d,q); vec2 z=step(vec2(0.),p)*step(p,vec2(1.)),y=step(vec2(0.),q)*step(q,vec2(1.)); float ia=z.x*z.y,ib=y.x*y.y; vec4 m=mix(a,b,u); if(ia<.5&&ib>.5)m=b; if(ib<.5&&ia>.5)m=a;
 // where the two disagree something was uncovered: lean on the nearer frame instead of showing both
 float e=smoothstep(.12,.4,length(a.rgb-b.rgb)); o=mix(m,u<.5?a:b,e*.85); }`;
const MIXM = HEAD + `uniform sampler2D t,d,m; void main(){ o=mix(texture(d,uv),texture(t,uv),texture(m,uv).r); }`;
const MASK =
  HEAD +
  `uniform sampler2D prev; uniform bool first; uniform vec2 seq,c,hs; uniform float rot,feather,expand; uniform int shape; uniform bool inv; uniform int n; uniform vec2 pt[96]; uniform int op;
void main(){ vec2 q=(vec2(uv.x,1.-uv.y)-.5)*seq; float sd; vec2 z=q-c; float a=-rot; z=mat2(cos(a),sin(a),-sin(a),cos(a))*z;
 if(shape==0){ vec2 h=max(hs,1.); float k=length(z/h); float kk=length(z/(h*h)); sd=k*(k-1.)/max(kk,1e-6); } else if(shape==1){ vec2 d=abs(z)-hs; sd=length(max(d,0.))+min(max(d.x,d.y),0.); }
 else { float d=1e18, s=1.; for(int i=0,j=n-1;i<n;j=i,i++){ vec2 e=pt[j]-pt[i], w=z-pt[i]; vec2 b=w-e*clamp(dot(w,e)/max(dot(e,e),1e-6),0.,1.); d=min(d,dot(b,b)); bvec3 g=bvec3(z.y>=pt[i].y,z.y<pt[j].y,e.x*w.y>e.y*w.x); if(all(g)||all(not(g)))s=-s; } sd=s*sqrt(d); }
 sd-=expand; float v=1.-smoothstep(-feather-.7,feather+.7,sd); if(inv)v=1.-v; float p=first?0.:texture(prev,uv).r; if(!first)v=op==1?p*(1.-v):op==2?p*v:max(p,v); o=vec4(v,v,v,1.); }`;

const U = 'uniform float ';
// Effects: [name, group, params[name,label,min,max,default], body]. body gets vec2 uv, vec2 px (pixel), float T (seconds) and must set o.
export const FX = {
  blur: ['Gaussian blur', 'Blur and sharpen', [['a', 'Blurriness', 0, 200, 20]], null],
  dblur: [
    'Directional blur',
    'Blur and sharpen',
    [
      ['a', 'Length', 0, 200, 40],
      ['b', 'Angle', -180, 180, 0],
    ],
    `vec2 d=vec2(cos(radians(b)),-sin(radians(b)))*px*a*K; vec4 s=vec4(0.); for(int i=-16;i<=16;i++)s+=texture(t,uv+d*float(i)/16.); o=s/33.;`,
  ],
  zblur: [
    'Radial blur',
    'Blur and sharpen',
    [['a', 'Amount', 0, 100, 25]],
    `vec4 s=vec4(0.); vec2 d=uv-.5; for(int i=0;i<28;i++)s+=texture(t,.5+d*(1.-a/100.*float(i)/28.)); o=s/28.;`,
  ],
  lens: [
    'Tilt-shift blur',
    'Blur and sharpen',
    [
      ['a', 'Blurriness', 0, 60, 18],
      ['b', 'Focus height', 0, 100, 50],
      ['c', 'Focus size', 0, 100, 25],
    ],
    `float k=smoothstep(c/200.,c/200.+.25,abs(uv.y-b/100.))*a*K; vec4 s=texture(t,uv); float w=1.; for(int i=1;i<48;i++){float f=float(i),r=sqrt(f/48.)*k; s+=texture(t,uv+vec2(cos(f*2.4),sin(f*2.4))*r*px); w++;} o=s/w;`,
  ],
  sharpen: [
    'Unsharp mask',
    'Blur and sharpen',
    [
      ['a', 'Amount', 0, 300, 80],
      ['b', 'Radius', 1, 20, 2],
    ],
    `vec4 c=texture(t,uv),s=vec4(0.); for(int i=0;i<12;i++){float f=float(i)*.5236; s+=texture(t,uv+vec2(cos(f),sin(f))*px*b*K);} o=vec4(clamp(c.rgb+(c.rgb-s.rgb/12.)*a/60.,0.,c.a),c.a);`,
  ],
  glow: [
    'Glow',
    'Stylize',
    [
      ['a', 'Intensity', 0, 200, 70],
      ['b', 'Radius', 1, 100, 30],
      ['c', 'Threshold', 0, 100, 55],
    ],
    `vec4 s=texture(t,uv); vec3 g=vec3(0.); for(int i=0;i<60;i++){float f=float(i),r=sqrt(f/60.)*b*K; vec3 x=texture(t,uv+vec2(cos(f*2.4),sin(f*2.4))*r*px*2.).rgb; g+=x*smoothstep(c/100.-.1,c/100.+.15,luma(x));} g/=60.; vec3 z=1.-(1.-s.rgb)*(1.-min(g*a/50.,1.)); float al=max(s.a,min(1.,luma(g)*a/50.)); o=vec4(min(z,vec3(al)),al);`,
  ],
  pixel: [
    'Mosaic',
    'Stylize',
    [['a', 'Block size', 2, 200, 24]],
    `vec2 b=px*max(1.,a*K); o=texture(t,(floor(uv/b)+.5)*b);`,
  ],
  poster: [
    'Posterize',
    'Stylize',
    [['a', 'Levels', 2, 16, 5]],
    `vec4 s=texture(t,uv); vec3 c=s.a>0.?s.rgb/s.a:vec3(0.); o=vec4(floor(c*a)/(a-1.),1.)*s.a; o.rgb=min(o.rgb,vec3(o.a));`,
  ],
  edges: [
    'Find edges',
    'Stylize',
    [
      ['a', 'Strength', 0, 200, 100],
      ['b', 'Blend with original', 0, 100, 0],
    ],
    `float gx=0.,gy=0.; for(int i=-1;i<=1;i++){float w=i==0?2.:1.; gx+=w*(luma(texture(t,uv+px*vec2(1,i)).rgb)-luma(texture(t,uv+px*vec2(-1,i)).rgb)); gy+=w*(luma(texture(t,uv+px*vec2(i,1)).rgb)-luma(texture(t,uv+px*vec2(i,-1)).rgb));} vec4 s=texture(t,uv); float e=clamp(length(vec2(gx,gy))*a/70.,0.,1.); o=mix(vec4(vec3(1.-e)*s.a,s.a),s,b/100.);`,
  ],
  halft: [
    'Halftone',
    'Stylize',
    [
      ['a', 'Dot size', 3, 40, 9],
      ['b', 'Color', 0, 100, 100],
    ],
    `float z=a*K; vec2 q=uv/px; float an=.6; mat2 m=mat2(cos(an),sin(an),-sin(an),cos(an)); vec2 g=m*q/z; vec2 ce=(floor(g)+.5); vec2 u2=(transpose(m)*ce*z)*px; vec4 s=texture(t,u2); float r=sqrt(1.-luma(s.rgb))*.72; float d=smoothstep(r+.08,r-.08,length(fract(g)-.5)); vec3 ink=mix(vec3(.05),s.rgb*.75,b/100.); o=vec4(mix(vec3(.96),ink,d),1.)*s.a;`,
  ],
  rgbs: [
    'RGB split',
    'Stylize',
    [
      ['a', 'Distance', 0, 100, 10],
      ['b', 'Angle', -180, 180, 0],
    ],
    `vec2 d=vec2(cos(radians(b)),sin(radians(b)))*px*a*K; vec4 r=texture(t,uv+d),g=texture(t,uv),l=texture(t,uv-d); float al=max(g.a,max(r.a,l.a)); o=vec4(r.r,g.g,l.b,al);`,
  ],
  glitch: [
    'Glitch',
    'Stylize',
    [
      ['a', 'Amount', 0, 100, 40],
      ['b', 'Speed', 0, 100, 50],
    ],
    `float n=floor(T*(4.+b/4.)); float y=floor(uv.y*(6.+20.*hash(vec2(n,3.)))); float k=step(1.-a/130.,hash(vec2(y,n))); float d=(hash(vec2(y*3.1,n))-.5)*k*a/250.; vec4 r=texture(t,uv+vec2(d+a*.00012,0.)),g=texture(t,uv+vec2(d,0.)),l=texture(t,uv+vec2(d-a*.00012,0.)); o=vec4(r.r,g.g,l.b,max(g.a,max(r.a,l.a))); o.rgb*=1.-.12*k*step(.5,fract(uv.y/px.y*.25));`,
  ],
  vhs: [
    'VHS',
    'Stylize',
    [['a', 'Wear', 0, 100, 50]],
    `float A=a/100.; float w=(noise(vec2(uv.y*90.,T*18.))-.5)*.006*A + step(.985-.01*A,noise(vec2(uv.y*6.-T*1.5,T*.5)))*.02*A; vec2 u=uv+vec2(w,0.); vec4 s=texture(t,u); vec3 c=vec3(texture(t,u+vec2(.004*A,0.)).r,s.g,texture(t,u-vec2(.005*A,0.)).b); vec3 b=vec3(0.); for(int i=0;i<8;i++)b+=texture(t,u-vec2(float(i)*.0022*A,0.)).rgb; b/=8.; c=mix(c,b+(luma(c)-luma(b)),.7*A); c*=1.-.14*A*step(.5,fract(uv.y/px.y/(4.*max(K,.5)))); c+=(hash(uv*900.+T)-.5)*.16*A; o=vec4(clamp(c,0.,1.)*s.a,s.a);`,
  ],
  shake: [
    'Camera shake',
    'Distort',
    [
      ['a', 'Amount', 0, 100, 25],
      ['b', 'Speed', 1, 100, 40],
    ],
    `float f=T*b/6.; vec2 d=vec2(noise(vec2(f,1.))-.5,noise(vec2(f,9.))-.5)*a/500.; float r=(noise(vec2(f,5.))-.5)*a/900.; float z=1.-a/420.; vec2 q=(uv-.5)*vec2(px.y/px.x,1.)*z; q=mat2(cos(r),sin(r),-sin(r),cos(r))*q; o=texture(t,q/vec2(px.y/px.x,1.)+.5+d);`,
  ],
  wave: [
    'Wave warp',
    'Distort',
    [
      ['a', 'Height', 0, 100, 12],
      ['b', 'Width', 5, 500, 120],
      ['c', 'Speed', 0, 10, 1],
    ],
    `o=texture(t,uv+vec2(0.,sin(uv.x/px.x/K/b*6.283+T*c*6.283)*a*K*px.y));`,
  ],
  bulge: [
    'Lens distortion',
    'Distort',
    [['a', 'Curvature', -100, 100, 30]],
    `vec2 d=(uv-.5)*vec2(px.y/px.x,1.); float r=dot(d,d); vec2 q=d*(1.+a/100.*(r*1.6-(a>0.?.0:.0))); if(a<0.)q*=1.-a/100.*.12; vec2 u=q/vec2(px.y/px.x,1.)+.5; o=(any(lessThan(u,vec2(0.)))||any(greaterThan(u,vec2(1.))))?vec4(0.):texture(t,u);`,
  ],
  mirror: [
    'Mirror',
    'Distort',
    [
      ['a', 'Position', 0, 100, 50],
      ['b', 'Vertical (0 or 1)', 0, 1, 0],
    ],
    `vec2 u=uv; float p=a/100.; if(b<.5){if(u.x>p)u.x=2.*p-u.x;}else{if(u.y<1.-p)u.y=2.*(1.-p)-u.y;} o=texture(t,abs(u));`,
  ],
  kale: [
    'Kaleidoscope',
    'Distort',
    [
      ['a', 'Segments', 2, 24, 6],
      ['b', 'Rotation', -180, 180, 0],
    ],
    `vec2 d=(uv-.5)*vec2(px.y/px.x,1.); float r=length(d),A=atan(d.y,d.x)+radians(b),s=6.28318/a; A=abs(mod(A,s)-s*.5); o=texture(t,abs(fract((vec2(cos(A),sin(A))*r/vec2(px.y/px.x,1.)+.5)*.5)*2.-1.));`,
  ],
  corner: [
    'Corner pin',
    'Distort',
    [
      ['a', 'Top left X', -50, 100, 0],
      ['b', 'Top left Y', -50, 100, 0],
      ['c', 'Top right X', -50, 100, 0],
      ['d', 'Top right Y', -50, 100, 0],
      ['e', 'Bottom left X', -50, 100, 0],
      ['f', 'Bottom left Y', -50, 100, 0],
      ['g', 'Bottom right X', -50, 100, 0],
      ['h', 'Bottom right Y', -50, 100, 0],
    ],
    `vec2 A=vec2(a,b)/100.,Bq=vec2(1.-c/100.,d/100.),C=vec2(1.-g/100.,1.-h/100.),D=vec2(e/100.,1.-f/100.); vec2 P=vec2(uv.x,1.-uv.y);
   vec2 s=A-Bq+C-D,d1=Bq-C,d2=D-C; float dn=d1.x*d2.y-d1.y*d2.x; float g1=(s.x*d2.y-s.y*d2.x)/dn,h1=(d1.x*s.y-d1.y*s.x)/dn; mat3 M=mat3(Bq.x-A.x+g1*Bq.x,Bq.y-A.y+g1*Bq.y,g1,D.x-A.x+h1*D.x,D.y-A.y+h1*D.y,h1,A.x,A.y,1.); vec3 z=inverse(M)*vec3(P,1.); vec2 w=z.xy/z.z; o=(any(lessThan(w,vec2(0.)))||any(greaterThan(w,vec2(1.))))?vec4(0.):texture(t,vec2(w.x,1.-w.y));`,
  ],
  ckey: [
    'Ultra key (green screen)',
    'Keying',
    [
      ['a', 'Key hue', 0, 360, 120],
      ['b', 'Tolerance', 0, 100, 45],
      ['c', 'Softness', 0, 100, 20],
      ['d', 'Spill removal', 0, 100, 70],
      ['e', 'Show matte (0 or 1)', 0, 1, 0],
      ['f', 'Key saturation', 10, 100, 100],
      ['g', 'Key brightness', 10, 100, 100],
      ['choke', 'Shrink edge', -20, 20, 0],
      ['soft', 'Smooth edge', 0, 20, 0],
      ['lo', 'Clean background', 0, 100, 0],
      ['hi', 'Fill subject', 0, 100, 0],
    ],
    // the matte is measured in the color plane, against the picked color, so dull and dark screens key as well as pure ones
    `mat3 Y=mat3(.299,-.169,.5,.587,-.331,-.419,.114,.5,-.081); vec3 k=hsv2rgb(vec3(a/360.,1.,1.)); vec2 kk=(Y*hsv2rgb(vec3(a/360.,f/100.,g/100.))).yz; float kl=length(kk); vec2 n=kk/kl;
     #define AL(C) dot((Y*(C)).yz,n)/kl
     #define SD(C) abs(dot((Y*(C)).yz,vec2(-n.y,n.x)))/kl
     #define UN(C) ((C).a>0.?(C).rgb/(C).a:vec3(0.))
     float th=(1.-b/100.)*.55+.02;
     #define MT(C) (1.-smoothstep(th,th+.02+c/220.,AL(C)-SD(C)*1.1))
     vec4 s=texture(t,uv); vec3 v=UN(s); float A=MT(v);
     if(abs(choke)>.01){ for(int i=0;i<16;i++){ float z=float(i)*.3927; vec3 w=UN(texture(t,uv+vec2(cos(z),sin(z))*abs(choke)*K*px)); float m=MT(w); A=choke>0.?min(A,m):max(A,m); } }
     if(soft>.01){ float m=A,W=1.; for(int i=1;i<24;i++){ float z=float(i),r=sqrt(z/24.)*soft*K; m+=MT(UN(texture(t,uv+vec2(cos(z*2.4),sin(z*2.4))*r*px))); W++; } A=choke>0.?min(A,m/W):m/W; }
     A=clamp((A-lo/200.)/max(.01,1.-lo/200.-hi/200.),0.,1.);
     float al=AL(v),sp=max(0.,al-SD(v)*.6)*d/100.*min(1.,kl/length((Y*k).yz)); v=clamp(v-k*sp*.9+sp*.35,0.,1.); o=e>.5?vec4(vec3(A),1.)*s.a:vec4(v,1.)*A*s.a;`,
  ],
  lkey: [
    'Luma key',
    'Keying',
    [
      ['a', 'Threshold', 0, 100, 20],
      ['b', 'Softness', 0, 100, 10],
      ['c', 'Key out bright (0 or 1)', 0, 1, 0],
    ],
    `vec4 s=texture(t,uv); float l=s.a>0.?luma(s.rgb/s.a):0.; float m=smoothstep(a/100.-b/200.,a/100.+b/200.+.001,l); o=s*(c>.5?1.-m:m);`,
  ],
  shadow: [
    'Drop shadow',
    'Perspective',
    [
      ['a', 'Opacity', 0, 100, 60],
      ['b', 'Distance', 0, 200, 14],
      ['c', 'Softness', 0, 100, 24],
      ['d', 'Angle', -180, 180, 45],
    ],
    `vec4 s=texture(t,uv); vec2 f=vec2(-cos(radians(d)),sin(radians(d)))*b*K*px; float m=0.; for(int i=0;i<40;i++){float n=float(i),r=sqrt(n/40.)*c*K; m+=texture(t,uv+f+vec2(cos(n*2.4),sin(n*2.4))*r*px).a;} o=s+vec4(0.,0.,0.,m/40.*a/100.)*(1.-s.a);`,
  ],
  stroke: [
    'Outline',
    'Perspective',
    [
      ['a', 'Width', 1, 40, 6],
      ['b', 'Hue', 0, 360, 0],
      ['c', 'Saturation', 0, 100, 0],
      ['d', 'Brightness', 0, 100, 100],
    ],
    `vec4 s=texture(t,uv); float m=0.; for(int i=0;i<24;i++){float n=float(i)*.2618; m=max(m,texture(t,uv+vec2(cos(n),sin(n))*a*K*px).a);} vec3 ink=hsv2rgb(vec3(b/360.,c/100.,d/100.)); o=s+vec4(ink,1.)*m*(1.-s.a);`,
  ],
  tintf: [
    'Duotone',
    'Color',
    [
      ['a', 'Shadow hue', 0, 360, 230],
      ['b', 'Highlight hue', 0, 360, 35],
      ['c', 'Amount', 0, 100, 100],
    ],
    `vec4 s=texture(t,uv); float l=luma(s.a>0.?s.rgb/s.a:vec3(0.)); vec3 z=mix(hsv2rgb(vec3(a/360.,.75,.22)),hsv2rgb(vec3(b/360.,.35,1.)),l); o=vec4(mix(s.rgb,z*s.a,c/100.),s.a);`,
  ],
  invert: [
    'Invert',
    'Color',
    [['a', 'Amount', 0, 100, 100]],
    `vec4 s=texture(t,uv); o=vec4(mix(s.rgb,s.a-s.rgb,a/100.),s.a);`,
  ],
  leave: [
    'Leave color',
    'Color',
    [
      ['a', 'Hue to keep', 0, 360, 0],
      ['b', 'Tolerance', 1, 180, 25],
    ],
    `vec4 s=texture(t,uv); vec3 h=rgb2hsv(s.a>0.?s.rgb/s.a:vec3(0.)); float d=abs(h.x*360.-a); d=min(d,360.-d); float k=(1.-smoothstep(b*.7,b*1.3,d))*smoothstep(.12,.3,h.y); o=vec4(mix(vec3(luma(s.rgb)),s.rgb,k),s.a);`,
  ],
  denoise: [
    'Video denoise',
    'Restore',
    [['a', 'Amount', 0, 100, 40]],
    `vec4 c=texture(t,uv),s=c; float w=1.; float sg=.01+a/100.*.12; for(int i=1;i<40;i++){float f=float(i),r=sqrt(f/40.)*(2.+a/25.); vec4 x=texture(t,uv+vec2(cos(f*2.4),sin(f*2.4))*r*px); vec3 d=x.rgb-c.rgb; float k=exp(-dot(d,d)/(2.*sg*sg)); s+=x*k; w+=k;} o=s/w;`,
  ],
  strobe: [
    'Strobe',
    'Time',
    [
      ['a', 'Flashes per second', 1, 30, 8],
      ['b', 'Strength', 0, 100, 100],
    ],
    `vec4 s=texture(t,uv); float k=step(.5,fract(T*a))*b/100.; o=vec4(mix(s.rgb,vec3(s.a),k),s.a);`,
  ],
  person: [
    'Remove background (people)',
    'Keying',
    [
      ['a', 'Feather', 0, 100, 30],
      ['b', 'Edge shift', -100, 100, 0],
      ['c', 'Blur instead of remove', 0, 100, 0],
    ],
    `vec4 s=texture(t,uv); float m=texture(pm,(puv(uv))).r; float w=.05+a/250.; float e=.5-b/250.; m=smoothstep(e-w,e+w,m); if(c>.5){ vec4 z=vec4(0.); for(int i=0;i<64;i++){float f=float(i),r=sqrt(f/64.)*c*K*.6; z+=texture(t,uv+vec2(cos(f*2.4),sin(f*2.4))*r*px);} o=mix(z/64.,s,m);} else o=s*m;`,
  ],
};
export const BLENDS = [
  'Normal',
  'Multiply',
  'Screen',
  'Overlay',
  'Soft light',
  'Hard light',
  'Add',
  'Darken',
  'Lighten',
  'Difference',
  'Color dodge',
  'Color burn',
  'Color',
  'Luminosity',
  'Subtract',
  'Dissolve',
  'Linear burn',
  'Darker color',
  'Lighter color',
  'Vivid light',
  'Linear light',
  'Pin light',
  'Hard mix',
  'Exclusion',
  'Divide',
  'Hue',
  'Saturation',
];
// The menu order, grouped the way editors expect. Saved projects store the index above, so only add at the end there.
export const BLEND_MENU = [
  0, 15, 7, 1, 11, 16, 17, 8, 2, 10, 6, 18, 3, 4, 5, 19, 20, 21, 22, 9, 23, 14, 24, 25, 26, 12, 13,
];

// The edge of a drawn mask: its own points, or a curve through them. The shader takes up to 96 points.
export function outline(m) {
  const p = m.pts || [],
    n = p.length;
  if (!m.smooth || m.draw || n < 3) return p.slice(0, 96);
  const k = Math.max(1, Math.min(12, Math.floor(96 / n))),
    out = [];
  for (let i = 0; i < n && out.length < 96; i++) {
    const [a, b, c, d] = [-1, 0, 1, 2].map(o => p[(i + o + n) % n]);
    for (let j = 0; j < k; j++) {
      const t = j / k,
        f = z =>
          0.5 *
          (2 * b[z] +
            (c[z] - a[z]) * t +
            (2 * a[z] - 5 * b[z] + 4 * c[z] - d[z]) * t * t +
            (3 * b[z] - a[z] - 3 * c[z] + d[z]) * t * t * t);
      out.push([f(0), f(1)]);
    }
  }
  return out;
}

export class Compositor {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = (this.gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    }));
    if (!gl) throw new Error('This browser has no WebGL 2, which the picture engine needs.');
    canvas.addEventListener('webglcontextlost', e => {
      e.preventDefault();
      this.lost = true;
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this.init();
      this.lost = false;
      this.onrestore?.();
    });
    this.init();
  }
  init() {
    const gl = this.gl;
    this.progs = {};
    this.pool = [];
    this.luts = {};
    this.curves = new Map();
    this.logs = {};
    this.hues = new Map();
    this.trCache = {};
    this.gen = (this.gen || 0) + 1;
    const b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.BROWSER_DEFAULT_WEBGL);
    this.half = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
    this.dummy = this.tex(1, 1, new Uint8Array([0, 0, 0, 0]));
    this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  }
  tex(w, h, data = null, half = false) {
    const gl = this.gl,
      t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    if (half) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    this.params();
    return t;
  }
  params(f) {
    const gl = this.gl;
    for (const [k, v] of [
      [gl.TEXTURE_MIN_FILTER, f || gl.LINEAR],
      [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    ])
      gl.texParameteri(gl.TEXTURE_2D, k, v);
  }
  upload(t, src, mip) {
    const gl = this.gl;
    if (!t || t.gen !== this.gen) t = { id: gl.createTexture(), gen: this.gen };
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t.id);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    this.params(mip ? gl.LINEAR_MIPMAP_LINEAR : 0);
    if (mip) gl.generateMipmap(gl.TEXTURE_2D);
    return t;
  }
  free(t) {
    if (t && t.gen === this.gen) this.gl.deleteTexture(t.id);
  }
  prog(key, fs) {
    if (this.progs[key]) return this.progs[key];
    const gl = this.gl,
      mk = (ty, s) => {
        const x = gl.createShader(ty);
        gl.shaderSource(x, s);
        gl.compileShader(x);
        if (!gl.getShaderParameter(x, gl.COMPILE_STATUS) && !gl.isContextLost())
          throw new Error(key + ': ' + gl.getShaderInfoLog(x));
        return x;
      };
    const p = gl.createProgram();
    gl.attachShader(p, mk(gl.VERTEX_SHADER, VS));
    gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, 'p');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost())
      throw new Error(key + ': ' + gl.getProgramInfoLog(p));
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const a = gl.getActiveUniform(p, i);
      u[a.name.replace('[0]', '')] = [gl.getUniformLocation(p, a.name), a.type];
    }
    return (this.progs[key] = { p, u });
  }
  draw(pr, target, un, w = this.w, h = this.h) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fb : null);
    gl.viewport(0, 0, w, h);
    gl.useProgram(pr.p);
    let unit = 0;
    for (const k in pr.u) {
      const [loc, ty] = pr.u[k];
      let v = un[k];
      if (ty === gl.SAMPLER_2D || ty === gl.SAMPLER_3D) {
        const target3 = ty === gl.SAMPLER_3D;
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(target3 ? gl.TEXTURE_3D : gl.TEXTURE_2D, v?.id || v?.t || v || (target3 ? null : this.dummy));
        gl.uniform1i(loc, unit++);
        continue;
      }
      if (v === undefined) v = 0;
      if (ty === gl.FLOAT) Array.isArray(v) ? gl.uniform1fv(loc, v) : gl.uniform1f(loc, v);
      else if (ty === gl.FLOAT_VEC2) gl.uniform2fv(loc, v || [0, 0]);
      else if (ty === gl.FLOAT_VEC3) gl.uniform3fv(loc, v || [0, 0, 0]);
      else if (ty === gl.FLOAT_VEC4) gl.uniform4fv(loc, v || [0, 0, 0, 0]);
      else if (ty === gl.INT_VEC2) gl.uniform2iv(loc, v || [0, 0]);
      else gl.uniform1i(loc, v | 0);
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  // `deep` keeps 16 bits a channel between steps, so stacked effects do not band. Phones preview in 8 bits to save memory.
  fbo(clear, half = this.deep) {
    const gl = this.gl;
    half = !!half && this.half;
    let f = this.pool.find(f => !f.used && f.w === this.w && f.h === this.h && f.half === half);
    if (!f) {
      f = { w: this.w, h: this.h, half, t: this.tex(this.w, this.h, null, half), fb: gl.createFramebuffer() };
      gl.bindFramebuffer(gl.FRAMEBUFFER, f.fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, f.t, 0);
      this.pool.push(f);
      clear = true;
    }
    f.used = true;
    if (clear) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, f.fb);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    return f;
  }
  rel(f) {
    if (f) f.used = false;
  }
  size(w, h) {
    if (w === this.w && h === this.h) return;
    this.w = w;
    this.h = h;
    if (this.pool.length > 24 || this.pool.some(f => f.w * f.h > w * h * 4)) {
      const gl = this.gl;
      this.pool = this.pool.filter(f => f.used || (gl.deleteTexture(f.t), gl.deleteFramebuffer(f.fb), false));
    }
  }
  // bytes holds 8 bits a channel, or 10 bits packed in a Uint32Array
  setLut(id, n, bytes, { lo = [0, 0, 0], hi = [1, 1, 1] } = {}) {
    const gl = this.gl,
      t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_3D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    if (bytes instanceof Uint32Array)
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB10_A2, n, n, n, 0, gl.RGBA, gl.UNSIGNED_INT_2_10_10_10_REV, bytes);
    else gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB8, n, n, n, 0, gl.RGB, gl.UNSIGNED_BYTE, bytes);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R])
      gl.texParameteri(gl.TEXTURE_3D, k, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    if (this.luts[id]) gl.deleteTexture(this.luts[id].t);
    this.luts[id] = { t, n, lo, hi };
  }
  hueTex(hc) {
    const key = JSON.stringify(hc);
    let t = this.hues.get(key);
    if (t) return t;
    if (this.hues.size > 40) {
      const [k, o] = this.hues.entries().next().value;
      this.gl.deleteTexture(o);
      this.hues.delete(k);
    }
    t = this.floatTex(512, 2, hueTable(hc));
    this.hues.set(key, t);
    return t;
  }
  // a table of plain numbers, four to a pixel, read smoothly
  floatTex(w, h, d) {
    const gl = this.gl,
      t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.FLOAT, d);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    this.params();
    return t;
  }
  curveTex(cv) {
    const key = JSON.stringify(cv);
    let t = this.curves.get(key);
    if (t) return t;
    const m = curveFn(cv.m),
      r = curveFn(cv.r),
      g = curveFn(cv.g),
      b = curveFn(cv.b),
      d = new Float32Array(4096);
    for (let i = 0; i < 1024; i++) {
      const x = m(i / 1023);
      d[i * 4] = clamp(r(x), 0, 1);
      d[i * 4 + 1] = clamp(g(x), 0, 1);
      d[i * 4 + 2] = clamp(b(x), 0, 1);
      d[i * 4 + 3] = 1;
    }
    if (this.curves.size > 60) {
      const [k, o] = this.curves.entries().next().value;
      this.gl.deleteTexture(o);
      this.curves.delete(k);
    }
    t = this.floatTex(1024, 1, d);
    this.curves.set(key, t);
    return t;
  }

  srcProg() {
    return this.prog('src', SRC);
  }
  showProg() {
    return this.prog('show', SHOW);
  }

  // Draws one frame of a sequence into a texture. env supplies media: env.frame(clip, srcTime) -> {tex,w,h,turn}|null, env.text(clip,...) , env.seq(id)
  renderSeq(q, f, env, depth = 0) {
    let acc = this.fbo(true);
    for (const t of videoTracks(q)) {
      if (t.hide) continue;
      for (const L of layersAt(q, t, f)) {
        if (L.adjust) {
          acc = this.adjust(q, L.c, f, acc, env);
          continue;
        }
        let out,
          op = 1,
          mode = 0,
          mask = null;
        if (L.tr) {
          const A = L.a ? this.layer(q, L.a, f, env, depth, true) : this.fbo(true),
            B = L.b ? this.layer(q, L.b, f, env, depth, true) : this.fbo(true);
          out = this.transition(L.tr, A, B, L.u, q);
          this.rel(A);
          this.rel(B);
          mode = (L.b || L.a).p?.blend | 0;
        } else {
          out = this.layer(q, L.c, f, env, depth, false);
          const lt = (f - L.c.s) / q.fps;
          op = val(L.c, 'op', lt) / 100;
          mode = L.c.p?.blend | 0;
        }
        const n = this.fbo();
        this.draw(this.prog('blend', BLEND), n, { t: out.t, d: acc.t, op, mode, hasMask: 0 });
        this.rel(out);
        this.rel(acc);
        acc = n;
      }
    }
    if (depth === 0 && q.caps?.on !== false && q.caps?.items.length && !env.noCaps) {
      const tx = env.caption(q, f / q.fps, this.w, this.h);
      if (tx) {
        const s = this.fbo(true);
        this.draw(this.prog('src', SRC), s, {
          t: tx.tex,
          seq: [this.w, this.h],
          size: [this.w, this.h],
          scl: [1, 1],
          pos: [0, 0],
          anchor: [0, 0],
          crop: [0, 0, 0, 0],
        });
        const n = this.fbo();
        this.draw(this.prog('blend', BLEND), n, { t: s.t, d: acc.t, op: 1 });
        this.rel(s);
        this.rel(acc);
        acc = n;
      }
    }
    return acc;
  }
  // A picture between two source frames. The result reads like an uploaded frame.
  between(r, k, flow) {
    const W = this.w,
      H = this.h,
      at = (w, fn) => {
        this.w = Math.max(2, Math.round(w));
        this.h = Math.max(2, Math.round((w * r.h) / r.w));
        const f = this.fbo(false, true);
        fn(f);
        return f;
      },
      px = () => [1 / this.w, 1 / this.h];
    const pack = at(256, f => this.draw(this.prog('pack', PACK), f, { t: r.tex, d: r.next, px: px() })),
      p1 = at(128, f => this.draw(this.prog('halve', HALVE), f, { t: pack.t })),
      p0 = at(64, f => this.draw(this.prog('halve', HALVE), f, { t: p1.t }));
    if (r.pair && r.pair.cut === undefined) {
      // a cut inside the clip must not be blended across; checked once for each pair of frames
      const gl = this.gl,
        t = (this.cutPx ??= {});
      if (t.gen !== this.gen)
        Object.assign(t, {
          gen: this.gen,
          w: 32,
          h: 18,
          t: this.tex(32, 18),
          fb: gl.createFramebuffer(),
          d: new Uint8Array(32 * 18 * 4),
        });
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.t, 0);
      const [w, h] = [this.w, this.h];
      this.draw(this.prog('halve', HALVE), t, { t: p0.t }, 32, 18);
      gl.readPixels(0, 0, 32, 18, gl.RGBA, gl.UNSIGNED_BYTE, t.d);
      this.w = w;
      this.h = h;
      let s = 0;
      for (let i = 0; i < t.d.length; i += 4) s += Math.abs(t.d[i] - t.d[i + 1]);
      r.pair.cut = s / (32 * 18) > 38;
    }
    let F = null;
    if (!r.pair?.cut && flow && this.half)
      for (const [w, p] of [
        [64, p0],
        [128, p1],
        [256, pack],
      ]) {
        const o = F,
          n = at(w, f =>
            this.draw(this.prog('flow', FLOW), f, {
              t: p.t,
              flow: o?.t,
              first: o ? 0 : 1,
              px: px(),
              fpx: o ? [1 / o.w, 1 / o.h] : [0, 0],
              u: r.mix,
              fine: w === 256 ? 0.12 : 0.5,
            }),
          );
        this.rel(o);
        F = at(w, f => this.draw(this.prog('smoothf', SMOOTHF), f, { t: n.t, px: px() }));
        this.rel(n);
      }
    for (const p of [pack, p1, p0]) this.rel(p);
    const out = r.pair?.cut
      ? null
      : at(Math.min(r.w, Math.max(16, r.w * k)), f =>
          this.draw(this.prog('warp', WARP), f, { t: r.tex, d: r.next, flow: F?.t, hasFlow: F ? 1 : 0, u: r.mix }),
        );
    this.rel(F);
    this.w = W;
    this.h = H;
    return out;
  }
  layer(q, c, f, env, depth, withOp) {
    const lt = (f - c.s) / q.fps,
      k = this.w / q.w;
    let tex,
      w,
      h,
      turn = 0,
      L = this.fbo(true),
      sub = null,
      mid = null,
      crop = null;
    if (c.type === 'color') {
      const x = hex(c.color || '#000');
      const gl = this.gl;
      gl.bindFramebuffer(gl.FRAMEBUFFER, L.fb);
      tex = null;
      this.solid ??= {};
      let s = this.solid[c.color];
      if (!s || s.gen !== this.gen) {
        gl.activeTexture(gl.TEXTURE0);
        s = this.solid[c.color] = { id: this.tex(1, 1, new Uint8Array([...x.map(v => v * 255), 255])), gen: this.gen };
      }
      tex = s;
      w = q.w;
      h = q.h;
    } else if (c.type === 'title') {
      const r = env.text(c, lt, q, k);
      tex = r.tex;
      w = q.w;
      h = q.h;
    } else if (c.type === 'seq') {
      const n = env.seq(c.seq);
      if (n && depth < 5) {
        const W = this.w,
          H = this.h;
        this.size(Math.max(2, Math.round(n.w * k)), Math.max(2, Math.round(n.h * k)));
        sub = this.renderSeq(
          n,
          clamp(Math.floor(srcTime(c, f - c.s, q.fps) * n.fps + 1e-4), 0, Math.max(0, seqEnd(n) - 1)),
          env,
          depth + 1,
        );
        this.w = W;
        this.h = H;
        tex = sub.t;
        w = n.w;
        h = n.h;
      }
    } else {
      const r = env.frame(c, srcTime(c, f - c.s, q.fps), q);
      if (r) {
        tex = r.tex;
        w = r.w;
        h = r.h;
        turn = r.turn || 0;
        crop = r;
        if (r.next && r.mix > 0.03 && r.mix < 0.97) {
          const d = turn & 1 ? [h, w] : [w, h],
            fill = c.p?.fit === 2 ? 1 : Math[c.p?.fit === 1 ? 'max' : 'min'](q.w / d[0], q.h / d[1]);
          mid = this.between(r, fill * k * Math.max(1, val(c, 'scale', lt) / 100), c.p.ip === 2);
          if (mid) tex = mid.t;
        }
      }
    }
    if (!tex) return L;
    const dw = turn & 1 ? h : w,
      dh = turn & 1 ? w : h,
      fit = c.p?.fit | 0;
    let s0 = fit === 2 ? 1 : fit === 1 ? Math.max(q.w / dw, q.h / dh) : Math.min(q.w / dw, q.h / dh);
    if (c.type === 'title' || c.type === 'color') s0 = 1;
    const v = n => val(c, n, lt);
    let sc = v('scale') / 100,
      x = v('x'),
      y = v('y'),
      r = v('rot');
    if (c.stab?.on && c.stab.data) {
      const s = stabAt(c.stab, srcTime(c, f - c.s, q.fps));
      x += s.x * dw * s0 * sc;
      y += s.y * dh * s0 * sc;
      r += s.r;
      sc *= s.z;
    }
    const place = (x, y, sc, r, sx, sy) => ({
      t: tex,
      seq: [q.w, q.h],
      size: [dw * s0, dh * s0],
      scl: [((sc * sx) / 100) * (c.p?.flipH ? -1 : 1) || 1e-4, ((sc * sy) / 100) * (c.p?.flipV ? -1 : 1) || 1e-4],
      pos: [x, y],
      anchor: [v('ax'), v('ay')],
      rot: (r * Math.PI) / 180,
      crop: [v('cl') / 100, v('cr') / 100, v('ct') / 100, v('cb') / 100],
      round_: v('round') / 100,
      turn,
      flipY: sub ? 1 : 0,
    });
    // Motion blur: add up the clip at several moments while the shutter is open. 50 is a normal 180 degree shutter.
    const mb = v('mb'),
      still = place(x, y, sc, r, v('sx'), v('sy'));
    let shots = null;
    if (mb > 0 && this.half && ['x', 'y', 'scale', 'sx', 'sy', 'rot'].some(n => c.k?.[n]?.length > 1)) {
      const at = t => ['x', 'y', 'scale', 'rot', 'sx', 'sy'].map(n => val(c, n, t)),
        now = at(lt),
        open = mb / 100 / q.fps,
        a = at(lt - open / 2),
        b = at(lt + open / 2),
        R = Math.hypot(dw, dh) * s0 * 0.5 * (now[2] / 100),
        far =
          (Math.hypot(b[0] - a[0], b[1] - a[1]) +
            ((Math.abs(b[2] - a[2]) + Math.abs(b[4] - a[4]) + Math.abs(b[5] - a[5])) / 100) * R +
            ((Math.abs(b[3] - a[3]) * Math.PI) / 180) * R) *
          k;
      if (far > 0.7) {
        const n = clamp(Math.ceil(far / 2.5), 3, this.deep ? 32 : 14);
        // offsets from the current pose, so the stabilizer's own correction is kept and not blurred
        shots = Array.from({ length: n }, (_, i) => {
          const p = at(lt + ((i + 0.5) / n - 0.5) * open);
          return place(
            x + p[0] - now[0],
            y + p[1] - now[1],
            sc * (p[2] / (now[2] || 1e-3)),
            r + p[3] - now[3],
            p[4],
            p[5],
          );
        });
      }
    }
    if (shots) {
      const gl = this.gl;
      this.rel(L);
      L = this.fbo(true, true);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE);
      gl.blendColor(0, 0, 0, 1 / shots.length);
      for (const s of shots) this.draw(this.prog('src', SRC), L, s);
      gl.disable(gl.BLEND);
    } else this.draw(this.prog('src', SRC), L, still);
    if (sub) this.rel(sub);
    this.rel(mid);
    L = this.grade(q, c, f, L, env, { size: [dw * s0, dh * s0], scl: sc, pos: [x, y], rot: r, c });
    if (withOp) {
      const o = v('op') / 100;
      if (o < 1) {
        const n = this.fbo(true),
          e = this.fbo(true);
        this.draw(this.prog('blend', BLEND), n, { t: L.t, d: e.t, op: o });
        this.rel(e);
        this.rel(L);
        L = n;
      }
    }
    return L;
  }
  // colour, effects and masks. Masks aim at the whole clip, its colour or its effects.
  grade(q, c, f, L, env, geo) {
    const lt = (f - c.s) / q.fps,
      by = a => (c.masks || []).filter(m => (m.to || 'clip') === a && !m.off);
    const step = (fn, masks) => {
      const n = fn(L);
      if (n === L) return;
      if (masks.length) {
        const m = this.mask(q, masks, lt),
          o = this.fbo();
        this.draw(this.prog('mixm', MIXM), o, { t: n.t, d: L.t, m: m.t });
        this.rel(m);
        this.rel(n);
        this.rel(L);
        L = o;
      } else {
        this.rel(L);
        L = n;
      }
    };
    if (!c.colorOff && hasNodes(c)) step(s => this.nodes(q, c, lt, s, f), []);
    else step(s => this.color(c, lt, s, f), by('color'));
    const fm = by('fx');
    for (const e of c.fx || []) if (!e.off) step(s => this.effect(e, lt, s, q, env, geo), fm);
    const cm = by('clip');
    if (cm.length) {
      const m = this.mask(q, cm, lt),
        n = this.fbo(true),
        e = this.fbo(true);
      this.draw(this.prog('blend', BLEND), n, { t: L.t, d: e.t, m: m.t, hasMask: 1, op: 1 });
      this.rel(m);
      this.rel(e);
      this.rel(L);
      L = n;
    }
    return L;
  }
  adjust(q, c, f, acc, env) {
    // adjustment layer: grade a copy of everything below, then blend it back
    const lt = (f - c.s) / q.fps,
      a = this.fbo();
    this.draw(this.prog('copy', COPY), a, { t: acc.t });
    const g = this.grade(q, c, f, a, env, { size: [q.w, q.h], scl: 1, pos: [0, 0], rot: 0, c });
    const n = this.fbo();
    this.draw(this.prog('blend', BLEND), n, { t: g.t, d: acc.t, op: val(c, 'op', lt) / 100, mode: c.p?.blend | 0 });
    this.rel(g);
    this.rel(acc);
    return n;
  }
  // Works through the grade node by node. `see` is set by the panel: { id, bw } shows what one node touches.
  nodes(q, c, lt, s, f) {
    const see = this.see?.();
    let L = s,
      steps = stepsOf(c);
    const next = o => {
      if (L !== s && L !== o) this.rel(L);
      L = o;
    };
    if (c.log) {
      next(this.color({ log: c.log }, lt, L, f));
      steps[0].of[0] = { ...steps[0].of[0], n: { ...c, log: undefined } };
    }
    for (const { kind, of } of steps) {
      let out = null;
      for (const d of of) {
        if (d.off) continue;
        const o = this.color(d.n, lt, L, f),
          m = this.matteFor(q, c, d, lt, L),
          amt = val(d.n, 'nmix', lt) / 100;
        if (see?.id === d.id) {
          const r = this.fbo();
          this.draw(this.prog('see', SEE), r, { t: o.t, m: m?.t, hasM: m ? 1 : 0, bw: see.bw ? 1 : 0 });
          this.rel(m);
          this.rel(out);
          if (o !== L) this.rel(o);
          next(r);
          return L;
        }
        const under = out || L;
        let r;
        if (kind === 'lay' && d.blend && out) {
          r = this.fbo();
          this.draw(this.prog('blend', BLEND), r, {
            t: o.t,
            d: under.t,
            m: m?.t,
            hasMask: m ? 1 : 0,
            op: amt,
            mode: d.blend,
          });
        } else if (m || amt < 1 || kind === 'par') {
          r = this.fbo();
          this.draw(this.prog('join', JOIN), r, {
            t: o.t,
            a: under.t,
            s: L.t,
            m: m?.t,
            hasM: m ? 1 : 0,
            add: kind === 'par' ? 1 : 0,
            amt,
          });
        } else r = o;
        this.rel(m);
        if (o !== L && o !== r) this.rel(o);
        if (out && out !== r && out !== L) this.rel(out);
        out = r;
      }
      if (out && out !== L) next(out);
    }
    return L;
  }
  matteFor(q, c, d, lt, input) {
    const ms = windowsOf(c, d.id).filter(m => !m.off && !(m.draw && m.pts.length < 3)),
      win = ms.length ? this.mask(q, ms, lt) : null,
      y = d.key && !d.key.off ? d.key : null;
    if (!y) return win;
    const v = n => val(y, n, lt, KEYDEF[n]),
      z = n => v(n) / 100,
      a = this.keyTex(y, v, input),
      o = this.fbo();
    this.draw(this.prog('matte', MATTE), o, {
      t: a.t,
      m: win?.t,
      hasK: 1,
      hasM: win ? 1 : 0,
      lo: z('clo') * 0.95,
      hi: z('chi') * 0.95,
    });
    this.rel(a);
    this.rel(win);
    return o;
  }
  // the colors a range or a key picks out, with its edge softened
  keyTex(r, v, L) {
    const z = n => v(n) / 100,
      a = this.fbo(),
      d = (v('blur') / 1080) * Math.min(this.w, this.h);
    this.draw(this.prog('key', KEY), a, {
      t: L.t,
      H: [((v('h') % 360) + 360) % 360, v('hw'), v('hs')],
      S: [z('s0'), z('s1'), z('ss')],
      V: [z('l0'), z('l1'), z('ls')],
      inv: r.inv ? 1 : 0,
    });
    if (d > 0.3) {
      const b = this.fbo(),
        B = this.prog('blur', BLUR);
      this.draw(B, b, { t: a.t, dir: [1 / this.w, 0], r: d });
      this.draw(B, a, { t: b.t, dir: [0, 1 / this.h], r: d });
      this.rel(b);
    }
    return a;
  }
  color(c, lt, s, f) {
    const cam = LOGS[c.log?.id];
    if (c.colorOff && cam) c = { log: c.log }; // turning color off still shows the footage converted
    const p = c.p || {},
      g = c.color2 || {},
      v = n => val(c, n, lt),
      wheel = n => {
        const x = v(n + 'x'),
          y = v(n + 'y'),
          l = v(n + 'l') / 100;
        const a = Math.atan2(-y, x),
          m = Math.hypot(x, y) / 100,
          h = d => Math.cos(a - (d * Math.PI) / 180) * m;
        return [h(0) * 0.5 + l, h(120) * 0.5 + l, h(240) * 0.5 + l];
      };
    const lut = c.lut && this.luts[c.lut],
      cv = c.curves && !flat(c.curves),
      hs = c.hsl && c.hsl.some(h => h && h.some(Boolean)),
      hc = bent(c.huec),
      rs = c.colorOff ? [] : (c.ranges || []).filter(r => !r.off);
    const nm = [
      'temp',
      'tint',
      'exp',
      'con',
      'hi',
      'sh',
      'wh',
      'bl',
      'vib',
      'fade',
      'sharp',
      'clar',
      'vig',
      'grain',
      'lx',
      'ly',
      'll',
      'mx',
      'my',
      'ml',
      'gx',
      'gy',
      'gl',
      'ox',
      'oy',
      'ol',
      'hue',
    ];
    if (c.colorOff) return s;
    if (!cam && !lut && !cv && !hs && !hc && v('sat') === 100 && nm.every(n => !v(n))) return this.ranges(rs, s, lt);
    const o = this.fbo(),
      z = n => v(n) / 100,
      lift = wheel('l').map(x => x * 0.35),
      gam = wheel('m').map(x => x * 0.8),
      gain = wheel('g').map(x => x * 0.7);
    const un = {
      t: s.t,
      curve: cv ? this.curveTex(c.curves) : null,
      lut: lut ? lut.t : this.anyLut(),
      hasLut: lut ? 1 : 0,
      lutLo: lut?.lo,
      lutHi: lut?.hi || [1, 1, 1],
      hasLog: cam ? 1 : 0,
      logT: cam && (this.logs[c.log.id + !!c.log.legal] ??= this.floatTex(LOGN, 1, logTable(c.log.id, c.log.legal))),
      logM: cam?.m || new Array(9).fill(0),
      hasCurve: cv ? 1 : 0,
      hasHsl: hs ? 1 : 0,
      hasHue: hc ? 1 : 0,
      hue: hc ? this.hueTex(c.huec) : null,
      px: [1 / this.w, 1 / this.h],
      seed: (f % 97) / 97,
      temp: z('temp'),
      tint: z('tint'),
      ex: v('exp'),
      con: z('con'),
      piv: z('piv'),
      hrot: v('hue') / 360,
      offs: wheel('o').map(x => x * 0.3),
      hi: z('hi'),
      sh: z('sh'),
      wh: z('wh'),
      bl: z('bl'),
      sat: z('sat'),
      vib: z('vib'),
      fade: z('fade'),
      sharp: z('sharp'),
      clar: z('clar'),
      lutAmt: z('lutAmt'),
      lutN: lut ? lut.n : 2,
      vig: z('vig'),
      vigMid: z('vigMid'),
      vigF: z('vigF'),
      grain: z('grain'),
      lift,
      gam,
      gain,
      hsl: hs ? c.hsl.flatMap(h => (h || [0, 0, 0]).map(x => x / 100)) : new Array(24).fill(0),
    };
    const P = this.prog('color', COLOR),
      late = rs.length && (un.vig || un.grain); // vignette and grain go on last, so they do not disturb the ranges
    this.draw(P, o, late ? { ...un, vig: 0, grain: 0 } : un);
    if (!rs.length) return o;
    const r = this.ranges(rs, o, lt);
    if (r !== o) this.rel(o);
    if (!late) return r;
    const n = this.fbo(),
      { vig, vigMid, vigF, grain, seed, px, lut: l3, logM, hsl, lutHi } = un;
    this.draw(P, n, { t: r.t, vig, vigMid, vigF, grain, seed, px, lut: l3, logM, hsl, lutHi, lutN: 2, sat: 1 });
    this.rel(r);
    return n;
  }
  // `matte` is set by the panel to show what a range selects
  ranges(rs, s, lt) {
    const show = this.matte?.();
    let L = s;
    for (const r of rs) {
      const v = n => val(r, n, lt, RANGE[n]),
        z = n => v(n) / 100,
        a = this.keyTex(r, v, L),
        o = this.fbo();
      this.draw(this.prog('fix', FIX), o, {
        t: L.t,
        m: a.t,
        temp: z('temp'),
        tint: z('tint'),
        ex: v('exp'),
        con: z('con'),
        sat: z('sat'),
        hue: v('hue') / 360,
        amt: z('amt'),
        show: show === r.id ? 1 : 0,
      });
      this.rel(a);
      if (L !== s) this.rel(L);
      L = o;
    }
    return L;
  }
  anyLut() {
    if (!this.luts._ || this._lg !== this.gen) {
      this.setLut(
        '_',
        2,
        new Uint8Array([
          0, 0, 0, 255, 0, 0, 0, 255, 0, 255, 255, 0, 0, 0, 255, 255, 0, 255, 0, 255, 255, 255, 255, 255,
        ]),
      );
      this._lg = this.gen;
    }
    return this.luts._.t;
  }
  effect(e, lt, s, q, env, geo) {
    const d = FX[e.type];
    if (!d) return s;
    const K = this.w / q.w,
      px = [1 / this.w, 1 / this.h],
      un = { t: s.t, px, K, T: lt };
    for (const [n, , , , def] of d[2]) un[n] = val(e, n, lt, def);
    if (e.type === 'blur') {
      const r = un.a * K;
      if (r < 0.3) return s;
      const a = this.fbo(),
        b = this.fbo(),
        P = this.prog('blur', BLUR);
      this.draw(P, a, { t: s.t, dir: [px[0], 0], r });
      this.draw(P, b, { t: a.t, dir: [0, px[1]], r });
      this.rel(a);
      return b;
    }
    if (e.type === 'person') {
      const m = env.person?.(geo.c, geo.c && srcTime(geo.c, lt * q.fps, q.fps));
      if (!m) return s;
      un.pm = m;
      un.G = [geo.pos[0], geo.pos[1], geo.scl, (geo.rot * Math.PI) / 180];
      un.Q = [q.w, q.h, ...geo.size];
    }
    const extra =
      e.type === 'person'
        ? `uniform sampler2D pm; uniform vec4 G,Q; vec2 puv(vec2 u){ vec2 z=(vec2(u.x,1.-u.y)-.5)*Q.xy-G.xy; float a=-G.w; z=mat2(cos(a),sin(a),-sin(a),cos(a))*z/G.z; return z/Q.zw+.5; }\n`
        : '';
    const P = this.prog(
      'fx_' + e.type,
      HEAD +
        'uniform sampler2D t; uniform vec2 px; uniform float K,T;' +
        d[2].map(p => U + p[0] + ';').join('') +
        extra +
        'void main(){' +
        d[3] +
        ' o=clamp(o,0.,1.); }',
    );
    const o = this.fbo();
    this.draw(P, o, un);
    return o;
  }
  mask(q, ms, lt) {
    let a = null;
    for (const m of ms) {
      const v = (n, d) => val(m, n, lt, d),
        n = this.fbo(),
        pts = outline(m);
      const f = new Array(192).fill(0),
        sx = v('w', 400) / (m.w0 || v('w', 400) || 1),
        sy = v('h', 300) / (m.h0 || v('h', 300) || 1);
      pts.forEach((p, i) => {
        f[i * 2] = p[0] * sx;
        f[i * 2 + 1] = p[1] * sy;
      });
      this.draw(this.prog('mask', MASK), n, {
        prev: a?.t,
        first: a ? 0 : 1,
        seq: [q.w, q.h],
        c: [v('x', 0), v('y', 0)],
        hs: [v('w', 400) / 2, v('h', 300) / 2],
        rot: (v('rot', 0) * Math.PI) / 180,
        feather: v('feather', 20),
        expand: v('expand', 0),
        shape: m.shape === 'rect' ? 1 : m.shape === 'path' ? 2 : 0,
        inv: m.inv ? 1 : 0,
        n: pts.length,
        pt: f,
        op: m.op === 'sub' ? 1 : m.op === 'and' ? 2 : 0,
      });
      this.rel(a);
      a = n;
    }
    return a;
  }
  setTransitions(list) {
    this.trDefs = Object.fromEntries(list.map(t => [t.name, t]));
  }
  transition(tr, A, B, u, q) {
    const d = this.trDefs?.[tr.type] || this.trDefs?.Fade,
      o = this.fbo();
    if (!d) {
      this.draw(
        this.prog(
          'tfade',
          HEAD + 'uniform sampler2D A,B; uniform float u; void main(){o=mix(texture(A,uv),texture(B,uv),u);}',
        ),
        o,
        { A: A.t, B: B.t, u },
      );
      return o;
    }
    let P;
    try {
      P = this.prog(
        'tr_' + d.name,
        `#version 300 es\nprecision highp float; precision highp int; in vec2 uv; out vec4 outc; uniform sampler2D A,B; uniform float progress,ratio;\n#define texture2D texture\nvec4 getFromColor(vec2 p){return texture(A,p);} vec4 getToColor(vec2 p){return texture(B,p);}\n${d.glsl}\nvoid main(){ outc=clamp(transition(uv),0.,1.); }`,
      );
    } catch (e) {
      console.warn(e.message);
      delete this.trDefs[tr.type];
      this.rel(o);
      return this.transition({ ...tr, type: 'Fade' }, A, B, u, q);
    }
    this.draw(P, o, { A: A.t, B: B.t, progress: u, ratio: this.w / this.h, ...d.defaultParams, ...tr.params });
    return o;
  }
  render(q, f, env, w, h) {
    // whole frame to the canvas
    if (this.lost) return;
    const W = Math.max(2, w & ~1),
      H = Math.max(2, h & ~1);
    if (this.canvas.width !== W || this.canvas.height !== H) {
      this.canvas.width = W;
      this.canvas.height = H;
    }
    this.size(W, H);
    this.gl.disable(this.gl.BLEND);
    for (const p of this.pool) p.used = false;
    const r = this.renderSeq(q, f, env);
    this.draw(this.prog('show', SHOW), null, { t: r.t }, W, H);
    this.last = r;
    this.rel(r);
  }
  read(w, h) {
    // small copy of the last frame for scopes and analysis
    const gl = this.gl,
      W = this.w,
      H = this.h;
    if (!this.last) return null;
    if (!this.rd || this.rd.w !== w || this.rd.h !== h) {
      if (this.rd) (gl.deleteTexture(this.rd.t), gl.deleteFramebuffer(this.rd.fb));
      this.rd = { w, h, t: this.tex(w, h), fb: gl.createFramebuffer(), px: new Uint8Array(w * h * 4) };
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.rd.fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.rd.t, 0);
    }
    this.draw(this.prog('show', SHOW), this.rd, { t: this.last.t, flip: 1 }, w, h);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, this.rd.px);
    this.w = W;
    this.h = H;
    return this.rd;
  }
}

// What a track shows at a frame: one clip, or two clips and a transition.
export function layersAt(q, t, f) {
  const cs = clipsOn(q, t.id).filter(c => !c.off),
    out = [];
  for (const c of cs) {
    const T = c.tin;
    if (T && c.type !== 'adjust') {
      const p = prevClip(q, c),
        both = p && !p.off && p.type !== 'adjust',
        a = both ? c.s - Math.floor(T.d / 2) : c.s,
        u = (f - a + 0.5) / T.d;
      if (f >= a && f < a + T.d) return [{ tr: T, a: both ? p : null, b: c, u: clamp(u, 0, 1) }];
    }
    const O = c.tout;
    if (O && c.type !== 'adjust' && !nextClip(q, c)?.tin) {
      const a = end(c) - O.d;
      if (f >= a && f < end(c)) return [{ tr: O, a: c, b: null, u: clamp((f - a + 0.5) / O.d, 0, 1) }];
    }
  }
  const c = cs.find(c => f >= c.s && f < end(c));
  if (c) out.push({ c, adjust: c.type === 'adjust' });
  return out;
}
export function visibleClips(q, f, seqOf, depth = 0, acc = []) {
  // every media clip needed for a frame, with its source time
  for (const t of videoTracks(q))
    if (!t.hide)
      for (const L of layersAt(q, t, f))
        for (const c of [L.c, L.a, L.b])
          if (c) {
            if (c.type === 'av') acc.push({ c, t: srcTime(c, f - c.s, q.fps), q });
            else if (c.type === 'seq' && depth < 5) {
              const n = seqOf(c.seq);
              if (n)
                visibleClips(
                  n,
                  clamp(Math.floor(srcTime(c, f - c.s, q.fps) * n.fps + 1e-4), 0, Math.max(0, seqEnd(n) - 1)),
                  seqOf,
                  depth + 1,
                  acc,
                );
            }
          }
  return acc;
}
export function stabAt(s, t) {
  const d = s.data,
    i = clamp((t - d.t0) * d.rate, 0, d.x.length - 1),
    a = Math.floor(i),
    b = Math.min(a + 1, d.x.length - 1),
    u = i - a,
    m = k => d[k][a] * (1 - u) + d[k][b] * u;
  return { x: m('x'), y: m('y'), r: m('r'), z: s.zoom || 1 };
}
const hex = h =>
  [1, 3, 5].map(i => parseInt(h.length === 4 ? h[(i + 1) / 2] + h[(i + 1) / 2] : h.slice(i, i + 2), 16) / 255);
export const flat = c => ['m', 'r', 'g', 'b'].every(k => isId(c[k]));
