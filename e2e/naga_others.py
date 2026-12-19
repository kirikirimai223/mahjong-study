# 振り返りで、他家の聴牌率と放銃の危険度（NAGAの tenpai_*・danger_*）が出るか（聴牌率は表示：NAGA風の上の得点ボード）。推奨バーの数字の色と、どの局からでも開ける「結果」も見る
# （レポートは test/naga-report.json.gz、/api/naga-report は偽装。Bさん（南家）が立直した後のCさんの打牌を見る）
import asyncio, sys, os, json, gzip
sys.path.insert(0, os.path.dirname(__file__))
from playwright.async_api import async_playwright
from mock_supabase import db, open_app
REPORT = json.loads(gzip.decompress(open(os.path.join(os.path.dirname(__file__), '..', 'test', 'naga-report.json.gz'), 'rb').read()))
RID = 'e3e4abcd1234567890abcdefv2_2'
SHOTS = os.environ.get('SHOTS')
async def main():
    out = {}
    # 立直の後のCさん（西家・2）の最初の打牌が何打目か
    n = 0
    for e in REPORT['pred'][0][1:45]:
        m = e['info']['msg']
        if m['type'] == 'dahai' and m['actor'] == 2: n += 1
    async with async_playwright() as p:
        b, ctx, pg, errs = await open_app(p)
        async def api(route): await route.fulfill(json=REPORT)
        await ctx.route('**/api/naga-report**', api)
        await pg.click('button:has-text("新しい勉強会")'); await pg.fill('input[placeholder="例：押し引き"]', '他家'); await pg.click('button:has-text("作成")')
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
        await pg.goto(f"http://localhost:5173/rounds/{r['id']}/review?p=2-{n}"); await pg.wait_for_selector('.naga-risk')
        t = await pg.inner_text('.naga-risk')
        out['risk'] = '上家' in t and 'Bさん' in t and '100%' in t and await pg.locator('.naga-risk .risk-row').count() == 3
        hs = await pg.eval_on_selector_all('.naga-risk .risk-row', 'els => els.map(e => e.getBoundingClientRect().height)')
        out['one_line'] = max(hs) < 30
        # 表示：NAGA風では、聴牌率は上の得点ボードに出る（Bさんは上家・リーチ）
        out['hud_tp'] = await pg.locator('.nl-hud .nl-seat:has-text("Bさん"):has-text("100.0%") .nl-riichi').count() == 1
        out['bar_white'] = await pg.eval_on_selector('.rtable .r-bar em', 'e => getComputedStyle(e).color') == 'rgb(255, 255, 255)'
        # 局が1つでも「結果」が出て、押すと対局のまとめが開く
        await pg.click('.rv-rounds button.gs'); await pg.wait_for_url('**sum=1**')
        out['summary'] = True
        if SHOTS:
            await pg.goto(f"http://localhost:5173/rounds/{r['id']}/review?p=2-{n}"); await pg.wait_for_selector('.naga-risk')
            await pg.screenshot(path=f'{SHOTS}/review.png', full_page=True)
            await pg.locator('.rv-stage').screenshot(path=f'{SHOTS}/stage.png')
            await pg.click('.naga .to-calls:has-text("危険度")'); await pg.wait_for_timeout(600)
            await pg.locator('.naga').screenshot(path=f'{SHOTS}/risk.png')
        out['errs'] = errs
        await b.close()
    print(json.dumps(out, ensure_ascii=False))
asyncio.run(main())
