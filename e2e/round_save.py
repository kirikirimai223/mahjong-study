# 局の保存と入力欄：離れ方・失敗・保存中の編集で入力が消えない、次の局が二重にできない、入力した直後に押したものが効く、立直棒が和了者に入る
import asyncio, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mock_supabase import BASE, db, handle, open_app
from playwright.async_api import async_playwright
HOST = '.round-page > div:last-child'
READY = f'() => document.querySelector("{HOST}")?.__paifuEditor'
net = {'delay': 0, 'fail': False}
async def slow(route):
    r = route.request
    if 'study_rounds' in r.url and r.method in ('PATCH', 'POST'):
        fail = net['fail']
        if net['delay']: await asyncio.sleep(net['delay'])
        if fail: return await route.fulfill(status=500, json={'message': '試験の失敗'})
    await handle(route)
async def until(f, sec=8):
    for _ in range(int(sec * 20)):
        if f(): return True
        await asyncio.sleep(0.05)
    return False
async def fields(p, out):
    """入力欄（編集画面だけの開発用ページ。スマホのタップ）"""
    b = await p.chromium.launch(); ctx = await b.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True)
    pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    state = lambda: pg.evaluate('document.getElementById("host").__paifuEditor.state()')
    async def start():
        await pg.goto('http://localhost:5173/dev/editor.html'); await pg.wait_for_function('window.api')
        await pg.select_option('[data-act=samplesel]', '0'); await pg.tap('[data-act=mode][data-v=result]')
    async def put(bind, text):
        await pg.tap(f'[data-bind="{bind}"]'); await pg.keyboard.press('Control+A'); await pg.keyboard.type(text)
    await start(); await put('result.deltas.0', '1200'); await put('result.deltas.1', '3400'); await pg.tap('[data-act=mode][data-v=dora]'); await pg.wait_for_timeout(100)
    s = await state(); out['fields_in_a_row'] = s['result']['deltas'][:2] == [1200, 3400]; out['tab_after_typing'] = s['ui']['mode'] == 'dora'
    await start(); await put('result.points', 'X'); await pg.tap('[data-act=build]'); await pg.wait_for_timeout(100)
    s = await state(); out['build_after_typing'] = bool(s['ui']['output']) and s['result']['points'] == 'X'
    # お知らせが消えるときの描き直しで、入力の途中の文字が消えない
    await start(); await pg.tap('[data-act=dialapply]'); await put('result.yaku', '立直'); await pg.wait_for_timeout(2900); await pg.keyboard.type('(1飜)')
    await pg.tap('[data-act=mode][data-v=river]'); out['flash_keeps_typing'] = (await state())['result']['yaku'] == '立直(1飜)'
    # 立直した子がロン：立直棒が和了者に戻り、次の局の合計が10万点のまま
    await start(); await pg.evaluate('''() => { const d = window.api.getData(); d.setup = { ...d.setup, kyoku: 0, honba: 0, kyotaku: 0, scores: [25000, 25000, 25000, 25000] };
      d.seats.forEach((b, i) => { b.haipai = []; b.melds = []; b.hand = []; b.river = [{ tile: 41 + i }, { tile: 41 + i }]; }); d.seats[1].river[0].riichi = true;
      d.result = { ...d.result, kind: 'agari', winner: 1, from: 2 }; window.mount(d); }''')
    await pg.tap('[data-act=mode][data-v=result]'); await pg.tap('[data-act=dialapply]'); nx = (await pg.evaluate('window.api.nextData()'))['data']['setup']
    out['riichi_stick'] = sum(nx['scores']) + 1000 * nx['kyotaku'] == 100000
    await b.close(); return errs
