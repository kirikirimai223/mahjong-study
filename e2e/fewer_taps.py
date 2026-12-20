# 河の入力の手数：1巡が5回、パレットの位置が動かない、はじく（ツモ切り・手出し）、鳴き、河を直しても元の手番に戻る、横にはみ出さない
import asyncio, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mock_supabase import open_app
from playwright.async_api import async_playwright
HOST = '.round-page > div:last-child'
SR = f'document.querySelector("{HOST}").shadowRoot'
SHOT = os.environ.get('SHOT')
async def run(p, size, out):
    w, h = size
    b, ctx, pg, errs = await open_app(p); await pg.set_viewport_size({'width': w, 'height': h})
    await pg.click('button:has-text("新しい勉強会")'); await pg.fill('input[placeholder="例：押し引き"]', '手数'); await pg.click('button:has-text("作成")')
    await pg.click('.link-card'); await pg.click('button:has-text("新しい半荘")'); await pg.click('button:has-text("作って東一局を入力")')
    await pg.wait_for_url('**/rounds/*'); await pg.wait_for_function(f'() => document.querySelector("{HOST}")?.__paifuEditor')
    st = lambda: pg.evaluate(f'JSON.parse(JSON.stringify(document.querySelector("{HOST}").__paifuEditor.state()))')
    ok = lambda k, v: out.__setitem__(f'{k}_{w}', bool(v))
    ys = []; n = 0
    async def shot(name):
        if SHOT: await pg.wait_for_timeout(500); await pg.screenshot(path=f'{SHOT}/{name}{w}.png')
    async def box(t): return await pg.locator(f'#pad [data-act=pal][data-t="{t}"]').bounding_box()
    async def pal(t):
        nonlocal n; n += 1; await pg.click(f'#pad [data-act=pal][data-t="{t}"]'); ys.append(round((await box(47))['y']))
    async def hand(t):
        nonlocal n; n += 1; await pg.click(f'#pad .bighand [data-t="{t}"] >> nth=0'); ys.append(round((await box(47))['y']))
    async def flick(t, dy):
        nonlocal n; n += 1; bx = await box(t); x = bx['x'] + bx['width'] / 2; y = bx['y'] + bx['height'] / 2
        await pg.mouse.move(x, y); await pg.mouse.down(); await pg.mouse.move(x, y + dy, steps=3); await pg.mouse.up(); await pg.wait_for_timeout(30); ys.append(round((await box(47))['y']))
    # 手牌を13枚入れる（「手牌を入れる」から）
    await shot('a'); await pg.click('[data-act=handme]')
    for t in [12, 13, 15, 16, 24, 25, 27, 28, 33, 34, 35, 45, 45]: await pg.click(f'#pad [data-act=pal][data-t="{t}"]')
    me = (await st())['me']; ok('hand13', len((await st())['seats'][me]['haipai']) == 13); await shot('b')
    await pg.click('#pad [data-act=mode][data-v=river]'); await pg.wait_for_timeout(600)
    # 1巡が5回。他家は1回押すだけで次の家へ進み、手出し・ツモ切りは「不明」
    n = 0; ys.clear()
    await pal(32); await shot('c'); await hand(45); await pal(19); await pal(47); await pal(14)
    s = await st(); r = [x['river'] for x in s['seats']]
    ok('five_taps', n == 5 and s['ui']['seat'] == me and [len(x) for x in r] == [1, 1, 1, 1])
    ok('unknown_tg', all(r[(me + k) % 4][0].get('tsumogiri') is None for k in (1, 2, 3)) and r[me][0] == {'tile': 45, 'tsumogiri': False, 'draw': 32}); await shot('d')
    # 上家の四萬をチー（形が3つ）→ 切る牌は手牌から。やめると元の手番のまま
    await pg.click('#pad .prw [data-act=callsheet]:has-text("チー")'); await shot('e')
    await pg.click(f'.sheet [data-act=quickcall]:has(.t12):has(.t13)'); await pg.click('[data-act=quickcancel]')
    s = await st(); ok('cancel_call', s['ui']['seat'] == me and s['ui']['mode'] == 'river' and not s['seats'][me]['melds'])
    await pg.click('#pad .prw [data-act=callsheet]:has-text("チー")'); await pg.click(f'.sheet [data-act=quickcall]:has(.t12):has(.t13)'); await shot('f'); await hand(16)
    s = await st(); ok('chi', s['seats'][me]['melds'][0]['own'] == [12, 13] and s['seats'][me]['river'][1]['tile'] == 16 and s['ui']['seat'] == (me + 1) % 4)
    # 上にはじく＝ツモ切り、下にはじく＝手出し、立直
    x1, x2, x3 = [(me + k) % 4 for k in (1, 2, 3)]
    await flick(39, -40); await pg.click('#pad [data-act=riichinext]'); await flick(29, 40); s = await st()
    ok('flick', s['seats'][x1]['river'][1]['tsumogiri'] is True and s['seats'][x2]['river'][1] == {'tile': 29, 'tsumogiri': False, 'riichi': True} and s['ui']['seat'] == x3)
    # 手牌のない家が対面の牌をポン → その家の番になり、次の1枚は手出し
    await pg.click('#pad [data-act=callsheet]'); await shot('g')
    await pg.click('.sheet .cs:nth-child(2) [data-act=quickcall]:has-text("ポン")'); s = await st()
    ok('pon', s['seats'][x3]['melds'][0]['kind'] == 'pon' and s['ui']['seat'] == x3 and await pg.locator(f'#table .hand-zone[data-seat="{x3}"] .meld').count() == 1); await pal(41); s = await st()
    ok('after_pon', s['seats'][x3]['river'][1]['tsumogiri'] is False and s['ui']['seat'] == me)
    # ツモ牌を選んだあとで下家の河を直しても、ツモ牌と手番が戻る
    await pal(42); await pg.dispatch_event(f'#table [data-act=river][data-seat="{x1}"][data-idx="0"]', 'click'); await shot('h')
    await pg.click('[data-act=rinsert][data-v=replace]'); await pal(11); await pg.click('[data-act=closesel]'); s = await st()
    ok('fix_and_back', s['seats'][x1]['river'][0]['tile'] == 11 and s['ui']['seat'] == me and s['ui']['pendingDraw'] == {'seat': me, 'tile': 42})
    await pg.click('[data-act=tsumokiri]')
    # 「ツモ切り」をあとから付ける。戻す・やり直す
    await pal(43); await pg.click('[data-act=lasttg]'); a = (await st())['seats']; await pg.click('[data-act=undo]'); await pg.click('[data-act=redo]'); s = await st()
    ok('last_tg', s['seats'][x1]['river'][2]['tsumogiri'] is True and s['seats'] == a)
    # ここまでの入力に矛盾がない
    ok('no_issue', await pg.locator('.errchip').count() == 0)
    # 卓が操作欄に隠れない（自分の手牌の段だけは、下に大きく出るので重なってよい）。パレットは動かない
    await pal(17); await pg.wait_for_timeout(700)
    m = await pg.evaluate(f'() => {{ const r = {SR}; const t = r.querySelector(".table-wrap").getBoundingClientRect(), p = r.querySelector("#pad").getBoundingClientRect(), z = r.querySelector(".layer.upright .river-zone[data-seat=\\"{me}\\"]").getBoundingClientRect(); return [Math.round(t.top), Math.round(t.bottom), Math.round(p.top), Math.round(p.bottom), Math.round(z.bottom), innerHeight]; }}')
    ok('river_visible', m[0] >= 0 and m[4] <= m[2] and m[3] <= m[5] + 1 and await pg.locator('#pad [data-act=undo]').count() == 1); ok('palette_still', len(set(ys)) == 1)
    over = await pg.evaluate(f'() => {{ const r = {SR}; const bad = [...r.querySelectorAll("#hdr button, #pad button, #pad .prw > *, #pad .bighand .tile, .more button, .more select")].filter((e) => {{ const b = e.getBoundingClientRect(); return b.width && (b.left < -0.5 || b.right > innerWidth + 0.5); }}).map((e) => e.dataset.act ?? e.className); return document.documentElement.scrollWidth > innerWidth ? [...bad, "page"] : bad; }}')
    ok('no_overflow', not over); ok('no_error', not errs)
    if over or errs or len(set(ys)) > 1: print(w, 'はみ出し', over, errs, '位置', ys)
    print(w, '卓の上・下、操作欄の上・下、河の下、画面', m); await shot('i'); await b.close()
async def main():
    out = {}
    async with async_playwright() as p:
        for size in ((390, 664), (360, 740)): await run(p, size, out)
    print(json.dumps({'ok': all(out.values()), **out}, ensure_ascii=False))
asyncio.run(main())
