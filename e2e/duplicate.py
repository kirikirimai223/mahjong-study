# デュプリケート練習：局を選ぶ → 1打ずつ答える（途中で読み込み直しても続きから） → 結果でAI・実際・ほかの人と見比べる
# SHOTS=ディレクトリ で画面を保存
import asyncio, sys, os, json, gzip, copy
sys.path.insert(0, os.path.dirname(__file__))
from playwright.async_api import async_playwright
from mock_supabase import db, open_app, ME
RES = json.loads(gzip.decompress(open('test/miai-review.json.gz', 'rb').read()))
GID = '85ad1412bfe0184d36b3'
OTHER = '22222222-2222-2222-2222-222222222222'
FITS = '() => document.documentElement.scrollWidth <= document.documentElement.clientWidth'

async def main():
    out = {}
    shots = os.environ.get('SHOTS')
    async with async_playwright() as p:
        b, ctx, pg, errs = await open_app(p)
        async def shot(name):
            if shots: await pg.screenshot(path=os.path.join(shots, name), full_page=True)
        async def until(f):
            for _ in range(100):
                if f(): return True
                await pg.wait_for_timeout(50)
            return False
        await ctx.route('**/api/miai**', lambda route: route.fulfill(json=RES))
        await pg.click('button:has-text("新しい勉強会")'); await pg.fill('input[placeholder="例：押し引き"]', '練習'); await pg.click('button:has-text("作成")')
        await pg.click('.link-card'); await pg.wait_for_selector('details.import[open] textarea')
        await pg.fill('details.import textarea', f'https://riichi.miai.moe/r/{GID}?at=65')
        await pg.click('details.import button:has-text("取り込む")')
        await pg.wait_for_selector('.toast:has-text("取り込みました")')
        # 全部の局に別のAI（極雀の形）を足して、★を出す
        for r in list(db['study_ai_reviews']):
            n = copy.deepcopy(r['naga']); n['reportId'] = 'gokujan:test'; n['types'] = ['Mortal']
            for i, d in enumerate(n['kyoku']['decisions']):
                if i % 3 == 0 and d['pred'][0]: d['pred'] = ['1m' if d['pred'][0] != '1m' else '9m']
            db['study_ai_reviews'].append({**r, 'id': r['id'] + '-2', 'report_url': 'gokujan:test', 'naga': n})
        db['study_members'].append({'id': OTHER, 'display_name': 'Bさん', 'is_admin': False, 'created_at': '2026-11-14T00:00:00Z'})
        players = ['山田さん', '佐藤さん', '鈴木さん', '田中さん']
        for r in db['study_rounds']: r['tenhou_json']['name'] = players
        rows = db['study_duplicate_answers']
        await pg.goto('http://localhost:5173/quiz'); await pg.click('.quiz-tabs a:has-text("デュプリケート")')
        await pg.wait_for_selector('.dup-item')
        out['stars'] = '★' in await pg.inner_text('.dup-item >> nth=0')
        text = await pg.inner_text('main')
        out['no_names'] = not any(x in text for x in players)
        await shot('dup_list.png')
        await pg.click('.dup-item >> nth=0'); await pg.wait_for_selector('.dup-play .qt')
        total = int((await pg.inner_text('.dup-count')).split('/')[1])
        fits = []; riichi_seen = False
        for n in range(total):
            await pg.wait_for_selector(f'.dup-count:text-is("{n + 1}/{total}")')
            if n == 2:
                # 途中で読み込み直す：3打目から続く
                out['saved_midway'] = await until(lambda: len(rows) == 1 and len(rows[0]['answers']) == 2 and rows[0]['finished'] is False)
                await pg.reload(); await pg.wait_for_selector(f'.dup-count:text-is("3/{total}")')
                # 実際に切った牌の印と、誰の手牌も卓に出ていない
                out['hidden'] = await pg.locator('.rtable .r-ht, .rtable .tile.cut').count() == 0
            if n == total - 1:
                for w in (360, 390):
                    await pg.set_viewport_size({'width': w, 'height': 844}); fits.append(await pg.evaluate(FITS))
                    await pg.locator('.dup-play .qt').last.click(); await shot(f'dup_play_{w}.png')
            await pg.locator('.dup-play .qt').last.click()
            if await pg.locator('.dup-riichi button').count():
                riichi_seen = True; await pg.click('.dup-riichi button:has-text("立直する")')
            await pg.click('.quiz-main')
        await pg.wait_for_selector('.dup-board')
        out['saved'] = len(rows) == 1 and rows[0]['finished'] is True and len(rows[0]['answers']) == total and rows[0]['member_id'] == ME
        # ほかの人が解いた後に開くと、名前つきで並ぶ
        rows.append({**copy.deepcopy(rows[0]), 'member_id': OTHER})
        await pg.reload(); await pg.wait_for_selector('.dup-board th:text-is("Bさん")')
        t = await pg.inner_text('.dup-steps li >> nth=0')
        out['compare'] = all(x in t for x in ['あなた', '実際', 'Mortal', 'Bさん'])
        board = await pg.inner_text('.dup-board')
        out['real_name'] = any(f'{x}（実際）' in board for x in players)
        out['steps'] = await pg.locator('.dup-steps li').count() == total
        for w in (360, 390):
            await pg.set_viewport_size({'width': w, 'height': 844}); fits.append(await pg.evaluate(FITS))
        await shot('dup_result.png')
        out['fits'] = all(fits)
        await pg.click('.back-link'); await pg.wait_for_selector('.dup-item')
        out['done_goes_last'] = '一致' not in await pg.inner_text('.dup-item >> nth=0')
        out['errors'] = errs
        await b.close()
    ok = all(v is True for k, v in out.items() if k != 'errors') and not out['errors']
    print(json.dumps({'ok': ok, **out, 'riichi_seen': riichi_seen}, ensure_ascii=False))
    sys.exit(0 if ok else 1)

asyncio.run(main())
