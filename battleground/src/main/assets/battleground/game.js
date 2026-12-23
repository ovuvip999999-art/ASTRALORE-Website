// ASTRA BATTLEGROUND offline-first canvas game. No remote module/CDN required.
const $=s=>document.querySelector(s);
const lobby=$('#lobby'),game=$('#game'),canvas=$('#view'),ctx=canvas.getContext('2d');
let mode='royale',character='vanguard',weapon='pulse',map='highlands',running=false;
let player={x:0,y:0,hp:100,angle:0},bots=[],keys={},move={x:0,y:0},score=0,last=0,raf=0,shots=[],world={w:1200,h:800};
const colors={highlands:'#536b4b',harbor:'#687b78',outpost:'#9b805e'};
document.querySelectorAll('[data-mode]').forEach(b=>b.addEventListener('click',()=>select('[data-mode]',b,()=>mode=b.dataset.mode)));
document.querySelectorAll('[data-character]').forEach(b=>b.addEventListener('click',()=>select('[data-character]',b,()=>character=b.dataset.character)));
document.querySelectorAll('[data-weapon]').forEach(b=>b.addEventListener('click',()=>select('[data-weapon]',b,()=>weapon=b.dataset.weapon)));
document.querySelectorAll('[data-map]').forEach(b=>b.addEventListener('click',()=>select('[data-map]',b,()=>map=b.dataset.map)));
function select(selector,b,fn){document.querySelectorAll(selector).forEach(x=>x.classList.remove('active'));b.classList.add('active');fn();}
window.startBattleground=start;
$('#play').addEventListener('click',start);
$('#exit').addEventListener('click',()=>{running=false;cancelAnimationFrame(raf);game.classList.add('hidden');game.style.display='none';lobby.classList.remove('hidden');lobby.style.display='block';});
function start(){if(running)return;try{if(!ctx)throw new Error('Canvas is unavailable');lobby.classList.add('hidden');lobby.style.display='none';game.classList.remove('hidden');game.style.display='block';player={x:0,y:0,hp:100,angle:0};score=0;shots=[];bots=[];
 const n=mode==='royale'?11:8;
 for(let i=0;i<n;i++){const a=i*Math.PI*2/n,r=190+Math.random()*100;bots.push({x:Math.cos(a)*r,y:Math.sin(a)*r,hp:100,team:mode==='tdm'&&i%2===0?'ally':'rival',phase:Math.random()*8,speed:25+Math.random()*18});}
 $('#modeLabel').textContent=mode==='royale'?'BATTLE ROYALE':'TEAM DEATHMATCH';
 $('#toast').textContent='TRAINING MATCH · '+character.toUpperCase()+' · '+weapon.toUpperCase();
 resize();running=true;last=performance.now();raf=requestAnimationFrame(loop);}catch(err){running=false;lobby.classList.remove('hidden');lobby.style.display='block';game.classList.add('hidden');game.style.display='none';const msg='COULD NOT START MATCH: '+(err&&err.message?err.message:'Unknown error');$('#loading').textContent=msg;$('#loading').style.display='block';setTimeout(()=>$('#loading').style.display='none',5000);}}

