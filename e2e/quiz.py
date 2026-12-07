# 何切る問題集：解析の悪手から出題 → 牌を選んで切る → 結果（AIの順位）→ 答えを保存 → あとで解く
import asyncio, sys, os, json, gzip, subprocess, tempfile
sys.path.insert(0, os.path.dirname(__file__))
from playwright.async_api import async_playwright
from mock_supabase import db, open_app, ME
RID = '01234567-89ab-cdef-0123-456789abcdef'
TMP = tempfile.mkdtemp(); FILE = os.path.join(TMP, f'{RID}.epsilon-reviewer.json.gz')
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
        await pg.click('button:has-text("新しい勉強会")'); await pg.fill('input[placeholder="例：押し引き"]', '鳴き判断'); await pg.click('button:has-text("作成")')
        await pg.wait_for_selector('.link-card:has-text("鳴き判断")')
        await pg.click('.link-card:has-text("鳴き判断")'); await pg.wait_for_selector('details.import[open] textarea')
        await pg.fill('details.import textarea', f'https://epsilon.example.com/?share={RID}')
        await pg.click('details.import button:has-text("取り込む")'); await pg.wait_for_selector('.toast:has-text("取り込みました")')
        await pg.click('nav a:has-text("何切る")'); await pg.wait_for_selector('.quiz-hand')
        out['question'] = await pg.locator('.qt').count() in (14, 11, 8, 5, 2)
        out['disabled_before'] = await pg.locator('.quiz-main').is_disabled()
        await pg.click('.qt >> nth=0'); await pg.click('.quiz-main'); await pg.wait_for_selector('.quiz-res')
        out['ranking'] = await pg.locator('.qb').count() >= 1
        out['best_marked'] = await pg.locator('.qt.best').count() == 1
        a = db['study_quiz_answers']
        out['saved'] = len(a) == 1 and a[0]['correct'] in (True, False) and a[0]['later'] is False and a[0]['picked'] is not None
        await pg.click('.quiz-main:has-text("次の問題")')
        if await pg.locator('.quiz-hand').count():
            await pg.click('button:has-text("あとで解く")'); await pg.wait_for_timeout(300)
            out['later'] = len(a) == 2 and a[1]['later'] is True and a[1]['picked'] is None
        if os.environ.get('SHOT'): await pg.screenshot(path=os.environ['SHOT'], full_page=True)
        out['errors'] = errs
        out['ok'] = all(v for k, v in out.items() if k != 'errors') and not errs
        print(json.dumps(out, ensure_ascii=False))
        await b.close()
asyncio.run(main())
