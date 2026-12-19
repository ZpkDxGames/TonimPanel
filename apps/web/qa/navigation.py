"""Check identity during a delayed switch and sample large display values."""
from fixture import *
import sys

async def rejected_command(b, dist):
    """Hold a fictional request inside Playwright. No transport to a daemon exists."""
    lab = Lab(dist)
    page = await lab.page(b)
    pending, release, done = asyncio.Event(), asyncio.Event(), asyncio.Event()
    paths = []

    async def reject(route):
        paths.append((route.request.method, urlsplit(route.request.url).path))
        pending.set()
        await asyncio.wait_for(release.wait(), 12)
        await route.fulfill(status=409, json=fixture('api_error'))
        done.set()

    await page.route(ORIGIN+'/api/instances/*/command', reject)
    try:
        await lab.visit('/instances/lobby/console')
        entry = page.locator('#console-command')
        await entry.fill('fixture-pending')
        await entry.press('Enter')
        await asyncio.wait_for(pending.wait(), 3)
        assert await entry.evaluate('el=>el.readOnly && el.form.querySelector("button[type=submit]").disabled')
        await entry.evaluate('el=>el.form.requestSubmit()')
        await page.locator('.rail-switcher-trigger').click()
        await page.locator('dialog[open] a[href="/instances/towny"]').click()
        await page.locator('.tp-instance-tabs a[href$="/console"]').click()
        await lab.settle()
        assert 'Towny' in await page.locator('.command-target').inner_text()
        assert await entry.input_value() == ''
        await entry.fill('untouched draft')
        release.set()
        await asyncio.wait_for(done.wait(), 3)
        await lab.settle()
        assert await entry.input_value() == 'untouched draft'
        assert not await page.get_by_text('Command rejected').count()
        assert paths == [('POST', '/api/instances/lobby/command')]
        assert not lab.errors and not lab.writes
        print('PASS delayed local 409 stayed with Lobby. Duplicate blocked, Towny draft and status untouched.')
    finally:
        release.set()
        await lab.close()

class Delayed(Lab):
    async def route(self, r):
        if urlsplit(r.request.url).path == '/api/instances/towny':
            await asyncio.sleep(1.25)
        await super().route(r)

class LargeValues(Lab):
    async def route(self,r):
        if urlsplit(r.request.url).path == '/api/instances/lobby' and r.request.method=='GET':
            row=servers('long')[1]
            row.update(name='Lobby'+'Z'*95, uptime_seconds=31535999)
            row['players'].update(online=10000,max=10000)
            row['resources'].update(cpu_percent=399.9,ram_used_bytes=24*2**30,ram_allocated_bytes=16*2**30)
            return await r.fulfill(json=row)
        await super().route(r)

async def run(dist,folder):
    out=Path(folder)
    out.mkdir(exist_ok=True,parents=True)
    async with async_playwright() as pw:
        b=await launch(pw)
        await rejected_command(b, dist)
        l=Delayed(dist)
        p=await l.page(b)
        await l.visit('/instances/lobby')
        await p.locator('.rail-switcher-trigger').click()
        await p.locator('dialog[open] a[href="/instances/towny"]').click()
        await p.get_by_text('Checking process…').wait_for()
        assert 'Towny' in await p.locator('h1').inner_text()
        assert not await p.locator('.instance-power').count()
        assert not await p.locator('.power-confirm').count()
        await p.screenshot(path=out/'switch-pending.png')
        await p.locator('.instance-power').wait_for()
        assert 'Towny' in await p.locator('h1').inner_text()
        await p.locator('aside nav a[href="/overview"]').first.click()
        await p.locator('.roster-panel').wait_for()
        assert not l.errors and not l.writes
        print('PASS delayed Towny detail. Selection visible, power absent pending own GET. Overview loaded.',flush=True)
        await l.close()
        for w in (320,375,390,768,1024,1440):
            l=LargeValues(dist,'long')
            p=await l.page(b,w)
            await l.visit('/instances/lobby')
            await p.get_by_text('10000 / 10000',exact=True).wait_for()
            await l.settle()
            extents=await p.evaluate("""()=>{
              const widths=[...document.querySelectorAll('.dk-kpi-tile strong')].map(s=>[s.innerText,s.getBoundingClientRect().right-s.parentElement.getBoundingClientRect().right]);
              return {overflow:document.documentElement.scrollWidth-innerWidth,widths}
            }""")
            print(w,extents,flush=True)
            if w in (320,390,1440):await p.screenshot(path=out/f'long-dashboard-{w}.png')
            assert not extents['overflow'] and all(x[1]<=0 for x in extents['widths'])
            assert not l.errors and not l.writes
            await l.close()
        await b.close()
        print('PASS 100-byte display name, 10,000 players, 400% CPU, 24 GiB RSS, 364-day process.')
if __name__=='__main__':asyncio.run(run(*sys.argv[1:]))
