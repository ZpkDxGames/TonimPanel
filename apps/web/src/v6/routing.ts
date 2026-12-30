/** Translate saved pre-v6 entry paths without ever loading the old application. */
const rootRoutes: Readonly<Record<string,string>>={
 '/':'overview','/index.html':'overview','/overview':'overview','/dashboard':'overview',
 '/instances':'fleet','/instances/new':'create','/create':'create','/fleet':'fleet','/console':'fleet',
 '/health':'metrics','/history':'metrics','/metrics':'metrics',
 '/recovery':'recovery','/players':'players','/chat':'chat','/activity':'activity','/preferences':'preferences','/login':'overview',
};
const acceptedRoutes=new Set(['overview','fleet','players','metrics','activity','processes','services','events','chat','preferences','create','recovery']);
const detailRoutes=new Set(['overview','console','players','worlds','backups','events','files','mods','settings','gamerules']);
const validId=/^[a-z0-9][a-z0-9_-]{0,62}$/;
/** Match the actual capability-scoped tabs for both normal navigation and deep links. */
export function instanceAdminTabs(proxy:boolean,bedrock:boolean):readonly string[]{
 return proxy?['Files','Mods']:bedrock?['Settings','Files']:['Settings','Gamerules','Mods','Files'];
}
function instancePart(value:string|undefined){
 if(!value)return null;
 try{const decoded=decodeURIComponent(value);return validId.test(decoded)?decoded:null;}
 catch{return null;}
}
function hashRoute(hash:string){
 const [page,id,rawTab,...rest]=hash.slice(1).split('/');
 if(!page||rest.length)return null;
 if(id===undefined){
  if(acceptedRoutes.has(page))return page;
  if(page==='history')return 'history';
  if(page==='health')return 'metrics';
 }
 const instance=instancePart(id),tab=rawTab??'overview';
 return page==='server'&&instance&&detailRoutes.has(tab)?'server/'+instance+(tab==='overview'?'':'/'+tab):null;
}
export function routeFor(pathname:string,hash=''){
 if (hash === '#bedrock' || hash === '#bedrock/console') return hash;
 const fromHash=hash.startsWith('#')?hashRoute(hash):null;
 if(fromHash)return '#'+fromHash;
 const normalized=pathname.replace(/\/+$/,'')||'/';
 const canonical=rootRoutes[normalized];
 if(canonical)return '#'+canonical;
 const [,section,id,tab,...rest]=normalized.split('/');
 const instance=instancePart(id);
 if(instance&&!rest.length&&section==='instances'){
  const detail=tab==='dashboard'||!tab?'overview':tab;
  return '#server/'+instance+(detailRoutes.has(detail)&&detail!=='overview'?'/'+detail:'');
 }
 if(instance&&!tab&&section==='console')return '#server/'+instance+'/console';
 return '#overview';
}
export function readWorkspaceRoute(){
 const {pathname,hash,search}=window.location;
 const route=routeFor(pathname,hash);
 if(pathname!=='/'||hash!==route)history.replaceState(history.state,'','/'+search+route);
 // The history hash opens Notifications above Overview, never a host task.
 return route==='#history'?'#overview':route;
}
