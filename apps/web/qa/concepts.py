"""Two disposable layout prototypes rendered over the archived shell."""
import sys
from fixture import *
async def main(dist,dest):
    folder=Path(dest)
    folder.mkdir(exist_ok=True,parents=True)
    async with async_playwright() as pw:
        b=await launch(pw)
        for width in (1440,390):
            l=Lab(dist)
            p=await l.page(b,width)
            await l.visit('/overview',650)
            await p.add_style_tag(content="""
            #content{padding:24px;display:block} #proto {display:grid;grid-template-columns:repeat(12,1fr);gap:18px}
            #proto section{border-radius:16px;background:var(--bg-surface-solid);padding:20px;grid-column:span 4}
            #proto h2{font-size:18px;margin-bottom:16px;font-weight:700}
            #proto section.list{grid-column:span 8}
            #proto article{display:grid;grid-template-columns:1.4fr 1fr 1fr auto;align-items:center;gap:12px;border-top:1px solid var(--line-default);padding:18px 4px}
            #proto [data-fault=true]{background:var(--crit-soft)} #proto [data-fault=true] span{color:var(--crit)}
            #proto span{color:var(--ok)} #proto a{color:var(--accent);padding:12px;display:inline-block}
            #proto .pairs{display:grid;grid-template-columns:1fr 1fr;gap:16px;grid-column:span 12}
            #proto .pairs article{grid-template-columns:1fr auto;background-color:var(--bg-surface-solid);padding:20px;border-radius:14px}
            #proto .pairs article[data-fault=true]{background:var(--crit-soft)}
            #proto section.wide{grid-column:1/-1} #proto .wide div{display:flex;justify-content:space-between;flex-wrap:wrap}
            @media(max-width:700px){#content{padding:14px}#proto{display:block}#proto section{margin-bottom:16px}#proto article{grid-template-columns:1fr auto}#proto .pairs{grid-template-columns:1fr}}
            """)
            for variant in ['rows','cards']:
                for case in ['healthy','crash']:
                    rows=servers(case)
                    if variant=='rows':rows.sort(key=lambda s:s['status']!='crashed')
                    obs=await p.evaluate("""async ([variant,rows])=>{
                        const el=document.querySelector('main');el.replaceChildren()
                        const add=(parent,tag,text,cls='')=>{let child=document.createElement(tag);child.className=cls;child.textContent=text;parent.append(child);return child}
                        const start=performance.now()
                        add(el,'h1','Overview')
                        const grid=add(el,'div','');grid.id='proto'
                        const host=()=>{const s=add(grid,'section','',variant=='cards'?'wide':'');add(s,'h2','Host capacity');const d=add(s,'div','');['CPU · 25%','Host OS RAM · 6.4 / 16 GiB','Root disk · 42 / 100 GiB'].forEach(x=>add(d,'p',x))};
                        if(variant=='cards')host()
                        const list=add(grid,variant=='rows'?'section':'div','',variant=='rows'?'list':'pairs')
                        if(variant=='rows')add(list,'h2','Server fleet')
                        rows.forEach(s=>{const a=add(list,'article','');a.dataset.fault=s.status=='crashed';const title=add(a,'strong',s.name);add(title,'small',s.software+' '+s.version);add(a,'span',s.status);add(a,'div',(s.players.online??'—')+' players');add(a,'a','Console ↗').href='/instances/'+s.id+'/console'})
                        if(variant=='rows')host()
                        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
                        const fault=grid.querySelector('[data-fault=true]');return {framesMs:Math.round(performance.now()-start),visible:[...grid.querySelectorAll('article strong')].filter(e=>e.getBoundingClientRect().bottom<innerHeight-65).length,firstFaultY:fault?.getBoundingClientRect().top,scanRank:[...grid.querySelectorAll('article')].indexOf(fault)+1}
                    }""",[variant,rows])
                    print(width,variant,case,obs)
                    await p.screenshot(path=folder/f'{variant}-{case}-{width}.png')
            await l.close()
        await b.close()
if __name__=='__main__':asyncio.run(main(*sys.argv[1:]))
