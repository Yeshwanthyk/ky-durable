/* Pictures below the fold. One loop draws whichever are on screen, all from the same lines. */
const BG="#0d0d0d",scenes=new Set();let looping=false,T=0,then=0;
const loop=now=>{const dt=Math.min((now-then)/1000||.016,1/30);then=now;if(!still.matches)T+=dt;stepAt(now);let any=false;
  for(const s of scenes){if(!s.on||still.matches&&!s.dirty)continue;const w=s.cv.clientWidth,h=s.cv.clientHeight,d=Math.min(devicePixelRatio||1,2);if(!w||!h)continue;
    if(s.cv.width!==Math.round(w*d)||s.cv.height!==Math.round(h*d)){s.cv.width=Math.round(w*d);s.cv.height=Math.round(h*d)}
    s.g.setTransform(d,0,0,d,0,0);s.g.clearRect(0,0,w,h);s.paint(s.g,w,h);s.dirty=false;any=true}
  looping=any&&!still.matches&&!document.hidden;if(looping)requestAnimationFrame(loop)};
const poke=()=>{if(!looping){looping=true;then=performance.now();requestAnimationFrame(loop)}};
const scene=(cv,paint)=>{const s={cv,g:cv.getContext("2d"),on:false,dirty:true,paint,touch(){s.dirty=true;poke()}};scenes.add(s);
  new IntersectionObserver(es=>{s.on=es.at(-1).isIntersecting;s.touch()},{rootMargin:"80px"}).observe(cv);new ResizeObserver(s.touch).observe(cv);return s};
document.addEventListener("visibilitychange",poke);
const ink=(a,c="237,237,237")=>`rgba(${c},${a})`;
/* A field of lines. at(x,y) says how far a point is raised, 0 to 1, and in which colour. */
function field(g,w,h,{gap=6,step=5,lift=10,amp=5,dim=.2,thick=2,top=0,tint,at,wave}){
  const n=Math.ceil(w/step)+1,ys=new Float32Array(n),ks=new Float32Array(n),cs=new Array(n);
  for(let y=top+gap;y<h-2;y+=gap){
    for(let j=0;j<n;j++){const x=j*step,r=at(x,y);ks[j]=r?r[0]:0;cs[j]=r?r[1]:null;ys[j]=y-ks[j]*lift-(1-ks[j])*(noise(x*.007+T*.05,y*.018-T*.04,9)*amp+(wave?wave(x,y):0))}
    g.beginPath();g.moveTo(0,ys[0]);for(let j=1;j<n;j++)g.lineTo(j*step,ys[j]);
    g.lineTo(w+step,ys[n-1]+gap*2.4);g.lineTo(0,ys[0]+gap*2.4);g.closePath();g.fillStyle=BG;g.fill();
    const e=Math.min(1,(y-top)/34,(h-y)/34);
    g.beginPath();g.moveTo(0,ys[0]);for(let j=1;j<n;j++)g.lineTo(j*step,ys[j]);g.lineWidth=1;g.strokeStyle=ink(dim*e,tint);g.stroke();
    for(let j=0;j<n;){if(ks[j]<.5){j++;continue}const c=cs[j];g.beginPath();g.moveTo(j*step,ys[j]);let q=j+1;for(;q<n&&ks[q]>=.5&&cs[q]===c;q++)g.lineTo(q*step,ys[q]);g.lineWidth=thick;g.lineCap="round";g.strokeStyle=c||"#ededed";g.stroke();g.lineCap="butt";j=q}
  }
}
const fadeX=(g,x0,x1,y,h)=>{const q=g.createLinearGradient(x0,0,x1,0);q.addColorStop(0,BG);q.addColorStop(1,"rgba(13,13,13,0)");g.fillStyle=q;g.fillRect(Math.min(x0,x1),y,Math.abs(x1-x0),h)};
