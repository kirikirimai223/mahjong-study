# プレイヤー別スタッツと名寄せ：epsilonの見本（半荘10局・解析つき）を取り込み、プレイヤー一覧 → 2つの名前を同一人物にまとめる
# → その人のスタッツとモデルごとの一致率・悪手率・判定率 → 名前を外す、までを通す
import asyncio, sys, os, json, gzip, subprocess, tempfile
sys.path.insert(0, os.path.dirname(__file__))
from playwright.async_api import async_playwright
from mock_supabase import db, open_app
db['study_players'] = []; db['study_player_aliases'] = []
RID = '01234567-89ab-cdef-0123-456789abcdef'
TMP = tempfile.mkdtemp()
FILE = os.path.join(TMP, f'{RID}.epsilon-reviewer.json.gz')
GEN = f"""import {{ toEpsilon, miai }} from '{os.path.abspath('test/epsilonFixture.ts')}';
import {{ gzipSync }} from 'node:zlib'; import {{ writeFileSync }} from 'node:fs';
writeFileSync({json.dumps(FILE)}, gzipSync(JSON.stringify(toEpsilon(miai, 0.1))));"""
open(os.path.join(TMP, 'gen.mts'), 'w').write(GEN)
subprocess.run(['node', os.path.join(TMP, 'gen.mts')], check=True)
DOC = json.loads(gzip.decompress(open(FILE, 'rb').read()))
SHOT = os.environ.get('SHOT')

async def main():
    out = {}
    async with async_playwright() as p:
        b, ctx, pg, errs = await open_app(p)
        await ctx.route('**/api/epsilon**', lambda route: route.fulfill(json=DOC))
        await pg.click('button:has-text("新しい勉強会")'); await pg.fill('input[placeholder="例：押し引き"]', 'スタッツ'); await pg.click('button:has-text("作成")')
        await pg.click('.link-card'); await pg.wait_for_selector('details.import[open] textarea')
        await pg.fill('details.import textarea', f'https://epsilon.example.com/?share={RID}')
        await pg.click('details.import button:has-text("取り込む")')
        await pg.wait_for_selector('.toast:has-text("取り込みました")')
        names = db['study_rounds'][0]['tenhou_json']['name']
        # ① 一覧：4人が並ぶ（解析済みの局だけ）
        await pg.click('.tabbar a:has-text("成績")'); await pg.wait_for_selector('.player-row')
        out['four_rows'] = await pg.locator('.player-row').count() == 4
        # ② 2つの名前を選んで、同一人物にまとめる
        await pg.locator('.player-row', has_text=names[0]).locator('input[type=checkbox]').check()
        await pg.locator('.player-row', has_text=names[1]).locator('input[type=checkbox]').check()
        await pg.fill('.merge-bar input', 'まとめ太郎')
        await pg.click('button:has-text("同一人物としてまとめる")')
        await pg.wait_for_selector('.flash-inline:has-text("まとめました")')
        out['merged_rows'] = await pg.locator('.player-row').count() == 3
        out['saved'] = [p['name'] for p in db['study_players']] == ['まとめ太郎'] and sorted(a['alias'] for a in db['study_player_aliases']) == sorted(names[:2])
        # ③ その人のスタッツ（2家ぶん＝20局）とモデルの表
        await pg.click('.player-row:has-text("まとめ太郎") a'); await pg.wait_for_selector('table.stats')
        body = await pg.inner_text('main')
        out['rounds'] = '1 半荘（20 局）' in body
        out['sections'] = all(s in body for s in ['和了率', '流局時聴牌率', '先制率', '良形率', '放銃時', '判定率'])
        out['ai_rows'] = await pg.locator('table.stats.ai tbody tr').count() >= 1
        # 弱点レポート（場面ごとの悪手率）と雀風（4つの軸）
        out['weakness'] = all(s in body for s in ['弱点レポート', '他家の立直のあと', 'オーラス', '雀風', '押し引き', '手の進め方'])
        out['weak_bars'] = await pg.locator('.weak-bars li').count() == 8 and await pg.locator('.weak-axis').count() == 4
        if SHOT: await pg.screenshot(path=SHOT, full_page=True)
        # ④ 名前を1つ外すと10局に戻る
        await pg.locator('.chip-static', has_text=names[1]).locator('button').click()
        await pg.wait_for_selector('main:has-text("1 半荘（10 局）")')
        out['removed'] = len(db['study_player_aliases']) == 1
        out['errors'] = errs
        await b.close()
    print(json.dumps({'ok': all(v is True for k, v in out.items() if k != 'errors') and not out['errors'], **out}, ensure_ascii=False))
asyncio.run(main())
