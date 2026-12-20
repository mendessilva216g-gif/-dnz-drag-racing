from playwright.sync_api import sync_playwright
import subprocess,time,os
def srv():
    return subprocess.Popen(['node','server.js'],cwd='/home/claude/pkg2/server',env={**os.environ,'PORT':'8091'},stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
ok=lambda c,m:print(('PASS ' if c else 'FAIL ')+m)
with sync_playwright() as p:
    b=p.chromium.launch(); errs=[]
    # A) sem servidor configurado / inexistente: mensagem clara, sem travar; offline intacto
    pg=b.new_context().new_page(); pg.on('pageerror',lambda e:errs.append(str(e)))
    pg.goto('file:///home/claude/pkg2/index.html'); pg.wait_for_timeout(700); pg.evaluate("document.querySelector('button.card').click()"); pg.wait_for_timeout(250)
    pg.evaluate("go('online')"); pg.wait_for_timeout(250)
    pg.evaluate("document.querySelector('[data-t=create]').click()"); pg.wait_for_timeout(300)
    ok('Informe o endereço' in pg.evaluate("document.querySelector('[data-t=neterr]').textContent"),'sem endereço configurado: pede o servidor (não tenta localhost)')
    pg.evaluate("([v])=>{const e=document.querySelectorAll('input')[1];e.value=v;e.oninput()}",['ws://127.0.0.1:9']); 
    pg.evaluate("document.querySelector('[data-t=create]').click()"); pg.wait_for_timeout(1500)
    ok('Não foi possível conectar' in pg.evaluate("document.querySelector('[data-t=neterr]').textContent"),'servidor inexistente: erro claro, tela continua usável')
    pg.evaluate("S.money+=0;go('menu')"); pg.wait_for_timeout(200)
    pg.evaluate("go('race',{mode:'drag',dist:'1/4 mi',scene:'strip',rival:0,prize:100})"); pg.wait_for_timeout(500)
    pg.evaluate("document.querySelector('[data-t=stage]').click()"); pg.wait_for_timeout(4200); pg.evaluate("__race.inp.gas=true"); pg.wait_for_timeout(2500)
    ok(pg.evaluate("__race.A.launched&&__race.A.x>5"),'corrida OFFLINE contra rival continua funcionando sem internet')
    # B) servidor reiniciado com jogador na sala
    s=srv(); time.sleep(1)
    q=b.new_context().new_page(); q.on('pageerror',lambda e:errs.append(str(e)))
    q.goto('file:///home/claude/pkg2/index.html?server=ws://127.0.0.1:8091'); q.wait_for_timeout(700); q.evaluate("document.querySelector('button.card').click()"); q.wait_for_timeout(250)
    q.evaluate("go('online')"); q.wait_for_timeout(250); q.evaluate("document.querySelector('[data-t=create]').click()"); q.wait_for_timeout(800)
    ok(q.evaluate("!!NET.room"),'sala criada')
    s.kill(); s.wait(); q.wait_for_timeout(500); st=q.evaluate("NET.status"); s=srv()
    q.wait_for_function("NET.status==='on'",timeout=9000); q.wait_for_timeout(600)
    ok(st=='reconnecting' and q.evaluate("!NET.room")and q.evaluate("!!document.querySelector('[data-t=create]')"),'servidor reiniciou: cliente reconectou e voltou à tela de criar/entrar (sem travar)')
    s.kill(); print('ERRS',errs); b.close()
