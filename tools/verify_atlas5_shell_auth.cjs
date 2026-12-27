/* Atlas 5 independent browser preferences, shell and account QA.
 * QA_DIST: exact local candidate, QA_PLAYWRIGHT / QA_CHROMIUM: local browser,
 * QA_ARTIFACTS: evidence directory. Synthetic read-only HTTP / WS only.
 * QA_REPO optional; all requests synthetic loopback; no Google navigation or actual authentication.
 */
const {chromium}=require(process.env.QA_PLAYWRIGHT||'playwright-core');
const fs=require('node:fs'),http=require('node:http'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(process.env.QA_REPO||path.join(__dirname,'..')),dist=process.env.QA_DIST||path.join(root,'apps/daemon/internal/webui/dist');
const fx=k=>JSON.parse(fs.readFileSync(path.join(root,'contracts/fixtures',k+'.json'),'utf8'));
const iso=ms=>new Date(ms).toISOString(),stamp=()=>iso(Date.now());
const sizes=[[1440,900],[1920,1080],[1024,768],[390,844]];
const evidence=process.env.QA_ARTIFACTS||path.resolve('atlas5-qa-evidence');fs.mkdirSync(evidence,{recursive:true});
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
  disk.total_bytes=193*2**30;disk.used_bytes=Math.round(43.8*2**30);
  // Synthetic time-series values for comparable illustration, not production evidence.
  value.payload.cpu.total_percent=Math.round((21+Math.sin(Date.now()/2800)*3.6)*10)/10;
 }
 return value;
};
const policy={status:'disabled',reason:'Provider checking is disabled.',checked_at:'',provider:'',project_id:'',release:null};
const gen=Date.now()-300000,artifact=(platform)=>({filename:'FixturePlugin.jar',name:platform==='velocity'?'fixtureplugin':'FixturePlugin',version:'1.0.0',format:platform==='velocity'?'velocity':'bukkit',disk_state:'installed',bytes:12000,modified_at:iso(gen-1000),sha256:'a'.repeat(64),provenance:'local-unverified',metadata_status:'read',reason:'',dependencies:[],policy});
const recoverItem=()=>{const b=fx('api_v6_backups').items[0];return {...b,timestamp:iso(Date.now()-86400000),verified_at:iso(Date.now()-86400000),observed_size:b.size,metadata_state:'registered',archive_state:'present',destination_state:'present',restore_state:'offline_required',reason:'Offline instance required.',provenance:'registered_world_snapshot',creation_reason:'unknown',protection:'unknown'}};
const expectedFixtureErrors=[];const requests=[],writes=[],foreign=[],errors=[],consoleErrors=[],unhandled=[],results=[],timers=new Set(),wsEvents=[];
let rejectLogin=false,expire=false,googleAvailable=false,localAvailable=true,linkAvailable=true;let routeName='startup',signedIn=true,authCycle=true,ownerEpoch=1,largeDirectory=false;const authEvents=[];
// Atlas-only synthetic conditions; normal V10.5 all-route mode unchanged.
let atlasDelay=0,atlasHold=false,atlasEmpty=false,atlasError=false,atlasDeniedCount=0;
let commandAllowed=false,phase2Pilot=false,phase2Conflict=false;const fixtureCommands=[];
(async()=>{
 await new Promise(ok=>srv.listen(0,'127.0.0.1',ok));const origin='http://127.0.0.1:'+srv.address().port;
 const browser=await chromium.launch({headless:true,executablePath:process.env.QA_CHROMIUM||undefined,args:['--disable-background-networking','--disable-features=Translate']});
 try{
 const ctx=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'reduce',locale:'en-US',hasTouch:true});
 await ctx.addInitScript(()=>{window.__qaCSP=[];document.addEventListener('securitypolicyviolation',e=>window.__qaCSP.push({directive:e.violatedDirective,blocked:e.blockedURI}));});
 const page=await ctx.newPage();page.on('pageerror',e=>errors.push(String(e)));page.on('console',m=>{if(m.type()==='error'){let p='';try{p=new URL(m.location().url).pathname}catch{};const expected=/Failed to load resource.*401/i.test(m.text())&&(p==='/api/auth/me'||p==='/api/auth/login'||p==='/api/instances');(expected?expectedFixtureErrors:consoleErrors).push({route:routeName,path:p,text:m.text()})}});
 await page.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url());if(u.origin!==origin){foreign.push(u.origin+u.pathname);return route.abort()}
  if(!u.pathname.startsWith('/api/'))return route.continue();
  requests.push({route:routeName,method:req.method(),path:u.pathname,query:u.search,t:Date.now()});
  if(req.method()==='POST'&&u.pathname==='/api/auth/logout'&&authCycle){signedIn=false;authEvents.push('logout');return route.fulfill({json:null});}
  if(req.method()==='POST'&&u.pathname==='/api/auth/login'&&authCycle){const expected=fx('api_auth_login_request');if(rejectLogin){assert.deepEqual(req.postDataJSON(),{...expected,password:'fixture-only-wrong',totp:'654321'});authEvents.push('rejected-login');return route.fulfill({status:401,body:'{}',contentType:'application/json'});}assert.deepEqual(req.postDataJSON(),expected);signedIn=true;expire=false;ownerEpoch++;authEvents.push('login');return route.fulfill({json:fx('api_auth_me')});}
  if(phase2Fixture&&commandAllowed&&req.method()==='POST'&&u.pathname==='/api/instances/towny/command'){const body=req.postDataJSON();assert.deepEqual(body,{command:'list'});fixtureCommands.push({path:u.pathname,body});return route.fulfill({json:null});}
  if(req.method()!=='GET'&&u.pathname!=='/api/auth/activity'){writes.push(u.pathname);return route.abort()}
  let data=null;
  const id=u.pathname.match(/^\/api\/instances\/([^/]+)\//)?.[1],suffix=id?u.pathname.slice(('/api/instances/'+id).length):'';
  const software=profile.find(x=>x[0]===id)?.[2],paper=software==='paper';
  if(u.pathname==='/api/auth/me'){if(!signedIn)return route.fulfill({status:401,body:'{}',contentType:'application/json'});data=fx('api_auth_me');}
  else if(u.pathname==='/api/auth/sessions')data=fx('api_sessions');
  else if(u.pathname==='/api/auth/options')data={google:googleAvailable,local:localAvailable,local_email:false,google_link:linkAvailable};
  else if(u.pathname==='/api/instance-profiles')data=fx('api_instance_profiles');
  else if(u.pathname==='/api/auth/avatar'||u.pathname.startsWith('/api/chat/avatar/'))return route.fulfill({status:200,contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" width="32" height="32" shape-rendering="crispEdges"><path fill="#28404e" d="M0 0h8v8H0z"/><path fill="#d7a576" d="M1 2h6v5H1z"/><path fill="#633f28" d="M1 1h6v2H1z"/><path fill="#5c7498" d="M2 4h1v1H2zM5 4h1v1H5z"/><path fill="#6a4b30" d="M3 6h2v1H3z"/></svg>'});
  else if(u.pathname==='/api/instances'){if(expire){signedIn=false;return route.fulfill({status:401,body:'{}',contentType:'application/json'});}if(atlasDelay)await new Promise(resolve=>setTimeout(resolve,atlasDelay));if(atlasError){atlasDeniedCount++;return route.fulfill({status:503,body:'{}',contentType:'application/json'});}data={instances:atlasEmpty?[]:phase2Pilot&&!phase2Conflict?instances().filter(s=>s.id!=='tonimbedrock'):instances()};}
  else if(u.pathname==='/api/vps/instances/runtime'){const f=fx('api_instance_runtime');data={instances:profile.map(([id,,kind])=>kind==='velocity'?{...f.instances[0],instance_id:id,proxy_status:{...f.instances[0].proxy_status,sampled_at:stamp(),...(atlasFixture?{online:3}:{})}}:kind==='bds'?{...f.instances[2],instance_id:id,bedrock_status:atlasFixture?null:{...f.instances[2].bedrock_status,sampled_at:stamp()}}:{...f.instances[1],instance_id:id,java_version:'25.0.1'})}}
  else if(u.pathname==='/api/vps/instances/storage')data={instances:profile.map(([instance_id,,kind])=>({instance_id,sampled_at:stamp(),size_bytes:6*2**30,filesystem_available_bytes:120*2**30,worlds:kind==='velocity'?[]:[{name:'world',size_bytes:2*2**30}]}))};
  else if(u.pathname==='/api/vps/instances/cpu-footprint')data={sampled_at:stamp(),window_seconds:8,host_percent:24.6,instances:profile.map(([instance_id],i)=>({instance_id,cpu_percent:i+1})),untracked_percent:9.6,complete:true};
  else if(u.pathname==='/api/vps/telemetry/latest')data=frame();
  else if(u.pathname==='/api/vps/telemetry/history'){
   const range=u.searchParams.get('range')||'1h',[n,step]=({'15m':[15,60],'1h':[60,60],'6h':[360,60],'24h':[96,900],'7d':[168,3600]})[range];
   const end=Math.floor(Date.now()/(step*1000))*step*1000;data={range,bucket_seconds:step,points:Array.from({length:n},(_,i)=>({timestamp:iso(end-(n-i)*step*1000),cpu_avg_percent:15+i%5,cpu_min_percent:8,cpu_max_percent:24,ram_used_avg_bytes:6*2**30,ram_used_max_bytes:7*2**30,net_rx_avg_bps:4500,net_tx_avg_bps:6000})),markers:[]};
  }else if(u.pathname==='/api/vps/tasks/latest')data={...fx('api_vps_tasks_latest'),sampled_at:stamp(),stale_age_ms:10,stale:false};
  else if(u.pathname==='/api/vps/tasks/history'){const f=fx('api_vps_tasks_history');data={...f,task_id:u.searchParams.get('task_id'),points:f.points.map((p,i)=>({...p,observed_at:iso(Date.now()-(f.points.length-i)*3000)}))}}
  else if(u.pathname==='/api/audit'){
   const a=fx('api_audit_event'),events=[
    {...a,id:701,operation_id:301,timestamp:iso(Date.now()-120000),instance_id:'towny',action:'instance.restart',summary:'Fixture restart requested',outcome:'requested'},
    {...a,id:702,operation_id:301,timestamp:iso(Date.now()-118000),instance_id:'towny',action:'instance.restart',summary:'Fixture restart accepted',outcome:'success'},
    {...a,id:703,operation_id:undefined,timestamp:iso(Date.now()-140000),instance_id:'smp',action:'instance.start',summary:'Fixture startup failure',outcome:'failure'},
    {...a,id:704,operation_id:undefined,timestamp:iso(Date.now()-150000),instance_id:'lobby',action:'instance.stop',summary:'Fixture Lobby stopped',outcome:'success'},
   ];data={more:false,items:events};
  }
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
const bounded=async(fn,timeout=12000)=>{const end=Date.now()+timeout;while(Date.now()<end){if(await fn())return;await page.waitForTimeout(180)}throw Error('Timed out waiting for expected evidence')};
const capture=async(name,clean=false)=>{if(clean){await page.evaluate(()=>document.activeElement?.blur?.());await page.mouse.move(2,2);}await page.waitForTimeout(120);await page.screenshot({path:path.join(evidence,name+'.png'),animations:'disabled'});};
const profileTrigger=page.getByRole('button',{name:/Profile and settings,/}),profileDlg=page.getByRole('dialog',{name:'Profile',exact:true}),settings=page.getByRole('dialog',{name:'Settings',exact:true}),searchTrigger=page.getByRole('button',{name:'Search',exact:true}),search=page.getByRole('combobox',{name:'Search destinations',exact:true}),bell=page.getByRole('button',{name:/Notifications, \d+ unread/}),drawer=page.getByRole('dialog',{name:'Notifications',exact:true});
const focused=locator=>locator.evaluate(e=>e===document.activeElement);
const opening=async()=>{await profileTrigger.click();await profileDlg.waitFor();await profileDlg.getByRole('button',{name:'Settings',exact:true}).click();await settings.waitFor();};
const radio=(group,label)=>settings.getByRole('radiogroup',{name:group,exact:true}).getByRole('radio',{name:label,exact:true});
const choose=async(group,label)=>{await radio(group,label).click();assert.equal(await radio(group,label).getAttribute('aria-checked'),'true');};
const closeSetting=async()=>{await page.keyboard.press('Escape');await bounded(()=>focused(profileTrigger));};
const pref=async(group,label)=>{await opening();await choose(group,label);await closeSetting();};
const within=async(locator,label,dockSafe=false)=>{const rect=await locator.evaluate(e=>{const r=e.getBoundingClientRect();const n=document.querySelector('nav[aria-label="Workspace"]');return {x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:innerWidth,height:innerHeight,dockTop:n&&innerWidth<=768?n.getBoundingClientRect().top:null};});assert.ok(rect.x>=-1&&rect.y>=-1&&rect.right<=rect.width+1&&rect.bottom<=rect.height+1,label+' '+JSON.stringify(rect));if(dockSafe&&rect.dockTop!==null)assert.ok(rect.bottom<=rect.dockTop+1,label+' dock '+JSON.stringify(rect));return rect;};
const pick=async(scope,prefix,label)=>{await scope.getByRole('button',{name:new RegExp('^'+prefix+',')}).click();await page.getByRole('menuitemradio',{name:label,exact:true}).click();};
await go('#overview','Overview');await opening();
await choose('Theme','Light');await choose('Navigation','Sidebar');await choose('Refresh','5s');await choose('Motion','Reduced');await choose('Chart curve','Linear');await choose('Density','Compact');
const defaultsButton=settings.getByRole('button',{name:'Reset defaults',exact:true});
const scheme=settings.locator('[data-scheme-editor] summary');await scheme.click();const accent=settings.getByRole('textbox',{name:/Accent hex/i});await accent.fill('#bad');assert.equal(await settings.getByRole('button',{name:'Apply custom accent hex',exact:true}).isDisabled(),true);await accent.fill('#5a77d9');await settings.getByRole('button',{name:'Apply custom accent hex',exact:true}).click();assert.equal((await accent.inputValue()).toLowerCase(),'#5a77d9');
const graph=settings.getByRole('textbox',{name:'CPU graph hex',exact:true});await graph.fill('#9875bd');await settings.getByRole('button',{name:'Apply cpu graph hex',exact:true}).click();assert.equal((await graph.inputValue()).toLowerCase(),'#9875bd');await settings.getByRole('switch',{name:'Dynamic graph warnings',exact:true}).click();assert.equal(await settings.getByRole('switch',{name:'Dynamic graph warnings',exact:true}).getAttribute('aria-checked'),'false');assert.ok((await settings.getByText(/Disk Used remains/).innerText()).includes("aren't editable"));await capture('settings-color-editor');
await settings.getByRole('button',{name:'Reset graph',exact:true}).click();assert.equal(await settings.getByRole('button',{name:'Reset graph',exact:true}).isDisabled(),true);await settings.getByRole('button',{name:'Reset color scheme',exact:true}).click();await defaultsButton.click();assert.equal(await radio('Theme','Dark').getAttribute('aria-checked'),'true');assert.equal(await radio('Navigation','Top bar').getAttribute('aria-checked'),'true');assert.equal(await radio('Refresh','2s').getAttribute('aria-checked'),'true');await closeSetting();note('Grouped local preferences, validation/custom accent+graph, dynamic warnings and default reset','No API writes');
const measuredContrast=[];
const contrasting=async(theme)=>{const pairs=await page.evaluate(()=>{const s=getComputedStyle(document.documentElement);return ['--text-primary','--text-secondary','--text-tertiary'].map(ink=>({ink:s.getPropertyValue(ink).trim(),bg:s.getPropertyValue('--bg-surface').trim()}))});const lum=x=>x.slice(1).match(/../g).map(v=>parseInt(v,16)/255).map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);for(const pair of pairs){if(/^#[a-f0-9]{6}$/i.test(pair.ink)&&/^#[a-f0-9]{6}$/i.test(pair.bg)){const a=lum(pair.ink),b=lum(pair.bg);measuredContrast.push({theme,...pair,ratio:(Math.max(a,b)+.05)/(Math.min(a,b)+.05)});}}};
for(const theme of ['Dark','Light']){await pref('Theme',theme);await contrasting(theme);for(const [w,h]of sizes){await page.setViewportSize({width:w,height:h});await go('#overview','Overview');await fit(w,h,theme+' shell');await searchTrigger.focus();await page.keyboard.press('Enter');await search.waitFor();assert.ok(await focused(search));const searchRect=await within(page.locator('.suggestions'),'Search',true);await capture('search-'+theme+'-'+w);await page.keyboard.press('Escape');await bounded(()=>focused(searchTrigger));
await bell.focus();await page.keyboard.press('Enter');await drawer.waitFor();const drawerRect=await within(drawer,'Notifications');await capture('notifications-'+theme+'-'+w);await page.keyboard.press('Escape');await bounded(()=>focused(bell));
await profileTrigger.focus();await page.keyboard.press('Enter');await profileDlg.waitFor();const profileRect=await within(profileDlg,'Profile',true);await profileDlg.getByRole('button',{name:'Settings',exact:true}).click();await settings.waitFor();const settingsRect=await within(settings,'Settings',true);await capture('settings-'+theme+'-'+w);await closeSetting();note('Anchored overlay viewport and restore focus '+theme+' '+w,{searchRect,drawerRect,profileRect,settingsRect});}}
await pref('Theme','Dark');await page.setViewportSize({width:1440,height:900});
await searchTrigger.focus();await page.keyboard.press('Enter');await search.fill('metrics');await page.keyboard.press('Enter');await page.getByRole('heading',{name:'Metrics',exact:true}).waitFor();await searchTrigger.focus();await page.keyboard.press('Enter');await search.fill('Restart Towny');await page.getByRole('option').filter({hasText:/Restart.*Towny/i}).first().waitFor();await page.keyboard.press('Enter');const restart=page.getByRole('dialog',{name:'Restart Towny?',exact:true});await restart.waitFor();await capture('command-confirmation');await restart.getByRole('button',{name:'Cancel',exact:true}).click();await restart.waitFor({state:'hidden'});note('Command palette navigation and existing restart confirmation canceled without API writes','Metrics and Towny restart');
await go('#overview','Overview');await bell.click();await drawer.waitFor();const filter=drawer.getByRole('searchbox',{name:'Search events'});await filter.fill('Fixture restart');await drawer.getByText('Request accepted; final runtime state is reported separately.',{exact:true}).first().waitFor();assert.equal(await drawer.getByText('Fixture restart requested',{exact:true}).count(),0);await drawer.getByRole('radio',{name:'Event history',exact:true}).click();await drawer.getByText('Fixture restart requested',{exact:true}).waitFor();await drawer.getByText('Request accepted; final runtime state is reported separately.',{exact:true}).first().waitFor();await filter.fill('');await drawer.getByRole('radio',{name:/Inbox/}).click();await pick(drawer,'Notification sort','Oldest first');await drawer.getByRole('button',{name:'Notification sort, Oldest first',exact:true}).waitFor();await pick(drawer,'Notification sort','Newest first');const inboxFeed=drawer.getByRole('region',{name:'Notification inbox',exact:true}),unreadToggle=drawer.getByRole('button',{name:'Unread only',exact:true});await unreadToggle.click();assert.equal(await unreadToggle.getAttribute('aria-pressed'),'true');const unreadBefore=await inboxFeed.getByRole('button',{name:/^Mark read/}).count();assert.ok(unreadBefore>1);await inboxFeed.getByRole('button',{name:/^Mark read/}).first().focus();await page.keyboard.press('Enter');await bounded(()=>focused(inboxFeed));assert.equal(await inboxFeed.getByRole('button',{name:/^Mark read/}).count(),unreadBefore-1);const markAll=drawer.getByRole('button',{name:'Mark all read',exact:true});await markAll.focus();await page.keyboard.press('Enter');await bounded(()=>focused(inboxFeed));await bounded(async()=>(await bell.getAttribute('aria-label')).includes('0 unread'));await unreadToggle.click();const clearOne=inboxFeed.getByRole('button',{name:/^Clear notification/}).first();await clearOne.focus();await page.keyboard.press('Enter');await bounded(()=>focused(inboxFeed));const undoClear=drawer.getByRole('button',{name:'Undo',exact:true});await undoClear.focus();await page.keyboard.press('Enter');await bounded(()=>focused(inboxFeed));assert.equal(await inboxFeed.getByRole('button',{name:/^Clear notification/}).count(),unreadBefore);const clearRead=drawer.getByRole('button',{name:'Clear read',exact:true});await clearRead.focus();await page.keyboard.press('Enter');await drawer.getByText('No notifications',{exact:true}).waitFor();await bounded(()=>focused(inboxFeed));note('Keyboard focus survives local inbox row and bulk action removal, Undo','Named inbox evidence region');await drawer.getByRole('radio',{name:'Event history',exact:true}).click();await drawer.getByText('Fixture restart requested',{exact:true}).waitFor();assert.ok((await drawer.innerText()).includes('Request accepted; final runtime state is reported separately.'));await capture('notification-audit-preserved');await page.keyboard.press('Escape');await bounded(()=>focused(bell));note('Correlated inbox stage grouping, immutable audit history, local read/clear only','No audit deletions');
await go('#server/towny/settings','Towny','Server settings');await page.getByRole('button',{name:/Save changes/}).waitFor();await go('#server/towny/gamerules','Towny','Gamerules');await page.getByRole('button',{name:/Rule,/}).focus();await page.keyboard.press('Enter');await page.getByRole('menu').waitFor();await page.keyboard.press('Escape');await page.getByRole('menu').waitFor({state:'hidden'});note('Actual instance picker keyboard and Escape','No gamerule changes');
await go('#server/towny/files','Towny','File Studio');await page.getByRole('button',{name:'Open file example.txt',exact:true}).click();const editor=page.getByRole('textbox',{name:'Text editor: example.txt',exact:true});await editor.waitFor();await editor.fill('Private synthetic draft old session');await go('#chat','Chat');const composer=page.getByRole('textbox',{name:'Message',exact:true});await composer.fill('Private synthetic chat draft');await go('#preferences','Active sessions');await page.getByRole('button',{name:'Revoke session',exact:true}).click();const revoke=page.getByRole('dialog',{name:'Revoke this session?',exact:true});await revoke.waitFor();await revoke.getByRole('button',{name:'Cancel',exact:true}).click();await revoke.waitFor({state:'hidden'});note('Owner session revoke native confirmation canceled','No auth/provider mutation');
linkAvailable=true;await go('#overview','Overview');await go('#preferences','Active sessions');await page.getByRole('heading',{name:'Google sign-in',exact:true}).waitFor();const googleLink=page.locator('form[action="/api/auth/google/link"]');await googleLink.waitFor();assert.equal(await googleLink.locator('input[name=password]').getAttribute('type'),'password');assert.equal(await googleLink.locator('input[name=totp]').getAttribute('autocomplete'),'one-time-code');await capture('owner-google-step-up');note('Google link requires local password/TOTP step-up; no form submit or Google navigation','Same-origin form inspection only');
expire=true;routeName='session-expiry';await page.evaluate(()=>location.hash='#overview');await page.getByRole('heading',{name:'Sign in to TonimPanel',exact:true}).waitFor({timeout:20000});const loginForm=page.locator('form').filter({has:page.locator('input[name=totp]')});await loginForm.waitFor();assert.equal(await page.getByRole('link',{name:'Sign in with Google',exact:true}).count(),0);assert.equal(await page.locator('input[name=password]').getAttribute('type'),'password');assert.equal(await page.locator('input[name=totp]').getAttribute('autocomplete'),'one-time-code');await capture('native-login-only',true);note('Expired owner session returns native fallback sign-in without Google','Synthetic 401 only');
const login=fx('api_auth_login_request');rejectLogin=true;await page.locator('input[name=username]').fill(login.username);await page.locator('input[name=password]').fill('fixture-only-wrong');await page.locator('input[name=totp]').fill('654321');await page.getByRole('button',{name:'Sign in',exact:true}).click();await page.getByRole('alert').filter({hasText:'Sign-in failed'}).waitFor();assert.equal(await page.locator('input[name=password]').inputValue(),'');assert.equal(await page.locator('input[name=totp]').inputValue(),'');await capture('native-auth-rejected',true);
for(const [w,h] of sizes){await page.setViewportSize({width:w,height:h});await fit(w,h,'signed-out native login');await within(loginForm,'Native sign-in form');await capture('signed-out-'+w,true);}
await page.setViewportSize({width:1440,height:900});rejectLogin=false;await page.locator('input[name=username]').fill(login.username);await page.locator('input[name=password]').fill(login.password);await page.locator('input[name=totp]').fill(login.totp);await page.getByRole('button',{name:'Sign in',exact:true}).click();await page.getByRole('heading',{name:'Overview',exact:true}).waitFor();assert.deepEqual(authEvents,['rejected-login','login']);
await go('#chat','Chat');assert.equal(await composer.inputValue(),'');await go('#server/towny/files','Towny','File Studio');await page.getByRole('button',{name:'Open file example.txt',exact:true}).click();await editor.waitFor();assert.equal(await editor.inputValue(),'New session file');note('Mock rejected native credentials clear password/TOTP; exact relogin resets private Chat/File drafts and cache','Only 2 intercepted fixture auth POSTs');
await page.setViewportSize({width:390,height:844});await go('#chat','Chat');await composer.focus();await page.waitForTimeout(220);const mobile=await composer.evaluate(e=>{const p=e.closest('.chat-send').getBoundingClientRect(),d=document.querySelector('nav[aria-label="Workspace"]').getBoundingClientRect();return {pillBottom:p.bottom,dockTop:d.top,clearance:d.top-p.bottom}});assert.ok(mobile.clearance>=0,JSON.stringify(mobile));note('Keyboard mobile composer clearance',mobile);
await page.setViewportSize({width:1440,height:900});await go('#overview','Overview');await profileTrigger.click();await profileDlg.getByRole('button',{name:'Sign out',exact:true}).click();await page.getByRole('heading',{name:'Sign in to TonimPanel',exact:true}).waitFor();assert.deepEqual(authEvents,['rejected-login','login','logout']);note('Mock explicit sign out for separate signed-out method state checks','No actual auth or provider calls');localAvailable=false;await page.reload();await page.getByText('No sign-in method is currently available.',{exact:true}).waitFor();assert.equal(await page.locator('input[name=password]').count(),0);await capture('no-signin-method',true);localAvailable=true;googleAvailable=true;await page.reload();await page.getByRole('link',{name:'Sign in with Google',exact:true}).waitFor();assert.equal(await page.getByRole('link',{name:'Sign in with Google',exact:true}).getAttribute('href'),'/api/auth/google/start');await loginForm.waitFor();await capture('native-and-google',true);
await page.goto(origin+'/?auth=google_failed#overview');await page.getByRole('alert').filter({hasText:'Google sign-in could not be completed'}).waitFor();await loginForm.waitFor();await capture('google-failure-fallback',true);note('Google options advertise only actual mock availability; existing Google failure fallback retains native','No external provider navigation');
assert.deepEqual(writes,[]);assert.deepEqual(foreign,[]);assert.deepEqual(errors,[]);assert.deepEqual(unhandled,[]);assert.deepEqual(consoleErrors,[]);assert.deepEqual(await page.evaluate(()=>window.__qaCSP),[]);fs.writeFileSync(path.join(evidence,'phase5-report.json'),JSON.stringify({checks,results,authEvents,requests:requests.length,measuredContrast,expectedFixtureErrors,writes,foreign,errors,unhandled,consoleErrors,csp:await page.evaluate(()=>window.__qaCSP),wsEvents},null,2));console.log('PASS '+checks.length+' focused checks plus '+results.length+' viewport fits');
 }catch(e){if(evidence){fs.writeFileSync(path.join(evidence,'failure.json'),JSON.stringify({routeName,authEvents,writes,foreign,errors,unhandled,consoleErrors,error:String(e)},null,2));await page.screenshot({path:path.join(evidence,'failure.png')}).catch(()=>{})}throw e}
 finally{for(const id of timers)clearInterval(id)}
 }finally{await browser.close();srv.close();}
})().catch(e=>{console.error(e);srv.close();process.exitCode=1});