# 当日モード：勉強会から開く → 今の局の点数・結果・AIと分かれた打牌 → 次の局へ（勉強会の live_round_id が進む）→ 局の帯から選ぶ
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
        await pg.set_viewport_size({'width': 1280, 'height': 720})
        await pg.click('a:has-text("当日モード")'); await pg.wait_for_selector('.live-row')
        out['no_app_header'] = await pg.locator('header.top').count() == 0
        out['first'] = '東一局' in await pg.inner_text('.live-round')
        out['rows'] = await pg.locator('.live-row').count() == 4
        out['event'] = len(await pg.inner_text('.ev-head')) > 0
        await pg.wait_for_timeout(1500)
        if os.environ.get('SHOT'): await pg.screenshot(path=os.environ['SHOT'])
        out['no_wave_first'] = await pg.locator('.live-wave').count() == 0
        await pg.click('.live-next'); await pg.wait_for_timeout(300)
        out['wave'] = await pg.locator('.live-wave').count() == 1
        if os.environ.get('SHOT'): await pg.screenshot(path=os.environ['SHOT'].replace('.png', '-wave.png'))
        await pg.wait_for_timeout(400)
        ses = db['study_sessions'][0]
        rounds = sorted(db['study_rounds'], key=lambda r: (r['kyoku'], r['honba']))
        out['advanced'] = ses.get('live_round_id') == rounds[1]['id'] and '東二局' in await pg.inner_text('.live-round')
        await pg.click('.tl >> nth=4'); await pg.wait_for_timeout(700)
        out['picked'] = ses.get('live_round_id') == rounds[4]['id']
        await pg.click('.live-prev'); await pg.wait_for_timeout(500)
        out['prev'] = ses.get('live_round_id') == rounds[3]['id']
        # 別の端末で進めたことにして、読み直すと追う
        ses['live_round_id'] = rounds[6]['id']
        await pg.reload(); await pg.wait_for_selector('.live-row')
        out['follows'] = rounds[6]['label'].split(' ')[0] in await pg.inner_text('.live-round')
        errs[:] = [e for e in errs if 'WebSocket' not in e and 'realtime' not in e.lower()]
        out['errors'] = errs
        out['ok'] = all(v for k, v in out.items() if k != 'errors') and not errs
        print(json.dumps(out, ensure_ascii=False))
        await b.close()
asyncio.run(main())
