# ホームの「今日の局」：少し前の勉強会の解析から、AI と分かれた局をカードの輪で出す → 横のカードで回る → 正面のカードで何切るに進み、その問題から始まる
# SHOTS=ディレクトリ を付けると途中の画面を保存する
import asyncio, sys, os, json, gzip, subprocess, tempfile, datetime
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
        await ctx.route('**/api/epsilon**', lambda route: route.fulfill(json=DOC))
        for title in ['押し引き', '鳴き判断']:
            await pg.click('button:has-text("新しい勉強会")'); await pg.fill('input[placeholder="例：押し引き"]', title); await pg.click('button:has-text("作成")')
            await pg.wait_for_selector(f'.link-card:has-text("{title}")')
            await pg.click(f'.link-card:has-text("{title}")'); await pg.wait_for_selector('details.import[open] textarea')
            await pg.fill('details.import textarea', f'https://epsilon.example.com/?share={RID}')
            await pg.click('details.import button:has-text("取り込む")'); await pg.wait_for_selector('.toast:has-text("取り込みました")')
            await pg.goto('http://localhost:5173/sessions'); await pg.wait_for_selector('h2:has-text("勉強会")')
        today = datetime.date.fromisoformat(await pg.evaluate("(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; })()"))
        s = {x['title']: x for x in db['study_sessions']}
        s['押し引き']['held_on'] = (today - datetime.timedelta(days=7)).isoformat()
        s['鳴き判断']['held_on'] = (today - datetime.timedelta(days=3)).isoformat()
        await pg.goto('http://localhost:5173/'); await pg.wait_for_selector('.today-card')
        await pg.wait_for_timeout(800); await shot(pg, 'today')
        out['two_cards'] = await pg.locator('.today-card').count() == 2
        out['first_is_3days'] = '3日前' in await pg.inner_text('.today-card.on') and '鳴き判断' in await pg.inner_text('.today-card.on')
        await pg.click('.today-nav button[aria-label="次の局"]'); await pg.wait_for_timeout(800)
        out['rotates'] = '1週間前' in await pg.inner_text('.today-card.on')
        await shot(pg, 'today-2')
        hand = await pg.locator('.today-card.on .tc-hand .tile').count()
        await pg.click('.today-card.on'); await pg.wait_for_selector('.quiz-hand')
        out['to_quiz'] = '/quiz?q=' in pg.url
        out['same_question'] = await pg.locator('.qt').count() == hand
        out['errors'] = errs
        await b.close()
    print(json.dumps({'ok': all(v is True for k, v in out.items() if k != 'errors') and not out['errors'], **out}, ensure_ascii=False))
asyncio.run(main())
