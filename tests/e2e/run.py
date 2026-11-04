"""E2E: serve dist/, play a full game vs the AI as a user would, enter the review, screenshot at 1440/1024/390.
Usage: python3 tests/e2e/run.py [--browser chromium|firefox|webkit] [--url URL] [--tag NAME] [--quick]"""
import argparse, asyncio, json, os, subprocess, sys, time, socket
from playwright.async_api import async_playwright

ap = argparse.ArgumentParser()
ap.add_argument('--browser', default='chromium'); ap.add_argument('--url', default=None); ap.add_argument('--tag', default='r1')
ap.add_argument('--quick', action='store_true'); ap.add_argument('--decline', action='store_true'); ap.add_argument('--seed', default='20261105'); ap.add_argument('--sizes', default='1440,1024,390')
a = ap.parse_args()
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SHOTS = os.path.join(ROOT, 'screenshots'); os.makedirs(SHOTS, exist_ok=True)
for k in list(os.environ):
    if k.lower() in ('http_proxy', 'https_proxy', 'all_proxy', 'no_proxy'): del os.environ[k]

def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p

server = None
base = a.url
if not base:
    port = free_port()
    server = subprocess.Popen([sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1', '-d', os.path.join(ROOT, 'dist')], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    base = f'http://127.0.0.1:{port}/'
    time.sleep(0.8)

results = {'browser': a.browser, 'base': base, 'checks': [], 'errors': [], 'external': []}
def check(name, ok, info=''):
    results['checks'].append({'name': name, 'ok': bool(ok), 'info': str(info)}); print(('PASS ' if ok else 'FAIL ') + name, info, flush=True)

async def new_page(browser, w, h, mobile=False):
    ctx = await browser.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2 if mobile else 1, is_mobile=mobile and a.browser != 'firefox', has_touch=mobile)
    page = await ctx.new_page()
    def on_console(m):
        if m.type == 'error': results['errors'].append(f'[{w}] console: {m.text}')
    page.on('console', on_console)
    page.on('pageerror', lambda e: results['errors'].append(f'[{w}] pageerror: {e}'))
    def on_req(r):
        u = r.url
        if not (u.startswith(base) or u.startswith('data:') or u.startswith('blob:')): results['external'].append(u)
    page.on('request', on_req)
    return ctx, page

async def shot(page, name, full=False):
    p = os.path.join(SHOTS, f'{a.tag}_{a.browser}_{name}.png'); await page.screenshot(path=p, full_page=full); return p

async def fps(page, ms=1500):
    return await page.evaluate("""(ms)=>new Promise(r=>{let n=0,t0=performance.now(),worst=0,last=t0;function f(t){n++;worst=Math.max(worst,t-last);last=t;if(t-t0<ms)requestAnimationFrame(f);else r({fps:n*1000/(t-t0),worstFrame:worst})}requestAnimationFrame(f)})""", ms)

async def play_game(page, w):
    await page.goto(base + f'#/play?seed={a.seed}')
    await page.wait_for_selector('#bYes', timeout=20000)
    await page.wait_for_timeout(400)
    await page.wait_for_selector('#bidPct', timeout=60000)
    await page.wait_for_timeout(700)
    await shot(page, f'{w}_bid')
    est = await page.text_content('#bidPct')
    check(f'{w} bid estimate shown', est and est.isdigit(), est + '%')
    await page.click('#bNo' if a.decline else '#bYes')
    t0 = time.time(); turns = 0; shot_mid = False; deal_fps = None
    while time.time() - t0 < 240:
        if await page.is_visible('.settlecard'): break
        play = await page.query_selector('#bPlay'); pas = await page.query_selector('#bPass')
        if play or pas:
            await page.wait_for_timeout(200)  # let the action bar settle (160ms entrance)
            if await page.query_selector('#bPlay'):
                await page.click('#bHint', timeout=5000)
                try:
                    await page.wait_for_function("document.querySelector('#bPlay') && !document.querySelector('#bPlay').disabled", timeout=3000)
                except Exception:
                    results['errors'].append(f'[{w}] hint did not produce a playable selection (turn {turns})')
                if not shot_mid and turns >= 2:
                    await shot(page, f'{w}_play_select'); shot_mid = True
                if await page.is_enabled('#bPlay'): await page.click('#bPlay', timeout=5000)
                elif await page.is_enabled('#bPass'): await page.click('#bPass', timeout=5000)
            elif await page.query_selector('#bPass'):
                await page.click('#bPass', timeout=5000)
            turns += 1
            if turns == 3 and deal_fps is None:
                deal_fps = await fps(page, 1200)
            await page.wait_for_timeout(250)
        else:
            await page.wait_for_timeout(150)
    ok = await page.is_visible('.settlecard')
    check(f'{w} full game finished (user turns={turns})', ok)
    if deal_fps: check(f'{w} fps during play', deal_fps['fps'] > 40 or a.browser != 'chromium', json.dumps(deal_fps))
    await page.wait_for_selector('#stAcc', timeout=90000)
    await page.wait_for_timeout(900)
    await shot(page, f'{w}_settle')
    return ok

async def main():
    async with async_playwright() as p:
        kw = {}
        if a.browser == 'chromium':
            exe = '/usr/bin/chromium' if os.path.exists('/usr/bin/chromium') else None
            if exe: kw['executable_path'] = exe
            kw['args'] = ['--no-sandbox']
        browser = await getattr(p, a.browser).launch(**kw)
        sizes = [int(x) for x in a.sizes.split(',')]
        for w in sizes:
            mobile = w < 500; h = 844 if mobile else (900 if w >= 1400 else 768)
            ctx, page = await new_page(browser, w, h, mobile)
            await page.goto(base + '#/about'); await page.wait_for_timeout(900)  # cold load (fonts) measured separately
            await page.evaluate("location.hash = '#/'"); await page.wait_for_selector('.river.rv-hero', timeout=15000)
            f = await fps(page, 1600)
            check(f'{w} home entry animation fps (fonts warm)', f['fps'] > 40 or a.browser != 'chromium', json.dumps(f) + ('' if a.browser == 'chromium' else ' (informational: headless non-Chromium rAF is throttled)'))
            await page.wait_for_timeout(1500)
            fi = await fps(page, 1000)
            check(f'{w} home idle (nothing animating)', fi['fps'] > 50, json.dumps(fi))
            await page.wait_for_timeout(1200)
            await shot(page, f'{w}_home')
            if w == sizes[0]: await shot(page, f'{w}_home_full', full=True)
            # demo review
            await page.click('a.callout .cl-box >> nth=0'); await page.wait_for_selector('.cc-title', timeout=10000); await page.wait_for_timeout(900)
            await shot(page, f'{w}_demo_step')
            txt = await page.text_content('#rcoach')
            check(f'{w} demo key step explained', '证实' in txt or 'AI 倾向' in txt, txt[:60])
            await page.click('#toReport'); await page.wait_for_timeout(900)
            await shot(page, f'{w}_demo_report')
            # river click jumps
            box = await page.locator('#rriver svg').bounding_box()
            await page.mouse.click(box['x'] + box['width'] * 0.82, box['y'] + box['height'] * 0.5); await page.wait_for_timeout(500)
            pos = await page.text_content('#rcoach')
            check(f'{w} river click jumps to a step', '第' in pos, pos[:30])
            # next key moment
            await page.click('#pKey'); await page.wait_for_timeout(600)
            # 当时视角
            await page.click('#vThen'); await page.wait_for_timeout(300)
            backs = await page.locator('.hrow.backs').count()
            check(f'{w} 当时视角 hides opponent cards', backs == 2, backs)
            await shot(page, f'{w}_demo_then')
            await page.click('#vOpen')
            if not a.quick:
                # 推演后续 (loads 3 models)
                t1 = time.time()
                await page.click('#bGhost'); await page.wait_for_selector('.ghostres', timeout=120000)
                check(f'{w} ghost playout (models load + inference)', True, f'{time.time()-t1:.1f}s')
                await page.wait_for_timeout(1800); await shot(page, f'{w}_demo_ghost')
                # 重打这一手
                await page.click('#bRetry'); await page.wait_for_timeout(300)
                await page.click('#rs-me .hrow .card >> nth=-1'); await page.wait_for_timeout(150)
                if await page.is_enabled('#rGo'): await page.click('#rGo')
                elif await page.is_enabled('#rPass'): await page.click('#rPass')
                await page.wait_for_timeout(500)
                res = await page.locator('.rres').count()
                check(f'{w} retry judged', res >= 1)
                await shot(page, f'{w}_demo_retry')
                # about
                await page.goto(base + '#/about'); await page.wait_for_timeout(600); await shot(page, f'{w}_about')
                # full game
                if await play_game(page, w):
                    await page.click('#goReview'); await page.wait_for_selector('.rep', timeout=20000); await page.wait_for_timeout(1200)
                    await shot(page, f'{w}_review_report')
                    if await page.locator('#fromKey').is_enabled():
                        await page.click('#fromKey')
                    else:
                        await page.click('#fromStart')
                    await page.wait_for_timeout(1000)
                    await shot(page, f'{w}_review_step')
                    await shot(page, f'{w}_review_full', full=True)
                    # wait for verification to finish (key moments)
                    for _ in range(200):
                        st = await page.evaluate("JSON.parse(localStorage.getItem('dz-last-review')||'{}')")
                        ks = [s for s in st.get('steps', []) if s.get('key')]
                        if all(s.get('verdict') in ('confirmed', 'lean') for s in ks): break
                        await page.wait_for_timeout(1000)
                    check(f'{w} key moments verified in worker', all(s.get('verdict') in ('confirmed', 'lean') for s in ks), [(s['t'], s.get('verdict'), s.get('verification')) for s in ks])
                    await page.wait_for_timeout(500)
                    await shot(page, f'{w}_review_verified')
            await ctx.close()
        await browser.close()

try:
    asyncio.run(main())
finally:
    if server: server.terminate()
check('zero console errors', not results['errors'], results['errors'][:5])
check('zero external requests', not results['external'], results['external'][:5])
json.dump(results, open(os.path.join(SHOTS, f'{a.tag}_{a.browser}_results.json'), 'w'), ensure_ascii=False, indent=1)
print('SUMMARY', sum(c['ok'] for c in results['checks']), '/', len(results['checks']))
