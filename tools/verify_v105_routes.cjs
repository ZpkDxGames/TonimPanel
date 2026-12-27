/* V10.5 all-route isolated production-bundle verification.
 * QA_DIST: exact local candidate, QA_PLAYWRIGHT / QA_CHROMIUM: local browser,
 * QA_ARTIFACTS: evidence directory. Synthetic read-only HTTP / WS only.
 * QA_PROBE_UNSUPPORTED=1 reproduces the pre-fix direct-hash Velocity issue.
 */
const {chromium}=require(process.env.QA_PLAYWRIGHT||'playwright-core');
const fs=require('node:fs'),http=require('node:http'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),dist=process.env.QA_DIST||path.join(root,'apps/daemon/internal/webui/dist');
const fx=k=>JSON.parse(fs.readFileSync(path.join(root,'contracts/fixtures',k+'.json'),'utf8'));
const iso=ms=>new Date(ms).toISOString(),stamp=()=>iso(Date.now());
const sizes=[[1440,900],[1920,1080],[1024,768],[390,844]];
const evidence=process.env.QA_ARTIFACTS;if(evidence)fs.mkdirSync(evidence,{recursive:true});
const phase2Fixture=process.env.QA_ATLAS_PHASE2==='1';
const atlasFixture=process.env.QA_ATLAS_ONLY==='1'||phase2Fixture;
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
  disk.total_bytes=193*2**30;disk.used_bytes=Math.round(43.8*2**30);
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
let commandAllowed=false,phase2Pilot=false,phase2Conflict=false;const fixtureCommands=[];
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


 if(process.env.QA_ATLAS_PHASE2==='1'){
  const checks=[],note=(label,proof)=>{checks.push({label,proof});console.log('PASS '+label)};
  const fleet=page.getByRole('region',{name:'Fleet instances',exact:true});
  const inspector=page.getByRole('complementary',{name:'Instance inspector',exact:true});
  const list=()=>fleet.getByRole('list',{name:'Managed instance comparison',exact:true});
  const filter=async(value)=>{await fleet.getByRole('radio',{name:value,exact:true}).click();};
  const select=async(name)=>{await fleet.getByRole('button',{name:'Select '+name,exact:true}).click();await inspector.waitFor();};
  const selected=async(id)=>assert.equal(await inspector.getAttribute('data-atlas-selected'),id);
  const details=async(label)=>{await inspector.getByRole('radio',{name:label,exact:true}).click();};
  const nav=()=>page.getByRole('navigation',{name:'Instance sections',exact:true});
  const consoleInput=()=>page.getByRole('textbox',{name:'Console command',exact:true});
  await page.setViewportSize({width:1440,height:900});await go('#fleet','Fleet');await fleet.waitFor();await list().waitFor();
  assert.equal(await list().locator('[data-instance]').count(),5);
  await select('Towny');await selected('towny');const region=inspector.getByRole('region',{name:'Instance inspection content',exact:true});await region.waitFor();assert.equal(await region.getAttribute('tabindex'),'0');const footerFit=await inspector.locator('footer').evaluate(e=>({bottom:e.getBoundingClientRect().bottom,height:window.innerHeight}));assert.ok(footerFit.bottom<=footerFit.height+1,'Inspector action rail must fit desktop viewport: '+JSON.stringify(footerFit));await region.focus();assert.ok(await region.evaluate(e=>e===document.activeElement));await region.evaluate(e=>e.blur());await shot('fleet-1440-summary');note('Desktop inspector keeps action footer in viewport and evidence keyboard-focusable',footerFit);
  await details('Resources');await inspector.getByRole('region',{name:'CPU · host capacity trend'}).waitFor();await inspector.getByRole('region',{name:'Resident RAM trend'}).waitFor();await inspector.getByRole('region',{name:'Instance disk footprint'}).waitFor();await shot('fleet-resources');
  await details('Events');await inspector.getByRole('heading',{name:'Recent events',exact:true}).waitFor();await shot('fleet-events');
  await details('Summary');await filter('Healthy');assert.equal(await list().locator('[data-instance="tonimbedrock"]').count(),0);await filter('Attention');await list().locator('[data-instance="tonimbedrock"]').waitFor();assert.equal(await list().locator('[data-instance="towny"]').count(),0);await filter('All');await select('Towny');await selected('towny');
  note('Fleet compact list, exact selection, filter, actual resource and recent evidence',5);
  const trigger=fleet.getByRole('button',{name:'Actions for Towny',exact:true});await trigger.click();
  const menu=page.getByRole('menu');await menu.waitFor();await menu.getByRole('menuitem',{name:/Open console/i}).waitFor();await menu.getByRole('menuitem',{name:/Restart instance/i}).waitFor();await menu.getByRole('menuitem',{name:/Change icon/i}).waitFor();await page.keyboard.press('Escape');await menu.waitFor({state:'hidden'});
  const rowSelect=fleet.getByRole('button',{name:'Select Towny',exact:true});await rowSelect.focus();await page.keyboard.press('Shift+F10');await menu.waitFor();await page.keyboard.press('Escape');await menu.waitFor({state:'hidden'});await rowSelect.click({button:'right'});await menu.waitFor();await shot('fleet-context');await page.keyboard.press('Escape');await menu.waitFor({state:'hidden'});
  const restart=inspector.getByRole('button',{name:'Restart',exact:true});await restart.click();const confirmation=page.getByRole('dialog',{name:'Restart Towny?',exact:true});await confirmation.waitFor();await shot('fleet-restart-confirm');await page.keyboard.press('Escape');await confirmation.waitFor({state:'hidden'});assert.deepEqual(writes,[]);
  note('Same existing menu by click, keyboard, right click, and restart cancellation','No power requests sent');
  for(const [w,h]of sizes){await page.setViewportSize({width:w,height:h});await go('#fleet','Fleet');await fleet.waitFor();await fit(w,h,'phase2-fleet');await shot('fleet-dark-'+w);}
  await page.setViewportSize({width:390,height:844});await go('#fleet','Fleet');await select('Towny');await selected('towny');assert.equal(await inspector.count(),1);await fit(390,844,'fleet-mobile-detail');await shot('fleet-mobile-inspector');await page.getByRole('button',{name:'Back to instances',exact:true}).click();await fleet.waitFor();await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Select Towny');await fit(390,844,'fleet-mobile-back');note('Mobile single inspector mount, Back and exact focus return','Towny');
  await page.setViewportSize({width:1440,height:900});await go('#fleet','Fleet');await fleet.waitFor();await select('Towny');
  routeName='#server/towny/console';await fleet.getByRole('link',{name:'Towny console',exact:true}).click();await nav().waitFor();await consoleInput().waitFor();
  await page.getByText('Synthetic console ready',{exact:false}).first().waitFor();await consoleInput().fill('say synthetic draft for towny');
  routeName='#server/towny/files';await nav().getByRole('link',{name:'Files',exact:true}).click();await page.getByRole('heading',{name:'File Studio',exact:true}).waitFor();await page.waitForTimeout(550);await shot('instance-files');
  assert.ok(wsEvents.some(e=>e.route==='#server/towny/files'&&e.type==='unsubscribe'&&e.id==='towny'));
  assert.equal(wsEvents.filter(e=>e.route==='#server/towny/files'&&e.type==='subscribe').length,0);
  assert.equal(requests.filter(r=>r.route==='#server/towny/files'&&r.path.endsWith('/backups')).length,0);
  await go('#server/smp/console','SMP','Console');await consoleInput().waitFor();assert.equal(await consoleInput().inputValue(),'');await consoleInput().fill('distinct SMP unsent draft');
  await go('#server/towny/console','Towny','Console');assert.equal(await consoleInput().inputValue(),'say synthetic draft for towny');
  await go('#server/towny','Towny','Runtime');assert.equal(await consoleInput().inputValue(),'say synthetic draft for towny');await shot('instance-overview');
  await go('#server/smp/console','SMP','Console');assert.equal(await consoleInput().inputValue(),'distinct SMP unsent draft');
  await go('#server/towny/console','Towny','Console');assert.equal(await fixtureCommands.length,0);const commandFit=await page.locator('.atlas-full-console .presets').evaluate(e=>({bottom:e.getBoundingClientRect().bottom,height:window.innerHeight}));assert.ok(commandFit.bottom<=commandFit.height+1,'Desktop console command rail must fit: '+JSON.stringify(commandFit));note('Full Console keeps composer and quick commands inside desktop viewport',commandFit);await shot('instance-console');
  commandAllowed=true;await consoleInput().fill('list');await page.getByRole('button',{name:'Run command',exact:true}).click();await page.waitForTimeout(400);commandAllowed=false;
  assert.deepEqual(fixtureCommands,[{path:'/api/instances/towny/command',body:{command:'list'}}]);assert.equal(await consoleInput().inputValue(),'');
  await go('#server/smp/console','SMP','Console');assert.equal(await consoleInput().inputValue(),'distinct SMP unsent draft');await go('#server/towny/console','Towny','Console');assert.equal(await consoleInput().inputValue(),'');
  note('Console exact-ID draft isolation, mini/full continuity, no auto-send, one intercepted fixture command','Only synthetic list POST');
  const detailQueries=()=>requests.filter(r=>r.route==='#server/towny/mods'&&(r.path.endsWith('/backups')||r.path.endsWith('/console')));
  await go('#server/towny/mods','Towny','Plugins');await page.getByRole('button',{name:/FixturePlugin/i}).first().waitFor();await shot('instance-plugins');assert.equal(detailQueries().length,0);assert.equal(wsEvents.filter(e=>e.route==='#server/towny/mods'&&e.type==='subscribe').length,0);
  await go('#server/towny/backups','Towny','Backup snapshots');await page.getByRole('heading',{name:'Before maintenance',exact:true}).waitFor();await shot('instance-backups');
  await go('#server/towny/settings','Towny','Server settings');await page.getByText(/Locked: server-port/).waitFor();await shot('instance-settings');await go('#server/towny/events','Towny','Events');await shot('instance-events');
  note('Scoped instance sections preserve console/backup consumer boundaries and locked configuration','Files/Plugins no console/backups reads');
  await go('#server/towny/console','Towny','Console');await consoleInput().fill('unsent draft while stale');atlasHold=true;
  await page.getByText(/Live connection interrupted|Showing only the last reported readings/i).first().waitFor({timeout:15000});assert.equal(await consoleInput().isDisabled(),true);assert.equal(await consoleInput().inputValue(),'unsent draft while stale');assert.equal(await page.locator('.atlas-instance-header').getByRole('button',{name:'Restart',exact:true}).isDisabled(),true);await shot('instance-stale');
  atlasHold=false;await page.waitForFunction(()=>!document.querySelector('input[aria-label="Console command"]')?.disabled,{},{timeout:15000});
  note('Stale evidence locks power and console while preserving unsent draft','No new mutation');
  // Confirm old editor/store and new console draft reset to a fresh authenticated workspace.
  await go('#overview','Overview');authCycle=true;routeName='auth-logout';const profileButton=page.getByRole('button',{name:/Profile and settings,/});await profileButton.click();await page.getByRole('dialog',{name:'Profile'}).getByRole('button',{name:'Sign out',exact:true}).click();await page.getByRole('heading',{name:'Sign in to TonimPanel',exact:true}).waitFor();
  routeName='auth-login';const login=fx('api_auth_login_request');await page.locator('input[name=username]').fill(login.username);await page.locator('input[name=password]').fill(login.password);await page.locator('input[name=totp]').fill(login.totp);await page.getByRole('button',{name:'Sign in',exact:true}).click();await page.getByRole('heading',{name:'Overview',exact:true}).waitFor();
  await go('#server/towny/console','Towny','Console');assert.equal(await consoleInput().inputValue(),'');await go('#server/smp/console','SMP','Console');assert.equal(await consoleInput().inputValue(),'');assert.deepEqual(authEvents,['logout','login']);
  note('Sign out/new authenticated workspace clears both unsent instance drafts',authEvents);
  // Test native managed Bedrock and proxy supported tabs, then private independent worker, using fresh local fixture.
  await go('#server/tonimbedrock','TonimBedrock','Runtime');assert.equal(await nav().getByRole('link',{name:'Plugins',exact:true}).count(),0);assert.equal(await nav().getByRole('link',{name:'Gamerules',exact:true}).count(),0);await shot('instance-managed-bedrock');
  await go('#server/velocity','Velocity','Runtime');assert.equal(await nav().getByRole('link',{name:'Settings',exact:true}).count(),0);assert.equal(await nav().getByRole('link',{name:'Gamerules',exact:true}).count(),0);await shot('instance-proxy');
  phase2Pilot=true;phase2Conflict=false;await go('#fleet','Fleet');await page.reload();await fleet.waitFor();const pilot=page.getByRole('region',{name:'Independent Bedrock pilot',exact:true});await pilot.waitFor();assert.equal(await list().locator('[data-instance="tonimbedrock"]').count(),0);
  await pilot.getByRole('button',{name:'Inspect TonimBedrock pilot',exact:true}).click();await page.getByRole('region',{name:'Bedrock pilot details',exact:true}).waitFor();await shot('fleet-private-pilot');
  await pilot.getByRole('link',{name:'Inspect TonimBedrock',exact:true}).click();await page.getByRole('heading',{name:'TonimBedrock',exact:true,level:1}).waitFor();assert.deepEqual(await nav().getByRole('link').allTextContents(),['Overview','Console']);
  const workspace=page.locator('.atlas-instance-workspace');assert.equal(await workspace.getByRole('button',{name:/^(Start|Stop|Restart)$/}).count(),0);await shot('instance-private-pilot');
  await nav().getByRole('link',{name:'Console',exact:true}).click();await workspace.getByText('Recent lifecycle output only.',{exact:false}).waitFor();assert.equal(await workspace.getByRole('button',{name:'List players',exact:true}).isDisabled(),true);await shot('instance-private-pilot-console');
  phase2Conflict=true;await go('#fleet','Fleet');await page.reload();await fleet.waitFor();await page.getByText(/pilot ID.*managed locally/i).waitFor();assert.equal(await pilot.count(),0);assert.equal(await list().locator('[data-instance="tonimbedrock"]').count(),1);
  note('Managed Java/proxy/Bedrock route capabilities and private pilot read-only separation/conflict','No unsupported power, config, or worker writes');
  assert.deepEqual(writes,[]);assert.deepEqual(foreign,[]);assert.deepEqual(errors,[]);assert.deepEqual(unhandled,[]);assert.deepEqual(consoleErrors,[]);assert.deepEqual(await page.evaluate(()=>window.__qaCSP),[]);
  if(evidence)fs.writeFileSync(path.join(evidence,'atlas-phase2-report.json'),JSON.stringify({checks,results,requests,wsEvents,fixtureCommands,authEvents,writes,foreign,errors,unhandled,consoleErrors},null,2));
  console.log('PASS '+checks.length+' Atlas Phase2 focused workflow checks, '+results.length+' responsive fits, exactly one intercepted synthetic console list command, no unexpected writes/requests/errors.');
  return;
 }
 if(process.env.QA_ATLAS_ONLY==='1'){
  const report={checks:[],measurements:{},requests:[],wsEvents:[]};
  const note=(label,proof)=>{report.checks.push({label,proof});console.log('PASS '+label)};
  const atlas=page.getByRole('region',{name:'Network atlas'});
  const inspector=page.getByRole('complementary',{name:'Instance inspector'});
  const edges=async()=>Number(await atlas.getAttribute('data-atlas-edges'));
  const choose=async value=>{const button=atlas.getByRole('radio',{name:value,exact:true});await button.click();assert.equal(await button.getAttribute('aria-checked'),'true')};
  const mapKey='orbit-atlas-presentation-v1';
  const stored=()=>page.evaluate(k=>JSON.parse(localStorage.getItem(k)||'null'),mapKey);
  const select=async name=>{await atlas.getByRole('button',{name:'Select '+name,exact:true}).click();await inspector.waitFor();};
  await page.setViewportSize({width:1440,height:900});
  atlasDelay=1300;
  await page.goto(origin+'/#overview');await page.locator('[data-loading-page="overview"]').first().waitFor();
  assert.equal(await page.getByText('No open incidents',{exact:true}).count(),0);await shot('atlas-loading');
  await atlas.waitFor();atlasDelay=0;
  await page.waitForTimeout(450);
  assert.equal(await edges(),0);assert.equal(await atlas.locator('[data-atlas-route]').count(),0);
  note('Unconfigured map never infers edges from software names',await edges());await shot('atlas-unconfigured');
  const config=atlas.getByRole('button',{name:'Configure routing map',exact:true});
  await config.click();const dialog=page.getByRole('dialog',{name:'Configure routing map',exact:true});await dialog.waitFor();
  for(const name of ['Lobby','SMP','Towny']){const check=dialog.getByRole('checkbox',{name:new RegExp(name,'i')});await check.check();}
  assert.equal(await dialog.getByRole('checkbox',{name:/TonimBedrock/i}).count(),0);
  await shot('atlas-configure-map');
  await dialog.getByRole('button',{name:'Save local map',exact:true}).click();await dialog.waitFor({state:'hidden'});
  await page.waitForFunction(()=>document.querySelector('[data-atlas-edges="3"]'));
  assert.equal(await edges(),3);
  const mapping=await stored();assert.deepEqual([...mapping.routing.velocity].sort(),['lobby','smp','towny']);
  assert.equal(await atlas.locator('[data-atlas-target="tonimbedrock"]').count(),0);
  note('Explicit three-edge mapping, no Bedrock target; browser-only storage',mapping);
  await select('SMP');assert.equal(await inspector.getAttribute('data-atlas-selected'),'smp');
  const rangePicker=page.getByRole('button',{name:/Time window,/});
  await rangePicker.click();await page.getByRole('menuitemradio',{name:'5 min',exact:true}).click();
  const history=page.getByRole('slider',{name:'CPU history',exact:true});await history.waitFor();
  await history.focus();await page.keyboard.press('End');const last=Number(await history.getAttribute('aria-valuenow'));await page.keyboard.press('ArrowLeft');assert.ok(Number(await history.getAttribute('aria-valuenow'))<last);await page.keyboard.press('Escape');
  const table=page.getByRole('button',{name:'View CPU as table',exact:true});await table.click();const samples=page.getByRole('dialog',{name:'CPU · samples',exact:true});await samples.waitFor();assert.ok(await samples.getByRole('row').count()>1);await page.keyboard.press('Escape');await samples.waitFor({state:'hidden'});
  note('Existing history range, keyboard time cursor and semantic table retained','5 min CPU');await shot('atlas-map-dark-1440');
  const before=JSON.stringify(await stored());
  await config.click();await dialog.waitFor();await dialog.getByRole('checkbox',{name:/Towny/i}).uncheck();await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
  assert.equal(JSON.stringify(await stored()),before);assert.equal(await edges(),3);
  assert.equal(await config.evaluate(e=>e===document.activeElement),true,'routing modal focus returns to trigger');
  note('Cancel mapping edits preserves prior preference','Escape');
  await choose('List');assert.equal((await stored()).mode,'list');await shot('atlas-list-dark-1440');
  await select('Towny');assert.equal(await inspector.getAttribute('data-atlas-selected'),'towny');
  await go('#metrics','Metrics');await go('#overview','Overview');await atlas.waitFor();await inspector.waitFor();
  assert.equal(await inspector.getAttribute('data-atlas-selected'),'towny');assert.equal(await atlas.getByRole('radio',{name:'List',exact:true}).getAttribute('aria-checked'),'true');
  note('List and exact selected instance persist across route navigation','towny; list');
  await choose('Map');await select('SMP');routeName='#server/smp';await inspector.getByRole('link',{name:'Open instance',exact:true}).click();await page.getByRole('heading',{name:'SMP',exact:true}).waitFor();await page.getByRole('heading',{name:'Runtime',exact:true}).waitFor();await go('#overview','Overview');await atlas.waitFor();
  assert.equal(await inspector.getAttribute('data-atlas-selected'),'smp');
  note('Real instance route and return preserve exact selection','smp');
  // Selection changes are local: do not subscribe console/read files/backup/roster for scope.
  const detailRequests=()=>requests.filter(r=>r.route==='#overview'&&/^\/api\/instances\/[^/]+\/(?:console|files|players|runtime-details|backups|plugins|settings)/.test(r.path));
  const subs=()=>wsEvents.filter(e=>e.route==='#overview'&&e.type==='subscribe');
  const detailBefore=detailRequests().length,subBefore=subs().length;
  await page.waitForTimeout(1200);await select('Lobby');await select('SMP');await choose('List');await choose('Map');await page.waitForTimeout(6500);
  assert.equal(detailRequests().length,detailBefore);assert.equal(subs().length,subBefore);
  note('No new selected-instance detail polling or console subscriptions', {detailBefore,detailAfter:detailRequests().length,subBefore,subAfter:subs().length});
  const setTheme=async name=>{const profile=page.getByRole('button',{name:/Profile and settings,/});await profile.click();const p=page.getByRole('dialog',{name:'Profile'});await p.getByRole('button',{name:'Settings',exact:true}).click();const settings=page.getByRole('dialog',{name:'Settings'});await settings.getByRole('radio',{name,exact:true}).click();await page.keyboard.press('Escape');await settings.waitFor({state:'hidden'});assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),name.toLowerCase());};
  for(const theme of ['Dark','Light']){
   if(theme==='Light')await setTheme(theme);
   for(const [w,h] of sizes){await page.setViewportSize({width:w,height:h});await go('#overview','Overview');await atlas.waitFor();await fit(w,h,'atlas-'+theme.toLowerCase());await shot('atlas-map-'+theme.toLowerCase()+'-'+w);}
  }
  note('Eight real built-app viewport/theme fits',results.slice());
  await page.setViewportSize({width:390,height:844});await page.getByRole('button',{name:'Select Lobby',exact:true}).tap();await inspector.waitFor();
  assert.equal(await inspector.getAttribute('data-atlas-selected'),'lobby');await fit(390,844,'mobile-selected-inspector');await page.waitForTimeout(180);if(evidence)await page.screenshot({path:path.join(evidence,'atlas-mobile-selected.png'),animations:'disabled'});
  note('Touch selection works at 390px with no document overflow','lobby');
  await page.setViewportSize({width:1440,height:900});await setTheme('Dark');await choose('Map');atlasHold=true;
  await page.getByText(/Live connection interrupted|Showing only the last reported readings/i).first().waitFor({timeout:15000});
  assert.equal(await edges(),0);assert.equal(await page.getByText('No open incidents',{exact:true}).count(),0);
  assert.equal(await config.isDisabled(),true);await shot('atlas-stale');note('Stale frame suspension does not present known route or verified current health',await edges());
  atlasHold=false;
  await page.waitForFunction(()=>document.querySelector('[data-atlas-edges="3"]'),{},{timeout:15000});
  await page.reload();await atlas.waitFor();await page.waitForFunction(()=>document.querySelector('[data-atlas-edges="3"]'),{},{timeout:15000});
  assert.equal((await stored()).mode,'map');note('Explicit map persists refresh; current IDs validated again',await edges());
  // An invalid browser preference cannot create relationships by absence, name or role.
  await page.evaluate(k=>localStorage.setItem(k,JSON.stringify({mode:'map',routing:{velocity:['lobby','tonimbedrock','missing','smp','smp'],lobby:['towny']}})),mapKey);
  await page.reload();await atlas.waitFor();await page.waitForFunction(()=>document.querySelector('[data-atlas-edges="1"]'),{},{timeout:15000});
  assert.equal(await atlas.locator('[data-atlas-target="lobby"]').count(),1);assert.equal(await atlas.locator('[data-atlas-target="tonimbedrock"],[data-atlas-target="smp"],[data-atlas-target="towny"]').count(),0);
  note('Invalid/missing/duplicate/Bedrock local routes remain withheld',await edges());await shot('atlas-invalid-map');
  atlasEmpty=true;await page.reload();await atlas.waitFor();assert.equal(await edges(),0);await shot('atlas-empty-fleet');note('Empty authoritative inventory has no inferred edges',await edges());
  atlasEmpty=false;atlasError=true;routeName='atlas-intentional-error';await page.reload();await page.locator('[data-loading-page="overview"] [role="alert"]').waitFor({timeout:15000});
  const retry=page.getByRole('button',{name:'Retry connection',exact:true});await retry.waitFor();assert.equal(await atlas.count(),0);assert.equal(await page.getByText('No open incidents',{exact:true}).count(),0);await shot('atlas-inventory-error');
  atlasError=false;routeName='#overview';await retry.click();await atlas.waitFor({timeout:15000});
  const expectedConsole=consoleErrors.filter(e=>e.route==='atlas-intentional-error'&&/status of 503/i.test(e.text));
  assert.ok(atlasDeniedCount>=1);assert.ok(expectedConsole.length<=atlasDeniedCount);
  note('Intentional inventory 503 shows only truthful error and retry recovers',{denied:atlasDeniedCount,expectedConsole});
  assert.deepEqual(writes,[]);assert.deepEqual(foreign,[]);assert.deepEqual(errors,[]);assert.deepEqual(unhandled,[]);assert.deepEqual(consoleErrors.filter(e=>!expectedConsole.includes(e)),[]);assert.deepEqual(await page.evaluate(()=>window.__qaCSP),[]);
  report.requests=requests;report.wsEvents=wsEvents;report.results=results;report.writes=writes;report.foreign=foreign;report.errors=errors;report.unhandled=unhandled;report.consoleErrors=consoleErrors;
  if(evidence)fs.writeFileSync(path.join(evidence,'atlas-report.json'),JSON.stringify(report,null,2));
  console.log('PASS '+report.checks.length+' Atlas feature checks, '+results.length+' layout fits, zero unexpected reads/writes/external/JS/CSP errors.');
  return;
 }
 if(process.env.QA_THEME_ONLY==='1'){
  await go('#overview','Overview');await page.getByRole('button',{name:/Profile and settings,/}).click();const profilePanel=page.getByRole('dialog',{name:'Profile'});await profilePanel.getByRole('button',{name:'Settings',exact:true}).click();const settings=page.getByRole('dialog',{name:'Settings'});await settings.getByRole('radio',{name:'Light',exact:true}).click();await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),'light');await shot('light-overview');
  await go('#server/towny/files','Towny','File Studio');await page.getByRole('button',{name:'Open file example.yml',exact:true}).click();const native=page.getByRole('textbox',{name:'Text editor: example.yml'});await native.waitFor();assert.equal(await native.inputValue(),'enabled: true\nmessage: Example');await shot('light-file-studio');
  const highlight=page.locator('.studio-highlight');await highlight.waitFor();await page.emulateMedia({forcedColors:'active',reducedMotion:'reduce'});assert.equal(await page.evaluate(()=>matchMedia('(forced-colors: active)').matches),true);
  assert.equal(await highlight.evaluate(e=>getComputedStyle(e).display),'none');const color=await native.evaluate(e=>getComputedStyle(e).color);assert.notEqual(color,'rgba(0, 0, 0, 0)');assert.notEqual(color,'transparent');assert.equal(await native.inputValue(),'enabled: true\nmessage: Example');await native.fill('enabled: false\nmessage: Example');assert.equal(await native.inputValue(),'enabled: false\nmessage: Example');await shot('forced-colors-native-editor');assert.deepEqual(writes,[]);assert.deepEqual(foreign,[]);assert.deepEqual(errors,[]);assert.deepEqual(await page.evaluate(()=>window.__qaCSP),[]);console.log('PASS light theme and forced-colors native textarea fallback (syntax overlay hidden, opaque text, editable local draft; no writes).');return;
 }
 if(process.env.QA_BASELINE==='1'){
  for(const [width,height]of sizes){await page.setViewportSize({width,height});for(const [hash,title]of [['#overview','Overview'],['#fleet','Fleet'],['#metrics','Metrics'],['#players','Players']]){await go(hash,title);await fit(width,height,hash);await shot('baseline-'+hash.slice(1)+'-'+width)}}
  assert.deepEqual(writes,[]);assert.deepEqual(foreign,[]);console.log('PASS exact V9.5 root workspace baseline captures, 4 widths');return;
 }
 if(process.env.QA_PROBE_UNSUPPORTED==='1'){
  await go('#server/velocity/gamerules','Velocity','Gamerules');
  await page.waitForTimeout(700);
  assert.ok(count('/api/instances/velocity/gamerules')>0,'expected pre-fix unsupported gamerules fetch');
  console.log('REPRODUCED Velocity hidden Gamerules direct hash mounted editor and requested GET /api/instances/velocity/gamerules (fixture denies 403).');
  return;
 }
 const roots=[['#overview','Overview'],['#fleet','Fleet'],['#metrics','Metrics'],['#activity','Activity'],['#players','Players'],['#chat','Chat'],['#recovery','Recovery centre'],['#preferences','Active sessions'],['#create','Create instance']];
 const detailMap={overview:'Runtime',console:'Console',players:'Online players',worlds:'Worlds',backups:'Backup snapshots',events:'Events',settings:'Server settings',gamerules:'Gamerules',mods:'Plugins',files:'File Studio'};
 const allTabs=Object.keys(detailMap);
 const detailRoutes=[
  ...allTabs.map(tab=>({hash:'#server/towny'+(tab==='overview'?'':'/'+tab),title:'Towny',landmark:detailMap[tab],tab:tab==='mods'?'Plugins':tab[0].toUpperCase()+tab.slice(1)})),
  ...['overview','console','players','worlds','backups','events','mods','files'].map(tab=>({hash:'#server/velocity'+(tab==='overview'?'':'/'+tab),title:'Velocity',landmark:detailMap[tab],tab:tab==='mods'?'Plugins':tab[0].toUpperCase()+tab.slice(1)})),
  ...['overview','console','players','worlds','backups','events','settings','files'].map(tab=>({hash:'#server/tonimbedrock'+(tab==='overview'?'':'/'+tab),title:'TonimBedrock',landmark:tab==='players'?'Players':detailMap[tab],tab:tab[0].toUpperCase()+tab.slice(1)})),
  ...['lobby','smp'].flatMap(id=>allTabs.map(tab=>({hash:'#server/'+id+(tab==='overview'?'':'/'+tab),title:id==='lobby'?'Lobby':'SMP',landmark:detailMap[tab],tab:tab==='mods'?'Plugins':tab[0].toUpperCase()+tab.slice(1)})))
 ];
 for(const [width,height] of sizes){
  await page.setViewportSize({width,height});
  for(const [hash,title] of roots){
   await go(hash,title);
   if(hash==='#activity')await page.getByRole('region',{name:'Read-only host activity monitor'}).waitFor();
   if(hash==='#players')await page.getByRole('searchbox',{name:'Search players'}).waitFor();
   if(hash==='#chat')await page.getByRole('navigation',{name:'Chat destinations'}).waitFor();
   if(hash==='#recovery')await page.getByRole('region',{name:'Backup catalogue'}).waitFor();
   await fit(width,height,hash);
   if(['#overview','#fleet','#metrics','#activity','#players','#chat','#recovery'].includes(hash))await shot(hash.slice(1)+'-'+width);
  }
  for(const d of detailRoutes){
   await go(d.hash,d.title,d.landmark);
   const nav=page.getByRole('navigation',{name:'Instance sections'});const selected=nav.locator('[aria-current="page"]');
   assert.equal(await selected.innerText(),d.tab);
   if(d.title==='Velocity'){assert.equal(await nav.getByRole('link',{name:'Settings',exact:true}).count(),0);assert.equal(await nav.getByRole('link',{name:'Gamerules',exact:true}).count(),0);}
   if(d.title==='TonimBedrock'){assert.equal(await nav.getByRole('link',{name:'Plugins',exact:true}).count(),0);assert.equal(await nav.getByRole('link',{name:'Gamerules',exact:true}).count(),0);}
   if(d.tab==='Console')await page.getByText('Synthetic console ready',{exact:false}).first().waitFor();
   if(d.tab==='Plugins')await page.getByRole('button',{name:/FixturePlugin/i}).first().waitFor();
   if(d.tab==='Files')await page.getByRole('button',{name:'Open file example.txt',exact:true}).waitFor();
   if(d.tab==='Settings')await page.getByText(/Locked: server-port/).waitFor();
   if(d.tab==='Gamerules')await page.getByText('minecraft:keep_inventory',{exact:true}).first().waitFor();
   if(d.tab==='Backups'&&d.title!=='Velocity')await page.getByRole('heading',{name:'Before maintenance',exact:true}).waitFor();
   await fit(width,height,d.hash);
   if(d.title==='Towny'&&(width===1440||width===390)&&['Console','Settings','Plugins','Files'].includes(d.tab))await shot('towny-'+d.tab.toLowerCase()+'-'+width);
  }
 }
 await page.setViewportSize({width:1440,height:900});
 // Hidden direct hash must never mount an unsupported tool or request its API.
 for(const [id,title,tab,api] of [['velocity','Velocity','gamerules','gamerules'],['velocity','Velocity','settings','settings'],['tonimbedrock','TonimBedrock','gamerules','gamerules'],['tonimbedrock','TonimBedrock','mods','plugins']]){
  const before=count('/api/instances/'+id+'/'+api);
  await go('#server/'+id+'/'+tab,title,'Runtime');
  const current=page.getByRole('navigation',{name:'Instance sections'}).locator('[aria-current="page"]');
  assert.equal(await current.innerText(),'Overview');await page.waitForTimeout(150);
  assert.equal(count('/api/instances/'+id+'/'+api),before,'unsupported '+id+'/'+tab);
 }
 // Keyboard, overlays, route continuity and touch.
 await go('#overview','Overview');await page.getByRole('button',{name:'Skip to content'}).focus();await page.keyboard.press('Enter');
 assert.equal(await page.evaluate(()=>document.activeElement?.id),'content');
 await page.keyboard.press('Control+k');const find=page.getByRole('combobox',{name:'Search destinations'});await find.waitFor();assert.equal(await find.evaluate(e=>e===document.activeElement),true);await find.fill('metrics');await page.keyboard.press('Enter');await page.getByRole('heading',{name:'Metrics',exact:true}).waitFor();
 await page.getByRole('button',{name:'Search',exact:true}).click();await find.waitFor();await page.keyboard.press('Escape');await find.waitFor({state:'hidden'});
 const bell=page.getByRole('button',{name:/Notifications, [0-9]+ unread/});await bell.click();const notifications=page.getByRole('dialog',{name:'Notifications'});await notifications.waitFor();await notifications.getByRole('radio',{name:'Event history'}).click();await shot('notifications-desktop');await page.keyboard.press('Escape');await notifications.waitFor({state:'hidden'});
 const profileButton=page.getByRole('button',{name:/Profile and settings,/});await profileButton.click();const profilePanel=page.getByRole('dialog',{name:'Profile'});await profilePanel.waitFor();await profilePanel.getByRole('button',{name:'Settings',exact:true}).click();const settings=page.getByRole('dialog',{name:'Settings'});await settings.waitFor();await shot('settings-desktop');await page.keyboard.press('Escape');await settings.waitFor({state:'hidden'});
 await go('#players','Players');let search=page.getByRole('searchbox',{name:'Search players'});await search.fill('Builder');await go('#overview','Overview');await go('#players','Players');search=page.getByRole('searchbox',{name:'Search players'});assert.equal(await search.inputValue(),'Builder');await search.fill('');
 await go('#activity','Activity');search=page.getByRole('searchbox',{name:'Search tasks'});await search.fill('Lobby');await go('#overview','Overview');await go('#activity','Activity');search=page.getByRole('searchbox',{name:'Search tasks'});assert.equal(await search.inputValue(),'Lobby');await search.fill('');await go('#chat','Chat');
 const composer=page.getByPlaceholder(/Write a message to Minecraft/);await composer.fill('Synthetic draft retained');await go('#overview','Overview');await go('#chat','Chat');assert.equal(await composer.inputValue(),'Synthetic draft retained');await composer.clear();
 await page.setViewportSize({width:390,height:844});await go('#overview','Overview');await profileButton.tap();await profilePanel.getByRole('button',{name:'Settings',exact:true}).tap();await settings.waitFor();await fit(390,844,'settings-touch');await shot('settings-touch');await page.keyboard.press('Escape');await bell.tap();await notifications.waitFor();await fit(390,844,'notifications-touch');await shot('notifications-touch');await page.keyboard.press('Escape');
 assert.equal(await page.evaluate(()=>matchMedia('(prefers-reduced-motion: reduce)').matches),true);
 // Observe inactive resource polling beyond the longest player/chat/task interval.
 await go('#activity','Activity');await page.getByRole('region',{name:'Read-only host activity monitor'}).waitFor();await page.waitForTimeout(3300);
 await go('#chat','Chat');await page.waitForTimeout(3300);await go('#players','Players');await page.waitForTimeout(800);
 await go('#overview','Overview');await page.waitForTimeout(450);
 const inactivePrefixes=['/api/vps/tasks/','/api/chat','/api/instances/lobby/players','/api/instances/smp/players','/api/instances/towny/players','/api/instances/towny/plugins','/api/recovery/catalogue'];
 const before=Object.fromEntries(inactivePrefixes.map(p=>[p,count(p)]));
 await page.waitForTimeout(6500);
 const after=Object.fromEntries(inactivePrefixes.map(p=>[p,count(p)]));
 assert.deepEqual(after,before,'inactive route reads must stop after navigation');
 // A large directory pages locally, and a new authenticated workspace must not
 // inherit cached listing, editor tab, or unsaved draft from the old session.
 await page.setViewportSize({width:1440,height:900});largeDirectory=true;await go('#server/towny/files','Towny','File Studio');
 const rows=page.locator('.studio-file-row'),next=page.getByRole('button',{name:'Next directory page'}),prev=page.getByRole('button',{name:'Previous directory page'});
 await next.waitFor();assert.equal(await rows.count(),120);const listingBefore=count('/api/instances/towny/files');
 await next.click();assert.equal(await rows.count(),120);await next.click();assert.equal(await rows.count(),3);await prev.click();assert.equal(await rows.count(),120);await prev.click();assert.equal(await rows.count(),120);assert.equal(count('/api/instances/towny/files'),listingBefore,'pagination must not refetch');await shot('file-directory-120');
 await page.getByRole('button',{name:'Open file example.txt',exact:true}).click();let editor=page.getByRole('textbox',{name:'Text editor: example.txt'});await editor.waitFor();await editor.fill('UNSAVED FIRST SYNTHETIC SESSION');await go('#overview','Overview');await go('#server/towny/files','Towny','File Studio');assert.equal(await editor.inputValue(),'UNSAVED FIRST SYNTHETIC SESSION');
 await go('#overview','Overview');authCycle=true;routeName='auth-logout';await profileButton.click();await profilePanel.getByRole('button',{name:'Sign out',exact:true}).click();await page.getByRole('heading',{name:'Sign in to TonimPanel',exact:true}).waitFor();
 routeName='auth-login';const login=fx('api_auth_login_request');await page.locator('input[name=username]').fill(login.username);await page.locator('input[name=password]').fill(login.password);await page.locator('input[name=totp]').fill(login.totp);await page.getByRole('button',{name:'Sign in',exact:true}).click();await page.getByRole('heading',{name:'Overview',exact:true}).waitFor();
 const freshBefore=count('/api/instances/towny/files');await go('#server/towny/files','Towny','File Studio');await page.getByRole('button',{name:'Open file second-session.txt',exact:true}).waitFor();assert.ok(count('/api/instances/towny/files')>freshBefore);assert.equal(await page.getByRole('button',{name:'Open file example.txt',exact:true}).count(),0);assert.equal(await editor.count(),0);await page.getByRole('button',{name:'Open file second-session.txt',exact:true}).click();await page.getByRole('textbox',{name:'Text editor: second-session.txt'}).waitFor();assert.equal(await page.getByRole('textbox',{name:'Text editor: second-session.txt'}).inputValue(),'New session file');assert.deepEqual(authEvents,['logout','login']);await shot('file-new-session');
 const csp=await page.evaluate(()=>window.__qaCSP);
 assert.deepEqual(csp,[],'CSP violations');assert.deepEqual(errors,[],'page JS errors');assert.deepEqual(writes,[],'unexpected management writes');assert.deepEqual(foreign,[],'external requests');
 // Browser console errors are individually included for diagnosis. The fixture
 // must not hide unhandled API reads even if a route renders an empty state.
 assert.deepEqual(unhandled,[],'unhandled fixture endpoints');assert.deepEqual(consoleErrors,[],'browser console errors');
 const report={routeChecks:results.length,results,requests:requests.length,requestMethods:Object.fromEntries([...new Set(requests.map(r=>r.method))].map(method=>[method,requests.filter(r=>r.method===method).length])),requestPaths:Object.fromEntries([...new Set(requests.map(r=>r.path))].sort().map(p=>[p,requests.filter(r=>r.path===p).length])),inactive:{before,after,waitMs:6500},wsEvents,authEvents,pagination:{visibleLimit:120,extraRequests:0},errors,writes,foreign,csp,unhandled,consoleErrors};
 if(evidence)fs.writeFileSync(path.join(evidence,'route-report.json'),JSON.stringify(report,null,2));
 console.log('PASS '+results.length+' route/layout checks; '+requests.length+' synthetic HTTP requests; inactive task/chat/roster/plugin/recovery reads stopped across 6.5s; owner sign-out/re-login and session-scoped file cache; pagination bounded to 120 with zero extra requests; zero management writes/external/CSP/JS/unhandled requests.');
 }catch(e){if(evidence){fs.writeFileSync(path.join(evidence,'route-failure.json'),JSON.stringify({routeName,results,errors,consoleErrors,unhandled,writes,foreign,requests,wsEvents},null,2));await page.screenshot({path:path.join(evidence,'failure.png')}).catch(()=>{})}throw e}
 finally{for(const id of timers)clearInterval(id)}
 }finally{await browser.close();srv.close();}
})().catch(e=>{console.error(e);srv.close();process.exitCode=1});
