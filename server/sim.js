'use strict';
// Cópia fiel da classe Sim do jogo (física oficial da corrida). Gerada a partir do index.html.
const clamp=(v,a,b)=>v<a?a:v>b?b:v, lerp=(a,b,t)=>a+(b-a)*t;
class Sim{
 constructor(st){this.st=st;this.x=0;this.v=0;this.gear=1;this.rpm=900;this.shiftT=0;this.launched=false;this.spin=0;this.heat=0;this.boost=0;this.nitro=st.nitroHp?1:0;this.nitroOn=false;this.bog=0;this.over=0;this.slipT=0;this.launchRpm=0;this.temp=70;this.acc=0;this.limit=false}
 locked(g=this.gear){return this.v/(6.283*.32)*60*this.st.ratios[g-1]*this.st.final}
 rev(dt,thr,lim){const top=lim||this.st.red+120,tgt=900+thr*(this.st.red+400-900);this.rpm+=clamp(tgt-this.rpm,-5200*dt,9500*dt);this.limit=this.rpm>=top;if(this.limit)this.rpm=top-Math.random()*220}
 launch(rpm,skill){const x=rpm/this.st.red;this.launched=true;this.launchRpm=rpm;this.slipT=1;
  const grip=this.st.mu*(1+this.heat*.14),lo=.4,hi=clamp(.5+(grip-1)*.3,.5,.72);
  this.bog=x<lo?(lo-x)*3.2:0;this.over=x>hi?(x-hi)*2.6:0;this.quality=x<lo?'fraca':x>hi?'patinando':'perfeita';
  if(skill!==undefined){this.bog*=1-skill;this.over*=1-skill}}
 shiftUp(){if(this.gear>=this.st.ratios.length||this.shiftT>0)return null;const x=this.rpm/this.st.red,q=x>.9&&x<1.01?'perfeita':x<.72?'cedo':x>=1.01?'no corte':'boa';this.gear++;this.shiftT=this.st.shift*(q==='perfeita'?.55:1);return q}
 shiftDown(){if(this.gear<=1||this.shiftT>0||this.locked(this.gear-1)>this.st.red*1.05)return false;this.gear--;this.shiftT=this.st.shift*.8;return true}
 step(dt,thr,brake,nitroBtn){const st=this.st,m=st.weight+80;
  this.shiftT=Math.max(0,this.shiftT-dt);this.slipT=Math.max(0,this.slipT-dt*.85);
  const lock=this.locked();
  const slipping=this.slipT>0&&lock<this.launchRpm;
  const target=slipping?lerp(lock,this.launchRpm,clamp(this.slipT*1.4,0,1)):lock;
  this.rpm+=(Math.max(900+thr*1500,target+this.spin*900)-this.rpm)*Math.min(1,dt*18);
  this.limit=this.rpm>=st.red-30;if(this.rpm>st.red+80)this.rpm=st.red-Math.random()*200;
  {const tg=thr*clamp(.25+.45*((this.acc||0)/8)+.3*(this.rpm/this.st.red),0,1);this.jetS=(this.jetS||0)+(tg-(this.jetS||0))*Math.min(1,dt*6)}
  this.nitroOn=nitroBtn&&this.nitro>0&&thr>.5&&this.launched;
  if(this.nitroOn)this.nitro=Math.max(0,this.nitro-dt/4);
  let T=st.torque(clamp(this.rpm,900,st.red))*thr;
  if(this.nitroOn)T+=st.nitroHp*7127/Math.max(this.rpm,3500);
  this.clutchSlip=T>st.clutch;if(this.clutchSlip)T=st.clutch*.88;
  if(lock>=st.red)T=0;
  let F=this.shiftT>0?0:T*st.ratios[this.gear-1]*st.final*.87/.32;
  if(slipping)F*=1.06;
  if(this.bog>0&&slipping)F*=1-clamp(this.bog,0,.6);
  const mu=st.mu*(1+this.heat*.14),Fmax=mu*m*9.81*Math.min(1,st.share)*(1+clamp(this.v/90,0,.35));
  let spin=0;
  if(F>Fmax){spin=clamp((F-Fmax)/Fmax,0,1)*(this.gear<3?1:.4);F=Fmax*(1-spin*.14)}
  if(this.over>0&&slipping){spin=Math.max(spin,clamp(this.over,0,1));F*=1-clamp(this.over,0,.45)}
  this.spin+=(spin-this.spin)*Math.min(1,dt*10);
  if(st.car.jetxOn&&this.launched&&thr>.3){const vl=st.car.vlim/3.6;F+=m*1.06*st.car.jetx.thrust*(1-Math.pow(clamp(this.v/vl,0,1),1.4))*clamp(thr,0,1)}
  if(st.car.boss&&this.launched&&thr>.15){const vl=st.car.vlim/3.6;F+=m*1.06*st.car.bossThrust*(1-Math.pow(clamp(this.v/vl,0,1),1.3))*clamp(thr,0,1)}
  const drag=.6*st.cda*this.v*this.v+(this.v>.1?.015*m*9.81:0),br=brake?m*9:0;
  const a=(F-drag-br)/(m*1.06);this.acc=a;this.v=Math.min(st.car&&st.car.vlim?st.car.vlim/3.6:1e9,Math.max(0,this.v+a*dt));this.x+=this.v*dt;
  this.vcut=!!(st.car.turbine&&st.car.vlim&&thr>.5&&this.v>=st.car.vlim/3.6-.3);
  this.temp=clamp(this.temp+dt*(thr*4+(this.limit?22:0)-3.2),70,125);
 }
}
module.exports={Sim};
