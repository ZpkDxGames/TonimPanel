"""Check CSS preferences, safe-area and keyboard clearance using Chromium emulation."""
from matrix import *

async def check(b,dist,folder):
    for pref in ['reduced-motion','reduced-transparency','forced-colors']:
        l=Lab(dist)
        p=await l.page(b,390)
        cdp=await p.context.new_cdp_session(p)
        if pref=='forced-colors':await p.emulate_media(forced_colors='active')
        else:await cdp.send('Emulation.setEmulatedMedia',{'features':[{'name':'prefers-'+pref,'value':'reduce'}]})
        await l.visit(routes['dashboard'])
        await p.locator('.quick button').last.tap()
        await l.settle(400)
        checks=await p.evaluate("""()=>{
          const el=document.querySelector('dialog.sheet[open]'),s=getComputedStyle(el);
          return {motion:matchMedia('(prefers-reduced-motion: reduce)').matches,transparency:document.documentElement.hasAttribute('data-reduced-transparency'),forced:matchMedia('(forced-colors: active)').matches,
          blur:s.backdropFilter,animation:s.animationName,duration:s.animationDuration,scroll:getComputedStyle(document.documentElement).overflow, running:document.getAnimations().map(a=>a.animationName)}
        }""")
        print(pref,checks,flush=True)
        assert checks[{'reduced-motion':'motion','reduced-transparency':'transparency','forced-colors':'forced'}[pref]]
        assert checks['blur']=='none' and checks['scroll']=='hidden'
        if pref=='reduced-motion':assert (checks['animation']=='none' or checks['duration']=='0s') and not checks['running']
        await p.screenshot(path=folder/(pref+'.png'))
        await p.keyboard.press('Escape')
        assert not l.writes and not l.errors
        await l.close()
    l=Lab(dist)
    p=await l.page(b,390)
    cdp=await p.context.new_cdp_session(p)
    await cdp.send('Emulation.setSafeAreaInsetsOverride',{'insets':{'bottom':34}})
    await l.visit(routes['dashboard'])
    await p.locator(".quick").wait_for()
    await l.settle()
    r=await geometry(p)
    print('inset bottom 34',r,flush=True)
    assert r['.bottom'][0]<=745 and r['.quick'][1]<=r['.bottom'][0]
    await p.screenshot(path=folder/'bottom-inset.png')
    l.case='offline'
    await l.visit(routes['restore'])
    await p.locator('.tp-snapshot').wait_for()
    await review(p,l,'restore')
    field=p.locator('dialog[open] input')
    await field.focus()
    await p.evaluate("""()=>{Object.defineProperty(visualViewport,'height',{configurable:true,value:504});visualViewport.dispatchEvent(new Event('resize'))}""")
    await l.settle()
    for node in [field,p.locator('dialog[open]'),p.locator('.mg-dialog-footer button')]:
        box=await node.bounding_box()
        print('restore keyboard 504 px',box,flush=True)
        assert box['y']+box['height']<=505 and box['y']>=0
    assert await field.evaluate("""e=>{const r=e.getBoundingClientRect(),f=document.querySelector('.mg-dialog-footer').getBoundingClientRect();return f.top>=r.bottom&&document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===e}""")
    await p.screenshot(path=folder/'restore-keyboard.png')
    await p.keyboard.press('Escape')
    assert not l.writes and not l.errors
    await l.close()
    print('PASS preference, safe-area and restore keyboard checks')
async def main(dist,folder):
    folder=Path(folder);folder.mkdir(parents=True,exist_ok=True)
    async with async_playwright() as pw:
        b=await launch(pw)
        await check(b,dist,folder)
        await b.close()
if __name__=='__main__':asyncio.run(main(*sys.argv[1:]))
