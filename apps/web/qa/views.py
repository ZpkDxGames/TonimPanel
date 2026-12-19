import sys, traceback
from fixture import *
routes={'overview':'/overview','fleet':'/instances','dashboard':'/instances/lobby','console':'/instances/lobby/console','diff':'/instances/lobby/settings','restore':'/instances/lobby/worlds'}
async def capture(browser,dist,folder,width,mode,views=routes):
    folder.mkdir(exist_ok=True,parents=True)
    lab=Lab(dist)
    p=await lab.page(browser,width,mode)
    for view,url in views.items():
        lab.case='offline' if view=='restore' else 'healthy'
        await lab.visit(url)
        await p.locator({'overview':'h1','fleet':'h1','dashboard':'.dk-kpi-tile','console':'.logs [data-severity]','diff':'#motd','restore':'.tp-snapshot'}[view]).first.wait_for(state='attached')
        await lab.settle()
        try:
            if view=='diff':
                await p.locator('#motd').fill('Welcome to Lobby')
                await p.get_by_text('Review changes',exact=True).first.click()
                await lab.settle()
            if view=='restore':
                await p.locator('button[aria-label^="Actions for snapshot"]').click()
                await p.get_by_role('menuitem',name='Restore').click()
                await lab.settle()
            if view=='dashboard':
                print(width,mode,await geometry(p),flush=True)
            await p.screenshot(path=folder/f'{width}-{mode}-{view}.png')
        except Exception as e:
            print('issue',view,e,(await p.locator('body').inner_text())[-500:],flush=True)
            await p.screenshot(path=folder/f'{width}-{mode}-{view}-error.png')
    print(width,mode,'errors',lab.errors,'writes',lab.writes,flush=True)
    await lab.close()
async def geometry(p):
    return await p.evaluate("""()=>Object.fromEntries(['.tp-instance-tabs','.dk-kpi-gauge-row svg','.dk-kpi-tile','.quick','.bottom','.terminal form'].map(s=>{let e=document.querySelector(s);if(!e)return [s,null];let r=e.getBoundingClientRect();return [s,[r.top,r.bottom,getComputedStyle(e).top]]}))""")
async def main(dist,folder):
    async with async_playwright() as pw:
        b=await launch(pw)
        await asyncio.gather(*(capture(b,dist,Path(folder),w,m) for w in [390,1440] for m in ['dark','light']))
        await b.close()
if __name__=='__main__':asyncio.run(main(*sys.argv[1:]))
