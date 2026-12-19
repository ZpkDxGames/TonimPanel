"""Interaction contracts. Destructive actions are only inspected. The only PATCH is a synthetic 409."""
from matrix import *
import re
async def shot(p,folder,name):
    await p.screenshot(path=folder/f'{name}.png')
async def bounds(el):
    await el.wait_for()
    assert await el.evaluate('e=>{const r=e.getBoundingClientRect();return r.left>=-1&&r.top>=-1&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1}')
async def states(l,p,out):
    for state,url,key in [('loading','/instances','Reading inventory'),('empty','/instances','first Java'),('error','/overview','Inventory unavailable'),('transition','/instances','transitioning'),('stale','/overview','Telemetry stale'),('reconnect',routes['console'],'Reconnecting'),('missing',routes['dashboard'],'adapter'),('rss',routes['dashboard'],'5.6 GiB'),('long','/instances','NorthRegion'),('long',routes['console'],'NorthRegion'),('large','/instances','remaining'),('history-error','/overview','unavailable')]:
        l.case=state
        await l.visit(url,430 if state=='loading' else 550)
        if state=='loading':await p.get_by_text('Reading inventory',exact=False).wait_for()
        body=await p.locator('body').inner_text()
        valid=key.lower() in body.lower() and await p.evaluate('document.documentElement.scrollWidth<=innerWidth')
        print('STATE',state,url,'PASS' if valid else 'FAIL '+body[:350],flush=True)
        assert valid
        await shot(p,out,state+'-'+url.split('/')[-1])
        if state=='rss':
            assert '31.3% of host' in body and '4.0 GiB' in body and 'Critical' not in body
        if state=='large':
            assert await p.locator('[data-server]').count()==24
            await p.get_by_text('Show more',exact=False).click()
            assert await p.locator('[data-server]').count()==48
            await p.get_by_label('Search instances').fill('196')
            assert await p.locator('[data-server]').count()==1
        if state=='reconnect':assert await p.locator('#console-command').is_disabled()
        if state=='transition':assert not await p.locator('button[aria-label^="Start "]').count()
    for section in ('settings','worlds','players'):
        await l.visit('/instances/velocity/'+section)
        assert 'Velocity' in await p.locator('main').inner_text() and not await p.locator('#motd,.tp-snapshot,.roster').count()
    print('PASS Velocity limits, 200-row filter and 24→48, missing, RSS>Xmx, transition locks',flush=True)
async def incident(l,p,out):
    l.case='crash'
    for w in [390,1440]:
        await p.set_viewport_size(dict(width=w,height=844 if w==390 else 900))
        await l.visit('/overview',550)
        row=p.locator('[data-server]').first
        assert await row.get_attribute("data-server")=='survival'
        await shot(p,out,f'incident-{w}')
        await row.locator('a[href$="/console"]').click()
        await p.locator('details.crash-report[open]').wait_for()
        await l.settle()
        assert 'Failed to load world data' in await p.locator('main').inner_text()
        assert await p.locator('#console-command').is_disabled()
        await shot(p,out,f'crash-log-{w}')
        await p.go_back()
        await p.locator('.roster-panel').wait_for()
        print('PASS incident → crash log → Back',w,flush=True)
    await l.visit('/instances')
    await p.locator('[data-server=lobby] a').first.focus()
    l.case='healthy'
    await l.settle(2000)
    first=p.locator('[data-server]').first
    assert await first.get_attribute('data-server')=='survival' and await first.get_attribute('data-state')=='online'
    assert await p.evaluate('document.activeElement.closest("[data-server]").dataset.server')=='lobby'
    await p.locator('.roster-tools input').focus()
    await p.locator('[data-server=towny]').hover()
    l.case='crash'
    await l.settle(1800)
    assert await first.get_attribute('data-server')=='lobby'
    await p.mouse.move(2,2)
    await l.settle()
    assert await first.get_attribute('data-server')=='survival'
    print('PASS focus and hover freeze order, update state, release on leave',flush=True)
