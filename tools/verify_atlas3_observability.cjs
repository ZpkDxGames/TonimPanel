/* Atlas 3 independent Metrics / Activity production-bundle verification.
 * QA_DIST: exact local candidate, QA_PLAYWRIGHT / QA_CHROMIUM: local browser,
 * QA_ARTIFACTS: evidence directory. Synthetic read-only HTTP / WS only.
 * QA_REPO optional (default script's parent repository); only synthetic loopback.
 */
const {chromium}=require(process.env.QA_PLAYWRIGHT||'playwright-core');
const fs=require('node:fs'),http=require('node:http'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(process.env.QA_REPO||path.join(__dirname,'..')),dist=process.env.QA_DIST||path.join(root,'apps/daemon/internal/webui/dist');
const fx=k=>JSON.parse(fs.readFileSync(path.join(root,'contracts/fixtures',k+'.json'),'utf8'));
const iso=ms=>new Date(ms).toISOString(),stamp=()=>iso(Date.now());
const sizes=[[1440,900],[1920,1080],[1024,768],[390,844]];
const evidence=process.env.QA_ARTIFACTS||path.resolve('atlas3-qa-evidence');fs.mkdirSync(evidence,{recursive:true});
const phase2Fixture=process.env.QA_ATLAS_PHASE2==='1';
const atlasFixture=true;
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.svg':'image/svg+xml'};
const srv=http.createServer((req,res)=>{try{
 const u=new URL(req.url,'http://localhost'),asset=path.resolve(dist,'.'+(u.pathname==='/'?'/index.html':u.pathname));
 if(!asset.startsWith(path.resolve(dist)+path.sep))throw Error('outside fixture root');
 const b=fs.readFileSync(asset);
 // Production Caddyfile policy; only the WS scheme is adapted to local HTTP.
 const csp="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws://"+req.headers.host+"; frame-ancestors 'none'; object-src 'none'; base-uri 'none'";
 res.writeHead(200,{'Content-Type':mime[path.extname(asset)]||'application/octet-stream','Content-Security-Policy':csp,'Cache-Control':'no-store'});res.end(b);
}catch{res.writeHead(404).end();}});
const profile=[['lobby','Lobby','paper'],['smp','SMP','paper'],['towny','Towny','paper'],['velocity','Velocity','velocity'],['tonimbedrock','TonimBedrock','bds']];
const instances=()=>profile.map(([id,name,software],i)=>{
 const s=fx(software==='bds'?'api_instance_bedrock_summary':'api_instance_summary');
 const sample={...s,id,name,software,pid:1001+i,version:software==='bds'?'1.26.71.1':software==='velocity'?'4.4.0':'26.4.1',status:'online',uptime_seconds:3600,
  capabilities:{management_protocol:software==='paper',deep_metrics_adapter:software==='paper'},players:{online:software==='paper'?1:0,max:software==='velocity'?50:20},
  game_metrics:{...s.game_metrics,tps:software==='paper'?20:null,mspt_avg:software==='paper'?1.2:null,configured_tick_rate:software==='paper'?20:null},
  address:'fixture.invalid:'+String(25565+i)};
 if(atlasFixture){
  const numbers={lobby:[1,10,8.4,1.4,2,1],smp:[2,20,14,2.4,5,3],towny:[0,20,9.6,3.4,6,1],velocity:[3,50,2,.4,1,null],tonimbedrock:[null,20,28,2.7,0,null]}[id];
  const [online,max,cpu,rss,heap,mspt]=numbers;
  sample.players={online,max};sample.resources={cpu_percent:cpu,ram_used_bytes:Math.round(rss*2**30),ram_allocated_bytes:Math.round(heap*2**30)};
  sample.game_metrics={...sample.game_metrics,tps:software==='paper'?20:null,mspt_avg:mspt};
 }
 return sample;
});
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const playerFor=id=>({id:uuid(profile.findIndex(x=>x[0]===id)+1),name:({lobby:'Guide',smp:'Survivor',towny:'Builder'})[id]??'Guest'});
const frame=()=>{
 const value={...fx('ws_vps_telemetry'),timestamp:stamp()};
 if(atlasFixture){
  const mem=value.payload.memory,disk=value.payload.disk;
  mem.total_bytes=Math.round(23.4*2**30);mem.used_bytes=Math.round(10.1*2**30);mem.available_bytes=mem.total_bytes-mem.used_bytes;
  disk.total_bytes=193*2**30;disk.used_bytes=Math.round(diskPct/100*193*2**30);
  // Synthetic time-series values for comparable illustration, not production evidence.
  value.payload.cpu.total_percent=Math.round((21+Math.sin(Date.now()/2800)*3.6)*10)/10;
 }
 return value;
};
const policy={status:'disabled',reason:'Provider checking is disabled.',checked_at:'',provider:'',project_id:'',release:null};
const gen=Date.now()-300000,artifact=(platform)=>({filename:'FixturePlugin.jar',name:platform==='velocity'?'fixtureplugin':'FixturePlugin',version:'1.0.0',format:platform==='velocity'?'velocity':'bukkit',disk_state:'installed',bytes:12000,modified_at:iso(gen-1000),sha256:'a'.repeat(64),provenance:'local-unverified',metadata_status:'read',reason:'',dependencies:[],policy});
const recoverItem=()=>{const b=fx('api_v6_backups').items[0];return {...b,timestamp:iso(Date.now()-86400000),verified_at:iso(Date.now()-86400000),observed_size:b.size,metadata_state:'registered',archive_state:'present',destination_state:'present',restore_state:'offline_required',reason:'Offline instance required.',provenance:'registered_world_snapshot',creation_reason:'unknown',protection:'unknown'}};
const requests=[],writes=[],foreign=[],errors=[],consoleErrors=[],unhandled=[],results=[],timers=new Set(),wsEvents=[];
let routeName='startup',signedIn=true,authCycle=false,ownerEpoch=1,largeDirectory=false;const authEvents=[];
// Atlas-only synthetic conditions; normal V10.5 all-route mode unchanged.
let atlasDelay=0,atlasHold=false,atlasEmpty=false,atlasError=false,atlasDeniedCount=0;
let taskPhase='initial',taskStale=false,historyMode='normal',diskPct=88,historyQueries=[];let commandAllowed=false,phase2Pilot=false,phase2Conflict=false;const fixtureCommands=[];
(async()=>{
 await new Promise(ok=>srv.listen(0,'127.0.0.1',ok));const origin='http://127.0.0.1:'+srv.address().port;
 const browser=await chromium.launch({headless:true,executablePath:process.env.QA_CHROMIUM||undefined,args:['--disable-background-networking','--disable-features=Translate']});
 try{
 const ctx=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'reduce',locale:'en-US',hasTouch:true});
 await ctx.addInitScript(()=>{window.__qaCSP=[];document.addEventListener('securitypolicyviolation',e=>window.__qaCSP.push({directive:e.violatedDirective,blocked:e.blockedURI}));});
 const page=await ctx.newPage();page.on('pageerror',e=>errors.push(String(e)));page.on('console',m=>{if(m.type()==='error')consoleErrors.push({route:routeName,text:m.text()})});
 await page.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url());if(u.origin!==origin){foreign.push(u.origin+u.pathname);return route.abort()}
  if(!u.pathname.startsWith('/api/'))return route.continue();
  requests.push({route:routeName,method:req.method(),path:u.pathname,query:u.search,t:Date.now()});
  if(req.method()==='POST'&&u.pathname==='/api/auth/logout'&&authCycle){signedIn=false;authEvents.push('logout');return route.fulfill({json:null});}
  if(req.method()==='POST'&&u.pathname==='/api/auth/login'&&authCycle){assert.deepEqual(req.postDataJSON(),fx('api_auth_login_request'));signedIn=true;ownerEpoch++;authEvents.push('login');return route.fulfill({json:fx('api_auth_me')});}
  if(phase2Fixture&&commandAllowed&&req.method()==='POST'&&u.pathname==='/api/instances/towny/command'){const body=req.postDataJSON();assert.deepEqual(body,{command:'list'});fixtureCommands.push({path:u.pathname,body});return route.fulfill({json:null});}
  if(req.method()!=='GET'&&u.pathname!=='/api/auth/activity'){writes.push(u.pathname);return route.abort()}
  let data=null;
  const id=u.pathname.match(/^\/api\/instances\/([^/]+)\//)?.[1],suffix=id?u.pathname.slice(('/api/instances/'+id).length):'';
  const software=profile.find(x=>x[0]===id)?.[2],paper=software==='paper';
  if(u.pathname==='/api/auth/me'){if(!signedIn)return route.fulfill({status:401,body:'{}',contentType:'application/json'});data=fx('api_auth_me');}
  else if(u.pathname==='/api/auth/sessions')data=fx('api_sessions');
  else if(u.pathname==='/api/auth/options')data={google:false,local:true,local_email:false,google_link:false};
  else if(u.pathname==='/api/instance-profiles')data=fx('api_instance_profiles');
  else if(u.pathname==='/api/auth/avatar'||u.pathname.startsWith('/api/chat/avatar/'))return route.fulfill({status:200,contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aKygAAAAASUVORK5CYII=','base64')});
  else if(u.pathname==='/api/instances'){if(atlasDelay)await new Promise(resolve=>setTimeout(resolve,atlasDelay));if(atlasError){atlasDeniedCount++;return route.fulfill({status:503,body:'{}',contentType:'application/json'});}data={instances:atlasEmpty?[]:phase2Pilot&&!phase2Conflict?instances().filter(s=>s.id!=='tonimbedrock'):instances()};}
  else if(u.pathname==='/api/vps/instances/runtime'){const f=fx('api_instance_runtime');data={instances:profile.map(([id,,kind])=>kind==='velocity'?{...f.instances[0],instance_id:id,proxy_status:{...f.instances[0].proxy_status,sampled_at:stamp(),...(atlasFixture?{online:3}:{})}}:kind==='bds'?{...f.instances[2],instance_id:id,bedrock_status:atlasFixture?null:{...f.instances[2].bedrock_status,sampled_at:stamp()}}:{...f.instances[1],instance_id:id,java_version:'25.0.1'})}}
  else if(u.pathname==='/api/vps/instances/storage')data={instances:profile.map(([instance_id,,kind])=>({instance_id,sampled_at:stamp(),size_bytes:6*2**30,filesystem_available_bytes:120*2**30,worlds:kind==='velocity'?[]:[{name:'world',size_bytes:2*2**30}]}))};
  else if(u.pathname==='/api/vps/instances/cpu-footprint')data={sampled_at:stamp(),window_seconds:8,host_percent:24.6,instances:profile.map(([instance_id],i)=>({instance_id,cpu_percent:i+1})),untracked_percent:9.6,complete:true};
  else if(u.pathname==='/api/vps/telemetry/latest')data=frame();
  else if(u.pathname==='/api/vps/telemetry/history'){
   const range=u.searchParams.get('range')||'1h',[n,step]=({'15m':[15,60],'1h':[60,60],'6h':[360,60],'24h':[96,900],'7d':[168,3600]})[range];
   const end=Math.floor(Date.now()/(step*1000))*step*1000;data={range,bucket_seconds:step,points:Array.from({length:n},(_,i)=>({timestamp:iso(end-(n-i)*step*1000),cpu_avg_percent:historyMode==='empty'||i%7===3?null:i===0?0:15+i%5,cpu_min_percent:historyMode==='empty'||i%7===3?null:i===0?0:8,cpu_max_percent:historyMode==='empty'||i%7===3?null:i===0?0:24,ram_used_avg_bytes:historyMode==='empty'||i%7===3?null:6*2**30,ram_used_max_bytes:historyMode==='empty'||i%7===3?null:7*2**30,net_rx_avg_bps:historyMode==='empty'||i%7===3?null:i===0?0:4500,net_tx_avg_bps:historyMode==='empty'||i%7===3?null:6000})),markers:[{timestamp:iso(end-step*2000),kind:'restart',instance_id:'towny',label:'Synthetic restart'}]};historyQueries.push({range,mode:historyMode,n,step});
  }else if(u.pathname==='/api/vps/tasks/latest'){
 const f=fx('api_vps_tasks_latest'),time=taskStale?iso(Date.now()-50000):stamp();
 const rows=f.rows.map(r=>({...r,observed_at:time}));
 const proc=rows.find(r=>r.task_id==='process:222:1000');
 Object.assign(proc,{label:'Fixture worker initial',cpu_host_percent:8.1,read_bps:0,write_bps:null});
 if(taskPhase==='replace'){Object.assign(proc,{task_id:'process:222:2000',start_ticks:2000,label:'Fixture worker replacement',cpu_host_percent:82.2,read_bps:100,write_bps:200});}
 data={...f,rows,sampled_at:time,stale_age_ms:taskStale?50000:10,stale:taskStale};
}
  else if(u.pathname==='/api/vps/tasks/history'){const f=fx('api_vps_tasks_history');data={...f,task_id:u.searchParams.get('task_id'),points:f.points.map((p,i)=>({...p,...(u.searchParams.get('task_id')?.startsWith('process:222:')?{pid:222,start_ticks:Number(u.searchParams.get('task_id').split(':')[2]),cpu_host_percent:i===0?null:u.searchParams.get('task_id')==='process:222:2000'?82.2:8.1}:{}),observed_at:iso(Date.now()-(f.points.length-i)*3000)})),state:taskPhase==='replace'&&u.searchParams.get('task_id')==='process:222:1000'?'exited':f.state,tracking:!(taskPhase==='replace'&&u.searchParams.get('task_id')==='process:222:1000')}}
  else if(u.pathname==='/api/audit'){const a=fx('api_audit_event');data={more:false,items:[{...a,timestamp:iso(Date.now()-120000),instance_id:'towny'}]}}
  else if(u.pathname==='/api/access/capabilities')data={whitelist_instance_id:null,permissions_instance_id:null};
  else if(u.pathname==='/api/chat')data={available:true,can_send:true,can_announce:true,targets:profile.filter(x=>x[2]==='paper').map(([id,name])=>({id,name,connected:true})),messages:[]};
  else if(u.pathname==='/api/bedrock/status')data=phase2Pilot?{...fx('api_bedrock_pilot'),observed_at:stamp()}:null;
  else if(u.pathname==='/api/bedrock/telemetry')data={...fx('api_bedrock_telemetry'),sampled_at:stamp()};
  else if(u.pathname==='/api/bedrock/console')data=fx('api_bedrock_console');
  else if(u.pathname==='/api/drive/status')data={available:false,connected:false,folder:'',message:'Drive integration disabled in fixture.'};
  else if(u.pathname==='/api/drive/jobs')data={jobs:[]};
  else if(u.pathname==='/api/recovery/catalogue')data={enabled:false,scanned_at:stamp(),complete:false,reason:'No operator manifest configured.',items:[]};
  else if(suffix==='/players')data=paper?{connected:true,online:[playerFor(id)],allowlist:[playerFor(id)],operators:[],bans:[],history:[]}:{connected:false,online:[],allowlist:[],operators:[],bans:[],history:[]};
  else if(suffix==='/runtime-details'&&paper){const d=fx('api_instance_runtime_details');data={...d,sampled_at:stamp(),players:[{...d.players[0],uuid:playerFor(id).id}]}}
  else if(suffix==='/backups'&&software!=='velocity')data=fx(u.searchParams.get('view')==='v6'?'api_v6_backups':'api_files_backups');
  else if(suffix==='/recovery'&&software!=='velocity')data={scope:'registered_world_snapshots',scanned_at:stamp(),complete:true,reason:'',items:[recoverItem()]};
  else if(suffix==='/settings'&&software!=='velocity')data={...fx('api_files_settings'),eula:true};
  else if(suffix==='/gamerules'){
   if(!paper)return route.fulfill({status:403,body:'{}',contentType:'application/json'});
   data=fx('api_gamerules');
  }else if(suffix==='/plugins'&&software!=='bds')data={folder:'plugins',scanned_at:stamp(),complete:true,reason:'',restart_required:false,platform:software,minecraft_target:software==='velocity'?'':'26.4.1',items:[{...artifact(software),filename:'server.jar',name:'',version:'',format:'launcher',policy:{...policy,status:'unsupported'}},artifact(software)]};
  else if(suffix==='/plugin-runtime'&&software!=='bds')data={platform:software,state:'observed',generation:String(gen),started_at:iso(gen),completed_at:iso(gen+3000),sampled_at:stamp(),truncated:false,items:[{name:artifact(software).name,version:'1.0.0',status:software==='velocity'?'loaded':'unknown',observed_at:iso(gen+1000),evidence:software==='velocity'?'velocity-loaded':'paper-enable-observed'}]};
  else if(suffix==='/files'){data=u.searchParams.get('view')==='studio'?fx('api_files_studio_listing'):fx('api_files_listing');if(process.env.QA_THEME_ONLY==='1'&&u.searchParams.get('view')==='studio')data={entries:[{name:'example.yml',directory:false,size:31,editable:true,modified_at:stamp()}]};if(software==='paper'&&id==='towny'&&u.searchParams.get('view')==='studio'&&largeDirectory){if(ownerEpoch===2)data={entries:[{name:'second-session.txt',directory:false,size:15,editable:true,modified_at:stamp()}]};else data={entries:[...data.entries,...Array.from({length:241},(_,i)=>({name:'file-'+String(i).padStart(3,'0')+'.txt',directory:false,size:8,editable:true,modified_at:stamp()}))]}}}
  else if(suffix==='/text'){data=u.searchParams.get('view')==='studio'?{...fx('api_files_studio_text'),path:u.searchParams.get('path')}:{...fx('api_files_text'),path:u.searchParams.get('path')};if(process.env.QA_THEME_ONLY==='1')data={...data,content:'enabled: true\nmessage: Example'};if(ownerEpoch===2){data={...data,content:'New session file',revision:'b'.repeat(64)}}}
  else if(u.pathname==='/api/auth/activity')data=null;
  else {unhandled.push({route:routeName,path:u.pathname,query:u.search});return route.fulfill({status:404,body:'{}',contentType:'application/json'})}
  return route.fulfill({json:data});
 });
 await page.routeWebSocket('**/ws/telemetry',ws=>{
  const send=()=>{if(!atlasHold)ws.send(JSON.stringify(frame()))};send();const timer=setInterval(send,1000);timers.add(timer);
  ws.onMessage(raw=>{try{const msg=JSON.parse(String(raw));wsEvents.push({route:routeName,type:msg.type,id:msg.instance_id});if(msg.type==='subscribe'){const c=fx('ws_console_batch');c.timestamp=stamp();c.payload.instance_id=msg.instance_id;c.payload.lines=c.payload.lines.map(l=>({...l,timestamp:stamp(),message:'Synthetic console ready'}));ws.send(JSON.stringify(c));}}catch(e){errors.push('WS fixture: '+String(e))}});
  ws.onClose(()=>{clearInterval(timer);timers.delete(timer)});
 });
 const go=async(hash,title,landmark)=>{
  routeName=hash;
  if(page.url()==='about:blank')await page.goto(origin+'/'+hash);else await page.evaluate(h=>{location.hash=h},hash);
  await page.getByRole('heading',{name:title,exact:true}).first().waitFor({timeout:15000});
  if(landmark)await page.getByRole('heading',{name:landmark,exact:true}).first().waitFor({timeout:12000});
  await page.waitForTimeout(120);
 };
 const fit=async(width,height,label)=>{
  const dimensions=await page.evaluate(()=>({w:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,h:document.documentElement.clientHeight,main:getComputedStyle(document.querySelector('main')).minWidth}));
  assert.equal(dimensions.scroll>dimensions.w+1,false,label+' horizontal overflow at '+width+'x'+height);
  results.push({route:label,width,height,overflow:false});
 };
 const shot=async n=>{if(evidence){await page.evaluate(()=>window.scrollTo(0,0));await page.waitForTimeout(80);await page.screenshot({path:path.join(evidence,n+'.png'),animations:'disabled'})}};
 const count=(prefix)=>requests.filter(r=>prefix==='/api/chat'?r.path===prefix:r.path.startsWith(prefix)).length;
 try{


const checks=[];const note=(label,proof)=>{checks.push({label,proof});console.log('PASS '+label)};
const radio=(label,scope=page)=>scope.getByRole('radio',{name:label,exact:true});
const clickRadio=async(label,scope=page)=>{await radio(label,scope).click()};
const chart=(label)=>page.getByRole('slider',{name:label+' history',exact:true});
const pref=async label=>{await page.getByRole('button',{name:/Profile and settings,/}).click();await page.getByRole('dialog',{name:'Profile'}).getByRole('button',{name:'Settings',exact:true}).click();const d=page.getByRole('dialog',{name:'Settings'});await d.getByRole('radio',{name:label,exact:true}).click();await page.keyboard.press('Escape');await d.waitFor({state:'hidden'});};
const bounded=async(fn,timeout=12000)=>{const end=Date.now()+timeout;while(Date.now()<end){if(await fn())return;await page.waitForTimeout(200)}throw Error('Timed out waiting for expected evidence')};
const rangeSelect=async(label)=>{await page.getByRole('button',{name:/^Archive window,/}).click();await page.getByRole('menuitemradio',{name:label,exact:true}).click();};
const activeCount=(end)=>requests.filter(r=>r.path==='/api/vps/tasks/'+end).length;
const historical=page.getByRole('region',{name:'Historical metrics',exact:true});
const monitor=page.getByRole('region',{name:'Read-only host activity monitor',exact:true});
const browserRegion=page.getByRole('region',{name:'Task browser',exact:true});
const snap=async(label)=>{await page.waitForTimeout(150);await page.screenshot({path:path.join(evidence,label+'.png'),animations:'disabled'});};
await go('#metrics','Metrics');await page.getByRole('heading',{name:'Resource trends',exact:true}).waitFor();await page.getByRole('heading',{name:'CPU utilization',exact:true}).waitFor();await page.waitForTimeout(2500);
const liveCPU=page.getByRole('heading',{name:'CPU utilization',exact:true});await liveCPU.waitFor();
const cpuTrend=page.locator('.trend').filter({has:liveCPU});
await clickRadio('5 min',page.getByRole('radiogroup',{name:'Timeframe'}));
assert.equal(await radio('5 min',page.getByRole('radiogroup',{name:'Timeframe'})).getAttribute('aria-checked'),'true');
const align=await page.locator('.footprint-column').evaluateAll(es=>es.map(e=>{const b=e.querySelector('.stack');return {h:e.querySelector('.footprint-heading')?.getBoundingClientRect().top,track:b?.getBoundingClientRect().top}}));
assert.equal(align.length,2);assert.ok(align.every(a=>Number.isFinite(a.h)&&Number.isFinite(a.track)));assert.ok(Math.abs(align[0].h-align[1].h)<=2&&Math.abs(align[0].track-align[1].track)<=2,JSON.stringify(align));note('Live window selection and aligned footprint headers/tracks',align);const ramTrend=page.locator('.trend').filter({has:page.getByRole('heading',{name:'RAM in use',exact:true})});
const partialLabel=ramTrend.getByText(/^Reported low · \d+\/\d+$/);await partialLabel.waitFor();const labelText=await partialLabel.innerText();const extremaCounts=labelText.match(/(\d+)\/(\d+)/);assert.ok(extremaCounts&&Number(extremaCounts[1])<Number(extremaCounts[2]),labelText);note('Live mixed RAM low explicitly reports partial extrema coverage',labelText);
await page.locator('.atlas-metrics-ledger').scrollIntoViewIfNeeded();await snap('metrics-footprint-1440');await page.evaluate(()=>window.scrollTo(0,0));
let slider=chart('CPU utilization');await slider.waitFor({timeout:12000});await slider.focus();await page.keyboard.press('Home');const first=await slider.getAttribute('aria-valuetext');await page.keyboard.press('End');const last=await slider.getAttribute('aria-valuetext');assert.notEqual(first,last);await page.keyboard.press('ArrowLeft');assert.notEqual(await slider.getAttribute('aria-valuetext'),last);
const box=await slider.boundingBox();await page.mouse.move(box.x+box.width*0.42,box.y+box.height*.45);assert.ok(await slider.getAttribute('aria-valuetext'));await page.getByRole('button',{name:'View CPU utilization as table',exact:true}).click();const table=page.getByRole('dialog',{name:/CPU utilization.*samples/});await table.waitFor();assert.ok((await table.innerText()).includes('Gaps are not zero'));await page.keyboard.press('Escape');await table.waitFor({state:'hidden'});note('Live chart keyboard, pointer and explicit sample table', {first,last});
await page.getByRole('button',{name:'Customize CPU utilization graph',exact:true}).click();const colors=page.getByRole('dialog',{name:'Graph colors',exact:true});await colors.waitFor();const hex=colors.getByRole('textbox',{name:'Custom graph color'});await hex.fill('#5a77d9');assert.equal((await hex.inputValue()).toLowerCase(),'#5a77d9');const dynamic=colors.getByRole('switch',{name:'Dynamic colors'});await dynamic.click();assert.equal(await dynamic.getAttribute('aria-checked'),'false');await colors.getByRole('button',{name:'Reset graph defaults'}).click();assert.equal(await dynamic.getAttribute('aria-checked'),'true');await page.keyboard.press('Escape');await colors.waitFor({state:'hidden'});assert.equal(await page.getByRole('button',{name:'Customize Root disk utilization graph',exact:true}).count(),0);note('Custom CPU color/local dynamic preferences reset; disk usage retains fixed semantic colors','No API writes');
atlasHold=true;await page.getByText(/Stale.*last sample/i).first().waitFor({timeout:10000});await shot('metrics-stale');atlasHold=false;await page.getByText('Live telemetry',{exact:true}).first().waitFor({timeout:10000});note('Live telemetry pause in fixture exposes stale last reported evidence, then recovers','No invented fresh readings');
await clickRadio('Load',page.getByRole('radiogroup',{name:'Compute signal'}));await page.getByRole('heading',{name:'1-minute load',exact:true}).waitFor();
await clickRadio('Sent',page.getByRole('radiogroup',{name:'Network signal'}));await page.getByRole('heading',{name:'Sent',exact:true}).waitFor();
await clickRadio('Read',page.getByRole('radiogroup',{name:'Disk signal'}));await page.getByRole('heading',{name:'Disk read rate',exact:true}).waitFor();
await clickRadio('CPU',page.getByRole('radiogroup',{name:'Compute signal'}));await clickRadio('Received',page.getByRole('radiogroup',{name:'Network signal'}));await clickRadio('Used',page.getByRole('radiogroup',{name:'Disk signal'}));
await clickRadio('Archive',page.getByRole('radiogroup',{name:'Metrics source'}));await historical.waitFor();await historical.getByRole('button',{name:'Export CSV'}).waitFor();await rangeSelect('15 min');await bounded(async()=>historyQueries.some(q=>q.range==='15m'));
await historical.getByText('13 / 15 buckets',{exact:true}).first().waitFor();await bounded(async()=>historical.getByText('Missing',{exact:true}).isVisible());const historySlider=chart('Archived Host CPU');await historySlider.waitFor();assert.ok((await historical.locator('.studio-marker title').allTextContents()).some(t=>t.includes('Synthetic restart')));assert.ok(await historical.locator('.gap').count()>0);await historySlider.focus();await page.keyboard.press('Home');assert.ok((await historySlider.getAttribute('aria-valuetext')).includes('0'));await page.keyboard.press('End');
const historicalText=await historical.innerText();assert.ok(historicalText.includes('Measured peak'));assert.ok(historicalText.includes('24.0%')||historicalText.includes('24%'));assert.ok(historicalText.includes('Measured low'));await historical.getByRole('button',{name:'View Archived Host CPU as table'}).click();const historyTable=page.getByRole('dialog',{name:/Archived Host CPU.*samples/});await historyTable.waitFor();assert.ok((await historyTable.innerText()).includes('Not collected'));await snap('archive-table');await page.keyboard.press('Escape');await historyTable.waitFor({state:'hidden'});
await historical.getByRole('button',{name:'Compare periods'}).click();await historical.getByText(/Earlier.*buckets/).first().waitFor();await historical.getByRole('button',{name:'Hide comparison'}).click();
const downloadP=page.waitForEvent('download');await historical.getByRole('button',{name:'Export CSV'}).click();const download=await downloadP;assert.equal(download.suggestedFilename(),'host-history-15m.csv');const csv=fs.readFileSync(await download.path(),'utf8').split(/\r?\n/);assert.equal(csv.length,16);assert.equal(csv[1].split(',')[2],'0');assert.equal(csv[4].split(',')[2],'');assert.equal(csv[4].split(',')[3],'');fs.writeFileSync(path.join(evidence,'fixture-export.csv'),csv.join('\n'));note('Archive exact 15m completed buckets, real gap/zero distinction, measured extrema and local CSV content',{rows:csv.length-1});
await clickRadio('RAM',historical);const archiveLow=historical.getByText('Measured low · 0/13',{exact:true});await archiveLow.waitFor();assert.equal(await archiveLow.locator('xpath=following-sibling::dd').innerText(),'Not collected');await shot('archive-ram-missing-low');note('Archive RAM mean/max available but minimum not collected: explicit 0/13 coverage','Measured low · 0/13 / Not collected');await clickRadio('CPU',historical);
await shot('archive-15m-1440');await page.setViewportSize({width:390,height:844});await fit(390,844,'archive-mobile');await shot('archive-15m-390');await page.setViewportSize({width:1440,height:900});await rangeSelect('7 days');await bounded(async()=>historyQueries.some(q=>q.range==='7d'));await historical.getByText(/\d+ \/ 168 buckets/).first().waitFor();await clickRadio('Transmit',historical);await chart('Archived Transmit').waitFor();note('7d archive exact 168 hourly buckets and supported network counter only',historyQueries.at(-1));
historyMode='empty';await rangeSelect('24 hours');await historical.getByText('0 / 96 buckets',{exact:true}).waitFor();await clickRadio('CPU',historical);await historical.getByRole('img',{name:/Archived Host CPU history: No readings/}).waitFor();assert.equal(await chart('Archived Host CPU').count(),0);await snap('archive-no-readings');historyMode='normal';
await rangeSelect('1 hour');await historical.getByText(/\d+ \/ 60 buckets/).first().waitFor();await clickRadio('CPU',historical);await go('#overview','Overview');await go('#metrics','Metrics');await historical.waitFor();assert.ok(await page.getByRole('button',{name:'Archive window, 1 hour',exact:true}).isVisible());assert.equal(await radio('CPU',historical).getAttribute('aria-checked'),'true');await clickRadio('Live',page.getByRole('radiogroup',{name:'Metrics source'}));assert.equal(await radio('5 min',page.getByRole('radiogroup',{name:'Timeframe'})).getAttribute('aria-checked'),'true');note('Archive and live selections survive same-session route roundtrip','1 hour/CPU and 5 min live');note('All-gap archive has no interactive fake slider; measured archive stays separate','0/96 buckets');
for(const theme of ['Dark','Light']){await pref(theme);for(const [w,h]of sizes){await page.setViewportSize({width:w,height:h});await go('#metrics','Metrics');await page.getByRole('heading',{name:'Resource trends'}).waitFor();await fit(w,h,'metrics-'+theme);await shot('metrics-'+theme+'-'+w);await go('#activity','Activity');await monitor.waitFor();await fit(w,h,'activity-'+theme);await shot('activity-'+theme+'-'+w);}}
await pref('Dark');await page.setViewportSize({width:1440,height:900});await go('#activity','Activity');await monitor.waitFor();
await page.evaluate(()=>window.scrollTo(0,0));
const initialInspector=page.getByRole('complementary',{name:'Task inspector',exact:true});const inspectorAction=initialInspector.getByRole('link',{name:'Inspect instance',exact:true});await inspectorAction.waitFor();
const inspectorEvidence=initialInspector.getByRole('region',{name:'Task evidence',exact:true});await inspectorEvidence.waitFor();
const actionFit=await inspectorAction.evaluate(e=>({bottom:e.getBoundingClientRect().bottom,viewport:window.innerHeight}));assert.ok(actionFit.bottom<=actionFit.viewport+1,JSON.stringify(actionFit));
const evidenceFit=await inspectorEvidence.evaluate(e=>({client:e.clientHeight,scroll:e.scrollHeight,tab:e.tabIndex,overflow:getComputedStyle(e).overflowY}));assert.equal(evidenceFit.tab,0);assert.ok(evidenceFit.scroll>evidenceFit.client,JSON.stringify(evidenceFit));assert.ok(['auto','scroll'].includes(evidenceFit.overflow));await inspectorEvidence.focus();assert.ok(await inspectorEvidence.evaluate(e=>e===document.activeElement));await inspectorEvidence.evaluate(e=>e.blur());await shot('activity-inspector-fit-1440');note('Desktop inspector actions fit viewport; evidence independent keyboard-scrollable body',{actionFit,evidenceFit});
const resource=monitor.getByRole('radiogroup',{name:'Resource mode'}),scope=monitor.getByRole('radiogroup',{name:'Task view'});
await clickRadio('Disk I/O',resource);const bds=browserRegion.getByRole('button',{name:/TonimBedrock/}).first();await bds.waitFor();const row=bds.locator('xpath=ancestor::tr');const diskText=await row.innerText();assert.ok(diskText.includes('Independent container'));assert.ok(!diskText.includes('0 B/s'));note('Bedrock missing counters not fabricated as zero',diskText);
await clickRadio('CPU',resource);const sort=browserRegion.getByRole('button',{name:/Sort by CPU\./});await sort.waitFor();await sort.click();assert.ok(['ascending','descending'].includes(await sort.locator('xpath=ancestor::th').getAttribute('aria-sort')));
const query=monitor.getByRole('searchbox',{name:'Search tasks'});await query.fill('not a task');await bounded(async()=>!(await browserRegion.getByRole('button',{name:/TonimBedrock/}).count()));await query.fill('');await clickRadio('System services',scope);await browserRegion.getByRole('button',{name:/Caddy/}).first().waitFor();await clickRadio('All processes',scope);await query.fill('Fixture worker initial');const initial=browserRegion.getByRole('button',{name:/Fixture worker initial/}).first();await initial.waitFor();await initial.click();let inspector=page.getByRole('complementary',{name:'Task inspector',exact:true});await inspector.getByRole('heading',{name:'Fixture worker initial',exact:true}).waitFor();await clickRadio('Resources',inspector);await bounded(async()=>requests.some(r=>r.path==='/api/vps/tasks/history'&&new URLSearchParams(r.query).get('task_id')==='process:222:1000'));note('Activity scopes/filter/sort and exact task history request', 'process:222:1000');
await page.getByRole('button',{name:'Pause view',exact:true}).click();const pausedBefore=[activeCount('latest'),activeCount('history')];taskPhase='replace';await page.waitForTimeout(6800);assert.deepEqual([activeCount('latest'),activeCount('history')],pausedBefore);assert.ok(await inspector.getByRole('heading',{name:'Fixture worker initial',exact:true}).isVisible());note('Pause freezes latest/history polls and exact snapshot despite fixture PID reuse',pausedBefore);
await page.getByRole('button',{name:'Resume view',exact:true}).click();await query.fill('Fixture worker');await browserRegion.getByRole('button',{name:/Fixture worker replacement/}).first().waitFor({timeout:15000});assert.ok(await inspector.getByRole('heading',{name:'Fixture worker initial',exact:true}).isVisible());await inspector.getByText(/Exited task/).first().waitFor();assert.ok(!(await inspector.getByRole('heading',{name:'Fixture worker replacement',exact:true}).count()));await snap('activity-prior-lifetime');
await browserRegion.getByRole('button',{name:/Fixture worker replacement/}).first().click();await inspector.getByRole('heading',{name:'Fixture worker replacement',exact:true}).waitFor();await bounded(async()=>requests.some(r=>r.path==='/api/vps/tasks/history'&&new URLSearchParams(r.query).get('task_id')==='process:222:2000'));note('PID reuse preserves prior selection until deliberate new exact lifetime choice','process:222:2000');
taskStale=true;await bounded(async()=>await page.getByText(/Stale snapshot/).first().isVisible(),15000);await snap('activity-stale');taskStale=false;
await page.setViewportSize({width:390,height:844});await go('#activity','Activity');const mobile=browserRegion.getByRole('button',{name:/Fixture worker replacement/}).first();await mobile.waitFor();await mobile.tap();const drawer=page.getByRole('complementary',{name:'Task inspector',exact:true});await drawer.waitFor();await page.waitForFunction(()=>document.activeElement?.textContent?.trim()==='Task inspector');await snap('activity-mobile-inspector');await page.getByRole('button',{name:'Back to tasks',exact:true}).click();await drawer.waitFor({state:'hidden'});await page.waitForFunction(()=>document.activeElement?.textContent?.includes('Fixture worker replacement'));note('Mobile touch inspector and exact focus restoration','Replacement');
await go('#overview','Overview');await page.waitForTimeout(600);const idle=[activeCount('latest'),activeCount('history')];await page.waitForTimeout(6800);assert.deepEqual([activeCount('latest'),activeCount('history')],idle);assert.equal(wsEvents.filter(e=>e.type==='subscribe').length,0);note('Inactive Activity polling stopped; no console subscriptions',idle);
await page.setViewportSize({width:1440,height:900});await go('#metrics','Metrics');await clickRadio('Archive',page.getByRole('radiogroup',{name:'Metrics source'}));await historical.waitFor();await rangeSelect('15 min');await historical.getByRole('button',{name:'Export CSV'}).waitFor();await clickRadio('Transmit',historical);
authCycle=true;routeName='auth-logout';await page.getByRole('button',{name:/Profile and settings,/}).click();await page.getByRole('dialog',{name:'Profile'}).getByRole('button',{name:'Sign out',exact:true}).click();await page.getByRole('heading',{name:'Sign in to TonimPanel',exact:true}).waitFor();
routeName='auth-login';const login=fx('api_auth_login_request');await page.locator('input[name=username]').fill(login.username);await page.locator('input[name=password]').fill(login.password);await page.locator('input[name=totp]').fill(login.totp);await page.getByRole('button',{name:'Sign in',exact:true}).click();await page.getByRole('heading',{name:'Metrics',exact:true}).waitFor();
await go('#metrics','Metrics');assert.equal(await radio('Live',page.getByRole('radiogroup',{name:'Metrics source'})).getAttribute('aria-checked'),'true');assert.equal(await radio('1 min',page.getByRole('radiogroup',{name:'Timeframe'})).getAttribute('aria-checked'),'true');await clickRadio('Archive',page.getByRole('radiogroup',{name:'Metrics source'}));await historical.waitFor();assert.ok(await historical.getByRole('button',{name:'Archive window, 1 hour',exact:true}).isVisible());assert.equal(await radio('CPU',historical).getAttribute('aria-checked'),'true');assert.deepEqual(authEvents,['logout','login']);note('Fresh owner session resets private Metrics view to default live/1 min and archive 1h/CPU','Only fixture auth POSTs');
assert.deepEqual(writes,[]);assert.deepEqual(foreign,[]);assert.deepEqual(errors,[]);assert.deepEqual(unhandled,[]);assert.deepEqual(consoleErrors,[]);assert.deepEqual(await page.evaluate(()=>window.__qaCSP),[]);
fs.writeFileSync(path.join(evidence,'phase3-report.json'),JSON.stringify({checks,results,historyQueries,requests:requests.length,authEvents,writes,foreign,errors,unhandled,consoleErrors,csp:await page.evaluate(()=>window.__qaCSP),wsEvents},null,2));console.log('PASS '+checks.length+' focused checks plus '+results.length+' viewport fits');
 }catch(e){if(evidence){fs.writeFileSync(path.join(evidence,'failure.json'),JSON.stringify({routeName,writes,foreign,errors,unhandled,consoleErrors,error:String(e)},null,2));await page.screenshot({path:path.join(evidence,'failure.png')}).catch(()=>{})}throw e}
 finally{for(const id of timers)clearInterval(id)}
 }finally{await browser.close();srv.close();}
})().catch(e=>{console.error(e);srv.close();process.exitCode=1});