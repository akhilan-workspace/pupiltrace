/* PupilTrace v2.0 detector and analysis, copied from the v2.0 index.html (branch v2.0) and wrapped for Node,
 * so the old and new pipelines can be compared on identical frames. Only change: detectPupil takes a grey
 * buffer instead of reading a <canvas> (at a 150-px ROI the old code sampled every pixel, so this is identical). */
'use strict';
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const mean=a=>a.length?a.reduce((s,v)=>s+v,0)/a.length:0;
const std=a=>{ if(a.length<2)return 0; const m=mean(a); return Math.sqrt(a.reduce((s,v)=>s+(v-m)*(v-m),0)/(a.length-1)); };
const median=a=>{ const b=[...a].filter(v=>isFinite(v)).sort((x,y)=>x-y),m=b.length>>1; return b.length?(b.length%2?b[m]:(b[m-1]+b[m])/2):0; };
function movingAverage(a,win){ if(win<=1)return a.slice(); const o=new Array(a.length),h=win>>1;
  for(let i=0;i<a.length;i++){ let s=0,c=0; for(let j=i-h;j<=i+h;j++) if(j>=0&&j<a.length&&isFinite(a[j])){s+=a[j];c++;} o[i]=c?s/c:a[i]; } return o; }
function fillNaN(a){ const o=a.slice(),n=a.length; let last=null;
  for(let i=0;i<n;i++){ if(isFinite(o[i]))last=o[i]; else if(last!=null)o[i]=last; }
  let nx=null; for(let i=n-1;i>=0;i--){ if(isFinite(o[i]))nx=o[i]; else if(nx!=null)o[i]=nx; else o[i]=0; } return o; }

function nearestIdx(t,v){ let bi=0,bd=Infinity; for(let i=0;i<t.length;i++){ const d=Math.abs(t[i]-v); if(d<bd){bd=d;bi=i;} } return bi; }
function diff(a){ const o=[]; for(let i=1;i<a.length;i++)o.push(a[i]-a[i-1]); return o; }

function erode(m,w,h){ const o=new Uint8Array(w*h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){ const i=y*w+x; let k=m[i];
    if(k){ if(x==0||x==w-1||y==0||y==h-1) k=0; else if(!m[i-1]||!m[i+1]||!m[i-w]||!m[i+w]) k=0; } o[i]=k; } return o; }
function dilate(m,w,h){ const o=new Uint8Array(w*h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){ const i=y*w+x; let s=m[i];
    if(!s){ if((x>0&&m[i-1])||(x<w-1&&m[i+1])||(y>0&&m[i-w])||(y<h-1&&m[i+w])) s=1; } o[i]=s; } return o; }
function morphOpen(m,w,h,it){ let x=m; for(let k=0;k<it;k++)x=erode(x,w,h); for(let k=0;k<it;k++)x=dilate(x,w,h); return x; }
function largestComponent(mask,w,h){
  const seen=new Uint8Array(w*h),st=[]; let best=null,bestN=0;
  for(let p=0;p<w*h;p++){ if(mask[p]&&!seen[p]){ st.length=0; st.push(p); seen[p]=1; const px=[p];
      while(st.length){ const q=st.pop(),x=q%w,y=(q/w)|0;
        if(x>0&&mask[q-1]&&!seen[q-1]){seen[q-1]=1;st.push(q-1);px.push(q-1);}
        if(x<w-1&&mask[q+1]&&!seen[q+1]){seen[q+1]=1;st.push(q+1);px.push(q+1);}
        if(y>0&&mask[q-w]&&!seen[q-w]){seen[q-w]=1;st.push(q-w);px.push(q-w);}
        if(y<h-1&&mask[q+w]&&!seen[q+w]){seen[q+w]=1;st.push(q+w);px.push(q+w);} }
      if(px.length>bestN){ bestN=px.length; best=px; } } }
  const comp=new Uint8Array(w*h); if(best) for(const p of best)comp[p]=1; return {comp,area:bestN};
}
function fillHoles(comp,w,h){ // flood background from border; enclosed gaps (glint) -> fill
  const reach=new Uint8Array(w*h),st=[];
  const seed=p=>{ if(!comp[p]&&!reach[p]){reach[p]=1;st.push(p);} };
  for(let x=0;x<w;x++){ seed(x); seed((h-1)*w+x); } for(let y=0;y<h;y++){ seed(y*w); seed(y*w+w-1); }
  while(st.length){ const q=st.pop(),x=q%w,y=(q/w)|0;
    if(x>0)seed(q-1); if(x<w-1)seed(q+1); if(y>0)seed(q-w); if(y<h-1)seed(q+w); }
  let added=0; for(let p=0;p<w*h;p++) if(!comp[p]&&!reach[p]){comp[p]=1;added++;} return added;
}
function ellipseMoments(comp,w,h){
  let m00=0,m10=0,m01=0;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){ const p=y*w+x; if(comp[p]){m00++;m10+=x;m01+=y;} }
  if(m00<1)return null; const cx=m10/m00,cy=m01/m00; let u20=0,u02=0,u11=0;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){ const p=y*w+x; if(comp[p]){ const dx=x-cx,dy=y-cy; u20+=dx*dx;u02+=dy*dy;u11+=dx*dy; } }
  u20/=m00;u02/=m00;u11/=m00;
  const common=Math.sqrt(Math.max(0,(u20-u02)*(u20-u02)+4*u11*u11));
  const a=2*Math.sqrt(Math.max((u20+u02+common)/2,1e-6)),b=2*Math.sqrt(Math.max((u20+u02-common)/2,1e-6));
  const theta=0.5*Math.atan2(2*u11,(u20-u02));
  return {cx,cy,a,b,theta,area:m00,axisRatio:a>0?b/a:0,fill:m00/(Math.PI*a*b+1e-6)};
}

