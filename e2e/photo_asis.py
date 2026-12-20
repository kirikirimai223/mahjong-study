# 終局図の写真から「このまま入れて、鳴いた時期はエディタで直す」：鳴いた時期を入れずに写真のとおりエディタへ入れる。
# 副露も入り、鳴かれた牌は仮に相手の河の最後に置かれる。配牌の無い（手牌だけの）家でも、鳴いた後に切った牌を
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
        # 入れたときの保存が1回失敗する：理由が出て、何も触らなくても保存し直す
        net = {'fail': True}
        async def once(route):
            if route.request.method == 'PATCH' and net.pop('fail', False): return await route.fulfill(status=500, json={'message': '試験の失敗'})
            await route.fallback()
        await ctx.route('**/rest/v1/study_rounds**', once)
        await pg.click('button:has-text("このまま入れて、鳴いた時期はエディタで直す")')
        await pg.wait_for_selector('.photo-import', state='detached')
        await pg.wait_for_selector('.flash:has-text("まだ保存できていません")'); await pg.evaluate("() => window.dispatchEvent(new Event('online'))")
        await pg.wait_for_selector('.pill.saved, .pill.done'); out['save_retried'] = any(s['melds'] for s in r['editor']['seats'])
        await pg.wait_for_selector('.photo-todo')
        todo = await pg.inner_text('.photo-todo')
        out['todo'] = '私' in todo and 'Cさん' in todo and todo.count('仮に') == 2
        st = await pg.evaluate(f'{H}.state()')
        # 副露も入る。鳴かれた牌は相手の河の最後（Dさんの河の最後はロン牌）
        out['as_is'] = [len(s['river']) for s in st['seats']] == [16, 16, 17, 17] and [len(s['melds']) for s in st['seats']] == [0, 1, 1, 0] \
            and st['seats'][0]['river'][-1] == {'tile': 27, 'calledBy': 1} and st['seats'][1]['river'][-1] == {'tile': 24, 'calledBy': 2}
        await shot(pg, 'asis-todo')

        async def call(caller, frm, tile, own, after):
            # 仮に置いた鳴かれた牌（相手の河の最後）をタップ → 鳴いた後に切った牌をタップ →「このチーのまま確定」
            await pg.click(f'[data-act=pickseat][data-v="{caller}"]')
            await pg.click('[data-act=mode][data-v="meld"]')
            st0 = await pg.evaluate(f'{H}.state()')
            last = len(st0['seats'][frm]['river']) - 1
            await pg.dispatch_event(f'[data-act=river][data-seat="{frm}"][data-idx="{last}"]', 'click')
            await pg.dispatch_event(f'[data-act=river][data-seat="{caller}"][data-idx="{after}"]', 'click')
            note = await pg.evaluate('() => document.querySelector(".round-page > div:last-child").shadowRoot.querySelector(".aftercallnote")?.innerText ?? ""')
            await shot(pg, f'asis-call{caller}')
            keep = await pg.inner_text('[data-act=meldconfirm]')
            await pg.click('[data-act=meldconfirm]')
            return note + keep
        n2 = await call(2, 1, 24, [25, 26], 15)   # Cさん：私の 4p をチー、鳴いた後は16打目
        n1 = await call(1, 0, 27, [26, 28], 15)   # 私：Aさんの 7p をチー、鳴いた後は（4p が戻った河の）16打目
        out['notes'] = '16打目' in n1 and '16打目' in n2 and 'このチーのまま確定' in n1 + n2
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
