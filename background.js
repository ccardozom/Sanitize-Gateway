const t=(key, substitutions)=>chrome.i18n.getMessage(key, substitutions);
const KEY="managedDomains", EXCEPTIONS="temporaryTabExceptions", SEEDED="defaultDomainsV4Initialized", LEGACY_SEEDED="defaultDomainsV3Initialized";
const DEFAULTS=["https://*.chatgpt.com/*","https://*.gemini.google.com/*","https://*.grok.com/*","https://*.copilot.cloud.microsoft/*","https://*.copilot.microsoft.com/*","https://*.claude.ai/*","https://*.deepseek.com/*","https://*.perplexity.ai/*","https://*.aistudio.google.com/*","https://*.notebooklm.google.com/*","https://*.qwen.ai/*","https://*.kimi.com/*","https://*.meta.ai/*","https://*.huggingface.co/*","https://*.notion.com/*","https://*.replit.com/*","https://*.lovable.dev/*","https://*.manus.im/*","https://*.cursor.com/*","https://*.z.ai/*"];
const FILES=[chrome.i18n.getUILanguage().toLowerCase().split("-")[0]==="es"?"core/locale-es.js":"core/locale-en.js","core/engine.js","core/interceptor.js"];
const valid=p=>typeof p==="string" && /^(https:\/\/(?:\*\.)?[^/*]+|http:\/\/(?:localhost|127\.0\.0\.1))\/\*$/.test(p);
let queue=Promise.resolve();
function bounded(p,ms=2500){let timer;return Promise.race([p,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("Tab operation timed out")),ms);})]).finally(()=>clearTimeout(timer));}
function serialized(fn){const job=queue.then(fn);queue=job.catch(()=>{});return job;}
async function load(){
  const data=await chrome.storage.local.get([KEY,SEEDED,LEGACY_SEEDED]);
  if(Array.isArray(data[KEY])&&data[SEEDED])return data[KEY];
  const [rules,permissions]=await Promise.all([chrome.scripting.getRegisteredContentScripts(),chrome.permissions.getAll()]);
  // Upgrading an initialized v0.3 profile adds only the 16 new defaults.
  // Previously removed original defaults remain removed; v0.4 deletions never reseed.
  const additions=Array.isArray(data[KEY])&&data[LEGACY_SEEDED]?DEFAULTS.slice(4):DEFAULTS;
  const values=[...new Set([...(Array.isArray(data[KEY])?data[KEY]:[...rules.flatMap(r=>r.matches||[]),...(permissions.origins||[])]),...additions].filter(valid))];
  await chrome.storage.local.set({[KEY]:values,[SEEDED]:true});return values;
}
function matches(url,pattern){
  try{const u=new URL(url),[scheme,host]=pattern.split("://"),h=host.slice(0,-2),base=h.replace(/^\*\./,"");
    return u.protocol===scheme+":"&&(u.hostname===base||(h.startsWith("*.")&&u.hostname.endsWith("."+base)));
  }catch{return false;}
}
function origin(url){try{return new URL(url).origin;}catch{return null;}}
async function exceptions(){return (await chrome.storage.session.get(EXCEPTIONS))[EXCEPTIONS]||{};}
async function isPaused(tab){return Number.isInteger(tab?.id)&&!!origin(tab.url)&&(await exceptions())[tab.id]===origin(tab.url);}
async function clearException(id){const e=await exceptions();if(Object.hasOwn(e,id)){delete e[id];await chrome.storage.session.set({[EXCEPTIONS]:e});}}
async function setTabState(tab,on){
  if(on)await inject(tab.id);
  const fn=(enabled,site)=>{if(location.origin!==site)return;const s=window[Symbol.for("SanitizeGateway.v0.4.3")];if(s)s.enabled=enabled;};
  const args=[on,origin(tab.url)];
  try{await chrome.scripting.executeScript({target:{tabId:tab.id,allFrames:true},world:"MAIN",func:fn,args,injectImmediately:true});}
  catch{await chrome.scripting.executeScript({target:{tabId:tab.id},world:"MAIN",func:fn,args,injectImmediately:true});}
}
async function applyTab(tab){if(await isPaused(tab)){await setTabState(tab,false);}else await inject(tab.id);}

async function reconcile(){
  const desired=await load(),rules=await chrome.scripting.getRegisteredContentScripts(),allowed=new Map();
  for(const match of desired)allowed.set(match,await chrome.permissions.contains({origins:[match]}));
  const kept=new Set(),remove=[];
  for(const r of rules){
    const match=r.matches?.[0];
    if(r.matches?.length===1&&allowed.get(match)&&!kept.has(match)&&r.world==="MAIN"&&r.runAt==="document_start"&&r.allFrames&&r.persistAcrossSessions!==false&&r.js?.join(",")===FILES.join(","))kept.add(match);
    else remove.push(r.id);
  }
  if(remove.length)await chrome.scripting.unregisterContentScripts({ids:remove});
  const result=[];
  for(const match of desired){
    if(!allowed.get(match)){result.push({match,state:"permission"});continue;}
    try{
      if(!kept.has(match))await chrome.scripting.registerContentScripts([{id:"sg-"+crypto.randomUUID(),matches:[match],js:FILES,runAt:"document_start",world:"MAIN",allFrames:true,persistAcrossSessions:true}]);
      result.push({match,state:"active"});
    }catch{result.push({match,state:"error"});}
  }
  return result;
}
async function inject(tabId){
  // Existing documents are injected promptly; future documents use document_start.
  try {await bounded(chrome.scripting.executeScript({target:{tabId},world:"MAIN",files:FILES,injectImmediately:true}));return true;}
  catch{return false;}
}
async function activateExisting(result){
  const active=result.filter(r=>r.state==="active").map(r=>r.match);
  if(!active.length)return;
  const tabs=await chrome.tabs.query({url:active});
  await Promise.all(tabs.filter(t=>Number.isInteger(t.id)&&!t.discarded&&active.some(p=>matches(t.url,p))).map(t=>applyTab(t).catch(()=>{})));
}
async function deactivateRemoved(match,remaining){
  const tabs=await chrome.tabs.query({url:[match]});
  await Promise.allSettled(tabs.filter(t=>Number.isInteger(t.id)&&!remaining.some(p=>matches(t.url,p))).map(t=>chrome.scripting.executeScript({target:{tabId:t.id},world:"MAIN",func:()=>{const s=window[Symbol.for("SanitizeGateway.v0.4.3")];if(s)s.enabled=false;}})));
}
async function command(message){
  const domains=await load();
  if(message.action==="toggle"){
    if(typeof message.enabled!=="boolean"||!Number.isInteger(message.tabId))throw Error(t("invalidState"));
    const tab=await chrome.tabs.get(message.tabId);
    if(!domains.some(p=>matches(tab.url,p)))throw Error(t("unmanaged"));
    if(origin(tab.url)!==message.origin)throw Error(t("changed"));
    const e=await exceptions();
    if(message.enabled)delete e[tab.id];else e[tab.id]=origin(tab.url);
    await chrome.storage.session.set({[EXCEPTIONS]:e});
    try{await setTabState(tab,message.enabled);}catch(err){
      // Never show a successful pause if the page could not be contacted.
      if(!message.enabled)await clearException(tab.id);throw err;
    }
    return reconcile();
  }else if(message.action==="add"){
    if(!valid(message.match))throw Error(t("invalidDomain"));
    if(!domains.includes(message.match))await chrome.storage.local.set({[KEY]:[...domains,message.match]});
  }else if(message.action==="remove"&&domains.includes(message.match)){
    const remaining=domains.filter(x=>x!==message.match);
    await chrome.storage.local.set({[KEY]:remaining});
    await deactivateRemoved(message.match,remaining);
    // Required permissions are intentionally retained in the manifest; removing a domain
    // disables interception, not the browser-level permission.
    if(!DEFAULTS.includes(message.match)){
      const host=p=>p.replace(/^https?:\/\//,"").replace(/\/\*$/,"").replace(/^\*\./,"");
      const overlaps=(a,b)=>a.split(":")[0]===b.split(":")[0]&&(host(a)===host(b)||host(a).endsWith("."+host(b))||host(b).endsWith("."+host(a)));
      if(![...remaining,...DEFAULTS].some(x=>overlaps(x,message.match)))await chrome.permissions.remove({origins:[message.match]}).catch(()=>{});
    }
  }
  const result=await reconcile();
  if(message.action==="add"||message.action==="list")await activateExisting(result);
  return result;
}
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if(sender.id!==chrome.runtime.id||!["list","add","remove","toggle"].includes(message?.action))return;
  serialized(()=>command(message)).then(async domains=>{let tab=null;try{if(Number.isInteger(message.tabId))tab=await chrome.tabs.get(message.tabId);}catch{} const managed=!!tab&&domains.some(r=>matches(tab.url,r.match));reply({domains,enabled:!(await isPaused(tab)),managed});}).catch(e=>reply({error:e.message}));return true;
});
// A fresh navigation installs the hooks before page code can cache native APIs.
async function reloadManaged(result){
  const active=result.filter(r=>r.state==="active").map(r=>r.match);
  if(!active.length)return;
  const tabs=await chrome.tabs.query({url:active});
  await Promise.allSettled(tabs.filter(t=>Number.isInteger(t.id)&&active.some(p=>matches(t.url,p))).map(async t=>{
    try{await bounded(chrome.tabs.reload(t.id));}catch{await inject(t.id);}
  }));
}
chrome.runtime.onInstalled.addListener(details=>{
  serialized(async()=>{
    const result=await reconcile();
    if(details.reason==="install"||details.reason==="update")await reloadManaged(result);
    else await activateExisting(result);
  }).catch(e=>console.warn("Sanitize Gateway: activación inicial incompleta",e.message));
});
for(const event of [chrome.runtime.onStartup,chrome.permissions.onAdded,chrome.permissions.onRemoved]){
  event.addListener(()=>{serialized(async()=>activateExisting(await reconcile())).catch(e=>console.warn("Sanitize Gateway: no se pudo restaurar el registro",e.message));});
}
// No active-tab dependency: all normal windows and tabs with a managed origin.
chrome.tabs.onRemoved.addListener(id=>{serialized(()=>clearException(id)).catch(()=>{});});
chrome.tabs.onReplaced.addListener((added,removed)=>{serialized(()=>clearException(removed)).catch(()=>{});});
chrome.tabs.onUpdated.addListener((id,change,tab)=>{
  serialized(async()=>{
    const e=await exceptions();
    if(e[id]&&(change.url||change.status==="loading"||change.status==="complete")&&e[id]!==origin(change.url||tab.url))await clearException(id);
    if(change.status!=="complete")return;
    const desired=await load(),match=desired.find(p=>matches(tab.url,p));
    if(match&&await chrome.permissions.contains({origins:[match]}))await applyTab(tab);
  }).catch(()=>{});
});
