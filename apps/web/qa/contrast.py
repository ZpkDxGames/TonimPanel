"""Run isolated axe-core contrast audits and directly measure theme and chart tokens."""
from matrix import *
import itertools
RATIOS="""()=>{
const canvas=document.createElement('canvas');canvas.width=canvas.height=1;
const ctx=canvas.getContext('2d',{willReadFrequently:true});
function rgb(token){
 const c=getComputedStyle(document.documentElement).getPropertyValue('--'+token).trim();
 if(!c||!CSS.supports("color",c))throw Error('Missing color '+token+' '+c);
 ctx.clearRect(0,0,1,1);ctx.fillStyle=c;ctx.fillRect(0,0,1,1);return Array.from(ctx.getImageData(0,0,1,1).data).map(n=>n/255);
}
function luminance(p){const f=x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4;return .2126*f(p[0])+.7152*f(p[1])+.0722*f(p[2])}
const blend=(a,b)=>a.map((c,i)=>i===3?1:c*a[3]+b[i]*(1-a[3]));
const result={text:[],graphics:[]};
function check(token,bg,t='text',soft){
 let b=rgb(bg);if(soft)b=blend(rgb(soft),b);
 const a=luminance(blend(rgb(token),b)),v=luminance(b);
 result[t].push([+((Math.max(v,a)+.05)/(Math.min(v,a)+.05)).toFixed(3),token,bg,soft??'']);
}
for(const bg of ['bg-canvas','bg-inset','bg-elevated','bg-surface-solid','bg-rail']){
 for(const token of ['text-1','text-2','text-3','accent','ok','warn','crit','idle'])check(token,bg);
 for(const token of ['accent','ok','warn','crit','idle'])check(token,bg,'text',token+'-soft');
 for(const token of ['line-control','accent','ok','warn','crit','idle','series-1','series-2','series-3'])check(token,bg,'graphics')
}
check('on-accent','accent');check('on-crit','crit-solid');
return result
}"""
async def test(b,dist,mode,acc,sem,axe):
 async with sem:
    l=Lab(dist);p=await l.page(b,1440,mode,acc)
    for view,url in PAGES.items():
        if acc!='sapphire' and view not in ['overview','dashboard','fleet','console','diff','restore']:continue
        l.case={'restore':'offline','login':'login','overview':'crash'}.get(view,'healthy')
        await l.visit(url,160)
        await p.locator(SELECT[view]).first.wait_for(state='attached')
        await l.settle(240)
        await review(p,l,view)
        if view=='overview':
            data=await p.evaluate(RATIOS)
            for k,arr in data.items():
                assert all(a[0]>=(4.5 if k=="text" else 3) for a in arr),arr
                print("RATIO",mode,acc,k,len(arr),min(arr),'under',[a for a in arr if a[0]<(4.5 if k=='text' else 3)],flush=True)
        if axe:
            await p.evaluate(axe)
            data=await p.evaluate("""async()=>{const r=await axe.run(document,{runOnly:['color-contrast'],resultTypes:['violations','incomplete','passes']});return [r.passes[0]?.nodes.length??0,r.incomplete[0]?.nodes.length??0,r.violations.flatMap(v=>v.nodes.map(e=>[e.target,e.any[0]?.data?.contrastRatio,e.any[0]?.data?.fgColor,e.any[0]?.data?.bgColor]))]}""")
            print('AXE',mode,acc,view,json.dumps(data),flush=True)
            assert not data[2],data
    print('Errors',mode,acc,l.errors[:2],l.writes,flush=True)
    assert not l.errors and not l.writes
    await l.close()
async def run(dist,path=''):
    a=Path(path).read_text() if path else ''
    async with async_playwright() as pw:
        b=await launch(pw)
        sem=asyncio.Semaphore(3)
        await asyncio.gather(*(test(b,dist,m,x,sem,a) for m,x in itertools.product(['dark','light'],['sapphire','indigo','cyber-mint'])))
        await b.close()
if __name__=='__main__':asyncio.run(run(*sys.argv[1:]))
