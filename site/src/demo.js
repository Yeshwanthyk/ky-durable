/* The two demos. Everything happens in this page: simple rules, no model, nothing sent. */
const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e};
const DAYS=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"],cap=s=>s.charAt(0).toUpperCase()+s.slice(1);
const clock=m=>`${(Math.floor(m/60)+11)%12+1}:${String(m%60).padStart(2,"0")} ${m%1440<720?"AM":"PM"}`;
/* Finds a time of day. A bare hour is a waking one: 1 to `pm` means afternoon. */
const TIME=/\b(?:at|to|for|from|by|until|around)?\s*(?:(noon|midday)|(\d{1,2})(?::(\d\d))?\s*(am|pm|a\.m\.|p\.m\.|o'?clock)?)(?![\w:])(?!\s*(?:min|hour|hr|h\b|day|week))/i;
const timeIn=(t,pm)=>{const m=TIME.exec(t);if(!m)return null;if(m[1])return{at:720,text:m[0]};let h=+m[2];const n=+(m[3]||0),z=(m[4]||"")[0]?.toLowerCase();if(h>23||n>59||(z==="a"||z==="p")&&(h>12||!h))return null;
  if(z==="p")h=h%12+12;else if(z==="a")h%=12;else if(h>=1&&h<=pm)h+=12;return{at:h*60+n,text:m[0]}};
const teller=(root,placeholder,tries,hear)=>{
  const box=root.querySelector(".tell"),said=el("p","said"),form=el("form"),input=el("input"),go=el("button","","Tell ky"),picks=el("div","picks");
  said.setAttribute("aria-live","polite");input.maxLength=90;input.placeholder=placeholder;input.setAttribute("aria-label",placeholder);input.autocomplete="off";input.enterKeyHint="send";go.type="submit";
  form.append(input,go);box.append(said,form,picks);
  const say=t=>said.textContent=t,submit=t=>{t=t.trim().replace(/\s+/g," ");if(t){say(hear(t));input.value=""}};
  form.onsubmit=e=>{e.preventDefault();submit(input.value)};
  const offer=(list,mine)=>picks.replaceChildren(...list.map(t=>{const b=el("button",mine?"":"try",t);b.type="button";b.onclick=()=>submit(t);return b}));
  offer(tries);return{say,offer,reset:()=>offer(tries)};
};

/* Desk */
{
  const root=document.querySelector("#desk"),band=root.querySelector(".band"),lines=band.querySelector("canvas"),lg=lines.getContext("2d");
  const A=600,Z=1080,today=new Date(),places=new Map(),undo=[];
  const first=()=>({maya:true,now:621,ahead:0,news:[],list:[
    {id:"dentist",name:"Dentist",say:"the dentist",at:765,len:45,lead:34,rank:3,match:/dentist|teeth|doctor/i},
    {id:"review",name:"Design review",say:"the design review",at:765,len:60,rank:1,match:/review|design|priya|meeting/i},
    {id:"parcel",name:"Parcel from Kew",say:"the parcel",at:840,len:90,fixed:true,match:/parcel|package|delivery|kew/i},
    {id:"ana",name:"Drinks with Ana",say:"drinks with Ana",at:1020,len:60,rank:2,match:/drinks|\bana\b/i}]});
  let day=first(),count=0,dragging=null,moving=false;
  root.querySelector(".day").textContent=DAYS[today.getDay()];
  root.querySelector(".date").textContent=today.toLocaleDateString("en-US",{month:"long",day:"numeric"});
  for(let m=A;m<=Z;m+=60){const i=el("i");i.style.left=(m-A)/(Z-A)*94+3+"%";i.append(el("span","",m===A||m===720?clock(m).replace(":00",""):String((m/60+11)%12+1)));band.append(i)}
  const now=el("i","now");now.append(el("span"));band.append(now);
  const from=e=>e.at-(e.lead||0),till=e=>e.at+e.len,real=()=>day.list.filter(e=>!e.fixed);
  const over=(a,b)=>Math.min(till(a),till(b))-Math.max(from(a),from(b));
  const clash=()=>{const l=real();for(let i=0;i<l.length;i++)for(let j=i+1;j<l.length;j++)if(over(l[i],l[j])>0){const p=[l[i],l[j]].sort((a,b)=>a.rank-b.rank);return{move:p[0],keep:p[1],min:over(p[0],p[1])}}return null};
  const fits=(e,at)=>at-(e.lead||0)>=day.now&&at+e.len<=Z;
  const clear=(e,at)=>fits(e,at)&&real().every(o=>o===e||over({...e,at},o)<=0);
  const slot=e=>{for(let d=15;d<600;d+=15)for(const at of[e.at+d,e.at-d])if(clear(e,at))return at;return null};
  const keep=()=>{undo.push({...day,news:[...day.news],list:day.list.map(e=>({...e}))});if(undo.length>20)undo.shift()};
  const note=e=>{const o=real().find(o=>o!==e&&over(o,e)>0);return o?` That overlaps ${o.say} by ${over(o,e)} min.`:""};
  const shift=(e,at)=>{at=Math.round(at/5)*5;if(!fits(e,at))return e.lead&&at+e.len<=Z?`That's too soon. The drive takes ${e.lead} minutes and it's ${clock(day.now)}.`:`This example day runs from ${clock(day.now)} to ${clock(Z)}.`;keep();e.at=at;show();return`Moved ${e.say} to ${clock(at)}.${e.lead?` You'd leave at ${clock(at-e.lead)}.`:""}${note(e)}`};
  const drop=(e,how)=>{keep();day.list=day.list.filter(o=>o!==e);show();return how};
  const send=()=>{if(!day.maya)return"The reply to Maya already went.";keep();day.maya=false;show();return"Sent to Maya. (Demo, nothing was sent.)"};

  const hear=t=>{
    if(/^undo\b/i.test(t)){const u=undo.pop();if(!u)return"There's nothing to undo.";day=u;show();return"Undone."}
    if(/start over|\breset\b/i.test(t)){day=first();undo.length=0;show();return"Back to the start of the example."}
    const e=day.list.find(e=>e.match.test(t)),time=timeIn(t,8);
    if(/\bmaya\b/i.test(t)&&/send|reply|answer|yes/i.test(t)||/^send( it| draft| the draft)?[.!]?$/i.test(t))return send();
    if(/\bfree\b|\bbusy\b|available/i.test(t)){
      if(time){const o=real().find(o=>from(o)<=time.at&&till(o)>time.at);return o?`No, ${o.say} has you until ${clock(till(o))}.`:time.at<day.now||time.at>=Z?`This example day runs from ${clock(day.now)} to ${clock(Z)}.`:`Yes, you're free at ${clock(time.at)}.`}
      const s=real().sort((a,b)=>from(a)-from(b)),gaps=[];let c=day.now;for(const o of[...s,{at:Z,len:0}]){if(from(o)-c>=30)gaps.push(`${clock(c)} to ${clock(from(o))}`);c=Math.max(c,till(o))}return gaps.length?`You're free ${gaps.join(", and ")}.`:"There's no gap longer than half an hour."}
    if(/what'?s next|\bnext\b.*\?|what do i have/i.test(t)){const o=real().sort((a,b)=>from(a)-from(b))[0];return o?`${cap(o.say)}, at ${clock(o.at)}.${o.lead?` Leave at ${clock(from(o))}, there are roadworks.`:""}`:"Nothing. The day is yours."}
    if(e?.fixed)return"The courier picks that window, so I can't change it.";
    if(e&&/cancel|remove|delete|drop|skip|call off/i.test(t))return drop(e,`Cancelled ${e.say}.`);
    if(e&&/tomorrow|\b(mon|tues|wednes|thurs|fri|satur|sun)day\b|next week/i.test(t)){const w=/tomorrow|\b\w+day\b|next week/i.exec(t)[0];return drop(e,`Moved ${e.say} to ${/day/i.test(w)?cap(w.toLowerCase()):w.toLowerCase()}${time?` at ${clock(time.at)}`:""}.`)}
    const by=/(\d+|an?|half an)\s*(min|hour|hr)\w*/i.exec(t);
    if(e&&by&&/later|earlier|back|forward|push|delay|\bby\b/i.test(t)){const n=/half/i.test(by[1])?.5:/^a/i.test(by[1])?1:+by[1],m=n*(/min/i.test(by[2])?1:60);return shift(e,e.at+(/earlier|forward/i.test(t)?-m:m))}
    if(e&&time)return shift(e,time.at);
    if(e){const s=slot(e);return s==null?`There's no room to move ${e.say} today.`:`${cap(e.say)} is at ${clock(e.at)}. You could say “move it to ${clock(s)}” by name.`.replace("move it",`move ${e.say}`).replace(" by name","")}
    if(time&&!/\b(move|cancel|remove|delete)\b/i.test(t)){
      const long=/\bfor (\d+|an?|half an)\s*(min|hour|hr)\w*/i.exec(t),len=long?Math.min(240,Math.max(15,(/half/i.test(long[1])?.5:/^a/i.test(long[1])?1:+long[1])*(/min/i.test(long[2])?1:60))):45;
      const name=cap(t.replace(long?.[0]??"","").replace(time.text," ").replace(/^(please |can you |could you )?(add|book|put|schedule|set up|plan|i have|i've got)\b( an? | the | in )?/i,"").replace(/\b(today|please)\b|[.?!]+$/gi,"").replace(/\s+/g," ").trim());
      if(name.length>1){const n={id:"own"+ ++count,name,say:name,at:Math.round(time.at/5)*5,len,rank:0};
        if(!fits(n,n.at))return`This example day runs from ${clock(day.now)} to ${clock(Z)}.`;if(day.list.length>8)return"That's a full day. Cancel something first.";
        const words=name.toLowerCase().match(/[\p{L}\d]{3,}/gu)?.filter(w=>!["with","and","the","for"].includes(w))||[];n.match={test:s=>words.some(w=>s.toLowerCase().includes(w))};
        keep();day.list.push(n);show();return`Added ${name} at ${clock(n.at)}.${note(n)}`}}
    return"This demo can move, cancel or add things, or find free time.";
  };
  /* What ky brings up by itself as the day goes on. */
  const has=id=>day.list.find(e=>e.id===id);
  const NEWS={
    road:()=>{const e=has("dentist");return e&&{head:"Leave earlier. The roadworks got worse",title:"The drive to the dentist takes 50 minutes now",sub:`It was 34. Leave at ${clock(from(e))}.`,picks:[["Got it",()=>`Good. Leave at ${clock(from(e))}.`],["Find a later slot",()=>{for(let at=e.at+30;at+e.len<=Z;at+=15)if(clear(e,at))return shift(e,at);return"There's no later gap that fits today."}]]}},
    ana:()=>{const e=has("ana");return e&&{head:"Ana asks if you can meet earlier",title:"Drinks with Ana",sub:"She wrote at 11:02: “Could we do 4:30?”",picks:[["Move it to 4:30",()=>shift(e,990)],["Keep the time",()=>`Kept ${clock(e.at)}. The reply to Ana is drafted.`]]}}};
  const skip=()=>{keep();const n=day.ahead++;
    if(n===0){day.now=645;const e=has("dentist");if(e&&from(e)>680){e.lead=50;day.news.unshift("road");show();return"I looked at the traffic again."}show();return"I looked again. Nothing changed, so I kept quiet."}
    if(n===1){day.now=665;if(has("ana")){day.news.unshift("ana");show();return"New mail that matters for today."}show();return"41 new mails, none for today. I kept quiet."}
    if(n===2){day.now=680;const e=has("parcel");if(e){e.at=930;show();return"The parcel moved to 3:30. Nothing for you to do."}}
    if(day.now<705)day.now+=10;show();return"I looked again. Nothing changed, so I kept quiet."};
  root.querySelector(".skip").onclick=()=>talk.say(skip());
  const talk=teller(root,"Tell ky about your day",["Move the dentist to 3","Coffee with Sam at 11:30","When am I free?","Undo"],hear);

  function ask(title,sub,picks){const a=el("div","ask"),p=el("div","picks");a.append(el("b","",title),el("p","",sub));for(const[t,f]of picks){const b=el("button","",t);b.type="button";b.onclick=()=>{talk.say(f());root.querySelector("input").focus({preventScroll:true})};p.append(b)}a.append(p);return a}
  function show(){
    const c=clash(),asks=[];
    if(c){const s=slot(c.move),p=[];if(s!=null)p.push([`Move ${c.move.say} to ${clock(s)}`,()=>shift(c.move,s)]);p.push(["Move it to tomorrow",()=>drop(c.move,`Moved ${c.move.say} to tomorrow.`)]);
      asks.push(ask(`${c.move.name} and ${c.keep.name}`,`They overlap by ${c.min} minutes.`,p))}
    for(const id of day.news){const n=NEWS[id]();if(n)asks.unshift(ask(n.title,n.sub,n.picks.map(([t,f])=>[t,()=>{const s=f();day.news=day.news.filter(x=>x!==id);show();return s}])))}
    if(day.maya)asks.push(ask("Reply to Maya","“Hi Maya, the Q3 numbers are final: revenue is up 12%. The deck follows tonight.”",[["Send draft",send]]));
    root.querySelector(".asks").replaceChildren(...asks);
    root.querySelector(".need").textContent=["Nothing needs you","One thing needs you","Two things need you","Three things need you","Four things need you"][asks.length];
    root.querySelector(".head").textContent=day.news.map(id=>NEWS[id]()).find(Boolean)?.head||(c?`Two things collide${day.maya?", and Maya is waiting":""}`:day.maya?"The day fits. Maya is still waiting":"Nothing needs you. The day fits");
    now.style.left=(day.now-A)/(Z-A)*94+3+"%";now.firstChild.textContent=clock(day.now);
    const ends=[];for(const e of day.list.filter(e=>!e.fixed).sort((a,b)=>from(a)-from(b))){let l=ends.findIndex(x=>x<=from(e));if(l<0)l=ends.length;ends[l]=till(e);e.lane=Math.min(l,2)}
    for(const e of day.list){
      let p=places.get(e.id);
      if(!p){const b=el("button","ev"+(e.fixed?" fixed":""));b.type="button";if(e.lead)b.append(el("em"));b.append(el("b","",e.name));
        p={b,s:spring(14,.72,from(e),e.fixed?138:-50)};places.set(e.id,p);band.append(b);if(e.fixed)b.tabIndex=-1;else grab(b,e.id)}
      if(e.lead)p.b.firstChild.style.width=e.lead/(e.lead+e.len)*100+"%";p.b.style.display="";p.b.style.width=(e.len+(e.lead||0))/(Z-A)*94+"%";p.s.to=[from(e),e.fixed?138:26+e.lane*46];
      p.b.classList.toggle("hit",!!c&&(e.id===c.move.id||e.id===c.keep.id));p.b.setAttribute("aria-label",`${e.name}, ${clock(e.at)} to ${clock(till(e))}.${e.fixed?"":" Drag it or use the arrow keys to move it."}`)}
    for(const[id,p]of places)if(!day.list.some(e=>e.id===id))p.b.style.display="none";
    go();
  }
  function grab(b,id){
    const it=()=>day.list.find(e=>e.id===id);let x0=0,at0=0,moved=false;
    b.onpointerdown=e=>{if(e.button)return;x0=e.clientX;at0=it().at;moved=false;dragging=id;b.setPointerCapture(e.pointerId)};
    b.onpointermove=e=>{if(dragging!==id)return;const dx=e.clientX-x0;if(!moved&&Math.abs(dx)<4)return;if(!moved){keep();moved=true}
      const o=it();o.at=clamp(Math.round((at0+dx/(band.clientWidth*.94)*(Z-A))/15)*15,Math.ceil((day.now+(o.lead||0))/15)*15,Z-o.len);show()};
    const end=()=>{if(dragging!==id)return;dragging=null;const o=it();talk.say(moved?`Moved ${o.say} to ${clock(o.at)}.${note(o)}`:`${cap(o.say)}, ${clock(o.at)} to ${clock(till(o))}. Drag it, or tell me a new time.`)};
    b.onpointerup=end;b.onpointercancel=end;
    b.onkeydown=e=>{const d={ArrowLeft:-15,ArrowRight:15}[e.key];if(d){e.preventDefault();talk.say(shift(it(),it().at+d))}else if(e.key==="Enter"||e.key===" "){e.preventDefault();const o=it();talk.say(`${cap(o.say)}, ${clock(o.at)} to ${clock(till(o))}.`)}};
  }
  /* The lines behind the day lift over whatever is on it. */
  function paint(){
    const w=band.clientWidth,h=band.clientHeight,d=Math.min(devicePixelRatio||1,2);if(lines.width!==Math.round(w*d)||lines.height!==Math.round(h*d)){lines.width=w*d;lines.height=h*d}
    lg.setTransform(d,0,0,d,0,0);lg.clearRect(0,0,w,h);lg.strokeStyle="rgba(237,237,237,.13)";
    const on=day.list.map(e=>{const p=places.get(e.id),x=(p.s.v[0]-A)/(Z-A)*w*.94+w*.03,y=p.s.v[1];p.b.style.transform=`translate(${x}px,${y}px)`;return[x,x+p.b.offsetWidth,y+20]});
    for(let y=22;y<h-34;y+=12){lg.beginPath();for(let x=0;x<=w;x+=6){let u=noise(x*.014,y*.05,5)*7;for(const[a,b,m]of on){const q=x<a?a-x:x>b?x-b:0,v=(y-m)/34;if(q<60)u+=Math.exp(-q*q/500-v*v)*9}lg.lineTo(x,y-u)}lg.stroke()}
  }
  const tick=t=>{stepAt(t);paint();
    if([...places.values()].some(p=>Math.abs(p.s.v[0]-p.s.to[0])>.2||Math.abs(p.s.v[1]-p.s.to[1])>.2))requestAnimationFrame(tick);else{moving=false}};
  const go=()=>{if(!moving){moving=true;requestAnimationFrame(tick)}};
  show();for(const p of places.values())jump(p.s);new ResizeObserver(go).observe(band);
  const sc=band.parentElement;sc.scrollLeft=(sc.scrollWidth-sc.clientWidth)*.35;
}

/* Routines */
{
  const root=document.querySelector("#routines"),rows=root.querySelector(".rows"),week=root.querySelector(".week"),H=36e5,SPAN=168*H,pool=[];let waiting=null,fresh=null,tip=null,pic=null;
  const list=[{name:"Watch the Lisbon fares",every:360,from:Date.now()-260*6e4,last:"€118, down from €142."},{name:"Morning brief",at:420,last:"Two meetings overlap. Maya is waiting."},{name:"Week in review",days:[5],at:1020,last:"11 pull requests merged, 2 still open."},{name:"Dependency updates",days:[1],at:120,last:"3 updates, tests pass. Pull request opened."}].map(r=>({on:true,...r}));
  const next=(r,now=Date.now())=>{if(r.once)return r.once;if(r.every){const s=r.every*6e4;return r.from+Math.ceil((now-r.from+1)/s)*s}
    for(let i=0;i<400;i++){const d=new Date(now);d.setDate(d.getDate()+i);d.setHours(0,r.at,0,0);if(d>now&&(!r.days||r.days.includes(d.getDay()))&&(!r.date||d.getDate()===r.date))return+d}};
  const wait=ms=>{const m=Math.max(1,Math.round(ms/6e4)),d=Math.floor(m/1440),h=Math.floor(m/60)%24;return d?`${d} d ${h} h`:h?`${h} h ${m%60} min`:`${m} min`};
  const when=r=>r.once?`Once · ${new Date(r.once).toLocaleDateString("en-US",{weekday:"long"})}, ${clock(new Date(r.once).getHours()*60+new Date(r.once).getMinutes())}`:r.every?r.every%60?`Every ${r.every===1?"minute":r.every+" minutes"}`:r.every===60?"Every hour":`Every ${r.every/60} hours`:`${r.date?"Monthly":!r.days?"Daily":r.days.join()==="1,2,3,4,5"?"Weekdays":r.days.join()==="0,6"?"Weekends":r.days.map(d=>DAYS[d]+"s").join(", ")} · ${clock(r.at)}`;
  const timing=r=>{const s=el("small","small when");s.append(el("span","",when(r)),el("span","dot"," · "),el("span","",r.on?`Next run in ${wait(next(r)-Date.now()).replace(/ /g,"\u00a0")}`:"Paused"));return s};
  function show(){
    root.querySelector(".count").textContent=`${list.filter(r=>r.on).length} of ${list.length} on schedule`;
    rows.replaceChildren(...list.map(r=>{const d=el("div","row"+(r.on?"":" off")+(r===fresh?" new":"")),t=el("div"),s=el("button","sw"),end=el("div","end");t.append(el("b","",r.name),timing(r));if(r.last)t.append(el("small","small last","Last run: "+r.last));
      s.type="button";s.setAttribute("role","switch");s.setAttribute("aria-checked",r.on);s.setAttribute("aria-label",r.name);s.onclick=()=>{const i=list.indexOf(r);r.on=!r.on;show();talk.say(r.on?`${r.name} is back on.`:`Paused ${r.name}.`);rows.querySelectorAll(".sw")[i].focus({preventScroll:true})};end.append(s);d.append(t,el("div","lane"),end);return d}));fresh=null;
    for(const r of list){if(!r.amp){r.amp=pool.pop()||spring(8,.42);r.amp.to=[0,0];jump(r.amp)}r.amp.to=[r.on?1:0,0];
      r.hits=[];const now=Date.now();if(r.once){if(r.once<now+SPAN)r.hits=[r.once]}else for(let t=next(r,now);t&&t<now+SPAN&&r.hits.length<400;t=next(r,t))r.hits.push(t)}
    pic?.touch();
  }
  /* Each routine is a ridge across the next seven days, with a peak at every run. */
  pic=scene(week.querySelector("canvas"),g=>{const o=week.getBoundingClientRect(),lanes=[...rows.querySelectorAll(".lane")];
    if(lanes[0]){const b=lanes[0].getBoundingClientRect(),x0=b.left-o.left,face=getComputedStyle(root).fontFamily;g.font="13px "+face;g.fillStyle="#a8a8a8";
      for(let i=1;i<8;i++){const d=new Date();d.setDate(d.getDate()+i);d.setHours(0,0,0,0);const x=(d-Date.now())/SPAN*b.width;if(x>b.width-26)break;g.fillRect(x0+x,3,1,12);g.fillText(DAYS[d.getDay()].slice(0,3),x0+x+6,14)}}
    lanes.forEach((lane,i)=>{const r=list[i];if(!r?.hits)return;const b=lane.getBoundingClientRect(),dx=b.width<600?1.5:3,x0=b.left-o.left,w=b.width,mid=b.top-o.top+b.height/2,now=Date.now(),n=Math.ceil(w/dx)+1,sig=Math.max(3.4,w*.0085),up=r.amp.v[0],tall=Math.min(44,b.height*.62),dense=r.hits.length>60;
      const shape=new Float32Array(n);if(dense)for(let j=0;j<n;j++)shape[j]=.3+.14*Math.abs(Math.sin(j*.9));else r.hits.forEach(t=>{const c=(t-now)/SPAN*w;for(let j=Math.max(0,Math.floor((c-sig*3.4)/dx));j<n&&j*dx<c+sig*3.4;j++){const q=(j*dx-c)/sig;shape[j]=Math.max(shape[j],Math.exp(-q*q/2))}});
      const first=r.hits.length?(r.hits[0]-now)/SPAN*w:-99;
      for(let k=0;k<8;k++){const base=mid+(k-3.5)*5.5+8,env=Math.exp(-((k-3.6)**2)/6),P=[];
        for(let j=0;j<n;j++){const x=j*dx,wob=noise(x*.011+k*.6,k*.45+i*3+T*.07,11);let u=shape[j]*tall*up*env*(1+wob*.5)+wob*5*(.3+up*.7);P.push([x0+x,base-u])}
        const path=(a=0,z=n)=>{g.beginPath();for(let j=a;j<z;j++)j===a?g.moveTo(...P[j]):g.lineTo(...P[j])};
        path();g.lineTo(x0+w,base+8);g.lineTo(x0,base+8);g.closePath();g.fillStyle=BG;g.fill();path();g.lineWidth=1.1;g.strokeStyle=ink(.2+.42*clamp(up)*env+.05);g.stroke();
        if(r.on&&!dense&&first>=0){path(Math.max(0,Math.floor((first-sig*2.6)/dx)),Math.min(n,Math.ceil((first+sig*2.6)/dx)+1));g.lineWidth=1.6;g.strokeStyle=ink(clamp(up)*(.25+.75*env),"224,176,87");g.stroke()}}
      if(tip&&tip.i===i&&r.on&&r.hits.length){const px=tip.x-x0,t=r.hits.reduce((a,t)=>Math.abs((t-now)/SPAN*w-px)<Math.abs((a-now)/SPAN*w-px)?t:a),x=x0+(t-now)/SPAN*w,d=new Date(t),s=`${DAYS[d.getDay()].slice(0,3)} ${clock(d.getHours()*60+d.getMinutes())}`;
        g.font="600 13px "+getComputedStyle(root).fontFamily;const tw=g.measureText(s).width,lx=clamp(x-tw/2,x0,x0+w-tw),ty=mid+34;g.fillStyle=BG;g.fillRect(lx-6,ty-13,tw+12,18);g.fillStyle="#ededed";g.fillText(s,lx,ty);g.beginPath();g.arc(x,mid-tall*.95+4,2.5,0,7);g.fill()}
    })});
  const feel=e=>{const o=week.getBoundingClientRect(),i=[...rows.children].findIndex(r=>{const b=r.getBoundingClientRect();return e.clientY>=b.top&&e.clientY<b.bottom}),l=rows.children[i]?.querySelector(".lane").getBoundingClientRect();tip=l&&e.clientX>=l.left&&e.clientX<=l.right?{i,x:e.clientX-o.left}:null;pic.touch()};
  week.addEventListener("pointermove",feel,{passive:true});week.addEventListener("pointerdown",feel,{passive:true});week.addEventListener("pointerleave",()=>{tip=null;pic.touch()});new ResizeObserver(()=>pic.touch()).observe(rows);
  /* Reads a schedule out of a sentence and returns it with what is left. */
  function plan(t){
    let rest=t,m,r=null;const cut=x=>{rest=rest.replace(x," ")};
    if(m=/\bin (\d+|an?|half an) (min|hour|day)\w*/i.exec(t)){cut(m[0]);const n=/half/i.test(m[1])?.5:/^a/i.test(m[1])?1:+m[1];return n?{r:{once:Date.now()+n*(/min/i.test(m[2])?6e4:/hour/i.test(m[2])?H:24*H)},rest}:{r:null,rest:t}}
    if(m=/\bevery (\d+|other|few)?\s*(minute|min|hour|hr)s?\b|\bhourly\b/i.exec(t)){cut(m[0]);const n=/other/i.test(m[1]||"")?2:/few/i.test(m[1]||"")?3:+(m[1]||1);return n>0&&n<1000?{r:{every:n*(/^m/i.test(m[2]||"")?1:60),from:Date.now()},rest}:{r:null,rest:t}}
    const names="(?:sun|mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|satur|sat)(?:day)?s?",time=timeIn(t.replace(/\b(1st|first)\b/gi,""),6);
    if(m=/\b(?:(?:on )?the (?:1st|first) of (?:the|each|every) month|(?:every|each) month|monthly)\b/i.exec(t)){cut(m[0]);r={date:1,at:540}}
    else if(m=/\b(?:every |each |on )?(?:weekdays?|work ?days?)\b/i.exec(t)){cut(m[0]);r={days:[1,2,3,4,5],at:480}}
    else if(m=/\b(?:every |each |on |at )?(?:the )?weekends?\b/i.exec(t)){cut(m[0]);r={days:[0,6],at:540}}
    else if(m=new RegExp(`\\b(?:(?:every|each|on)\\s+)${names}(?:\\s*(?:,|and|&)\\s*${names})*\\b|\\b(?:sun|mon|tues|wednes|thurs|fri|satur)days\\b`,"i").exec(t)){cut(m[0]);const d=[...m[0].matchAll(/\b(sun|mon|tue|wed|thu|fri|sat)/gi)].map(x=>DAYS.findIndex(n=>n.toLowerCase().startsWith(x[1].toLowerCase())));r={days:[...new Set(d)].sort(),at:540};if(/^on /i.test(m[0])&&!/days\b/i.test(m[0]))r.single=true}
    else if(m=/\b(?:every|each) (morning|afternoon|evening|night|day)\b|\b(daily|nightly)\b/i.exec(t)){cut(m[0]);const p=(m[1]||m[2]).toLowerCase();r={at:{morning:420,afternoon:840,evening:1080,night:1260,nightly:1260}[p]||540};if(time&&/evening|night/.test(p)&&time.at<720&&!/am/i.test(time.text))time.at+=720}
    else if(m=/\b(?:(?:every|each) week|weekly)\b/i.exec(t)){cut(m[0]);r={days:[1],at:540}}
    else if(m=/\btomorrow(?: morning| afternoon| evening)?\b/i.exec(t)){cut(m[0]);r={tomorrow:true,at:/evening/i.test(m[0])?1080:/afternoon/i.test(m[0])?840:540}}
    else if(m=/\btonight\b/i.exec(t)){cut(m[0]);r={today:true,at:1200};if(time&&time.at<720)time.at+=720}
    else if(time)r={today:true,at:time.at};
    if(!r)return{r:null,rest:t};if(time){r.at=time.at;cut(time.text)}
    if(r.tomorrow||r.today){const d=new Date();if(r.tomorrow)d.setDate(d.getDate()+1);d.setHours(0,r.at,0,0);if(d<=Date.now())d.setDate(d.getDate()+1);r={once:+d}}
    else if(r.single){r={once:next({days:r.days,at:r.at})}}
    return{r,rest};
  }
  const title=s=>cap(s.replace(/^[\s,]*(?:(?:please|can you|could you|ky|i want you to|remind me to|remind me about|remind me)[\s,]+)*/i,"").replace(/[\s,]*\b(?:please|at|on|and|then)?[\s,.?!]*$/i,"").replace(/^[\s,]*(?:please |remind me to |to )?/i,"").replace(/\s+/g," ").trim());
  const add=(name,r)=>{if(list.length>9)return"Ten is the limit here. Delete one first.";fresh={name,on:true,...r};const n=fresh;list.unshift(n);waiting=null;show();talk.reset();return`Done. It runs next in ${wait(next(n)-Date.now())}.`};
  const hear=t=>{
    const c=/^(?:please )?(pause|stop|turn off|resume|start|turn on|delete|remove|cancel)\s+(?:the |my )?(.+?)[.!]?$/i.exec(t);
    if(c){const w=c[2].toLowerCase().split(/\s+/).filter(x=>x.length>2),score=r=>w.filter(x=>r.name.toLowerCase().includes(x.replace(/s$/,""))).length,r=[...list].sort((a,b)=>score(b)-score(a))[0];
      if(r&&score(r)){waiting=null;talk.reset();if(/delete|remove|cancel/i.test(c[1])){list.splice(list.indexOf(r),1);pool.push(r.amp);show();return`Deleted ${r.name}.`}r.on=/resume|start|on/i.test(c[1])&&!/stop/i.test(c[1]);show();return r.on?`${r.name} is back on.`:`Paused ${r.name}.`}
      if(!/start/i.test(c[1]))return`I don't have a routine called “${c[2]}”.`}
    const{r,rest}=plan(t),name=title(r?rest:t);
    if(r&&name.length>2)return add(name,r);
    if(r&&waiting)return add(waiting,r);
    if(r)return"What should I do then?";
    if(name.length<3)return"Tell me what to do and when.";
    waiting=name;talk.offer(["Every morning","Every Monday","Every hour"],true);return`When should I do that? “${name}”`;
  };
  const talk=teller(root,"Tell ky what to do, and when",["Every Friday at 4, list my open PRs","Check the surf every morning","Pause the Lisbon fares"],hear);
  show();setInterval(()=>{if(!document.hidden&&!rows.contains(document.activeElement))show()},3e4);
}

/* Dreaming */
{
  const root=document.querySelector("#dream"),out=root.querySelector(".notes"),btn=root.querySelector(".sleep"),title=root.querySelector("b"),sub=root.querySelector(".when");
  const start=()=>["Ana said again that she's vegetarian","Booked Zuni for Ana, no meat","The deploy failed on the lockfile again","Fixed it: install first, then deploy","Flight to Lisbon is Saturday at 7:10"];
  let notes=start(),made=null,busy=false,gulps=[];
  const night=spring(3.2,1),shut=spring(16,1),sink=spring(4,.6),gaze=spring(7,.7);
  /* ky's face in the lines. Each note it takes in sends a ring out. */
  const cv=root.querySelector(".night canvas"),spot=()=>{const w=cv.clientWidth,h=cv.clientHeight,R=Math.min(h*.29,w*.29);return{x:w*.52,y:h*.56,R}};let blink=2;
  const pic=scene(cv,(g,w,h)=>{const{x:cx,y:cy,R}=spot(),n=clamp(night.v[0]),down=sink.v[0]*R*.16;
    if(T>blink){shut.to=[1,0];if(T>blink+.13)blink=T+2.5+Math.random()*3}else shut.to=[busy?1:0,0];
    gulps=gulps.filter(t=>T-t<2.4);const breath=n*Math.sin(T*1.7)*R*.03,c=[237,237,237].map((v,i)=>Math.round(mix(v,[150,160,255][i],n))).join();
    field(g,w,h,{gap:Math.max(5,h/72),step:5,lift:R*.2+breath,amp:7,dim:.2+n*.16,thick:2.6,tint:c,at:(x,y)=>[sm((1.06-sup((x-cx)/R,(y-cy-down)/R))/.14),`rgb(${c})`],
      wave:(x,y)=>{let u=n*Math.max(0,noise(x*.005-T*.16,y*.012+T*.05,4))*58;for(const t of gulps){const a=T-t,q=(Math.hypot(x-cx,(y-cy)*1.2)-R-a*w*.3)/(R*.16);if(q<3&&q>-3)u+=Math.exp(-q*q-a*1.5)*R*.3}return u}});
    eyes(cx,cy+down-R*.2-breath,1-clamp(shut.v[0]),g,R,gaze.v);fadeX(g,0,90,0,h)});
  cv.addEventListener("pointermove",e=>{const b=cv.getBoundingClientRect(),s=spot(),dx=e.clientX-b.left-s.x,dy=e.clientY-b.top-s.y,l=Math.hypot(dx,dy)||1,f=Math.min(1,l/s.R);gaze.to=[dx/l*f,dy/l*f]},{passive:true});cv.addEventListener("pointerleave",()=>gaze.to=[made?0:-.8,0]);gaze.to=[-.8,0];jump(gaze);
  cv.onclick=()=>btn.click();
  const kept=[["Remembered","Ana is vegetarian and likes Zuni.","It came up twice today."],["Skill changed","Deploying: refresh the lockfile first.","The same failure cost you time twice."],["Coming up","Check-in for Lisbon opens Friday at 7:10 AM.","Your flight is on Saturday."]];
  const dream=()=>[...kept,...notes.slice(5).map(t=>/\b(tomorrow|tonight|next|on \w+day|\w+day at)\b|\bat \d/i.test(t)?["Coming up",t,"You told me, and it has a date."]:/^(don'?t|stop|never|no more|always|i (hate|like|love|prefer))/i.test(t)?["Preference",t,"You told me how you like it."]:["Remembered",t,"You told me."])].map(([kind,text,why])=>({kind,text,why,on:true}));
  function show(){
    title.textContent=made?"Last night":"Said today";sub.textContent=made?"What the dream changed at 4:00 AM":`${notes.length} things, not sorted yet`;btn.textContent=made?"Another day":"Let ky sleep";night.to=[busy?1:0,0];sink.to=[busy?1:0,0];pic.touch();
    out.replaceChildren(...(made?made.map((c,i)=>{const d=el("div","row new"+(c.on?"":" off")),t=el("div"),b=el("button","runs",c.on?"Undo":"Redo");d.style.animationDelay=c.seen?"-1s":i*110+"ms";c.seen=true;t.append(el("small","small",c.kind),el("b","",c.text),el("small","small",c.on?c.why:"Undone"));b.type="button";b.setAttribute("aria-label",`${c.on?"Undo":"Redo"}: ${c.text}`);b.onclick=()=>{c.on=!c.on;show();out.querySelectorAll(".runs")[i].focus({preventScroll:true})};d.append(t,b);return d}):notes.map(t=>el("p","scrap",t))));
  }
  btn.onclick=async()=>{if(busy)return;if(made){made=null;notes=start();show();talk.say("");return}
    busy=true;btn.disabled=true;night.to=[1,0];sink.to=[1,0];talk.say("Asleep.");
    if(!still.matches){const v=cv.getBoundingClientRect(),s=spot(),f={left:v.left+s.x-40,top:v.top+s.y};await Promise.all([...out.children].map((n,i)=>{const b=n.getBoundingClientRect();return n.animate([{transform:"none",opacity:1},{transform:`translate(${f.left-b.left}px,${f.top-b.top}px) scale(.2)`,opacity:0}],{duration:620,delay:350+i*130,easing:"cubic-bezier(.6,0,.8,.4)",fill:"forwards"}).finished.then(()=>gulps.push(T))}));await new Promise(r=>setTimeout(r,1300))}
    made=dream();busy=false;btn.disabled=false;gaze.to=[-.8,0];show();talk.say(`${notes.length} things became ${made.length}. Ask me about one.`)};
  const hear=t=>{if(busy)return"Asleep.";
    if(/\?$|^(what|who|when|where|does|do|is|did|how)\b/i.test(t)){const skip=/^(what|who|when|where|does|did|how|you|know|about|the|remember|tell|and|are|for|have|like|likes|prefer|want|eat|eats|which)$/,w=(t.toLowerCase().match(/[\p{L}\d]{3,}/gu)||[]).filter(x=>!skip.test(x)).map(x=>x.replace(/s$/,"")),all=made?made.filter(c=>c.on).map(c=>c.text):notes,hit=all.map(x=>[x,w.filter(y=>x.toLowerCase().includes(y)).length]).sort((a,b)=>b[1]-a[1])[0];return hit?.[1]?hit[0].replace(/[.]?$/,"."):"I don't remember anything about that."}
    const text=cap(t.replace(/^(please )?(remember|note)( that)?\s+/i,""));if(notes.length>9)return"That's enough for today.";
    if(made){made.push({kind:"Remembered",text,why:"You just told me.",on:true});notes.push(text);show();return"Noted."}notes.push(text);show();return"Noted. I'll sort it tonight."};
  const talk=teller(root,"Tell ky something to remember, or ask",["I prefer morning flights","What does Ana eat?","How do I deploy?"],hear);show();
}

/* Apps */
{
  const root=document.querySelector("#apps"),shelf=root.querySelector(".shelf"),log=root.querySelector(".log"),on={Gmail:true,Calendar:true,GitHub:true,Linear:false,Slack:true};let turn=0,pulses=[],hold=null;
  const names=Object.keys(on),links=names.map(a=>{const s=spring(5,.8,on[a]?1:0,0);return s}),sight=spring(9,.7),tone={out:"237,237,237",hold:"224,176,87"};
  const wire=root.querySelector(".wire");let blink=3;
  const call=a=>{pulses.push({a,t:T});pic.touch()};
  /* A bundle of lines runs from each app to ky. A call travels out along it and comes back. */
  const pic=scene(wire.querySelector("canvas"),(g,w,h)=>{const o=wire.getBoundingClientRect(),small=w<700,R=small?44:Math.min(74,w*.06),kx=small?w-R*1.62:w*.5-R,ky=(small?shelf.offsetHeight:h)/2;
    pulses=pulses.filter(p=>T-p.t<1.3);let see=null;
    names.forEach((a,i)=>{const b=shelf.children[i]?.getBoundingClientRect();if(!b)return;const x0=b.right-o.left+8,y0=b.top-o.top+b.height/2,x1=kx,link=clamp(links[i].v[0]),mine=pulses.filter(p=>p.a===a),wait=hold===a,reach=mix(.16,1,link);if(mine.length||wait)see=[-.9,clamp((y0-ky)/90,-1,1)];
      const lines=9,fan=small?3.6:4.4;for(let k=0;k<lines;k++){const c=k-(lines-1)/2,heat=[];g.beginPath();
        for(let t=0;t<=reach+.001;t+=.0125){const s=sm(t),x=mix(x0,x1,t),mid=Math.sin(Math.PI*t);let y=mix(y0+c*fan*(.35+t*1.2*(1-t)*3),ky+(i-2)*R*.3+c*2.2,s)+noise(t*3.2-T*.12,i*2+k*.16,6)*17*mid,e=0;
          for(const p of mine){const age=(T-p.t)/1.2,at=age<.5?1-age*2:age*2-1,q=(t-at)/.07;e+=Math.exp(-q*q)}if(wait){const q=(t-.86-Math.sin(T*3)*.03)/.07;e+=Math.exp(-q*q)}
          y-=e*13*Math.cos(c*.5)*(wait?.8:1);heat.push([x,y,e]);t?g.lineTo(x,y):g.moveTo(x,y)}
        g.lineWidth=1;g.strokeStyle=ink(mix(.16,.34,link));g.stroke();
        g.lineWidth=1.8;for(let j=1;j<heat.length;j++)if(heat[j][2]>.08){g.strokeStyle=ink(Math.min(1,heat[j][2]),wait?tone.hold:tone.out);g.beginPath();g.moveTo(heat[j-1][0],heat[j-1][1]);g.lineTo(heat[j][0],heat[j][1]);g.stroke()}}});
    sight.to=see||[small?-.6:.7,0];if(T>blink+.13)blink=T+2+Math.random()*4;
    g.fillStyle=BG;g.beginPath();for(let q=0;q<64;q++){const a=q/64*Math.PI*2,c=Math.cos(a),s=Math.sin(a),l=R*1.08/Math.pow(c**4+s**4,.25);g.lineTo(kx+R*.6+c*l,ky+s*l)}g.fill();
    g.strokeStyle="#ededed";g.lineCap="round";g.lineWidth=R*.052;for(let y=-R+3;y<R;y+=R*.092){const half=Math.sqrt(Math.sqrt(Math.max(0,1-(y/R)**4)))*R-3;if(half<4)continue;g.beginPath();for(let x=-half;x<=half;x+=6)g.lineTo(kx+R*.6+x,ky+y+noise(x*.03,y*.05+T*.2,2)*2);g.stroke()}
    eyes(kx+R*.6,ky,T>blink?0:1,g,R,sight.v)});
  const shelve=()=>{names.forEach((a,i)=>links[i].to=[on[a]?1:0,0]);pic.touch();shelf.replaceChildren(...Object.keys(on).map((a,i)=>{const b=el("button","",a);b.type="button";b.setAttribute("aria-pressed",on[a]);b.onclick=()=>{on[a]=!on[a];if(on[a])call(a);shelve();shelf.children[i].focus({preventScroll:true});talk.say(on[a]?`${a} is connected.`:`${a} is disconnected.`)};return b}))};
  const lower=s=>s.charAt(0).toLowerCase()+s.slice(1);
  function read(t){let m;
    if(m=/^(?:please )?(?:message|tell|slack|dm|ping)\s+(\S+)\s+(?:that |to say |saying )?(.+)$/i.exec(t))return{steps:[["Slack","users.find",cap(m[1])]],ask:["Slack","chat.postMessage",`To ${cap(m[1])}: “${cap(m[2])}”`],done:`Sent to ${cap(m[1])}.`};
    if(m=/^(?:please )?(?:file|open|create|add|report)\s+(?:an? )?(?:bug|issue|ticket)\s*(?::|about|for|that)?\s*(.+)$/i.exec(t))return{steps:[["Linear","issues.search","no duplicate"]],ask:["Linear","issues.create",cap(m[1])],done:"Filed it as LIN-93."};
    if(/block|release|ship|launch/i.test(t))return{steps:[["GitHub","pulls.list","3 open"],["GitHub","checks.get","#412 fails its billing test"],["Linear","issues.search","LIN-88 waits on #412"]],done:"Pull request 412. Its billing test fails, and LIN-88 is waiting on it."};
    if(/\bprs?\b|pull request|github|review/i.test(t))return{steps:[["GitHub","pulls.list","3 open"]],done:"Three are open. 412 fails a test, 409 waits for your review, and 401 is ready to merge."};
    if(/mail|inbox|wrote|heard from/i.test(t)){m=/from (\w+)|has (\w+)|did (\w+)/i.exec(t);const who=cap((m&&(m[1]||m[2]||m[3])||"").toLowerCase());return{steps:[["Gmail","messages.search",who?`from ${who}`:"unread, today"]],done:!who?"41 today. Only Maya's needs an answer.":who==="Maya"?"Two from Maya. Both ask for the Q3 numbers.":`Nothing from ${who} this week.`}}
    if(/calendar|meeting|tomorrow|today|schedule|free/i.test(t))return{steps:[["Calendar","events.list","2 events"]],done:"Tomorrow you have standup at 9:30 and lunch with Jo at 12."};
    if(/issue|ticket|bug|linear/i.test(t))return{steps:[["Linear","issues.search","2 assigned to you"]],done:"Two are yours: LIN-88, billing migration, and LIN-91, a typo on the sign-in page."};
    return null}
  const line=(app,tool,result)=>{const d=el("div","call");d.append(el("code","",`${app.toLowerCase()}.${tool}`),el("span","",result));return d};
  const nap=()=>new Promise(r=>setTimeout(r,still.matches?0:620));
  async function work(t,job,mine){
    for(const s of job.steps){call(s[0]);await nap();await nap();if(mine!==turn)return;log.append(line(...s))}
    if(!job.ask){talk.say(job.done);return}
    const[app,tool,what]=job.ask;hold=app;pic.touch();const d=el("div","ask"),p=el("div","picks");d.append(el("b","",`${app} needs your OK`),el("p","",what));
    for(const[w,ok]of[["Approve",true],["Decline",false]]){const b=el("button","",w);b.type="button";b.onclick=()=>{d.remove();hold=null;pic.touch();if(ok){call(app);log.append(line(app,tool,"done"))}talk.say(ok?`${job.done} (Demo, nothing was sent.)`:"Declined. I didn't send anything.");root.querySelector("input").focus({preventScroll:true})};p.append(b)}
    d.append(p);log.append(d);talk.say("I need your OK first.")}
  const hear=t=>{const mine=++turn,job=read(t);hold=null;pic.touch();log.replaceChildren();if(!job)return"This demo knows mail, calendar, pull requests, issues and messages.";
    log.append(el("p","you",t));const miss=[...new Set([...job.steps,...(job.ask?[job.ask]:[])].map(s=>s[0]))].filter(a=>!on[a]);
    if(miss.length){const p=el("div","picks"),b=el("button","",`Connect ${miss.join(" and ")}`);b.type="button";b.onclick=()=>{for(const a of miss)on[a]=true;shelve();talk.say(hear(t))};p.append(b);log.append(p);return`I need ${miss.join(" and ")} for that.`}
    work(t,job,mine);return"Looking."};
  const talk=teller(root,"Ask ky something",["What's blocking the release?","Tell Priya I'm running late","Any mail from Maya?"],hear);shelve();
  {const t="Any mail from Maya?",job=read(t);log.append(el("p","you",t),...job.steps.map(s=>line(...s)));talk.say(job.done)}
}

/* Charts */
{
  const root=document.querySelector("#chart"),NSS="http://www.w3.org/2000/svg",plot=root.querySelector(".plot"),svg=root.querySelector("svg"),title=root.querySelector("b"),sub=root.querySelector(".sum");
  const hue=["#6ea8fe","#e0b057","#5fc992","#e2776d","#b79af0","#5cc6d0","#e59ac0","#a3b85c"];
  const sets={sleep:{title:"Sleep this week",unit:" h",kind:"line",rows:[["Mon",7.2],["Tue",6.4],["Wed",5.9],["Thu",7.5],["Fri",6.1],["Sat",8.4],["Sun",8]]},money:{title:"Spending in December",unit:" €",kind:"donut",rows:[["Rent",1240],["Food",430],["Travel",310],["Going out",180],["Other",95]]},cost:{title:"What ky cost this week",unit:" ¢",kind:"bars",rows:[["Chats",84],["Routines",31],["Desk",22],["Dreaming",9]]}};
  const MAX=8,vals=Array.from({length:MAX},()=>spring(11,.75));let now={...sets.money,rows:sets.money.rows.map(r=>[...r])};
  const put=(tag,at,text)=>{const e=document.createElementNS(NSS,tag);for(const k in at)e.setAttribute(k,at[k]);if(text!=null)e.textContent=text;svg.append(e);return e};
  const num=v=>v.toLocaleString("en-US",{maximumFractionDigits:1})+now.unit;
  /* The chart stands up out of the lines. Its edges sit at the exact values; the lines fill it in. */
  function paint(g,w,h){
    const n=now.rows.length,small=w<560,v=now.rows.map((_,i)=>Math.max(0,vals[i].v[0])),name=i=>now.rows[i][0],val=i=>small?num(now.rows[i][1]).replace(/ (€|¢|h)$/,"$1"):num(now.rows[i][1]);
    svg.setAttribute("viewBox",`0 0 ${w} ${h}`);svg.replaceChildren();
    if(now.kind==="donut"){
      const r=small?104:Math.min(150,h*.39),t=r*.4,cx=small?w/2:w*.3,cy=small?r+34:h/2,sum=v.reduce((a,b)=>a+b,0)||1,ends=[];let a=0;for(const x of v)ends.push(a+=x/sum);
      field(g,w,small?cy*2:h,{gap:6,step:3,lift:9,amp:6,thick:3,at:(x,y)=>{const dx=x-cx,dy=y-cy-6,d=Math.hypot(dx,dy);if(d>r+6||d<r-t-6)return null;const u=(Math.atan2(dx,-dy)/Math.PI/2+1)%1;let i=ends.findIndex(e=>u<e);if(i<0)i=n-1;return[sm((t/2+3-Math.abs(d-r+t/2))/6),hue[i]]}});
      if(!small){fadeX(g,w*.52,w*.3+r+16,0,h);g.fillStyle=BG;g.fillRect(w*.52,0,w,h)}
      put("text",{x:cx,y:cy+7,class:"big","text-anchor":"middle"},num(now.rows.reduce((s,r)=>s+r[1],0)));
      const lh=small?28:38,lx=small?0:w*.56,ly=small?cy*2+30:cy-(n-1)*lh/2+5;
      for(let i=0;i<n;i++){const y=ly+i*lh;put("circle",{cx:lx+6,cy:y-5,r:5,fill:hue[i]});put("text",{x:lx+24,y},name(i).slice(0,22));put("text",{x:small?w:Math.min(w,lx+340),y,class:"v","text-anchor":"end"},num(now.rows[i][1]))}
      return}
    const base=h-46,tall=base-54;
    if(now.kind==="bars"){
      const slot=w/n,bw=Math.min(slot*.62,150),X=i=>slot*(i+.5);
      field(g,w,base+16,{gap:6,step:small?2:4,lift:6,amp:6,thick:2.6,at:(x,y)=>{const i=Math.min(n-1,Math.floor(x/slot)),e=bw/2-Math.abs(x-X(i));if(e<-3)return null;return[y<base+6&&y>base-v[i]*tall+8?sm((e+3)/6):0,hue[0]]}});
      for(let i=0;i<n;i++){const y=base-v[i]*tall;g.strokeStyle=hue[0];g.lineWidth=3;g.lineCap="round";g.beginPath();g.moveTo(X(i)-bw/2+2,y);g.lineTo(X(i)+bw/2-2,y);g.stroke();
        put("text",{x:X(i),y:y-12,class:"v","text-anchor":"middle"},val(i));const q=Math.max(4,Math.floor(slot/8));put("text",{x:X(i),y:base+38,"text-anchor":"middle"},name(i).length>q?name(i).slice(0,q-1)+"…":name(i))}
      return}
    const pad=small?22:48,X=i=>n<2?w/2:pad+i*(w-pad*2)/(n-1),Y=i=>base-v[i]*tall,curve=x=>{if(n<2)return Y(0);const p=clamp((x-pad)/(w-pad*2))*(n-1),i=Math.min(n-2,Math.floor(p));return mix(Y(i),Y(i+1),sm(p-i))};
    const run=(f,c,lw)=>{g.beginPath();for(let x=0;x<=w+4;x+=4)x?g.lineTo(x,f(x)):g.moveTo(x,f(x));g.strokeStyle=c;g.lineWidth=lw;g.stroke()};
    for(let k=1;k<9;k++)run(x=>mix(curve(x),8,k/9)-noise(x*.007+T*.05,k*.3,9)*6*k/9,ink(.2*(1-k/9)+.03),1);
    for(let k=26;k>0;k--){const u=k/26;run(x=>mix(curve(x),base+8,u)+noise(x*.007+T*.05,k*.3,3)*5*u*(1-u)*4,`rgba(110,168,254,${.62*(1-u)**1.4+.09})`,1.2)}
    run(curve,hue[0],3);
    for(let i=0;i<n;i++){g.beginPath();g.arc(X(i),Y(i),5.5,0,7);g.fillStyle=hue[0];g.fill();g.lineWidth=3;g.strokeStyle=BG;g.stroke();
      put("text",{x:X(i),y:Y(i)-17,class:"v","text-anchor":"middle"},small?String(now.rows[i][1]):num(now.rows[i][1]));put("text",{x:X(i),y:base+38,"text-anchor":"middle"},name(i).slice(0,small?5:14))}
  }
  const pic=scene(plot.querySelector("canvas"),paint);let kind=null;
  function show(){if(kind&&kind!==now.kind)for(const s of vals){const to=s.to;s.to=[to[0]*.25,0];jump(s)}kind=now.kind;plot.style.setProperty("--n",now.kind==="donut"?now.rows.length:0);const top=Math.max(...now.rows.map(r=>r[1]),1e-9);vals.forEach((s,i)=>s.to=[now.rows[i]?now.rows[i][1]/top:0,0]);title.textContent=now.title;sub.textContent={bars:"Bars",line:"Line",donut:"Donut"}[now.kind];
    svg.setAttribute("aria-label",`${now.title}. ${now.rows.map(r=>r[0]+" "+num(r[1])).join(", ")}`);pic.touch()}
  const use=s=>{now={...s,rows:s.rows.map(r=>[...r])}};
  const pairs=t=>{const out=[];for(const part of t.replace(/(\d),(?=\d{3}\b)/g,"$1").split(/[,;\n]|\band\b/i)){const m=/^\s*(.*?)\s*[:=]?\s*[€$£]?(\d+(?:\.\d+)?)\s*(.*?)\s*$/.exec(part);if(m){const l=(m[1]||m[3]).replace(/^(?:please |chart|draw|plot|show me|show|add|set|make|to|a|an|the|with|of|is|:|\s)+(?=\S)/i,"").replace(/\s+(to|is|as|at|=)$/i,"").trim();if(l)out.push([cap(l).slice(0,24),+m[2]])}}return out};
  const hear=t=>{
    const kind=/donut|doughnut|\bpie\b/i.test(t)?"donut":/\bline\b|trend/i.test(t)?"line":/\bbars?\b/i.test(t)?"bars":null,rest=t.replace(/\b(?:as|in|into|to)?\s*(?:an?\s+)?(?:donut|doughnut|pie|line|bars?)(?:\s+(?:chart|graph))?\b/gi,""),got=pairs(rest),same=l=>now.rows.find(r=>r[0].toLowerCase()===l.toLowerCase());
    if(got.length){
      if(got.length>1&&!/^\s*(add|set)\b/i.test(t)){now={title:"Your numbers",unit:"",kind:kind||(now.kind==="line"?"bars":now.kind),rows:got.slice(0,MAX)};show();return got.length>MAX?`I drew the first ${MAX}.`:"Here it is."}
      for(const[l,v]of got){const r=same(l);if(r)r[1]=v;else if(now.rows.length<MAX)now.rows.push([l,v]);else return`This chart holds ${MAX}. Remove one first.`}if(kind)now.kind=kind;show();return`${got[0][0]} is ${num(got[0][1])} now.`}
    const del=/^(?:remove|drop|delete|without|hide)\s+(?:the )?(.+?)[.!]?$/i.exec(t);
    if(del){const r=same(del[1]);if(!r)return`There's no “${del[1]}” in this chart.`;if(now.rows.length<2)return"That's the last one.";now.rows=now.rows.filter(x=>x!==r);show();return`Took out ${r[0]}.`}
    if(/\bsort|biggest first|order/i.test(t)){now.rows.sort((a,b)=>b[1]-a[1]);show();return"Biggest first."}
    if(/sleep|slept/i.test(t))use(sets.sleep);else if(/spen[dt]|money|budget/i.test(t))use(sets.money);else if(/cost|usage/i.test(t))use(sets.cost);
    else if(/biggest|most|highest|largest|max/i.test(t)){const r=[...now.rows].sort((a,b)=>b[1]-a[1])[0];return`${r[0]}, at ${num(r[1])}.`}
    else if(/average|mean\b/i.test(t))return`${num(now.rows.reduce((s,r)=>s+r[1],0)/now.rows.length)} on average.`;
    else if(/total|sum|altogether/i.test(t))return`${num(now.rows.reduce((s,r)=>s+r[1],0))} in total.`;
    else if(!kind)return"Try “tea 4, coffee 7”.";
    if(kind)now.kind=kind;show();return kind?{bars:"As bars.",line:"As a line.",donut:"As a donut."}[kind]:{line:"You slept least on Wednesday.",donut:"Rent is a little over half of it.",bars:"Most of it was chats."}[now.kind]};
  teller(root,"Tell ky what to draw",["Show it as bars","How did I sleep?","Tea 4, coffee 7, water 5"],hear);show();
}

/* The rest, each as a shape in the lines. x and y run from about -1 to 1. */
{
  const box=(x,y,a,b,r=.08)=>{const p=Math.abs(x)-a+r,q=Math.abs(y)-b+r;return r-Math.hypot(Math.max(p,0),Math.max(q,0))-Math.min(Math.max(p,q),0)},dot=(x,y,r)=>r-Math.hypot(x,y),bar=(x,y,ax,ay,bx,by,r)=>{const t=clamp(((x-ax)*(bx-ax)+(y-ay)*(by-ay))/((bx-ax)**2+(by-ay)**2));return r-Math.hypot(x-mix(ax,bx,t),y-mix(ay,by,t))},max=Math.max,min=Math.min;
  const shapes=[
    (x,y)=>max(box(x+.3,y+.2,.9,.6),bar(x,y,-.3,.4,-.3,.8,.14),box(x+.3,y-.84,.42,.09),box(x-1.05,y-.32,.3,.58)),
    (x,y)=>max(dot(x+.62,y-.22,.42),dot(x+.08,y+.12,.62),dot(x-.6,y-.16,.46),box(x,y-.44,.9,.2,.2)),
    (x,y)=>{const d=Math.hypot(x,y),e=Math.abs(Math.hypot(x/.46,y)-.92)*.5;return min(.95-d,e-.06,Math.abs(x)-.05,Math.abs(y)-.07)},
    (x,y)=>min(box(x,y,.66,.92),-box(x+.12,y+.45,.32,.075,.05),-box(x,y+.08,.44,.075,.05),-box(x,y-.29,.44,.075,.05)),
    (x,y)=>max(dot(x+.5,y+.66,.26),dot(x+.5,y-.66,.26),dot(x-.55,y+.3,.26),bar(x,y,-.5,-.6,-.5,.6,.1),bar(x,y,-.5,.45,.55,-.25,.1)),
    (x,y)=>.8-(Math.abs(x)**.6+Math.abs(y)**.6)**(1/.6)*.8,
    (x,y)=>max(min(box(x,y-.34,.72,.54,.12),-max(dot(x,y-.24,.13),box(x,y-.46,.05,.18,.04))),min(.52-Math.hypot(x,y+.3),Math.hypot(x,y+.3)-.3,-y-.1))];
  for(const cv of document.querySelectorAll("[data-shape]")){const f=shapes[cv.dataset.shape],up=spring(9,.45,1),li=cv.closest("li");
    const pic=scene(cv,(g,w,h)=>{const s=Math.min(h*.36,w*.31),cx=w/2,cy=h*.56;field(g,w,h,{gap:h<140?4:5,step:3,lift:s*.2*up.v[0],amp:6,dim:.2,thick:h<140?1.8:2.3,at:(x,y)=>[sm((f((x-cx)/s,(y-cy)/s)+.035)/.07)]})});
    li.addEventListener("pointerenter",()=>{up.to=[1.9,0];pic.touch()});li.addEventListener("pointerleave",()=>{up.to=[1,0];pic.touch()})}
}
