# 河の入力の、壊れやすい場面：立直の指定が別の家に付かない、親から始まる、開き直しても続きの家から、副露の取り消しのあとの手番、指ではじく、副露のときに卓が見える
import asyncio, json
from playwright.async_api import async_playwright
H = 'document.getElementById("host").__paifuEditor'
SR = "document.getElementById('host').shadowRoot"
HAND = [12, 13, 15, 16, 24, 25, 27, 28, 33, 34, 35, 45, 45]
async def main():
    out = {}
    async with async_playwright() as p:
        b = await p.chromium.launch(); ctx = await b.new_context(viewport={'width': 390, 'height': 600}, has_touch=True, is_mobile=True)
        pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e))); cdp = await ctx.new_cdp_session(pg)
        st = lambda: pg.evaluate(f'JSON.parse(JSON.stringify({H}.state()))')
        pal = lambda t: pg.tap(f'#pad [data-act=pal][data-t="{t}"]')
        async def start(js='', kyoku=0):
            await pg.goto('http://localhost:5173/dev/editor.html'); await pg.wait_for_function('window.api')
            await pg.evaluate(f'() => {{ const d = window.api.getData(); d.setup.kyoku = {kyoku}; d.seats[0].haipai = {HAND}; {js}; window.mount(d); }}')
        riichi = lambda s: [i for i, x in enumerate(s['seats']) if any(r.get('riichi') for r in x['river'])]
        river = lambda s: [[r['tile'] for r in x['river']] for x in s['seats']]
        four = 'd.seats[0].river = [{ tile: 41 }]; d.seats[1].river = [{ tile: 19 }]; d.seats[2].river = [{ tile: 47 }]; d.seats[3].river = [{ tile: 14 }]'
        # 1. 東二局は、手牌（東家ではない自分）を入れたあとも親の番から始まる
        await start(kyoku=1); await pg.tap('[data-act=mode][data-v=hand]'); await pg.tap('#pad .modes [data-act=mode][data-v=river]'); out['dealer_first'] = (await st())['ui']['seat'] == 1
        # 2. 途中まで入れた局を開き直すと、次の家から続けられる
        await start('d.seats[0].river = [{ tile: 41 }]; d.seats[1].river = [{ tile: 19 }]'); out['resume_seat'] = (await st())['ui']['seat'] == 2
        # 3. 立直を押したあとで、ほかの家に移ったり鳴いたりしても、別の家に立直が付かない
        await start(); await pg.tap('[data-act=pickseat][data-v="1"]'); await pg.tap('[data-act=riichinext]'); await pg.tap('[data-act=pickseat][data-v="2"]'); await pal(19); out['riichi_other_seat'] = riichi(await st()) == []
        await start('d.seats[0].river = [{ tile: 41 }]; d.seats[1].river = [{ tile: 19 }]; d.seats[2].river = [{ tile: 47 }]'); await pg.tap('[data-act=pickseat][data-v="3"]'); await pal(45)
        await pg.tap('#pad .prw [data-act=quickcall]'); await pg.tap('[data-act=quickcancel]'); await pal(11); await pg.tap('[data-act=riichinext]'); await pg.tap('[data-act=canceldraw]')
        await start(four.replace('{ tile: 14 }', '')); await pg.tap('[data-act=pickseat][data-v="3"]'); await pal(45)
        await pg.tap('#pad .prw [data-act=quickcall]:has-text("ポン")'); await pg.tap('#pad .bighand [data-t="12"] >> nth=0'); await pal(21); s = await st(); out['riichi_after_call'] = riichi(s) == [] and s['ui']['seat'] == 2
        # 4. 鳴かれた牌を選んで副露を取り消すと、元の手番に戻る（次に押した牌が違う家に入らない）
        await pg.dispatch_event('#table [data-act=river][data-seat="3"][data-idx="0"]', 'click'); await pg.tap('[data-act=unmeld]'); s = await st(); shown = await pg.inner_text('#pad .prw:nth-of-type(2) .tx b')
        out['after_unmeld'] = s['ui']['seat'] == 2 and s['seats'][2]['river'][-1]['tile'] == 47 and shown.startswith(s['names'][2])
        # 5. 指ではじく（本物のタッチ）：上＝ツモ切り。画面は動かない。すぐ次を押しても効く
        await start(four); await pg.tap('[data-act=pickseat][data-v="1"]'); await pg.wait_for_timeout(400)
        y0 = await pg.evaluate('scrollY'); bx = await pg.locator('#pad [data-act=pal][data-t="39"]').bounding_box(); x = bx['x'] + 12; y = bx['y'] + 30
        await cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x, 'y': y}]})
        for k in range(1, 5): await cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x, 'y': y - 11 * k}]})
        await cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []}); await pal(46); s = await st()
        out['touch_flick'] = s['seats'][1]['river'][-1].get('tsumogiri') is True and s['seats'][1]['river'][-1]['tile'] == 39 and river(s)[2][-1] == 46 and s['ui']['seat'] == 3
        # 6. 副露の入力では、低い画面でも相手の河が見えて押せる
        await start(four); await pg.tap('#pad .modes [data-act=mode][data-v=meld]'); await pg.evaluate(f"() => {SR}.querySelector('.table-wrap').scrollIntoView()"); await pg.wait_for_timeout(300)
        out['meld_table_visible'] = await pg.evaluate(f"() => {{ const top = {SR}.querySelector('#pad').getBoundingClientRect().top; return [1, 2, 3].every((s) => {SR}.querySelector(`.river-zone [data-seat=\"${{s}}\"]`).getBoundingClientRect().bottom <= top); }}")
        # 7. 「次の家へ進む」を切ると、同じ家に続けて置ける
        await start(); await pg.tap('[data-act=autoadv]'); await pg.tap('[data-act=pickseat][data-v="1"]'); await pal(41); await pal(42); s = await st(); out['stay'] = river(s)[1] == [41, 42] and s['ui']['seat'] == 1
        # 8. 手牌のない家もツモを入れる：ツモ牌、捨て牌の順
        await start(four); await pg.tap('[data-act=otherdraw]'); await pg.tap('[data-act=pickseat][data-v="1"]'); await pal(22); await pal(23); s = await st(); out['other_draw'] = s['seats'][1]['river'][-1].get('draw') == 22 and river(s)[1][-1] == 23 and s['ui']['seat'] == 2
        await b.close()
    print(json.dumps({'ok': all(out.values()) and not errs, **out, 'errors': errs}, ensure_ascii=False))
asyncio.run(main())
