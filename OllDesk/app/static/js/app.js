const $ = (id) => document.getElementById(id);
let activeId = null;
let currentAttachments = [];
let endpoint = localStorage.getItem("olldesk.endpoint") || "http://127.0.0.1:11434";
let systemPrompt = "";
const esc = (s) => String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

/** Lightweight safe markdown renderer focused on code blocks + basic formatting */
function formatMessage(text) {
  if (text == null) return "";
  const src = String(text);
  const parts = [];
  // Split by fenced code blocks ```lang\n...\n```
  const fenceRe = /```([a-zA-Z0-9_+#.-]*)[ \t]*\n?([\s\S]*?)```/g;
  let last = 0;
  let m;
  while ((m = fenceRe.exec(src)) !== null) {
    if (m.index > last) parts.push({ type: "text", value: src.slice(last, m.index) });
    parts.push({ type: "code", lang: (m[1] || "").trim(), value: m[2].replace(/\n$/, "") });
    last = m.index + m[0].length;
  }
  if (last < src.length) parts.push({ type: "text", value: src.slice(last) });

  function formatInline(s) {
    let out = esc(s);
    // inline code `...`
    out = out.replace(/`([^`\n]+)`/g, '<code class="inline-code">$1</code>');
    // bold **...**
    out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    // italic *...* (simple)
    out = out.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
    // newlines to <br>
    out = out.replace(/\n/g, "<br>");
    return out;
  }

  return parts.map((p) => {
    if (p.type === "code") {
      const lang = p.lang || "code";
      const langLabel = esc(lang);
      const codeHtml = esc(p.value);
      const id = "code-" + Math.random().toString(36).slice(2, 10);
      return (
        '<div class="code-block" data-lang="' + langLabel + '">' +
          '<div class="code-header">' +
            '<span class="code-lang">' + langLabel + '</span>' +
            '<button type="button" class="code-copy" data-target="' + id + '" title="Copy">' +
              (typeof currentLang === "function" && currentLang() === "fa" ? "کپی" : "Copy") +
            '</button>' +
          '</div>' +
          '<pre class="code-pre" dir="ltr"><code id="' + id + '" class="language-' + langLabel + '">' + codeHtml + '</code></pre>' +
        '</div>'
      );
    }
    return '<div class="msg-text" dir="auto">' + formatInline(p.value) + '</div>';
  }).join("");
}

function bindCodeCopyButtons(root) {
  root.querySelectorAll(".code-copy").forEach((btn) => {
    if (btn.dataset.bound) return;
    btn.dataset.bound = "1";
    btn.addEventListener("click", async () => {
      const el = document.getElementById(btn.dataset.target);
      if (!el) return;
      try {
        await navigator.clipboard.writeText(el.textContent || "");
        const prev = btn.textContent;
        btn.textContent = (typeof currentLang === "function" && currentLang() === "fa") ? "کپی شد" : "Copied";
        btn.classList.add("copied");
        setTimeout(() => { btn.textContent = prev; btn.classList.remove("copied"); }, 1400);
      } catch (e) {
        // fallback
        const range = document.createRange();
        range.selectNodeContents(el);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        document.execCommand("copy");
        sel.removeAllRanges();
      }
    });
  });
}

async function api(url, options={}) {
  const r = await fetch(url, {headers: {"Content-Type":"application/json", ...(options.headers||{})}, ...options});
  const data = await r.json().catch(()=>({}));
  if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
  return data;
}
function showError(err){ alert(err.message || String(err)); }
function newMessage(role, content, model="", metrics=null){
  $("welcome").style.display="none"; $("messages").style.display="block";
  const wrap=document.createElement("div"); wrap.className=`message ${role}`;
  const avatar=role==="user"?(currentLang()==="fa"?"ش":"U"):"✳";
  wrap.innerHTML=`<div class="msg-avatar">${avatar}</div><div><div class="bubble">${formatMessage(content)}</div><div class="message-meta" dir="auto">${role==="assistant"?esc(model||"OllDesk"):(currentLang()==="fa"?"شما":"You")}${metrics?.elapsed_seconds?` · ${metrics.elapsed_seconds}s`:""}</div></div>`;
  $("messages").appendChild(wrap);
  bindCodeCopyButtons(wrap);
  $("messages").scrollTop=$("messages").scrollHeight;
}
function showThinkingIndicator(){
  const wrap=document.createElement("div");
  wrap.className="message assistant thinking-message";
  wrap.id="thinkingIndicator";
  const label=currentLang()==="fa"?"در حال فکر کردن…":"Thinking…";
  wrap.innerHTML=`<div class="msg-avatar">✳</div><div><div class="bubble thinking-bubble"><span class="thinking-dots"><i></i><i></i><i></i></span><span class="thinking-label">${label}</span></div><div class="message-meta">OllDesk</div></div>`;
  $("messages").appendChild(wrap);
  $("messages").scrollTop=$("messages").scrollHeight;
}
function hideThinkingIndicator(){const el=$("thinkingIndicator");if(el)el.remove();}
async function loadConversations(){
  const items=await api("/api/conversations");
  $("conversationList").innerHTML="";
  items.forEach(c=>{
    const b=document.createElement("button"); b.className="conv-item"+(c.id===activeId?" active":"");
    b.innerHTML=`<span>◌</span><span>${esc(c.title)}</span>`;
    b.onclick=()=>openConversation(c.id); $("conversationList").appendChild(b);
  });
}
async function createConversation(){
  const c=await api("/api/conversations",{method:"POST",body:JSON.stringify({model:$("model").value,provider:$("provider").value,system_prompt:systemPrompt})});
  activeId=c.id; $("messages").innerHTML=""; $("messages").style.display="none"; $("welcome").style.display="block";
  $("chatTitle").textContent="گفتگوی جدید"; currentAttachments=[]; renderAttachments(); await loadConversations();
}
async function openConversation(id){
  const d=await api(`/api/conversations/${id}`); activeId=id; $("messages").innerHTML="";
  $("welcome").style.display="none"; $("messages").style.display="block";
  d.messages.forEach(m=>newMessage(m.role,m.content,m.model,JSON.parse(m.metrics_json||"{}")));
  $("chatTitle").textContent=d.conversation.title; systemPrompt=d.conversation.system_prompt||"";
  currentAttachments=d.attachments||[]; renderAttachments(); await loadConversations();
}
async function loadModels(){
  const provider=$("provider").value;
  $("connectionState").textContent=currentLang()==="fa"?"در حال اتصال…":"Connecting…";
  if(provider==="openai"){
    const key = localStorage.getItem("olldesk.openai_key") || "";
    $("model").innerHTML = [
      "gpt-4o-mini","gpt-4o","gpt-4.1-mini","gpt-4.1","gpt-4-turbo","gpt-3.5-turbo"
    ].map(m => `<option value="${m}">${m}</option>`).join("");
    $("connectionState").textContent = key
      ? (currentLang()==="fa" ? "OpenAI · کلید تنظیم شده" : "OpenAI · Key set")
      : (currentLang()==="fa" ? "OpenAI · کلید وارد نشده" : "OpenAI · No key");
    updateModelInfo();
    return;
  }
  try{
    const d=await api(`/api/models?url=${encodeURIComponent(endpoint)}`);
    $("model").innerHTML="";
    d.models.forEach(m=>{const o=document.createElement("option");o.value=m;o.textContent=m;$("model").appendChild(o)});
    $("connectionState").textContent=d.models.length?(currentLang()==="fa"?`متصل · ${d.models.length} مدل`:`Connected · ${d.models.length} models`):(currentLang()==="fa"?"مدلی یافت نشد":"No models found");
  }catch(e){$("connectionState").textContent=currentLang()==="fa"?"عدم اتصال":"Disconnected";$("model").innerHTML=`<option value="">${currentLang()==="fa"?"Ollama در دسترس نیست":"Ollama is unavailable"}</option>`;}
  updateModelInfo();
}
function updateModelInfo(){$("activeModel").textContent=$("model").value||"انتخاب نشده";$("activeProvider").textContent=$("provider").value==="ollama"?"Ollama Provider":"OpenAI API Provider";}
function renderAttachments(){
  $("attachments").innerHTML="";
  currentAttachments.forEach(a=>{
    const d=document.createElement("span");d.className="attachment-chip";
    d.innerHTML=`${esc(a.original_name||a.filename)} <button title="حذف پیوست">×</button>`;
    if(a.id)d.querySelector("button").onclick=async()=>{try{await api(`/api/attachments/${a.id}`,{method:"DELETE"});currentAttachments=currentAttachments.filter(x=>x.id!==a.id);renderAttachments()}catch(e){showError(e)}};
    else d.querySelector("button").onclick=()=>{currentAttachments=currentAttachments.filter(x=>x!==a);renderAttachments()};
    $("attachments").appendChild(d);
  });
}
async function uploadFile(file){
  if(!activeId) await createConversation();
  const fd=new FormData();fd.append("file",file);
  const r=await fetch(`/api/upload/${activeId}`,{method:"POST",body:fd});const d=await r.json();
  if(!r.ok)throw new Error(d.error||"Upload failed");
  currentAttachments.push({id:d.id,original_name:d.filename,size:d.size});renderAttachments();
}
async function sendMessage(){
  const text=$("prompt").value.trim();if(!text)return;
  if(!activeId)await createConversation();
  const provider=$("provider").value, model=$("model").value;
  if(!model){alert(currentLang()==="fa"?"ابتدا یک مدل انتخاب کنید.":"Please select a model first.");return}
  $("prompt").value="";newMessage("user",text);$("send").disabled=true;$("send").textContent="…";showThinkingIndicator();
  try{
    const d=await api("/api/chat",{method:"POST",body:JSON.stringify({
      conversation_id:activeId,message:text,provider,model,endpoint,
      options:{temperature:0.7},system_prompt:systemPrompt,
      api_key:localStorage.getItem("olldesk.openai_key")||""
    })});
    hideThinkingIndicator();
    newMessage("assistant",d.message.content,model,d.message.metrics);
    $("lastLatency").textContent=(d.message.metrics.elapsed_seconds??"—")+"s";
    $("lastTps").textContent=d.message.metrics.tokens_per_second??"—";
    await loadConversations();
  }catch(e){newMessage("assistant",(currentLang()==="fa"?"خطا: ":"Error: ")+e.message,"OllDesk");}
  finally{$("send").disabled=false;$("send").innerHTML='ارسال <span>↑</span>';}
}
async function refreshMetrics(){
  try{const d=await api("/api/metrics");$("cpuValue").textContent=d.cpu+"%";$("ramValue").textContent=d.ram_percent+"%";$("diskValue").textContent=d.disk_percent+"%";$("cpuBar").style.width=d.cpu+"%";$("ramBar").style.width=d.ram_percent+"%";$("diskBar").style.width=d.disk_percent+"%";}catch(e){}
}
$("newChat").onclick=$("newChatAlt").onclick=()=>createConversation().catch(showError);
$("refreshModels").onclick=()=>loadModels();
$("provider").onchange=()=>loadModels();
$("model").onchange=updateModelInfo;
$("send").onclick=()=>sendMessage().catch(showError);
$("prompt").addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();sendMessage().catch(showError)}});
$("fileInput").onchange=async e=>{const f=e.target.files[0];if(f){try{await uploadFile(f)}catch(err){showError(err)}e.target.value=""}};
document.querySelectorAll("[data-prompt]").forEach(b=>b.onclick=()=>{$("prompt").value=b.dataset.prompt;$("prompt").focus()});
$("settingsToggle").onclick=()=>{
  $("endpoint").value=endpoint;
  $("systemPrompt").value=systemPrompt;
  const keyInput=$("openaiKey");
  if(keyInput) keyInput.value=localStorage.getItem("olldesk.openai_key")||"";
  $("settingsModal").classList.remove("hidden");
};
$("closeSettings").onclick=()=>$("settingsModal").classList.add("hidden");
$("saveSettings").onclick=()=>{
  endpoint=$("endpoint").value.trim();
  systemPrompt=$("systemPrompt").value;
  localStorage.setItem("olldesk.endpoint",endpoint);
  const keyInput=$("openaiKey");
  if(keyInput){
    const k=keyInput.value.trim();
    if(k) localStorage.setItem("olldesk.openai_key",k);
    else localStorage.removeItem("olldesk.openai_key");
  }
  $("settingsModal").classList.add("hidden");
  if(activeId) api(`/api/conversations/${activeId}/settings`,{method:"PATCH",body:JSON.stringify({system_prompt:systemPrompt,model:$("model").value,provider:$("provider").value})}).catch(showError);
  loadModels();
};
$("clock").textContent=new Date().toLocaleTimeString("fa-IR",{hour:"2-digit",minute:"2-digit"});
loadConversations().then(()=>loadModels()).catch(showError);refreshMetrics();setInterval(refreshMetrics,5000);

// OllDesk 0.2.0 desktop preferences and conversation actions.
const themeButton=document.getElementById("themeToggle");
const langButton=document.getElementById("languageToggle");
const deleteButton=document.getElementById("deleteChat");
const exportButton=document.getElementById("exportChat");
const branchButton=document.getElementById("branchChat");
document.body.dataset.theme=localStorage.getItem("olldesk.theme")||"light";
let uiLanguage=localStorage.getItem("olldesk.lang")||"fa";
document.documentElement.lang=uiLanguage;
document.documentElement.dir=uiLanguage==="fa"?"rtl":"ltr";
if(themeButton)themeButton.onclick=()=>{const t=document.body.dataset.theme==="dark"?"light":"dark";document.body.dataset.theme=t;localStorage.setItem("olldesk.theme",t)};
if(langButton)langButton.onclick=()=>{uiLanguage=uiLanguage==="fa"?"en":"fa";localStorage.setItem("olldesk.lang",uiLanguage);document.documentElement.lang=uiLanguage;document.documentElement.dir=uiLanguage==="fa"?"rtl":"ltr";document.getElementById("prompt").placeholder=uiLanguage==="fa"?"پیام خود را بنویسید...":"Message OllDesk..."};
if(deleteButton)deleteButton.onclick=async()=>{if(!activeId)return alert("No conversation selected.");if(!confirm("Delete this conversation and its attachments?"))return;try{await api(`/api/conversations/${activeId}`,{method:"DELETE"});activeId=null;document.getElementById("messages").innerHTML="";document.getElementById("messages").style.display="none";document.getElementById("welcome").style.display="block";document.getElementById("chatTitle").textContent="گفتگوی جدید";currentAttachments=[];renderAttachments();await loadConversations()}catch(e){showError(e)}};
if(exportButton)exportButton.onclick=()=>{if(!activeId)return alert("No conversation selected.");location.href=`/api/conversations/${activeId}/export.html`};
if(branchButton)branchButton.onclick=async()=>{if(!activeId)return;try{const d=await api(`/api/conversations/${activeId}/branch`,{method:"POST"});await openConversation(d.id)}catch(e){showError(e)}};
// Poll system telemetry every second for a near-live dashboard.
if(window.__ollDeskMetricsTimer)clearInterval(window.__ollDeskMetricsTimer);
window.__ollDeskMetricsTimer=setInterval(refreshMetrics,1000);


// OllDesk 0.3.0 preferences, localization, responsive zoom and conversation groups.
const langToggle=document.getElementById("languageToggle");
const zoomSelect=document.getElementById("zoomSelect");
const groupFilter=document.getElementById("groupFilter");
const moveToGroup=document.getElementById("moveToGroup");
const createGroupButton=document.getElementById("createGroup");
const manageGroupsButton=document.getElementById("manageGroups");
let groupsCache=[];

const i18nPairs={
"فضای کاری":"Workspace","فضای کاری هوشمند":"AI Workspace","مکالمات شما":"Your conversations","مکالمه جدید":"New chat","＋ مکالمه جدید":"＋ New chat","گفتگوی جدید":"New conversation","گفتگوهای اخیر":"Recent conversations","پنل وضعیت":"Status panel","مدل فعال":"Active model","انتخاب نشده":"Not selected","منابع سیستم":"System resources","آخرین پاسخ":"Last response","زمان پاسخ":"Response time","توکن بر ثانیه":"Tokens / sec","بروزرسانی مدل‌ها":"Refresh models","در انتظار اتصال":"Waiting for connection","عدم اتصال":"Disconnected","متصل":"Connected","مدلی یافت نشد":"No models found","در حال اتصال…":"Connecting…","ارسال":"Send","پیام خود را بنویسید...":"Write a message...","پیام خود را بنویسید... (Enter برای ارسال، Shift+Enter برای خط جدید)":"Write a message... (Enter to send, Shift+Enter for a new line)","امروز روی چه چیزی کار می‌کنیم؟":"What are we working on today?","سلام،":"Hello,","کدنویسی و اسکریپت":"Coding & scripting","یادگیری و تحقیق":"Learning & research","تحلیل امنیتی":"Security analysis","تنظیمات گفتگو":"Chat settings","دستورالعمل اختصاصی این گفتگو...":"Instructions for this conversation...","ذخیره":"Save","حذف":"Delete","خروج":"Sign out","حساب کاربری":"Account","پوسته":"Theme","بزرگ‌نمایی":"Zoom","ایجاد گروه":"Create group","＋ ایجاد گروه":"＋ Create group","مدیریت گروه‌ها":"Manage groups","همه گفتگوها":"All conversations","بدون گروه":"Ungrouped","انتقال گفتگوی جاری به...":"Move current chat to...","انتقال گفتگوی جاری به…":"Move current chat to…","انتقال گفتگوی جاری…":"Move current chat…","خروجی HTML":"Export HTML","شاخه‌سازی":"Branch","Ollama محلی":"Ollama Local","ارائه‌دهنده Ollama":"Ollama Provider","ارائه‌دهنده OpenAI":"OpenAI API Provider","نشانی Ollama":"Ollama Endpoint","دستور سیستمی":"System Prompt","پردازنده":"CPU","حافظه":"RAM","دیسک":"Disk","فعال":"LIVE","OllDesk ممکن است پاسخ نادرست تولید کند. اطلاعات حساس را با احتیاط وارد کنید.":"OllDesk may generate incorrect responses. Handle sensitive information carefully.","ابتدا یک مدل انتخاب کنید.":"Please select a model first.","نام گروه جدید را وارد کنید:":"Enter a name for the new group:","گروهی وجود ندارد.":"No groups exist.","شناسه گروه را وارد کنید:":"Enter group ID:","برای تغییر نام، نام جدید را وارد کنید؛ برای حذف عبارت DELETE را بنویسید:":"Enter a new name to rename, or type DELETE to remove:","پیوست فایل":"Attach file","نام کاربری":"Username","گذرواژه":"Password","ورود":"Sign in","ورود به OllDesk":"Sign in to OllDesk","بازگشت به فضای کاری":"Back to workspace","امنیت حساب":"Account security","گذرواژه فعلی":"Current password","گذرواژه جدید · حداقل ۱۲ نویسه":"New password · 12 characters minimum","تکرار گذرواژه جدید":"Confirm new password","به‌روزرسانی گذرواژه":"Update password","به فضای کاری خود خوش آمدید":"Welcome back to your workspace","محیط محلی شما · ورود امن":"Your local environment · Secure sign-in","گذرواژه‌های جدید یکسان نیستند.":"The new passwords do not match.","گذرواژه با موفقیت تغییر کرد. در حال انتقال به صفحه ورود…":"Password updated. Redirecting to sign in…","No conversation selected.":"هیچ گفتگویی انتخاب نشده است.","Delete this conversation and its attachments?":"آیا این گفتگو و پیوست‌های آن حذف شوند؟","Upload failed":"بارگذاری فایل ناموفق بود.","Ollama is unavailable":"Ollama در دسترس نیست","Please select a model first.":"ابتدا یک مدل انتخاب کنید."
};
const i18nReverse=Object.fromEntries(Object.entries(i18nPairs).map(([fa,en])=>[en,fa]));
function currentLang(){return localStorage.getItem("olldesk.lang")||"fa"}
function translateValue(value,lang=currentLang()){
 const raw=String(value??''),key=raw.trim();if(!key)return raw;
 const result=lang==='en'?i18nPairs[key]:i18nReverse[key];
 return result===undefined?raw:raw.replace(key,result);
}
function translateTree(root=document.body){
 const lang=currentLang();
 if(root.nodeType===Node.TEXT_NODE){root.nodeValue=translateValue(root.nodeValue,lang);return;}
 if(root.nodeType!==Node.ELEMENT_NODE&&root!==document)return;
 if(root.matches?.('[data-fa][data-en]')&&!root.children.length)root.textContent=root.dataset[lang]||root.textContent;
 const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT),nodes=[];while(walker.nextNode())nodes.push(walker.currentNode);nodes.forEach(n=>n.nodeValue=translateValue(n.nodeValue,lang));
 if(root.querySelectorAll)root.querySelectorAll('input,textarea,[title],[aria-label],select option').forEach(el=>['placeholder','title','aria-label'].forEach(a=>{if(el.hasAttribute(a))el.setAttribute(a,translateValue(el.getAttribute(a),lang))}));
}
function applyLanguage(){
 const lang=currentLang(),fa=lang==='fa';document.documentElement.lang=lang;document.documentElement.dir=fa?'rtl':'ltr';document.body.dataset.lang=lang;
 translateTree(document.body);
 document.querySelectorAll('[data-fa][data-en]').forEach(el=>{if(!el.children.length)el.textContent=el.dataset[lang]||el.textContent;});
 const title=document.querySelector('.top-center');if(title)title.textContent=fa?'فضای کاری هوشمند':'AI Workspace';
 const logout=document.querySelector('form button.top-logout');if(logout)logout.textContent=fa?'خروج':'Sign out';
 const account=document.querySelector('a[href="/settings"]');if(account)account.textContent=fa?'⚙ حساب کاربری':'⚙ Account';
 const prompt=document.getElementById('prompt');if(prompt)prompt.placeholder=fa?'پیام خود را بنویسید... (Enter برای ارسال، Shift+Enter برای خط جدید)':'Write a message... (Enter to send, Shift+Enter for a new line)';
 const send=document.getElementById('send');if(send){const label=send.querySelector('[data-fa]');if(label)label.textContent=fa?'ارسال':'Send';}
 const zoom=document.getElementById('zoomLabel');if(zoom)zoom.textContent=fa?'بزرگ‌نمایی':'Zoom';
 const provider=document.getElementById('provider');if(provider&&provider.options.length>=2){provider.options[0].textContent=fa?'Ollama محلی':'Ollama Local';provider.options[1].textContent='OpenAI API';}
 const filter=document.getElementById('groupFilter');if(filter&&filter.options.length>=2){filter.options[0].textContent=fa?'همه گفتگوها':'All conversations';filter.options[1].textContent=fa?'بدون گروه':'Ungrouped';}
 const move=document.getElementById('moveToGroup');if(move&&move.options.length){move.options[0].textContent=fa?'انتقال گفتگوی جاری به…':'Move current chat to…';if(move.options[1])move.options[1].textContent=fa?'بدون گروه':'No group';}
 const h=document.querySelector('.welcome h1');if(h){const name=h.textContent.replace(/^سلام،|^Hello,/,'').trim();h.textContent=(fa?'سلام، ':'Hello, ')+name;}
 document.querySelectorAll('input,textarea').forEach(el=>el.dir=fa?'rtl':'ltr');
 const faLabels=['کدنویسی و اسکریپت','یادگیری و تحقیق','تحلیل امنیتی'],enLabels=['Coding & scripting','Learning & research','Security analysis'];document.querySelectorAll('[data-prompt] span').forEach((el,i)=>el.textContent=fa?faLabels[i]:enLabels[i]);
 document.title=fa?'OllDesk — فضای کاری هوشمند':'OllDesk — AI Workspace';
  const clock=document.getElementById('clock');if(clock)clock.textContent=new Date().toLocaleTimeString(fa?'fa-IR':'en-US',{hour:'2-digit',minute:'2-digit'});
}
if(!window.__ollDeskI18nObserver){window.__ollDeskI18nObserver=new MutationObserver(records=>{if(currentLang()==='en')records.forEach(r=>r.addedNodes.forEach(n=>{if(n.nodeType===Node.ELEMENT_NODE||n.nodeType===Node.TEXT_NODE)translateTree(n)}));});window.__ollDeskI18nObserver.observe(document.body,{childList:true,subtree:true,characterData:true});}
function setZoom(value){
 const z=Math.max(80,Math.min(150,Number(value)||100));
 document.documentElement.style.setProperty("--ui-zoom",String(z/100));
 
 localStorage.setItem("olldesk.zoom",String(z));
 if(zoomSelect)zoomSelect.value=String(z);
}
async function loadGroups(){
 try{
  groupsCache=await api("/api/groups");
  if(groupFilter){const selected=groupFilter.value;groupFilter.innerHTML=`<option value="all">${currentLang()==="fa"?"همه گفتگوها":"All conversations"}</option><option value="ungrouped">${currentLang()==="fa"?"بدون گروه":"Ungrouped"}</option>`;groupsCache.forEach(g=>{const o=document.createElement("option");o.value=String(g.id);o.textContent=g.name;groupFilter.appendChild(o)});groupFilter.value=[...groupFilter.options].some(o=>o.value===selected)?selected:"all";}
  if(moveToGroup){moveToGroup.innerHTML=`<option value="">${currentLang()==="fa"?"انتقال گفتگوی جاری به...":"Move current chat to..."}</option><option value="none">${currentLang()==="fa"?"بدون گروه":"No group"}</option>`;groupsCache.forEach(g=>{const o=document.createElement("option");o.value=String(g.id);o.textContent=g.name;moveToGroup.appendChild(o)})}
 }catch(e){console.warn("Could not load conversation groups",e)}
}
function renderConversationItems(items, opts={}){
  const list=document.getElementById("conversationList");
  if(!list) return;
  list.innerHTML="";
  const q = (opts.query || "").trim();
  items.forEach(c=>{
    const b=document.createElement("button");
    b.className="conv-item"+(c.id===activeId?" active":"")+(opts.search?" search-hit":"");
    b.title=(c.title||"")+(c.group_name?" · "+c.group_name:"");
    let titleHtml = esc(c.title || "");
    if(q){
      try{
        const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "ig");
        titleHtml = titleHtml.replace(re, (m)=>`<mark>${m}</mark>`);
      }catch(_e){}
    }
    let snippetHtml = "";
    if(opts.search && c.snippet){
      let sn = esc(c.snippet);
      if(q){
        try{
          const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "ig");
          sn = sn.replace(re, (m)=>`<mark>${m}</mark>`);
        }catch(_e){}
      }
      snippetHtml = `<span class="search-snippet">${sn}</span>`;
    }
    b.innerHTML = `<div class="conv-line"><span>◌</span><span>${titleHtml}</span></div>${snippetHtml}`;
    b.onclick=()=>openConversation(c.id);
    list.appendChild(b);
  });
  if(!items.length){
    const empty=document.createElement("div");
    empty.className="search-results-info";
    empty.style.display="block";
    empty.textContent = opts.search
      ? (currentLang()==="fa"?"نتیجه‌ای یافت نشد":"No results found")
      : (currentLang()==="fa"?"گفتگویی نیست":"No conversations");
    list.appendChild(empty);
  }
}

async function loadConversations(){
  const searchInput = document.getElementById("chatSearch");
  if(searchInput && searchInput.value.trim()){
    return runChatSearch(searchInput.value.trim());
  }
  const items=await api("/api/conversations");
  const filter=groupFilter?.value||"all";
  const filtered=items.filter(c=>filter==="all"||(filter==="ungrouped"?!c.group_id:String(c.group_id)===filter));
  renderConversationItems(filtered, {search:false});
  const info=document.getElementById("searchResultsInfo");
  if(info){ info.classList.add("hidden"); info.textContent=""; }
  const clearBtn=document.getElementById("chatSearchClear");
  if(clearBtn) clearBtn.classList.add("hidden");
}

async function runChatSearch(q){
  const info=document.getElementById("searchResultsInfo");
  const clearBtn=document.getElementById("chatSearchClear");
  if(clearBtn) clearBtn.classList.toggle("hidden", !q);
  if(!q){
    if(info) info.classList.add("hidden");
    return loadConversations();
  }
  if(info){
    info.classList.remove("hidden");
    info.textContent = currentLang()==="fa" ? "در حال جستجو…" : "Searching…";
  }
  try{
    const d = await api(`/api/conversations/search?q=${encodeURIComponent(q)}&limit=50`);
    renderConversationItems(d.results || [], {search:true, query:q});
    if(info){
      const n = (d.results || []).length;
      info.textContent = currentLang()==="fa"
        ? `${n} نتیجه برای «${q}»`
        : `${n} result(s) for "${q}"`;
    }
  }catch(e){
    if(info) info.textContent = e.message;
  }
}

if(langToggle)langToggle.onclick=()=>{localStorage.setItem("olldesk.lang",currentLang()==="fa"?"en":"fa");applyLanguage();loadGroups().then(loadConversations)};
if(zoomSelect)zoomSelect.onchange=()=>setZoom(zoomSelect.value);
if(groupFilter)groupFilter.onchange=()=>loadConversations().catch(showError);
if(createGroupButton)createGroupButton.onclick=async()=>{
 const name=prompt(currentLang()==="fa"?"نام گروه جدید را وارد کنید:":"Enter a name for the new group:");
 if(!name||!name.trim())return;
 try{await api("/api/groups",{method:"POST",body:JSON.stringify({name:name.trim()})});await loadGroups();if(groupFilter)groupFilter.value="all";await loadConversations()}catch(e){showError(e)}
};
if(moveToGroup)moveToGroup.onchange=async()=>{
 if(!activeId||!moveToGroup.value)return;
 try{const group_id=moveToGroup.value==="none"?null:Number(moveToGroup.value);await api(`/api/conversations/${activeId}/group`,{method:"PATCH",body:JSON.stringify({group_id})});await loadGroups();await loadConversations();moveToGroup.value=""}catch(e){showError(e)}
};
if(manageGroupsButton)manageGroupsButton.onclick=async()=>{
 if(!groupsCache.length){alert(currentLang()==="fa"?"گروهی وجود ندارد.":"No groups exist.");return}
 const names=groupsCache.map(g=>`${g.id}: ${g.name}`).join("\n");
 const raw=prompt((currentLang()==="fa"?"شناسه گروه را وارد کنید:\n":"Enter group ID:\n")+names);
 if(!raw)return;const g=groupsCache.find(x=>String(x.id)===raw.trim());if(!g)return;
 const action=prompt(currentLang()==="fa"?"برای تغییر نام، نام جدید را وارد کنید؛ برای حذف عبارت DELETE را بنویسید:":"Enter a new name to rename, or type DELETE to remove:");
 if(!action)return;
 try{if(action.trim().toUpperCase()==="DELETE")await api(`/api/groups/${g.id}`,{method:"DELETE"});else await api(`/api/groups/${g.id}`,{method:"PATCH",body:JSON.stringify({name:action.trim()})});await loadGroups();await loadConversations()}catch(e){showError(e)}
};
// Theme applies on every page, including account settings.
document.body.dataset.theme=localStorage.getItem("olldesk.theme")||"light";
if(themeButton)themeButton.onclick=()=>{const t=document.body.dataset.theme==="dark"?"light":"dark";document.body.dataset.theme=t;localStorage.setItem("olldesk.theme",t)};
setZoom(localStorage.getItem("olldesk.zoom")||100);
applyLanguage();
loadGroups().then(loadConversations).catch(showError);

// OllDesk 0.4.4 — floating features panel after login
(function initFeaturesModal(){
  const modal = document.getElementById("featuresModal");
  if(!modal) return;
  const closeBtn = document.getElementById("closeFeatures");
  const okBtn = document.getElementById("featuresOk");
  const dontShow = document.getElementById("featuresDontShow");
  const STORAGE_KEY = "olldesk.hide_features_modal_v1";

  function hide(){
    if(dontShow && dontShow.checked){
      localStorage.setItem(STORAGE_KEY, "1");
    }
    modal.classList.add("hidden");
  }

  function show(){
    if(localStorage.getItem(STORAGE_KEY) === "1") return;
    // apply current language labels if helper exists
    try{
      if(typeof applyLanguage === "function") applyLanguage();
      else if(typeof currentLang === "function"){
        const l = currentLang();
        document.querySelectorAll("#featuresModal [data-fa][data-en]").forEach(e=>{
          e.textContent = e.dataset[l] || e.textContent;
        });
      }
    }catch(_e){}
    modal.classList.remove("hidden");
  }

  if(closeBtn) closeBtn.onclick = hide;
  if(okBtn) okBtn.onclick = hide;
  modal.addEventListener("click", (e)=>{ if(e.target === modal) hide(); });
  document.addEventListener("keydown", (e)=>{
    if(e.key === "Escape" && !modal.classList.contains("hidden")) hide();
  });

  // Show shortly after dashboard load
  setTimeout(show, 450);
})();

// ========== OllDesk 0.5.0 Models & Servers Manager ==========
(function initModelsManager(){
  const modal = document.getElementById("modelsModal");
  if(!modal) return;

  let chatOptions = {
    temperature: 0.7,
    top_p: 0.9,
    top_k: 40,
    num_ctx: 4096,
    repeat_penalty: 1.1,
    seed: -1,
  };
  try {
    const saved = JSON.parse(localStorage.getItem("olldesk.chat_options") || "null");
    if(saved && typeof saved === "object") chatOptions = {...chatOptions, ...saved};
  } catch(_e){}

  function fmtBytes(n){
    n = Number(n)||0;
    if(n < 1024) return n + " B";
    const u = ["KB","MB","GB","TB"];
    let i = -1;
    do { n /= 1024; i++; } while(n >= 1024 && i < u.length-1);
    return n.toFixed(n >= 10 || i === 0 ? 1 : 2) + " " + u[i];
  }

  function currentEndpoint(){
    // prefer active profile URL if we cached it
    return localStorage.getItem("olldesk.endpoint") || endpoint || "http://127.0.0.1:11434";
  }

  function setEndpoint(url){
    endpoint = url;
    localStorage.setItem("olldesk.endpoint", url);
    const epInput = document.getElementById("endpoint");
    if(epInput) epInput.value = url;
  }

  // expose options for sendMessage
  window.__ollDeskChatOptions = () => {
    const opts = {...chatOptions};
    if(opts.seed === -1 || opts.seed === "-1") delete opts.seed;
    return opts;
  };

  // Patch sendMessage options usage if original hardcodes temperature
  const _origSend = window.sendMessage;
  // We intercept by replacing the fetch body assembly via monkeypatch on api usage is complex;
  // instead rewrite send path lightly:
  const sendBtn = document.getElementById("send");
  // We'll override options in a wrapped send if needed by editing the existing function's call site via redefinition.
  // Safer: patch after defining our own wrapper around the existing sendMessage if present.
  if(typeof sendMessage === "function"){
    const original = sendMessage;
    window.sendMessage = async function(){
      // temporarily patch JSON body is hard; redefine from source behavior by calling api manually if needed.
      // Fallback: set global that original might not read — so re-implement minimal path:
      return original.apply(this, arguments);
    };
  }

  // Directly patch the options inside send by editing stored default used if we change the existing sendMessage
  // Find and enhance: we'll override sendMessage completely with options support.
  window.sendMessage = async function sendMessage(){
    const text = ($("prompt").value || "").trim();
    if(!text) return;
    if(!activeId) await createConversation();
    $("prompt").value = "";
    newMessage("user", text);
    $("send").disabled = true;
    $("send").textContent = "…";
    showThinkingIndicator();
    const provider = $("provider").value, model = $("model").value;
    try{
      const opts = window.__ollDeskChatOptions ? window.__ollDeskChatOptions() : {temperature:0.7};
      const d = await api("/api/chat", {
        method:"POST",
        body: JSON.stringify({
          conversation_id: activeId,
          message: text,
          provider, model,
          endpoint: currentEndpoint(),
          options: opts,
          system_prompt: systemPrompt,
          api_key: localStorage.getItem("olldesk.openai_key") || ""
        })
      });
      hideThinkingIndicator();
      newMessage("assistant", d.message.content, model, d.message.metrics);
      if(d.message.metrics){
        if($("lastLatency")) $("lastLatency").textContent = (d.message.metrics.elapsed_seconds ?? "—") + "s";
        if($("lastTps")) $("lastTps").textContent = d.message.metrics.tokens_per_second ?? "—";
      }
      await loadConversations();
    }catch(e){
      hideThinkingIndicator();
      newMessage("assistant", (currentLang()==="fa"?"خطا: ":"Error: ") + e.message, "OllDesk");
    }finally{
      hideThinkingIndicator();
      $("send").disabled = false;
      $("send").innerHTML = 'ارسال <span>↑</span>';
    }
  };
  if(sendBtn) sendBtn.onclick = () => sendMessage().catch(showError);

  // Tabs
  modal.querySelectorAll(".models-tab").forEach(tab => {
    tab.onclick = () => {
      modal.querySelectorAll(".models-tab").forEach(t => t.classList.remove("active"));
      tab.classList.add("active");
      const name = tab.dataset.tab;
      modal.querySelectorAll(".models-pane").forEach(p => {
        p.classList.toggle("hidden", p.dataset.pane !== name);
      });
      if(name === "installed") refreshInstalled();
      if(name === "running") refreshRunning();
      if(name === "servers") refreshProfiles();
      if(name === "bench") fillBenchModels();
      if(name === "params") fillParamsForm();
    };
  });

  async function refreshInstalled(){
    const box = $("modelsInstalledList");
    if(!box) return;
    box.innerHTML = `<div class="model-meta">${currentLang()==="fa"?"در حال دریافت…":"Loading…"}</div>`;
    try{
      const d = await api(`/api/models?detailed=1&url=${encodeURIComponent(currentEndpoint())}`);
      setEndpoint(d.endpoint || currentEndpoint());
      const items = d.models || [];
      if(!items.length){
        box.innerHTML = `<div class="model-meta">${currentLang()==="fa"?"مدلی یافت نشد":"No models found"}</div>`;
        return;
      }
      box.innerHTML = "";
      items.forEach(m => {
        const name = m.name || m.model || "";
        const row = document.createElement("div");
        row.className = "model-row";
        const family = Array.isArray(m.family) ? m.family.join(",") : (m.family || "");
        row.innerHTML = `
          <div class="model-main">
            <div class="model-name">${esc(name)}</div>
            <div class="model-meta">
              <span>${fmtBytes(m.size)}</span>
              ${m.parameter_size ? `<span>${esc(m.parameter_size)}</span>` : ""}
              ${m.quantization_level ? `<span>${esc(m.quantization_level)}</span>` : ""}
              ${family ? `<span>${esc(String(family))}</span>` : ""}
            </div>
          </div>
          <div class="model-actions">
            <button type="button" data-act="details">${currentLang()==="fa"?"جزئیات":"Details"}</button>
            <button type="button" data-act="pin" class="primary">${currentLang()==="fa"?"Pin":"Pin"}</button>
            <button type="button" data-act="unload">${currentLang()==="fa"?"Unload":"Unload"}</button>
            <button type="button" data-act="delete" class="danger">${currentLang()==="fa"?"حذف":"Delete"}</button>
          </div>`;
        row.querySelector('[data-act="details"]').onclick = () => showDetails(name);
        row.querySelector('[data-act="pin"]').onclick = () => pinModel(name);
        row.querySelector('[data-act="unload"]').onclick = () => unloadModel(name);
        row.querySelector('[data-act="delete"]').onclick = () => deleteModel(name);
        box.appendChild(row);
      });
      // also refresh select options
      if(typeof loadModels === "function") loadModels();
    }catch(e){
      box.innerHTML = `<div class="model-meta">${esc(e.message)}</div>`;
    }
  }

  async function showDetails(model){
    const box = $("modelDetailsBox");
    box.classList.remove("hidden");
    box.textContent = currentLang()==="fa" ? "در حال بارگذاری مشخصات…" : "Loading details…";
    try{
      const d = await api(`/api/models/show?model=${encodeURIComponent(model)}&url=${encodeURIComponent(currentEndpoint())}`);
      const info = d.info || {};
      const caps = (info.capabilities || []).map(c => c).join(", ");
      const lines = [
        `Model: ${info.name || model}`,
        `Capabilities: ${caps || "chat"}`,
        `Context length: ${info.context_length || "—"}`,
        `Family: ${JSON.stringify(info.details?.family || info.details?.families || "")}`,
        `Parameter size: ${info.details?.parameter_size || "—"}`,
        `Quantization: ${info.details?.quantization_level || "—"}`,
        `Format: ${info.details?.format || "—"}`,
        "",
        "Parameters:",
        info.parameters || "(none)",
      ];
      box.textContent = lines.join("\n");
      // show capability pills above if needed
    }catch(e){
      box.textContent = e.message;
    }
  }

  async function refreshRunning(){
    const box = $("modelsRunningList");
    box.innerHTML = `<div class="model-meta">${currentLang()==="fa"?"در حال دریافت…":"Loading…"}</div>`;
    try{
      const d = await api(`/api/models/running?url=${encodeURIComponent(currentEndpoint())}`);
      const items = d.running || [];
      if(!items.length){
        box.innerHTML = `<div class="model-meta">${currentLang()==="fa"?"هیچ مدلی در حافظه نیست":"No models loaded in memory"}</div>`;
        return;
      }
      box.innerHTML = "";
      items.forEach(m => {
        const name = m.name || m.model || "";
        const row = document.createElement("div");
        row.className = "model-row";
        row.innerHTML = `
          <div class="model-main">
            <div class="model-name">${esc(name)}</div>
            <div class="model-meta">
              <span>RAM/Size: ${fmtBytes(m.size)}</span>
              <span>VRAM: ${fmtBytes(m.size_vram)}</span>
            </div>
          </div>
          <div class="model-actions">
            <button type="button" data-act="unload" class="danger">${currentLang()==="fa"?"Unload":"Unload"}</button>
            <button type="button" data-act="pin" class="primary">Pin</button>
          </div>`;
        row.querySelector('[data-act="unload"]').onclick = () => unloadModel(name).then(refreshRunning);
        row.querySelector('[data-act="pin"]').onclick = () => pinModel(name).then(refreshRunning);
        box.appendChild(row);
      });
    }catch(e){
      box.innerHTML = `<div class="model-meta">${esc(e.message)}</div>`;
    }
  }

  async function pullModel(){
    const name = ($("pullModelName").value || "").trim();
    if(!name) return alert(currentLang()==="fa"?"نام مدل را وارد کنید":"Enter model name");
    $("pullModelBtn").disabled = true;
    $("pullModelBtn").textContent = currentLang()==="fa"?"در حال نصب…":"Pulling…";
    try{
      await api("/api/models/pull", {method:"POST", body: JSON.stringify({model:name, url: currentEndpoint()})});
      alert(currentLang()==="fa"?"نصب انجام شد":"Pull completed");
      await refreshInstalled();
    }catch(e){ showError(e); }
    finally{
      $("pullModelBtn").disabled = false;
      $("pullModelBtn").textContent = currentLang()==="fa"?"نصب / Pull":"Install / Pull";
    }
  }

  async function deleteModel(model){
    if(!confirm((currentLang()==="fa"?"حذف مدل ":"Delete model ") + model + "?")) return;
    try{
      await api("/api/models/delete", {method:"POST", body: JSON.stringify({model, url: currentEndpoint()})});
      await refreshInstalled();
    }catch(e){ showError(e); }
  }

  async function unloadModel(model){
    try{
      await api("/api/models/unload", {method:"POST", body: JSON.stringify({model, url: currentEndpoint()})});
    }catch(e){ showError(e); }
  }

  async function pinModel(model){
    try{
      await api("/api/models/pin", {method:"POST", body: JSON.stringify({model, url: currentEndpoint()})});
      alert(currentLang()==="fa"?"مدل در حافظه نگه داشته شد (Pin)":"Model pinned in memory");
    }catch(e){ showError(e); }
  }

  function fillParamsForm(){
    $("paramTemp").value = chatOptions.temperature;
    $("paramTopP").value = chatOptions.top_p;
    $("paramTopK").value = chatOptions.top_k;
    $("paramCtx").value = chatOptions.num_ctx;
    $("paramRepeat").value = chatOptions.repeat_penalty;
    $("paramSeed").value = chatOptions.seed;
  }

  function saveParams(){
    chatOptions = {
      temperature: parseFloat($("paramTemp").value) || 0.7,
      top_p: parseFloat($("paramTopP").value) || 0.9,
      top_k: parseInt($("paramTopK").value, 10) || 40,
      num_ctx: parseInt($("paramCtx").value, 10) || 4096,
      repeat_penalty: parseFloat($("paramRepeat").value) || 1.1,
      seed: parseInt($("paramSeed").value, 10),
    };
    localStorage.setItem("olldesk.chat_options", JSON.stringify(chatOptions));
    alert(currentLang()==="fa"?"پارامترها ذخیره شد":"Parameters saved");
  }

  async function refreshProfiles(){
    const box = $("profilesList");
    box.innerHTML = "";
    try{
      const d = await api("/api/profiles");
      (d.profiles || []).forEach(p => {
        const row = document.createElement("div");
        row.className = "profile-row" + (p.id === d.active_id ? " active-profile" : "");
        row.innerHTML = `
          <div class="model-main">
            <div class="model-name">${esc(p.name)} ${p.id===d.active_id ? "★" : ""}</div>
            <div class="model-meta"><span>${esc(p.url)}</span>${p.notes?`<span>${esc(p.notes)}</span>`:""}</div>
          </div>
          <div class="model-actions">
            <button type="button" data-act="probe">${currentLang()==="fa"?"تست":"Probe"}</button>
            <button type="button" data-act="activate" class="primary">${currentLang()==="fa"?"فعال" :"Activate"}</button>
            <button type="button" data-act="delete" class="danger">${currentLang()==="fa"?"حذف":"Delete"}</button>
          </div>`;
        row.querySelector('[data-act="probe"]').onclick = async () => {
          try{
            const r = await api("/api/profiles/probe", {method:"POST", body: JSON.stringify({url:p.url})});
            alert(r.ok ? `OK · ${r.latency_ms}ms · ${r.model_count} models` : `Fail · ${r.error}`);
          }catch(e){ showError(e); }
        };
        row.querySelector('[data-act="activate"]').onclick = async () => {
          try{
            const r = await api(`/api/profiles/${p.id}/activate`, {method:"POST", body:"{}"});
            setEndpoint(r.url);
            await refreshProfiles();
            if(typeof loadModels === "function") loadModels();
          }catch(e){ showError(e); }
        };
        row.querySelector('[data-act="delete"]').onclick = async () => {
          if(!confirm("Delete profile?")) return;
          try{
            await api(`/api/profiles/${p.id}`, {method:"DELETE"});
            await refreshProfiles();
          }catch(e){ showError(e); }
        };
        box.appendChild(row);
      });
    }catch(e){
      box.innerHTML = `<div class="model-meta">${esc(e.message)}</div>`;
    }
  }

  async function addProfile(){
    const name = ($("profileName").value || "").trim();
    const url = ($("profileUrl").value || "").trim();
    if(!name || !url) return alert(currentLang()==="fa"?"نام و آدرس لازم است":"Name and URL required");
    try{
      await api("/api/profiles", {method:"POST", body: JSON.stringify({name, url})});
      $("profileName").value = "";
      $("profileUrl").value = "";
      await refreshProfiles();
    }catch(e){ showError(e); }
  }

  async function fillBenchModels(){
    const sel = $("benchModelSelect");
    sel.innerHTML = "";
    try{
      const d = await api(`/api/models?url=${encodeURIComponent(currentEndpoint())}`);
      (d.models || []).forEach(name => {
        const o = document.createElement("option");
        o.value = name; o.textContent = name;
        sel.appendChild(o);
      });
    }catch(e){
      const o = document.createElement("option");
      o.value = ""; o.textContent = e.message;
      sel.appendChild(o);
    }
  }

  async function runBench(){
    const model = $("benchModelSelect").value;
    if(!model) return;
    $("runBenchBtn").disabled = true;
    $("runBenchBtn").textContent = "…";
    try{
      const d = await api("/api/models/benchmark", {method:"POST", body: JSON.stringify({model, url: currentEndpoint()})});
      const r = d.result || {};
      const card = document.createElement("div");
      card.className = "bench-card";
      card.innerHTML = `
        <div><b>${esc(r.model)}</b></div>
        <div>Tokens/s: <b>${r.tokens_per_second ?? "—"}</b></div>
        <div>Total: ${r.total_duration_s}s · Load: ${r.load_duration_s}s · Eval: ${r.eval_duration_s}s</div>
        <div>Eval tokens: ${r.eval_count} · Prompt tokens: ${r.prompt_eval_count}</div>
        <div style="opacity:.8;margin-top:6px">${esc(r.sample || "")}</div>`;
      $("benchResults").prepend(card);
    }catch(e){ showError(e); }
    finally{
      $("runBenchBtn").disabled = false;
      $("runBenchBtn").textContent = currentLang()==="fa"?"اجرای Benchmark":"Run benchmark";
    }
  }

  // Bindings
  const openBtn = document.getElementById("openModelsManager");
  if(openBtn) openBtn.onclick = () => {
    modal.classList.remove("hidden");
    refreshInstalled();
    refreshProfiles();
    fillParamsForm();
  };
  $("closeModelsModal").onclick = () => modal.classList.add("hidden");
  modal.addEventListener("click", e => { if(e.target === modal) modal.classList.add("hidden"); });
  $("pullModelBtn").onclick = () => pullModel();
  $("reloadModelsBtn").onclick = () => refreshInstalled();
  $("reloadRunningBtn").onclick = () => refreshRunning();
  $("saveParamsBtn").onclick = () => saveParams();
  $("addProfileBtn").onclick = () => addProfile();
  $("runBenchBtn").onclick = () => runBench();

  // On boot, sync endpoint from active profile
  api("/api/profiles").then(d => {
    const active = (d.profiles || []).find(p => p.id === d.active_id);
    if(active && active.url) setEndpoint(active.url);
  }).catch(()=>{});
})();

// Conversation search (0.5.1)
(function initChatSearch(){
  const input = document.getElementById("chatSearch");
  const clearBtn = document.getElementById("chatSearchClear");
  if(!input) return;
  let timer = null;

  function syncPlaceholder(){
    const l = (typeof currentLang === "function" ? currentLang() : "fa");
    input.placeholder = l === "fa"
      ? (input.dataset.faPlaceholder || "جستجو در گفتگوها…")
      : (input.dataset.enPlaceholder || "Search conversations…");
  }
  syncPlaceholder();

  input.addEventListener("input", () => {
    const q = input.value.trim();
    if(clearBtn) clearBtn.classList.toggle("hidden", !q);
    clearTimeout(timer);
    timer = setTimeout(() => {
      if(!q){
        // force normal list without re-entering search branch
        input.value = "";
        api("/api/conversations").then(items => {
          const filter = groupFilter?.value || "all";
          const filtered = items.filter(c => filter==="all"||(filter==="ungrouped"?!c.group_id:String(c.group_id)===filter));
          renderConversationItems(filtered, {search:false});
          const info=document.getElementById("searchResultsInfo");
          if(info){ info.classList.add("hidden"); info.textContent=""; }
        }).catch(showError);
        return;
      }
      runChatSearch(q).catch(showError);
    }, 280);
  });

  input.addEventListener("keydown", (e) => {
    if(e.key === "Escape"){
      input.value = "";
      input.dispatchEvent(new Event("input"));
      input.blur();
    }
  });

  if(clearBtn){
    clearBtn.addEventListener("click", () => {
      input.value = "";
      input.dispatchEvent(new Event("input"));
      input.focus();
    });
  }

  // keep placeholder in sync on language toggle
  const langBtn = document.getElementById("languageToggle");
  if(langBtn){
    langBtn.addEventListener("click", () => setTimeout(syncPlaceholder, 50));
  }
})();
