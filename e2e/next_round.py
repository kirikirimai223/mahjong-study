# 局の最後で ▶ を押すと次の局へ、局の最初で ◀ を押すと前の局の最後へ。中央の名前・点数が重ならない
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
        await pg.click('button:has-text("新しい勉強会")'); await pg.fill('input[placeholder="例：押し引き"]', '次局テスト'); await pg.click('button:has-text("作成")')
        await pg.click('.link-card'); await pg.wait_for_selector('details.import[open] textarea')
        await pg.fill('details.import textarea', 'https://riichi.miai.moe/r/85ad1412bfe0184d36b3')
        await pg.click('details.import button:has-text("取り込む")'); await pg.wait_for_selector('.toast:has-text("取り込みました")')
        rs = sorted(db['study_rounds'], key=lambda x: (x['kyoku'], x['honba']))
        for r in db['study_rounds']:
            r['editor']['names'] = ['ダーウィンの海', '◯NAGA11', '◯NAGA14', 'とても長い名前のプレイヤー']
        await pg.goto(f'http://localhost:5173/rounds/{rs[1]["id"]}/review?p=end'); await pg.wait_for_selector('.rtable')
        await pg.select_option('.rv-opts select >> nth=0', '1'); await pg.wait_for_timeout(200)
        await pg.goto(f'http://localhost:5173/rounds/{rs[1]["id"]}/review?p=end'); await pg.wait_for_selector('.rtable')
        await pg.wait_for_timeout(300)
        await pg.locator('.rtable').screenshot(path='/tmp/end.png')
        # ラベル同士が重ならない
        boxes = await pg.eval_on_selector_all('.rtable .r-label', 'els => els.map(e => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; })')
        def hit(a, c): return a[0] < c[2] and c[0] < a[2] and a[1] < c[3] and c[1] < a[3]
        out['no_overlap'] = not any(hit(boxes[i], boxes[j]) for i in range(4) for j in range(i + 1, 4))
        out['next_label'] = await pg.inner_text('button[aria-label="次の局"]')
        await pg.click('button[aria-label="次の局"]'); await pg.wait_for_timeout(500)
        out['moved'] = f'/rounds/{rs[2]["id"]}/review' in pg.url
        out['title'] = await pg.inner_text('h2')
        out['first_shown'] = await pg.inner_text('.rv-title b')
        out['prev_label'] = await pg.inner_text('button[aria-label="前の局"]')
        await pg.click('button[aria-label="前の局"]'); await pg.wait_for_timeout(500)
        out['back_end'] = f'/rounds/{rs[1]["id"]}/review' in pg.url and await pg.locator('button[aria-label="次の局"]').count() == 1
        out['errors'] = errs
        await b.close()
    print(json.dumps({'ok': out['no_overlap'] and out['moved'] and out['back_end'] and not out['errors'], **out}, ensure_ascii=False))
asyncio.run(main())
