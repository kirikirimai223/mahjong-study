# jandemy の中で pxr を動かす（試作）：半荘の「AI解析を取り込む」から pxr に解析させて局に付け、振り返りに出るまで
# モデルが public/pxr/models/pxr-7m-v1.1-fp16.bin に要る（リポジトリには入れていない。作り方は scripts/pxr/README.md）
import asyncio, sys, os, json, gzip
sys.path.insert(0, os.path.dirname(__file__))
from playwright.async_api import async_playwright
from mock_supabase import db, open_app
RES = json.loads(gzip.decompress(open('test/miai-full-review.json.gz', 'rb').read()))
GID = RES['id']
SHOTS = os.environ.get('SHOTS')
OVER = '() => document.documentElement.scrollWidth - document.documentElement.clientWidth'
async def main():
    out = {}
    async with async_playwright() as p:
        b, ctx, pg, errs = await open_app(p)
        await ctx.route('**/api/miai**', lambda route: route.fulfill(json=RES))
        await pg.click('button:has-text("新しい勉強会")'); await pg.fill('input[placeholder="例：押し引き"]', 'pxrを動かす'); await pg.click('button:has-text("作成")')
        await pg.click('.link-card'); await pg.wait_for_selector('details.import[open] textarea')
        await pg.fill('details.import textarea', f'https://riichi.miai.moe/r/{GID}')
        await pg.click('details.import button:has-text("取り込む")')
        await pg.wait_for_selector('.toast:has-text("取り込みました")')
        await pg.click('button:has-text("AI解析（NAGA・極雀・Miai・epsilon）を取り込む")')
        await pg.click('details.pxr-local summary')
        await pg.select_option('.pxr-run select[aria-label="解析する人"]', label='kirigiri')
        out['credit'] = 'pxr-mahjong by Shintaro Minami' in await pg.inner_text('.pxr-run')
        for w in (360, 390):
            await pg.set_viewport_size({'width': w, 'height': 844}); out[f'over_{w}'] = await pg.evaluate(OVER)
        if SHOTS: await pg.locator('.naga-import').screenshot(path=f'{SHOTS}/pxr-pick.png')
        await pg.click('.pxr-run button:has-text("pxr で解析する")')
        t = await pg.wait_for_selector('.toast:has-text("の解析（kirigiri）を付けました"), .pxr-run .error', timeout=180000)
        out['toast'] = await t.inner_text()
        rows = [x for x in db['study_ai_reviews'] if x['naga'] and x['naga']['types'] == ['pxr・jandemy']]
        out['attached'] = len(rows) == len(db['study_rounds']) and len({x['round_id'] for x in rows}) == len(rows)
        ds = [d for x in rows for d in x['naga']['kyoku']['decisions']]
        out['decisions'] = len(ds)
        out['others'] = bool(ds) and all(len(d['others']) == 3 for d in ds)
        # 2回目は保存したモデルを使う（通信しない）
        gets = []; pg.on('request', lambda r: gets.append(r.url) if '/pxr/models/' in r.url else None)
        # 振り返りに出る
        r0 = next(x for x in db['study_rounds'] if x['kyoku'] == 0 and x['honba'] == 0)
        await pg.goto(f'http://localhost:5173/rounds/{r0["id"]}/review?p=1-8'); await pg.wait_for_selector('.naga')
        text = await pg.inner_text('main.review')
        out['listed'] = 'pxrⓙ' in text
        sel = pg.locator('select[aria-label="基準のタイプ"]')
        if await sel.count():
            v = await sel.locator('option').evaluate_all('(os) => os.find((o) => o.textContent.includes("pxr"))?.value')
            if v: await sel.select_option(v)
        for w in (360, 390):
            await pg.set_viewport_size({'width': w, 'height': 844}); out[f'review_over_{w}'] = await pg.evaluate(OVER)
            if SHOTS: await pg.screenshot(path=f'{SHOTS}/pxr-review-{w}.png', full_page=True)
        out['review_text'] = (await pg.inner_text('main.review'))[:900]
        await pg.go_back()
        await pg.click('button:has-text("AI解析（NAGA・極雀・Miai・epsilon）を取り込む")'); await pg.click('details.pxr-local summary')
        await pg.select_option('.pxr-run select[aria-label="解析する人"]', label='kirigiri')
        await pg.click('.pxr-run button:has-text("pxr で解析する")')
        await pg.wait_for_selector('.toast:has-text("の解析（kirigiri）を付けました")', timeout=180000)
        out['cached'] = not gets
        out['rows_after_2nd'] = len([x for x in db['study_ai_reviews'] if x['naga'] and x['naga']['types'] == ['pxr・jandemy']]) == len(rows)
        out['errors'] = errs
    print(json.dumps(out, ensure_ascii=False, indent=1))
    over = [v for k, v in out.items() if 'over_' in k]
    ok = all(out[k] for k in ('credit', 'attached', 'decisions', 'others', 'listed', 'cached', 'rows_after_2nd')) and not any(v > 0 for v in over) and not errs
    print('OK' if ok else 'NG')
    sys.exit(0 if ok else 1)
asyncio.run(main())
