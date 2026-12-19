# jandemy の中の Miai の解析：途中でページを閉じても（読み込み直しても）、開いたときに続きから再開する
# モデルの重みが public/mikiri/models/riichi-4p-2612.safetensors に要る（miai_local.py と同じ）
import asyncio, sys, os, json, gzip
sys.path.insert(0, os.path.dirname(__file__))
from playwright.async_api import async_playwright
from mock_supabase import db, open_app
RES = json.loads(gzip.decompress(open('test/miai-full-review.json.gz', 'rb').read()))
GID = RES['id']
TYPES = ['Miai A・jandemy', 'Miai C（ラス回避）・jandemy']
def mine():
    return [(x['round_id'], x['naga']['types'][0]) for x in db['study_ai_reviews'] if x['naga'] and x['naga']['types'][0] in TYPES]
async def main():
    out = {}
    async with async_playwright() as p:
        b, ctx, pg, errs = await open_app(p)
        await ctx.route('**/api/miai**', lambda route: route.fulfill(json=RES))
        await pg.click('button:has-text("新しい勉強会")'); await pg.fill('input[placeholder="例：押し引き"]', 'Miaiの再開'); await pg.click('button:has-text("作成")')
        await pg.click('.link-card'); await pg.wait_for_selector('details.import[open] textarea')
        await pg.fill('details.import textarea', f'https://riichi.miai.moe/r/{GID}')
        await pg.click('details.import button:has-text("取り込む")')
        await pg.wait_for_selector('.toast:has-text("取り込みました")')
        await pg.click('button:has-text("AI解析（NAGA・極雀・Miai・epsilon）を取り込む")')
        await pg.click('details.miai-local summary')
        await pg.wait_for_selector('.miai-run select[aria-label="解析する人"]')
        await pg.click('.miai-run button.chip:has-text("Miai A")')
        await pg.click('.miai-run button:has-text("Miai A・C で解析する")')
        out['note'] = await (await pg.wait_for_selector('.miai-job small.quiet', timeout=60000)).inner_text()
        # 1つ付いたところで、ページを読み込み直す（アプリを閉じたのと同じ）
        for _ in range(600):
            if mine(): break
            await asyncio.sleep(0.2)
        out['before_reload'] = len(mine())
        out['left_saved'] = json.loads(await pg.evaluate("localStorage.getItem('miai:job')") or 'null')
        await pg.reload()
        t = await pg.wait_for_selector('.toast:has-text("続きから再開")', timeout=60000)
        out['toast_resume'] = await t.inner_text()
        await pg.wait_for_selector('.toast:has-text("Miaiの解析が終わりました")', timeout=300000)
        rows = mine()
        out['after'] = len(set(rows))
        out['dupes'] = len(rows) - len(set(rows))
        out['plan_cleared'] = await pg.evaluate("localStorage.getItem('miai:job')") is None
        out['errors'] = errs
    print(json.dumps(out, ensure_ascii=False, indent=1))
    left = out['left_saved']['left'] if out['left_saved'] else []
    ok = out['before_reload'] >= 1 and 0 < len(left) < 4 and out['after'] == 4 and out['dupes'] == 0 and out['plan_cleared'] and not out['errors']
    print('OK' if ok else 'NG')
    sys.exit(0 if ok else 1)
asyncio.run(main())
