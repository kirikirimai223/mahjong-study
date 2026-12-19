# 宿題：右下の「＋」で足す → 終わったことにする（ぜんぶ終わると祝う）→ 戻す → 振り返りの局面から「宿題にする」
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
        # ① 足す
        await pg.click('nav a:has-text("宿題")'); await pg.wait_for_selector('.fab')
        await pg.click('.fab'); await pg.fill('.sheet input[required]', '牌効率の本を1章読む'); await pg.click('.sheet button.chip:has-text("読むもの")')
        await pg.click('.sheet button.primary'); await pg.wait_for_selector('.hw-item:has-text("牌効率の本")')
        h = db['study_homework']
        out['added'] = len(h) == 1 and h[0]['tag'] == '読むもの' and h[0]['session_id'] == db['study_sessions'][0]['id']
        out['count0'] = '0/1' in await pg.inner_text('.hw-sub')
        # ② 終わったことにする → 祝う
        await pg.click('.hw-check'); await pg.wait_for_selector('.hw-all')
        await pg.wait_for_timeout(300)
        out['done_saved'] = [(d['homework_id'], d['member_id']) for d in db['study_homework_done']] == [(h[0]['id'], ME)]
        out['count1'] = '1/1' in await pg.inner_text('.hw-sub')
        # ③ 戻す
        await pg.click('.hw-check'); await pg.wait_for_timeout(900)
        out['undone'] = db['study_homework_done'] == [] and await pg.locator('.hw-all').count() == 0
        # ④ 振り返りの局面から
        await pg.click('nav a:has-text("勉強会")'); await pg.click('.link-card:has-text("鳴き判断")'); await pg.wait_for_selector('details.import[open] textarea')
        await pg.fill('details.import textarea', f'https://epsilon.example.com/?share={RID}')
        await pg.click('details.import button:has-text("取り込む")'); await pg.wait_for_selector('.toast:has-text("取り込みました")')
        await pg.click('.rounds li >> nth=0 >> a:has-text("振り返り")'); await pg.wait_for_selector('.notes')
        await pg.click('.notes >> nth=0 >> button:has-text("宿題にする")'); await pg.wait_for_timeout(400)
        out['from_review'] = len(h) == 2 and h[1]['round_id'] is not None and h[1]['position_key'] is not None and h[1]['title'].endswith('を考えてくる')
        # 振り返りの画面には下のメニューが無いので、宿題の画面を直接開く
        await pg.goto('http://localhost:5173/homework'); await pg.wait_for_selector('.hw-item >> nth=1')
        out['link'] = await pg.locator('.hw-item a:has-text("局面を開く")').count() == 1
        out['errors'] = errs
        out['ok'] = all(v for k, v in out.items() if k != 'errors') and not errs
        print(json.dumps(out, ensure_ascii=False))
        await b.close()
asyncio.run(main())
