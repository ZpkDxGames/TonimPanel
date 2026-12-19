"""Encode time-stamped Chromium screencasts of the offline fixture."""
from fixture import *
import base64, sys, subprocess, tempfile

async def desktop(l,p):
    await p.wait_for_timeout(600)
    await p.locator('.rail-switcher-trigger').click()
    await p.wait_for_timeout(790)
    await p.locator('dialog[open] a[href="/instances/towny"]').click()
    await l.settle(940)
    await p.locator('.tp-instance-tabs a[href$="/console"]').click()
    await l.settle(950)
    l.case='reconnect'
    await l.sockets[-1].close(code=1011)
    await l.settle(920)
    l.case='healthy'
    reconnect=p.get_by_text('Reconnect stream',exact=True)
    if await reconnect.is_visible():await reconnect.click()
    await p.locator('#console-command:enabled').wait_for()
    await l.settle(850)
    await p.locator('aside nav a').filter(has_text='Overview').first.click()
    await p.locator('.processor .trend-inspector-plot').wait_for()
    await l.settle(650)
    await p.locator('.processor').evaluate("e=>e.scrollIntoView({block:'center',behavior:'instant'})")
    await p.wait_for_timeout(320)
    r=await p.locator('.processor .trend-inspector-plot').bounding_box()
    for i in range(9,86,2):
        await p.mouse.move(r['x']+r['width']*i/100,r['y']+65)
        await p.wait_for_timeout(38 if i!=41 else 380)
    await p.wait_for_timeout(620)

async def phone(l,p):
    await p.wait_for_timeout(630)
    await p.locator('.quick button').last.tap()
    await l.settle(1200)
    await p.keyboard.press('Escape')
    await p.wait_for_timeout(560)
    await p.locator('.quick button').first.tap()
    await l.settle(1200)
    await p.keyboard.press('Escape')
    await p.wait_for_timeout(580)
    await p.locator('.bottom button').nth(2).tap()
    await p.locator('.tp-snapshot').wait_for()
    await p.wait_for_timeout(890)

async def record(b,dist,width,fn,target):
    l=Lab(dist)
    p=await l.page(b,width)
    await l.visit('/instances/lobby',600)
    cdp=await p.context.new_cdp_session(p)
    with tempfile.TemporaryDirectory() as temp:
        frames=[]
        async def frame_capture(event):
            await cdp.send('Page.screencastFrameAck',{'sessionId':event['sessionId']})
            name=f'{len(frames):05}.jpg'
            (Path(temp)/name).write_bytes(base64.b64decode(event['data']))
            frames.append((event['metadata']['timestamp'],name))
        cdp.on('Page.screencastFrame',frame_capture)
        await cdp.send('Page.startScreencast',{'format':'jpeg','quality':93,'everyNthFrame':1})
        await fn(l,p)
        end=time.time()
        await cdp.send('Page.stopScreencast')
        await p.wait_for_timeout(130)
        assert frames and not l.errors and not l.writes,(l.errors,l.writes)
        await l.close()
        frames.sort()
        with open(Path(temp)/'frames.txt','w') as f:
            for (t,path),(next_t,_) in zip(frames,frames[1:]+[(end,'')]):
                print("file",path,file=f)
                print("option framerate 1000",file=f)
                print("duration",max(.001,next_t-t),file=f)
            print("file",frames[-1][1],file=f)
            print("option framerate 1000",file=f)
        subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','concat','-safe','0','-i','frames.txt','-vf','fps=30,format=yuv420p','-c:v','libx264','-threads','4','-crf','17','-movflags','+faststart',str(target.resolve())],cwd=temp,check=True)
        print('PASS',target,len(frames),'changed frames,',round(end-frames[0][0],2),'s, no writes or errors',flush=True)

async def main(dist,folder):
    target=Path(folder)
    target.mkdir(parents=True,exist_ok=True)
    async with async_playwright() as pw:
        b=await launch(pw)
        for width,fn in [(1440,desktop),(390,phone)]:
            await record(b,dist,width,fn,target/f'TonimPanel-{fn.__name__.title()}.mp4')
        await b.close()
if __name__=='__main__':asyncio.run(main(*sys.argv[1:]))
