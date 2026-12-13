# 対局のまとめ（半荘の結果発表）：最後の局の「次局」（結果）から開き、類似度・4人の比較・グラフ・指摘を復習するが動くか
# （レポートは test/naga-eval-report.json.gz の東3局、/api/naga-report は偽装。牌譜はその局の天鳳の牌譜で、名前は伏せてある）
import asyncio, sys, os, json, gzip
sys.path.insert(0, os.path.dirname(__file__))
from playwright.async_api import async_playwright
from mock_supabase import db, open_app
REPORT = json.loads(gzip.decompress(open(os.path.join(os.path.dirname(__file__), '..', 'test', 'naga-eval-report.json.gz'), 'rb').read()))
RID = 'b8474075945090000000000000000000v2_2'
LOG = [[[2,0,0],[22200,17600,42500,17700],[39],[],[11,12,13,14,18,18,52,28,35,53,42,42,46],[26,15,16,14,43,22,"1818p18",24],[46,28,42,42,60,11,22],[12,13,17,17,18,22,23,25,37,43,43,43,44],[24,47,45,34,46,15,41],[44,60,60,37,60,18,22],[51,16,19,26,27,34,36,41,41,42,44,45,47],[22,13,24,22,17,38,29],[42,44,19,13,24,45,22],[12,14,19,19,26,28,31,32,32,33,37,44,45],[27,18,36,37,35,36,31],[44,45,18,32,"r37",60,60],["和了",[5000,-1000,-2000,-1000],[0,0,0,"30符3飜1000-2000点","断幺九(1飜)","赤ドラ(2飜)"]]]]
NAMES = ['Aさん', 'Bさん', 'Cさん', 'Dさん']
async def main():
    out = {}
    async with async_playwright() as p:
        b, ctx, pg, errs = await open_app(p)
        async def api(route): await route.fulfill(json=REPORT)
        await ctx.route('**/api/naga-report**', api)
        await pg.click('button:has-text("新しい勉強会")'); await pg.fill('input[placeholder="例：押し引き"]', 'まとめ'); await pg.click('button:has-text("作成")')
        await pg.click('.link-card'); await pg.click('button:has-text("新しい半荘")'); await pg.click('button:has-text("作って東一局を入力")')
        await pg.wait_for_url('**/rounds/*'); await pg.wait_for_selector('.round-page')
        r = db['study_rounds'][0]
        r.update({'kyoku': 2, 'honba': 0, 'label': '東3局', 'tenhou_json': {'title': ['', ''], 'name': NAMES, 'rule': {'disp': '般南喰赤', 'aka': 1}, 'log': LOG}})
        r['editor']['names'] = NAMES
        await pg.reload(); await pg.wait_for_selector('.round-page')
        await pg.click('.roundbar button:has-text("解析")')
        await pg.fill('.reviews input[type=url]', f'https://naga.dmv.nico/htmls/report_viewer_v2.html?report_id={RID}&tw=3')
        await pg.click('.reviews button:has-text("追加")')
        await pg.wait_for_selector('.reviews p.small:has-text("取り込みました")')
        row = db['study_ai_reviews'][0]
        rid = r['id']
        await pg.goto(f'http://localhost:5173/rounds/{rid}/review?p=end'); await pg.wait_for_selector('.naga')
        last = pg.locator('.rv-btns button').last
        out['next_is_result'] = '結果' in await last.inner_text() and await last.is_enabled()
        out['end_button'] = await pg.locator('button.gs-open').count() == 1
        await last.click(); await pg.wait_for_selector('.gs-overlay .gs-card')
        out['url'] = 'sum=1' in pg.url
        await pg.click('.gs-tabs.ai button:has-text("ウロボロス")')
        await pg.click('.gs-tabs.seat button:has-text("Dさん")'); await pg.wait_for_timeout(300)
        card = await pg.inner_text('.gs-card')
        out['card'] = '58.0' in card and '40.0%' in card and '12.5%' in card and '和了' in card and '立直' in card
        await pg.screenshot(path='/tmp/gs_card.png')
        await pg.evaluate("() => document.querySelector('.gs-overlay').scrollTo(0, 9999)"); await pg.wait_for_timeout(200)
        await pg.screenshot(path='/tmp/gs_chart.png')
        await pg.click('.gs-tabs.chart button:has-text("タイプ別")'); await pg.wait_for_timeout(200)
        out['bars'] = await pg.locator('.gs-bar:not(.axis)').count() == 3
        await pg.evaluate("() => document.querySelector('.gs-overlay').scrollTo(0, 9999)"); await pg.wait_for_timeout(200)
        await pg.screenshot(path='/tmp/gs_bars.png')
        await pg.click('.gs-tabs.seat button:has-text("4人の比較")'); await pg.wait_for_timeout(200)
        out['compare'] = await pg.locator('.gs-compare tbody tr').count() == 4
        await pg.evaluate("() => document.querySelector('.gs-overlay').scrollTo(0, 0)"); await pg.wait_for_timeout(200)
        await pg.screenshot(path='/tmp/gs_compare.png')
        await pg.click('.gs-tabs.seat button:has-text("Dさん")')
        await pg.click('.gs-acts button:has-text("指摘を復習する")'); await pg.wait_for_timeout(500)
        out['review'] = await pg.locator('.gs-overlay').count() == 0 and 'p=3-' in pg.url and 'Dさん' in await pg.inner_text('.rv-title')
        await pg.click('button.link:has-text("対局のまとめ")'); await pg.wait_for_selector('.gs-overlay')
        await pg.click('.gs-acts button:has-text("閉じる")'); await pg.wait_for_timeout(200)
        out['close'] = await pg.locator('.gs-overlay').count() == 0
        out['errors'] = errs
        await b.close()
    print(json.dumps({'ok': all(v is True for k, v in out.items() if k != 'errors') and not out['errors'], **out}, ensure_ascii=False))
asyncio.run(main())
