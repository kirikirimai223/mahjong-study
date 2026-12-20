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

        # 副露のある家（Cさん）に配牌を入れてから、その副露を消す：鳴きに使った牌は手牌に戻り、河の牌も消えない
        await pg.evaluate(f'(t) => {{ {H}.state().seats[2].haipai = t; }}', log[4 + 3 * 2])
        await pg.click('[data-act=pickseat][data-v="2"]'); await pg.click('[data-act=mode][data-v="river"]')
        st = await pg.evaluate(f'{H}.state()')
        c = st['seats'][2]; meld = c['melds'][0]; river_n = len(c['river'])
        await pg.evaluate(f'() => {SR}.querySelector(\'.meld[data-seat="2"][data-idx="0"]\').click()')
        await pg.evaluate(f'() => {SR}.querySelector(\'[data-act=delmeld]\').click()')
        st = await pg.evaluate(f'{H}.state()')
        c2 = st['seats'][2]
        out['unmeld_hand'] = len(c2['melds']) == 0 and sorted(c2['hand']) == sorted(c['hand'] + meld['own'])
        out['unmeld_river'] = len(c2['river']) == river_n
        await pg.click('[data-act=pickseat][data-v="2"]'); await pg.click('[data-act=mode][data-v="river"]')
        z = await pg.evaluate(f'() => {SR}.querySelectorAll(\'.hand-zone[data-seat="2"] .unknown\').length')
        # 鳴いた牌（相手の河の牌）の分だけ1枚足りない。鳴き直せば埋まる
        out['unmeld_unknown'] = z == 1
        await shot(pg, 'haipai-unmeld')
        # 鳴き直す：鳴かれた牌をタップ → 手牌から使う牌を選ぶ →「チーで確定」→ 鳴いた後に切った牌（そのまま）
        await pg.click('[data-act=mode][data-v="meld"]')
        await pg.dispatch_event(f'[data-act=river][data-seat="{meld["from"]}"][data-idx="{meld["riverIndex"]}"]', 'click')
        for t in meld['own']:
            await pg.evaluate(f'(t) => {{ const z = {SR}.querySelector(\'.hand-zone[data-seat="2"]\'); [...z.querySelectorAll(\'[data-act=mpick]:not(.picked)\')].find((e) => Number(e.dataset.t) === t).click(); }}', t)
        await pg.click('[data-act=meldconfirm]')
        st = await pg.evaluate(f'{H}.state()')
        c3 = st['seats'][2]
        out['remeld'] = len(c3['melds']) == 1 and sorted(c3['hand']) == sorted(c['hand'])
        issues = await pg.evaluate(f'() => {SR}.querySelector(".issues")?.innerText ?? ""')
        out['remeld_clean'] = '要確認' not in issues or issues

        # 前の版で副露を消して、手牌が足りなくなったデータ：「?」をタップしてパレットで埋められる
        lost = sorted(c['hand'])[:3]
        await pg.evaluate(f'(n) => {{ const b = {H}.state().seats[2]; b.hand = b.hand.slice().sort((a, z) => a - z).slice(n); }}', 3)
        await pg.click('[data-act=pickseat][data-v="2"]'); await pg.click('[data-act=mode][data-v="river"]')
        await pg.evaluate(f'() => {SR}.querySelector(\'.hand-zone[data-seat="2"] .unknown\').click()')
        for t in lost:
            await pg.click(f'[data-act=pal][data-t="{t}"]'); await pg.wait_for_timeout(100)
        st = await pg.evaluate(f'{H}.state()')
        out['refill'] = sorted(st['seats'][2]['hand']) == sorted(c['hand'])

        # 配牌にある牌を、その家の河に入れ直す（打牌の入れ忘れ）：卓の牌は増えないので、4枚見えていてもパレットで選べる
        # 実際の局：北家の配牌の西・五萬（西はポンで3枚、五萬はドラ表示と東家の手牌で3枚見えている）
        case = json.loads(r"""[{"hand": [15, 15, 16, 17, 18, 19, 25, 26, 34, 35, 36, 37, 38], "melds": [], "river": [{"tile": 39}, {"tile": 43, "calledBy": 2}, {"tile": 29}, {"tile": 44}, {"tile": 32}, {"tile": 41}, {"tile": 27}, {"tile": 45}, {"tile": 21, "calledBy": 2}, {"draw": 45, "tile": 45, "tsumogiri": true}], "haipai": [15, 16, 17, 18, 32, 34, 36, 38, 39, 41, 44, 45, 45]}, {"hand": [14, 22, 23, 24, 24, 24, 33, 34, 35, 36, 38, 42, 42], "melds": [], "river": [{"tile": 29}, {"tile": 11}, {"tile": 19}, {"tile": 46}, {"tile": 46}, {"tile": 26}], "haipai": [14, 22, 23, 24, 24, 24, 33, 34, 35, 36, 38, 42, 42]}, {"hand": [16, 17, 18, 32, 34, 42, 42], "melds": [{"own": [43, 43], "from": 0, "kind": "pon", "called": 43, "riverIndex": 1}, {"own": [21, 21], "from": 0, "kind": "pon", "called": 21, "riverIndex": 8}], "river": [{"tile": 11}, {"tile": 31, "tsumogiri": false}, {"tile": 26}, {"tile": 25}, {"tile": 41}, {"tile": 38, "tsumogiri": false}, {"tile": 29, "calledBy": 3}, {"tile": 22, "tsumogiri": false}], "haipai": [16, 17, 18, 21, 21, 22, 32, 34, 38, 42, 42, 43, 43]}, {"hand": [44, 44, 44, 21, 22, 23, 45, 47, 47, 47], "melds": [{"own": [27, 28], "from": 2, "kind": "chi", "called": 29, "riverIndex": 6}], "river": [{"tile": 11}, {"tile": 39}, {"tile": 14}, {"tile": 34}, {"tile": 35}, {"tile": 15}, {"tile": 25}], "haipai": [11, 14, 15, 25, 34, 35, 39, 43, 44, 44, 44, 47, 47]}]""")
        case[3]['river'].pop(5)
        await pg.evaluate(f'(s) => {{ const st = {H}.state(); st.seats = s; st.rule = {{ disp: "般南喰", aka: 0 }}; st.setup.doraIndicators = [15]; }}', case)
        await pg.click('[data-act=pickseat][data-v="3"]'); await pg.click('[data-act=mode][data-v="river"]')
        await pg.dispatch_event('[data-act=river][data-seat="3"][data-idx="5"]', 'click')
        await pg.click('[data-act=moreriver]'); await pg.click('[data-act=rinsert][data-v="before"]')
        dis = await pg.evaluate('() => [15, 43, 44].map((t) => document.querySelector(".round-page > div:last-child").shadowRoot.querySelector(`[data-act=pal][data-t="${t}"]`).disabled)')
        out['river_slot'] = dis == [False, False, True] or dis  # 北は北家の手に3枚・東家の河に1枚で、配牌の3枚より多く置くことになるので選べない
        await pg.click('[data-act=pal][data-t="43"]')
        st = await pg.evaluate(f'{H}.state()')
        out['river_insert'] = st['seats'][3]['river'][5]['tile'] == 43

        # 写真の手牌（終局の手牌）の牌を削除・差し替え・追加できる（実際の局：配牌12枚・写真の手牌13枚）
        case2 = json.loads(json.dumps(case)); case2[0]['haipai'] = case2[0]['haipai'][:12]
        case2[0]['hand'] = [15, 15, 16, 17, 18, 25, 26, 34, 35, 36, 37, 38, 45]
        await pg.evaluate(f'(s) => {{ const st = {H}.state(); st.seats = s; }}', case2)
        await pg.click('[data-act=pickseat][data-v="0"]'); await pg.click('[data-act=mode][data-v="hand"]')
        await pg.click('[data-act=htarget][data-v="hand"]')
        await pg.dispatch_event('[data-act=hand][data-seat="0"][data-idx="12"]', 'click')
        await shot(pg, 'final-hand-selected')
        await pg.click('[data-act=delhand]')
        st = await pg.evaluate(f'{H}.state()')
        out['final_delete'] = st['seats'][0]['hand'] == case2[0]['hand'][:12] and len(st['seats'][0]['haipai']) == 12
        await pg.dispatch_event('[data-act=hand][data-seat="0"][data-idx="0"]', 'click')
        await pg.click('[data-act=pal][data-t="19"]')
        st = await pg.evaluate(f'{H}.state()')
        out['final_replace'] = sorted(st['seats'][0]['hand']) == sorted([19] + case2[0]['hand'][1:12]) or st['seats'][0]['hand']
        await pg.click('[data-act=pal][data-t="45"]')
        st = await pg.evaluate(f'{H}.state()')
        out['final_add'] = len(st['seats'][0]['hand']) == 13 and 45 in st['seats'][0]['hand']
        # 開始時の手牌に戻すと配牌を直せる
        await pg.click('[data-act=htarget][data-v="haipai"]')
        await pg.dispatch_event('[data-act=hand][data-seat="0"][data-idx="0"]', 'click')
        await pg.click('[data-act=delhand]')
        st = await pg.evaluate(f'{H}.state()')
        out['haipai_delete'] = len(st['seats'][0]['haipai']) == 11 and len(st['seats'][0]['hand']) == 13
        await shot(pg, 'final-hand-edit')
        # 操作を続けても、エディタの作りの約束（副露と河の対応・5枚目がない など）は崩れていない
        inv = await pg.evaluate(f'{H}.invariants()')
        out['invariants'] = inv == [] or inv
        out['errs'] = errs
        await b.close()
    print(json.dumps(out, ensure_ascii=False))
asyncio.run(main())
