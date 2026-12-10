(() => {
  "use strict";
  const sanitize = globalThis.__SANITIZE_GATEWAY_ENGINE__;
  delete globalThis.__SANITIZE_GATEWAY_ENGINE__;
  const locale = window[Symbol.for("SanitizeGateway.locale")] || {sanitized:"Sanitized",blocked:"Sanitize Gateway: a JSON file was blocked. Check its format or size (maximum 20 MB)."};
  delete window[Symbol.for("SanitizeGateway.locale")];
  const marker = Symbol.for("SanitizeGateway.v0.4.3");
  if (!sanitize) return;
  if(window[marker]){window[marker].enabled=true;return;}
  const stats={version:"0.4.3",enabled:true,inspected:0,sanitized:0,blocked:0};
  Object.defineProperty(window,marker,{value:stats});
  const LIMIT = 20 * 1024 * 1024;
  const safeTexts = new Set();
  const clean = new WeakSet(), pending = new WeakMap(), selections = new WeakMap();
  const nativeFetch = window.fetch, NativeFile = File, NativeBlob = Blob, NativeFormData = FormData;
  const NativeRequest = Request, NativeDataTransfer = DataTransfer;
  const isJson = (x) => x instanceof NativeBlob &&
    ((x instanceof NativeFile && /\.json$/i.test(x.name)) || /^application\/(?:[\w.+-]+\+)?json(?:\s*;|$)/i.test(x.type));
  const candidate = x => x instanceof NativeFile || isJson(x);
  const hasJson = (body) => candidate(body) || (body instanceof NativeFormData && [...body.values()].some(candidate));
  const notify = () => {
    stats.blocked++;
    const msg = locale.blocked;
    console.warn(msg);
    if (!document.documentElement) return;
    let node = document.getElementById("sanitize-gateway-notice");
    if (node) return;
    node = document.createElement("div"); node.id = "sanitize-gateway-notice"; node.setAttribute("role","alert");
    node.textContent = msg;
    Object.assign(node.style,{position:"fixed",right:"16px",bottom:"16px",maxWidth:"360px",background:"#992222",color:"white",padding:"16px",zIndex:"2147483647",font:"14px Arial",borderRadius:"8px"});
    document.documentElement.append(node); setTimeout(()=>node.remove(),8000);
  };
  // A non-blocking confirmation: one second fully visible, then a soft fade.
  let toastTimer, toastRemoval, toast;
  function showSanitized() {
    try {
      if (!document.documentElement) return;
      clearTimeout(toastTimer);
      clearTimeout(toastRemoval);
      if (!toast || !toast.isConnected) {
        toast = document.createElement("div");
        toast.setAttribute("role", "status");
        toast.setAttribute("aria-live", "polite");
        toast.textContent = locale.sanitized;
        Object.assign(toast.style, {
          position:"fixed", top:"20px", left:"50%", transform:"translateX(-50%)",
          zIndex:"2147483647", background:"#166534", color:"#fff",
          border:"1px solid #22c55e", borderRadius:"9px",
          padding:"9px 18px", font:"600 13px Arial,sans-serif",
          lineHeight:"1.35", boxShadow:"0 3px 14px rgba(0,0,0,.18)",
          pointerEvents:"none", whiteSpace:"nowrap"
        });
        document.documentElement.append(toast);
      }
      const node = toast;
      node.style.transition = "none";
      node.style.opacity = "1";
      toastTimer = setTimeout(() => {
        node.style.transition = "opacity 900ms ease-out";
        node.style.opacity = "0";
        toastRemoval = setTimeout(() => {
          node.remove();
          if (toast === node) toast = null;
        }, 950);
      }, 1000);
    } catch (_) {
      // A visual notification must never prevent an otherwise valid upload.
    }
  }
  async function sanitizeFile(file) {
    if (!candidate(file) || clean.has(file)) return file;
    if (pending.has(file)) return pending.get(file);
    const work = (async () => {
      stats.inspected++;
      const explicit = isJson(file);
      if (file.size > LIMIT) { if(explicit) throw new Error("JSON size limit"); return file; }
      let source, output, alreadySanitized;
      try {
        source = new TextDecoder("utf-8",{fatal:true}).decode(await file.arrayBuffer());
        // Unnamed or incorrectly labelled JSON objects/arrays are common in uploads.
        if(!explicit && !/^[\s\uFEFF]*[\[{]/.test(source)) {clean.add(file);return file;}
        alreadySanitized = safeTexts.has(source);
        output = alreadySanitized ? source : sanitize(source).output;
      } catch(e) { if(explicit) throw e; clean.add(file);return file; }
      stats.sanitized++;
      if (output.length <= 262144) { if (safeTexts.size >= 32) safeTexts.delete(safeTexts.values().next().value); safeTexts.add(output); }
      const opts = {type:file.type || "application/json"};
      const result = file instanceof NativeFile ?
        new NativeFile([output],file.name,{...opts,lastModified:file.lastModified}) : new NativeBlob([output],opts);
      clean.add(result);
      if (!alreadySanitized) showSanitized();
      return result;
    })();
    pending.set(file,work);
    return work;
  }
  async function rewrite(body) {
    if (candidate(body)) return sanitizeFile(body);
    if (!(body instanceof NativeFormData) || !hasJson(body)) return body;
    const result = new NativeFormData();
    let changed=false;
    for (const [k,v] of body.entries()) {const replaced=await sanitizeFile(v);changed ||= replaced!==v;result.append(k,replaced);}
    return changed ? result : body;
  }
  // Keep the original File/Blob reference when an app constructs a Request first.
  // Request bodies otherwise become opaque streams and lose File metadata.
  const requestFiles=new WeakMap();
  window.Request=new Proxy(NativeRequest,{construct(target,args,newTarget){
    const req=Reflect.construct(target,args,newTarget);
    const body=args[1]?.body;
    if(candidate(body)) requestFiles.set(req,body);
    else if(args[0] instanceof NativeRequest && args[1]?.body==null && requestFiles.has(args[0])) requestFiles.set(req,requestFiles.get(args[0]));
    return req;
  }});
  const nativeClone=NativeRequest.prototype.clone;
  NativeRequest.prototype.clone=function(){
    const clone=Reflect.apply(nativeClone,this,[]);
    if(requestFiles.has(this)) requestFiles.set(clone,requestFiles.get(this));
    return clone;
  };
  // Restrict inspection to pages where the extension was explicitly registered.
  // Multipart Request objects are rebuilt only when a JSON attachment exists.
  window.fetch = async function(input, init) {
    if(!stats.enabled)return Reflect.apply(nativeFetch,this,arguments);
    let args = arguments;
    try {
      if (init && hasJson(init.body)) {
        const body = await rewrite(init.body);
        const headers = new Headers(init.headers || (input instanceof NativeRequest ? input.headers : undefined));
        if (body !== init.body) {if (body instanceof NativeFormData) headers.delete("content-type");
        args = [input,{...init,body,headers}];}
      } else if (input instanceof NativeRequest && (!init || init.body == null) && requestFiles.has(input)) {
        const original=requestFiles.get(input), body=await sanitizeFile(original);
        if(body!==original) args=[input,{...init,body}];
      } else if (input instanceof NativeRequest && (!init || init.body == null) &&
        /^multipart\/form-data/i.test(input.headers.get("content-type") || "")) {
        const body = await input.clone().formData();
        if (hasJson(body)) {
          const result=await rewrite(body);
          if(result!==body) {const headers = new Headers(init?.headers || input.headers); headers.delete("content-type");
          args = [input,{...init,body:result,headers}];}
        }
      }
    } catch (e) { notify(); throw new TypeError("Sanitize Gateway blocked JSON upload"); }
    return Reflect.apply(nativeFetch,this,args);
  };
  const proto = XMLHttpRequest.prototype, nativeOpen=proto.open, nativeSend=proto.send, nativeAbort=proto.abort;
  const states = new WeakMap();
  proto.open = function(method,url,async=true,...rest) {
    const result = Reflect.apply(nativeOpen,this,arguments);
    states.set(this,{async:async!==false, canceled:false, active:false}); return result;
  };
  proto.abort = function() { const s=states.get(this); if(s) s.canceled=true; return Reflect.apply(nativeAbort,this,arguments); };
  proto.send = function(body) {
    if(!stats.enabled)return Reflect.apply(nativeSend,this,arguments);
    const s=states.get(this);
    if(s?.active) throw new DOMException("Request already sent","InvalidStateError");
    if (!hasJson(body)) return Reflect.apply(nativeSend,this,arguments);
    if(!s || this.readyState!==1 || !s.async) {notify(); throw new DOMException("JSON upload blocked","InvalidStateError");}
    s.active=true;
    rewrite(body).then(result=>{
      if(states.get(this)===s && !s.canceled && this.readyState===1) Reflect.apply(nativeSend,this,[result]);
    }).catch(()=>{
      if(states.get(this)!==s || s.canceled) return;
      notify(); nativeAbort.call(this);
      this.dispatchEvent(new ProgressEvent("error")); this.dispatchEvent(new ProgressEvent("loadend"));
    });
  };
  // Selection interception covers native forms and apps which read file bytes first.
  // Delay trusted events until the replacement FileList is ready.
  function select(event) {
    if(!stats.enabled)return;
    const el=event.composedPath?.()[0] || event.target;
    if(!(el instanceof HTMLInputElement) || el.type!=="file" || !event.isTrusted) return;
    const files=[...el.files];
    if(!files.some(f=>candidate(f)&&!clean.has(f))) return;
    event.stopImmediatePropagation();
    if(event.type==="change" && selections.has(el)) return;
    const state={}; selections.set(el,state);
    Promise.all(files.map(sanitizeFile)).then(result=>{
      if(selections.get(el)!==state) return;
      if([...el.files].some((f,i)=>!files[i] || f.name!==files[i].name || f.size!==files[i].size || f.lastModified!==files[i].lastModified) || el.files.length!==files.length) {selections.delete(el);return;}
      const dt=new NativeDataTransfer(); result.forEach(f=>dt.items.add(f)); el.files=dt.files;
      selections.delete(el);
      el.dispatchEvent(new Event("input",{bubbles:true,composed:true}));
      el.dispatchEvent(new Event("change",{bubbles:true}));
    }).catch(()=>{
      if(selections.get(el)!==state) return;
      selections.delete(el); el.value=""; notify();
    });
  }
  function transfer(event) {
    if(!stats.enabled)return;
    if(!event.isTrusted) return;
    const source=event.dataTransfer || event.clipboardData;
    if(!source || !source.files.length) return;
    const files=[...source.files];
    if(!files.some(f=>candidate(f)&&!clean.has(f))) return;
    const target=event.composedPath?.()[0] || event.target;
    const texts=[...source.types].filter(t=>t!=="Files").map(t=>[t,source.getData(t)]);
    event.preventDefault();event.stopImmediatePropagation();
    Promise.all(files.map(sanitizeFile)).then(result=>{
      const dt=new NativeDataTransfer();
      texts.forEach(([t,v])=>dt.setData(t,v));result.forEach(f=>dt.items.add(f));
      if(event.type==="drop") target.dispatchEvent(new DragEvent("drop",{bubbles:true,cancelable:true,composed:true,dataTransfer:dt,clientX:event.clientX,clientY:event.clientY}));
      else target.dispatchEvent(new ClipboardEvent("paste",{bubbles:true,cancelable:true,composed:true,clipboardData:dt}));
    }).catch(notify);
  }
  window.addEventListener("drop",transfer,true);
  window.addEventListener("paste",transfer,true);
  window.addEventListener("input",select,true);
  window.addEventListener("change",select,true);
  window.addEventListener("submit",event=>{
    if(stats.enabled && event.target instanceof HTMLFormElement && [...event.target.elements].some(e=>selections.has(e))) {
      event.preventDefault(); event.stopImmediatePropagation(); notify();
    }
  },true);
})();
