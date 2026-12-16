# 画面チェック用：偽のデータ（Supabase は偽装、本物のデータには触れない）を入れて、全画面を 390px と 360px で撮る。
# 定期の画面チェック（docs/automation.md）で使う。`npx vite --port 5173` を起動してから実行する。
#   python3 e2e/crawl.py [出力ディレクトリ（既定 /tmp/crawl）]
# 出力: 画面ごとの PNG と report.json（画面のエラー・コンソールのエラー・横はみ出し・はみ出した要素・壊れた画像・表示までの時間）
import asyncio, sys, os, json, gzip, time
sys.path.insert(0, os.path.dirname(__file__))
from playwright.async_api import async_playwright
from mock_supabase import db, open_app

OUT = sys.argv[1] if len(sys.argv) > 1 else '/tmp/crawl'
ORIGIN = 'http://localhost:5173'
ROOT = os.path.join(os.path.dirname(__file__), '..')
REPORT = json.loads(gzip.decompress(open(os.path.join(ROOT, 'test', 'naga-eval-report.json.gz'), 'rb').read()))
RID = 'b8474075945090000000000000000000v2_2'
# test/naga-eval-report.json.gz の東3局（名前は伏せてある）
LOG = [[[2,0,0],[22200,17600,42500,17700],[39],[],[11,12,13,14,18,18,52,28,35,53,42,42,46],[26,15,16,14,43,22,"1818p18",24],[46,28,42,42,60,11,22],[12,13,17,17,18,22,23,25,37,43,43,43,44],[24,47,45,34,46,15,41],[44,60,60,37,60,18,22],[51,16,19,26,27,34,36,41,41,42,44,45,47],[22,13,24,22,17,38,29],[42,44,19,13,24,45,22],[12,14,19,19,26,28,31,32,32,33,37,44,45],[27,18,36,37,35,36,31],[44,45,18,32,"r37",60,60],["和了",[5000,-1000,-2000,-1000],[0,0,0,"30符3飜1000-2000点","断幺九(1飜)","赤ドラ(2飜)"]]]]
NAMES = ['Aさん', 'Bさん', 'Cさん', 'Dさん']

# ページの中で調べること：横はみ出し、画面の外へはみ出した要素、壊れた画像
PROBE = """() => {
  const w = document.documentElement.clientWidth
  const over = []
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect()
    if (!r.width || !r.height) continue
    const st = getComputedStyle(el)
    if (st.visibility === 'hidden' || st.position === 'fixed') continue
    let p = el.parentElement, clipped = false
    while (p && p !== document.body) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden' || o === 'clip') { clipped = true; break } p = p.parentElement }
    if (!clipped && (r.right > w + 1 || r.left < -1)) over.push((el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\\s+/).join('.') : el.tagName.toLowerCase()) + ' ' + (el.textContent || '').trim().slice(0, 20))
  }
  return {
    scrollWidth: document.documentElement.scrollWidth, clientWidth: w,
    overflowing: [...new Set(over)].slice(0, 15),
    brokenImages: [...document.images].filter((i) => i.complete && i.naturalWidth === 0).map((i) => i.src).slice(0, 10),
    title: (document.querySelector('h1,h2')?.textContent || '').trim().slice(0, 40),
  }
}"""

async def seed(p):
    b, ctx, pg, errs = await open_app(p)
    async def api(route): await route.fulfill(json=REPORT)
    await ctx.route('**/api/naga-report**', api)
    await pg.click('button:has-text("新しい勉強会")'); await pg.fill('input[placeholder="例：押し引き"]', '押し引き'); await pg.click('button:has-text("作成")')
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
    return b, ctx, pg, errs, db['study_sessions'][0]['id'], r['id']

async def main():
    os.makedirs(OUT, exist_ok=True)
    results = []
    async with async_playwright() as p:
        b, ctx, pg, errs, sid, rid = await seed(p)
        pages = [
            ('home', '/'), ('session', f'/sessions/{sid}'), ('round-editor', f'/rounds/{rid}'),
            ('review', f'/rounds/{rid}/review'), ('review-end', f'/rounds/{rid}/review?p=end'),
            ('players', '/players'), ('player', '/players/Aさん'), ('members', '/members'),
            ('settings', '/settings'), ('search', '/search'), ('homework', '/homework'), ('quiz', '/quiz'),
            ('not-found', '/no-such-page'),
        ]
        consoles = []
        # realtime（WebSocket）は偽装していないので、その接続エラーは除く
        pg.on('console', lambda m: consoles.append(m.text) if m.type == 'error' and 'realtime/v1/websocket' not in m.text else None)
        for width in (390, 360):
            await pg.set_viewport_size({'width': width, 'height': 844})
            for name, path in pages:
                errs.clear(); consoles.clear()
                t0 = time.time()
                await pg.goto(ORIGIN + path); await pg.wait_for_load_state('networkidle'); await pg.wait_for_timeout(400)
                ms = int((time.time() - t0) * 1000)
                info = await pg.evaluate(PROBE)
                shot = f'{name}-{width}.png'
                await pg.screenshot(path=os.path.join(OUT, shot), full_page=True)
                results.append({'page': name, 'path': path, 'width': width, 'ms': ms, 'screenshot': shot,
                                'pageErrors': list(errs), 'consoleErrors': list(consoles)[:10], **info})
        await b.close()
    json.dump(results, open(os.path.join(OUT, 'report.json'), 'w'), ensure_ascii=False, indent=1)
    bad = [r for r in results if r['pageErrors'] or r['consoleErrors'] or r['scrollWidth'] > r['clientWidth'] or r['overflowing'] or r['brokenImages']]
    print(json.dumps({'pages': len(results), 'withIssues': [f"{r['page']}@{r['width']}" for r in bad], 'out': OUT}, ensure_ascii=False))

asyncio.run(main())