function resize(){const d=Math.min(devicePixelRatio||1,2);canvas.width=Math.floor(innerWidth*d);canvas.height=Math.floor(innerHeight*d);canvas.style.width=innerWidth+'px';canvas.style.height=innerHeight+'px';ctx.setTransform(d,0,0,d,0,0);}
addEventListener('resize',resize);
function loop(now){if(!running)return;const dt=Math.min((now-last)/1000,.04);last=now;update(dt);draw();raf=requestAnimationFrame(loop);}
function update(dt){
 const f=(keys.KeyW||keys.ArrowUp?1:0)-(keys.KeyS||keys.ArrowDown?1:0)-move.y;
 const s=(keys.KeyD||keys.ArrowRight?1:0)-(keys.KeyA||keys.ArrowLeft?1:0)+move.x;
 const len=Math.hypot(f,s)||1;player.x=Math.max(-520,Math.min(520,player.x+s/len*230*dt));player.y=Math.max(-330,Math.min(330,player.y-f/len*230*dt));
 bots.forEach(b=>{if(b.hp<=0)return;if(b.team==='rival'){const dx=player.x-b.x,dy=player.y-b.y,d=Math.hypot(dx,dy)||1;if(d>115){b.x+=dx/d*b.speed*dt;b.y+=dy/d*b.speed*dt;}else if(Math.random()<dt*.18)player.hp=Math.max(0,player.hp-2);}else{b.x+=Math.sin(now/1200+b.phase)*12*dt;b.y+=Math.cos(now/1300+b.phase)*12*dt;}});
 shots=shots.filter(s=>now-s.t<250);
 $('#score').textContent=mode==='royale'?'OPPONENTS · '+bots.filter(b=>b.hp>0&&b.team==='rival').length+' REMAIN':'TEAM SCORE · '+score+' / 20';
 $('#hp').style.width=player.hp+'%';
 if(player.hp<=0){$('#toast').textContent='TRAINING ROUND OVER · TAP EXIT';running=false;}
 if(mode==='royale'&&bots.every(b=>b.hp<=0||b.team==='ally')){$('#toast').textContent='TRAINING ROUND COMPLETE';running=false;}
 if(mode==='tdm'&&score>=20){$('#toast').textContent='TEAM DEATHMATCH COMPLETE';running=false;}
}
function draw(){
 const w=innerWidth,h=innerHeight,cx=w/2,cy=h/2,scale=Math.min(w/1000,h/650,1.2);
 ctx.clearRect(0,0,w,h);ctx.fillStyle=colors[map];ctx.fillRect(0,0,w,h);
 ctx.save();ctx.translate(cx-player.x*scale,cy-player.y*scale);ctx.scale(scale,scale);
 ctx.strokeStyle='rgba(225,240,220,.12)';ctx.lineWidth=1;for(let x=-600;x<=600;x+=60){ctx.beginPath();ctx.moveTo(x,-420);ctx.lineTo(x,420);ctx.stroke();}for(let y=-420;y<=420;y+=60){ctx.beginPath();ctx.moveTo(-620,y);ctx.lineTo(620,y);ctx.stroke();}
 // Arena obstacles
 for(let i=0;i<18;i++){const x=Math.sin(i*91.7)*470,y=Math.cos(i*37.1)*300;ctx.fillStyle=map==='harbor'?'#657c83':'#46534a';ctx.fillRect(x-18,y-14,36,28);ctx.strokeStyle='#a6b5a1';ctx.strokeRect(x-18,y-14,36,28);}
 bots.forEach(b=>{if(b.hp<=0)return;ctx.fillStyle=b.team==='ally'?'#74b8ef':'#d9a36c';ctx.beginPath();ctx.arc(b.x,b.y,13,0,Math.PI*2);ctx.fill();ctx.fillStyle='#17232a';ctx.fillRect(b.x-15,b.y-24,30,4);ctx.fillStyle='#70e1d1';ctx.fillRect(b.x-15,b.y-24,30*b.hp/100,4);});
 ctx.fillStyle='#70e1d1';ctx.beginPath();ctx.arc(player.x,player.y,15,0,Math.PI*2);ctx.fill();ctx.fillStyle='#10252b';ctx.fillRect(player.x-5,player.y-5,10,10);
 shots.forEach(s=>{ctx.fillStyle='#f7ef9a';ctx.beginPath();ctx.arc(s.x,s.y,4,0,Math.PI*2);ctx.fill();});
 ctx.restore();
}
function fire(){if(!running)return;let target=null,best=Infinity;for(const b of bots){if(b.hp<=0||b.team==='ally')continue;const d=Math.hypot(b.x-player.x,b.y-player.y);if(d<best){best=d;target=b;}}if(!target||best>280){toast('NO TARGET IN RANGE');return;}target.hp=Math.max(0,target.hp-(weapon==='arc'?55:weapon==='burst'?40:30));shots.push({x:target.x,y:target.y,t:performance.now()});if(target.hp===0){score++;toast('TARGET TAGGED · '+score);}else toast('HIT CONFIRMED');}
function toast(s){$('#toast').textContent=s;}
$('#fire').addEventListener('pointerdown',e=>{e.preventDefault();fire();});
$('#jump').addEventListener('click',()=>toast('JUMP · TRAINING MOVE'));
addEventListener('keydown',e=>{keys[e.code]=true;if(e.code==='Space')fire();});
addEventListener('keyup',e=>keys[e.code]=false);
const stick=$('#stick');let active=false;
stick.addEventListener('pointerdown',e=>{active=true;stick.setPointerCapture(e.pointerId);moveStick(e);});
stick.addEventListener('pointermove',e=>{if(active)moveStick(e);});
function release(){active=false;move={x:0,y:0};stick.querySelector('span').style.transform='translate(0,0)';}
stick.addEventListener('pointerup',release);stick.addEventListener('pointercancel',release);
function moveStick(e){const r=stick.getBoundingClientRect(),dx=e.clientX-(r.left+r.width/2),dy=e.clientY-(r.top+r.height/2),len=Math.max(1,Math.hypot(dx,dy)),x=dx/len*Math.min(28,len),y=dy/len*Math.min(28,len);move={x:x/28,y:y/28};stick.querySelector('span').style.transform='translate('+x+'px,'+y+'px)';}
$('#loading').remove();
