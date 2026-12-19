"""Exercise transient read errors, navigation and read-only inspection."""
from scenarios import *

async def retained(l,p,out):
    for route,selector,action in [
        ('settings','#motd','.mg-dialog-footer button'),
        ('mods','textarea','button:has-text("Save file")'),
        ('console','#console-command','.terminal form button'),
    ]:
        await l.visit('/instances/lobby/'+route)
        if route=='mods':
            await p.get_by_role('button',name=re.compile('example.txt')).first.click()
        field=p.locator(selector)
        await field.fill('Draft retained')
        if route=='settings':
            await p.keyboard.press('Control+s')
            await p.locator('.property-diff').wait_for()
        button=p.locator(action).first
        await button.wait_for()
        assert await button.is_enabled()
        l.case='detail-error'
        await p.get_by_text('Drafts are kept',exact=False).wait_for()
        assert await field.input_value()=='Draft retained'
        assert await button.is_disabled()
        assert not await p.locator('.instance-power').count()
        await shot(p,out,route+'-stale')
        l.case='healthy'
        await p.get_by_text('Drafts are kept',exact=False).wait_for(state='detached')
        assert await field.input_value()=='Draft retained' and await button.is_enabled()
        if route=='settings':await p.keyboard.press('Escape')
        print('PASS',route,'503 locks writes and preserves draft through recovery',flush=True)
        if route!='console':
            await p.locator('.tp-instance-tabs a[href$="/console"]').click()
            await p.get_by_text('Discard and leave').click()
            await p.locator('#console-command').wait_for()

async def offline(l,p,out):
    await l.visit(routes["console"])
    field=p.locator('#console-command')
    await field.fill("unsent draft")
    await p.context.set_offline(True)
    await p.locator("dialog.network-pause[open]").wait_for()
    await shot(p,out,"network-pause")
    await p.context.set_offline(False)
    await p.locator("dialog.network-pause").wait_for(state="detached")
    assert await field.input_value()=="unsent draft"
    await l.settle(600)
    l.sockets[-1].send(batch("lobby",84,4))
    await p.get_by_text("Gap · 3 lines unavailable").wait_for()
    await l.settle()
    assert '3 dropped' in await p.locator('.console-status').inner_text()
    await shot(p,out,"sequence-gap")
    print("PASS emulated network offline/online retains command draft. Gap and drop count reflect three missing sequences.",flush=True)

async def keypath(l,p,out):
    await l.visit('/overview')
    await p.locator('aside nav a[href="/instances"]').first.press('Enter')
    await p.locator('[data-server=lobby] a[href$="/console"]').press('Enter')
    await p.locator('#console-command').wait_for()
    await p.get_by_text('Pause scrolling',exact=True).press('Enter')
    search=p.get_by_label('Search logs')
    await search.focus()
    await p.keyboard.type("world")
    await p.keyboard.press('Tab')
    await p.keyboard.press('Enter')
    assert 'matches' in await p.locator('.console-status').inner_text()
    await p.get_by_text('Jump to latest').first.press('Enter')
    await p.locator('#console-command').focus()
    await p.keyboard.type('unsubmitted')
    await p.keyboard.press('ArrowUp')
    await p.locator('.tp-instance-tabs a[href="/instances/lobby"]').press('Enter')
    await p.locator('.dk-instance').wait_for()
    await p.locator('.process-history button').get_by_text('RSS',exact=True).click()
    await l.settle(1900)
    assert 'Process RSS' in await p.locator('.process-history').inner_text()
    await p.locator('.player-activity summary').press('Enter')
    await p.locator('.player-activity table').wait_for()
    assert await p.locator('.player-activity table tbody tr').count()>800
    print('PASS keyboard rail, row, console pause/search/jump and tab. RSS and player sample table available.',flush=True)
    await l.visit('/instances/lobby/dashboard')
    assert await p.locator('.tp-instance-tabs a[aria-current]').inner_text()=='Dashboard'
    await p.locator('.tp-host-trigger').click()
    await bounds(p.locator('#host-signal-dialog'))
    assert 'Uptime' in await p.locator('#host-signal-dialog').inner_text()
    await p.keyboard.press('Escape')
    await p.locator('aside nav a[href="/instances"]').first.press('Enter')
    await p.get_by_text('New instance',exact=True).first.press('Enter')
    select=p.locator('dialog[open] [role=combobox]')
    await select.press('Enter')
    await p.keyboard.press('ArrowDown')
    await p.keyboard.press('Enter')
    await p.keyboard.press('Escape')
    await p.get_by_text('Discard changes').press('Enter')
    await p.get_by_text('New instance',exact=True).first.press('Enter')
    assert 'vanilla' in (await select.inner_text()).lower()
    await p.keyboard.press('Escape')
    print('PASS dashboard alias, host signal, software-only dirty guard and creation reset',flush=True)

async def main(dist,folder):
    out=Path(folder);out.mkdir(exist_ok=True,parents=True)
    async with async_playwright() as pw:
        b=await launch(pw)
        for fn,w,mode in [(offline,390,'dark'),(retained,1440,'dark'),(keypath,1440,'light'),(mobile,375,'light')]:
            l=Lab(dist);p=await l.page(b,w,mode)
            try:
                await fn(l,p,out)
                assert not l.errors and not l.writes,(l.errors,l.writes)
            finally:await l.close()
        for m in ['dark','light']:
            l=Lab(dist);p=await l.page(b,768,m)
            await l.visit('/instances/lobby')
            await p.locator('button.menu').tap()
            await l.settle(430)
            await bounds(p.locator('dialog.sheet[open]'))
            await p.keyboard.press('Escape')
            assert not l.errors and not l.writes
            await l.close()
            print('PASS 768',m,'navigation drawer',flush=True)
        await b.close()
if __name__=='__main__':asyncio.run(main(*sys.argv[1:]))
