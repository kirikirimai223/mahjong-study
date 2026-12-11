# 動きの5つ（第4弾）：牌譜の取り込みでフィルムの帯／AIのボタンのふちの光／何切るの正解のきらめき／半荘を消すと砂のように崩れる／結果の入力の翻・符のダイヤル
# SHOTS=ディレクトリ を付けると途中の画面を保存する
import asyncio, sys, os, json, gzip, subprocess, tempfile, urllib.parse
sys.path.insert(0, os.path.dirname(__file__))
from playwright.async_api import async_playwright
from mock_supabase import db, open_app
RID = '01234567-89ab-cdef-0123-456789abcdef'
TMP = tempfile.mkdtemp(); FILE = os.path.join(TMP, f'{RID}.epsilon-reviewer.json.gz')
GEN = f"""import {{ toEpsilon, miai }} from '{os.path.abspath('test/epsilonFixture.ts')}';
import {{ gzipSync }} from 'node:zlib'; import {{ writeFileSync }} from 'node:fs';
writeFileSync({json.dumps(FILE)}, gzipSync(JSON.stringify(toEpsilon(miai, 0.1))));"""
open(os.path.join(TMP, 'gen.mts'), 'w').write(GEN)
subprocess.run(['node', os.path.join(TMP, 'gen.mts')], check=True)
DOC = json.loads(gzip.decompress(open(FILE, 'rb').read()))
SHOTS = os.environ.get('SHOTS')
async def shot(pg, name):
    if SHOTS: await pg.screenshot(path=os.path.join(SHOTS, name + '.png'))

async def main():
    out = {}
    async with async_playwright() as p:
        b, ctx, pg, errs = await open_app(p)
        slow = {'ms': 0}
        async def eps(route):
            await asyncio.sleep(slow['ms'] / 1000); await route.fulfill(json=DOC)
        await ctx.route('**/api/epsilon**', eps)
        await pg.click('button:has-text("新しい勉強会")'); await pg.fill('input[placeholder="例：押し引き"]', '押し引き'); await pg.click('button:has-text("作成")')
        await pg.click('.link-card:has-text("押し引き")'); await pg.wait_for_selector('details.import[open] textarea')
        sess_url = pg.url
        # 1. フィルムの帯：読んだ局がコマになって並び、終わると「取り込みました」
        slow['ms'] = 600
        await pg.fill('details.import textarea', f'https://epsilon.example.com/?share={RID}')
        await pg.click('details.import button:has-text("取り込む")')
        await pg.wait_for_selector('.film.read'); out['film_read'] = True
        await pg.wait_for_selector('.film-frame'); await pg.wait_for_timeout(700); await shot(pg, 'film')
        await pg.wait_for_selector('.film.done')
        out['film_frames'] = await pg.locator('.film-frame').count() == len(db['study_rounds'])
        await pg.wait_for_selector('.toast:has-text("取り込みました")')
        out['film_closes'] = await pg.locator('.film').count() == 0
        # 2. AIのボタンのふち
        out['glow_btn'] = await pg.locator('button.ai-glow:has-text("AI解析")').count() == 1
        await pg.click('button.ai-glow:has-text("AI解析")')
        out['glow_import'] = await pg.locator('.naga-import button.primary.ai-glow').count() == 1
        await shot(pg, 'glow')
        # 3. 何切るの正解のきらめき：1回目で答え（.qt.best）を見て、同じ問題を ?q= で開き直して正解する
        await pg.click('nav a:has-text("何切る")'); await pg.wait_for_selector('.quiz-hand')
        await pg.click('.qt >> nth=0'); await pg.click('.quiz-main'); await pg.wait_for_selector('.quiz-res')
        best = await pg.eval_on_selector_all('.qt', "els => els.findIndex(e => e.classList.contains('best'))")
        href = await pg.get_attribute('a:has-text("この局を振り返りで開く")', 'href')
        rid = href.split('/rounds/')[1].split('/')[0]; pkey = href.split('?p=')[1]
        await pg.goto(f'http://localhost:5173/quiz?q={urllib.parse.quote(rid + ":" + pkey)}'); await pg.wait_for_selector('.quiz-hand')
        await pg.click(f'.qt >> nth={best}'); await pg.click('.quiz-main')
        await pg.wait_for_selector('.quiz-spark'); out['sparks'] = await pg.locator('.quiz-spark').count() == 14
        out['streak_waits'] = (await pg.inner_text('.streak b')).strip() == '0'
        await pg.wait_for_timeout(300); await shot(pg, 'spark')
        await pg.wait_for_timeout(900)
        out['streak_up'] = (await pg.inner_text('.streak b')).strip() == '1'
        await pg.wait_for_timeout(600)
        out['sparks_gone'] = await pg.locator('.quiz-spark').count() == 0
        # 4. 結果の入力のダイヤル
        r = db['study_rounds'][0]
        await pg.goto(f'http://localhost:5173/rounds/{r["id"]}'); await pg.wait_for_selector('[data-act=clear]')
        await pg.click('[data-act=mode][data-v=result]'); await pg.click('[data-act=rkind][data-v=agari]')
        await pg.wait_for_selector('.dial-arc')
        await pg.click('.dial-t[data-v="4"]'); await pg.wait_for_timeout(450)
        out['dial_pick'] = '満貫' in await pg.inner_text('.dial-out')
        box = await pg.locator('.dial-arc').bounding_box()
        y = box['y'] + 70
        await pg.mouse.move(box['x'] + box['width'] / 2, y); await pg.mouse.down()
        for k in range(1, 9): await pg.mouse.move(box['x'] + box['width'] / 2 - k * 10, y)
        await pg.mouse.up(); await pg.wait_for_timeout(450)
        out['dial_drag'] = await pg.get_attribute('.dial-t.on', 'data-v') == '6'
        await shot(pg, 'dial')
        await pg.click('[data-act=dialtab][data-v=fu]'); await pg.click('[data-act=dialtab][data-v=han]')
        await pg.click('.dial-t[data-v="2"]'); await pg.click('[data-act=dialtab][data-v=fu]'); await pg.click('.dial-t[data-v="3"]')
        await pg.click('[data-act=dialapply]'); await pg.wait_for_timeout(300)
        pts = await pg.input_value('input[data-bind="result.points"]')
        out['dial_apply'] = pts.startswith('40符3飜'), pts
        out['dial_apply'] = out['dial_apply'][0]
        # 5. 半荘を消すと砂のように崩れる
        await pg.goto(sess_url); await pg.wait_for_selector('section.game')
        n = await pg.locator('section.game').count()
        await pg.click('section.game button.danger:has-text("半荘を削除")'); await pg.click('section.game button.danger:has-text("局ごと本当に削除")')
        await pg.wait_for_selector('section.game.dying'); out['dust'] = await pg.locator('.dust i').count() > 30
        await pg.wait_for_timeout(450); await shot(pg, 'dust')
        await pg.wait_for_timeout(1300)
        out['deleted'] = await pg.locator('section.game').count() == n - 1 and len(db['study_games']) == n - 1
        out['errors'] = errs
        await b.close()
    print(json.dumps({'ok': all(v is True for k, v in out.items() if k != 'errors') and not out['errors'], **out}, ensure_ascii=False))
asyncio.run(main())
