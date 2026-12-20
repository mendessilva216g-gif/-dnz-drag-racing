from playwright.sync_api import sync_playwright
import sys
IP=sys.argv[1]; PORT=sys.argv[2]
URL=f'file:///home/claude/pkg2/index.html?server=ws://{IP}:{PORT}'   # HTML aberto de arquivo, servidor em outro endereço
def setup(b,extra=''):
    ctx=b.new_context(viewport={'width':390,'height':780},is_mobile=True,has_touch=True); pg=ctx.new_page(); pg.errs=[]
    pg.on('pageerror',lambda e:pg.errs.append(str(e)))
    pg.goto(URL); pg.wait_for_timeout(700); pg.evaluate("document.querySelector('button.card').click()"); pg.wait_for_timeout(250)
    if extra: pg.evaluate(extra)
    pg.evaluate("go('online')"); pg.wait_for_timeout(250); return pg
def click(pg,t): pg.evaluate("t=>document.querySelector('[data-t=\"'+t+'\"]').click()",t)
def setin(pg,i,v): pg.evaluate("([i,v])=>{const e=document.querySelectorAll('input')[i];e.value=v;e.oninput()}",[i,v])
ok=lambda c,m:print(('PASS ' if c else 'FAIL ')+m)
with sync_playwright() as p:
    b=p.chromium.launch()
    p1=setup(b,"S.cars[0].build.nitro=1"); p2=setup(b); p3=setup(b)
    print('URL usada:',p1.evaluate("NET.url||netDefaultUrl()"))
    setin(p1,0,'Alice'); click(p1,'create'); p1.wait_for_timeout(700)
    code=p1.evaluate("document.querySelector('[data-t=code]').textContent"); ok(len(code)==5,'sala criada, código '+code)
    setin(p2,0,'Bruno'); setin(p2,1,'ZZZZZ'); click(p2,'join'); p2.wait_for_timeout(600)
    ok('não encontrada' in p2.evaluate("document.querySelector('[data-t=neterr]').textContent"),'código errado recusado')
    setin(p2,1,code); click(p2,'join'); p2.wait_for_timeout(700)
    ok(p1.evaluate("NET.room.players.filter(x=>x).length")==2,'P1 viu o jogador 2 entrar')
    setin(p3,0,'Carla'); setin(p3,1,code); click(p3,'join'); p3.wait_for_timeout(600)
    ok('cheia' in p3.evaluate("document.querySelector('[data-t=neterr]').textContent"),'3º jogador recusado (sala cheia)')
    click(p1,'ready'); click(p2,'ready'); p1.wait_for_timeout(400)
    click(p1,'startonline')
    for pg in (p1,p2): pg.wait_for_function("screen==='race'&&window.__race",timeout=8000)
    p1.wait_for_function("NET.goAt>0"); 
    cd=p1.evaluate("(NET.goAt-netNow())/1000"); ok(1<cd<4.2,f'contagem sincronizada: VAI em {cd:.2f}s')
    off=[pg.evaluate("NET.off") for pg in (p1,p2)]
    for pg in (p1,p2): pg.evaluate("__race.inp.gas=true")
    p1.wait_for_timeout(4200)
    p1.evaluate("__race.inp.nitro=true"); p1.wait_for_timeout(900)
    ok(p2.evaluate("NET.snap.p[NET.slot===0?0:0].n")==1 or p2.evaluate("NET.snap.p.some(x=>x.n)"),'nitro do P1 aparece no estado oficial recebido pelo P2')
    # freio do P2 observado pelo P1
    p2.evaluate("__race.inp.gas=false;__race.inp.brake=true"); v0=p1.evaluate("NET.snap.p[1].v"); p1.wait_for_timeout(1500); v1=p1.evaluate("NET.snap.p[1].v")
    ok(v1<v0-3,f'freio do P2 reduz a velocidade vista pelo P1 ({v0:.1f}->{v1:.1f} m/s)')
    p2.evaluate("__race.inp.brake=false;__race.inp.gas=true")
    p2.evaluate("NET.ws.close()"); p2.wait_for_timeout(300); st=p2.evaluate("NET.status")
    p2.wait_for_function("NET.status==='on'",timeout=9000); ok(st=='reconnecting' and p2.evaluate("!!window.__race&&screen==='race'"),'P2 caiu no meio da corrida e reconectou sem reiniciar a corrida')
    for pg in (p1,p2): pg.wait_for_function("document.querySelector('[data-t=rematch]')",timeout=60000)
    r1=p1.evaluate("JSON.stringify(NET.result)");r2=p2.evaluate("JSON.stringify(NET.result)");ok(r1==r2,'mesmo resultado oficial nas duas sessões: '+r1[:120])
    click(p1,'rematch'); p1.wait_for_timeout(400); click(p2,'rematch')
    for pg in (p1,p2): pg.wait_for_function("screen==='race'&&NET.goAt&&NET.init.round===2",timeout=8000)
    ok(True,'revanche iniciou round 2 nas duas sessões')
    # W.O.: P2 sai da corrida
    p1.wait_for_timeout(2500); click(p2,'leave') if False else p2.evaluate("document.querySelector('.hud button, button').click&&0")
    p2.evaluate("netLeave();go('online')"); p1.wait_for_function("NET.result&&NET.result.round===2",timeout=6000)
    ok(p1.evaluate("NET.result.winner===NET.slot&&NET.result.reason==='forfeit'"),'saída do P2 durante a corrida dá vitória por W.O. ao P1')
    print('ERRS',p1.errs,p2.errs,p3.errs); b.close()