async def mobile(l,p,out):
    await l.visit(routes['dashboard'])
    await p.locator('.quick button').first.tap()
    await l.settle()
    await bounds(p.locator('.power-confirm[open]'))
    assert await p.evaluate('document.activeElement.hasAttribute("data-cancel")')
    await shot(p,out,'restart-phone')
    await p.keyboard.press('Escape')
    assert not await p.locator('dialog[open]').count()
    await p.locator('.quick a').tap()
    await p.locator('#console-command').wait_for()
    await p.go_back()
    await p.locator('.dk-kpi-tile').first.wait_for()
    await p.locator('.bottom button').nth(2).tap()
    await p.locator('.tp-snapshot').wait_for()
    trigger=p.locator('button[aria-label^="Actions for snapshot"]')
    await trigger.tap()
    await l.settle()
    await bounds(p.get_by_role('menu'))
    assert await p.get_by_role('menuitem',name='Restore').is_disabled()
    await p.keyboard.press('Escape')
    await p.go_back()
    await p.locator('.quick button').last.tap()
    await l.settle()
    await bounds(p.locator('dialog.sheet[open]'))
    await shot(p,out,'sections-phone')
    await p.locator('dialog.sheet[open]').get_by_text('Force kill…').tap()
    await l.settle()
    confirm=p.locator('.power-confirm [type=submit]')
    assert await confirm.is_disabled()
    hold=p.get_by_text('Hold Kill',exact=False)
    await hold.focus()
    await p.keyboard.down("Space");await p.wait_for_timeout(80);await p.keyboard.up('Space')
    assert not await hold.evaluate('el=>el.matches(".holding")')
    await p.locator('.power-confirm input').fill('lobby')
    assert await confirm.is_disabled()
    await p.locator('.power-confirm input').fill('Lobby')
    assert await confirm.is_enabled()
    await p.keyboard.press('Escape')
    await l.settle(1600)
    assert not l.writes
    print('PASS 1 tap each for logs, restart review and backups, sheet bounds, online lock, cancel-first, short hold, exact kill name. No submissions.',flush=True)
    l.case='offline'
    await l.visit(routes['restore'])
    await review(p,l,'restore')
    btn=p.locator('.mg-dialog-footer button')
    await p.locator('dialog[open] input').fill('lobby')
    assert await btn.is_disabled()
    await p.locator('dialog[open] input').fill('Lobby')
    assert await btn.is_enabled()
    l.case='healthy';await l.settle(2000)
    assert await btn.is_disabled()
    await p.keyboard.press('Escape')
    print('PASS offline restore exact name and online relock',flush=True)
async def binding(l,p,out):
    await l.visit('/instances/towny')
    await p.locator('.rail-switcher-trigger').click()
    await p.locator('dialog[open] a[href="/instances/lobby"]').click()
    await p.locator('.desktopPower').get_by_text('Restart').click()
    await l.settle()
    assert 'Lobby' in await p.locator('.power-confirm').inner_text()
    await p.go_back();await l.settle()
    assert not await p.locator('dialog[open]').count() and 'Towny' in await p.locator('h1').inner_text()
    await p.locator('.desktopPower').get_by_text('Restart').click()
    l.case='long';await l.settle(2000)
    assert not await p.locator('dialog[open]').count()
    l.case='healthy'
    await l.visit(routes['console'])
    await p.locator('#console-command').fill('unsubmitted test draft')
    l.case='reconnect'
    await l.sockets[-1].close(code=1011)
    await l.settle(480)
    assert await p.locator('#console-command').is_disabled()
    l.case='healthy'
    await p.get_by_text('Reconnect stream',exact=True).click()
    await l.settle(600)
    assert await p.locator('#console-command').is_enabled() and await p.locator('#console-command').input_value()=='unsubmitted test draft'
    await p.locator('.rail-switcher-trigger').click()
    await p.locator('dialog[open] a[href="/instances/towny"]').click()
    await p.locator('.tp-instance-tabs a[href$="/console"]').click()
    await l.settle()
    assert await p.locator('#console-command').input_value()=='' and 'Towny' in await p.locator('.command-target').inner_text()
    print('PASS outstanding review closed on Back/switch and name change, draft preserved on reconnect but cleared on switch',flush=True)
    await l.visit(routes['dashboard'])
    l.case='missing';await l.settle(2000)
    assert 'Adapter stale' in await p.locator('.engine-status').inner_text()
    await shot(p,out,'retained-adapter')
    await l.visit('/instances')
    l.case='error';await l.settle(2000)
    assert 'last inventory' in await p.locator('main').inner_text()
    await shot(p,out,'retained-inventory')
    print('PASS retained adapter and failed inventory',flush=True)
async def settings(l,p,out):
    await l.visit(routes['dashboard'])
    await p.locator('.tp-instance-tabs a[href$="/settings"]').click()
    field=p.locator('#motd')
    await field.fill('Review test')
    await p.keyboard.press('Control+s')
    await p.locator('.property-diff').wait_for()
    assert not l.writes
    await p.keyboard.press('Escape')
    await p.go_back()
    await p.get_by_text('Discard unsaved edits?').wait_for()
    await p.keyboard.press('Escape')
    assert await field.input_value()=='Review test'
    await p.locator('.tp-instance-tabs a[href$="/console"]').click()
    await p.get_by_text('Discard unsaved edits?').wait_for()
    await p.keyboard.press('Escape')
    await p.get_by_text('Review changes',exact=True).first.click()
    l.case='conflict'
    await p.locator('.mg-dialog-footer button').click()
    await l.settle(540)
    assert l.writes==[['PATCH','/api/instances/lobby/settings']]
    assert await field.input_value()=='Review test'
    assert 'Changed on server' in await p.locator('dialog[open]').inner_text()
    assert await p.locator('.mg-dialog-footer button').is_disabled()
    await shot(p,out,'failed-mutation')
    await p.keyboard.press('Escape')
    await p.locator('.tp-instance-tabs a[href$="/console"]').click()
    await p.get_by_text("Discard and leave").click()
    await p.locator('.logs').wait_for()
    print('PASS Ctrl+S opens review, Back + tab discard guards, simulated PATCH → 409 retains draft and shows changed value',flush=True)
