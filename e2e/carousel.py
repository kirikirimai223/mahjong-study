# 勉強会の一覧のカルーセル：横に選ぶ → 真ん中のカードで開く → 下へスクロールすると丸ボタンの列に縮む → 丸から開く
# SHOTS=ディレクトリ を付けると途中の画面を保存する
import asyncio, sys, os, json
sys.path.insert(0, os.path.dirname(__file__))
from playwright.async_api import async_playwright
from mock_supabase import db, open_app
SHOTS = os.environ.get('SHOTS')
async def shot(pg, name):
    if SHOTS: await pg.screenshot(path=os.path.join(SHOTS, name + '.png'))
async def main():
    out = {}
    async with async_playwright() as p:
        b, ctx, pg, errs = await open_app(p)
        for i, t in enumerate(['押し引き', '鳴き判断', 'リーチ判断', '守備', '牌効率', '点数状況', '終盤', '序盤']):
            db['study_sessions'].append({'id': f'00000000-0000-0000-0000-00000000000{i}', 'held_on': f'2026-12-{9 - i:02d}', 'title': t, 'participants': ['いいだ', 'たなか'], 'note': '', 'created_at': f'2026-12-{9 - i:02d}T00:00:00Z'})
        await pg.reload(); await pg.wait_for_selector('.carousel-card')
        await pg.wait_for_timeout(400); await shot(pg, 'carousel')
        out['cards'] = await pg.locator('.carousel-card').count() == 8
        out['first_on'] = '押し引き' in await pg.inner_text('.carousel-card.on')
        await pg.click('.carousel-card >> nth=1'); await pg.wait_for_timeout(900)
        out['side_centers'] = '鳴き判断' in await pg.inner_text('.carousel-card.on') and pg.url.endswith('/sessions')
        await shot(pg, 'carousel-2')
        await pg.click('.carousel-card.on'); await pg.wait_for_timeout(500)
        out['center_opens'] = pg.url.endswith('/sessions/00000000-0000-0000-0000-000000000001')
        await pg.go_back(); await pg.wait_for_selector('.carousel-card')
        out['dots_hidden'] = await pg.locator('.carousel-dots.on').count() == 0
        await pg.mouse.wheel(0, 600); await pg.wait_for_timeout(600)
        out['dots_shown'] = await pg.locator('.carousel-dots.on').count() == 1
        await shot(pg, 'dots')
        await pg.click('.carousel-dots button >> nth=2'); await pg.wait_for_timeout(500)
        out['dot_opens'] = pg.url.endswith('/sessions/00000000-0000-0000-0000-000000000002')
        out['errors'] = errs
        await b.close()
    print(json.dumps({'ok': all(v is True for k, v in out.items() if k != 'errors') and not out['errors'], **out}, ensure_ascii=False))
asyncio.run(main())
