# 終局図の写真から「このまま入れて、副露はエディタで入れる」：鳴いた時期を入れずに写真のとおりエディタへ入れ、
# 副露はエディタの「鳴かれて河から消えた牌を鳴いた」で入れる。配牌の無い（手牌だけの）家でも、鳴いた後に切った牌を
# 河から指定でき、鳴かれた牌が相手の河の正しい位置へ動いて、元の局と同じ河になる（先に鳴いたものから入れる）。SHOTS=ディレクトリ で画面を保存
import asyncio, sys, os, json, re
sys.path.insert(0, os.path.dirname(__file__))
from playwright.async_api import async_playwright
from mock_supabase import db, open_app
SAMPLE = re.search(r"SAMPLE_URL = '([^']+)'", open('test/fixtures.ts').read()).group(1)
READ = json.load(open(os.path.join(os.path.dirname(__file__), 'photo-read.json')))
SHOTS = os.environ.get('SHOTS')
H = 'document.querySelector(".round-page > div:last-child").__paifuEditor'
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
        before = json.dumps(r['tenhou_json']['log'][0], ensure_ascii=False)
        r['tenhou_json'] = None
        await pg.goto(f'http://localhost:5173/rounds/{r["id"]}'); await pg.wait_for_selector('[data-act=clear]')

        await pg.click('.rb-acts button:has-text("写真")')
        await pg.fill('textarea[aria-label="読み取り結果を貼る"]', json.dumps(READ, ensure_ascii=False))
        await pg.click('button:has-text("貼った結果を読み込む")')
        await pg.wait_for_selector('text=読み取った終局図')
        # 結果だけ入れる（Cさんが Dさんからロン）。鳴いたあとの牌は入れない
        await pg.click('.photo-result button:has-text("ロン和了")')
        await pg.select_option('.photo-result label:has-text("和了した人") select', '2')
        await pg.select_option('.photo-result label:has-text("放銃した人") select', '3')
        await pg.click('button:has-text("このまま入れて、副露はエディタで入れる")')
        await pg.wait_for_selector('.photo-import', state='detached')
        await pg.wait_for_selector('.photo-todo')
        todo = await pg.inner_text('.photo-todo')
        out['todo'] = '私' in todo and 'Cさん' in todo and todo.count('チー') == 2
        st = await pg.evaluate(f'{H}.state()')
        out['as_is'] = [len(s['river']) for s in st['seats']] == [15, 15, 17, 17] and all(not s['melds'] for s in st['seats'])
        await shot(pg, 'asis-todo')

        async def call(caller, frm, tile, own, after):
            await pg.click(f'[data-act=pickseat][data-v="{caller}"]')
            await pg.click('[data-act=mode][data-v="meld"]')
            await pg.click(f'[data-act=extfrom][data-v="{frm}"]')
            await pg.click(f'[data-act=pal][data-t="{tile}"]')
            for t in own: await pg.click(f'[data-act=pal][data-t="{t}"]')
            await pg.dispatch_event(f'[data-act=river][data-seat="{caller}"][data-idx="{after}"]', 'click')
            note = await pg.evaluate('() => document.querySelector(".round-page > div:last-child").shadowRoot.querySelector(".aftercallnote")?.innerText ?? ""')
            await shot(pg, f'asis-call{caller}')
            await pg.click('[data-act=meldconfirm]')
            return note
        n2 = await call(2, 1, 24, [25, 26], 15)   # Cさん：私の 4p をチー、鳴いた後は16打目
        n1 = await call(1, 0, 27, [26, 28], 15)   # 私：Aさんの 7p をチー、鳴いた後は（4p が戻った河の）16打目
        out['notes'] = '16打目' in n1 and '16打目' in n2
        st = await pg.evaluate(f'{H}.state()')
        out['melds'] = [len(s['melds']) for s in st['seats']] == [0, 1, 1, 0]
        await pg.click('.rb-acts button:has-text("保存")')
        await pg.wait_for_timeout(1500)
        tj = db['study_rounds'][0].get('tenhou_json')
        got = json.loads(json.dumps(tj['log'][0], ensure_ascii=False)) if tj else None
        want = json.loads(before)
        # 配牌・ツモ順はランダムで補うので、捨て牌の並び（鳴き・ツモ切り印を除く）と結果の和了者で比べる
        # 河（鳴かれた牌の位置も）を比べる：ツモ切り（60）・立直（r）の印は除き、打牌の牌だけ
        def disc(log, k, take=None):
            out_ = []
            for i, x in enumerate(log[6 + 3 * k]):
                if x == 0: continue
                if x == 60: x = log[5 + 3 * k][i]
                out_.append(int(re.sub(r'\D', '', str(x))))
            return out_
        out['saved'] = bool(got) and all(disc(got, k) == disc(want, k) for k in range(4)) and got[-1][:3] == want[-1][:3][:1] + got[-1][1:3]
        if not out['saved']: print('got', json.dumps(got, ensure_ascii=False)[:600], '\nwant', before[:600])
        await shot(pg, 'asis-done', False)
        out['errs'] = errs
        await b.close()
    print(json.dumps(out, ensure_ascii=False))
asyncio.run(main())
