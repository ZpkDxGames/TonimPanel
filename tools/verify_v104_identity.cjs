/* Synthetic read-only V10.4 exact-identity smoke against the real built app.
 * QA_PLAYWRIGHT and QA_CHROMIUM point to a locally installed test browser.
 * No real player, account, endpoint or external provider is contacted. */
const {chromium}=require(process.env.QA_PLAYWRIGHT||'playwright-core');
const fs=require('node:fs'),http=require('node:http'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),dist=process.env.QA_DIST||path.join(root,'apps/daemon/internal/webui/dist');
const fx=k=>JSON.parse(fs.readFileSync(path.join(root,'contracts/fixtures',k+'.json'),'utf8'));
const iso=ms=>new Date(ms).toISOString(),frame=()=>({...fx('ws_vps_telemetry'),timestamp:iso(Date.now())});
const evidence=process.env.QA_ARTIFACTS;if(evidence)fs.mkdirSync(evidence,{recursive:true});
const srv=http.createServer((req,res)=>{try{const u=new URL(req.url,'http://localhost'),asset=path.resolve(dist,'.'+(u.pathname==='/'?'/index.html':u.pathname));if(!asset.startsWith(path.resolve(dist)+path.sep))throw Error();res.writeHead(200,{'Content-Type':({'.html':'text/html','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.svg':'image/svg+xml'})[path.extname(asset)]||'application/octet-stream'});res.end(fs.readFileSync(asset));}catch{res.writeHead(404).end();}});
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const player=(n,name)=>({id:uuid(n),name});
const a=player(1,'SharedName'),b=player(2,'sharedname'),operator=player(3,'FixtureOperator'),other=player(4,'Other');
const fixtureRoutes={'/api/auth/me':'api_auth_me','/api/vps/instances/runtime':'api_instance_runtime','/api/vps/instances/storage':'api_instance_storage','/api/vps/instances/cpu-footprint':'api_cpu_footprint'};
(async()=>{
 await new Promise(ok=>srv.listen(0,'127.0.0.1',ok));const origin='http://127.0.0.1:'+srv.address().port;
 const browser=await chromium.launch({headless:true,executablePath:process.env.QA_CHROMIUM||undefined,args:['--disable-background-networking']});
 try{
 const context=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'reduce',locale:'en-US'}),page=await context.newPage();
 const errors=[],writes=[],foreign=[],timers=new Set();let stale=false,duplicate=false,wrong=false,multiple=false;
 page.on('pageerror',err=>errors.push(String(err)));
 await page.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url());if(u.origin!==origin){foreign.push(u.origin);return route.abort();}
  if(!u.pathname.startsWith('/api/'))return route.continue();
  if(req.method()!=='GET'&&u.pathname!=='/api/auth/activity'){writes.push(u.pathname);return route.abort();}
  let data=null;
  if(fixtureRoutes[u.pathname])data=fx(fixtureRoutes[u.pathname]);
  else if(u.pathname==='/api/vps/telemetry/latest')data=frame();
  else if(u.pathname==='/api/instances'){
   data={instances:[['towny','Towny','paper'],['smp','SMP','paper'],['velocity','Velocity','velocity']].map(([id,name,software],i)=>{const s=fx('api_instance_summary');return {...s,id,name,software,version:'26.4.1',pid:1000+i,capabilities:{...s.capabilities,deep_metrics_adapter:software==='paper'}}})};
  }else if(/^\/api\/instances\/(towny|smp)\/players$/.test(u.pathname)){
   const towny=u.pathname.includes('/towny/');const online=towny?[a,operator,...(duplicate?[a]:[])]:[b,other,...(multiple?[a]:[])];
   data={connected:true,online,allowlist:online,operators:towny?[operator]:[],bans:[],history:[]};
  }else if(/^\/api\/instances\/(towny|smp)\/runtime-details$/.test(u.pathname)){
   const towny=u.pathname.includes('/towny/'),d=fx('api_instance_runtime_details');
   data={...d,sampled_at:iso(Date.now()-(stale?30000:0)),players:(towny?[{...d.players[0],uuid:wrong?b.id:a.id,ping_ms:42},{...d.players[0],uuid:operator.id,ping_ms:18}]:[{...d.players[0],uuid:b.id,ping_ms:65}])};
  }else if(u.pathname==='/api/access/capabilities')data={whitelist_instance_id:'velocity',permissions_instance_id:'towny'};
  else if(u.pathname==='/api/access/whitelist')data={available:true,instance_id:'velocity',revision:'1'.repeat(64),reason:null,players:[{name:operator.name,protected:true},{name:a.name,protected:false},{name:other.name,protected:false}]};
  else if(u.pathname==='/api/access/permissions'){
   assert.equal(u.searchParams.get('uuid'),operator.id);
   data={instance_id:'towny',uuid:operator.id,name:operator.name,status:'protected',message:'Protected fixture account.',revision:'1'.repeat(64),role:null,roles:[{id:'visitor',label:'Visitor',group:'visitor'},{id:'friend',label:'Friend',group:'friend'},{id:'bestfriend',label:'BestFriend',group:'bestfriend'}],nodes:[]};
  }else if(u.pathname.startsWith('/api/chat/avatar/'))return route.fulfill({status:404,body:''});
  else if(u.pathname==='/api/audit')data={more:false,items:[]};
  else if(u.pathname==='/api/vps/telemetry/history'){
   const range=u.searchParams.get('range'),[n,step]=({'15m':[15,60],'1h':[60,60],'6h':[360,60],'24h':[96,900],'7d':[168,3600]})[range];
   const end=Math.floor(Date.now()/(step*1000))*step*1000;data={range,bucket_seconds:step,points:Array.from({length:n},(_,i)=>({timestamp:iso(end-(n-i)*step*1000),cpu_avg_percent:12,cpu_min_percent:8,cpu_max_percent:20,ram_used_avg_bytes:3*2**30,ram_used_max_bytes:4*2**30,net_rx_avg_bps:1000,net_tx_avg_bps:500})),markers:[]};
  }else if(!['/api/auth/activity','/api/bedrock/status'].includes(u.pathname))return route.fulfill({status:404,body:'{}',contentType:'application/json'});
  return route.fulfill({json:data});
 });
 await page.routeWebSocket('**/ws/telemetry',ws=>{const send=()=>ws.send(JSON.stringify(frame()));send();const id=setInterval(send,1000);timers.add(id);ws.onClose(()=>{clearInterval(id);timers.delete(id)});});
 const inspect=p=>page.getByRole('button',{name:'Inspect '+p.name+' ('+p.id+')',exact:true});
 const shot=async n=>{if(evidence){await page.waitForTimeout(120);await page.screenshot({path:path.join(evidence,n+'.png'),animations:'disabled'})}};
 try{
  await page.goto(origin+'/#players');
  await inspect(a).click();let pane=page.getByRole('complementary',{name:'Player inspector'});if(process.env.QA_BASELINE==='1'){await pane.getByText(a.id,{exact:true}).waitFor();assert.equal(await pane.getByText('42 ms',{exact:true}).count(),0);await shot('identity-before-1440');await page.setViewportSize({width:390,height:844});await inspect(a).click();pane=page.getByRole('dialog',{name:'Player inspector'});await pane.getByText(a.id,{exact:true}).waitFor();await shot('identity-before-390');console.log('PASS preceding collision detail baseline');return;}
  await pane.getByText('42 ms',{exact:true}).waitFor();
  assert.equal(await pane.getByText('Identity match',{exact:true}).count(),1);
  const identity=pane.getByRole('region',{name:'Identity evidence'});
  await identity.getByText(a.id,{exact:true}).waitFor();
  await identity.getByText(b.id,{exact:true}).waitFor();
  assert.equal(await identity.getByText('Separate UUID',{exact:true}).count(),1);
  assert.equal(await pane.getByRole('button',{name:/View nickname access/}).isDisabled(),true);
  assert.equal(await pane.getByRole('button',{name:/View Towny permissions/}).isDisabled(),true);
  await identity.locator('.identity-evidence-heading').scrollIntoViewIfNeeded();await shot('identity-desktop');await identity.locator('.identity-evidence-card').last().scrollIntoViewIfNeeded();await shot('identity-desktop-sources');
  await inspect(b).click();await pane.getByText('65 ms',{exact:true}).waitFor();
  await inspect(a).click();await pane.getByText('42 ms',{exact:true}).waitFor();
  for(const [width,height]of [[1920,1080],[1024,768],[390,844]]){
   await page.setViewportSize({width,height});await page.waitForTimeout(200);await inspect(a).click();
   // Atlas 4 presents one inline inspector at narrow widths instead of a modal.
   pane=page.getByRole('complementary',{name:'Player inspector'});
   await pane.getByText('42 ms',{exact:true}).waitFor();
   await pane.getByRole('region',{name:'Identity evidence'}).locator('.identity-evidence-heading').scrollIntoViewIfNeeded();
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>document.documentElement.clientWidth+1),false);
   await shot('identity-'+width);if(width===390){await pane.locator('.identity-evidence-card').last().scrollIntoViewIfNeeded();await shot('identity-390-sources');}
   if(width<1440){await page.getByRole('button',{name:'Back to players',exact:true}).click();await inspect(a).waitFor();await page.waitForFunction(id=>document.activeElement?.getAttribute('aria-label')?.includes(id),a.id);}
  }
  await page.setViewportSize({width:1440,height:900});await inspect(a).click();pane=page.getByRole('complementary',{name:'Player inspector'});
  stale=true;await pane.getByText('Not verified',{exact:true}).first().waitFor({timeout:12000});
  assert.equal(await pane.getByText('42 ms',{exact:true}).count(),0);
  stale=false;wrong=true;await page.waitForTimeout(5500);assert.equal(await pane.getByText('42 ms',{exact:true}).count(),0);
  wrong=false;await pane.getByText('42 ms',{exact:true}).waitFor({timeout:12000});
  duplicate=true;await page.getByRole('button',{name:'Refresh',exact:true}).click();await pane.getByText(/Overlapping or duplicate UUID/).waitFor();assert.equal(await pane.getByText('42 ms',{exact:true}).count(),0);
  duplicate=false;multiple=true;await page.getByRole('button',{name:'Refresh',exact:true}).click();await page.getByRole('button',{name:'Inspect '+a.name+' ('+a.id+')'}).waitFor();await pane.getByText(/Overlapping or duplicate UUID/).waitFor();
  multiple=false;await page.getByRole('button',{name:'Refresh',exact:true}).click();await pane.getByText('42 ms',{exact:true}).waitFor({timeout:12000});
  await page.getByRole('button',{name:'Network whitelist',exact:true}).click();
  let dlg=page.getByRole('dialog',{name:'Network whitelist',exact:true});await dlg.getByText(a.name,{exact:true}).waitFor();
  assert.equal(await dlg.getByText('Identity locked',{exact:true}).count(),1);
  assert.equal(await dlg.getByRole('button',{name:'Remove network access for '+a.name}).count(),0);
  await dlg.getByRole('textbox',{name:'Allow a nickname'}).fill(a.name.toUpperCase());
  assert.equal(await dlg.getByRole('button',{name:'Add player',exact:true}).isDisabled(),true);
  await dlg.getByRole('button',{name:'Close'}).click();
  await inspect(operator).click();await pane.getByText('18 ms',{exact:true}).waitFor();
  await pane.getByRole('button',{name:/View Towny permissions/}).click();
  dlg=page.getByRole('dialog',{name:/Towny.*LuckPerms/});await dlg.getByText('Protected fixture account.',{exact:true}).waitFor();
  assert.equal(await dlg.getByRole('button',{name:'Review rank change'}).count(),0);
  await dlg.getByRole('button',{name:'Close'}).click();
  assert.deepEqual(errors,[]);assert.deepEqual(writes,[]);assert.deepEqual(foreign,[]);
  console.log('PASS exact collision details and separate UUID sources; distinct current samples, stale/mismatch, duplicate/multi-backend guard, protected and ambiguous provider controls, 4 responsive widths, no management writes or external requests.');
 }finally{for(const id of timers)clearInterval(id);}
 }finally{await browser.close();srv.close();}
})().catch(e=>{console.error(e);srv.close();process.exitCode=1});
