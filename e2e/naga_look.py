# 振り返りの「表示：NAGA風」：卓の上の得点ボード（局・4家・聴牌率）、手牌の上の推奨度と下の危険度の棒、
# 卓の真ん中の終局の見込みと期待順位、局面の切り替えの終局の見込みのグラフ、自動で送るボタン
# （レポートは test/naga-report.json.gz、/api/naga-report は偽装。Bさん（南家）の1打目はニシキと違う打牌）
import asyncio, sys, os, json, gzip
sys.path.insert(0, os.path.dirname(__file__))
from playwright.async_api import async_playwright
from mock_supabase import db, open_app
REPORT = json.loads(gzip.decompress(open(os.path.join(os.path.dirname(__file__), '..', 'test', 'naga-report.json.gz'), 'rb').read()))
RID = 'e3e4abcd1234567890abcdefv2_2'
SHOTS = os.environ.get('SHOTS')
async def main():
    out = {}
    async with async_playwright() as p:
        b, ctx, pg, errs = await open_app(p)
        async def api(route): await route.fulfill(json=REPORT)
        await ctx.route('**/api/naga-report**', api)
        await pg.click('button:has-text("新しい勉強会")'); await pg.fill('input[placeholder="例：押し引き"]', 'NAGA風'); await pg.click('button:has-text("作成")')
        await pg.click('.link-card'); await pg.click('button:has-text("新しい半荘")'); await pg.click('button:has-text("作って東一局を入力")')
        await pg.wait_for_url('**/rounds/*'); await pg.wait_for_selector('.round-page')
        r = db['study_rounds'][0]
        r.update({'kyoku': 1, 'honba': 1, 'label': '東2局1本場', 'tenhou_json': {'title': ['', ''], 'name': ['Aさん', 'Bさん', 'Cさん', 'Dさん'], 'rule': {'disp': '般南喰赤', 'aka': 1}, 'log': json.loads(REPORT['custom_haihu'][0])}})
        r['editor']['names'] = ['Aさん', 'Bさん', 'Cさん', 'Dさん']
        await pg.reload(); await pg.wait_for_selector('.round-page')
        await pg.click('.roundbar button:has-text("解析")')
        await pg.fill('.reviews input[type=url]', f'https://naga.dmv.nico/htmls/report_viewer.html?report_id={RID}&tw=0')
        await pg.click('.reviews button:has-text("追加")')
        await pg.wait_for_selector('.reviews p.small:has-text("取り込みました")')
        await pg.goto(f"http://localhost:5173/rounds/{r['id']}/review?p=1-0"); await pg.wait_for_selector('.nl-hud')
        out['label'] = await pg.locator('select[aria-label="評価の見せ方"] option[value=list]').inner_text() == '表示：NAGA風'
        # 得点ボード：局（残り枚数）と4家。手前は打牌したBさん、下家Cさん・対面Dさん・上家Aさん
        hud = await pg.inner_text('.nl-hud')
        out['hud'] = '東二局' in hud and '残' in hud and await pg.locator('.nl-hud .nl-seat').count() == 4
        out['hud_order'] = await pg.eval_on_selector_all('.nl-hud .nl-name', 'es => es.map(e => e.textContent)') == ['Bさん', 'Cさん', 'Dさん', 'Aさん']
        out['acting'] = await pg.locator('.nl-hud .nl-seat.me.acting:has-text("Bさん")').count() == 1
        # 手牌：推奨度の棒は牌の上、危険度の棒は牌の下（上家・対面・下家の3本）
        out['bars_up'] = await pg.locator('.rtable .r-hand.naga-look .r-bar.up').count() == 14
        out['danger'] = await pg.locator('.rtable .r-hand.naga-look .r-ht').first.locator('.r-danger i').count() == 3
        up = await pg.eval_on_selector('.rtable .r-hand.naga-look .r-ht', 'e => [e.querySelector(".r-bar").getBoundingClientRect().bottom, e.querySelector(".tile").getBoundingClientRect().top]')
        out['above'] = up[0] <= up[1] + 1
        # 推奨度の棒は手前の河と重ならない（河が2段になるところまで送って確かめる）
        clear = []
        for _ in range(40):
            if await pg.locator('.rtable .rel0 .r-hand.naga-look .r-bar.up').count():
                clear.append(await pg.eval_on_selector('.rtable .rel0', 'e => { const rv = e.querySelector(".r-river"); const bars = [...e.querySelectorAll(".r-bar.up")]; return [rv.querySelectorAll(".r-row").length, Math.min(...bars.map((b) => b.getBoundingClientRect().top)) >= rv.getBoundingClientRect().bottom - 1]; }'))
                if SHOTS and clear[-1][0] >= 2: await pg.locator('.rv-stage').screenshot(path=f'{SHOTS}/naga-band.png')
            nxt = pg.locator('button[aria-label="次の自分の判断"]')
            if not await nxt.count() or await nxt.is_disabled(): break
            await nxt.click(); await pg.wait_for_timeout(150)
        out["bars_clear"] = all(ok for _, ok in clear) and max(n for n, _ in clear) >= 2
        await pg.goto(f"http://localhost:5173/rounds/{r['id']}/review?p=1-0"); await pg.wait_for_selector('.nl-hud')
        # NAGAの一言は出さない（欄が大きすぎるので、なくした）
        out['no_bubble'] = await pg.locator('.nl-bubble').count() == 0
        # 得点ボードは卓の上で、局を開いたときヘッダーに隠れない
        out['hud_above'] = await pg.eval_on_selector('.rv-stage', 'e => e.querySelector(".nl-hud").getBoundingClientRect().bottom <= e.querySelector(".rtable").getBoundingClientRect().top + 1 && e.querySelector(".nl-hud").getBoundingClientRect().top >= document.querySelector(".top").getBoundingClientRect().bottom')
        # 見込み：卓の名前の下に、手前の家（Bさん）は和了・放銃、ほかの家は聴牌率を出す（下の大きな欄は出さない）。真ん中の局・本場は残る
        infos = await pg.eval_on_selector_all('.rtable .r-info', 'es => es.map(e => e.textContent)')
        cen = await pg.inner_text('.rtable .r-center')
        out['situation'] = any('和' in x and '放' in x and '横' in x and '流' in x for x in infos) and sum('聴' in x for x in infos) == 3 and '本場' in cen and await pg.locator('.nl-sit').count() == 0
        # 終局の見込みのグラフは、ふだんは閉じていて「グラフ」で開く
        closed = await pg.locator('.rv-graph').count() == 0
        await pg.click('.rv-rounds button.gt')
        out['graph'] = closed and await pg.locator('.rv-graph path').count() == 4
        # 自動で送る：再生で局面が進み、止めると止まる
        await pg.click('.rv-btns button.play'); await pg.wait_for_timeout(1300)
        p1 = pg.url
        await pg.click('.rv-btns button.play'); await pg.wait_for_timeout(1300)
        out['play'] = 'p=1-0' not in p1 and pg.url == p1
        if SHOTS:
            await pg.goto(f"http://localhost:5173/rounds/{r['id']}/review?p=1-0"); await pg.wait_for_selector('.nl-hud')
            await pg.locator('.rv-stage').screenshot(path=f'{SHOTS}/naga-look.png')
        # 得点ボード・卓（真ん中の局・本場も）・AIの評価・スライダーと操作ボタンが、ヘッダーの下の画面1枚に収まる。自分・手前・表示は下に置く
        await pg.goto(f"http://localhost:5173/rounds/{r['id']}/review?p=1-0"); await pg.wait_for_selector('.nl-hud'); await pg.wait_for_timeout(400)
        fit = await pg.evaluate("""() => { const st = document.querySelector('.rv-stage').getBoundingClientRect(), hd = document.querySelector('header.top').getBoundingClientRect();
          const q = (s) => document.querySelector(s); const order = ['.nl-hud', '.rtable', '.naga', '.rv-nav'].map((s) => q(s).getBoundingClientRect().top);
          return { top: Math.abs(st.top - hd.bottom) < 8, bottom: st.bottom <= innerHeight + 1, order: order.every((y, i) => i === 0 || y > order[i - 1]),
            slider: !!q('.rv-stage .rv-nav input[type=range]'), opts: !!q('.rv-opts-card select') && !q('.rv-nav .rv-opts') }; }""")
        if SHOTS: await pg.screenshot(path=f'{SHOTS}/naga-fit.png')
        out['one_screen'] = all(fit.values())
        if not out['one_screen']: out['one_screen_detail'] = fit
        # Miai風に切り替えると、得点ボードと棒の向きは元のまま
        await pg.select_option('select[aria-label="評価の見せ方"]', 'miai')
        out['miai_plain'] = await pg.locator('.nl-hud').count() == 0 and await pg.locator('.rtable .r-bar.up').count() == 0
        out['errs'] = errs
        await b.close()
    print(json.dumps(out, ensure_ascii=False))
asyncio.run(main())
