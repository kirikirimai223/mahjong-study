# NAGAの損失の見積もり（2026年12月の更新）が入ったレポートを取り込み、振り返りに予測損失と損失悪手が出るか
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
        await pg.click('button:has-text("新しい勉強会")'); await pg.fill('input[placeholder="例：押し引き"]', '損失悪手'); await pg.click('button:has-text("作成")')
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
        out['import'] = row['naga']['kyoku']['lossUnit'] == ['段位pt', '段位pt', 'pt（+90/+10/-30/-70）']
        # 振り返り：Dさん（北家）の立直宣言の7索。ウロボロスだけ損失悪手
        rid = r['id']
        await pg.goto(f'http://localhost:5173/rounds/{rid}/review?p=3-4'); await pg.wait_for_selector('.naga')
        t = await pg.inner_text('.naga .naga-rows')
        out['panel'] = '悪手' in t and '−2.7' in t and '−2.1' in t and await pg.locator('.naga .mark.bad').count() == 1
        hs = await pg.eval_on_selector_all('.naga .naga-rows .naga-row', 'els => els.map(e => e.getBoundingClientRect().height)')
        out['one_line_bad'] = len(hs) == 3 and max(hs) < 30
        await pg.select_option('.naga select', '2'); await pg.wait_for_timeout(100)
        out['mark_red'] = await pg.locator('.rv-marks .mk[style*="225, 29, 72"]').count() >= 1
        st = await pg.inner_text('.ai-stats')
        out['stats'] = '平均予測損失' in st and '段位pt' in st
        await pg.evaluate("() => document.querySelector('.naga').scrollIntoView()"); await pg.wait_for_timeout(100)
        await pg.screenshot(path='/tmp/naga_loss.png', full_page=False)
        await pg.locator('.ai-stats').screenshot(path='/tmp/naga_loss_stats.png')
        # 狭い画面でも、タイプごとの行が折り返さない（最初の打牌：候補が3つ並ぶ局面）
        await pg.goto(f'http://localhost:5173/rounds/{rid}/review?p=2-0'); await pg.wait_for_selector('.naga .naga-row')
        hs = await pg.eval_on_selector_all('.naga .naga-rows .naga-row', 'els => els.map(e => e.getBoundingClientRect().height)')
        out['one_line'] = len(hs) == 3 and max(hs) < 30
        await pg.evaluate("() => document.querySelector('.naga').scrollIntoView()"); await pg.wait_for_timeout(100)
        await pg.screenshot(path='/tmp/naga_loss_first.png')
        # AIの並び替え：ウロボロスを一番上へ。並びは保存され、読み直しても残る
        await pg.click('.naga .sort-btn')
        # 3行目をつかんで一番上まで動かす（途中ではほかの行がよける）
        await pg.locator('.ai-order li:nth-child(3)').scroll_into_view_if_needed(); await pg.wait_for_timeout(100)
        box = await pg.locator('.ai-order li:nth-child(3) .nm').bounding_box()
        top = await pg.locator('.ai-order li:nth-child(1)').bounding_box()
        x, y = box['x'] + 10, box['y'] + box['height'] / 2
        await pg.mouse.move(x, y); await pg.mouse.down()
        await pg.mouse.move(x, top['y'] + 2, steps=8); await pg.wait_for_timeout(200)
        await pg.screenshot(path='/tmp/naga_sort_drag.png')
        await pg.mouse.up(); await pg.wait_for_timeout(100)
        out['drag'] = await pg.inner_text('.ai-order li:nth-child(1) .nm') == 'ウロボロス'
        # 矢印でも1つずつ動かせる（下げて、また上げる）
        await pg.click('.ai-order li:nth-child(1) button[aria-label$="を下へ"]')
        out['arrow'] = await pg.inner_text('.ai-order li:nth-child(2) .nm') == 'ウロボロス'
        await pg.click('.ai-order li:nth-child(2) button[aria-label$="を上へ"]')
        await pg.screenshot(path='/tmp/naga_sort.png')
        await pg.click('.naga .sort-btn')
        first = await pg.inner_text('.naga .naga-rows .naga-row:first-child .nm')
        await pg.reload(); await pg.wait_for_selector('.naga .naga-row')
        first2 = await pg.inner_text('.naga .naga-rows .naga-row:first-child .nm')
        st_first = await pg.inner_text('.ai-stats tbody tr:first-child th')
        out['sort'] = first == 'ウロボロス' and first2 == 'ウロボロス' and st_first == 'ウロボロス'
        # 河：立直宣言牌（横向き）がある段も6枚ずつ並ぶ
        await pg.goto(f'http://localhost:5173/rounds/{rid}/review?p=end'); await pg.wait_for_selector('.r-river .tile.yoko')
        rows = await pg.eval_on_selector_all('.r-river .r-row', '''els => els.map(e => { const ts = [...e.querySelectorAll('.tile')]; return { n: ts.length, yoko: ts.some(t => t.classList.contains('yoko')), top: new Set(ts.map(t => Math.round(t.getBoundingClientRect().bottom))).size } })''')
        yr = [r for r in rows if r['yoko']]
        out['river'] = len(yr) == 1 and yr[0]['n'] == 6 and all(r['n'] <= 6 for r in rows)
        await pg.locator('.rtable').screenshot(path='/tmp/river.png')
        # 鳴きの判断：Aさんを自分にして、Cさんの南（Aさんがポンできる）の局面。切った牌は河に置いた後で描く
        await pg.goto(f'http://localhost:5173/rounds/{rid}/review?p=2-0'); await pg.wait_for_selector('.rtable')
        await pg.select_option('.rv-opts select >> nth=0', '0'); await pg.wait_for_timeout(200)
        title = await pg.inner_text('.rv-title')
        cut_hand = await pg.locator('.rtable .r-hand .tile.cut').count()
        jc = await pg.locator('.rtable .r-river .tile.just-cut').count()
        await pg.select_option('.rv-opts select >> nth=0', 'all'); await pg.wait_for_timeout(200)
        out['call_view'] = '鳴き判断' in title and cut_hand == 0 and jc == 1 and await pg.locator('.rtable .r-river .tile.just-cut').count() == 0 and await pg.locator('.rtable .r-hand .tile.cut').count() == 1
        await pg.select_option('.rv-opts select >> nth=0', '0'); await pg.wait_for_timeout(200)
        await pg.locator('.rtable').screenshot(path='/tmp/call_view.png')
        out['errors'] = errs
        await b.close()
    print(json.dumps({'ok': all(v is True for k, v in out.items() if k != 'errors') and not out['errors'], **out}, ensure_ascii=False))
asyncio.run(main())
