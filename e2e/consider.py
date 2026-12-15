# 検討ノート：迷った2つの打牌をAIの評価と簡易シミュレーションで比べ、もしもで手牌・点数を変え、考えを書いて Claude に相談し、ノートに残す
# （レポートは test/naga-eval-report.json.gz の東3局、/api/naga-report と /api/consult は偽装）。SHOTS=ディレクトリ で途中の画面を保存
import asyncio, sys, os, json, gzip
sys.path.insert(0, os.path.dirname(__file__))
from playwright.async_api import async_playwright
from mock_supabase import db, open_app
REPORT = json.loads(gzip.decompress(open(os.path.join(os.path.dirname(__file__), '..', 'test', 'naga-eval-report.json.gz'), 'rb').read()))
RID = 'b8474075945090000000000000000000v2_2'
LOG = [[[2,0,0],[22200,17600,42500,17700],[39],[],[11,12,13,14,18,18,52,28,35,53,42,42,46],[26,15,16,14,43,22,"1818p18",24],[46,28,42,42,60,11,22],[12,13,17,17,18,22,23,25,37,43,43,43,44],[24,47,45,34,46,15,41],[44,60,60,37,60,18,22],[51,16,19,26,27,34,36,41,41,42,44,45,47],[22,13,24,22,17,38,29],[42,44,19,13,24,45,22],[12,14,19,19,26,28,31,32,32,33,37,44,45],[27,18,36,37,35,36,31],[44,45,18,32,"r37",60,60],["和了",[5000,-1000,-2000,-1000],[0,0,0,"30符3飜1000-2000点","断幺九(1飜)","赤ドラ(2飜)"]]]]
NAMES = ['Aさん', 'Bさん', 'Cさん', 'Dさん']
async def main():
    out = {}
    async with async_playwright() as p:
        b, ctx, pg, errs = await open_app(p)
        async def api(route): await route.fulfill(json=REPORT)
        await ctx.route('**/api/naga-report**', api)
        await pg.click('button:has-text("新しい勉強会")'); await pg.fill('input[placeholder="例：押し引き"]', '検討ノート'); await pg.click('button:has-text("作成")')
        await pg.click('.link-card'); await pg.click('button:has-text("新しい半荘")'); await pg.click('button:has-text("作って東一局を入力")')
        await pg.wait_for_url('**/rounds/*'); await pg.wait_for_selector('.round-page')
        r = db['study_rounds'][0]
        r.update({'kyoku': 2, 'honba': 0, 'label': '東3局', 'tenhou_json': {'title': ['', ''], 'name': NAMES, 'rule': {'disp': '般南喰赤', 'aka': 1}, 'log': LOG}})
        r['editor']['names'] = NAMES
        await pg.reload(); await pg.wait_for_selector('.round-page')
        await pg.click('.roundbar button:has-text("解析")')
        await pg.fill('.reviews input[type=url]', f'https://naga.dmv.nico/htmls/report_viewer_v2.html?report_id={RID}&tw=3')
        await pg.click('.reviews button:has-text("追加")')
        await pg.wait_for_selector('.reviews p.small:has-text("取り込みました")')
        row = db['study_ai_reviews'][0]
        out['import'] = row['naga']['kyoku']['lossUnit'] == ['段位pt', '段位pt', 'pt（+90/+10/-30/-70）']
        rid = r['id']
        sent = {}
        async def consult(route):
            sent['prompt'] = json.loads(route.request.post_data)['prompt']
            await route.fulfill(json={'text': '## 本人の考えについて\n- 下家の立直への安全度を重く見た点は妥当です。\n- ただし受け入れが4枚減ります。'})
        await ctx.route('**/api/consult', consult)
        shots = os.environ.get('SHOTS')
        async def shot(name, sel='.consider-card'):
            if shots:
                await pg.wait_for_timeout(400)
                await pg.locator(sel).screenshot(path=os.path.join(shots, name))
        # Dさん（北家）の5打目（立直宣言の7索）
        await pg.goto(f'http://localhost:5173/rounds/{rid}/review?p=3-4'); await pg.wait_for_selector('.naga')
        if shots: await pg.add_style_tag(content='.top{display:none !important}')
        await pg.click('.consider-card summary')
        await pg.wait_for_selector('.cn-table tr.strong')
        t = await pg.inner_text('.cn-table')
        out['ai_rows'] = all(x in t for x in ['ニシキ', 'アナンタ', 'ウロボロス'])
        out['sim_rows'] = all(x in t for x in ['和了率', '放銃率', '局収支'])
        cands = await pg.inner_text('.cn-cands')
        out['cands'] = 'A' in cands and 'B' in cands and '立直' in cands
        await shot('consider_compare.png')
        # 半荘まで
        await pg.select_option('.cn-run select >> nth=0', 'hanchan')
        await pg.wait_for_selector('.cn-table tr:has-text("平均着順")')
        out['hanchan'] = 'トップ率' in await pg.inner_text('.cn-table')
        # B を手牌から選び直す
        await pg.click('.cn-modes button:has-text("Bを選ぶ")')
        await pg.click('.cn-hand .cn-t >> nth=0')
        await pg.wait_for_timeout(400)
        out['pick_b'] = await pg.locator('.cn-hand .cn-t >> nth=0').locator('.tb').count() == 1
        # もしも：手牌の1枚目を入れ替える → AIの評価は出さず、試算はやり直す
        before = await pg.inner_text('.cn-table')
        await pg.click('.cn-modes button:has-text("牌を入れ替える")')
        await pg.click('.cn-hand .cn-t >> nth=1')
        await pg.click('.cn-palette .cn-p >> nth=30')
        await pg.wait_for_timeout(500)
        t2 = await pg.inner_text('.consider')
        out['whatif_hand'] = 'もしもの局面' in t2 and '手牌を変えたので' in t2
        out['fits_whatif'] = await pg.evaluate("() => document.querySelector('.consider-card').scrollWidth <= document.querySelector('.consider-card').clientWidth + 1")
        # 点数を変える
        await pg.click('.cn-whatif summary')
        await pg.fill('.cn-scores input >> nth=3', '8000')
        await pg.wait_for_timeout(500)
        out['whatif_score'] = '点数を' in await pg.inner_text('.cn-changed')
        await shot('consider_whatif.png')
        await pg.click('.cn-changed button:has-text("元に戻す")')
        await pg.wait_for_timeout(300)
        out['reset'] = await pg.locator('.cn-changed').count() == 0
        # 考えを書いて相談
        await pg.fill('.cn-consult textarea', '推奨は立直だが、下家の仕掛けが怖いのでダマにした方が良いと思った')
        await pg.click('.cn-consult button:has-text("Claude に相談する")')
        await pg.wait_for_selector('.cn-answer')
        ans = await pg.input_value('.cn-answer')
        p = sent.get('prompt', '')
        out['consult'] = '受け入れ' in ans and '下家の仕掛けが怖い' in p and '東3局' in p and 'ウロボロス' in p and '簡易シミュレーション' in p
        await shot('consider_consult.png')
        # ノートに残す → この局面のコメント
        await pg.click('.cn-consult button:has-text("ノートに残す")')
        await pg.wait_for_selector('.cn-consult small:has-text("残しました")')
        cs = db['study_comments']
        out['saved'] = len(cs) == 1 and cs[0]['body'].startswith('【検討ノート】') and '下家の仕掛け' in cs[0]['body'] and cs[0]['tags'] == ['検討ノート']
        await pg.wait_for_selector('.comments li:has-text("検討ノート")')
        # 無料：Claude のアプリで相談（文をコピー）
        await ctx.grant_permissions(['clipboard-read', 'clipboard-write'])
        await pg.click('.cn-consult button:has-text("Claude のアプリで相談")')
        await pg.wait_for_selector('.cn-consult button:has-text("コピーしました")')
        clip = await pg.evaluate('navigator.clipboard.readText()')
        out['copy'] = '本人の考え' in clip and '下家の仕掛け' in clip
        # 狭い画面で横にはみ出さない
        w = await pg.evaluate("() => document.querySelector('.consider-card').scrollWidth <= document.querySelector('.consider-card').clientWidth + 1")
        out['fits'] = w
        out['errors'] = errs
        await b.close()
    print(json.dumps(out, ensure_ascii=False, indent=1))
    ok = all(v for k, v in out.items() if k != 'errors') and not out['errors']
    sys.exit(0 if ok else 1)

asyncio.run(main())
