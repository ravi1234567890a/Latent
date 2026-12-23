const K = new Uint32Array([
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
]);
const rr=(x,n)=>(x>>>n)|(x<<(32-n));
class SHA256 {
  constructor(){this.h=new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);this.buf=new Uint8Array(64);this.used=0;this.bytes=0n;}
  update(input){
    const d=input instanceof Uint8Array?input:new Uint8Array(input);this.bytes+=BigInt(d.length);let p=0;
    if(this.used){const n=Math.min(64-this.used,d.length);this.buf.set(d.subarray(0,n),this.used);this.used+=n;p+=n;if(this.used===64){this.compress(this.buf);this.used=0;}}
    while(p+64<=d.length){this.compress(d.subarray(p,p+64));p+=64;}
    if(p<d.length){this.buf.set(d.subarray(p),0);this.used=d.length-p;}return this;
  }
  compress(b){
    const w=new Uint32Array(64),v=new DataView(b.buffer,b.byteOffset,64);
    for(let i=0;i<16;i++)w[i]=v.getUint32(i*4,false);
    for(let i=16;i<64;i++){const a=w[i-15],z=w[i-2],s0=rr(a,7)^rr(a,18)^(a>>>3),s1=rr(z,17)^rr(z,19)^(z>>>10);w[i]=(w[i-16]+s0+w[i-7]+s1)>>>0;}
    let [a,b0,c,d,e,f,g,h]=this.h;
    for(let i=0;i<64;i++){const s1=rr(e,6)^rr(e,11)^rr(e,25),ch=(e&f)^(~e&g),t1=(h+s1+ch+K[i]+w[i])>>>0,s0=rr(a,2)^rr(a,13)^rr(a,22),maj=(a&b0)^(a&c)^(b0&c),t2=(s0+maj)>>>0;h=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b0;b0=a;a=(t1+t2)>>>0;}
    const q=[a,b0,c,d,e,f,g,h];for(let i=0;i<8;i++)this.h[i]=(this.h[i]+q[i])>>>0;
  }
  digest(){const bits=this.bytes*8n,n=this.used<56?64:128,t=new Uint8Array(n);t.set(this.buf.subarray(0,this.used));t[this.used]=128;new DataView(t.buffer).setBigUint64(n-8,bits,false);for(let p=0;p<n;p+=64)this.compress(t.subarray(p,p+64));return [...this.h].map(x=>x.toString(16).padStart(8,'0')).join('');}
}
export async function hashBlob(blob,onProgress=()=>{}){
  const h=new SHA256(),total=Math.max(1,blob.size);
  if(blob.stream){const reader=blob.stream().getReader();let done=0;try{while(true){const q=await reader.read();if(q.done)break;h.update(q.value);done+=q.value.byteLength;onProgress(Math.min(1,done/total));}}finally{reader.releaseLock();}}
  else{const chunk=4*1024*1024;for(let p=0;p<blob.size;p+=chunk){h.update(new Uint8Array(await blob.slice(p,p+chunk).arrayBuffer()));onProgress(Math.min(1,(p+chunk)/total));}}
  if(!blob.size)onProgress(1);return h.digest();
}
export const uid=()=>globalThis.crypto?.randomUUID?.()||('r-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,9));
export const isoNow=()=>new Date().toISOString();
export const DEFAULT_CODES=[
  {id:'observation',label:'Observation',color:'#65a9e8',description:'A directly observed feature.'},
  {id:'question',label:'Question',color:'#c4a4f4',description:'An item requiring follow-up.'},
  {id:'anomaly',label:'Anomaly',color:'#e8a35e',description:'An unexpected or potentially important feature.'},
  {id:'control',label:'Control',color:'#78bd93',description:'A control or comparison condition.'},
  {id:'event',label:'Event',color:'#e17f8c',description:'A time-bounded event in a recording.'}
];
export function createProject(fields={}){
  const now=isoNow(),name=fields.name||'Untitled research study';
  const p={schemaVersion:1,id:uid(),name,createdAt:now,updatedAt:now,revision:1,
    metadata:{title:fields.title||name,discipline:fields.discipline||'General research',researcher:fields.researcher||'',institution:fields.institution||'',protocolId:fields.protocolId||'',ethicsReference:fields.ethicsReference||'',studyDescription:fields.studyDescription||'',methods:fields.methods||'',notes:fields.notes||''},
    assets:[],codebook:DEFAULT_CODES.map(x=>({...x})),annotations:[],calibrations:{},audit:[]};
  appendAudit(p,'study-created',p.id,{schemaVersion:1});return p;
}
const clone=x=>{try{return structuredClone(x);}catch{return JSON.parse(JSON.stringify(x??{}));}};
export function appendAudit(p,action,subjectId,details={},actor){
  const e={id:uid(),at:isoNow(),actor:(actor||p.metadata?.researcher||'Researcher').trim()||'Researcher',action,subjectId:subjectId||p.id,details:clone(details)};
  p.audit||=[];p.audit.push(e);p.updatedAt=e.at;p.revision=(p.revision||0)+1;return e;
}
export function validateProject(p){
  const e=[];if(!p||typeof p!=='object')return ['Project is not an object.'];
  if(p.schemaVersion!==1)e.push('Unsupported project schema: '+p.schemaVersion+'.');
  if(!p.id)e.push('Project ID is missing.');
  for(const key of ['assets','annotations','audit','codebook'])if(!Array.isArray(p[key]))e.push('Project '+key+' collection is invalid.');
  if(!Array.isArray(p.assets)||!Array.isArray(p.annotations)||!Array.isArray(p.codebook))return e;
  const unique=(items,key,label)=>{const seen=new Set();for(const item of items||[]){const id=item?.[key];if(!id)e.push(label+' is missing an ID.');else if(seen.has(id))e.push('Duplicate '+label.toLowerCase()+' ID: '+id+'.');else seen.add(id);}};
  unique(p.assets,'id','Source');unique(p.annotations,'id','Annotation');unique(p.codebook,'id','Code');
  const assets=new Map((p.assets||[]).map(x=>[x.id,x])),codes=new Set((p.codebook||[]).map(x=>x.id));
  const unit=n=>Number.isFinite(n)&&n>=0&&n<=1;
  const point=q=>Array.isArray(q)&&q.length===2&&unit(q[0])&&unit(q[1]);
  const polygonArea=pts=>{let sum=0;for(let i=0;i<pts.length;i++){const a=pts[i],b=pts[(i+1)%pts.length];sum+=a[0]*b[1]-b[0]*a[1];}return Math.abs(sum)/2;};
  for(const s of p.assets||[]){if(!s.name)e.push('Source '+s.id+' has no filename.');if(s.sha256&&!/^[a-f0-9]{64}$/i.test(s.sha256))e.push('Source '+s.id+' has an invalid SHA-256 digest.');if(s.size!=null&&(!Number.isFinite(s.size)||s.size<0))e.push('Source '+s.id+' has an invalid byte size.');}
  for(const a of p.annotations||[]){
    const source=assets.get(a.assetId);
    if(!a.id||!source)e.push('Annotation '+(a.id||'(unnamed)')+' refers to a missing source.');
    if(a.code&&!codes.has(a.code))e.push('Annotation '+a.id+' refers to an unknown code: '+a.code+'.');
    if(a.kind==='event'){
      if(source?.kind!=='video')e.push('Event '+a.id+' must reference a video source.');
      if(!Number.isFinite(a.startMs)||!Number.isFinite(a.endMs)||a.startMs<0||a.endMs<a.startMs)e.push('Event '+a.id+' has invalid time bounds.');
      else if(Number.isFinite(source?.duration)&&a.endMs>source.duration*1000+1000)e.push('Event '+a.id+' exceeds the source duration.');
    }else if(a.kind==='spatial'){
      const g=a.geometry;let valid=false;
      if(g?.type==='point')valid=unit(g.x)&&unit(g.y);
      else if(g?.type==='line')valid=Array.isArray(g.points)&&g.points.length===2&&g.points.every(point)&&Math.hypot(g.points[1][0]-g.points[0][0],g.points[1][1]-g.points[0][1])>0;
      else if(g?.type==='rect')valid=[g.x,g.y,g.w,g.h].every(Number.isFinite)&&g.x>=0&&g.y>=0&&g.w>0&&g.h>0&&g.x+g.w<=1&&g.y+g.h<=1;
      else if(g?.type==='polygon')valid=Array.isArray(g.points)&&g.points.length>=3&&g.points.every(point)&&polygonArea(g.points)>1e-10;
      if(!valid)e.push('Spatial annotation '+a.id+' has invalid or unsupported geometry.');
      if(a.frameMs!=null&&(!Number.isFinite(a.frameMs)||a.frameMs<0||(Number.isFinite(source?.duration)&&a.frameMs>source.duration*1000+1000)))e.push('Spatial annotation '+a.id+' has an invalid video timestamp.');
    }else e.push('Annotation '+a.id+' has an unknown kind.');
  }
  for(const [id,c] of Object.entries(p.calibrations||{}))if(!assets.has(id)||!Number.isFinite(c?.pixelsPerUnit)||c.pixelsPerUnit<=0||!c.unit)e.push('Calibration for source '+id+' is invalid.');
  return e;
}
export function measurementFor(a,asset,cal){
  if(!asset||!a?.geometry)return null;const g=a.geometry,w=asset.width||0,h=asset.height||0,dist=(p,q)=>Math.hypot((q[0]-p[0])*w,(q[1]-p[1])*h);
  if(g.type==='line'&&g.points?.length===2){const px=dist(g.points[0],g.points[1]);return cal?.pixelsPerUnit?{pixels:+px.toFixed(3),value:+(px/cal.pixelsPerUnit).toFixed(6),unit:cal.unit}:{pixels:+px.toFixed(3),value:null,unit:'px'};}
  if(g.type==='rect'){const x=Math.abs(g.w*w),y=Math.abs(g.h*h),area=x*y;return cal?.pixelsPerUnit?{widthPx:+x.toFixed(3),heightPx:+y.toFixed(3),value:+(area/cal.pixelsPerUnit**2).toFixed(6),unit:cal.unit+'²'}:{widthPx:+x.toFixed(3),heightPx:+y.toFixed(3),areaPx:+area.toFixed(3),value:null,unit:'px²'};}
  if(g.type==='polygon'&&Array.isArray(g.points)&&g.points.length>=3){const pts=g.points.map(p=>[p[0]*w,p[1]*h]);let sum=0;for(let i=0;i<pts.length;i++){const a=pts[i],b=pts[(i+1)%pts.length];sum+=a[0]*b[1]-b[0]*a[1];}const px=Math.abs(sum)/2;return cal?.pixelsPerUnit?{areaPx:+px.toFixed(3),value:+(px/cal.pixelsPerUnit**2).toFixed(6),unit:cal.unit+'²'}:{areaPx:+px.toFixed(3),value:null,unit:'px²'};}
  return null;
}
const cell=v=>{const s=v==null?'':typeof v==='object'?JSON.stringify(v):String(v);return /[",\r\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;};
export function observationsCSV(p){
  const rows=[['annotation_id','source_id','source_filename','source_sha256','kind','code','label','observer','start_ms','end_ms','frame_ms','geometry_json','measurement_json','note','created_at']];
  for(const a of p.annotations||[]){const s=p.assets.find(x=>x.id===a.assetId);rows.push([a.id,a.assetId,s?.name,s?.sha256,a.kind,a.code,a.label,a.observer,a.startMs,a.endMs,a.frameMs,a.geometry,a.measurement,a.note,a.createdAt]);}
  return rows.map(r=>r.map(cell).join(',')).join('\r\n')+'\r\n';
}
export const safeName=n=>String(n||'source').normalize('NFKD').replace(/[^\w.-]+/g,'_').replace(/^\./g,'_').replace(/\.\./g,'_').slice(0,120)||'source';
export function spatialAnnotations(p){
  return {
    schema:'https://latent.studio/schemas/spatial-annotations/1.0',
    coordinateSystem:'source-pixel-origin-top-left',
    coordinateNote:'Geometry is exported in source pixels, with normalized source coordinates preserved separately. Coordinates are not geographic.',
    sources:(p.assets||[]).filter(s=>s.kind==='image'||s.kind==='video').map(s=>({
      id:s.id,name:s.name,kind:s.kind,sha256:s.sha256,width:s.width,height:s.height,
      annotations:(p.annotations||[]).filter(a=>a.assetId===s.id&&a.kind==='spatial').map(a=>{
        const g=a.geometry,w=s.width||0,h=s.height||0;
        const px=g?.type==='point'?{type:'Point',x:g.x*w,y:g.y*h}
          :g?.type==='line'?{type:'LineString',points:g.points.map(q=>[q[0]*w,q[1]*h])}
          :g?.type==='rect'?{type:'Rectangle',x:g.x*w,y:g.y*h,width:g.w*w,height:g.h*h}
          :g?.type==='polygon'?{type:'Polygon',points:g.points.map(q=>[q[0]*w,q[1]*h])}:null;
        return {id:a.id,code:a.code,label:a.label,observer:a.observer,note:a.note,geometryNormalized:g,geometryPixels:px,frameMs:a.frameMs,measurement:a.measurement,createdAt:a.createdAt};
      })
    }))
  };
}
const xml=s=>String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
export function toEAF(p,asset){
  const ev=(p.annotations||[]).filter(a=>a.assetId===asset.id&&a.kind==='event').sort((a,b)=>a.startMs-b.startMs),times=[...new Set(ev.flatMap(a=>[Math.max(0,Math.round(a.startMs)),Math.max(0,Math.round(a.endMs))]))].sort((a,b)=>a-b),slot=new Map(times.map((t,i)=>[t,'ts'+(i+1)])),codes=[...new Set(ev.map(a=>a.code||'event'))];
  const tiers=codes.map(code=>{const name=String(code).replace(/[^A-Za-z0-9_.-]/g,'_')||'event',items=ev.filter(a=>(a.code||'event')===code).map(a=>{const val=[a.label,a.note,a.observer?'Observer: '+a.observer:''].filter(Boolean).join(' | ');return '<ANNOTATION><ALIGNABLE_ANNOTATION ANNOTATION_ID="'+xml(a.id)+'" TIME_SLOT_REF1="'+slot.get(Math.max(0,Math.round(a.startMs)))+'" TIME_SLOT_REF2="'+slot.get(Math.max(0,Math.round(a.endMs)))+'"><ANNOTATION_VALUE>'+xml(val)+'</ANNOTATION_VALUE></ALIGNABLE_ANNOTATION></ANNOTATION>';}).join('');return '<TIER TIER_ID="'+xml(name)+'" LINGUISTIC_TYPE_REF="default-lt">'+items+'</TIER>';}).join('');
  const slots=times.map((t,i)=>'<TIME_SLOT TIME_SLOT_ID="ts'+(i+1)+'" TIME_VALUE="'+t+'"/>').join(''),media='../assets/'+asset.id+'-'+safeName(asset.name);
  return '<?xml version="1.0" encoding="UTF-8"?>\n<ANNOTATION_DOCUMENT AUTHOR="'+xml(p.metadata?.researcher||'')+'" DATE="'+xml(isoNow())+'" FORMAT="3.0" VERSION="3.0"><HEADER MEDIA_FILE="" TIME_UNITS="milliseconds"><MEDIA_DESCRIPTOR MEDIA_URL="'+xml(media)+'" MIME_TYPE="'+xml(asset.mimeType||'video/mp4')+'" RELATIVE_MEDIA_URL="'+xml(media)+'"/></HEADER><TIME_ORDER>'+slots+'</TIME_ORDER>'+tiers+'<LINGUISTIC_TYPE LINGUISTIC_TYPE_ID="default-lt" TIME_ALIGNABLE="true" GRAPHIC_REFERENCES="false"/></ANNOTATION_DOCUMENT>';
}
export function analysisSummary(p){
  const annotations=(p.annotations||[]).filter(a=>!a.deletedAt);
  const countBy=key=>annotations.reduce((out,a)=>{const value=String(a[key]||'Unspecified');out[value]=(out[value]||0)+1;return out;},{});
  const bySource=(p.assets||[]).map(s=>({sourceId:s.id,name:s.name,kind:s.kind,annotationCount:annotations.filter(a=>a.assetId===s.id).length}));
  const events=annotations.filter(a=>a.kind==='event'&&Number.isFinite(a.startMs)&&Number.isFinite(a.endMs));
  return {schemaVersion:1,generatedAt:isoNow(),studyId:p.id,title:p.metadata?.title||p.name,
    sourceCount:(p.assets||[]).length,annotationCount:annotations.length,
    countsByCode:countBy('code'),countsByObserver:countBy('observer'),countsByKind:countBy('kind'),
    countsByGeometry:annotations.filter(a=>a.geometry).reduce((out,a)=>{const t=a.geometry.type;out[t]=(out[t]||0)+1;return out;},{}),
    sources:bySource,summedEventDurationMs:events.reduce((total,a)=>total+Math.max(0,a.endMs-a.startMs),0),
    eventDurationNote:'Summed coded interval duration; overlapping events are counted independently and this is not wall-clock coverage.',
    interpretationNote:'Descriptive record counts only. This summary does not calculate inferential statistics or establish scientific validity.'};
}
export async function buildCrateFiles(p,assetBlobs,onProgress=()=>{}){
  const entries=[
    {name:'study.json',blob:new Blob([JSON.stringify(p,null,2)],{type:'application/json'}),encodingFormat:'application/json'},
    {name:'annotations.json',blob:new Blob([JSON.stringify({schemaVersion:1,studyId:p.id,annotations:p.annotations},null,2)],{type:'application/json'}),encodingFormat:'application/json'},
    {name:'observations.csv',blob:new Blob([observationsCSV(p)],{type:'text/csv;charset=utf-8'}),encodingFormat:'text/csv'},
    {name:'spatial-annotations.json',blob:new Blob([JSON.stringify(spatialAnnotations(p),null,2)],{type:'application/json'}),encodingFormat:'application/json'},
    {name:'provenance.jsonl',blob:new Blob([(p.audit||[]).map(x=>JSON.stringify(x)).join('\n')+'\n'],{type:'application/x-ndjson'}),encodingFormat:'application/x-ndjson'},
    {name:'analysis-summary.json',blob:new Blob([JSON.stringify(analysisSummary(p),null,2)],{type:'application/json'}),encodingFormat:'application/json'}
  ];
  const assets=p.assets||[];let checked=0;for(const a of assets){const blob=assetBlobs.get(a.id);if(!blob)throw new Error('Original source file is missing: '+a.name);const digest=await hashBlob(blob,q=>onProgress((checked+q)/Math.max(1,assets.length)));if(a.sha256&&digest!==a.sha256)throw new Error('Source integrity verification failed for '+a.name+'. The stored file does not match its import-time SHA-256 digest.');entries.push({name:'assets/'+a.id+'-'+safeName(a.name),blob,encodingFormat:a.mimeType||'application/octet-stream',sha256:digest});if(a.kind==='video'&&(p.annotations||[]).some(x=>x.assetId===a.id&&x.kind==='event'))entries.push({name:'annotations/'+a.id+'.eaf',blob:new Blob([toEAF(p,a)],{type:'application/xml'}),encodingFormat:'application/xml'});checked++;onProgress(checked/Math.max(1,assets.length));}
  const nodes=[];for(const e of entries){e.sha256||=await hashBlob(e.blob);nodes.push({'@id':e.name,'@type':'File',name:e.name,encodingFormat:e.encodingFormat,contentSize:e.blob.size,sha256:e.sha256});}
  const root={'@id':'./','@type':'Dataset',name:p.metadata?.title||p.name,description:p.metadata?.studyDescription||'Research media, annotations, observations, and provenance exported from Latent.',datePublished:p.createdAt,dateModified:p.updatedAt,hasPart:entries.map(e=>({'@id':e.name}))};
  if(p.metadata?.researcher)root.creator=[{'@id':'#researcher'}];
  const graph=[{'@id':'ro-crate-metadata.json','@type':'CreativeWork',conformsTo:{'@id':'https://w3id.org/ro/crate/1.1'},about:{'@id':'./'}},root,...nodes];
  if(p.metadata?.researcher)graph.push({'@id':'#researcher','@type':'Person',name:p.metadata.researcher,affiliation:p.metadata.institution||undefined});
  entries.unshift({name:'ro-crate-metadata.json',blob:new Blob([JSON.stringify({'@context':'https://w3id.org/ro/crate/1.1/context','@graph':graph},null,2)],{type:'application/ld+json'}),encodingFormat:'application/ld+json'});
  return entries;
}
