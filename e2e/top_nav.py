# 上のバー（さがす・メンバー・設定のアイコン）と下のメニュー：ヘッダーの高さ（41px）が変わっていないこと、各リンクが 40px 以上の高さでタップでき、押すとそのページへ移ること
# すりガラス（backdrop-filter）はヘッダー本体ではなく ::before に付いていること（iPhone のホーム画面アプリで文字がぼやけるため）
# SHOTS=ディレクトリ を付けると画面を保存する
import asyncio, sys, os, json
sys.path.insert(0, os.path.dirname(__file__))
from playwright.async_api import async_playwright
from mock_supabase import open_app
SHOTS = os.environ.get('SHOTS')
async def main():
    out = {}
    async with async_playwright() as p:
        b, ctx, pg, errs = await open_app(p)
        info = await pg.evaluate("""() => {
          const top = document.querySelector('.top');
          const cs = getComputedStyle(top), be = getComputedStyle(top, '::before');
          const links = [...top.querySelectorAll('nav a')].map(a => { const r = a.getBoundingClientRect();
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return { text: a.textContent, h: r.height, hit: a.contains(hit) }; });
          return { h: top.getBoundingClientRect().height, self: cs.backdropFilter || cs.webkitBackdropFilter || 'none',
                   before: be.backdropFilter || be.webkitBackdropFilter || 'none', links };
        }""")
        out['header_41'] = abs(info['h'] - 41) < 0.6
        out['no_filter_on_header'] = info['self'] == 'none'
        out['filter_on_before'] = 'blur' in info['before']
        out['links_tall'] = all(l['h'] >= 40 for l in info['links'])
        out['links_hit'] = all(l['hit'] for l in info['links'])
        if SHOTS: await pg.screenshot(path=os.path.join(SHOTS, 'top-nav.png'), clip={'x': 0, 'y': 0, 'width': 390, 'height': 120})
        for href in ['/search', '/members', '/settings']:
            await pg.click(f'.top nav a[href="{href}"]'); await pg.wait_for_timeout(250)
            out['top' + href] = pg.url.endswith(href)
        for href in ['/homework', '/quiz', '/players', '/sessions', '/']:
            await pg.click(f'.tabbar a[href="{href}"]'); await pg.wait_for_timeout(250)
            out['tab' + href] = pg.url.endswith(href) and await pg.locator(f'.tabbar a.on[href="{href}"]').count() == 1
        out['home_hero'] = await pg.locator('.hero-action').count() >= 1
        out['no_errors'] = not errs
        await b.close()
    print(json.dumps(out, ensure_ascii=False, indent=1))
    sys.exit(0 if all(out.values()) else 1)
asyncio.run(main())
