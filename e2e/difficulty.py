# 2つのAI（Miai＋極雀の形）にかけた局で、振り返りの見出しの下に局の難しさ（★と勝負所）が出るか。1つのAIだけの局では出ないか
import asyncio, sys, os, json, gzip, copy
sys.path.insert(0, os.path.dirname(__file__))
from playwright.async_api import async_playwright
from mock_supabase import db, open_app
RES = json.loads(gzip.decompress(open('test/miai-review.json.gz', 'rb').read()))
GID = '85ad1412bfe0184d36b3'
async def main():
    out = {}
    async with async_playwright() as p:
        b, ctx, pg, errs = await open_app(p)
        await ctx.route('**/api/miai**', lambda route: route.fulfill(json=RES))
        await pg.click('button:has-text("新しい勉強会")'); await pg.fill('input[placeholder="例：押し引き"]', '難しさ'); await pg.click('button:has-text("作成")')
        await pg.click('.link-card'); await pg.wait_for_selector('details.import[open] textarea')
        await pg.fill('details.import textarea', f'https://riichi.miai.moe/r/{GID}?at=65')
        await pg.click('details.import button:has-text("取り込む")')
        await pg.wait_for_selector('.toast:has-text("取り込みました")')
        rounds = sorted(db['study_rounds'], key=lambda x: (x['kyoku'], x['honba']))
        one, two = rounds[1], rounds[0]
        # 1局目だけ、別のAI（極雀の形）の解析を足す。打牌3回に1回、1番手を変える
        src = next(r for r in db['study_ai_reviews'] if r['round_id'] == two['id'])
        n = copy.deepcopy(src['naga']); n['reportId'] = 'gokujan:test'; n['types'] = ['Mortal']
        for i, d in enumerate(n['kyoku']['decisions']):
            if i % 3 == 0 and d['pred'][0]:
                d['pred'] = ['1m' if d['pred'][0] != '1m' else '9m']
        db['study_ai_reviews'].append({**src, 'id': 'extra-review', 'engine': 'mortal', 'report_url': 'gokujan:test', 'naga': n, 'created_at': '2099-01-01T00:00:00Z'})
        await pg.goto(f'http://localhost:5173/rounds/{two["id"]}/review'); await pg.wait_for_selector('.naga')
        await pg.wait_for_selector('.rv-difficulty')
        t = await pg.inner_text('.rv-difficulty')
        out['shown'] = '難しさ' in t and '★' in t and '勝負所' in t
        out['text'] = t
        await pg.set_viewport_size({'width': 390, 'height': 844})
        await pg.evaluate('() => window.scrollTo(0, 0)'); await pg.wait_for_timeout(200)
        await pg.screenshot(path='/tmp/difficulty.png')
        await pg.goto(f'http://localhost:5173/rounds/{one["id"]}/review'); await pg.wait_for_selector('.naga'); await pg.wait_for_timeout(300)
        out['hidden_single_ai'] = await pg.locator('.rv-difficulty').count() == 0
        out['errors'] = errs
        await b.close()
    print(json.dumps({'ok': all(v is True for k, v in out.items() if k not in ('errors', 'text')) and not out['errors'], **out}, ensure_ascii=False))
asyncio.run(main())