async def keyboard(l,p,out):
    await l.visit('/overview')
    await p.keyboard.press('Tab')
    await p.keyboard.press('Control+k')
    await p.locator('dialog[open] input').fill('Review restart · Lobby')
    await p.keyboard.press('ArrowDown');await p.keyboard.press('Enter')
    await p.locator('dialog.power-confirm[open]').wait_for()
    assert 'Lobby' in await p.locator('.power-confirm').inner_text() and not l.writes
    await p.keyboard.press('Tab');await p.keyboard.press('Shift+Tab')
    assert await p.evaluate('document.activeElement.hasAttribute("data-cancel")')
    await p.keyboard.press('Escape')
    await p.keyboard.press('Control+k')
    await p.locator('dialog[open] input').fill('Fleet')
    await p.keyboard.press('Enter')
    await p.locator('.fleet-page').wait_for()
    trig=p.get_by_label('More actions for Towny')
    await trig.focus();await p.keyboard.press('ArrowDown');await l.settle()
    await bounds(p.get_by_role('menu'))
    await p.keyboard.press('Escape')
    assert await trig.evaluate('el=>el===document.activeElement')
    await p.keyboard.press('Enter')
    await p.get_by_role('menuitem',name='Pin server').press('Enter')
    assert await p.locator('[data-server=towny] [aria-label=Pinned]').count()
    await p.get_by_label('Compact rows').press('Enter')
    assert await p.locator('.server-roster').get_attribute('data-dense')=='true'
    await p.get_by_role('combobox',name='Filter status').press('Enter')
    await p.keyboard.press('End');await p.keyboard.press('Enter')
    assert await p.locator('[data-server]').count()==0
    await p.get_by_text("Clear filters").press('Enter')
    await p.get_by_role('combobox',name='Sort').press('Enter')
    await p.keyboard.press('Home');await p.keyboard.press('Enter')
    assert await p.locator('[data-server]').first.get_attribute('data-server')=='lobby'
    await p.get_by_text('New instance',exact=True).first.press('Enter')
    await p.locator('dialog[open] [role=combobox]').press('Enter')
    await bounds(p.get_by_role('listbox'))
    await p.keyboard.press('Escape')
    assert await p.locator('dialog.creation[open]').count()
    await p.locator('input[name=exposure]').first.press('ArrowRight')
    assert await p.locator('input[value=public]').is_checked()
    await p.locator('input[name=restart]').press('Space')
    assert await p.locator('input[name=restart]').is_checked()
    await p.keyboard.press('Escape')
    await p.get_by_text("Discard changes").press('Enter')
    print('PASS keyboard palette → restart review, cancellation, focus trap/return, popup, pins, density, filter, sort, portal, exposure, switch, unsaved creation guard',flush=True)
async def trends(l,p,out):
    l.origin=int(time.time());await l.visit('/overview',650)
    plot=p.locator('.processor .trend-inspector-plot')
    await plot.scroll_into_view_if_needed()
    box=await plot.bounding_box()
    await p.touchscreen.tap(box['x']+box['width']*.42,box['y']+50)
    assert 'No sample' in await p.locator('.processor output').inner_text()
    r=p.locator('.processor input[type=range]')
    await r.press('End');await r.press('ArrowLeft')
    chosen=await r.get_attribute('aria-valuetext')
    await l.settle(10600)
    assert chosen==await r.get_attribute('aria-valuetext') and await r.evaluate('e=>document.activeElement===e')
    await p.locator('.processor').get_by_text('View CPU samples').click()
    assert await p.locator('.processor table tbody tr').count()>0
    print('PASS trend gap touch, keyboard + focus across polling, accessible table',chosen,flush=True)
async def run(dist,folder,names):
    out=Path(folder);out.mkdir(exist_ok=True,parents=True)
    async with async_playwright() as pw:
        b=await launch(pw)
        sem=asyncio.Semaphore(3)
        failed=[]
        async def entry(fn):
            async with sem:
                l=Lab(dist);p=await l.page(b,390 if fn in (mobile,trends,incident,states) else 1440)
                try:
                    await fn(l,p,out)
                    assert not l.errors and (fn==settings or not l.writes),(l.errors,l.writes)
                    print('DONE',fn.__name__,l.errors,l.writes,flush=True)
                except Exception:
                    failed.append(fn.__name__)
                    print('FAIL',fn.__name__,traceback.format_exc(),(await p.locator('body').inner_text())[:290],flush=True)
                    await shot(p,out,fn.__name__+'-error')
                finally: await l.close()
        await asyncio.gather(*(entry(fn) for fn in [mobile,binding,settings,keyboard,trends,incident,states] if not names or fn.__name__ in names))
        await b.close()
        assert not failed,failed
if __name__=='__main__':asyncio.run(run(*sys.argv[1:3],sys.argv[3:]))
