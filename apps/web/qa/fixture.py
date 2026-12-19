"""Browser-only, deny-by-default transport. Give this an isolated Vite production output."""
import asyncio, json, os, math, mimetypes, time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit, parse_qs
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[3]
ORIGIN = 'https://panel.example.test'
CSP = (ROOT / 'deploy/Caddyfile.example').read_text().split('Content-Security-Policy "')[1].split('"')[0].replace('{host}', 'panel.example.test')
def fixture(name):
    return json.loads((ROOT / f'contracts/fixtures/{name}.json').read_text())

def stamp(delta=0):
    return datetime.fromtimestamp(int(time.time())+delta,timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')

def servers(case):
    rows = []
    if case=='empty': return rows
    for i, name in enumerate(['Velocity','Lobby','Survival','Towny']+([f'Build server {n:03}' for n in range(1,197)] if case=='large' else [])):
        key=name.lower().replace(' ','-')
        s=fixture('api_instance_summary')
        s.update(name=name,id=key,version='26.3',pid=2801+i,exposure='private',address=f'127.0.0.1:{25565+i}',uptime_seconds=max(0,225335-i*860))
        s['players'].update(online=[0,4,12,7][i%4],max=60)
        s['resources'].update(cpu_percent=[2.7,14.3,36.8,21.6][i%4],ram_used_bytes=int([.7,2.2,3.6,2.8][i%4]*2**30))
        if not i:
            s.update(software='velocity',version='4.4.0',address='play.example.com:25565',exposure='public')
            s['players']={'online':None,'max':None}
            s['resources']['ram_allocated_bytes']=2**30
            s['capabilities']['management_protocol']=False
        elif case!='missing':
            s['capabilities']['deep_metrics_adapter']=True
            s['game_metrics'].update(tps=19.9,mspt_avg=17.5,mspt_p95=27.4,loaded_chunks=1532,entity_count=418)
        if case=='rss':
            s['resources'].update(ram_used_bytes=int(5.6*2**30),cpu_percent=125)
        if case=='long':
            s.update(name=name+'-NorthRegion'*7,address='games.'+'verylongsubdomain'*3+'.example.com:25565')
        if (case in ('crash','large') and i==2) or (case=='offline' and i==1):
            s.update(pid=None,status='offline',uptime_seconds=0)
            s['resources'].update(ram_used_bytes=None,cpu_percent=None)
            s['players'].update(online=None,max=None)
            s['capabilities'].update(management_protocol=False,deep_metrics_adapter=False)
            s['game_metrics']=fixture('api_instance_summary')['game_metrics']
            if case!='offline':
                s.update(status='crashed',status_reason='Process exited unexpectedly',last_crash=dict(exit_code=1,signal=None,crashed_at=stamp(-52),lines=['[Server thread/ERROR] Failed to load world data','[Server thread/INFO] Stopping server']))
        if case=='transition' and i: s.update(status=['','starting','stopping','restarting'][i])
        rows.append(s)
    return rows

def frame(case):
    f=fixture('ws_vps_telemetry')
    f.update(timestamp=stamp(-90 if case=='stale' else 0))
    f['payload']['hostname']='node.example.com'
    return f

def batch(key, start, count):
    b=fixture('ws_console_batch')
    b.update(timestamp=stamp())
    example=b['payload']['lines'][0]
    events=['Loading server configuration','Preparing level "world"','Preparing spawn area · 84%','Time elapsed: 1280 ms','Done (4.512s)! For help, type "help"','[Server] Saving chunks for level world','World save complete','Player joined the game','Issued server command: /list','Saved the game','Player left the game','Preparing region files','There are 4 of a max of 60 players online']
    b['payload'].update(instance_id=key,lines=[dict(example,seq=i,timestamp=stamp(i-start-count),level='WARN' if i%29==0 else ('ERROR' if i%131==0 else 'INFO'),message=(f"Can't keep up! Running {i+1000}ms behind" if i%29==0 else ('Failed to load chunk' if i%131==0 else events[i%len(events)]))) for i in range(start,start+count)])
    return json.dumps(b)

class Lab:
    def __init__(self,dist,case='healthy'):
        self.dist=Path(dist).resolve()
        self.case=case
        self.errors=[]
        self.writes=[]
        self.lines=80
        self.sockets=[]
        self.seq=0
        self.origin=int(time.time())
        self.tasks=set()
    async def page(self,browser,width=1440,mode='dark',accent='sapphire',height=None,**kw):
        self.context=c=await browser.new_context(viewport=dict(width=width,height=height or (844 if width<640 else 900)),has_touch=width<1024,is_mobile=width<640,service_workers='block',color_scheme=mode,**kw)
        await c.route('**/*',self.route)
        await c.route_web_socket('**/*', self.socket)
        await c.add_init_script("localStorage.setItem('tonimpanel.accent',"+json.dumps(accent)+");")
        self.p=p=await c.new_page()
        p.set_default_timeout(4500)
        p.on('pageerror',lambda e:self.errors.append(str(e)))
        p.on('console',lambda m:self.errors.append(m.text) if 'Content Security Policy' in m.text and 'violat' in m.text else None)
        return p
    async def socket(self,ws):
        assert ws.url=='wss://panel.example.test/ws/telemetry'
        self.sockets.append(ws)
        def receive(msg):
            r=json.loads(msg)
            if r['type']=='subscribe':
                if r['instance_id']=='survival' and self.case in ('crash','large'):return
                for n in range(0,self.lines,500):
                    ws.send(batch(r['instance_id'],n+1,min(500,self.lines-n)))
                self.seq=self.lines
        ws.on_message(receive)
        async def run():
            try:
                while self.p and not self.p.is_closed():
                    if self.case=='reconnect':
                        await ws.close(code=1011)
                        break
                    ws.send(json.dumps(frame(self.case)))
                    await asyncio.sleep(1)
            except Exception as exc:
                if not self.p.is_closed(): self.errors.append(str(exc))
        t=asyncio.create_task(run())
        self.tasks.add(t)
        t.add_done_callback(self.tasks.discard)
    async def route(self,r):
        u=urlsplit(r.request.url)
        if u.netloc!='panel.example.test':
            self.errors.append('External request '+u.netloc)
            return await r.abort()
        path=u.path
        if not path.startswith('/api/'):
            f=(self.dist/path[1:]).resolve()
            if not f.is_relative_to(self.dist):return await r.abort()
            if not f.is_file(): f=self.dist/'index.html'
            return await r.fulfill(path=f,content_type=mimetypes.guess_type(f)[0] or 'application/octet-stream',headers={'Content-Security-Policy':CSP})
        if r.request.method!='GET':
            if path=='/api/auth/activity':return await r.fulfill(status=204)
            self.writes.append([r.request.method,path])
            return await r.fulfill(status=409,json=fixture('api_error'))
        if path=='/api/auth/me' and self.case=='login':return await r.fulfill(status=401,json=fixture('api_error'))
        if self.case=='detail-error' and path=='/api/instances/lobby':return await r.fulfill(status=503,json=fixture('api_error'))
        if path=='/api/instances' and self.case=='loading':await asyncio.sleep(2)
        if (self.case=='error' and path=='/api/instances') or (self.case=='reconnect' and path.endswith('/latest')) or (self.case=='history-error' and path.endswith(('history','cpu-trend'))):
            return await r.fulfill(status=503,json=fixture('api_error'))
        tail=path.split('/')[-1]
        types={'me':'auth_me','sessions':'sessions','health':'shell_health','audit':'audit_page','backups':'files_backups','settings':'files_settings','files':'files_listing','text':'files_text','mods':'files_mods','players':'players','gamerules':'gamerules'}
        if path=='/api/instances':d=dict(instances=servers(self.case))
        elif tail=='latest':d=frame(self.case)
        elif tail=='cpu-trend':
            # History shifts on refresh, but samples already recorded must be immutable.
            now=int(time.time());shift=now-self.origin
            d=dict(points=[dict(timestamp=datetime.fromtimestamp(self.origin+i-899,timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),percent=None if 362<i<393 else round(22+7*math.sin(i/38)+4*math.sin(i/9)+2*math.cos(i/3)+max(0,42-abs(604-i)*1.2)+max(0,28-abs(173-i)),1)) for i in range(shift,shift+900)])
        elif tail=='history':
            d=fixture('api_telemetry_history')
            d['range']=parse_qs(u.query)['range'][0]
            d['points']=[dict(d['points'][int(i==28)],timestamp=stamp((i-60)*60),**({} if i==28 else dict(cpu_avg_percent=21.4+4*math.sin(i/2)))) for i in range(60)]
            d['markers'][0].update(timestamp=stamp(-1200),instance_id='survival')
        elif tail in types:
            d=fixture('api_'+types[tail])
            if tail=='settings':
                d.update(eula=True,entries=[dict(key=k,value=v) for k,v in zip('online-mode motd max-players white-list view-distance simulation-distance spawn-protection gamemode difficulty pvp allow-flight'.split(),'true Welcome 60 true 10 8 16 survival normal true false'.split())])
                if self.case=="conflict":d.update(revision="b"*64);d["entries"][1]["value"]="Changed on server"
            if tail=='players':
                d.update(online=[dict(d['online'][0],name=n,id=f'00000000-0000-4000-8000-00000000000{i}') for i,n in enumerate(['Raven','Demo','Alex','River'])],history=[dict(timestamp=stamp(i-899),count=[1,2,4,3,4,5,6,5,3,4][i//90]) for i in range(900) if not 512<i<525])
            if tail=='backups':d['items'][0].update(size=1810352694,timestamp=stamp(-7200),verified_at=stamp(-7140))
            if tail=='health':d.update(uptime_seconds=86421)
        elif path.startswith('/api/instances/'):d=next((s for s in servers(self.case) if s['id']==tail),None)
        else:
            self.errors.append('Unknown '+path)
            return await r.abort()
        return await r.fulfill(json=d)
    async def visit(self,path,wait=320):
        await self.p.goto(ORIGIN+path)
        await self.settle(wait)
    async def settle(self,wait=320):
        await self.p.wait_for_timeout(wait)
        await self.p.evaluate('document.fonts.ready.then(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true)))))')
    async def close(self):
        for t in self.tasks:t.cancel()
        await self.context.close()

async def launch(pw):
    return await pw.chromium.launch(executable_path=os.getenv('CHROMIUM') or None,args=['--disable-dev-shm-usage','--no-sandbox','--disable-background-networking'])
