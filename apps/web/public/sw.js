// Cache only explicitly public shell files fetched without any credentials.
const version="tonim-static-7"
self.addEventListener("activate",e=>e.waitUntil(self.clients.claim()))
self.addEventListener("fetch",e=>{
 const r=e.request,u=new URL(r.url)
 if(r.method!=="GET"||u.origin!==location.origin||u.search||r.headers.has("Authorization")||!/^\/(assets\/[\w.-]+\.(js|css|woff2)|icon-\d+\.png|theme\.js|manifest\.webmanifest)$/.test(u.pathname))return
 e.respondWith((async()=>{
  const cache=await caches.open(version)
  try{
   const response=await fetch(u.href,{credentials:"omit",redirect:"error"})
   if(response.ok&&!/private|no-store/.test(response.headers.get("cache-control")||""))await cache.put(u.href,response.clone())
   return response
  }catch{return await cache.match(u.href)||Response.error()}
 })())
})
