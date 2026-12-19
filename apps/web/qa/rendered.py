"""Read actual painted backgrounds behind visible runs. Supplements axe's gradient exclusions."""
import base64
from matrix import Lab, launch, async_playwright, asyncio, sys, PAGES, SELECT, review

RUNS = """() => {
  const root = document.querySelector('dialog[open]') || document.body;
  const runs = [];
  function sample(el, rect, pseudo = '') {
    if (el.closest(':disabled, [aria-disabled=true], .sr-only, svg, script, style') ||
        rect.width < 3 || rect.height < 4 || rect.bottom < 0 || rect.top > innerHeight) return;
    const css = getComputedStyle(el, pseudo || null);
    if (css.visibility !== 'visible') return;
    let opacity = pseudo ? Number(css.opacity) : 1;
    for (let parent = el; parent; parent = parent.parentElement) opacity *= Number(getComputedStyle(parent).opacity);
    if (opacity < .01) return;
    const y = Math.floor(rect.top + rect.height * .5);
    const xs = [.2,.5,.8].map(f => Math.floor(rect.left + rect.width * f))
        .filter(x => x >= 0 && x < innerWidth && y >= 0 && y < innerHeight && el.contains(document.elementFromPoint(x,y)));
    if (xs.length) runs.push({name: el.tagName + '.' + el.className + pseudo, xs, y, color: css.color, opacity});
  }
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  while (walk.nextNode()) {
    const node = walk.currentNode;
    if (!node.nodeValue.trim()) continue;
    range.selectNodeContents(node);
    for (const r of range.getClientRects()) sample(node.parentElement,r);
  }
  for (const el of root.querySelectorAll('input:not([type=radio],[type=checkbox],[type=range]), textarea')) {
    if (el.value || el.placeholder) sample(el, el.getBoundingClientRect(), el.value ? '' : '::placeholder');
  }
  return runs;
}"""

MEASURE = """async ([png,runs]) => {
  const img = new Image();
  img.src='data:image/png;base64,'+png;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width=img.width;canvas.height=img.height;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(img,0,0);
  const back=ctx.getImageData(0,0,img.width,img.height).data;
  const lum = rgb => rgb.slice(0,3).reduce((v,b,i) => {
    const x=b/255;
    return v+[.2126,.7152,.0722][i]*(x<=.04045?x/12.92:((x+.055)/1.055)**2.4);
  },0);
  const results = runs.map(({xs,y,color,name,opacity})=>{
    ctx.clearRect(0,0,1,1);ctx.fillStyle=color;ctx.fillRect(0,0,1,1);
    const fg=Array.from(ctx.getImageData(0,0,1,1).data),alpha=opacity*fg[3]/255;
    const ratios=xs.map(x=>{
      const i=(y*img.width+x)*4, bg=Array.from(back.slice(i,i+3));
      const a=lum(bg),b=lum(bg.map((v,k)=>v*(1-alpha)+fg[k]*alpha));
      return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
    });
    return [Math.min(...ratios),name,xs,y,color];
  });
  return [results.length,Math.min(...results.map(r=>r[0])),results.filter(r=>r[0]<4.5)];
}"""

async def scan(b,dist,width,theme,accent,sem):
    async with sem:
        lab=Lab(dist)
        p=await lab.page(b,width,theme,accent)
        reader=await p.context.new_page()
        failures=[]
        try:
            for view,url in PAGES.items():
                lab.case={'restore':'offline','login':'login','overview':'crash'}.get(view,'healthy')
                await lab.visit(url,170)
                await p.locator(SELECT[view]).first.wait_for(state='attached')
                await lab.settle(250)
                await review(p,lab,view)
                runs=await p.evaluate(RUNS)
                # Keep currentColor, outlines, backgrounds and layout. Only suppress the glyph fill.
                png=await p.screenshot(style='*, *::placeholder { -webkit-text-fill-color: transparent !important; caret-color: transparent !important }')
                count,ratio,issues=await reader.evaluate(MEASURE,[base64.b64encode(png).decode('ascii'),runs])
                print(width,theme,accent,view,count,round(ratio,3),issues[:6],flush=True)
                assert count > 0
                failures.extend(issues)
            assert not lab.errors and not lab.writes
        finally:
            await lab.close()
        return failures

async def main(dist,*accents):
    async with async_playwright() as pw:
        b=await launch(pw)
        sem=asyncio.Semaphore(3)
        results=await asyncio.gather(*(scan(b,dist,w,m,a,sem) for a in (accents or ['sapphire','cyber-mint','indigo'])
                    for w in [390,1440] for m in ['dark','light']))
        await b.close()
        assert not any(results),sum(map(len,results))
        print('PASS painted background samples')
if __name__=='__main__':asyncio.run(main(*sys.argv[1:]))
