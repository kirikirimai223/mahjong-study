# 評価・卓・切り替えが1画面（390×844）に収まり、局面を切り替えてもボタンの位置が動かない
import asyncio, sys, os, json, gzip
sys.path.insert(0, os.path.dirname(__file__))
from playwright.async_api import async_playwright
from mock_supabase import db, open_app
RES = json.loads(gzip.decompress(open('test/miai-review.json.gz', 'rb').read()))
async def main():
    out = {}
    async with async_playwright() as p:
        b, ctx, pg, errs = await open_app(p)
        await ctx.route('**/api/miai**', lambda route: route.fulfill(json=RES))
        await pg.click('button:has-text("新しい勉強会")'); await pg.fill('input[placeholder="例：押し引き"]', 'x'); await pg.click('button:has-text("作成")')
        await pg.click('.link-card'); await pg.wait_for_selector('details.import[open] textarea')
        await pg.fill('details.import textarea', 'https://riichi.miai.moe/r/85ad1412bfe0184d36b3')
        await pg.click('details.import button:has-text("取り込む")'); await pg.wait_for_selector('.toast:has-text("取り込みました")')
        # 5つのAI（NAGA3タイプ＋Miai＋極雀）を並べたときと同じ数にする
        import copy
        for r in list(db['study_ai_reviews']):
            for n, ts in enumerate([['ニシキ', 'アナンタ', 'ウロボロス'], ['RIGEL 1.3']]):
                c = copy.deepcopy(r); c['id'] = f"{r['id']}-{n}"; c['naga']['reportId'] += f'-{n}'; c['naga']['types'] = ts
                k = c['naga']['kyoku']
                for d in k['decisions']:
                    for f in ('pred', 'realP', 'top', 'riichi', 'dist'): d[f] = d[f] * len(ts)
                    if d.get('kan'): d['kan'] = d['kan'] * len(ts)
                for cc in k.get('calls', []): cc['opts'] = cc['opts'] * len(ts)
                db['study_ai_reviews'].append(c)
        rs = sorted(db['study_rounds'], key=lambda x: (x['kyoku'], x['honba']))
        await pg.goto(f'http://localhost:5173/rounds/{rs[0]["id"]}/review'); await pg.wait_for_selector('.rv-stage')
        await pg.wait_for_timeout(300)
        tops = set(); fits = True; shots = 0
        for k in range(80):
            box = await pg.eval_on_selector('.rv-btns', 'e => { const r = e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom)]; }')
            st = await pg.eval_on_selector('.rv-stage', 'e => { const r = e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom)]; }')
            tops.add(box[0]); fits = fits and st[1] <= 830 and st[0] >= 0
            if k in (0, 13) or (await pg.locator('.naga-sub').count() and shots < 1):
                await pg.screenshot(path=f'/tmp/fit{k}.png'); shots += 1
            nxt = pg.locator('button[aria-label="次"]')
            if await nxt.is_disabled(): break
            await nxt.click(); await pg.wait_for_timeout(60)
        out['button_tops'] = sorted(tops); out['stable'] = len(tops) == 1; out['fits'] = fits
        out['errors'] = errs
        await b.close()
    print(json.dumps({'ok': out['stable'] and out['fits'] and not out['errors'], **out}, ensure_ascii=False))
asyncio.run(main())
