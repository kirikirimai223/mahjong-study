# jandemy の中で Miai を動かす（試作）：半荘の「AI解析を取り込む」から Miai に解析させて局に付ける／振り返りの「もしも局面」
# 牌譜は Miai の解析（東1・東2局だけに縮めた本物）を偽装した /api/miai で取り込む。
# モデルの重みが public/mikiri/models/riichi-4p-2612.safetensors に要る（リポジトリには入れていない。Mikiri の v2612 のリリースから）
import asyncio, sys, os, json, gzip, re
sys.path.insert(0, os.path.dirname(__file__))
from playwright.async_api import async_playwright
from mock_supabase import db, open_app
RES = json.loads(gzip.decompress(open('test/miai-full-review.json.gz', 'rb').read()))
GID = RES['id']
SHOTS = os.environ.get('SHOTS')
async def main():
    out = {}
    async with async_playwright() as p:
        b, ctx, pg, errs = await open_app(p)
        await ctx.route('**/api/miai**', lambda route: route.fulfill(json=RES))
        await pg.click('button:has-text("新しい勉強会")'); await pg.fill('input[placeholder="例：押し引き"]', 'Miaiを動かす'); await pg.click('button:has-text("作成")')
        await pg.click('.link-card'); await pg.wait_for_selector('details.import[open] textarea')
        await pg.fill('details.import textarea', f'https://riichi.miai.moe/r/{GID}')
        await pg.click('details.import button:has-text("取り込む")')
        await pg.wait_for_selector('.toast:has-text("取り込みました")')
        # 半荘の「AI解析を取り込む」→「jandemyの中でMiaiに解析させる」：kirigiri（南家）を Miai A と C で
        await pg.click('button:has-text("AI解析（NAGA・極雀・Miai・epsilon）を取り込む")')
        await pg.click('details.miai-local summary')
        await pg.wait_for_selector('.miai-run select[aria-label="解析する人"]')
        await pg.select_option('.miai-run select[aria-label="解析する人"]', label='kirigiri')
        out['credit'] = 'Miai Mahjong by nanomena' in await pg.inner_text('.miai-run')
        # モデルは複数選べる：C（最初から選択）に A を足して、続けて解析する
        await pg.click('.miai-run button.chip:has-text("Miai A")')
        if SHOTS: await pg.locator('.miai-run').screenshot(path=f'{SHOTS}/pick-bots.png')
        await pg.click('.miai-run button:has-text("Miai A・C で解析する")')
        # 東1局A → 東1局C → 東2局A … の順に進み、局ごとの印が出る
        await pg.wait_for_selector('.miai-job-rounds li', timeout=120000)
        out['job_rows'] = await pg.locator('.miai-job-rounds li').all_inner_texts()
        if SHOTS: await pg.locator('.naga-import').screenshot(path=f'{SHOTS}/analyze-running.png')
        # 解析を待たずに、画面の中の移動で東1局の振り返りへ（解析は続く）
        r0 = next(x for x in db['study_rounds'] if x['kyoku'] == 0 and x['honba'] == 0)
        await pg.keyboard.press('Escape')
        await pg.locator(f'a[href="/rounds/{r0["id"]}/review"]').first.click()
        await pg.wait_for_selector('.miai-job-pill', timeout=30000)
        out['line_before'] = await pg.get_attribute('.miai-job-pill', 'title')
        if SHOTS: await pg.screenshot(path=f'{SHOTS}/review-running.png')
        had = len([x for x in db['study_ai_reviews'] if x['round_id'] == r0['id'] and x['naga']['types'][0].endswith('・jandemy')])
        out['before_attached'] = had
        # 付いたら、開き直さなくても AI の名前に出る
        await pg.wait_for_function("() => document.querySelector('main.review') && document.querySelector('main.review').innerText.includes('Miai Aⓙ') && document.querySelector('main.review').innerText.includes('ラス回避ⓙ')", timeout=300000)
        out['live_listed'] = True
        await pg.wait_for_selector('.miai-job-pill', state='detached', timeout=300000)
        # 全部終わったら、短いお知らせ（トースト）が出る
        out['done_toast'] = '終わりました' in await pg.inner_text('.toast-viewport')
        if SHOTS: await pg.screenshot(path=f'{SHOTS}/review-live.png')
        mine = [x for x in db['study_ai_reviews'] if x['round_id'] == r0['id'] and x['naga']['types'] == ['Miai C（ラス回避）・jandemy']]
        out['stored_a'] = any(x['round_id'] == r0['id'] and x['naga']['types'] == ['Miai A・jandemy'] for x in db['study_ai_reviews'])
        out['stored'] = len(mine) == 1 and all('miai' in d for d in mine[0]['naga']['kyoku']['decisions'])
        out['attached'] = all(any(x['round_id'] == r['id'] and x['naga']['types'] == [t] for x in db['study_ai_reviews']) for r in db['study_rounds'] for t in ['Miai A・jandemy', 'Miai C（ラス回避）・jandemy'])
        # 振り返り：基準に jandemy の Miai が並ぶ
        await pg.goto(f'http://localhost:5173/rounds/{r0["id"]}/review?p=1-8'); await pg.wait_for_selector('.naga')
        out['types'] = await pg.inner_text('select[aria-label="基準のタイプ"]') if await pg.locator('select[aria-label="基準のタイプ"]').count() else await pg.inner_text('.naga')
        out['type_listed'] = 'Miai Aⓙ' in out['types']
        # もしも局面：開くと元の局面を評価。手の1枚目と自分の点数を変えて解析
        await pg.click('details.whatif summary')
        await pg.wait_for_selector('.whatif-table tbody tr', timeout=120000)
        out['orig_rows'] = await pg.locator('.whatif-table tbody tr').count()
        await pg.locator('.wi-hand .wi-t >> nth=0').click()  # 手の左端
        out['disabled_some'] = await pg.locator('.wi-pick button:disabled').count() >= 1  # 5枚目になる牌は選べない
        await pg.locator('.wi-pick button:not(:disabled):not(.on) >> nth=3').click()
        # 真ん中のボタンに重ねたドラ表示牌が押せる（点数の欄ではなく、牌を選ぶ欄が開く）
        await pg.click('.wi-dora button >> nth=0', timeout=5000)
        out['dora_opens'] = 'ドラ表示牌' in await pg.inner_text('.wi-pop')
        await pg.click('.wi-pop button:has-text("閉じる")')
        # 点数：自分を 5000点 にする
        await pg.click('.wi-center')
        await pg.fill('.wi-points input >> nth=0', '50')
        await pg.click('.wi-pop button:has-text("閉じる")')
        await pg.click('.whatif button.primary')
        col = lambda n: pg.locator(f'.whatif-table tbody tr td:nth-child({n})').evaluate_all('(xs) => xs.filter((x) => x.textContent.includes("%")).length')
        await pg.wait_for_function("() => [...document.querySelectorAll('.whatif-table td:nth-child(3)')].some((x) => x.textContent.includes('%'))", timeout=120000)
        # パターン2：写して、自分の1つ目の鳴きを別の面子にする。パターン1の結果は残ったまま並ぶ
        await pg.click('.whatif button:has-text("写して追加")')
        await pg.locator('.wi-melds button[aria-label^="自分の"] >> nth=0').click()
        await pg.locator('.wi-pick button:not(:disabled):not(.on) >> nth=0').click()
        await pg.locator('.wi-shapes button >> nth=0').click()
        await pg.click('.whatif button.primary:has-text("パターン2を解析")')
        await pg.wait_for_function("() => [...document.querySelectorAll('.whatif-table td:nth-child(4)')].some((x) => x.textContent.includes('%'))", timeout=120000)
        out['head'] = await pg.inner_text('.whatif-table thead')
        out['chips'] = await pg.inner_text('.whatif .chips')
        out['alt_filled'] = await col(3) > 0 and await col(4) > 0 and '2（変更3）' in out['chips']
        if SHOTS: await pg.locator('details.whatif').screenshot(path=f'{SHOTS}/whatif.png')
        # 保存：読み直しても、変え方と結果が解析し直さずに出る。ほかの局面には出ない
        table = await pg.inner_text('.whatif-table')
        await pg.reload(); await pg.wait_for_selector('details.whatif')
        out['saved_note'] = '保存したパターンが2つ' in await pg.inner_text('details.whatif summary')
        await pg.click('details.whatif summary'); await pg.wait_for_selector('.whatif-table', timeout=3000)
        out['restored'] = await pg.inner_text('.whatif-table') == table and await pg.inner_text('.whatif button.primary') == '解析しました'
        # 解析中に次の局面へ移っても、戻ると結果がある
        await pg.click('.whatif button:has-text("写して追加")')
        await pg.click('.wi-center'); await pg.fill('.wi-points input >> nth=1', '400'); await pg.click('.wi-pop button:has-text("閉じる")')
        await pg.click('.whatif button.primary:has-text("パターン3を解析")')
        here = pg.url
        await pg.click('button[aria-label="次"]'); await pg.wait_for_function('(u) => location.href !== u', arg=here)
        # 次は和了の画面で、「もしも局面」は無い。前の画面の欄が消えて、切り替わり終わるのを待つ
        await pg.wait_for_selector('text=局の終わりです')
        await pg.wait_for_selector('details.whatif', state='detached')
        await pg.wait_for_function("() => Object.values(JSON.parse(localStorage.getItem('whatif:1'))).some((x) => x.patterns[2]?.res)", timeout=120000)
        await pg.click('button[aria-label="前"]'); await pg.wait_for_function('(u) => location.href === u', arg=here)
        await pg.click('details.whatif summary'); await pg.wait_for_selector('.whatif-table', timeout=3000)
        out['kept_after_move'] = await pg.locator('.whatif-table tbody tr td:nth-child(5)').evaluate_all('(xs) => xs.some((x) => x.textContent.includes("%"))')
        # 全部のパターンを元に戻すと、保存も消える
        for _ in range(2): await pg.click('.whatif button:has-text("を消す")')
        await pg.click('.whatif button:has-text("元に戻す")')
        out['cleared'] = await pg.evaluate("() => localStorage.getItem('whatif:1')") == '{}'
        out['errors'] = errs
    print(json.dumps(out, ensure_ascii=False, indent=1))
    ok = out['credit'] and out['live_listed'] and out['before_attached'] == 0 and out['attached'] and out['stored'] and out['stored_a'] and out['type_listed'] and out['orig_rows'] > 0 and out['alt_filled'] and out['disabled_some'] and out['dora_opens'] and out['saved_note'] and out['restored'] and out['kept_after_move'] and out['cleared'] and not out['errors']
    print('OK' if ok else 'NG')
    sys.exit(0 if ok else 1)
asyncio.run(main())
