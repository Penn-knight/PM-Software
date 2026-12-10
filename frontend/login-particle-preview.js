const canvas = document.querySelector('#space');
const ctx = canvas.getContext('2d', { alpha: false });
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const tau = Math.PI * 2;
let w=1,h=1,dpr=1,time=0,last=0,raf=0,paused=false,solo=false;
const pointer={x:0,y:0,px:0,py:0,active:false,movedAt:-Infinity}, view={x:0,y:0};
let seed=9713;
function random(){seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;}
function gaussian(){return Math.sqrt(-2*Math.log(Math.max(.00001,random())))*Math.cos(tau*random());}
const particles=Array.from({length:6500},(_,i)=>({u:random(),band:i%5,noise:gaussian(),noise2:gaussian(),phase:random()*tau,size:random(),depth:random(),scatterX:random(),scatterY:random(),tone:random(),dx:0,dy:0,vx:0,vy:0}));
const stars=Array.from({length:380},()=>({x:random(),y:random(),r:.2+random()*.8,a:.1+random()*.5,p:random()*tau}));
const sprites=['#e7f3ff','#bedef7','#f5ddcd'].map(color=>{const c=document.createElement('canvas');c.width=c.height=64;const g=c.getContext('2d');const glow=g.createRadialGradient(32,32,0,32,32,32);glow.addColorStop(0,'#ffffff');glow.addColorStop(.035,'#ffffff');glow.addColorStop(.09,color);glow.addColorStop(.19,color+'80');glow.addColorStop(.4,color+'20');glow.addColorStop(1,color+'00');g.fillStyle=glow;g.fillRect(0,0,64,64);return c;});
function resize(){w=innerWidth;h=innerHeight;dpr=Math.min(devicePixelRatio||1,1.5);canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);ctx.setTransform(dpr,0,0,dpr,0,0);if(paused||reduceMotion.matches)draw();}
function draw(dt=0){
 ctx.fillStyle='#050a0e';ctx.fillRect(0,0,w,h);
 const centerX=w*(solo?.5:w<900?.5:.365)+view.x*12,centerY=h*.53+view.y*9;
 const scale=Math.min(h*.39,w<900?w*.46:w*.27);
 const influence=pointer.active&&!reduceMotion.matches?Math.max(0,1-(performance.now()-pointer.movedAt)/1100):0;
 const radius=Math.min(170,scale*.55);
 const halo=ctx.createRadialGradient(centerX,centerY,0,centerX,centerY,scale*2);halo.addColorStop(0,'#030608');halo.addColorStop(.65,'#04090d');halo.addColorStop(1,'#0a141c');ctx.fillStyle=halo;ctx.fillRect(0,0,w,h);
 for(const s of stars){ctx.globalAlpha=s.a*(.75+.25*Math.sin(time*.24+s.p));ctx.fillStyle='#b4cadb';ctx.fillRect(s.x*w+view.x*3,s.y*h+view.y*3,s.r,s.r);}
 const progress=reduceMotion.matches?1:Math.min(1,time/4.8);const gather=1-Math.pow(1-progress,3);
 ctx.globalCompositeOperation='lighter';
 for(let i=0;i<particles.length;i++){
  const p=particles[i];if(w<700&&i%2)continue;
  let x,y,z;
  if(p.band===0){
   // A compact, softly distributed central bulge, made of particles too.
   const r=Math.pow(p.u,1.8)*.35;
   const angle=p.phase+time*.06;
   x=Math.cos(angle)*r;
   y=Math.sin(angle)*r*.7;
   z=p.noise2*.04;
  }else{
   const r=Math.pow(p.u,.7)*.99;
   const arm=(p.band-1)/4*tau;
   const angle=arm+r*4.4+time*.055+p.noise*(.12+.13*r);
   x=Math.cos(angle)*r+p.noise2*.025;
   y=Math.sin(angle)*r*.72;
   z=p.noise2*.05+Math.sin(angle)*.13;
  }
  const tilt=.12*Math.sin(time*.13)+view.x*.05;
  const rx=x*Math.cos(tilt)-z*Math.sin(tilt);
  const ry=y+z*.35+Math.sin(time*.15+p.phase)*.004;
  const scatterX=(p.scatterX-.5)*w*1.35;
  const scatterY=(p.scatterY-.5)*h*1.3;
  const targetX=centerX+scatterX*(1-gather)+rx*scale*gather;
  const targetY=centerY+scatterY*(1-gather)+ry*scale*gather;
  if(dt>0){
   // Damped springs restore each orbit after pointer activity decays.
   let ax=-p.dx*2.4,ay=-p.dy*2.4;
   const mx=targetX+p.dx-pointer.px,my=targetY+p.dy-pointer.py;
   const distance=Math.hypot(mx,my);
   if(influence>0&&distance<radius){
    const direction=distance>.1?Math.atan2(my,mx):p.phase;
    const force=Math.pow(1-distance/radius,1.5)*1800*influence*(.6+p.depth*.6);
    ax+=(Math.cos(direction)-Math.sin(direction)*.4)*force;
    ay+=(Math.sin(direction)+Math.cos(direction)*.4)*force;
   }
   const damping=Math.exp(-2.25*dt);
   p.vx=(p.vx+ax*dt)*damping;p.vy=(p.vy+ay*dt)*damping;
   p.dx+=p.vx*dt;p.dy+=p.vy*dt;
  }
  const px=targetX+p.dx,py=targetY+p.dy;
  const flicker=.66+.34*Math.sin(time*(.7+p.depth)+p.phase);
  const bright=p.size>.945;
  ctx.globalAlpha=(bright?.95:.3+p.depth*.55)*flicker*(.28+.72*gather);
  const tone=p.tone>.9?2:p.tone>.58?1:0;
  if(bright){const size=(12+p.depth*23)*Math.min(1.2,scale/260);ctx.drawImage(sprites[tone],px-size/2,py-size/2,size,size);ctx.fillStyle='#f2f7ff';ctx.fillRect(px-.65,py-.65,1.3,1.3);}else{const s=(p.size>.82?1.3:.65)*Math.min(1.4,scale/250);ctx.fillStyle=['#dceaf6','#a8c9e7','#dfbca5'][tone];ctx.fillRect(px,py,s,s);}
 }
 // The nucleus glow follows the displaced central particles instead of staying fixed.
 let coreX=0,coreY=0,spread=0,count=0;
 for(const p of particles){if(p.band===0&&p.u<.25){coreX+=p.dx;coreY+=p.dy;spread+=Math.hypot(p.dx,p.dy);count++;}}
 coreX/=count;coreY/=count;spread/=count;
 ctx.globalAlpha=gather*.8*Math.exp(-spread/35);const coreSize=scale*.4;ctx.drawImage(sprites[0],centerX+coreX-coreSize/2,centerY+coreY-coreSize/2,coreSize,coreSize);
 ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';
}
function tick(now){raf=0;if(paused||document.hidden||reduceMotion.matches)return;const dt=last?Math.min((now-last)/1000,.05):0;last=now;time+=dt;view.x+=(pointer.x-view.x)*.03;view.y+=(pointer.y-view.y)*.03;draw(dt);raf=requestAnimationFrame(tick);}
function start(){last=0;if(!raf&&!paused&&!document.hidden&&!reduceMotion.matches)raf=requestAnimationFrame(tick);else draw();}
function stop(){cancelAnimationFrame(raf);raf=0;last=0;}
addEventListener('resize',resize,{passive:true});addEventListener('pointermove',e=>{
 if(e.target.closest('input,button,a,.login')){pointer.active=false;return;}
 pointer.x=e.clientX/w-.5;pointer.y=e.clientY/h-.5;pointer.px=e.clientX;pointer.py=e.clientY;
 pointer.active=true;pointer.movedAt=performance.now();
},{passive:true});
function releasePointer(){pointer.active=false;pointer.x=pointer.y=0;}
document.documentElement.addEventListener('pointerleave',releasePointer);addEventListener('blur',releasePointer);addEventListener('pointercancel',releasePointer);
document.addEventListener('visibilitychange',()=>{stop();if(!document.hidden)start();});reduceMotion.addEventListener('change',()=>{stop();start();});
document.querySelector('#pause').onclick=e=>{paused=!paused;e.currentTarget.textContent=paused?'继续动画':'暂停动画';e.currentTarget.setAttribute('aria-pressed',String(paused));stop();start();};
document.querySelector('#replay').onclick=()=>{time=0;releasePointer();for(const p of particles){p.dx=p.dy=p.vx=p.vy=0;}draw();};
document.querySelector('#isolate').onclick=e=>{solo=!solo;document.body.classList.toggle('effect-only',solo);e.currentTarget.textContent=solo?'显示登录框':'只看粒子';e.currentTarget.setAttribute('aria-pressed',String(solo));draw();};
document.querySelector('#reveal').onclick=e=>{const input=document.querySelector('#password');input.type=input.type==='password'?'text':'password';e.currentTarget.setAttribute('aria-label',input.type==='password'?'显示密码':'隐藏密码');};
document.querySelector('#previewForm').onsubmit=e=>{e.preventDefault();document.querySelector('#notice').textContent='这是独立视觉预览，未发送登录请求。';};
resize();draw();start();
