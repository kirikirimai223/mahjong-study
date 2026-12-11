# 終局図の写真から局を作る：写真を選ぶ → 読み取り（/api/board-photo は偽装。中身は test の SAMPLE 局を写真に写るものだけにしたもの）
# （Claude のアプリの返事を貼る方法も）→ 鳴いたあとに切った牌と結果を選ぶ → 局を作ると、天鳳形式まで組めて保存される。SHOTS=ディレクトリ で途中の画面を保存
import asyncio, sys, os, json, re, shutil, tempfile
sys.path.insert(0, os.path.dirname(__file__))
from playwright.async_api import async_playwright
from mock_supabase import db, open_app
SAMPLE = re.search(r"SAMPLE_URL = '([^']+)'", open('test/fixtures.ts').read()).group(1)
READ = json.load(open(os.path.join(os.path.dirname(__file__), 'photo-read.json')))
PHOTO = os.environ.get('PHOTO') or os.path.join(tempfile.gettempdir(), 'board.png')
SHOTS = os.environ.get('SHOTS')
async def shot(pg, name, full=True):
    if SHOTS: await pg.screenshot(path=os.path.join(SHOTS, name + '.png'), full_page=full)
async def main():
    if not os.path.exists(PHOTO):
        # 写真が無ければ、適当な画像を作る（中身は読まない）
        from base64 import b64decode
        open(PHOTO, 'wb').write(b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='))
    out = {}
    async with async_playwright() as p:
        b, ctx, pg, errs = await open_app(p)
        sent = {}
        async def api(route):
            body = json.loads(route.request.post_data)
            sent['auth'] = route.request.headers.get('authorization'); sent['len'] = len(body['image']); sent['type'] = body['mediaType']
            await asyncio.sleep(1.2)
            await route.fulfill(json=READ)
        await ctx.route('**/api/board-photo', api)
        await pg.click('button:has-text("新しい勉強会")'); await pg.fill('input[placeholder="例：押し引き"]', 't'); await pg.click('button:has-text("作成")')
        await pg.click('.link-card'); await pg.wait_for_selector('details.import[open] textarea')
        await pg.fill('details.import textarea', SAMPLE)
        await pg.click('details.import button:has-text("取り込む")'); await pg.wait_for_selector('.toast')
        r = db['study_rounds'][0]
        before = json.dumps(r['tenhou_json']['log'][0][-1], ensure_ascii=False)
        r['tenhou_json'] = None  # 写真から作り直したものだけを見る
        await pg.goto(f'http://localhost:5173/rounds/{r["id"]}'); await pg.wait_for_selector('[data-act=clear]')

        await pg.click('.rb-acts button:has-text("写真")')
        await pg.set_input_files('.photo-pick input', PHOTO)
        await shot(pg, 'photo-start')

        # 無料の方法：Claude のアプリの返事を貼る（コピーした指示は返す形の例を含む）
        await ctx.grant_permissions(['clipboard-read', 'clipboard-write'])
        await pg.click('button:has-text("読み取り用の指示をコピー")')
        prompt = await pg.evaluate('navigator.clipboard.readText()')
        out['prompt'] = '返す形' in prompt and '"seats"' in prompt and await pg.locator('button:has-text("コピーしました")').count() == 1
        await pg.fill('textarea[aria-label="読み取り結果を貼る"]', '読み取りました。\n```json\n' + json.dumps(READ, ensure_ascii=False) + '\n```\n以上です')
        await pg.click('button:has-text("貼った結果を読み込む")')
        await pg.wait_for_selector('text=読み取った終局図')
        out['paste'] = await pg.locator('.photo-seat .ps-head').count() == 4 and not sent
        await pg.click('button:has-text("写真を選び直す")')
        await pg.wait_for_selector('button:has-text("写真を読み取る")')
        await pg.click('button:has-text("写真を読み取る")')
        await pg.wait_for_selector('button:has-text("読み取っています")')
        await shot(pg, 'photo-reading', False)
        await pg.wait_for_selector('text=読み取った終局図')
        out['sent'] = sent.get('auth') == 'Bearer x.y.z' and sent.get('type') == 'image/jpeg' and sent.get('len', 0) > 10
        seats = pg.locator('.photo-seat')
        # 手前＝Aさん、右＝私、奥＝Cさん、左＝Dさん
        out['seats'] = [t.split('\n')[0] for t in await seats.locator('.ps-head').all_inner_texts()] == ['手前：Aさん', '右：私', '奥：Cさん', '左：Dさん']
        out['missing_after'] = await pg.locator('.after-row b.bad').count() == 2
        await shot(pg, 'photo-read')

        # 作る前に鳴いた時期が無いと止まる
        await pg.click('button:has-text("この内容で局を作る")')
        out['needs_after'] = '最初に切った牌を選んでください' in await pg.inner_text('.photo-import')

        # 右（私）のチー：鳴いたあと最初に切った牌＝河の15枚目
        await seats.nth(1).locator('.meld-row button:has-text("選ぶ")').click()
        await shot(pg, 'photo-pick')
        await seats.nth(1).locator('.ps-row').first.locator('button.tbtn').nth(14).click()
        # 奥（Cさん）のチー：河の16枚目
        await seats.nth(2).locator('.meld-row button:has-text("選ぶ")').click()
        await seats.nth(2).locator('.ps-row').first.locator('button.tbtn').nth(15).click()
        out['after_set'] = await pg.locator('.after-row b.bad').count() == 0 and await pg.locator('.after-mark').count() == 2

        # 牌の差し替え：左の家の河の1枚目を別の牌にして、戻す
        first = seats.nth(3).locator('.ps-row').first.locator('button.tbtn').first
        label0 = await first.get_attribute('aria-label')
        await first.click(); await pg.wait_for_selector('.photo-palette')
        await shot(pg, 'photo-palette', False)
        await pg.click('.photo-palette button[aria-label="白"]')
        changed = await seats.nth(3).locator('.ps-row').first.locator('button.tbtn').first.get_attribute('aria-label')
        await seats.nth(3).locator('.ps-row').first.locator('button.tbtn').first.click()
        orig_tile = label0.split(' ')[1].replace('（立直）', '')
        await pg.click(f'.photo-palette button[aria-label="{orig_tile}"]')
        await pg.click('.photo-palette button:has-text("閉じる")') if await pg.locator('.photo-palette').count() else None
        out['replace'] = '白' in changed and await seats.nth(3).locator('.ps-row').first.locator('button.tbtn').first.get_attribute('aria-label') == label0

        # 結果：Cさんが Dさんからロン（和了牌は手牌の最後の牌が自動で選ばれる）
        await pg.click('.photo-result button:has-text("ロン和了")')
        await pg.select_option('.photo-result label:has-text("和了した人") select', '2')
        await pg.select_option('.photo-result label:has-text("放銃した人") select', '3')
        out['win_tile'] = await pg.locator('.photo-result .tbtn.on').count() == 1
        await shot(pg, 'photo-result')
        await pg.click('button:has-text("この内容で局を作る")')
        await pg.wait_for_selector('.photo-import', state='detached')
        await pg.wait_for_timeout(1500)
        r = db['study_rounds'][0]
        tj = r.get('tenhou_json')
        out['saved'] = bool(tj) and json.dumps(tj['log'][0][-1], ensure_ascii=False) == before.replace('[0, 0, 4500, -3500]', '[0, 0, 0, 0]').replace('"30符2飜2900点", "断幺九(1飜)", "赤ドラ(1飜)"', '""')
        if not out['saved']: print('result', json.dumps(tj['log'][0][-1] if tj else None, ensure_ascii=False), before)
        out['summary'] = r.get('summary')
        await shot(pg, 'photo-done', False)
        out['errs'] = errs
        await b.close()
    print(json.dumps(out, ensure_ascii=False))
asyncio.run(main())
