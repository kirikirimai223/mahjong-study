# 振り返りの「表示：Miai風」：Miaiの第一候補と実際の打牌のカード、守備（放銃率）・攻撃（和了率）の表、内訳
# Miai の解析（期待値・和了率・放銃率つき。東1・東2局だけに縮めた本物）を偽装した /api/miai で取り込む
import asyncio, sys, os, json, gzip
sys.path.insert(0, os.path.dirname(__file__))
from playwright.async_api import async_playwright
from mock_supabase import db, open_app
RES = json.loads(gzip.decompress(open('test/miai-full-review.json.gz', 'rb').read()))
GID = RES['id']
SHOTS = os.environ.get('SHOTS')
async def main():
    out = {}
    async with async_playwright() as p:
        b, ctx, pg, errs = await open_app(p)
        await ctx.route('**/api/miai**', lambda route: route.fulfill(json=RES))
        await pg.click('button:has-text("新しい勉強会")'); await pg.fill('input[placeholder="例：押し引き"]', 'Miai風'); await pg.click('button:has-text("作成")')
        await pg.click('.link-card'); await pg.wait_for_selector('details.import[open] textarea')
        await pg.fill('details.import textarea', f'https://riichi.miai.moe/r/{GID}')
        await pg.click('details.import button:has-text("取り込む")')
        await pg.wait_for_selector('.toast:has-text("取り込みました")')
        r0 = next(x for x in db['study_rounds'] if x['kyoku'] == 0 and x['honba'] == 0)
        d = next(x for x in db['study_ai_reviews'] if x['round_id'] == r0['id'])['naga']['kyoku']['decisions']
        out['stored'] = all('miai' in x for x in d)
        # 南家（kirigiri）の6打目：Miai は 7萬、実際は 5索（不一致）
        await pg.goto(f'http://localhost:5173/rounds/{r0["id"]}/review?p=1-5'); await pg.wait_for_selector('.naga')
        await pg.select_option('select[aria-label="評価の見せ方"]', 'miai'); await pg.wait_for_selector('.miai-look')
        card = await pg.inner_text('.mi-card')
        out['card'] = card.replace('\n', ' ')
        out['card_ok'] = 'Miai' in card and '不一致' in card and 'E[V] = +3.7pt' in card and '▲0.1pt' in card
        out['def_rows'] = await pg.locator('.mi-table.def .mi-tr:not(.mi-th)').count()
        out['atk_rows'] = await pg.locator('.mi-table.atk .mi-tr:not(.mi-th)').count()
        out['rows_ok'] = out['def_rows'] == 5 and out['atk_rows'] == 3
        # 実際に切った 5索 は、攻撃の表に必ず入る（赤い枠）
        out['real_in_atk'] = await pg.locator('.mi-table.atk .mi-tr.real').count() == 1
        if SHOTS: await pg.locator('.rv-stage').screenshot(path=f'{SHOTS}/miai-look.png')
        # 攻撃の表の最初の行の「副露」を押すと、打点ごとの内訳が開く
        await pg.locator('.mi-table.atk .mi-tr:not(.mi-th) >> nth=0').locator('.mi-td >> nth=2').click()
        z = await pg.inner_text('.mi-zoom')
        out['zoom'] = z.replace('\n', ' ')
        out['zoom_ok'] = '副露和了率' in z and '18000' in z
        if SHOTS: await pg.locator('.miai-look').screenshot(path=f'{SHOTS}/miai-zoom.png')
        # 9打目（他家が立直した後）：守備の表に放銃率の棒が出て、牌を押すと総合放銃率の内訳
        await pg.goto(f'http://localhost:5173/rounds/{r0["id"]}/review?p=1-8'); await pg.wait_for_selector('.miai-look')
        await pg.locator('.mi-table.def .mi-tr.real .mi-k').click()
        z = await pg.inner_text('.mi-zoom')
        out['def_zoom'] = z.replace('\n', ' ')
        out['def_ok'] = '総合放銃率' in z and await pg.inner_text('.mi-zoom-head b') not in ('<1%', '0%')
        if SHOTS: await pg.locator('.miai-look').screenshot(path=f'{SHOTS}/miai-defence.png')
        # 一致・不一致のカードを押すと、その手の総合放銃率・総合和了率が両方の表で開く。もう一度押すと閉じる
        await pg.click('.miai-look'); await pg.wait_for_timeout(100)  # 開いた内訳を閉じる（内訳を押すと閉じる）
        await pg.goto(f'http://localhost:5173/rounds/{r0["id"]}/review?p=1-5'); await pg.wait_for_selector('.miai-look')
        await pg.click('.mi-side.real')
        heads = await pg.locator('.mi-zoom-head').all_inner_texts()
        out['card_zoom'] = [h.replace('\n', ' ') for h in heads]
        out['card_zoom_ok'] = len(heads) == 2 and '総合放銃率' in heads[0] and '総合和了率' in heads[1]
        if SHOTS: await pg.locator('.rv-stage').screenshot(path=f'{SHOTS}/miai-card-tap.png')
        await pg.click('.mi-side.real'); await pg.wait_for_timeout(100)
        out['card_close'] = await pg.locator('.mi-zoom').count() == 0
        # 基準の選び方に、どのMiai（モデル）か出る
        out['type_name'] = await pg.inner_text('.miai-look select[aria-label="基準のタイプ"]')
        out['type_ok'] = 'Miai C（ラス回避）' in out['type_name']
        # 卓の何もないところを押すと次の手番へ。ボタンを押しても進まない
        # 評価欄の余白（枠の端）を押しても次の手番へ
        before = pg.url
        await pg.locator('.miai-look').click(position={'x': 3, 'y': 3}); await pg.wait_for_timeout(200)
        out['blank_panel'] = pg.url != before
        after = pg.url
        await pg.locator('.rtable .r-center').click(); await pg.wait_for_timeout(200)
        out['advanced'] = pg.url != after
        cur = pg.url
        await pg.click('select[aria-label="評価の見せ方"]'); await pg.keyboard.press('Escape'); await pg.wait_for_timeout(200)
        out['button_stays'] = pg.url == cur
        # 次の局面に移ると内訳は閉じる。一致の局面は1枚のカード
        await pg.goto(f'http://localhost:5173/rounds/{r0["id"]}/review?p=1-0'); await pg.wait_for_selector('.miai-look')
        out['same'] = await pg.locator('.mi-card.same').count() == 1 and await pg.locator('.mi-zoom').count() == 0
        # 選んだ見せ方は保存され、開き直しても Miai風。いつものに戻せる
        await pg.reload(); await pg.wait_for_selector('.naga')
        out['kept'] = await pg.locator('.miai-look').count() == 1
        await pg.select_option('select[aria-label="評価の見せ方"]', 'list'); await pg.wait_for_timeout(200)
        out['back'] = await pg.locator('.miai-look').count() == 0 and await pg.locator('.naga-rows').count() == 1
        out['errors'] = errs
        await b.close()
    keys = ('stored', 'card_ok', 'rows_ok', 'real_in_atk', 'zoom_ok', 'def_ok', 'card_zoom_ok', 'card_close', 'type_ok', 'advanced', 'blank_panel', 'button_stays', 'same', 'kept', 'back')
    print(json.dumps({'ok': all(out[k] is True for k in keys) and not out['errors'], **out}, ensure_ascii=False))
asyncio.run(main())
