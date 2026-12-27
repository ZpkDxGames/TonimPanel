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
 return {...s,id,name,software,pid:1001+i,version:software==='bds'?'1.26.71.1':software==='velocity'?'4.4.0':'26.4.1',status:'online',uptime_seconds:3600,
  capabilities:{management_protocol:software==='paper',deep_metrics_adapter:software==='paper'},players:{online:software==='paper'?1:0,max:software==='velocity'?50:20},
  game_metrics:{...s.game_metrics,tps:software==='paper'?20:null,mspt_avg:software==='paper'?1.2:null,configured_tick_rate:software==='paper'?20:null},
  address:'fixture.invalid:'+String(25565+i)};
});
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const playerFor=id=>({id:uuid(profile.findIndex(x=>x[0]===id)+1),name:({lobby:'Guide',smp:'Survivor',towny:'Builder'})[id]??'Guest'});
const frame=()=>({...fx('ws_vps_telemetry'),timestamp:stamp()});
const policy={status:'disabled',reason:'Provider checking is disabled.',checked_at:'',provider:'',project_id:'',release:null};
const gen=Date.now()-300000,artifact=(platform)=>({filename:'FixturePlugin.jar',name:platform==='velocity'?'fixtureplugin':'FixturePlugin',version:'1.0.0',format:platform==='velocity'?'velocity':'bukkit',disk_state:'installed',bytes:12000,modified_at:iso(gen-1000),sha256:'a'.repeat(64),provenance:'local-unverified',metadata_status:'read',reason:'',dependencies:[],policy});
const recoverItem=()=>{const b=fx('api_v6_backups').items[0];return {...b,timestamp:iso(Date.now()-86400000),verified_at:iso(Date.now()-86400000),observed_size:b.size,metadata_state:'registered',archive_state:'present',destination_state:'present',restore_state:'offline_required',reason:'Offline instance required.',provenance:'registered_world_snapshot',creation_reason:'unknown',protection:'unknown'}};
const requests=[],writes=[],foreign=[],errors=[],consoleErrors=[],unhandled=[],results=[],timers=new Set(),wsEvents=[];
let routeName='startup',signedIn=true,authCycle=false,ownerEpoch=1,largeDirectory=false;const authEvents=[];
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
  if(req.method()!=='GET'&&u.pathname!=='/api/auth/activity'){writes.push(u.pathname);return route.abort()}
  let data=null;
  const id=u.pathname.match(/^\/api\/instances\/([^/]+)\//)?.[1],suffix=id?u.pathname.slice(('/api/instances/'+id).length):'';
  const software=profile.find(x=>x[0]===id)?.[2],paper=software==='paper';
  if(u.pathname==='/api/auth/me'){if(!signedIn)return route.fulfill({status:401,body:'{}',contentType:'application/json'});data=fx('api_auth_me');}
  else if(u.pathname==='/api/auth/sessions')data=fx('api_sessions');
  else if(u.pathname==='/api/auth/options')data={google:false,local:true,local_email:false,google_link:false};
  else if(u.pathname==='/api/instance-profiles')data=fx('api_instance_profiles');
  else if(u.pathname==='/api/auth/avatar'||u.pathname.startsWith('/api/chat/avatar/'))return route.fulfill({status:200,contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aKygAAAAASUVORK5CYII=','base64')});
  else if(u.pathname==='/api/instances')data={instances:instances()};
  else if(u.pathname==='/api/vps/instances/runtime'){const f=fx('api_instance_runtime');data={instances:profile.map(([id,,kind])=>kind==='velocity'?{...f.instances[0],instance_id:id,proxy_status:{...f.instances[0].proxy_status,sampled_at:stamp()}}:kind==='bds'?{...f.instances[2],instance_id:id,bedrock_status:{...f.instances[2].bedrock_status,sampled_at:stamp()}}:{...f.instances[1],instance_id:id,java_version:'25.0.1'})}}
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
  else if(u.pathname==='/api/bedrock/status')data=null;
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
  const send=()=>ws.send(JSON.stringify(frame()));send();const timer=setInterval(send,1000);timers.add(timer);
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
