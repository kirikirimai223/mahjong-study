# 動きの3つ：局の入力の「全消去」は長押し／保存すると画面のふちが光る／AI解析の取り込みを段階カードで見せる
# SHOTS=ディレクトリ を付けると途中の画面を保存する
import asyncio, sys, os, json, gzip, urllib.parse
sys.path.insert(0, os.path.dirname(__file__))
from playwright.async_api import async_playwright
from mock_supabase import db, open_app
REPORT = json.loads(gzip.decompress(open('test/naga-report.json.gz', 'rb').read()))
RID = 'e3e4abcd1234567890abcdefv2_2'
URL = f'https://naga.dmv.nico/htmls/report_viewer.html?report_id={RID}&tw=0'
JSON = {'title': ['', ''], 'name': REPORT['player_info']['name'], 'rule': {'disp': '般南喰赤', 'aka': 1}, 'log': json.loads(REPORT['custom_haihu'][0])}
SHOTS = os.environ.get('SHOTS')
async def shot(pg, name):
    if SHOTS: await pg.screenshot(path=os.path.join(SHOTS, name + '.png'))
async def main():
    out = {}
    async with async_playwright() as p:
        b, ctx, pg, errs = await open_app(p)
        slow = {'ms': 0, 'fail': False}
        async def report(route):
            await asyncio.sleep(slow['ms'] / 1000)
            if slow['fail']: await route.fulfill(status=500, body='boom')
            else: await route.fulfill(json=REPORT)
        await ctx.route('**/api/naga-report**', report)
        await pg.click('button:has-text("新しい勉強会")'); await pg.fill('input[placeholder="例：押し引き"]', 't'); await pg.click('button:has-text("作成")')
        await pg.click('.link-card'); await pg.wait_for_selector('details.import[open] textarea')
        await pg.fill('details.import textarea', 'https://tenhou.net/6/#json=' + urllib.parse.quote(json.dumps(JSON, ensure_ascii=False)))
        await pg.click('details.import button:has-text("取り込む")'); await pg.wait_for_selector('.toast')
        sess_url = pg.url
        r = db['study_rounds'][0]

        # 1. 全消去は長押し
        await pg.goto(f'http://localhost:5173/rounds/{r["id"]}'); await pg.wait_for_selector('[data-act=clear]')
        undo_disabled = lambda: pg.eval_on_selector('[data-act=undo]', 'e => e.disabled')
        await pg.click('[data-act=clear]')
        await pg.wait_for_timeout(200)
        tap_hint = '長押し' in await pg.inner_text('#app')
        tap_kept = await undo_disabled()
        box = await pg.locator('[data-act=clear]').bounding_box()
        await pg.mouse.move(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
        await pg.mouse.down(); await pg.wait_for_timeout(600)
        mid_label = await pg.inner_text('[data-act=clear] .hold-label')
        mid_p = float(await pg.eval_on_selector('[data-act=clear]', "e => e.style.getPropertyValue('--p') || 0"))
        await shot(pg, 'hold-mid')
        await pg.mouse.up(); await pg.wait_for_timeout(500)
        back_label = await pg.inner_text('[data-act=clear] .hold-label')
        out['hold_abort'] = tap_hint and tap_kept and mid_label.startswith('あと') and 0.3 < mid_p < 0.7 and back_label == '全消去' and await undo_disabled()
        await pg.mouse.down(); await pg.wait_for_timeout(1500); await pg.mouse.up()
        await pg.wait_for_timeout(200)
        out['hold_clear'] = (not await undo_disabled()) and '全消去しました' in await pg.inner_text('#app')
        await shot(pg, 'hold-done')
        await pg.click('[data-act=undo]')

        # 2. 保存すると、ふちが光って消える
        await pg.click('.rb-acts button:has-text("保存")')
        await pg.wait_for_selector('.edge-glow.done', timeout=3000)
        await pg.wait_for_timeout(250); await shot(pg, 'glow-done')
        await pg.wait_for_selector('.edge-glow.off', state='attached', timeout=3000)
        out['glow'] = True

        # 3. AI解析の取り込み：段階カード
        await pg.goto(sess_url); await pg.wait_for_selector('.game')
        await pg.click('.game button:has-text("AI解析")')
        slow['ms'] = 1500
        await pg.fill('.naga-import input[type=url]', URL); await pg.click('.naga-import button:has-text("取り込む")')
        await pg.wait_for_selector('.deck-card.s0 .deck-dots.flow'); await pg.wait_for_timeout(500); await shot(pg, 'deck-load')
        await pg.wait_for_selector('.deck-strip.fin'); await pg.wait_for_timeout(450); await shot(pg, 'deck-done')
        strips = await pg.locator('.deck-strip').count()
        await pg.wait_for_selector('.toast:has-text("解析結果")')
        out['deck'] = strips == 4 and len(db['study_ai_reviews']) == 1
        # 失敗したときは、今の段階のカードが赤くなって理由が出る
        await pg.click('.game button:has-text("AI解析")')
        slow.update(ms=300, fail=True)
        await pg.fill('.naga-import input[type=url]', URL); await pg.click('.naga-import button:has-text("取り込む")')
        await pg.wait_for_selector('.deck-card.err'); await pg.wait_for_timeout(500); await shot(pg, 'deck-error')
        out['deck_error'] = await pg.locator('.deck-logs .bad').count() == 1 and await pg.locator('.naga-import button:has-text("やり直す")').count() == 1
        out['errors'] = errs
        await b.close()
    print(json.dumps({'ok': all(v is True for k, v in out.items() if k != 'errors') and not out['errors'], **out}, ensure_ascii=False))
asyncio.run(main())
