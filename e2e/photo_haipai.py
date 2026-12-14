# 終局図の写真から「このまま入れて」作った局に、あとから開始時の手牌（配牌）を入れる。
# 写真の手牌があるので、ツモは計算で決まる：手牌に「?」が出ず、写真の手牌がそのまま今の手牌として出る。
# 写真の手牌・河と合わない配牌を入れたときは、どの牌が合わないかを入力チェックで知らせる。SHOTS=ディレクトリ で画面を保存
import asyncio, sys, os, json, re
sys.path.insert(0, os.path.dirname(__file__))
from playwright.async_api import async_playwright
from mock_supabase import db, open_app
SAMPLE = re.search(r"SAMPLE_URL = '([^']+)'", open('test/fixtures.ts').read()).group(1)
READ = json.load(open(os.path.join(os.path.dirname(__file__), 'photo-read.json')))
SHOTS = os.environ.get('SHOTS')
H = 'document.querySelector(".round-page > div:last-child").__paifuEditor'
SR = 'document.querySelector(".round-page > div:last-child").shadowRoot'
async def shot(pg, name, full=True):
    if SHOTS: await pg.screenshot(path=os.path.join(SHOTS, name + '.png'), full_page=full)
async def main():
    out = {}
    async with async_playwright() as p:
        b, ctx, pg, errs = await open_app(p)
        await pg.click('button:has-text("新しい勉強会")'); await pg.fill('input[placeholder="例：押し引き"]', 't'); await pg.click('button:has-text("作成")')
        await pg.click('.link-card'); await pg.wait_for_selector('details.import[open] textarea')
        await pg.fill('details.import textarea', SAMPLE)
        await pg.click('details.import button:has-text("取り込む")'); await pg.wait_for_selector('.toast')
        r = db['study_rounds'][0]
        log = r['tenhou_json']['log'][0]
        haipai0 = log[4]
        r['tenhou_json'] = None
        await pg.goto(f'http://localhost:5173/rounds/{r["id"]}'); await pg.wait_for_selector('[data-act=clear]')
        await pg.click('.rb-acts button:has-text("写真")')
        await pg.fill('textarea[aria-label="読み取り結果を貼る"]', json.dumps(READ, ensure_ascii=False))
        await pg.click('button:has-text("貼った結果を読み込む")')
        await pg.wait_for_selector('text=読み取った終局図')
        await pg.click('.photo-result button:has-text("ロン和了")')
        await pg.select_option('.photo-result label:has-text("和了した人") select', '2')
        await pg.select_option('.photo-result label:has-text("放銃した人") select', '3')
        await pg.click('button:has-text("このまま入れて、鳴いた時期はエディタで直す")')
        await pg.wait_for_selector('.photo-import', state='detached')
        st = await pg.evaluate(f'{H}.state()')
        final0 = sorted(st['seats'][0]['hand'])

        async def set_haipai(tiles):
            # パレットで1枚ずつ入れる代わりに、状態に直接入れて描き直す（私の手牌の欄を開いて戻す）
            await pg.evaluate(f'(t) => {{ {H}.state().seats[0].haipai = t; }}', tiles)
            await pg.click('[data-act=pickseat][data-v="0"]')
            await pg.click('[data-act=mode][data-v="hand"]')
            await pg.click('[data-act=mode][data-v="river"]')

        async def hand_row():
            return await pg.evaluate(f'''() => {{
              const z = {SR}.querySelector('.hand-zone[data-seat="0"]');
              return {{ unknown: z.querySelectorAll('.unknown').length, tiles: [...z.querySelectorAll('[data-act=cut],[data-act=hand]')].map((e) => Number(e.dataset.t ?? -1)) }};
            }}''')

        # 本当の配牌：写真の手牌がそのまま出て、「?」は無い
        await set_haipai(haipai0)
        row = await hand_row()
        out['no_unknown'] = row['unknown'] == 0
        out['shows_final'] = sorted(row['tiles']) == final0 if all(t >= 0 for t in row['tiles']) else row
        issues = await pg.evaluate(f'() => {SR}.querySelector(".issues")?.innerText ?? ""')
        out['no_error'] = '要確認' not in issues
        if not out['no_error']: print(issues)
        await shot(pg, 'haipai-ok')
        await pg.click('.rb-acts button:has-text("保存")')
        await pg.wait_for_timeout(1500)
        tj = db['study_rounds'][0].get('tenhou_json')
        out['saved'] = bool(tj) and sorted(tj['log'][0][4]) == sorted(haipai0)

        # 写真と合わない配牌：合わない牌を名指しで知らせる
        bad = list(haipai0)
        bad[0] = 47 if bad[0] != 47 else 46
        await set_haipai(bad)
        issues = await pg.evaluate(f'() => {SR}.querySelector(".issues")?.innerText ?? ""')
        out['bad_issue'] = '写真' in issues or issues
        await shot(pg, 'haipai-bad')

        # 写真に写っていなくてランダムで補った手牌：配牌を入れたら使わない。「?」はツモの抜けで、タップで埋められる
        await pg.evaluate(f'() => {{ {H}.state().seats[0].handGuessed = true; }}')
        await set_haipai(haipai0)
        row = await hand_row()
        out['guessed_unknown'] = row['unknown'] > 0
        issues = await pg.evaluate(f'() => {SR}.querySelector(".issues")?.innerText ?? ""')
        out['guessed_no_error'] = '要確認' not in issues or issues
        await pg.evaluate(f'() => {SR}.querySelector(\'.hand-zone[data-seat="0"] .unknown\').click()')
        toast = await pg.evaluate(f'() => {SR}.textContent')
        out['guessed_fill'] = '打目の前にツモった牌' in toast
        await shot(pg, 'haipai-guessed')
        out['errs'] = errs
        await b.close()
    print(json.dumps(out, ensure_ascii=False))
asyncio.run(main())
