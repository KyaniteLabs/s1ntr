export type Card = { id: string; domain: string; a: string[]; b: string[] };

export function ballot(id: string, cards: Card[]): string {
  const payload = { id, cards: cards.map(c => ({ id: c.id, a: c.a, b: c.b })) };
  const json = JSON.stringify(payload).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="color-scheme" content="dark">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; media-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>S1NTR / Pair studies</title>
<style>
:root{--bg:#080a0f;--card:rgba(19,24,34,.86);--line:rgba(255,255,255,.11);--ink:#eef4fb;--muted:#9aa8ba;--accent:#7ce3b3;--accent-ink:#062015}
*{box-sizing:border-box}html{color-scheme:dark;accent-color:var(--accent)}
body{margin:0;min-height:100vh;min-height:100dvh;background:radial-gradient(1100px 620px at 12% -8%,rgba(124,227,179,.15),transparent 60%),radial-gradient(900px 600px at 100% 0%,rgba(124,170,255,.12),transparent 55%),var(--bg);color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;line-height:1.5;-webkit-font-smoothing:antialiased}
button,textarea{font:inherit}button{color:inherit}button:focus-visible,textarea:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
.shell{width:min(1180px,100% - 2rem);margin:0 auto;padding:clamp(1rem,3vw,2.25rem) 0 2rem;display:grid;gap:1.1rem}
.top{display:flex;flex-wrap:wrap;align-items:end;justify-content:space-between;gap:.75rem}
.eyebrow{margin:0 0 .35rem;color:var(--accent);font-size:.72rem;font-weight:800;letter-spacing:.16em;text-transform:uppercase}
h1{margin:0;font-size:clamp(1.5rem,3vw,2.25rem);line-height:1.05;letter-spacing:-.035em;font-weight:850}
.sub{margin:0;max-width:48ch;color:var(--muted);font-size:.95rem}
.stage{display:grid;gap:1rem;padding:clamp(.85rem,2vw,1.4rem);border:1px solid var(--line);border-radius:26px;background:linear-gradient(180deg,rgba(255,255,255,.05),rgba(255,255,255,.018));box-shadow:0 24px 70px rgba(0,0,0,.35);backdrop-filter:blur(10px)}
.meta{display:flex;align-items:center;justify-content:space-between;gap:1rem;flex-wrap:wrap}
.progress{margin:0;font-size:1.05rem;font-weight:800;letter-spacing:-.01em}
progress{appearance:none;height:8px;min-width:120px;max-width:320px;flex:1;border:0;border-radius:999px;overflow:hidden;background:rgba(255,255,255,.1)}
progress::-webkit-progress-bar{background:rgba(255,255,255,.1)}progress::-webkit-progress-value{background:var(--accent);border-radius:999px}progress::-moz-progress-bar{background:var(--accent);border-radius:999px}
.panels{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:clamp(.75rem,2vw,1.2rem)}
.panel{display:flex;flex-direction:column;gap:.8rem;min-width:0;min-height:min(58vh,560px);padding:1rem;border:1px solid var(--line);border-radius:20px;background:var(--card);box-shadow:inset 0 1px 0 rgba(255,255,255,.04)}
.panel h2{display:flex;align-items:center;gap:.55rem;margin:0;color:var(--muted);font-size:.88rem;font-weight:800;letter-spacing:.1em;text-transform:uppercase}
.panel h2 span{display:inline-grid;place-items:center;width:2rem;height:2rem;border-radius:50%;background:var(--accent);color:var(--accent-ink);font-size:1rem;font-weight:900;letter-spacing:0}
.media{flex:1;display:flex;flex-direction:column;justify-content:center;gap:.85rem;min-width:0}.item{display:flex;flex-direction:column;gap:.55rem;min-width:0}
.zoom{display:flex;align-items:center;justify-content:center;width:100%;padding:0;border:0;border-radius:14px;background:transparent;cursor:zoom-in;overflow:hidden}
.zoom img,.item video{display:block;max-width:100%;max-height:min(52vh,500px);width:auto;height:auto;border-radius:14px;background:#05070b;object-fit:contain}.item video{width:100%}.item audio{display:block;width:100%}
.item pre{margin:0;min-height:8rem;max-height:min(52vh,500px);overflow:auto;padding:1rem;border:1px solid var(--line);border-radius:14px;background:#0b0e14;color:#dbe7f5;font:500 .9rem/1.55 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere}
.media.multi .zoom img,.media.multi .item video,.media.multi .item pre{max-height:min(31vh,300px)}
.enlarge{align-self:flex-start;min-height:36px;padding:.45rem .75rem;border:1px solid var(--line);border-radius:10px;background:#111824;color:var(--muted);font-size:.8rem;font-weight:700;cursor:pointer}.enlarge:hover{color:var(--ink);border-color:rgba(255,255,255,.22)}
.bad{margin:0;padding:1rem;border:1px dashed var(--line);border-radius:14px;color:var(--muted);text-align:center}.noscript{width:min(1180px,100% - 2rem);margin:1rem auto;padding:1rem;border:1px solid var(--line);border-radius:14px;background:var(--card)}
.response{display:grid;gap:.7rem}.row{display:flex;align-items:center;justify-content:space-between;gap:.75rem;flex-wrap:wrap}
.choices{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:.6rem;flex:1;min-width:min(100%,340px)}
.btn,.choice{appearance:none;min-height:46px;padding:.72rem 1rem;border:1px solid var(--line);border-radius:12px;background:#151b25;color:var(--ink);font-weight:750;cursor:pointer;transition:transform .15s ease,background .15s ease,border-color .15s ease,opacity .15s ease}
.btn:hover:not(:disabled),.choice:hover:not(:disabled){background:#1b2331;border-color:rgba(255,255,255,.22)}
.btn:active:not(:disabled),.choice:active:not(:disabled){transform:translateY(1px)}.btn:disabled,.choice:disabled{opacity:.38;cursor:not-allowed}
.choice[aria-pressed="true"]{background:var(--accent);border-color:transparent;color:var(--accent-ink);box-shadow:0 0 0 3px rgba(124,227,179,.18)}
.btn.primary{background:var(--accent);border-color:transparent;color:var(--accent-ink)}.btn.primary:hover:not(:disabled){background:#97f2c9}
.selection{display:flex;align-items:center;gap:.5rem;margin:0;color:var(--muted);font-size:.92rem;flex:1;min-width:10rem}
.selection::before{content:"";width:.55rem;height:.55rem;border-radius:50%;background:var(--muted);opacity:.45}
.selection.on{color:var(--ink);font-weight:700}.selection.on::before{background:var(--accent);opacity:1;box-shadow:0 0 0 4px rgba(124,227,179,.16)}
.field{display:grid;gap:.4rem}.field label{color:var(--muted);font-size:.85rem;font-weight:750}
textarea{width:100%;min-height:3.5rem;max-height:10rem;resize:vertical;padding:.8rem .9rem;border:1px solid var(--line);border-radius:14px;background:#0c1118;color:var(--ink);outline:none}textarea::placeholder{color:#69788a}
.nav{display:flex;align-items:center;justify-content:space-between;gap:.6rem;flex-wrap:wrap}
.foot{display:flex;align-items:center;gap:.75rem;flex-wrap:wrap;padding-top:1rem;border-top:1px solid var(--line)}.status{margin:0;color:var(--muted);font-size:.88rem}
dialog{width:min(1100px,94vw);max-height:92vh;max-height:92dvh;padding:0;border:1px solid var(--line);border-radius:20px;background:#0b1017;color:var(--ink);box-shadow:0 30px 100px rgba(0,0,0,.7);overflow:hidden}
dialog::backdrop{background:rgba(3,6,10,.82);backdrop-filter:blur(5px)}
.viewer-bar{display:flex;align-items:center;justify-content:space-between;gap:1rem;padding:.75rem 1rem;border-bottom:1px solid var(--line)}.viewer-bar h2{margin:0;color:var(--muted);font-size:.95rem;font-weight:700}.viewer-bar .btn{min-height:38px;padding:.45rem .8rem}
.viewer-body{display:flex;align-items:center;justify-content:center;max-height:calc(92dvh - 4.3rem);padding:1rem;overflow:auto}
.viewer-body img,.viewer-body video{max-width:100%;max-height:calc(92dvh - 7rem);object-fit:contain;border-radius:10px;background:#000}.viewer-body audio{width:min(720px,100%)}
.viewer-body pre{width:100%;max-height:calc(92dvh - 8rem);margin:0;overflow:auto;padding:1rem;border-radius:12px;background:#080c12;color:var(--ink);font:500 .95rem/1.6 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere}
@media(max-width:720px){.shell{width:min(100% - 1.4rem,1180px)}.panels{grid-template-columns:1fr}.panel{min-height:0}.choices{grid-template-columns:repeat(2,minmax(0,1fr))}dialog{width:96vw}}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}
</style>
</head>
<body>
<main class="shell">
<header class="top"><div><p class="eyebrow">Offline blind study</p><h1>S1NTR / Pair studies</h1></div><p class="sub">Compare the two works for this pair. Answer only if you want to; nothing is submitted anywhere.</p></header>
<section class="stage" aria-labelledby="pair-progress">
<div class="meta"><p id="pair-progress" class="progress" aria-live="polite">Pair 1 of 1</p><progress id="meter" max="1" value="1" aria-label="Comparison progress"></progress></div>
<div class="panels">
<article class="panel" aria-label="Option A"><h2><span aria-hidden="true">A</span>Option A</h2><div id="panel-a" class="media"></div></article>
<article class="panel" aria-label="Option B"><h2><span aria-hidden="true">B</span>Option B</h2><div id="panel-b" class="media"></div></article>
</div>
<div class="response">
<div class="choices" role="group" aria-label="Choose a response"><button type="button" class="choice" data-choice="A" aria-pressed="false">A</button><button type="button" class="choice" data-choice="B" aria-pressed="false">B</button><button type="button" class="choice" data-choice="both" aria-pressed="false">Both</button><button type="button" class="choice" data-choice="neither" aria-pressed="false">Neither</button></div>
<div class="row"><p id="selection" class="selection" aria-live="polite">No selection</p><button id="clear" type="button" class="btn">Clear</button></div>
<div class="field"><label for="reason">Optional short reason</label><textarea id="reason" rows="2" maxlength="280" placeholder="A brief note (optional)"></textarea></div>
</div>
<div class="nav"><button id="prev" type="button" class="btn">Previous</button><button id="next" type="button" class="btn">Next</button></div>
<div class="foot"><button id="save" type="button" class="btn primary">Save responses</button><p id="status" class="status" aria-live="polite">0 answered</p></div>
</section>
</main>
<dialog id="viewer" aria-labelledby="viewer-title"><div class="viewer-bar"><h2 id="viewer-title">Enlarged view</h2><button id="viewer-close" type="button" class="btn">Close</button></div><div id="viewer-body" class="viewer-body"></div></dialog>
<noscript><p class="noscript">JavaScript is required for this offline comparison page.</p></noscript>
<script id="data" type="application/json">${json}</script>
<script>
(function(){
'use strict';
var data=JSON.parse(document.getElementById('data').textContent||'{}'),cards=Array.isArray(data.cards)?data.cards:[],records=cards.map(function(){return{choice:'',reason:''};}),idx=0;
var $=function(id){return document.getElementById(id);},panelA=$('panel-a'),panelB=$('panel-b'),progress=$('pair-progress'),meter=$('meter'),prev=$('prev'),next=$('next'),reason=$('reason'),selection=$('selection'),clear=$('clear'),save=$('save'),status=$('status'),viewer=$('viewer'),viewerTitle=$('viewer-title'),viewerBody=$('viewer-body'),viewerClose=$('viewer-close'),choiceBtns=Array.prototype.slice.call(document.querySelectorAll('[data-choice]'));
var labels={A:'A',B:'B',both:'Both',neither:'Neither'};
function parse(uri){if(typeof uri!=='string')return null;var types=['image/png','audio/wav','video/mp4','text/plain'];for(var i=0;i<types.length;i++){var prefix='data:'+types[i]+';base64,';if(uri.indexOf(prefix)===0)return{type:types[i],src:uri,body:uri.slice(prefix.length)};}return null;}
function textOf(body){try{var bin=atob(body),bytes=new Uint8Array(bin.length);for(var i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);return new TextDecoder('utf-8',{fatal:false}).decode(bytes);}catch(e){return null;}}
function openViewer(kind,content,label){viewerTitle.textContent=label;viewerBody.textContent='';var el;if(kind==='image'){el=document.createElement('img');el.src=content.src;el.alt=label;}else if(kind==='video'||kind==='audio'){el=document.createElement(kind);el.src=content.src;el.controls=true;if(kind==='video'){el.playsInline=true;el.setAttribute('playsinline','');}el.setAttribute('aria-label',label);}else{el=document.createElement('pre');el.textContent=content.text;}viewerBody.appendChild(el);if(typeof viewer.showModal==='function'){if(!viewer.open)viewer.showModal();}else{viewer.setAttribute('open','');}viewerClose.focus();}
function bad(container){var p=document.createElement('p');p.className='bad';p.textContent='Media unavailable.';container.appendChild(p);}
function addMedia(container,uri,label){
var parsed=parse(uri);if(!parsed){bad(container);return;}
var item=document.createElement('div');item.className='item';
if(parsed.type==='text/plain'){
var text=textOf(parsed.body);if(text===null){bad(item);container.appendChild(item);return;}
var pre=document.createElement('pre');pre.textContent=text;var tb=document.createElement('button');tb.type='button';tb.className='enlarge';tb.textContent='Enlarge text';tb.setAttribute('aria-label','Enlarge '+label);tb.addEventListener('click',function(){openViewer('text',{text:text},label);});item.append(pre,tb);
}else if(parsed.type==='image/png'){
var img=document.createElement('img');img.src=parsed.src;img.alt=label;img.decoding='async';var zb=document.createElement('button');zb.type='button';zb.className='zoom';zb.setAttribute('aria-label','Enlarge '+label);zb.appendChild(img);zb.addEventListener('click',function(){openViewer('image',{src:parsed.src},label);});item.appendChild(zb);
}else{
var kind=parsed.type==='audio/wav'?'audio':'video',media=document.createElement(kind);media.src=parsed.src;media.controls=true;media.setAttribute('aria-label',label);if(kind==='video'){media.playsInline=true;media.preload='metadata';media.setAttribute('playsinline','');}
var mb=document.createElement('button');mb.type='button';mb.className='enlarge';mb.textContent='Enlarge '+(kind==='audio'?'audio':'video');mb.setAttribute('aria-label','Enlarge '+label);mb.addEventListener('click',function(){openViewer(kind,{src:parsed.src},label);});item.append(media,mb);
}
container.appendChild(item);}
function mount(container,list,side){container.textContent='';var items=Array.isArray(list)?list.slice(0,2):[];container.classList.toggle('multi',items.length>1);if(!items.length){bad(container);return;}items.forEach(function(uri,i){addMedia(container,uri,'Option '+side+(items.length>1?' item '+(i+1):''));});}
function count(){var n=0;records.forEach(function(r){if(r.choice)n++;});return n;}
function updateSelection(){var rec=records[idx]||{choice:'',reason:''};choiceBtns.forEach(function(b){b.setAttribute('aria-pressed',b.getAttribute('data-choice')===rec.choice?'true':'false');});selection.textContent=rec.choice?'Selected: '+labels[rec.choice]:'No selection';selection.classList.toggle('on',!!rec.choice);status.textContent=count()+' answered';}
function render(){
var has=cards.length>0;
if(has){var c=cards[idx];mount(panelA,c.a,'A');mount(panelB,c.b,'B');progress.textContent='Pair '+(idx+1)+' of '+cards.length;meter.max=cards.length;meter.value=idx+1;reason.value=records[idx].reason;reason.disabled=false;choiceBtns.forEach(function(b){b.disabled=false;});}
else{panelA.textContent='';panelB.textContent='';bad(panelA);bad(panelB);progress.textContent='No pairs available';meter.max=1;meter.value=0;reason.value='';reason.disabled=true;choiceBtns.forEach(function(b){b.disabled=true;});selection.textContent='No selection';selection.classList.remove('on');status.textContent='0 answered';}
prev.disabled=!has||idx===0;next.disabled=!has||idx===cards.length-1;clear.disabled=!has;save.disabled=!has;if(has)updateSelection();}
prev.addEventListener('click',function(){if(idx>0){idx--;render();}});next.addEventListener('click',function(){if(idx<cards.length-1){idx++;render();}});
choiceBtns.forEach(function(b){b.addEventListener('click',function(){var rec=records[idx];if(!rec)return;rec.choice=b.getAttribute('data-choice');updateSelection();});});
reason.addEventListener('input',function(){if(records[idx])records[idx].reason=reason.value;});
clear.addEventListener('click',function(){var rec=records[idx];if(!rec)return;rec.choice='';rec.reason='';reason.value='';updateSelection();});
save.addEventListener('click',function(){
var answers=[];records.forEach(function(r,i){if(r.choice)answers.push({id:cards[i].id,choice:r.choice,reason:r.reason.trim()});});
var blob=new Blob([JSON.stringify({source:'human',ballot:data.id,answers:answers},null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a'),safe=String(data.id==null?'':data.id).replace(/[^a-zA-Z0-9_-]/g,'').slice(0,40);
a.href=url;a.download='s1ntr-'+(safe||'ballot')+'.json';a.rel='noopener';document.body.appendChild(a);a.click();a.remove();setTimeout(function(){URL.revokeObjectURL(url);},1000);status.textContent='Downloaded '+answers.length+' answered response'+(answers.length===1?'':'s')+'.';
});
viewerClose.addEventListener('click',function(){if(typeof viewer.close==='function')viewer.close();else viewer.removeAttribute('open');});
viewer.addEventListener('click',function(e){if(e.target===viewer)viewerClose.click();});
render();
})();
</script>
</body>
</html>`;
}