"""Render isolated production routes. No site, dev server or credentials required."""
from views import *
PAGES={**routes,'players':'/instances/lobby/players','mods':'/instances/lobby/mods','health':'/health','activity':'/activity','preferences':'/preferences','login':'/overview'}
SELECT={'overview':'.roster-panel','fleet':'.fleet-page','console':'.logs [data-severity]','dashboard':'.dk-kpi-tile','diff':'#motd','restore':'.tp-snapshot','players':'.manage-panel','mods':'.manage-panel','activity':'.admin-audit-kpi','health':'.admin-health','preferences':'#preference-theme','login':'input[name=totp]'}
async def review(p,l,view):
    if view=='diff':
        await p.locator('#motd').fill('Welcome to Lobby')
        await p.get_by_text('Review changes',exact=True).first.click()
    elif view=='restore':
        await p.locator('button[aria-label^="Actions for snapshot"]').click()
        await p.get_by_role('menuitem',name='Restore').click()
    else:return
    await p.locator('.mg-dialog[open]').wait_for()
    await l.settle(340)

async def render(b,dist,folder,width,mode,sem,acc='sapphire',views=PAGES):
 async with sem:
    l=Lab(dist);p=await l.page(b,width,mode,acc)
    failed=[]
    for view,url in views.items():
        try:
            l.case='offline' if view=='restore' else 'login' if view=='login' else 'healthy'
            await l.visit(url,140)
            await p.locator(SELECT[view]).first.wait_for(state="attached")
            await l.settle(1820 if view=="dashboard" else 220)
            await review(p,l,view)
            v=await p.evaluate("""()=>{
              const el=s=>document.querySelector(s), r=s=>el(s)?.getBoundingClientRect()
              const root=el("dialog[open]")??document, menu=r("dialog[open]")
              const rects=[...document.querySelectorAll(".server-roster tbody tr")].map(x=>[x.dataset.server,Math.round(x.getBoundingClientRect().bottom),x.querySelector('a[href$="/console"]')?.getBoundingClientRect().right])
              const touch=[...root.querySelectorAll('button,a,summary,select,input:not([type=radio],[type=checkbox]),textarea')].filter(e=>e.offsetWidth&&!e.closest('.sr-only')&&!e.matches('[type=hidden]')&&(e.offsetWidth<44||e.offsetHeight<44)).map(e=>[e.getAttribute('aria-label')||e.textContent.trim().slice(0,13)||e.className,e.offsetWidth,e.offsetHeight])
              return {mode:document.documentElement.dataset.colorMode,accent:document.documentElement.dataset.theme,dx:document.documentElement.scrollWidth-innerWidth,menu:menu?[menu.left,innerWidth-menu.right,menu.top,innerHeight-menu.bottom]:null,rows:rects,host:r('.host-capacity')?.y, command:r('.terminal form')?.bottom,dock:r('.bottom')?.top,touch:innerWidth<1024?touch:[]}
            }""")
            if width in [1440,390] or (mode=='dark' and view in ('overview','dashboard','console','fleet')):await p.screenshot(path=folder/f'{width}-{mode}-{view}.png')
            print(width,mode,view,json.dumps(v),flush=True)
            assert v['mode']==mode and v['accent']==acc and v['dx']==0 and (not v['menu'] or min(v['menu'])>=-1),v
            assert not v['touch'],v['touch']
            if view in ('overview','fleet'):
                assert len(v['rows'])==4
                if width==1440: assert all(x[1]<=900 and x[2] and x[2]<=1440 for x in v['rows'])
                if width<640:assert v['rows'][0][1]<min(v['host'],v['dock'])
            if view=='console' and width<640:assert v['command']<=v['dock']
        except Exception as exc:
            failed.append(view)
            print('FAIL',width,mode,view,repr(exc),flush=True)
            await p.screenshot(path=folder/f'issue-{width}-{mode}-{view}.png')
    print('TRANSPORT',width,mode,l.errors,l.writes,flush=True)
    await l.close()
    return failed+l.errors+l.writes
async def main(dist,folder):
    folder=Path(folder);folder.mkdir(parents=True,exist_ok=True)
    sem=asyncio.Semaphore(3)
    async with async_playwright() as pw:
        b=await launch(pw)
        print('Browser',b.version,'CSP',CSP)
        results=await asyncio.gather(*(render(b,dist,folder,w,m,sem) for w in [390,1440,375,768,1024] for m in ['dark','light']))
        await b.close()
        assert not any(results),results
        print("PASS production matrix")
if __name__=='__main__':asyncio.run(main(*sys.argv[1:]))
