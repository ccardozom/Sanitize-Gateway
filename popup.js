const t=(key, substitutions)=>chrome.i18n.getMessage(key, substitutions);
document.documentElement.lang=chrome.i18n.getUILanguage();
for(const el of document.querySelectorAll("[data-i18n]"))el.textContent=t(el.dataset.i18n);
for(const el of document.querySelectorAll("[data-i18n-placeholder]"))el.placeholder=t(el.dataset.i18nPlaceholder);
for(const el of document.querySelectorAll("[data-i18n-aria]"))el.setAttribute("aria-label",t(el.dataset.i18nAria));
const $=id=>document.getElementById(id);
function bounded(p,ms=10000){let timer;return Promise.race([p,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(t("timeout"))),ms);})]).finally(()=>clearTimeout(timer));}
const status=message=>{$("status").textContent=message};
function pattern(raw,sub) {
  const value=raw.trim();
  const url=new URL(value.includes("://")?value:"https://"+value);
  if(url.username||url.password) throw Error(t("credentials"));
  const loopback=["localhost","127.0.0.1"].includes(url.hostname);
  if(url.protocol!=="https:" && !(loopback&&url.protocol==="http:")) throw Error(t("httpsOnly"));
  if(!loopback && (!url.hostname.includes(".")||url.hostname.includes("*"))) throw Error(t("invalidDomain"));
  if(sub&&loopback) throw Error(t("loopback"));
  return url.protocol+"//"+(sub?"*.":"")+url.hostname+"/*";
}
let protectionEnabled=true, managed=false;
function renderPower(on,isManaged){managed=isManaged;protectionEnabled=on;const b=$("power");b.className="power "+(on?"on":"off");b.setAttribute("aria-checked",String(on));$("power-label").textContent=on?"ON":"OFF";b.disabled=!managed;}
async function send(action,match,enabled){
  const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
  const result=await bounded(chrome.runtime.sendMessage({action,match,enabled,tabId:tab?.id,origin:tab?.url?new URL(tab.url).origin:null}));
  if(!result||result.error)throw Error(result?.error||t("contact"));
  renderPower(result.enabled!==false,result.managed);
  return result.domains;
}
async function refresh(){
  const rules=await send("list");
  $("domains").replaceChildren();
  if(!rules.length){const li=document.createElement("li");li.textContent=t("empty");$("domains").append(li);}
  for(const r of rules){
    const li=document.createElement("li"),label=document.createElement("span"),btn=document.createElement("button");
    label.textContent=r.match;
    if(r.state==="disabled"){const d=document.createElement("small");d.textContent=t("disabled");d.style.display="block";label.append(d);li.append(label);}
    else if(r.state!=="active"){
      const detail=document.createElement("small");
      detail.textContent=r.state==="permission"?t("permission"):t("registration");
      detail.style.display="block";label.append(detail);
      const retry=document.createElement("button");retry.textContent=t("retry");
      retry.onclick=async()=>{try{const granted=await chrome.permissions.request({origins:[r.match]});await refresh();await diagnostic();status(granted?t("granted"):t("pending"));}catch(e){status(e.message);}};
      li.append(label,retry);
    }else li.append(label);
    btn.textContent=t("remove");
    btn.onclick=async()=>{try{await send("remove",r.match);await refresh();await diagnostic();status(t("removed"));}catch(e){status(e.message);}};
    li.append(btn);$("domains").append(li);
  }
}
$("add").addEventListener("submit",async e=>{
  e.preventDefault();
  try{
    const match=pattern($("domain").value,$("sub").checked);
    const preset=chrome.runtime.getManifest().host_permissions.includes(match);
    const granted=preset?true:await chrome.permissions.request({origins:[match]});
    await send("add",match);
    $("domain").value="";await refresh();await diagnostic();
    status(granted?t("saved"):t("savedPending"));
  }catch(e){status(e.message);}
});
$("power").addEventListener("click",async()=>{
 const b=$("power");b.disabled=true;
 try{await send("toggle",undefined,!protectionEnabled);await refresh();await diagnostic();status(protectionEnabled?t("resumed"):t("paused"));}
 catch(e){status(e.message);b.disabled=!managed;}
});
refresh().then(diagnostic).catch(e=>{status(e.message);$("diagnostic").textContent=t("startupError");$("diagnostic").className="warn";$("power").disabled=true;$("power-label").textContent="—";});
async function diagnostic(){
 const el=$("diagnostic");
 if(!protectionEnabled){el.textContent=t("pauseWarning");el.className="warn";return;}
 try{
   const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
   const result=await bounded(chrome.scripting.executeScript({target:{tabId:tab.id},world:"MAIN",injectImmediately:true,func:()=>{const s=window[Symbol.for("SanitizeGateway.v0.4.3")];return s?{...s}:null;}}));
   const s=result[0]?.result;
   el.textContent=s?.enabled?t("loaded",[String(s.inspected),String(s.sanitized),String(s.blocked)]):t("notLoaded");
   el.className=s?.enabled?"ok":"warn";
 }catch{el.textContent=t("notCheckable");el.className="warn";}
}