function detectPupil(g,w,h,thrFrac){
  let gmin=Infinity,gsum=0; for(let i=0;i<g.length;i++){ if(g[i]<gmin)gmin=g[i]; gsum+=g[i]; }
  const gmed=median(g),bright=gsum/g.length,contrast=(gmed-gmin)/255,thr=gmin+thrFrac*(gmed-gmin);
  let mask=new Uint8Array(w*h); for(let i=0;i<g.length;i++) mask[i]=g[i]<thr?1:0;
  mask=morphOpen(mask,w,h,1);                          // sever thin eyelash bridges
  const {comp,area}=largestComponent(mask,w,h);
  if(area<6) return {found:false,dia:NaN,area:0,contrast,bright,cx:.5,cy:.5,ell:null,axisRatio:0,fill:0};
  fillHoles(comp,w,h);                                 // remove corneal glint (enclosed bright holes)
  const m=ellipseMoments(comp,w,h); if(!m) return {found:false,dia:NaN,area:0,contrast,bright,cx:.5,cy:.5,ell:null,axisRatio:0,fill:0};
  const dia=2*Math.sqrt(m.area/Math.PI), diaFrac=dia/w; // diameter as fraction of ROI width
  const found = m.area>=8 && contrast>=0.05 && m.axisRatio>=0.48 && m.fill>=0.55 && m.area<0.72*w*h;
  return { found, dia:diaFrac, area:m.area, contrast, bright, cx:m.cx/w, cy:m.cy/h,
    axisRatio:m.axisRatio, fill:m.fill,
    ell:{cx:m.cx/w, cy:m.cy/h, a:m.a/w, b:m.b/w, theta:m.theta} };
}


function detectFlash(t,bright){ const n=bright.length,base=median(bright.slice(0,Math.min(10,n))),sd=std(bright.slice(0,Math.min(10,n)))||1;
  for(let i=2;i<n-1;i++){ if(bright[i]>base*1.06&&bright[i]>base+3*sd&&bright[i+1]>base*1.05) return i; } return null; }
/* interpolate the time of a level-crossing between samples for sub-frame timing */
function crossTime(t,s,i,level){ if(i<=0)return t[i]; const a=s[i-1],b=s[i]; if(a===b)return t[i];
  const f=clamp((level-a)/(b-a),0,1); return t[i-1]+f*(t[i]-t[i-1]); }

function analyze(frames,manualFlashT){
  const t=frames.map(f=>f.t),n=frames.length,fps=(n-1)/(t[n-1]-t[0]+1e-9),win=clamp(Math.round(0.10*fps),1,12);
  const dia=fillNaN(frames.map(f=>f.found?f.dia:NaN)),sm=movingAverage(dia,win);
  const bright=movingAverage(frames.map(f=>f.bright),win);
  const detRate=mean(frames.map(f=>f.found?1:0)),contrast=median(frames.map(f=>f.contrast));
  const blinks=countBlinks(frames);
  const motion=(std(diff(frames.filter(f=>f.found).map(f=>f.cx)))+std(diff(frames.filter(f=>f.found).map(f=>f.cy))))/2;
  const noise=std(dia.map((v,i)=>v-sm[i]))||1e-6;

  let flashI=manualFlashT!=null?nearestIdx(t,manualFlashT):detectFlash(t,bright);
  const preEnd=flashI!=null?Math.max(3,flashI):Math.max(3,Math.floor(n*0.15));
  const D0=median(sm.slice(0,preEnd));
  const searchStart=flashI!=null?flashI:0,searchEnd=Math.floor(n*0.9);
  let miI=clamp(searchStart,0,n-1); for(let i=searchStart;i<=searchEnd;i++) if(sm[i]<sm[miI])miI=i;
  const Dmin=sm[miI],amp=D0-Dmin,ampPct=D0>1e-6?amp/D0*100:0;

  let onsetI=flashI!=null?flashI:0;
  if(amp>0){ for(let i=miI;i>=(flashI!=null?flashI:0);i--){ if(sm[i]>=D0-0.10*amp){ onsetI=i; break; } } }
  // sub-frame onset & flash crossing times
  const onsetT = amp>0 ? crossTime(t,sm,Math.min(onsetI+1,n-1),D0-0.10*amp) : t[onsetI];
  let flashT=flashI!=null?t[flashI]:null;
  if(flashI!=null&&flashI>0){ const base=median(bright.slice(0,Math.max(3,flashI))); flashT=crossTime(t,bright,flashI,base*1.06); }
  const latency=flashT!=null?Math.max(0,onsetT-flashT):null;

  let mcv=0; for(let i=onsetI+1;i<=miI;i++){ const dv=(sm[i]-sm[i-1])/((t[i]-t[i-1])||1e-6); if(dv<mcv)mcv=dv; }
  const mcvPct=D0>1e-6?-mcv/D0*100:0;

  const fit=fitExp(t,sm,miI,n-1); const C=fit?fit.C:median(sm.slice(Math.floor(n*0.9))),recAmp=Math.max(1e-6,C-Dmin);
  let t75=null; const thr75=Dmin+0.75*recAmp; for(let i=miI;i<n;i++) if(sm[i]>=thr75){ t75=t[i]-t[miI]; break; }
  const redilTau=fit?fit.tau:null;

  const snr=amp/noise, react=clamp(ampPct/40,0,1)*60+clamp(mcvPct/30,0,1)*40;
  const valid=detRate>=0.55&&contrast>=0.05&&amp>0&&ampPct<95&&D0>0.02&&(miI>onsetI);
  const q=scoreQuality({detRate,contrast,snr,flash:flashI!=null,motion,valid,blinks});
  return {t,dia,sm,bright,n,fps,flashI,onsetI,miI,D0,Dmin,C,amp,ampPct,latency,flashT,onsetT,mcvPct,t75,redilTau,
    react,detRate,contrast,motion,snr,blinks,valid,quality:q,frames};
}
function countBlinks(frames){ let c=0,run=0; for(const f of frames){ if(!f.found){ run++; } else { if(run>=2)c++; run=0; } } if(run>=2)c++; return c; }

