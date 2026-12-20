# 「戻す」と「やり直す」：打牌・立直・槓・ツモ和了を戻すと選んだツモ牌も戻る、やり直すと同じ局になる、写真で入れ替えた局も戻せる、上の道具が横にはみ出さない
import asyncio, json
from playwright.async_api import async_playwright
H = 'document.getElementById("host").__paifuEditor'
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 360, 'height': 780})
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e))); out = {}
        st = lambda: pg.evaluate(f'{H}.state()')
        data = lambda: pg.evaluate('window.api.getData()')
        acts = json.load(open('e2e/acts.json', encoding='utf-8'))
        async def start(haipai=None):
            d = acts['sample']; await pg.goto('http://localhost:5173/dev/editor.html'); await pg.wait_for_function('window.api')
            await pg.evaluate('''([setup, names, haipai]) => { const s = window.api.getData(); s.setup = setup; s.names = names; s.seats.forEach((x, i) => { x.haipai = haipai[i]; }); window.mount(s); }''', [d['setup'], d['names'], haipai or d['haipai']])
            seat = d['setup']['kyoku'] % 4; await pg.click(f'[data-act=pickseat][data-v="{seat}"]'); await pg.click(f'[data-act=pal][data-t="{d["acts"][0]["tile"]}"]'); return seat, d['acts'][0]['tile']
        async def back_and_forth(act):
            """act をしてから戻す・やり直すをして、（戻した後の ui、戻した局が同じか、やり直した局が同じか）"""
            d0 = await data(); await act(); d1 = await data(); await pg.click('[data-act=undo]'); ui = (await st())['ui']; d2 = await data()
            await pg.click('[data-act=redo]'); d3 = await data(); return ui, d0 == d2 and d1 != d0, d1 == d3
        cut = lambda: pg.dispatch_event('[data-act=cut][data-drawn="1"]', 'click')
        seat, tile = await start(); ui, same, again = await back_and_forth(cut)
        out['cut'] = ui['pendingDraw'] == {'seat': seat, 'tile': tile} and ui['seat'] == seat and same and again
        # 戻してすぐ、ツモを選び直さずに切れる
        await pg.click('[data-act=undo]'); await cut(); out['cut_again'] = len((await st())['seats'][seat]['river']) == 1
        out['redo_off_after_edit'] = await pg.is_disabled('[data-act=redo]')
        seat, tile = await start(); await pg.click('[data-act=riichinext]'); ui, same, again = await back_and_forth(cut)
        out['riichi'] = ui['riichiNext'] is True and ui['pendingDraw'] == {'seat': seat, 'tile': tile} and same and again
        seat, tile = await start(); ui, same, again = await back_and_forth(lambda: pg.click('[data-act=tsumoagari]'))
        out['tsumo'] = ui['pendingDraw'] == {'seat': seat, 'tile': tile} and ui['mode'] == 'river' and same and again
        # 暗槓：手牌の東3枚とツモの東
        haipai = [list(x) for x in acts['sample']['haipai']]; dealer = acts['sample']['setup']['kyoku'] % 4
        haipai = [[t for t in x if t != 41] for x in haipai]; spare = iter([11, 19, 21, 29, 31, 39, 42, 43, 44, 45, 46, 47] * 2)
        for x in haipai:
            while len(x) < 13: x.append(next(spare))
        haipai[dealer] = [41, 41, 41] + [12, 13, 14, 22, 23, 24, 32, 33, 34, 18]
        await start(haipai); await pg.click('[data-act=canceldraw]'); await pg.click('[data-act=pal][data-t="41"]')
        async def kan(): await pg.click('[data-act=kan]')
        await pg.click('[data-act=mode][data-v="meld"]')
        for k in await pg.eval_on_selector_all(f'#table [data-act=mpick][data-seat="{dealer}"][data-t="41"]', 'es => es.map((e) => e.dataset.key)'):
            await pg.dispatch_event(f'[data-act=mpick][data-seat="{dealer}"][data-key="{k}"]', 'click')
        ui, same, again = await back_and_forth(kan); out['kan'] = ui['pendingDraw'] == {'seat': dealer, 'tile': 41} and same and again
        # 丸ごと入れ替えても戻せる
        d0 = await data(); await pg.evaluate("() => { const d = window.api.getData(); d.names[0] = '写真'; d.seats.forEach((s) => { s.haipai = []; s.melds = []; }); window.api.setData(d); }")
        await pg.click('[data-act=undo]'); out['replace'] = await data() == d0
        # 卓が回っている間は角がはみ出すので、止まるまで待って測る
        wide = '''() => { const r = document.getElementById('host').shadowRoot;
          const bad = [...r.querySelectorAll('.head button, .head summary, #pad button:not(.pt), .tools > *')].filter((e) => { const b = e.getBoundingClientRect(); return b.left < 0 || b.right > innerWidth || b.height >= 40; }).map((e) => e.dataset.act ?? e.tagName);
          return document.documentElement.scrollWidth > innerWidth ? [...bad, `page ${document.documentElement.scrollWidth}`] : bad; }'''
        for _ in range(60):
            over = await pg.evaluate(wide)
            if not over: break
            await pg.wait_for_timeout(50)
        out['no_overflow'] = not over
        if over: print('はみ出し', over)
        await b.close()
    print(json.dumps({'ok': all(out.values()) and not errs, **out, 'errors': errs}, ensure_ascii=False))
asyncio.run(main())
