import sys
from views import *

async def check(lab,width):
    p=lab.p
    await lab.settle()
    r=await geometry(p)
    print(width,r,flush=True)
    assert r['.tp-instance-tabs'][1]+6<=r['.dk-kpi-tile'][0],r
    if r['.dk-kpi-gauge-row svg']: assert r['.tp-instance-tabs'][1]+6<=r['.dk-kpi-gauge-row svg'][0]
    if width<640: assert r['.quick'][1]<=r['.bottom'][0]
    assert await p.evaluate('document.documentElement.scrollWidth<=innerWidth')
async def test(browser,dist,mode):
    lab=Lab(dist)
    p=await lab.page(browser,390,mode)
    await lab.visit('/instances/lobby')
    await check(lab,390)
    for width in [375,768,390]:
        await p.set_viewport_size(dict(width=width,height=844))
        await check(lab,width)
    await p.evaluate('scrollTo(0,document.documentElement.scrollHeight)')
    await lab.settle()
    assert await p.evaluate("""()=>{const els=[...document.querySelectorAll('main button,main summary')].filter(e=>!e.closest('dialog,.quick')&&e.offsetHeight); return els.at(-1).getBoundingClientRect().bottom<=document.querySelector('.quick').getBoundingClientRect().top}""")
    await p.evaluate('scrollTo(0,0)')
    await p.locator('.tp-instance-tabs a[href$="/console"]').click()
    await p.locator('input[aria-label=Command]').focus()
    await p.evaluate("""()=>{Object.defineProperty(visualViewport,'height',{configurable:true,value:504});visualViewport.dispatchEvent(new Event('resize'))}""")
    await lab.settle()
    assert not await p.locator('.bottom').is_visible()
    box=await p.locator('input[aria-label=Command]').bounding_box()
    assert box['y']+box['height']<=504 and box['y']>=0,box
    assert await p.locator('#console-command').evaluate("e=>{const r=e.getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===e}")
    print('PASS',mode,'console keyboard hit test',box,flush=True)
    await p.evaluate("""()=>{delete visualViewport.height;visualViewport.dispatchEvent(new Event('resize'))}""")
    await p.locator('.tp-instance-tabs a[href="/instances/lobby"]').click()
    await check(lab,390)
    assert not lab.errors and not lab.writes,(lab.errors,lab.writes)
    print('PASS',mode,'initial, resize, scroll, switch and return',flush=True)
    await lab.close()
async def verify(dist):
    async with async_playwright() as pw:
        b=await launch(pw)
        for mode in ['dark','light']:await test(b,dist,mode)
        await b.close()
if __name__=='__main__':asyncio.run(verify(sys.argv[1]))
