# Miaiの解析（半荘10局）でも、最後の局の「結果」から対局のまとめが同じ形で出るか（損失の見積もりの無いAIは「悪手率」だけ）
import asyncio, sys, os, json, gzip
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
        await pg.click('button:has-text("新しい勉強会")'); await pg.fill('input[placeholder="例：押し引き"]', 'Miaiまとめ'); await pg.click('button:has-text("作成")')
        await pg.click('.link-card'); await pg.wait_for_selector('details.import[open] textarea')
        await pg.fill('details.import textarea', f'https://riichi.miai.moe/r/{GID}?at=65')
        await pg.click('details.import button:has-text("取り込む")')
        await pg.wait_for_selector('.toast:has-text("取り込みました")')
        out['toast'] = '取り込みました' in await pg.inner_text('.toast')
        rv = db['study_ai_reviews']
        out['saved'] = len(db['study_rounds']) == 10 and len(rv) == 10 and all(r['engine'] == 'other' and r['naga']['reportId'] == f'miai:{GID}' for r in rv)
        last = sorted(db['study_rounds'], key=lambda x: (x['kyoku'], x['honba']))[-1]
        await pg.goto(f'http://localhost:5173/rounds/{last["id"]}/review?p=end'); await pg.wait_for_selector('.naga')
        btn = pg.locator('.rv-btns button').last
        out['next_is_result'] = '結果' in await btn.inner_text()
        await btn.click(); await pg.wait_for_selector('.gs-overlay .gs-card')
        await pg.wait_for_selector('.gs-tiles'); await pg.wait_for_timeout(300)
        card = await pg.inner_text('.gs-card')
        out['card'] = '悪手率' in card and '損失悪手率' not in card and '類似度' in card and '位' in card
        out['ai_tab'] = 'Miai' in await pg.inner_text('.gs-tabs.ai')
        await pg.screenshot(path='/tmp/gsm_card.png')
        await pg.evaluate("() => document.querySelector('.gs-overlay').scrollTo(0, 9999)"); await pg.wait_for_timeout(200)
        await pg.screenshot(path='/tmp/gsm_chart.png')
        await pg.click('.gs-tabs.seat button:has-text("4人の比較")'); await pg.wait_for_timeout(200)
        head = await pg.inner_text('.gs-compare thead')
        out['compare'] = '悪手率' in head and '損失' not in head
        await pg.evaluate("() => document.querySelector('.gs-overlay').scrollTo(0, 0)"); await pg.wait_for_timeout(200)
        await pg.screenshot(path='/tmp/gsm_compare.png')
        out['errors'] = errs
        await b.close()
    print(json.dumps({'ok': all(v is True for k, v in out.items() if k != 'errors') and not out['errors'], **out}, ensure_ascii=False))
asyncio.run(main())
