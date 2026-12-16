# 写真から入れた家（終局の手牌あり・開始時の手牌なし）でも「この家の手牌をすべて消す」が出て、
# 「写真の手牌も含めてすべて消す」で手前の手牌が消える。「開始時の手牌だけ消す」では写真の手牌が残る（データ：e2e/hori.json を加工）
import asyncio, json, copy
from playwright.async_api import async_playwright
H = 'document.getElementById("host").__paifuEditor'
sr = "document.getElementById('host').shadowRoot"
FINAL = [15, 15, 16, 17, 18, 25, 28, 32, 33, 34, 36, 37, 45]
async def main():
    base = json.load(open('e2e/hori.json'))
    res = {}
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 390, 'height': 844})
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('http://localhost:5173/dev/editor.html'); await pg.wait_for_function('window.api')
        async def run(haipai, choice):
            d = copy.deepcopy(base); d['seats'][0]['haipai'] = haipai; d['seats'][0]['hand'] = FINAL
            await pg.evaluate(f"() => window.api.setData({json.dumps(d)})")
            await pg.click('[data-act=pickseat][data-v="0"]'); await pg.click('[data-act=mode][data-v="hand"]')
            btn = await pg.evaluate(f"() => !!{sr}.querySelector('[data-act=clearhaipai]')")
            await pg.dispatch_event('[data-act=clearhaipai]', 'click')
            opts = await pg.evaluate(f"() => [...{sr}.querySelectorAll('[data-act=clearhaipai][data-v]')].map((e) => e.dataset.v)")
            await pg.dispatch_event(f'[data-act=clearhaipai][data-v="{choice}"]', 'click')
            s = await pg.evaluate(f'{H}.state()')
            fl = await pg.evaluate(f"() => {sr}.querySelector('.flash')?.innerText ?? ''")
            return {'btn': btn, 'opts': opts, 'hand': s['seats'][0]['hand'], 'haipai': s['seats'][0]['haipai'], 'river': len(s['seats'][0]['river']), 'flash': fl}
        res['noHaipaiAll'] = await run([], 'all')
        res['withHaipaiOnly'] = await run(base['seats'][0]['haipai'], 'yes')
        res['withHaipaiAll'] = await run(base['seats'][0]['haipai'], 'all')
        a, o, w = res['noHaipaiAll'], res['withHaipaiOnly'], res['withHaipaiAll']
        ok = (a['btn'] and a['opts'] == ['all', 'no'] and a['hand'] == [] and a['river'] == 14 and '写真の手牌' in a['flash']
              and o['opts'] == ['yes', 'all', 'no'] and o['haipai'] == [] and sorted(o['hand']) == FINAL
              and w['hand'] == [] and w['haipai'] == [])
        print(json.dumps({'ok': ok and not errs, **res, 'errors': errs}, ensure_ascii=False))
        await b.close()
asyncio.run(main())
