// The SDK prepends the exact content digests of this release. A failed
// installation never replaces the active worker or its cache.
const scope=self.registration.scope
const prefix="jalium:"+encodeURIComponent(scope)+":"
const current=prefix+revision
const urls=new Map(Object.entries(integrity).map(([name,hash])=>[new URL(name,scope).href,hash]))

self.addEventListener("install",event=>event.waitUntil((async()=>{
  const cache=await caches.open(current)
  try {
    for (const [url,expected] of urls) {
      const response=await fetch(url,{cache:"no-store",redirect:"error"})
      if (!response.ok) throw new Error("无法缓存 "+url)
      const digest=await crypto.subtle.digest("SHA-256",await response.clone().arrayBuffer())
      const actual=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("")
      if (actual!==expected) throw new Error("资源版本不符 "+url)
      await cache.put(url,response)
    }
  } catch (error) {
    await caches.delete(current)
    throw error
  }
  // Let open clients finish with their current version. Once they close,
  // activation and cleanup affect only this exact registration scope.
})()))
self.addEventListener("activate",event=>event.waitUntil((async()=>{
  for (const name of await caches.keys())
    if (name.startsWith(prefix) && name!==current) await caches.delete(name)
  await self.clients.claim()
})()))
self.addEventListener("fetch",event=>{
  if (event.request.method!=="GET") return
  const url=new URL(event.request.url)
  url.search=""
  if (url.href===scope) url.pathname+="index.html"
  if (!urls.has(url.href)) return
  event.respondWith(caches.open(current).then(async cache=>
    await cache.match(url.href) || fetch(event.request)))
})