async def main():
    out = {}
    async with async_playwright() as p:
        errs0 = await fields(p, out)
        b, ctx, pg, errs = await open_app(p)
        await ctx.unroute(BASE + '/**'); await ctx.route(BASE + '/**', slow)
        await pg.click('button:has-text("新しい勉強会")'); await pg.fill('input[placeholder="例：押し引き"]', '保存'); await pg.click('button:has-text("作成")')
        await pg.click('.link-card'); await pg.click('button:has-text("新しい半荘")'); await pg.click('button:has-text("作って東一局を入力")')
        await pg.wait_for_url('**/rounds/*'); await pg.wait_for_function(READY); url = pg.url; row = db['study_rounds'][0]
        name = lambda: row['editor']['names'][0]
        async def type_name(v):
            if not await pg.evaluate(f'() => document.querySelector("{HOST}").shadowRoot.querySelector("details.setup").open'): await pg.click('details.setup summary')
            await pg.click('input[data-bind="names.0"]'); await pg.keyboard.press('Control+A'); await pg.keyboard.type(v)
        async def again():
            net.update(delay=0, fail=False); await pg.goto(url); await pg.wait_for_function(READY)
        shown = lambda: pg.evaluate(f'() => document.querySelector("{HOST}").__paifuEditor.state().names[0]')
        # 入力の途中のまま、ブラウザの「戻る」（iPhone の戻るスワイプと同じ）→ 保存が遅くても、すぐ開き直した画面に出る
        net['delay'] = 0.8; await type_name('戻る'); await pg.go_back(); await pg.wait_for_selector(HOST, state='detached'); await pg.go_forward(); await pg.wait_for_function(READY)
        out['browser_back'] = name() == '戻る' and await shown() == '戻る'
        # そのとき保存に失敗しても、開き直すと戻っている
        net.update(delay=0, fail=True); await type_name('圏外'); await pg.go_back(); await pg.wait_for_selector(HOST, state='detached'); await pg.wait_for_timeout(300); net['fail'] = False
        await pg.go_forward(); await pg.wait_for_function(READY); out['restored'] = await shown() == '圏外' and await until(lambda: name() == '圏外')
        # 保存に失敗したら「戻る」で移らない。直ったらもう一度押して移れる
        await again(); net['fail'] = True; await type_name('失敗'); await pg.click('.rb-back'); await pg.wait_for_selector('.flash:has-text("画面を移りませんでした")')
        out['stay_on_error'] = pg.url == url and await shown() == '失敗'
        net['fail'] = False; await pg.click('.rb-back'); await pg.wait_for_url('**/sessions/*'); out['leave_after_retry'] = name() == '失敗'
        # 保存に失敗したあと、何も触らなくても、電波が戻ったら保存し直す
        await again(); net['fail'] = True; await type_name('電波'); await pg.keyboard.press('Tab'); await pg.wait_for_selector('.pill.error')
        net['fail'] = False; await pg.evaluate("() => window.dispatchEvent(new Event('online'))"); out['retry_online'] = await until(lambda: name() == '電波', 4)
        # 電波の知らせが来なくても、時間をおいてやり直す
        net['fail'] = True; await type_name('時間'); await pg.keyboard.press('Tab'); await pg.wait_for_selector('.pill.error')
        net['fail'] = False; out['retry_later'] = await until(lambda: name() == '時間', 14)
        # 保存中に変えた分も残る
        await again(); net['delay'] = 1; await type_name('先'); await pg.click('.roundbar button:has-text("保存")'); await pg.wait_for_selector('.pill.saving')
        await type_name('後'); await pg.click('details.setup label >> nth=0', position={'x': 2, 'y': 2}); await pg.click('.rb-back'); await pg.wait_for_url('**/sessions/*'); out['edit_while_saving'] = name() == '後'
        # 天鳳形式にした局を直しても、自動保存で消えず、直した中身で組み直される
        await again(); await pg.select_option('[data-act=samplesel]', '3'); await pg.click('.roundbar button:has-text("保存")'); ok = await until(lambda: row['tenhou_json'])
        await type_name('直し'); await pg.keyboard.press('Tab'); out['json_kept'] = bool(ok and await until(lambda: name() == '直し') and row['tenhou_json'] and row['tenhou_json']['name'][0] == '直し')
        # 「次の局へ」を同じ瞬間に2回 → 1つだけ。前の局に戻って押し直すと、同じ局を開く
        net['delay'] = 0.3; await pg.evaluate("() => { const x = [...document.querySelectorAll('.roundbar button')].find((e) => e.innerText.includes('次の局へ')); x.click(); x.click(); }")
        await pg.wait_for_function('(u) => location.href !== u', arg=url); second = pg.url; await pg.wait_for_timeout(900); out['one_next'] = len(db['study_rounds']) == 2
        await again(); await pg.click('text=次の局へ'); await pg.wait_for_function('(u) => location.href !== u', arg=url); await pg.wait_for_selector('.flash:has-text("もう作ってある")')
        out['reopen_next'] = pg.url == second and len(db['study_rounds']) == 2
        await b.close()
    print(json.dumps({'ok': all(out.values()) and not errs and not errs0, **out, 'errors': errs0 + errs}, ensure_ascii=False))
asyncio.run(main())
