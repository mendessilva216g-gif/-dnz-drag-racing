'use strict';
// DNZ Drag Racing - servidor multiplayer (WebSocket puro, sem dependências). Node 16+.
// O servidor é a autoridade da corrida: roda a física oficial (sim.js) para os dois jogadores,
// controla a contagem, detecta a linha de chegada e decide o vencedor.
const http=require('http'),crypto=require('crypto'),fs=require('fs'),path=require('path');
const {Sim}=require('./sim.js');
const PORT=+process.env.PORT||8080,HOST=process.env.HOST||'0.0.0.0';
const GAME=process.env.GAME_FILE||path.join(__dirname,'..','index.html');
const DISTS={'1/8 mi':201,'1/4 mi':402,'1/2 mi':805};
const GRACE_MS=25000,FINISH_WAIT=40,MAX_RACE=150,DONE_RUN=6000,STATE_MS=50;
const ORIGINS=(process.env.ALLOWED_ORIGINS||'').split(',').map(x=>x.trim()).filter(Boolean);
const players=new Map(),rooms=new Map();
const log=(...a)=>console.log(new Date().toISOString().slice(11,19),...a);
const num=(v,a,b,d)=>{v=+v;return Number.isFinite(v)?Math.min(b,Math.max(a,v)):d};

// ---------- HTTP (serve o jogo e /health) ----------
const server=http.createServer((req,res)=>{
  const route=req.url.split('?')[0];if(route==='/health'){res.writeHead(200,{'Content-Type':'application/json'});return res.end(JSON.stringify({ok:true,rooms:rooms.size,online:[...players.values()].filter(p=>p.conn).length}))}
  if(route==='/'||route.startsWith('/index.html')){return fs.readFile(GAME,(e,d)=>{if(e){res.writeHead(404);return res.end('index.html do jogo nao encontrado (esperado em '+GAME+')')}res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-cache'});res.end(d)})}
  res.writeHead(404);res.end('not found');
});
server.on('upgrade',(req,socket)=>{
  const key=req.headers['sec-websocket-key'];
  if(ORIGINS.length&&req.headers.origin&&!ORIGINS.includes(req.headers.origin)){socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');socket.destroy();return}
  if(!key||String(req.headers.upgrade||'').toLowerCase()!=='websocket'){socket.destroy();return}
  const acc=crypto.createHash('sha1').update(key+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+acc+'\r\n\r\n');
  socket.setNoDelay(true);new Conn(socket);
});

// ---------- WebSocket (RFC 6455, texto) ----------
class Conn{
  constructor(sock){this.sock=sock;this.buf=Buffer.alloc(0);this.alive=true;this.lastRx=Date.now();this.p=null;this.n=0;this.nT=Date.now();this.frag=null;
    sock.on('data',d=>this.onData(d));sock.on('close',()=>this.onClose());sock.on('error',()=>{})}
  onData(d){
    this.buf=Buffer.concat([this.buf,d]);if(this.buf.length>200000){this.sock.destroy();return}
    for(;;){const b=this.buf;if(b.length<2)return;
      const op=b[0]&15,fin=b[0]&128,masked=b[1]&128;let len=b[1]&127,off=2;
      if(len===126){if(b.length<4)return;len=b.readUInt16BE(2);off=4}
      else if(len===127){if(b.length<10)return;if(b.readUInt32BE(2)){this.sock.destroy();return}len=b.readUInt32BE(6);off=10}
      if(len>32768||!masked){this.sock.destroy();return}
      if(b.length<off+4+len)return;
      const mask=b.subarray(off,off+4),data=Buffer.from(b.subarray(off+4,off+4+len));
      for(let i=0;i<len;i++)data[i]^=mask[i&3];
      this.buf=b.subarray(off+4+len);this.lastRx=Date.now();this.frame(op,fin,data)}
  }
  frame(op,fin,data){
    if(op===8){this.close();return}
    if(op===9){this.raw(10,data);return}
    if(op===10)return;
    if(op===1||op===0){if(op===1)this.frag=[];if(!this.frag)return;this.frag.push(data);
      if(fin){const s=Buffer.concat(this.frag).toString('utf8');this.frag=null;this.text(s)}}
  }
  text(s){
    const now=Date.now();if(now-this.nT>1000){this.nT=now;this.n=0}if(++this.n>120){this.close();return}
    let m;try{m=JSON.parse(s)}catch(e){return}
    if(m&&typeof m==='object'&&typeof m.t==='string'){try{handle(this,m)}catch(e){log('erro',e&&e.stack||e)}}
  }
  raw(op,payload){
    if(!this.alive)return;const n=payload.length;let h;
    if(n<126)h=Buffer.from([0x80|op,n]);else if(n<65536){h=Buffer.alloc(4);h[0]=0x80|op;h[1]=126;h.writeUInt16BE(n,2)}else{h=Buffer.alloc(10);h[0]=0x80|op;h[1]=127;h.writeUInt32BE(n,6)}
    try{this.sock.write(Buffer.concat([h,payload]))}catch(e){}
  }
  send(o){this.raw(1,Buffer.from(JSON.stringify(o)))}
  close(){if(!this.alive)return;try{this.raw(8,Buffer.alloc(0));this.sock.end()}catch(e){}this.alive=false}
  onClose(){this.alive=false;if(this.p&&this.p.conn===this)onDisconnect(this.p)}
}
const tx=(p,o)=>{if(p&&p.conn)p.conn.send(o)};

// ---------- salas ----------
const CODE_CH='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newCode(){for(let k=0;k<50;k++){let c='';for(let i=0;i<5;i++)c+=CODE_CH[crypto.randomInt(CODE_CH.length)];if(!rooms.has(c))return c}return null}
const slotOf=(room,p)=>room.players.indexOf(p);
function roomMsg(room,slot){return{t:'room',code:room.code,state:room.state,dist:room.dist,host:room.host,you:slot,
  players:room.players.map(p=>p?{name:p.name,conn:!!p.conn,ready:p.ready,rematch:p.rematch,car:p.car?{id:p.car.id,name:p.car.name,hp:p.car.hp}:null}:null)}}
function bcastRoom(room){room.players.forEach((p,i)=>{if(p)tx(p,roomMsg(room,i))})}
function bcast(room,o){room.players.forEach(p=>tx(p,o))}

function cleanCar(c){
  if(!c||typeof c!=='object'||!c.spec)return null;const s=c.spec;
  const ratios=Array.isArray(s.ratios)?s.ratios.slice(0,12).map(x=>num(x,.3,8,1)):null,tq=Array.isArray(s.tq)?s.tq.slice(0,40).map(x=>num(x,0,3e5,0)):null;
  if(!ratios||!ratios.length||!tq||tq.length<8)return null;
  const k=s.car||{},small=(o,n)=>o&&typeof o==='object'&&JSON.stringify(o).length<n?o:{};
  return{id:String(c.id||'').slice(0,24),name:String(c.name||'').slice(0,40),hp:num(c.hp,1,80000,100),look:small(c.look,4000),build:small(c.build,2000),d:small(c.d,600),
    spec:{red:num(s.red,2000,20000,8000),weight:num(s.weight,40,12000,1500),ratios,final:num(s.final,.1,12,3),mu:num(s.mu,.3,6,1.2),share:num(s.share,.3,1.3,.7),
      shift:num(s.shift,.005,1,.2),clutch:num(s.clutch,10,1e6,1000),nitroHp:num(s.nitroHp,0,1500,0),cda:num(s.cda,.05,4,.7),tq,
      car:{vlim:num(k.vlim,0,2000,0),boss:k.boss?1:0,bossThrust:num(k.bossThrust,0,90,0),jetxOn:k.jetxOn?1:0,jetx:k.jetx?{thrust:num(k.jetx.thrust,0,60,0)}:null,turbine:k.turbine?1:0}}}
}
function makeSim(c){const s=c.spec,N=s.tq.length-1,top=s.red*1.05;
  return new Sim({red:s.red,weight:s.weight,ratios:s.ratios,final:s.final,mu:s.mu,share:s.share,shift:s.shift,clutch:s.clutch,nitroHp:s.nitroHp,cda:s.cda,car:s.car,
    torque:r=>{const x=Math.max(0,Math.min(N,r/top*N)),i=Math.min(N-1,Math.floor(x)),f=x-i;return s.tq[i]*(1-f)+s.tq[i+1]*f}})}

function handle(conn,m){
  if(m.t==='hello'){
    const tok=String(m.token||'');if(!/^[A-Za-z0-9_-]{12,64}$/.test(tok)){conn.send({t:'err',msg:'Token inválido'});return}
    let p=players.get(tok);
    if(p){if(p.conn&&p.conn!==conn){const o=p.conn;p.conn=null;o.close()}}else{p={token:tok,name:'Piloto',conn:null,room:null,rtt:100,discTimer:null};players.set(tok,p)}
    p.conn=conn;conn.p=p;if(m.name)p.name=String(m.name).replace(/[^\p{L}\p{N} _.-]/gu,'').slice(0,14)||'Piloto';
    if(p.discTimer){clearTimeout(p.discTimer);p.discTimer=null}
    conn.send({t:'welcome',time:Date.now(),resumed:!!p.room});
    if(p.room)resume(p);return;
  }
  const p=conn.p;if(!p)return;
  switch(m.t){
    case 'ping':p.rtt=num(m.rtt,0,1500,p.rtt);conn.send({t:'pong',c:m.c,s:Date.now()});break;
    case 'create':{if(p.room)leaveRoom(p);const code=newCode();if(!code||rooms.size>800){conn.send({t:'err',msg:'Servidor cheio, tente depois'});break}
      const room={code,state:'lobby',dist:'1/4 mi',host:0,players:[p,null],race:null,result:null,created:Date.now()};rooms.set(code,room);p.room=room;p.ready=false;p.car=null;p.rematch=false;
      log('sala',code,'criada por',p.name);bcastRoom(room);break}
    case 'join':{const code=String(m.code||'').toUpperCase().replace(/[^A-Z0-9]/g,'');const room=rooms.get(code);
      if(!room){conn.send({t:'err',msg:'Sala não encontrada. Confira o código.'});break}
      if(p.room===room){resume(p);break}
      if(room.state!=='lobby'&&room.state!=='done'){conn.send({t:'err',msg:'Corrida em andamento nessa sala.'});break}
      const i=room.players.indexOf(null);if(i<0){conn.send({t:'err',msg:'Sala cheia (2 jogadores).'});break}
      if(p.room)leaveRoom(p);room.players[i]=p;p.room=room;p.ready=false;p.car=null;p.rematch=false;
      for(const q of room.players)if(q)q.ready=false;if(room.state==='done'){room.state='lobby';room.race=null;room.result=null}
      log('sala',code,p.name,'entrou');bcastRoom(room);break}
    case 'pick':{const room=p.room;if(!room||(room.state!=='lobby'))break;const c=cleanCar(m.car);if(!c){conn.send({t:'err',msg:'Veículo inválido'});break}p.car=c;p.ready=false;bcastRoom(room);break}
    case 'cfg':{const room=p.room;if(!room||room.state!=='lobby'||room.players[room.host]!==p||!DISTS[m.dist])break;room.dist=m.dist;for(const q of room.players)if(q)q.ready=false;bcastRoom(room);break}
    case 'ready':{const room=p.room;if(!room||room.state!=='lobby'||!p.car)break;p.ready=!!m.v;bcastRoom(room);break}
    case 'start':{const room=p.room;if(!room||room.state!=='lobby'||room.players[room.host]!==p)break;
      if(!room.players.every(q=>q&&q.conn&&q.car&&q.ready)){conn.send({t:'err',msg:'Os dois jogadores precisam estar prontos.'});break}startRace(room);break}
    case 'loaded':{const room=p.room;if(!room||room.state!=='loading')break;p.loaded=true;if(room.players.every(q=>q&&q.loaded))beginCountdown(room);break}
    case 'in':{const room=p.room;if(!room||!room.race||(room.state!=='count'&&room.state!=='race'))break;const i=slotOf(room,p),R=room.race,I=R.inp[i],sim=R.sims[i];
      I.thr=m.thr?1:0;I.brake=m.brake?1:0;I.nitro=m.nitro?1:0;I.rpm=num(m.rpm,0,25000,900);
      if(sim.launched){const g=num(m.g,1,12,sim.gear)|0;while(sim.gear<g&&sim.gear<sim.st.ratios.length){if(!sim.shiftUp())break}while(sim.gear>g){if(!sim.shiftDown())break}}break}
    case 'launch':{const room=p.room;if(!room||!room.race)break;const R=room.race,i=slotOf(room,p),sim=R.sims[i],now=Date.now();
      if(sim.launched||!(room.state==='race'||(room.state==='count'&&now>=R.goAt-250)))break;
      sim.launch(num(m.rpm,0,sim.st.red*1.05,sim.st.red*.5),num(m.skill,0,1,0));
      const ow=Math.min(.15,(p.rtt||80)/2000),L=Math.max(0,(now-R.goAt)/1000-ow);R.rt[i]=L;R.ts[i]=L;R.catch[i]=ow;R.launchT[i]=L;break}
    case 'rematch':{const room=p.room;if(!room||room.state!=='done')break;p.rematch=true;bcastRoom(room);if(room.players.every(q=>q&&q.conn&&q.rematch))startRace(room);break}
    case 'leave':leaveRoom(p);break;
  }
}

function sendInit(room,slot){const p=room.players[slot];if(!p)return;
  tx(p,{t:'race_init',round:room.round,dist:DISTS[room.dist],distName:room.dist,scene:'strip',slot,
    players:room.players.map(q=>({name:q.name,car:{id:q.car.id,name:q.car.name,look:q.car.look,build:q.car.build,d:q.car.d}}))})}
function startRace(room){
  clearRace(room);room.state='loading';room.round=(room.round||0)+1;room.result=null;const ps=room.players;
  for(const p of ps){p.loaded=false;p.rematch=false;p.ready=false}
  room.race={sims:ps.map(p=>makeSim(p.car)),inp:ps.map(()=>({thr:0,brake:0,nitro:0,rpm:900})),fin:[null,null],rt:[null,null],ts:[0,0],catch:[0,0],launchT:[0,0],goAt:0,last:Date.now(),lastState:0,firstFin:0,doneAt:0,timer:null};
  log('sala',room.code,'corrida',room.dist,ps.map(p=>p.name+':'+p.car.name).join(' x '));
  bcastRoom(room);ps.forEach((p,i)=>sendInit(room,i));
  room.loadTimer=setTimeout(()=>{if(room.state==='loading')beginCountdown(room)},12000);
}
function beginCountdown(room){
  clearTimeout(room.loadTimer);if(room.state!=='loading')return;room.state='count';const R=room.race;R.goAt=Date.now()+3600;R.last=Date.now();
  bcast(room,{t:'countdown',goAt:R.goAt});R.timer=setInterval(()=>tick(room),16);
}
function clearRace(room){clearTimeout(room.loadTimer);if(room.race&&room.race.timer){clearInterval(room.race.timer);room.race.timer=null}}
function tick(room){
  const R=room.race;if(!R){return}const now=Date.now();let dt=(now-R.last)/1000;R.last=now;if(dt>.1)dt=.1;
  if(room.state==='count'&&now>=R.goAt)room.state='race';
  if(room.state==='race'||room.state==='done'){
    const dist=DISTS[room.dist],done=room.state==='done';
    for(let i=0;i<2;i++){const sim=R.sims[i],I=R.inp[i];if(!sim.launched)continue;
      let rem=dt+R.catch[i];R.catch[i]=0;const thr=done?0:I.thr,brake=done?1:I.brake;
      while(rem>1e-6){const h=Math.min(rem,1/60);rem-=h;const px=sim.x;sim.step(h,thr,brake,!done&&I.nitro&&1);R.ts[i]+=h;
        if(!R.fin[i]&&sim.x>=dist&&!done){const f=(dist-px)/Math.max(1e-6,sim.x-px),tc=R.ts[i]-h+h*f;R.fin[i]={total:tc,t:tc-R.launchT[i],v:sim.v*3.6};if(!R.firstFin)R.firstFin=now}}}
    if(!done){
      if(R.fin[0]&&R.fin[1])endRace(room,'finish');
      else if(R.firstFin&&(now-R.firstFin)/1000>FINISH_WAIT)endRace(room,'timeout');
      else if((now-R.goAt)/1000>MAX_RACE)endRace(room,'timeout');
    }else if(now-R.doneAt>DONE_RUN){clearRace(room)}
  }
  if(now-R.lastState>=STATE_MS){R.lastState=now;
    bcast(room,{t:'state',ts:now,p:R.sims.map((s,i)=>({x:+s.x.toFixed(2),v:+s.v.toFixed(2),r:Math.round(s.launched?s.rpm:R.inp[i].rpm),g:s.gear,j:+(s.jetS||0).toFixed(2),sh:+s.shiftT.toFixed(2),l:s.launched?1:0,n:s.nitroOn?1:0,c:s.vcut?1:0,a:+(s.acc||0).toFixed(1),s:+(s.spin||0).toFixed(2)}))})}
}
function endRace(room,reason,force){
  const R=room.race;if(!R||room.state==='done')return;room.state='done';R.doneAt=Date.now();const f=R.fin;let w=-1;
  if(force!=null)w=force;else if(f[0]&&f[1])w=f[0].total<f[1].total?0:f[1].total<f[0].total?1:(R.rt[0]<=R.rt[1]?0:1);else if(f[0])w=0;else if(f[1])w=1;
  room.result={t:'result',winner:w,reason,round:room.round,players:[0,1].map(i=>({name:room.players[i]?room.players[i].name:'—',total:f[i]?+f[i].total.toFixed(3):null,t:f[i]?+f[i].t.toFixed(3):null,rt:R.rt[i]!=null?+R.rt[i].toFixed(3):null,v:f[i]?Math.round(f[i].v):null}))};
  log('sala',room.code,'resultado',w,reason,JSON.stringify(room.result.players));bcast(room,room.result);bcastRoom(room);
}
function resume(p){
  const room=p.room;if(!room)return;const slot=slotOf(room,p);tx(p,roomMsg(room,slot));
  if(room.state==='loading'||room.state==='count'||room.state==='race'){sendInit(room,slot);if(room.race&&room.race.goAt)tx(p,{t:'countdown',goAt:room.race.goAt});if(room.state==='loading')p.loaded=false}
  else if(room.state==='done'&&room.result)tx(p,room.result);
  bcastRoom(room);
}
function onDisconnect(p){
  p.conn=null;const room=p.room;if(!room){players.delete(p.token);return}
  log('sala',room.code,p.name,'desconectou');
  if(room.race&&room.race.inp[slotOf(room,p)])room.race.inp[slotOf(room,p)].thr=0;
  bcastRoom(room);
  p.discTimer=setTimeout(()=>{p.discTimer=null;if(p.conn)return;
    const r=p.room;if(r&&r.race&&(r.state==='race'||r.state==='count'||r.state==='loading')){const other=1-slotOf(r,p);if(r.state==='loading')clearRace(r);else endRace(r,'forfeit',other)}
    leaveRoom(p)},GRACE_MS);
}
function leaveRoom(p){
  const room=p.room;if(!room)return;const i=slotOf(room,p);
  if(room.race&&(room.state==='race'||room.state==='count'))endRace(room,'forfeit',1-i);
  if(room.state==='loading')clearRace(room);
  room.players[i]=null;p.room=null;p.ready=false;p.car=null;if(p.discTimer){clearTimeout(p.discTimer);p.discTimer=null}if(!p.conn)players.delete(p.token);
  const o=room.players[1-i];
  if(!o){clearRace(room);rooms.delete(room.code);log('sala',room.code,'encerrada');return}
  room.host=1-i;room.state='lobby';clearRace(room);room.race=null;room.result=null;o.ready=false;o.rematch=false;
  tx(o,{t:'opp_left'});
  // reorganiza: quem ficou vira o jogador 0
  room.players=[o,null];room.host=0;bcastRoom(room);
}
setInterval(()=>{ // limpeza e heartbeat
  const now=Date.now();
  for(const p of players.values())if(p.conn){if(now-p.conn.lastRx>45000){p.conn.close()}else p.conn.raw(9,Buffer.alloc(0))}
  for(const [c,r] of rooms)if(now-r.created>6*3600e3&&!r.players.some(p=>p&&p.conn)){clearRace(r);rooms.delete(c)}
},15000);
server.listen(PORT,HOST,()=>log('DNZ multiplayer ouvindo em http://'+HOST+':'+PORT+'  (jogo em /, saúde em /health)'));
process.on('uncaughtException',e=>log('uncaught',e&&e.stack||e));
