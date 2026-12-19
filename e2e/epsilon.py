# epsilonの解析結果を取り込む：共有リンクを貼る（/api/epsilon は偽装）／結果のファイルを選ぶ（牌譜ごと・半荘の局に付ける）／Googleドライブのリンクを貼る
# 見本の文書は test/epsilonFixture.ts で、Miaiの解析結果（test/miai-review.json.gz）から作る
import asyncio, sys, os, json, gzip, subprocess, tempfile
sys.path.insert(0, os.path.dirname(__file__))
from playwright.async_api import async_playwright
from mock_supabase import db, open_app
RID = '01234567-89ab-cdef-0123-456789abcdef'
TMP = tempfile.mkdtemp()
FILE = os.path.join(TMP, f'{RID}.epsilon-reviewer.json.gz')
GEN = f"""import {{ toEpsilon, miai }} from '{os.path.abspath('test/epsilonFixture.ts')}';
import {{ gzipSync }} from 'node:zlib'; import {{ writeFileSync }} from 'node:fs';
writeFileSync({json.dumps(FILE)}, gzipSync(JSON.stringify(toEpsilon(miai, 0.1))));"""
open(os.path.join(TMP, 'gen.mts'), 'w').write(GEN)
subprocess.run(['node', os.path.join(TMP, 'gen.mts')], check=True)
DOC = json.loads(gzip.decompress(open(FILE, 'rb').read()))

async def main():
    out = {}
    async with async_playwright() as p:
        b, ctx, pg, errs = await open_app(p)
        await ctx.route('**/api/epsilon**', lambda route: route.fulfill(json=DOC))
        # ① 共有リンクを貼って、牌譜と解析結果をまとめて取り込む
        await pg.click('button:has-text("新しい勉強会")'); await pg.fill('input[placeholder="例：押し引き"]', 'epsilonテスト'); await pg.click('button:has-text("作成")')
        await pg.click('.link-card'); await pg.wait_for_selector('details.import[open] textarea')
        await pg.fill('details.import textarea', f'https://epsilon.example.com/?share={RID}')
        await pg.click('details.import button:has-text("取り込む")')
        await pg.wait_for_selector('.toast:has-text("取り込みました")')
        out['toast'] = await pg.inner_text('.toast')
        rv = db['study_ai_reviews']
        out['saved'] = len(db['study_rounds']) == 10 and len(rv) == 10 and all(r['engine'] == 'other' and r['naga']['reportId'] == f'epsilon:{RID}' for r in rv)
        r0 = next(x for x in db['study_rounds'] if x['kyoku'] == 0 and x['honba'] == 0)
        await pg.goto(f'http://localhost:5173/rounds/{r0["id"]}/review'); await pg.wait_for_selector('.naga')
        out['types'] = 'Epsilon-Prism-v2' in await pg.inner_text('.naga')
        out['marks'] = await pg.locator('.rv-marks .mk').count() >= 2
        # ② 別の勉強会で、結果のファイルを選んで牌譜ごと取り込む
        await pg.goto('http://localhost:5173/sessions'); await pg.wait_for_selector('h2:has-text("勉強会")')
        await pg.click('button:has-text("新しい勉強会")'); await pg.fill('input[placeholder="例：押し引き"]', 'epsilonファイル'); await pg.click('button:has-text("作成")')
        await pg.click('.link-card:has-text("epsilonファイル")'); await pg.wait_for_selector('details.import[open] .epsilon-file input', state='attached')
        await pg.set_input_files('details.import .epsilon-file input', FILE)
        await pg.wait_for_selector('.toast:has-text("取り込みました")')
        out['file_toast'] = await pg.inner_text('.toast')
        out['file_saved'] = len(db['study_rounds']) == 20 and len(db['study_ai_reviews']) == 20 and db['study_ai_reviews'][-1]['report_url'] == f'epsilon:{RID}'
        # ③ 半荘の「AI解析を取り込む」からファイルを選ぶと、同じ結果を置き換える（増えない）
        await pg.click('button:has-text("AI解析")'); await pg.wait_for_selector('.naga-import .epsilon-file input', state='attached')
        await pg.set_input_files('.naga-import .epsilon-file input', FILE)
        await pg.wait_for_selector('.toast:has-text("に解析結果（")')
        out['attach_toast'] = await pg.inner_text('.toast')
        out['attach_ok'] = '10局' in out['attach_toast'] and len(db['study_ai_reviews']) == 20
        # ④ Googleドライブに置いた結果ファイルのリンクを貼っても付けられる（/api/epsilon?drive=… は偽装）
        await pg.click('button:has-text("AI解析")'); await pg.wait_for_selector('.naga-import input[type=url]')
        await pg.fill('.naga-import input[type=url]', 'https://drive.google.com/file/d/1e4Zcd11IYpDwXdF6OOfgdRoIwNrmuVTl/view?usp=drivesdk')
        async with pg.expect_request('**/api/epsilon?drive=1e4Zcd11IYpDwXdF6OOfgdRoIwNrmuVTl') as req:
            await pg.click('.naga-import button:has-text("取り込む")')
        await pg.wait_for_function('document.querySelector(".toast") && document.querySelector(".toast").textContent.includes("に解析結果（")')
        out['drive_ok'] = (await req.value) is not None
        # 解析の一覧では、ファイルから取り込んだものはリンクにしない
        r1 = db['study_rounds'][-1]
        await pg.goto(f'http://localhost:5173/rounds/{r1["id"]}'); await pg.click('button:has-text("解析")')
        await pg.wait_for_selector('.reviews li')
        li = pg.locator('.reviews li').first
        out['list_ok'] = 'ファイルから' in await li.inner_text() and await li.locator('a').count() == 0
        out['errors'] = errs
        await b.close()
    print(json.dumps({'ok': all(v is True for k, v in out.items() if k in ('saved', 'types', 'marks', 'file_saved', 'attach_ok', 'drive_ok', 'list_ok')) and not out['errors'], **out}, ensure_ascii=False))
asyncio.run(main())
