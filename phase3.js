/* Phase 3 core — vault intro & motion only */
(function(){'use strict';if(window.__so7baP3)return;window.__so7baP3=1;var reduced=matchMedia('(prefers-reduced-motion:reduce)').matches;
function st(k,v){try{localStorage.setItem(k,v)}catch(e){}}st('so7ba_ver','2026-12-15.2');
function initMotion(){if(reduced)return;try{if(window.Lenis){var L=new window.Lenis({duration:.9,smoothWheel:true});window.__l=L;(function r(t){L.raf(t);requestAnimationFrame(r)})(0)}if(window.gsap){window.gsap.config({nullTargetWarn:false});window.gsap.utils.toArray('main .card').forEach(function(c,i){window.gsap.fromTo(c,{y:16,opacity:0},{y:0,opacity:1,duration:.5,ease:'power2.out',delay:Math.min(i*.04,.3)})})}}catch(e){}}
function initVault(){
var v=document.querySelector('.vault')||document.getElementById('vault');if(!v)return;
var skip=v.querySelector('.vault-skip'),cv=v.querySelector('.vault-canvas')||v.querySelector('canvas');
if(!cv){cv=document.createElement('canvas');cv.className='vault-canvas';v.insertBefore(cv,v.firstChild)}
cv.style.width='100vw';cv.style.height='100vh';cv.style.display='block';
if(!skip){skip=document.createElement('button');skip.type='button';skip.className='vault-skip';skip.textContent='Skip · تخطي';v.appendChild(skip)}
var done=false,raf=0;var DUR=reduced?600:5000;
function fin(){if(done)return;done=true;cancelAnimationFrame(raf);
try{if(window.so7baSound&&window.so7baSound.play)window.so7baSound.play('unlock')}catch(e){}
v.classList.remove('open');v.classList.add('done');v.setAttribute('aria-hidden','true');
try{sessionStorage.removeItem('so7ba_intro_seen')}catch(e){}
setTimeout(function(){if(v.parentNode)v.remove()},900)}
if(skip)skip.addEventListener('click',function(e){e.stopPropagation();fin()});
v.addEventListener('click',function(e){if(!(e.target.closest&&e.target.closest('.vault-skip'))&&!done)fin()});
v.setAttribute('aria-hidden','false');v.classList.add('open');
var g=v.querySelector('#vault-greet');if(g)g.textContent='Welcome back • SO7BA';
window.so7baVault=window.so7baVault||{};
window.so7baVault.clear=function(){fin()};
window.so7baVault.setGreeting=function(t){var el=v.querySelector('[data-vault-label]');if(el&&t)el.textContent=t};
if(!window.THREE){v.classList.add('css-fallback');setTimeout(fin,DUR);return}
try{
var T=window.THREE;
var rnd=new T.WebGLRenderer({canvas:cv,antialias:true,alpha:true,powerPreference:'high-performance'});
rnd.setPixelRatio(Math.min(2,window.devicePixelRatio||1));
rnd.setSize(innerWidth,innerHeight,false);
var sc=new T.Scene(),cam=new T.PerspectiveCamera(42,innerWidth/innerHeight,.1,100);
cam.position.set(0,0,7.5);sc.add(cam);
var metal=new T.MeshStandardMaterial({color:0xd8d2c4,metalness:.95,roughness:.32});
var darkMetal=new T.MeshStandardMaterial({color:0x8a8578,metalness:.9,roughness:.45});
var door=new T.Mesh(new T.BoxGeometry(3.6,4.6,.5),metal);sc.add(door);
var innerDoor=new T.Mesh(new T.BoxGeometry(3.0,4.0,.18),darkMetal);innerDoor.position.z=.34;sc.add(innerDoor);
var frm=new T.Mesh(new T.TorusGeometry(2.55,.22,18,72),metal);frm.position.z=.32;sc.add(frm);
var frameRing2=new T.Mesh(new T.TorusGeometry(2.95,.12,14,72),darkMetal);frameRing2.position.z=.15;sc.add(frameRing2);
var wheel=new T.Mesh(new T.TorusGeometry(.95,.16,16,48),metal);wheel.position.z=.62;sc.add(wheel);
for(var i=0;i<4;i++){var sp=new T.Mesh(new T.BoxGeometry(.12,1.7,.12),metal);sp.rotation.z=i*Math.PI/4;sp.position.z=.62;sc.add(sp)}
var hub=new T.Mesh(new T.CylinderGeometry(.28,.28,.3,20),darkMetal);hub.rotation.x=Math.PI/2;hub.position.z=.62;sc.add(hub);
var bolts=[];
for(var b=0;b<8;b++){var a=(b/8)*Math.PI*2;
var bolt=new T.Mesh(new T.CylinderGeometry(.13,.13,.42,14),metal);
bolt.rotation.z=a;bolt.position.set(Math.cos(a)*3.05,Math.sin(a)*3.65,.4);bolt.userData.a=a;sc.add(bolt);bolts.push(bolt)}
sc.add(new T.HemisphereLight(0xfff7e8,0x120d09,.85));
var kl=new T.DirectionalLight(0xffffff,1.5);kl.position.set(3,4,6);sc.add(kl);
var rim=new T.DirectionalLight(0x5eead4,2.2);rim.position.set(-4,2,-3);sc.add(rim);
var fill=new T.PointLight(0xffd9a0,.8,30);fill.position.set(0,-3,5);sc.add(fill);
try{if(window.so7baSound&&window.so7baSound.unlock)window.so7baSound.unlock()}catch(e){}
var t0=performance.now();
function tick(now){if(done)return;var pr=Math.min(1,(now-t0)/DUR),e=1-Math.pow(1-pr,3);
wheel.rotation.z=e*Math.PI*2.5;hub.rotation.z=e*Math.PI*2.5;
door.position.z=-e*2.2;innerDoor.position.z=.34-e*2.2;wheel.position.z=.62-e*2.2;frm.position.z=.32-e*.6;
bolts.forEach(function(x){var aa=x.userData.a,rr=.12+e*.55;
x.position.x=Math.cos(aa)*(3.05+rr);x.position.y=Math.sin(aa)*(3.65+rr*.6);x.position.z=.4-e*.3});
cam.position.z=7.5-e*2.6;
rnd.render(sc,cam);
var bar=v.querySelector('.vault-bar i');if(bar)bar.style.transform='scaleX('+pr+')';
if(pr<1){raf=requestAnimationFrame(tick)}else{setTimeout(fin,350)}}
raf=requestAnimationFrame(tick);
setTimeout(fin,DUR+1200);
addEventListener('resize',function(){if(done)return;cam.aspect=innerWidth/innerHeight;cam.updateProjectionMatrix();rnd.setSize(innerWidth,innerHeight,false)},{once:true});
}catch(err){console.error('vault 3d',err);v.classList.add('css-fallback');setTimeout(fin,DUR)}}
function initPalette(){var d=document.getElementById('ops-palette'),inp=document.getElementById('ops-palette-input'),res=document.getElementById('ops-palette-results');if(!d||!inp||!res)return;var tc=[],mc=[],cc=[];function render(items){res.innerHTML=items.map(function(it){return'<button type="button" class="pal-result" data-action="'+(it.a||'')+'" data-v="'+(it.v||'')+'">'+it.l+'</button>'}).join('')}function open(){d.showModal();inp.focus();inp.value='';render([])}function close(){if(d.open)d.close()}function search(q){q=q.toLowerCase().trim();if(!q){render([]);return}var out=[];tc.forEach(function(t){if(t.title.toLowerCase().includes(q))out.push({l:'\u270d '+t.title,a:'nav',v:'#week-tasks'})});mc.forEach(function(m){if(m.name.toLowerCase().includes(q))out.push({l:'\uD83D\uDC64 '+m.name,a:'mem',v:m.id})});cc.forEach(function(c){if(c.name.toLowerCase().includes(q))out.push({l:'\uD83D\uDD0D '+c.name,a:'cli',v:c.id})});['daylight','obsidian','midnight'].forEach(function(th){if(th.includes(q))out.push({l:'\uD83C\uDF1E '+th,a:'th',v:th})});['home','clients','compose','week-tasks','performance','dashboard','team','ops'].forEach(function(n){if(n.includes(q))out.push({l:'\u2192 '+n,a:'nav',v:'#'+n})});render(out)}document.addEventListener('keydown',function(e){if((e.key==='k'||e.key==='K')&&(e.ctrlKey||e.metaKey)&&!e.repeat){e.preventDefault();open()}});inp.addEventListener('input',function(){search(inp.value)});d.addEventListener('click',function(e){var b=e.target.closest('.pal-result');if(!b)return;var a=b.dataset.action,v=b.dataset.v;if(a==='nav'){close();location.hash=v}else if(a==='th'){close();var bt=document.querySelector('[data-theme-set="'+v+'"]');if(bt)bt.click()}else if(a==='cli'){close();var si=document.getElementById('search-input');if(si){si.value=v;si.dispatchEvent(new Event('input',{bubbles:true}));location.hash='#clients'}}});window.so7baPalette={open:open,close:close,update:function(o){if(o.tasks)tc=o.tasks;if(o.members)mc=o.members;if(o.clients)cc=o.clients}}}
function initAudio(){var b=document.getElementById('sound-toggle');if(!b)return;b.addEventListener('click',function(){if(window.so7baSound&&window.so7baSound.toggle)window.so7baSound.toggle()})}
var deep=false;var bt=document.createElement('button');bt.id='deep-focus-toggle';bt.type='button';bt.textContent='Deep Focus';bt.className='button quiet';bt.style.position='fixed';bt.style.bottom='16px';bt.style.insetInlineEnd='16px';bt.style.zIndex='9999';document.body.appendChild(bt);bt.addEventListener('click',function(){deep=!deep;document.body.classList.toggle('deep-focus',deep);bt.setAttribute('aria-pressed',String(deep));st('so7ba.focus',deep?'1':'0')});initVault();initPalette();initAudio();})();