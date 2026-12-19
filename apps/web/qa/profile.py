"""Profile an isolated, fictional 10,000-line ring. No user interaction or live host."""
from fixture import *
import sys,statistics
async def run(dist,out):
 out=Path(out);out.mkdir(exist_ok=True,parents=True)
 async with async_playwright() as pw:
    b=await launch(pw)
    l=Lab(dist);l.lines=10000
    p=await l.page(b,1440)
    await p.add_init_script("""
      window.longTasks=[];window.slowFrames=[];
      new PerformanceObserver(list => {
        for(const entry of list.getEntries()) longTasks.push([entry.startTime,entry.duration])
      }).observe({type:"longtask"});
      if (PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')) {
        new PerformanceObserver(list => {
          for(const e of list.getEntries()) slowFrames.push({
            start:e.startTime,duration:e.duration,blocking:e.blockingDuration,
            render:e.renderStart ? Math.round(e.startTime+e.duration-e.renderStart):null,
            scripts:e.scripts.map(s=>[s.invokerType,s.sourceFunctionName,s.duration,s.forcedStyleAndLayoutDuration])
          });
        }).observe({type:"long-animation-frame"});
      }
    """)
    start=time.perf_counter()
    await l.visit('/instances/lobby/console',400)
    await p.get_by_text('10000 lines',exact=False).first.wait_for(timeout=20000)
    print('navigation until 10k lines reported, ms',round((time.perf_counter()-start)*1000),flush=True)
    await l.settle(800)
    print('mounted,top,height',await p.evaluate("""()=>[document.querySelectorAll('.logs [data-severity]').length,document.querySelector('.logs').scrollTop,document.querySelector('.logs').scrollHeight]"""))
    await p.screenshot(path=out/'console-10k.png')
    payloads=[batch('lobby',10001+20*i,20) for i in range(30)]
    async def send():
        for msg in payloads:
            l.sockets[-1].send(msg)
            await asyncio.sleep(.1)
    async def frames(scroll):
        t=await p.evaluate("""async scroll=>{
          const el=document.querySelector('.logs'),start=performance.now(),max=el.scrollHeight-el.clientHeight;
          let prev,peak=0, min=Infinity; const times=[];
          await new Promise(resolve=>requestAnimationFrame(function measure(t){
            if(prev)times.push(t-prev); prev=t;
            const z=el.querySelectorAll('[data-severity]').length;
            peak=Math.max(peak,z);min=Math.min(min,z);
            if(scroll)el.scrollTop=Math.round(max*(1-(t-start)/3300*.91));
            if(t-start<3300)requestAnimationFrame(measure);else resolve()
          }));
          const end=performance.now();
          await new Promise(resolve=>setTimeout(resolve,100));
          return {min,peak,times,tasks:longTasks.filter(x=>x[0]>=start && x[0]<end).map(x=>x[1]),
            slow:slowFrames.filter(x=>x.start>=start && x.start<end)}
        }""",scroll)
        values=sorted(t['times'])
        print('scroll' if scroll else 'stream',json.dumps(dict(frames=len(values),ms_p50=round(statistics.median(values),2),ms_p95=round(values[int(.95*len(values))],2),ms_max=round(max(values),2),mounted=[t['min'],t['peak']],longTasks=t['tasks'])),flush=True)
        if t['slow']: print('long animation frames',json.dumps(t['slow']),flush=True)
        assert 0<t['peak']<100
    await asyncio.gather(frames(False),send())
    await l.settle()
    await p.get_by_text('Pause scrolling').first.click()
    await frames(True)
    await l.settle()
    first=await p.locator('.logs [data-severity]').first.get_attribute('data-seq')
    l.sockets[-1].send(batch('lobby',10601,80))
    await l.settle()
    if first:
        assert first==await p.locator('.logs [data-severity]').first.get_attribute('data-seq')
    await p.get_by_label('Search logs').fill('Failed to load')
    await p.locator('.console-search-group button').last.click()
    await l.settle()
    await p.screenshot(path=out/'log-search.png')
    print('search',await p.locator('.console-status').inner_text(),flush=True)
    await p.get_by_text('Jump to latest').first.click()
    await l.settle()
    bottom=await p.locator('.logs').evaluate('e=>e.scrollHeight-e.clientHeight-e.scrollTop')
    print('return distance from tail px',bottom,'paused first sequence',first,'transport',l.errors,l.writes,flush=True)
    assert bottom<2 and not l.errors and not l.writes
    await l.close();await b.close()
if __name__=='__main__':asyncio.run(run(*sys.argv[1:]))
