# ランダムで補った牌：開き直して名前だけ直しても（自動保存）、配牌とツモが変わらない。「天鳳形式で出力」を続けて押したときだけ補い直す
import asyncio, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mock_supabase import db, open_app
from playwright.async_api import async_playwright
HOST = '.round-page > div:last-child'
READY = f'() => document.querySelector("{HOST}")?.__paifuEditor'
async def until(f, sec=8):
    for _ in range(int(sec * 20)):
        if f(): return True
        await asyncio.sleep(0.05)
    return False
async def main():
    out = {}
    async with async_playwright() as p:
        b, ctx, pg, errs = await open_app(p)
        await pg.click('button:has-text("新しい勉強会")'); await pg.fill('input[placeholder="例：押し引き"]', '補う'); await pg.click('button:has-text("作成")')
        await pg.click('.link-card'); await pg.click('button:has-text("新しい半荘")'); await pg.click('button:has-text("作って東一局を入力")')
        await pg.wait_for_url('**/rounds/*'); await pg.wait_for_function(READY); url = pg.url; row = db['study_rounds'][0]
        await pg.select_option('[data-act=samplesel]', '0'); await until(lambda: any(s['river'] for s in row['editor']['seats']))
        for s in row['editor']['seats']:
            for r in s['river']: r.pop('draw', None)
        await pg.goto(url); await pg.wait_for_function(READY); await pg.click('.roundbar button:has-text("保存")')
        await until(lambda: row['tenhou_json']); tiles = lambda: json.dumps(row['tenhou_json']['log'][0][4:16]); first = tiles()
        out['randomized'] = len(row['randomized_seats']) > 0
        await pg.goto(url); await pg.wait_for_function(READY); await pg.click('details.setup summary'); await pg.fill('input[data-bind="names.0"]', '直した'); await pg.keyboard.press('Tab')
        out['renamed'] = await until(lambda: row['editor']['names'][0] == '直した') and row['tenhou_json']['name'][0] == '直した'
        out['same_tiles'] = tiles() == first
        url_of = lambda: pg.eval_on_selector('textarea.url', 'e => e.value')
        await pg.click('[data-act=build]'); u1 = await url_of(); await pg.click('[data-act=build]'); out['rebuild_changes'] = await url_of() != u1
        await b.close()
    print(json.dumps({'ok': all(out.values()) and not errs, **out, 'errors': errs}, ensure_ascii=False))
asyncio.run(main())
