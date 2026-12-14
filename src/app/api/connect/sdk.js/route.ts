export const dynamic = "force-static";

const SDK = `(function(){
  var s=document.currentScript||document.querySelector('script[data-project-id][src*="/api/connect/sdk.js"]');
  if(!s||window.Sumnexora)return;
  var base=new URL(s.src).origin+"/api/connect/v1",pid=s.getAttribute("data-project-id"),pk=s.getAttribute("data-public-key");
  function call(m,p,b){return fetch(base+p,{method:m,headers:{"content-type":"application/json","x-snx-project":pid,"x-snx-public-key":pk},body:b?JSON.stringify(b):undefined}).then(function(r){return r.json()});}
  var api={projectId:pid,
    identify:function(u){return call("POST","/client/identify",u)},
    checkAccess:function(id){return call("GET","/client/access?userId="+encodeURIComponent(id||""))},
    notifications:function(id){return call("GET","/client/notifications?userId="+encodeURIComponent(id||""))}};
  window.Sumnexora=api;
  call("POST","/ping",{url:location.origin,path:location.pathname,referrer:document.referrer}).then(function(r){api.status=r.status;window.dispatchEvent(new CustomEvent("sumnexora:ready",{detail:r}))}).catch(function(){});
})();`;

export function GET() {
  return new Response(SDK, {
    headers: { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "public, max-age=300", "Access-Control-Allow-Origin": "*" },
  });
}
