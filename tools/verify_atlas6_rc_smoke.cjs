/* Atlas 6 consolidated comparison and integrated RC smoke.
 * QA_DIST: exact local candidate, QA_PLAYWRIGHT / QA_CHROMIUM: local browser,
 * QA_ARTIFACTS: evidence directory. Synthetic read-only HTTP / WS only.
 * QA_BASELINE_DIST optional: known stable source bundle; QA_REPO/QA_DIST/QA_ARTIFACTS portable. Synthetic local server only.
 */
const {chromium}=require(process.env.QA_PLAYWRIGHT||'playwright-core');
const fs=require('node:fs'),http=require('node:http'),path=require('node:path'),assert=require('node:assert/strict'),zlib=require('node:zlib'),{spawnSync}=require('node:child_process');
const root=path.resolve(process.env.QA_REPO||path.join(__dirname,'..')),dist=process.env.QA_DIST||path.join(root,'apps/daemon/internal/webui/dist');
const fx=k=>JSON.parse(fs.readFileSync(path.join(root,'contracts/fixtures',k+'.json'),'utf8'));
const iso=ms=>new Date(ms).toISOString(),stamp=()=>iso(Date.now());
const sizes=[[1440,900],[1920,1080],[1024,768],[390,844]];
const evidence=process.env.QA_ARTIFACTS||path.resolve('atlas6-rc-qa');fs.mkdirSync(evidence,{recursive:true});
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
if(process.env.QA_BASELINE_DIST&&!process.env.QA_VARIANT){
  const pair=[['baseline',process.env.QA_BASELINE_DIST],['rc',dist]];
  const reports={};
  for(const [variant,bundle] of pair){
    const artifactDir=path.join(evidence,variant);
    const result=process.env.QA_COMPARE_ONLY==='1'?{status:0}:spawnSync(process.execPath,[__filename],{stdio:'inherit',env:{...process.env,QA_VARIANT:variant,QA_DIST:bundle,QA_ARTIFACTS:artifactDir}});
    if(result.status!==0){process.exit(result.status??1);}
    reports[variant]=JSON.parse(fs.readFileSync(path.join(artifactDir,process.env.QA_RENDER_ONLY==='1'?'render-cost.json':'rc-smoke.json'),'utf8'));
  }
  const base=reports.baseline,rc=reports.rc;if(process.env.QA_RENDER_ONLY==='1'){fs.writeFileSync(path.join(evidence,'render-cost-comparison.json'),JSON.stringify({method:'Single stationary local Chromium CDP sample after 1s settle, 6.5s elapsed, sequential same synthetic data; noisy observation, not VPS/production cost.',baseline:base,rc},null,2));console.log('PASS render-cost samples '+JSON.stringify({baseline:base.deltasMs,rc:rc.deltasMs}));process.exit(0);}
  const compare=base.windows.map((b,index)=>{const r=rc.windows[index];assert.equal(b.route,r.route);const keys=[...new Set([...Object.keys(b.counts),...Object.keys(r.counts)])].sort();return {route:b.route,durationMs:{baseline:b.elapsed,rc:r.elapsed},total:{baseline:b.total,rc:r.total,delta:r.total-b.total},endpoints:Object.fromEntries(keys.map(k=>[k,{baseline:b.counts[k]||0,rc:r.counts[k]||0,delta:(r.counts[k]||0)-(b.counts[k]||0)}]))};});
  const comparison={method:'Same fixture and 6500ms route observation windows after 1000ms route settling; browser requests observed, asset gzip estimated locally at level 6; timings are local fixture only, not production performance or Caddy transfer bytes.',baseline:{assets:base.assets,entry:base.entry,cumulative:base.cumulative},rc:{assets:rc.assets,entry:rc.entry,cumulative:rc.cumulative},windows:compare};
  fs.writeFileSync(path.join(evidence,'comparison.json'),JSON.stringify(comparison,null,2));
  console.log('PASS consolidated baseline/RC comparison: '+JSON.stringify(compare.map(x=>({route:x.route,...x.total}))));
  process.exit(0);
}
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
  disk.total_bytes=193*2**30;disk.used_bytes=Math.round(43.8*2**30);
  // Synthetic time-series values for comparable illustration, not production evidence.
  value.payload.cpu.total_percent=Math.round((21+Math.sin(Date.now()/2800)*3.6)*10)/10;
 }
 return value;
};
const policy={status:'disabled',reason:'Provider checking is disabled.',checked_at:'',provider:'',project_id:'',release:null};
const gen=Date.now()-300000,artifact=(platform)=>({filename:'FixturePlugin.jar',name:platform==='velocity'?'fixtureplugin':'FixturePlugin',version:'1.0.0',format:platform==='velocity'?'velocity':'bukkit',disk_state:'installed',bytes:12000,modified_at:iso(gen-1000),sha256:'a'.repeat(64),provenance:'local-unverified',metadata_status:'read',reason:'',dependencies:[],policy});
const recoverItem=()=>{const b=fx('api_v6_backups').items[0];return {...b,timestamp:iso(Date.now()-86400000),verified_at:iso(Date.now()-86400000),observed_size:b.size,metadata_state:'registered',archive_state:'present',destination_state:'present',restore_state:'offline_required',reason:'Offline instance required.',provenance:'registered_world_snapshot',creation_reason:'unknown',protection:'unknown'}};
const staticRequests=[],expectedFixtureErrors=[];const requests=[],writes=[],foreign=[],errors=[],consoleErrors=[],unhandled=[],results=[],timers=new Set(),wsEvents=[];
let expire=false,duplicateInventory=false;let routeName='startup',signedIn=true,authCycle=true,ownerEpoch=1,largeDirectory=false;const authEvents=[];
// Atlas-only synthetic conditions; normal V10.5 all-route mode unchanged.
let atlasDelay=0,atlasHold=false,atlasEmpty=false,atlasError=false,atlasDeniedCount=0;
let commandAllowed=false,phase2Pilot=false,phase2Conflict=false;const fixtureCommands=[];
(async()=>{
 await new Promise(ok=>srv.listen(0,'127.0.0.1',ok));const origin='http://127.0.0.1:'+srv.address().port;
 const browser=await chromium.launch({headless:true,executablePath:process.env.QA_CHROMIUM||undefined,args:['--disable-background-networking','--disable-features=Translate']});
 try{
 const ctx=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'reduce',locale:'en-US',hasTouch:true});
 await ctx.addInitScript(()=>{window.__qaCSP=[];document.addEventListener('securitypolicyviolation',e=>window.__qaCSP.push({directive:e.violatedDirective,blocked:e.blockedURI}));});
 const page=await ctx.newPage();page.on('pageerror',e=>errors.push(String(e)));page.on('console',m=>{if(m.type()==='error'){let p='';try{p=new URL(m.location().url).pathname}catch{};const expected=/Failed to load resource.*(401|503)/i.test(m.text())&&['/api/auth/me','/api/instances'].includes(p);(expected?expectedFixtureErrors:consoleErrors).push({route:routeName,path:p,text:m.text()})}});
 await page.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url());if(u.origin!==origin){foreign.push(u.origin+u.pathname);return route.abort()}
  if(!u.pathname.startsWith('/api/')){staticRequests.push({path:u.pathname,route:routeName,t:Date.now()});return route.continue()};
  requests.push({route:routeName,method:req.method(),path:u.pathname,query:u.search,t:Date.now()});
  if(req.method()==='POST'&&u.pathname==='/api/auth/logout'&&authCycle){signedIn=false;authEvents.push('logout');return route.fulfill({json:null});}
  if(req.method()==='POST'&&u.pathname==='/api/auth/login'&&authCycle){assert.deepEqual(req.postDataJSON(),fx('api_auth_login_request'));signedIn=true;expire=false;ownerEpoch++;authEvents.push('login');return route.fulfill({json:fx('api_auth_me')});}
  if(phase2Fixture&&commandAllowed&&req.method()==='POST'&&u.pathname==='/api/instances/towny/command'){const body=req.postDataJSON();assert.deepEqual(body,{command:'list'});fixtureCommands.push({path:u.pathname,body});return route.fulfill({json:null});}
  if(req.method()!=='GET'&&u.pathname!=='/api/auth/activity'){writes.push(u.pathname);return route.abort()}
  let data=null;
  const id=u.pathname.match(/^\/api\/instances\/([^/]+)\//)?.[1],suffix=id?u.pathname.slice(('/api/instances/'+id).length):'';
  const software=profile.find(x=>x[0]===id)?.[2],paper=software==='paper';
  if(u.pathname==='/api/auth/me'){if(!signedIn)return route.fulfill({status:401,body:'{}',contentType:'application/json'});data=fx('api_auth_me');}
  else if(u.pathname==='/api/auth/sessions')data=fx('api_sessions');
  else if(u.pathname==='/api/auth/options')data={google:false,local:true,local_email:false,google_link:false};
  else if(u.pathname==='/api/instance-profiles')data=fx('api_instance_profiles');
  else if(u.pathname==='/api/auth/avatar'||u.pathname.startsWith('/api/chat/avatar/'))return route.fulfill({status:200,contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 8 8"><rect width="8" height="8" fill="#384655"/><path fill="#cba073" d="M1 2h6v5H1z"/><path fill="#5b402c" d="M1 1h6v2H1z"/><path fill="#416e92" d="M2 4h1v1H2zM5 4h1v1H5z"/></svg>'});
  else if(u.pathname==='/api/instances'){if(expire){signedIn=false;return route.fulfill({status:401,body:'{}',contentType:'application/json'});}if(atlasDelay)await new Promise(resolve=>setTimeout(resolve,atlasDelay));if(atlasError){atlasDeniedCount++;return route.fulfill({status:503,body:'{}',contentType:'application/json'});}data={instances:atlasEmpty?[]:phase2Pilot&&!phase2Conflict?instances().filter(s=>s.id!=='tonimbedrock'):duplicateInventory?[...instances(),{...instances().find(s=>s.id==='towny'),name:'Fixture duplicate Towny'}]:instances()};}
  else if(u.pathname==='/api/vps/instances/runtime'){const f=fx('api_instance_runtime');data={instances:profile.map(([id,,kind])=>kind==='velocity'?{...f.instances[0],instance_id:id,proxy_status:{...f.instances[0].proxy_status,sampled_at:stamp(),...(atlasFixture?{online:3}:{})}}:kind==='bds'?{...f.instances[2],instance_id:id,bedrock_status:atlasFixture?null:{...f.instances[2].bedrock_status,sampled_at:stamp()}}:{...f.instances[1],instance_id:id,java_version:'25.0.1'})}}
  else if(u.pathname==='/api/vps/instances/storage')data={instances:profile.map(([instance_id,,kind])=>({instance_id,sampled_at:stamp(),size_bytes:6*2**30,filesystem_available_bytes:120*2**30,worlds:kind==='velocity'?[]:[{name:'world',size_bytes:2*2**30}]}))};
  else if(u.pathname==='/api/vps/instances/cpu-footprint')data={sampled_at:stamp(),window_seconds:8,host_percent:24.6,instances:profile.map(([instance_id],i)=>({instance_id,cpu_percent:i+1})),untracked_percent:9.6,complete:true};
  else if(u.pathname==='/api/vps/telemetry/latest')data=frame();
  else if(u.pathname==='/api/vps/telemetry/history'){
   const range=u.searchParams.get('range')||'1h',[n,step]=({'15m':[15,60],'1h':[60,60],'6h':[360,60],'24h':[96,900],'7d':[168,3600]})[range];
   const end=Math.floor(Date.now()/(step*1000))*step*1000;data={range,bucket_seconds:step,points:Array.from({length:n},(_,i)=>({timestamp:iso(end-(n-i)*step*1000),cpu_avg_percent:15+i%5,cpu_min_percent:8,cpu_max_percent:24,ram_used_avg_bytes:6*2**30,ram_used_max_bytes:7*2**30,net_rx_avg_bps:4500,net_tx_avg_bps:6000})),markers:[]};
  }else if(u.pathname==='/api/vps/tasks/latest')data={...fx('api_vps_tasks_latest'),sampled_at:stamp(),stale_age_ms:10,stale:false};
  else if(u.pathname==='/api/vps/tasks/history'){const f=fx('api_vps_tasks_history');data={...f,task_id:u.searchParams.get('task_id'),points:f.points.map((p,i)=>({...p,observed_at:iso(Date.now()-(f.points.length-i)*3000)}))}}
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


const variant=process.env.QA_VARIANT||'rc';const checks=[];const note=(label,proof)=>{checks.push({label,proof});console.log('PASS '+variant+' '+label)};
const bounded=async(fn,timeout=15000)=>{const end=Date.now()+timeout;while(Date.now()<end){if(await fn())return;await page.waitForTimeout(200)}throw Error('Timed out waiting for evidence')};
const clean=async(name)=>{await page.mouse.move(2,2);await page.waitForTimeout(150);await page.screenshot({path:path.join(evidence,name+'.png'),animations:'disabled'});};
const pref=async label=>{await page.getByRole('button',{name:/Profile and settings,/}).click();await page.getByRole('dialog',{name:'Profile'}).getByRole('button',{name:'Settings',exact:true}).click();const d=page.getByRole('dialog',{name:'Settings'});await d.getByRole('radio',{name:label,exact:true}).click();await page.keyboard.press('Escape');await d.waitFor({state:'hidden'});};

const assetsFor=list=>{const unique=[...new Set(list.map(x=>x.path))].filter(p=>p==='/'||p.startsWith('/assets/'));let raw=0,gzip=0;const files=unique.map(p=>{const file=path.resolve(dist,'.'+(p==='/'?'/index.html':p));assert.ok(file.startsWith(path.resolve(dist)+path.sep));const bytes=fs.readFileSync(file),compressed=zlib.gzipSync(bytes,{level:6});raw+=bytes.length;gzip+=compressed.length;return {path:p,bytes:bytes.length,gzipEstimate:compressed.length}});return {requests:list.filter(x=>x.path==='/'||x.path.startsWith('/assets/')).length,unique:files.length,rawBytes:raw,gzipEstimate:gzip,files};};
const staticEntry=()=>assetsFor(staticRequests);
if(process.env.QA_RENDER_ONLY==='1'){
 await go('#overview','Overview');await page.waitForTimeout(1000);const cdp=await ctx.newCDPSession(page);await cdp.send('Performance.enable');const wanted=['TaskDuration','ScriptDuration','LayoutDuration','RecalcStyleDuration'];
 const read=async()=>Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.filter(x=>wanted.includes(x.name)).map(x=>[x.name,x.value]));
 const before=await read(),start=Date.now();await page.waitForTimeout(6500);const elapsed=Date.now()-start,after=await read(),deltasMs={};for(const k of wanted){assert.ok(Number.isFinite(before[k])&&Number.isFinite(after[k]));deltasMs[k]=(after[k]-before[k])*1000;}await cdp.detach();
 assert.deepEqual(writes,[]);assert.deepEqual(foreign,[]);assert.deepEqual(errors,[]);assert.deepEqual(unhandled,[]);assert.deepEqual(consoleErrors,[]);assert.deepEqual(await page.evaluate(()=>window.__qaCSP),[]);
 fs.writeFileSync(path.join(evidence,'render-cost.json'),JSON.stringify({variant,elapsed,deltasMs,requestCount:requests.length,viewport:[1440,900],staticRequests:staticEntry().unique},null,2));console.log('PASS '+variant+' stationary local render-cost sample');return;
}
const windows=[];const timeWindow=async(hash,title,landmark)=>{await go(hash,title,landmark);await page.waitForTimeout(1000);const from=requests.length,start=Date.now();await page.waitForTimeout(6500);const elapsed=Date.now()-start;const rows=requests.slice(from).filter(r=>r.method==='GET');const counts={};for(const r of rows)counts[r.path]=(counts[r.path]||0)+1;windows.push({route:hash,elapsed,total:rows.length,counts});};
await go('#overview','Overview');await page.waitForTimeout(1000);const entry=staticEntry();note('Cold initial Overview actual asset set',entry.files.map(f=>f.path));
await timeWindow('#overview','Overview');await timeWindow('#metrics','Metrics');await timeWindow('#activity','Activity');await timeWindow('#players','Players');await timeWindow('#chat','Chat');await timeWindow('#server/towny/files','Towny','File Studio');await timeWindow('#overview','Overview');const cumulative=staticEntry();
fs.writeFileSync(path.join(evidence,'timed-checkpoint.json'),JSON.stringify({variant,entry,cumulative,windows},null,2));const assets=fs.readdirSync(path.join(dist,'assets')).filter(f=>f.startsWith('index-')).map(f=>{const b=fs.readFileSync(path.join(dist,'assets',f));return {name:f,bytes:b.length,gzipEstimate:zlib.gzipSync(b,{level:6}).length}});note('Same fixture/poll measurement window and cumulative requested asset set',{windows:windows.map(w=>({route:w.route,elapsed:w.elapsed,total:w.total})),cumulative:cumulative.unique});
if(variant==='rc'){
 const forbidden=(window,prefix)=>Object.keys(window.counts).some(k=>k.startsWith(prefix));
 for(const w of windows.filter(w=>w.route!=='#activity'))assert.ok(!forbidden(w,'/api/vps/tasks/'),JSON.stringify(w));
 for(const w of windows.filter(w=>w.route!=='#chat'))assert.ok(!Object.keys(w.counts).includes('/api/chat'),JSON.stringify(w));
 const files=windows.find(w=>w.route==='#server/towny/files');assert.ok(!Object.keys(files.counts).some(k=>k.endsWith('/backups')));assert.equal(wsEvents.filter(e=>e.route==='#server/towny/files'&&e.type==='subscribe').length,0);note('Inactive Activity/Chat and unrelated backup/console scope remains closed','No inactive endpoint requests in observed windows');
 const routes=[['#overview','Overview'],['#fleet','Fleet'],['#metrics','Metrics'],['#activity','Activity'],['#players','Players'],['#chat','Chat'],['#recovery','Recovery centre']];
 for(const theme of ['Dark','Light']){await pref(theme);for(const [w,h]of sizes){await page.setViewportSize({width:w,height:h});for(const [hash,title]of routes){await go(hash,title);await fit(w,h,theme+' '+hash);await page.evaluate(()=>window.scrollTo(0,0));await clean(theme.toLowerCase()+'-'+hash.slice(1)+'-'+w);}}}
 note('Four responsive widths and both themes; 7 root workspaces at every viewport','No page overflow');
 await pref('Dark');await page.setViewportSize({width:1440,height:900});await go('#overview','Overview');const searchTrigger=page.getByRole('button',{name:'Search',exact:true});await searchTrigger.click();const search=page.getByRole('combobox',{name:'Search destinations'});await search.fill('Restart Towny');await page.getByRole('option').filter({hasText:/Restart.*Towny/}).first().waitFor();await page.keyboard.press('Enter');const confirmation=page.getByRole('dialog',{name:'Restart Towny?',exact:true});await confirmation.waitFor();await confirmation.getByRole('button',{name:'Cancel',exact:true}).click();await confirmation.waitFor({state:'hidden'});note('Existing destructive operation confirmation cancellation','No power request');
 await go('#chat','Chat');const composer=page.getByRole('textbox',{name:'Message',exact:true});await composer.fill('Synthetic private session draft');await go('#server/towny/files','Towny','File Studio');await page.getByRole('button',{name:'Open file example.txt',exact:true}).click();let editor=page.getByRole('textbox',{name:'Text editor: example.txt'});await editor.waitFor();await editor.fill('Synthetic private file draft');
 expire=true;routeName='session-expiry';await page.evaluate(()=>location.hash='#overview');await page.getByRole('heading',{name:'Sign in to TonimPanel',exact:true}).waitFor({timeout:20000});await captureSignIn();
 const credentials=fx('api_auth_login_request');await page.locator('input[name=username]').fill(credentials.username);await page.locator('input[name=password]').fill(credentials.password);await page.locator('input[name=totp]').fill(credentials.totp);await page.getByRole('button',{name:'Sign in',exact:true}).click();await page.getByRole('heading',{name:'Overview',exact:true}).waitFor();await go('#chat','Chat');assert.equal(await composer.inputValue(),'');await go('#server/towny/files','Towny','File Studio');await page.getByRole('button',{name:'Open file example.txt',exact:true}).click();await editor.waitFor();assert.equal(await editor.inputValue(),'New session file');assert.deepEqual(authEvents,['login']);note('Expired owner session, mock native relogin, private file/chat cache reset','Only fixture auth POST');
 await go('#overview','Overview');atlasHold=true;await page.getByText(/Live connection interrupted/).first().waitFor({timeout:12000});await clean('overview-stale');atlasHold=false;await page.getByText(/Live connection interrupted/).first().waitFor({state:'hidden'});
 atlasEmpty=true;await page.reload();await page.getByText('No managed instance is available to inspect.',{exact:true}).waitFor({timeout:15000});await clean('overview-empty');atlasEmpty=false;atlasError=true;routeName='intentional-inventory-error';await page.reload();await page.locator('[data-loading-page="overview"] [role="alert"]').waitFor({timeout:15000});await clean('overview-inventory-error');atlasError=false;await page.reload();await page.getByRole('heading',{name:'Overview',exact:true}).waitFor();note('Truthful stale, empty and unavailable inventory and recovery','Synthetic-only intentional errors');
  duplicateInventory=true;await page.reload();await page.getByText('Identity coverage incomplete',{exact:true}).first().waitFor({timeout:15000});assert.equal(await page.getByText('No open incidents',{exact:true}).count(),0);assert.ok(await page.getByText('TonimBedrock',{exact:true}).first().isVisible());await clean('duplicate-instance-identity-desktop');
 await page.setViewportSize({width:390,height:844});await page.getByText('Identity coverage incomplete',{exact:true}).first().waitFor();assert.equal(await page.getByText('No open incidents',{exact:true}).count(),0);await clean('duplicate-instance-identity-mobile');duplicateInventory=false;await page.setViewportSize({width:1440,height:900});await page.reload();await page.getByRole('heading',{name:'Overview',exact:true}).waitFor();note('Duplicate live Paper identity prevents healthy complete-incident assertion on desktop and mobile','Unique independent Bedrock scope retained');
 await page.emulateMedia({forcedColors:'active',reducedMotion:'reduce'});await go('#overview','Overview');assert.equal(await page.evaluate(()=>matchMedia('(prefers-reduced-motion: reduce)').matches),true);await clean('overview-forced-colors');note('Forced colors and reduced motion remain functional','Browser accessibility media simulation');
}
async function captureSignIn(){await page.locator('input[name=password]').waitFor();assert.equal(await page.locator('input[name=password]').inputValue(),'');assert.equal(await page.locator('input[name=totp]').inputValue(),'');await clean('signin-expired-session');}
assert.deepEqual(writes,[]);assert.deepEqual(foreign,[]);assert.deepEqual(errors,[]);assert.deepEqual(unhandled,[]);assert.deepEqual(consoleErrors,[]);assert.deepEqual(await page.evaluate(()=>window.__qaCSP),[]);fs.writeFileSync(path.join(evidence,'rc-smoke.json'),JSON.stringify({variant,assets,entry,cumulative,windows,checks,results,authEvents,requests:requests.length,expectedFixtureErrors,writes,foreign,errors,unhandled,consoleErrors,csp:await page.evaluate(()=>window.__qaCSP),wsEvents},null,2));console.log('PASS '+variant+' '+checks.length+' focused checks plus '+results.length+' viewport fits');
 }catch(e){if(evidence){fs.writeFileSync(path.join(evidence,'failure.json'),JSON.stringify({routeName,writes,foreign,errors,unhandled,consoleErrors,error:String(e)},null,2));await page.screenshot({path:path.join(evidence,'failure.png')}).catch(()=>{})}throw e}
 finally{for(const id of timers)clearInterval(id)}
 }finally{await browser.close();srv.close();}
})().catch(e=>{console.error(e);srv.close();process.exitCode=1});