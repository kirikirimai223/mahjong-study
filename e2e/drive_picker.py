# Googleドライブから選ぶ：Google の部品（ログイン・選択画面）とドライブの読み込みを偽装し、選んだepsilonの結果ファイルを半荘の局に付ける
# vite は VITE_GOOGLE_CLIENT_ID・VITE_GOOGLE_API_KEY・VITE_GOOGLE_APP_ID を入れて起動しておく（値は何でもよい）
import asyncio, sys, os, json
sys.path.insert(0, os.path.dirname(__file__))
from playwright.async_api import async_playwright
from mock_supabase import db, open_app
FILE = open('test/epsilon-review.json.gz', 'rb').read()
FAKE_GAPI = "window.gapi = { load: (n, cb) => setTimeout(cb, 0) };"
FAKE_GSI = """window.google = window.google || {};
google.accounts = { oauth2: { initTokenClient: (o) => { const c = { callback: o.callback, requestAccessToken: () => { window.__asked = (window.__asked || 0) + 1; setTimeout(() => c.callback({ access_token: 'tok', expires_in: 3600 }), 0); } }; return c; } } };
google.picker = { ViewId: { DOCS: 'docs' }, DocsViewMode: { LIST: 'list' }, Action: { PICKED: 'picked', CANCEL: 'cancel' },
  DocsView: function () { this.setIncludeFolders = () => this; this.setMode = () => this; },
  PickerBuilder: function () { const b = this; let cb; ['addView','setOAuthToken','setDeveloperKey','setAppId','setLocale','setTitle'].forEach((k) => { b[k] = (v) => { if (k === 'setOAuthToken') window.__token = v; return b; }; });
    b.setCallback = (f) => { cb = f; return b; }; b.build = () => ({ setVisible: () => setTimeout(() => cb({ action: 'picked', docs: [{ id: 'FILEID123456789012345', name: 'r.epsilon-reviewer.json.gz' }] }), 0) }); } };"""
async def main():
    out = {}
    async with async_playwright() as p:
        b, ctx, pg, errs = await open_app(p)
        await ctx.route('https://apis.google.com/js/api.js', lambda r: r.fulfill(body=FAKE_GAPI, content_type='text/javascript'))
        await ctx.route('https://accounts.google.com/gsi/client', lambda r: r.fulfill(body=FAKE_GSI, content_type='text/javascript'))
        auth = {}
        async def media(route):
            auth['h'] = route.request.headers.get('authorization')
            await route.fulfill(body=FILE, content_type='application/octet-stream', headers={'access-control-allow-origin': '*'})
        await ctx.route('https://www.googleapis.com/drive/v3/files/FILEID123456789012345?alt=media', media)
        await pg.click('button:has-text("新しい勉強会")'); await pg.fill('input[placeholder="例：押し引き"]', 'ドライブ'); await pg.click('button:has-text("作成")')
        await pg.click('.link-card'); await pg.wait_for_selector('details.import[open] .pick-btn')
        out['no_hint'] = await pg.locator('.drive-hint').count() == 0
        await pg.wait_for_timeout(300)
        await pg.click('details.import .pick-btn'); await pg.wait_for_selector('.pick-menu [role=menuitem]')
        out['menu'] = await pg.locator('.pick-menu [role=menuitem]').count() == 2
        await pg.click('body', position={'x': 5, 'y': 5})
        await pg.wait_for_timeout(400)  # 閉じるアニメーションの後に消える
        out['closes'] = await pg.locator('.pick-menu').count() == 0
        await pg.click('details.import .pick-btn'); await pg.wait_for_selector('.pick-menu')
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(400)
        out['esc_closes'] = await pg.locator('.pick-menu').count() == 0
        await pg.click('details.import .pick-btn')
        await pg.wait_for_timeout(600); await pg.screenshot(path='/tmp/pick_menu.png')
        await pg.click('.pick-menu .drive-btn')
        await pg.wait_for_selector('.toast:has-text("取り込みました")')
        out['toast'] = await pg.inner_text('.toast')
        out['saved'] = len(db['study_rounds']) == 13 and len(db['study_ai_reviews']) == 13
        out['auth'] = auth.get('h') == 'Bearer tok'
        out['errors'] = errs
        await b.close()
    print(json.dumps({'ok': all(out[k] is True for k in ('no_hint', 'menu', 'closes', 'esc_closes', 'saved', 'auth')) and not out['errors'], **out}, ensure_ascii=False))
asyncio.run(main())
