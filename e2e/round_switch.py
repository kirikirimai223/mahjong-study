# 局を素早く切り替えても（通信の返りが前後しても）、卓・局のボタン・AIの評価が同じ局を指し、最後に押した局で止まる
import asyncio, sys, os, json, gzip, random
sys.path.insert(0, os.path.dirname(__file__))
from playwright.async_api import async_playwright
from mock_supabase import db, open_app, handle, BASE
RES = json.loads(gzip.decompress(open('test/miai-review.json.gz', 'rb').read()))
KYOKU = ['東一局', '東二局', '東三局', '東四局', '南一局', '南二局', '南三局', '南四局']
async def main():
    out = {}
    rnd = random.Random(1)
    async with async_playwright() as p:
        b, ctx, pg, errs = await open_app(p)
        await ctx.route('**/api/miai**', lambda route: route.fulfill(json=RES))
        await pg.click('button:has-text("新しい勉強会")'); await pg.fill('input[placeholder="例：押し引き"]', 'x'); await pg.click('button:has-text("作成")')
        await pg.click('.link-card'); await pg.wait_for_selector('details.import[open] textarea')
        await pg.fill('details.import textarea', 'https://riichi.miai.moe/r/85ad1412bfe0184d36b3')
        await pg.click('details.import button:has-text("取り込む")'); await pg.wait_for_selector('.toast:has-text("取り込みました")')
        rs = sorted(db['study_rounds'], key=lambda x: (x['kyoku'], x['honba']))
        # 通信の返りをばらばらに遅らせる
        async def slow(route):
            u = route.request.url
            if route.request.method == 'GET' and ('study_ai_reviews' in u or 'study_rounds' in u):
                await asyncio.sleep(rnd.random() * 0.8)
            await handle(route)
        await ctx.route(BASE + '/**', slow)
        await pg.goto(f'http://localhost:5173/rounds/{rs[2]["id"]}/review'); await pg.wait_for_selector('.rv-stage .naga')
        await pg.wait_for_timeout(1000)
        state_js = '''() => ({
          table: document.querySelector('.rtable .r-center b')?.textContent ?? null,
          ai: document.querySelector('.naga[data-kyoku]')?.dataset.kyoku ?? null,
          h2: document.querySelector('main.review h2')?.firstChild?.textContent ?? null,
        })'''
        mixed = []; samples = 0; stop = [False]
        async def sample():
            nonlocal samples
            while not stop[0]:
                s = await pg.evaluate(state_js); samples += 1
                if s['table'] and s['ai']:
                    k, h = map(int, s['ai'].split('-'))
                    if KYOKU[k] != s['table']: mixed.append(s)
                await asyncio.sleep(0.02)
        task = asyncio.create_task(sample())
        seq = ['次の局', '次の局', '前の局', '次の局', '前の局', '前の局', '前の局', '次の局']
        for a in seq:
            btn = pg.locator(f'button[aria-label="{a}"]')
            if await btn.is_enabled(): await btn.click()
            await pg.wait_for_timeout(rnd.choice([60, 150, 300]))
        await pg.wait_for_timeout(2500)
        stop[0] = True; await task
        final = await pg.evaluate(state_js)
        rid = pg.url.split('/rounds/')[1].split('/')[0]
        r = next(x for x in rs if x['id'] == rid)
        on = await pg.inner_text('.rv-rounds button.on')
        out['final'] = final; out['url_kyoku'] = KYOKU[r['kyoku']]; out['tab'] = on
        out['consistent_end'] = final['table'] == KYOKU[r['kyoku']] and final['ai'] == f"{r['kyoku']}-{r['honba']}" and final['h2'].startswith(KYOKU[r['kyoku']])
        out['mixed_samples'] = len(mixed); out['samples'] = samples; out['mixed_example'] = mixed[:2]
        out['errors'] = errs
        await b.close()
    print(json.dumps({'ok': out['consistent_end'] and not out['mixed_samples'] and not out['errors'], **out}, ensure_ascii=False))
asyncio.run(main())