/* separable nonlinear least squares: s=C - A*exp(-(t-t0)/tau) */
function fitExp(t,s,i0,iEnd){ if(iEnd-i0<4)return null; const t0=t[i0];
  function solve(tau){ let s00=0,s01=0,s11=0,b0=0,b1=0; for(let i=i0;i<=iEnd;i++){ const e=Math.exp(-(t[i]-t0)/tau),f1=-e,y=s[i]; s00+=1;s01+=f1;s11+=f1*f1;b0+=y;b1+=f1*y; }
    const det=s00*s11-s01*s01; if(Math.abs(det)<1e-12)return null; const C=(b0*s11-b1*s01)/det,A=(s00*b1-s01*b0)/det;
    let sse=0; for(let i=i0;i<=iEnd;i++){ const m=C-A*Math.exp(-(t[i]-t0)/tau); sse+=(s[i]-m)**2; } return {C,A,tau,sse}; }
  const span=t[iEnd]-t0; if(span<=0)return null; const loT=Math.max(0.05,span/400),hiT=span*2; let best=null;
  for(let k=0;k<=44;k++){ const tau=loT*Math.pow(hiT/loT,k/44),r=solve(tau); if(r&&r.A>0&&(!best||r.sse<best.sse))best=r; }
  if(!best)return null; let a=best.tau/1.6,b=best.tau*1.6; const gr=(Math.sqrt(5)-1)/2; let c=b-gr*(b-a),d=a+gr*(b-a),fc=solve(c),fd=solve(d);
  for(let it=0;it<40&&fc&&fd;it++){ if(fc.sse<fd.sse){b=d;d=c;fd=fc;c=b-gr*(b-a);fc=solve(c);} else {a=c;c=d;fc=fd;d=a+gr*(b-a);fd=solve(d);} }
  const cand=[best,fc,fd].filter(r=>r&&r.A>0).sort((x,y)=>x.sse-y.sse)[0]; if(!cand)return null; return {C:cand.C,A:cand.A,tau:cand.tau,t0}; }


const RANK={Good:0,Fair:1,Poor:2},worse=(a,b)=>RANK[b]>RANK[a]?b:a;
function scoreQuality(m){ if(!m.valid)return{level:'Poor',reasons:['no clear pupil constriction was detected']};
  let lvl='Good'; const reasons=[];
  if(m.detRate<0.7){ reasons.push('pupil not detected in many frames'); lvl=worse(lvl,'Fair'); if(m.detRate<0.5)lvl='Poor'; }
  if(m.contrast<0.08){ reasons.push('low pupil/iris contrast (dark iris or dim light)'); lvl=worse(lvl,'Fair'); }
  if(m.snr<5){ reasons.push('very low signal-to-noise'); lvl='Poor'; } else if(m.snr<9){ reasons.push('moderate signal-to-noise'); lvl=worse(lvl,'Fair'); }
  if(!m.flash){ reasons.push('light flash not detected — latency unavailable'); lvl=worse(lvl,'Fair'); }
  if(m.motion>0.03){ reasons.push('eye/ROI motion (gaze drift)'); lvl=worse(lvl,'Fair'); if(m.motion>0.08)lvl='Poor'; }
  if(m.blinks>0) reasons.push(m.blinks+' blink'+(m.blinks>1?'s':'')+' detected &amp; excluded');
  return {level:lvl,reasons}; }


module.exports = { detectPupilV2: detectPupil, analyzeV2: analyze };
