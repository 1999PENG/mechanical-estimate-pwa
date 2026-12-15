"use strict";
const SUPABASE_URL = "https://xdjsjjeoiyvntbxnsmdt.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_7zT9ql9MuVgC56hIRJQN5w_uIAlOZNu";
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmt = (n) => Math.round(Number(n) || 0).toLocaleString("en-US");
const roundHalfUp = (n) => Math.floor(Number(n) + 0.5);

let user = null, profile = null, catalog = {material: [], labor: []}, equipment = [];
let draftId = null, saveTimer = null;

const HEADER_FIELDS = [
  ["company","公司名稱"],["plant","廠別"],["estimateNo","發包單號"],["designer","設計者"],
  ["startDate","預定開工"],["projectName","工程名稱"],["finishDate","預定完工"],
  ["location","工程地點"],["phone","電話"],["date","日期"]];
const FOOTER_FIELDS = [
  ["paymentTerms","付款條件"],["vendorQuote","廠商報價"],["responsible","負責人"],
  ["address","地址"],["footerPhone","電話"]];
const blankRow = () => ({name:"",unit:"",price:0,qty:"",remark:"",category:""});
function defaultDraft(){
  return {
    header:{company:"",plant:"",estimateNo:"",designer:"",startDate:"",projectName:"",
      finishDate:"",location:"",phone:"",date:new Date().toISOString().slice(0,10)},
    footer:{paymentTerms:"",vendorQuote:"",responsible:"",address:"",footerPhone:""},
    rates:{misc:0.10,safety:0.02,management:0.10},
    materialRows:[blankRow(),blankRow(),blankRow()],
    laborRows:[blankRow(),blankRow(),blankRow(),blankRow(),blankRow(),blankRow()],
    equipment:null, workType:""
  };
}
let draft = defaultDraft();

function toast(msg){ const t=$("toast"); t.textContent=msg; t.classList.remove("hidden");
  setTimeout(()=>t.classList.add("hidden"), 3500); }
function loading(on, text){ $("loading").classList.toggle("hidden", !on);
  if(text) $("loadingText").textContent = text; }

/* ---------- 備註自動帶入 ---------- */
function autoRemark(kind, item){
  const cat = item.category || "", name = item.name || "";
  if(kind === "labor"){
    if(cat.includes("銲口") || name.includes("銲口")) return "含酸洗,不得以噴塗及拋光處理";
    return "";
  }
  if(cat.includes("閥") || name.includes("閥")) return "須提供材料證明";
  if(cat.includes("鋼管")) return "允強、彰源";
  if(cat.includes("螺栓") || name.includes("螺栓") || /U\s*BOLT/i.test(cat+name)) return "A2-70";
  if(/彎頭|三通|立布|法蘭|大小頭|異徑|由令|管帽|襯套|接頭/.test(cat+name)) return "需固融化、酸洗";
  return "";
}

/* ---------- 計算 ---------- */
function rowTotal(r){ return roundHalfUp((Number(r.qty)||0) * (Number(r.price)||0)); }
function calc(){
  const matRows = draft.materialRows.reduce((s,r)=>s+rowTotal(r),0);
  const misc = roundHalfUp(matRows * draft.rates.misc);
  const material = matRows + misc;
  const labor = draft.laborRows.reduce((s,r)=>s+rowTotal(r),0);
  const safety = roundHalfUp(labor * draft.rates.safety);
  const management = roundHalfUp(labor * draft.rates.management);
  return {matRows, misc, material, labor, safety, management,
          total: material + labor + safety + management};
}

/* ---------- 登入 ---------- */
async function ensureProfile(){
  const {data} = await sb.from("profiles").select("*").eq("id", user.id).maybeSingle();
  if(data){ profile = data; return; }
  const {data:ins, error} = await sb.from("profiles")
    .insert({id:user.id, email:user.email, role:"user"}).select().single();
  if(error){ profile = {role:"user", email:user.email}; }
  else profile = ins;
}
async function fetchAll(table, order){
  const out = []; const page = 1000;
  for(let from=0;;from+=page){
    const {data, error} = await sb.from(table).select("*")
      .order(order).range(from, from+page-1);
    if(error) throw error;
    out.push(...data);
    if(data.length < page) break;
  }
  return out;
}
async function loadData(){
  loading(true, "讀取單價與設備資料庫（伺服器在愛爾蘭，稍等一下）…");
  const [prices, equip] = await Promise.all([
    fetchAll("price_items","sort_order"), fetchAll("equipment","sort_order")]);
  catalog.material = prices.filter(p=>p.kind==="material");
  catalog.labor = prices.filter(p=>p.kind==="labor");
  equipment = equip;
  const {data:d} = await sb.from("drafts").select("*")
    .eq("owner", user.id).order("updated_at",{ascending:false}).limit(1).maybeSingle();
  if(d){ draftId = d.id; draft = Object.assign(defaultDraft(), d.content); }
  else {
    const equipNames=["鷹架搭設","堆高機","吊車費用","高空作業車費用"];
    equipNames.forEach((n,i)=>{ const it=catalog.labor.find(x=>x.name===n);
      if(it) draft.laborRows[i]={name:it.name,unit:it.unit,price:Number(it.price),qty:"",remark:"",category:it.category}; });
  }
  loading(false);
}
async function enterApp(){
  await ensureProfile();
  await loadData();
  $("authView").classList.add("hidden");
  $("appView").classList.remove("hidden");
  $("userInfo").textContent = user.email + (profile.role==="admin" ? "（管理員）" : "");
  document.querySelectorAll(".admin-only").forEach(el =>
    el.classList.toggle("hidden", profile.role!=="admin"));
  renderAll();
}
$("loginBtn").onclick = async () => {
  loading(true,"登入中…");
  const {data, error} = await sb.auth.signInWithPassword(
    {email:$("authEmail").value.trim(), password:$("authPassword").value});
  loading(false);
  if(error){ $("authMsg").textContent = "登入失敗：" + error.message; return; }
  user = data.user; enterApp();
};
$("registerBtn").onclick = async () => {
  loading(true,"註冊中…");
  const {data, error} = await sb.auth.signUp(
    {email:$("authEmail").value.trim(), password:$("authPassword").value});
  loading(false);
  if(error){ $("authMsg").textContent = "註冊失敗：" + error.message; return; }
  if(data.session){ user = data.user; enterApp(); }
  else $("authMsg").textContent = "註冊完成，請到信箱點確認連結後再登入。";
};
$("logoutBtn").onclick = async () => { await sb.auth.signOut(); location.reload(); };

/* ---------- 草稿保存 ---------- */
function queueSave(){
  $("saveStatus").textContent = "保存中…";
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveDraft, 800);
}
async function saveDraft(){
  const payload = {owner:user.id, title:draft.header.projectName||"", content:draft,
                   updated_at:new Date().toISOString()};
  let error;
  if(draftId){ ({error} = await sb.from("drafts").update(payload).eq("id", draftId)); }
  else {
    const r = await sb.from("drafts").insert(payload).select("id").single();
    error = r.error; if(r.data) draftId = r.data.id;
  }
  $("saveStatus").textContent = error ? "保存失敗" : "草稿已自動保存";
  if(error) toast("草稿保存失敗：" + error.message);
}

/* ---------- 編輯畫面 ---------- */
function renderForms(){
  document.querySelectorAll(".company-input,.plant-input").forEach(el=>{
    el.value = draft.header[el.dataset.header] || ""; });
  const headOrder = [["estimateNo","發包單號"],["designer","設計者"],["startDate","預定開工"],
    ["projectName","工程名稱"],["finishDate","預定完工"],["location","工程地點"],
    ["phone","電話"],["date","日期"]];
  $("headerForm").innerHTML = headOrder.map(([k,label]) =>
    `<label class="head-field${k==="projectName"||k==="location"?" wide":""}"><span>${label}</span><input data-header="${k}" value="${esc(draft.header[k])}"${k==="phone"?' class="phone"':""}></label>`).join("");
  $("footerForm").innerHTML =
    FOOTER_FIELDS.map(([k,label]) =>
      `<label class="foot-field"><span>${label}：</span><input data-footer="${k}" value="${esc(draft.footer[k])}"></label>`).join("")
    + `<div class="rate-fields">` +
      [["misc","雜項材料"],["safety","環安衛"],["management","管理利潤/保險"]]
      .map(([k,label]) =>
        `<label>${label} <input data-rate="${k}" type="number" step="1" min="0" value="${Math.round(draft.rates[k]*100)}">%</label>`).join("")
      + `</div>`;
  document.querySelectorAll("[data-header]").forEach(el => el.oninput = () => {
    draft.header[el.dataset.header] = el.value; queueSave(); });
  document.querySelectorAll("[data-footer]").forEach(el => el.oninput = () => {
    draft.footer[el.dataset.footer] = el.value; queueSave(); });
  document.querySelectorAll("[data-rate]").forEach(el => el.oninput = () => {
    draft.rates[el.dataset.rate] = (Number(el.value)||0)/100; renderTotals(); queueSave(); });
  $("selectedEquipment").textContent = draft.equipment
    ? `已選設備：${draft.equipment.name}（${draft.workType}）` : "";
  renderNote();
}
function renderNote(){
  const lines = ["（以上報價需包含工具準備、配合試車、安",
                 "全防護措施連工帶料製作及安裝及配合夜",
                 "間加班費用）"];
  $("noteTable").innerHTML = colgroup() + lines.map((line,i)=>{
    const border = i===0 ? "border-bottom:none" : i===2 ? "border-top:none"
      : "border-top:none;border-bottom:none";
    return `<tr><td colspan="2" class="note-cell" style="${border}">${line}</td><td></td><td></td><td></td><td></td><td></td></tr>`;
  }).join("");
}
function colgroup(){
  const cols=[4.88,37,4.88,4.88,11,11,15.5], sum=cols.reduce((a,b)=>a+b,0);
  return "<colgroup>"+cols.map(w=>`<col style="width:${(w/sum*100).toFixed(2)}%">`).join("")+"</colgroup>";
}
function renderTable(kind){
  const rows = kind==="material" ? draft.materialRows : draft.laborRows;
  const el = $(kind==="material" ? "materialTable" : "laborTable");
  const section = kind==="material" ? ["一","發包材料"] : ["二","發包工資"];
  el.innerHTML = colgroup() +
    (kind==="material" ? `<tr class="col-head"><th>項目</th><th>名稱</th><th>單位</th><th>數量</th><th>單價</th><th>總價</th><th>備註</th></tr>` : "") +
    `<tr class="section-row"><td class="center">${section[0]}</td><td>${section[1]}</td><td></td><td></td><td></td><td></td><td></td></tr>` +
    rows.map((r,i) => `<tr>
      <td class="center item-cell"><span>${i+1}</span>
        <span class="row-ops"><button data-copy="${kind}:${i}" title="複製列">複製</button><button data-del="${kind}:${i}" title="刪除列">✕</button></span></td>
      <td class="namecell" data-pick="${kind}:${i}" title="點選選擇項目">${r.name ? esc(r.name) : '<span class="placeholder">點此選擇…</span>'}</td>
      <td class="center">${esc(r.unit)}</td>
      <td class="center"><input data-qty="${kind}:${i}" type="number" min="0" step="any" value="${esc(r.qty)}" aria-label="數量"></td>
      <td class="num">${r.name ? fmt(r.price) : ""}</td>
      <td class="num">${r.name && r.qty!=="" ? fmt(rowTotal(r)) : ""}</td>
      <td><input data-remark="${kind}:${i}" value="${esc(r.remark)}" aria-label="備註"></td></tr>`).join("");
  el.querySelectorAll("[data-pick]").forEach(td => td.onclick = () => {
    const [k,i] = td.dataset.pick.split(":"); openDropdown(k, Number(i), td); });
  const bindCell = (sel, field) => el.querySelectorAll(sel).forEach(inp => {
    inp.oninput = () => {
      const [k,i] = inp.dataset[field].split(":");
      const row=(k==="material"?draft.materialRows:draft.laborRows)[i];
      row[field==="qty"?"qty":"remark"] = inp.value;
      if(field==="qty"){ renderTotals();
        inp.closest("tr").children[5].textContent = row.name&&row.qty!==""?fmt(rowTotal(row)):""; }
      queueSave(); };
    inp.onclick = (e) => { if(matchMedia("(max-width:700px)").matches && !document.body.classList.contains("zoom-edit")){
      e.preventDefault(); inp.blur(); openCellEditor(inp, field); } };
  });
  bindCell("[data-qty]","qty"); bindCell("[data-remark]","remark");
  el.querySelectorAll("[data-del]").forEach(btn => btn.onclick = () => {
    const [k,i] = btn.dataset.del.split(":");
    (k==="material"?draft.materialRows:draft.laborRows).splice(Number(i),1);
    renderTable(k); renderTotals(); queueSave(); });
  el.querySelectorAll("[data-copy]").forEach(btn => btn.onclick = () => {
    const [k,i] = btn.dataset.copy.split(":");
    const arr=(k==="material"?draft.materialRows:draft.laborRows);
    arr.splice(Number(i)+1,0,{...arr[Number(i)]});
    renderTable(k); renderTotals(); queueSave(); });
}
function openCellEditor(inp, field){
  const label = field==="qty" ? "數量" : "備註";
  openModal(`<h3>編輯${label}</h3>
    <input id="cellEditInput" ${field==="qty"?'type="number" min="0" step="any"':""}
      value="${esc(inp.value)}" style="width:100%;font-size:1.3em;padding:.5em">
    <div class="row gap" style="margin-top:.8em">
      <button class="primary grow" id="cellEditSave">確定</button>
      <button class="grow" id="cellEditCancel">取消</button></div>`);
  const box=$("cellEditInput"); box.focus(); box.select();
  $("cellEditCancel").onclick=closeModal;
  $("cellEditSave").onclick=()=>{ inp.value=box.value; inp.dispatchEvent(new Event("input")); closeModal(); };
  box.onkeydown=(e)=>{ if(e.key==="Enter") $("cellEditSave").click(); };
}
function renderTotals(){
  const c = calc();
  $("materialSubtotal").textContent = `小計:${fmt(c.material)}（含雜項材料 ${fmt(c.misc)}）`;
  $("laborSubtotal").textContent = `小計:${fmt(c.labor)}`;
  const detailPages = Math.max(1, Math.ceil((draft.materialRows.filter(r=>r.name).length +
    draft.laborRows.filter(r=>r.name).length + 12) / 26));
  $("pageInfo").textContent = `第 1 頁彙總＋明細 ${detailPages} 頁・共 ${detailPages+1} 頁（每頁 37 列，Letter 直式）`;
  $("totals").innerHTML =
    `<span>一 發包材料 <b>${fmt(c.material)}</b></span>` +
    `<span>二 發包工資 <b>${fmt(c.labor)}</b></span>` +
    `<span>三 職業安全衛生費 <b>${fmt(c.safety)}</b></span>` +
    `<span>四 管理利潤/工程保險 <b>${fmt(c.management)}</b></span>` +
    `<span class="grand">總計 <b>${fmt(c.total)}</b></span>`;
}
function renderAll(){ renderForms(); renderTable("material"); renderTable("labor");
  renderTotals(); renderEquipment(); renderCatalog(); renderOutputs(); }

/* ---------- 兩層下拉 ---------- */
let ddState = null;
function openDropdown(kind, index, anchor){
  ddState = {kind, index, category:null, focusIdx:-1};
  const dd = $("dropdown");
  const rect = anchor.getBoundingClientRect();
  const ddW = Math.min(560, innerWidth*0.96);
  dd.style.width = ddW + "px";
  dd.style.left = Math.max(4, Math.min(rect.left, innerWidth-ddW-4)) + "px";
  const below = innerHeight - rect.bottom;
  if(below < 340 && rect.top > below){ dd.style.top = "auto";
    dd.style.bottom = (innerHeight-rect.top+4) + "px"; }
  else { dd.style.bottom = "auto"; dd.style.top = (rect.bottom+4) + "px"; }
  dd.classList.remove("hidden");
  const items = catalog[kind];
  const cats = [...new Set(items.map(x=>x.category))];
  dd.innerHTML = `<div class="dd-head">
      <input id="ddSearch" class="grow" placeholder="跨分類搜尋…">
      <button id="ddClose">✕</button></div>
    <div class="dd-meta" id="ddMeta">${kind==="material"?"材料":"工資"}共 ${items.length} 項・${cats.length} 分類</div>
    <div class="dd-body" id="ddBody"></div>
    <div class="dd-foot"><button id="ddAdd">＋ 新增選項（存入單價資料庫）</button>
      <div id="ddAddForm" class="hidden"></div></div>`;
  $("ddClose").onclick = closeDropdown;
  $("ddSearch").oninput = () => renderDropdownBody($("ddSearch").value.trim());
  $("ddSearch").onkeydown = (e) => {
    const rows=[...$("ddBody").querySelectorAll("[data-id]")];
    if(e.key==="ArrowDown"||e.key==="ArrowUp"){ e.preventDefault();
      ddState.focusIdx = Math.max(0, Math.min(rows.length-1,
        ddState.focusIdx + (e.key==="ArrowDown"?1:-1)));
      rows.forEach((r,i)=>r.classList.toggle("dd-focus", i===ddState.focusIdx));
      if(rows[ddState.focusIdx]) rows[ddState.focusIdx].scrollIntoView({block:"nearest"});
    } else if(e.key==="Enter" && rows[ddState.focusIdx]){ rows[ddState.focusIdx].click(); }
  };
  $("ddAdd").onclick = () => addOptionForm(kind, index);
  renderDropdownBody("");
  if(matchMedia("(min-width:701px)").matches) $("ddSearch").focus();
}
function closeDropdown(){ $("dropdown").classList.add("hidden"); ddState = null; }
document.addEventListener("click", (e) => {
  if(ddState && !$("dropdown").contains(e.target) &&
     !e.target.closest("[data-pick]")) closeDropdown();
});
document.addEventListener("keydown", (e) => { if(e.key==="Escape"){ closeDropdown(); closeModal(); }});
function ddItemHtml(x, showCat){
  return `<div class="dd-item" data-id="${x.id}"><span>${esc(x.name)}
    ${showCat?`<br><span class="muted small">${esc(x.category)}</span>`:""}</span>
    <span>${esc(x.unit)}・${Number(x.price)===0?"待定價":fmt(x.price)}</span></div>`;
}
function renderDropdownBody(keyword){
  const {kind} = ddState; const items = catalog[kind]; const body = $("ddBody");
  ddState.focusIdx = -1;
  if(keyword){
    const hits = items.filter(x => (x.name+x.category).includes(keyword));
    $("ddMeta").textContent = `跨分類搜尋「${keyword}」：${hits.length} 項`;
    body.innerHTML = hits.map(x=>ddItemHtml(x,true)).join("")
      || `<div class="dd-item">查無項目</div>`;
  } else {
    const cats = [...new Set(items.map(x=>x.category))];
    $("ddMeta").textContent = `${kind==="material"?"材料":"工資"}共 ${items.length} 項・${cats.length} 分類`;
    body.innerHTML = cats.map(c => {
      const list = items.filter(x=>x.category===c);
      const open = ddState.category===c;
      return `<div class="dd-cat" data-cat="${esc(c)}"><span>${open?"▾":"▸"} ${esc(c)}</span>
        <span class="muted">${list.length} 項</span></div>` +
        (open ? list.map(x=>ddItemHtml(x,false)).join("") : "");
    }).join("");
    body.querySelectorAll("[data-cat]").forEach(el => el.onclick = () => {
      ddState.category = ddState.category===el.dataset.cat ? null : el.dataset.cat;
      renderDropdownBody(""); });
  }
  body.querySelectorAll("[data-id]").forEach(el => el.onclick = () => {
    const item = catalog[kind].find(x=>x.id===Number(el.dataset.id));
    pickItem(kind, ddState.index, item); closeDropdown(); });
}
function pickItem(kind, index, item){
  const rows = kind==="material" ? draft.materialRows : draft.laborRows;
  rows[index] = {name:item.name, unit:item.unit, price:Number(item.price),
    qty:rows[index].qty, remark:autoRemark(kind,item), category:item.category};
  renderTable(kind); renderTotals(); queueSave();
}
function addOptionForm(kind, index){
  const form = $("ddAddForm");
  form.classList.remove("hidden");
  form.innerHTML = `<div class="dd-add-grid">
    <label>分類<input id="aoCat"></label><label>名稱<input id="aoName"></label>
    <label>單位<input id="aoUnit"></label>
    <label>單價<input id="aoPrice" type="number" min="0"></label></div>
    <div class="row gap"><button class="primary grow" id="aoSave">存入資料庫並選用</button>
    <button class="grow" id="aoCancel">取消</button></div>`;
  $("aoCancel").onclick = () => form.classList.add("hidden");
  $("aoSave").onclick = async () => {
    const item = {kind, category:$("aoCat").value.trim(), name:$("aoName").value.trim(),
      unit:$("aoUnit").value.trim(), base_price:Number($("aoPrice").value)||0,
      markup:1, price:Number($("aoPrice").value)||0, sort_order:9999};
    if(!item.category || !item.name){ toast("分類與名稱不可空白"); return; }
    const {data, error} = await sb.from("price_items").insert(item).select().single();
    if(error){ toast("新增失敗（需管理員權限）：" + error.message); return; }
    catalog[kind].push(data); pickItem(kind, index, data); closeDropdown();
  };
}
/* ---------- Modal ---------- */
function openModal(html){ $("modalCard").innerHTML = html; $("modal").classList.remove("hidden"); }
function closeModal(){ $("modal").classList.add("hidden"); }
$("modal").addEventListener("click", (e)=>{ if(e.target===$("modal")) closeModal(); });

/* ---------- 選設備 ---------- */
$("pickEquipmentBtn").onclick = () => {
  openModal(`<h3>選設備</h3>
    <input id="peSearch" placeholder="搜尋設備（輥／轆皆可）" style="width:100%">
    <div id="peList" style="max-height:40vh;overflow-y:auto;margin:.6em 0"></div>
    <label>工作類型<select id="peWork">
      <option>新增安裝</option><option>更換</option><option>拆除</option><option>維修拆裝</option>
    </select></label>
    <p class="muted" id="peChosen">尚未選擇</p>
    <div class="row gap"><button class="primary grow" id="peApply">套用並帶工程名稱</button>
    <button class="grow" id="peAddRow">套用＋加拆裝工資列</button>
    <button id="peCancel">取消</button></div>`);
  let chosen = null;
  const renderList = () => {
    const kw = $("peSearch").value.trim();
    const hits = equipment.filter(e => !kw || e.name.includes(kw) ||
      (e.aliases||[]).some(a=>a.includes(kw))).slice(0,100);
    $("peList").innerHTML = hits.map(e =>
      `<div class="dd-item" data-eid="${e.id}"><span>${esc(e.name)}</span>
       <span class="muted small">${esc(e.area)}</span></div>`).join("");
    $("peList").querySelectorAll("[data-eid]").forEach(el => el.onclick = () => {
      chosen = equipment.find(e=>e.id===Number(el.dataset.eid));
      $("peChosen").textContent = `已選：${chosen.name}（${chosen.area}）`; });
  };
  $("peSearch").oninput = renderList; renderList();
  $("peCancel").onclick = closeModal;
  const apply = (addRow) => {
    if(!chosen){ toast("請先選設備"); return; }
    const work = $("peWork").value;
    draft.equipment = {id:chosen.id, name:chosen.name, area:chosen.area};
    draft.workType = work;
    const suffix = {"新增安裝":"安裝工程","更換":"更換工程","拆除":"拆除工程",
                    "維修拆裝":"維修拆裝工程"}[work];
    draft.header.projectName = chosen.name + suffix;
    if(addRow){
      const map = {"新增安裝":"設備安裝","更換":"設備更換","拆除":"設備拆除",
                   "維修拆裝":"設備拆裝"};
      const base = catalog.labor.find(x=>x.category==="設備拆裝" && x.name===map[work]);
      draft.laborRows.push({name:chosen.name+work.replace("新增",""), unit:base?base.unit:"台",
        price:base?Number(base.price):0, qty:1, remark:"設備本體廠內提供", category:"設備拆裝"});
    }
    closeModal(); renderAll(); queueSave();
  };
  $("peApply").onclick = () => apply(false);
  $("peAddRow").onclick = () => apply(true);
};
function addRow(kind){
  (kind==="material"?draft.materialRows:draft.laborRows).push(blankRow());
  renderTable(kind); renderTotals(); queueSave();

}
$("addMaterialBtn").onclick = () => addRow("material");
$("addLaborBtn").onclick = () => addRow("labor");
$("zoomBtn").onclick = () => {
  const on=document.body.classList.toggle("zoom-edit");
  $("zoomBtn").textContent = on ? "符合寬度" : "放大編輯";
  $("zoomBtn").setAttribute("aria-pressed", on);
};
$("clearBtn").onclick = () => {
  openModal(`<h3>清空重填</h3><p>確定清空目前估價單草稿？此動作無法復原。</p>
    <div class="row gap"><button class="danger grow" id="clearYes">確定清空</button>
    <button class="grow" id="clearNo">取消</button></div>`);
  $("clearNo").onclick = closeModal;
  $("clearYes").onclick = () => { draft = defaultDraft(); closeModal(); renderAll(); queueSave(); };
};

/* ---------- Tabs ---------- */
$("tabs").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-tab]"); if(!btn) return;
  document.querySelectorAll("#tabs button").forEach(b=>b.classList.toggle("active", b===btn));
  ["estimate","equipment","catalog","outputs"].forEach(t =>
    $("tab-"+t).classList.toggle("hidden", t!==btn.dataset.tab));
  $("addMaterialBtn").parentElement.classList.toggle("hidden", btn.dataset.tab!=="estimate");
});

/* ---------- 設備資料庫 ---------- */
function renderEquipment(){
  const areas = [...new Set(equipment.map(e=>e.area))];
  const tags = [...new Set(equipment.flatMap(e=>e.pipeline_tags||[]))];
  $("equipArea").innerHTML = `<option value="">全部大區</option>` +
    areas.map(a=>`<option>${esc(a)}</option>`).join("");
  $("equipTag").innerHTML = `<option value="">全部管線類別</option>` +
    tags.map(t=>`<option>${esc(t)}</option>`).join("");
  const draw = () => {
    const kw = $("equipSearch").value.trim(), area = $("equipArea").value,
          tag = $("equipTag").value;
    const hits = equipment.filter(e =>
      (!area || e.area===area) && (!tag || (e.pipeline_tags||[]).includes(tag)) &&
      (!kw || e.name.includes(kw) || (e.aliases||[]).some(a=>a.includes(kw))));
    $("equipCount").textContent = `共 ${equipment.length} 台，顯示 ${hits.length} 台`;
    $("equipList").innerHTML = hits.slice(0,300).map(e => `<div class="item-card">
      <h3>${esc(e.name)} ${e.inferred?'<span class="badge-inferred">推論，待確認</span>':""}</h3>
      <div class="muted small">${esc(e.area)}${e.subsystem?"／"+esc(e.subsystem):""}</div>
      ${e.plant_no?`<div>廠內編號：${esc(e.plant_no)}</div>`:""}
      ${e.spec?`<div>規格：${esc(e.spec)}</div>`:""}
      ${e.weight?`<div>重量：${esc(e.weight)}</div>`:""}
      ${e.pipe_size?`<div>接管尺寸：${esc(e.pipe_size)}</div>`:""}
      ${e.note?`<div class="muted">${esc(e.note)}</div>`:""}
      <div>${(e.pipeline_tags||[]).map(t=>`<span class="tag">${esc(t)}</span>`).join("")}</div>
      ${profile.role==="admin"?`<button data-editequip="${e.id}">編輯</button>
      <button data-delequip="${e.id}" class="danger">刪除</button>`:""}
      </div>`).join("");
    $("equipList").querySelectorAll("[data-editequip]").forEach(b =>
      b.onclick = () => editEquipment(Number(b.dataset.editequip)));
    $("equipList").querySelectorAll("[data-delequip]").forEach(b =>
      b.onclick = async () => {
        if(!confirm("確定刪除這台設備？")) return;
        const {error} = await sb.from("equipment").delete().eq("id", b.dataset.delequip);
        if(error){ toast("刪除失敗："+error.message); return; }
        equipment = equipment.filter(e=>e.id!==Number(b.dataset.delequip)); draw();
      });
  };
  ["equipSearch","equipArea","equipTag"].forEach(id => $(id).oninput = draw);
  draw();
}
function editEquipment(id){
  const e = id ? equipment.find(x=>x.id===id)
    : {area:"",subsystem:"",name:"",aliases:[],plant_no:"",spec:"",weight:"",
       pipe_size:"",note:"",pipeline_tags:[],inferred:false,sort_order:9999};
  openModal(`<h3>${id?"編輯":"新增"}設備</h3>
    ${[["area","大區"],["subsystem","製程段"],["name","名稱"],["plant_no","廠內編號"],
       ["spec","規格"],["weight","重量"],["pipe_size","接管尺寸"],["note","備註"]]
      .map(([k,l])=>`<label>${l}<input id="ee_${k}" value="${esc(e[k]||"")}"></label>`).join("")}
    <label>別名（逗號分隔）<input id="ee_aliases" value="${esc((e.aliases||[]).join(","))}"></label>
    <label>管線標籤（逗號分隔）<input id="ee_tags" value="${esc((e.pipeline_tags||[]).join(","))}"></label>
    <label><input type="checkbox" id="ee_inferred" ${e.inferred?"checked":""}> 推論，待確認</label>
    <div class="row gap"><button class="primary grow" id="eeSave">儲存</button>
    <button id="eeCancel" class="grow">取消</button></div>`);
  $("eeCancel").onclick = closeModal;
  $("eeSave").onclick = async () => {
    const rec = {aliases:$("ee_aliases").value.split(",").map(s=>s.trim()).filter(Boolean),
      pipeline_tags:$("ee_tags").value.split(",").map(s=>s.trim()).filter(Boolean),
      inferred:$("ee_inferred").checked, updated_at:new Date().toISOString()};
    ["area","subsystem","name","plant_no","spec","weight","pipe_size","note"]
      .forEach(k => rec[k] = $("ee_"+k).value.trim());
    if(!rec.area || !rec.name){ toast("大區與名稱不可空白"); return; }
    const q = id ? sb.from("equipment").update(rec).eq("id",id).select().single()
                 : sb.from("equipment").insert({...rec, sort_order:9999}).select().single();
    const {data, error} = await q;
    if(error){ toast("儲存失敗："+error.message); return; }
    if(id) equipment[equipment.findIndex(x=>x.id===id)] = data; else equipment.push(data);
    closeModal(); renderEquipment();
  };
}
$("addEquipBtn").onclick = () => editEquipment(null);

/* ---------- 單價資料庫 ---------- */
function renderCatalog(){
  const kind = $("catalogKind").value;
  const cats = [...new Set(catalog[kind].map(x=>x.category))];
  $("catalogCategory").innerHTML = `<option value="">全部分類</option>` +
    cats.map(c=>`<option>${esc(c)}</option>`).join("");
  document.querySelector('[data-kind="material"]').textContent = `材料（${catalog.material.length}）`;
  document.querySelector('[data-kind="labor"]').textContent = `工資（${catalog.labor.length}）`;
  $("catalogNote").textContent = kind==="labor"
    ? "工資單價依公司規定（新屋廠設計組不銹鋼配管基準工資 2019/08/05），可修改，但不輕易更新。"
    : `材料共 ${catalog.material.length} 筆；工資共 ${catalog.labor.length} 筆。`;
  const draw = () => {
    const kw = $("catalogSearch").value.trim(), cat = $("catalogCategory").value;
    const hits = catalog[kind].filter(x =>
      (!cat || x.category===cat) && (!kw || (x.name+x.category).includes(kw)));
    $("catalogList").innerHTML = hits.slice(0,300).map(x => `<div class="item-card">
      <h3>${esc(x.name)}</h3>
      <div class="muted small">${esc(x.category)}</div>
      <div>${esc(x.unit)}　單價 <b>${fmt(x.price)}</b>
        <span class="muted small">（基礎 ${fmt(x.base_price)} × ${x.markup}）</span></div>
      ${profile.role==="admin"?`<button data-editcat="${x.id}">編輯</button>
      <button data-delcat="${x.id}" class="danger">刪除</button>`:""}
      </div>`).join("");
    $("catalogList").querySelectorAll("[data-editcat]").forEach(b =>
      b.onclick = () => editCatalog(kind, Number(b.dataset.editcat)));
    $("catalogList").querySelectorAll("[data-delcat]").forEach(b =>
      b.onclick = async () => {
        if(!confirm("確定刪除這個項目？")) return;
        const {error} = await sb.from("price_items").delete().eq("id", b.dataset.delcat);
        if(error){ toast("刪除失敗："+error.message); return; }
        catalog[kind] = catalog[kind].filter(x=>x.id!==Number(b.dataset.delcat)); draw();
      });
  };
  ["catalogSearch","catalogCategory"].forEach(id => $(id).oninput = draw);
  draw();
}
$("catalogKind").onchange = renderCatalog;
document.querySelectorAll("#catalogKindSeg button").forEach(b=>b.onclick=()=>{
  document.querySelectorAll("#catalogKindSeg button").forEach(x=>x.classList.toggle("active",x===b));
  $("catalogKind").value=b.dataset.kind; renderCatalog(); });
function editCatalog(kind, id){
  const x = id ? catalog[kind].find(v=>v.id===id)
    : {category:"",name:"",unit:"",base_price:0,markup:1,price:0};
  openModal(`<h3>${id?"編輯":"新增"}${kind==="material"?"材料":"工資"}項目</h3>
    <label>分類<input id="ec_category" value="${esc(x.category)}"></label>
    <label>名稱<input id="ec_name" value="${esc(x.name)}"></label>
    <label>單位<input id="ec_unit" value="${esc(x.unit)}"></label>
    <label>基礎單價<input id="ec_base" type="number" min="0" step="any" value="${x.base_price}"></label>
    <label>加權倍數<input id="ec_markup" type="number" min="0" step="any" value="${x.markup}"></label>
    <label>計價單價<input id="ec_price" type="number" min="0" step="any" value="${x.price}"></label>
    <div class="row gap"><button class="primary grow" id="ecSave">儲存</button>
    <button id="ecCancel" class="grow">取消</button></div>`);
  const recalc = () => { $("ec_price").value =
    Math.ceil((Number($("ec_base").value)||0) * (Number($("ec_markup").value)||0)); };
  $("ec_base").oninput = recalc; $("ec_markup").oninput = recalc;
  $("ecCancel").onclick = closeModal;
  $("ecSave").onclick = async () => {
    const rec = {kind, category:$("ec_category").value.trim(), name:$("ec_name").value.trim(),
      unit:$("ec_unit").value.trim(), base_price:Number($("ec_base").value)||0,
      markup:Number($("ec_markup").value)||1, price:Number($("ec_price").value)||0,
      updated_at:new Date().toISOString()};
    if(!rec.category || !rec.name){ toast("分類與名稱不可空白"); return; }
    if(rec.markup<=0){ toast("加權倍數必須大於 0"); return; }
    const q = id ? sb.from("price_items").update(rec).eq("id",id).select().single()
                 : sb.from("price_items").insert({...rec, sort_order:9999}).select().single();
    const {data, error} = await q;
    if(error){ toast("儲存失敗："+error.message); return; }
    if(id) catalog[kind][catalog[kind].findIndex(v=>v.id===id)] = data;
    else catalog[kind].push(data);
    closeModal(); renderCatalog();
  };
}
$("addCatalogBtn").onclick = () => editCatalog($("catalogKind").value, null);

/* ---------- 成品管理 ---------- */
let outputs = [];
async function renderOutputs(){
  const {data, error} = await sb.from("finished_products").select("*")
    .eq("owner", user.id).order("created_at",{ascending:false});
  outputs = error ? [] : data;
  const draw = () => {
    const kw = $("outputSearch").value.trim(), kind = $("outputKind").value;
    const hits = outputs.filter(o => (!kind || o.kind===kind) &&
      (!kw || (o.filename+o.project_name).includes(kw)));
    $("outputCount").textContent = `共 ${outputs.length} 筆成品`;
    $("outputList").innerHTML = hits.map(o => `<div class="item-card">
      <h3>${esc(o.filename)}</h3>
      <div class="muted small">${o.kind.toUpperCase()}・${new Date(o.created_at).toLocaleString("zh-TW")}</div>
      <div>工程：${esc(o.project_name||"")}　總計：${fmt(o.total)}${o.pages?`　${o.pages} 頁`:""}</div>
      ${o.draft_snapshot?`<button data-loadout="${o.id}">載入修改</button>
        <button data-redl="${o.id}">重新下載</button>`:""}
      <button data-info="${o.id}">查看資訊</button>
      <button data-delout="${o.id}" class="danger">刪除</button></div>`).join("");
    $("outputList").querySelectorAll("[data-loadout]").forEach(b => b.onclick = () => {
      if(!confirm("載入成品將覆寫目前草稿，確定？")) return;
      const o = outputs.find(v=>v.id===b.dataset.loadout);
      draft = Object.assign(defaultDraft(), o.draft_snapshot);
      renderAll(); queueSave();
      document.querySelector('[data-tab="estimate"]').click();
    });
    $("outputList").querySelectorAll("[data-info]").forEach(b => b.onclick = () => {
      const o = outputs.find(v=>v.id===b.dataset.info);
      openModal(`<h3>成品資訊</h3><p>檔名：${esc(o.filename)}<br>工程：${esc(o.project_name||"")}<br>
        發包單號：${esc(o.estimate_no||"")}<br>類型：${o.kind.toUpperCase()}<br>
        總計：${fmt(o.total)}${o.pages?`<br>頁數：${o.pages}`:""}<br>
        產出時間：${new Date(o.created_at).toLocaleString("zh-TW")}</p>
        <button class="primary" onclick="document.getElementById('modal').classList.add('hidden')">關閉</button>`);
    });
    $("outputList").querySelectorAll("[data-redl]").forEach(b => b.onclick = () => {
      const o = outputs.find(v=>v.id===b.dataset.redl);
      if(!confirm("載入成品快照並重新下載？目前草稿將被覆寫。")) return;
      draft = Object.assign(defaultDraft(), o.draft_snapshot); renderAll(); queueSave();
      document.querySelector('[data-tab="estimate"]').click();
      if(o.kind==="excel") $("excelBtn").click(); else openPreview();
    });
    $("outputList").querySelectorAll("[data-delout]").forEach(b => b.onclick = async () => {
      if(!confirm("確定刪除這筆成品？")) return;
      const {error} = await sb.from("finished_products").delete().eq("id", b.dataset.delout);
      if(error){ toast("刪除失敗："+error.message); return; }
      renderOutputs();
    });
  };
  ["outputSearch","outputKind"].forEach(id => $(id).oninput = draw);
  draw();
}
async function recordOutput(kind, filename, pages){
  const c = calc();
  const {error} = await sb.from("finished_products").insert({
    owner:user.id, filename, project_name:draft.header.projectName,
    estimate_no:draft.header.estimateNo, kind, total:c.total, pages:pages||null,
    storage_path:null, draft_snapshot:JSON.parse(JSON.stringify(draft))});
  if(error) toast("成品記錄失敗："+error.message);
  else renderOutputs();
}

/* ---------- 輸出（格式凍結：Letter、37列、欄寬、列高20、標楷體） ---------- */
const COLS = [4.88,37,4.88,4.88,11,11,15.5];
const NOTE_LINES = ["（以上報價需包含工具準備、配合試車、安",
                    "全防護措施連工帶料製作及安裝及配合夜",
                    "間加班費用）"];
function detailRows(){
  const c = calc(); const rows = [];
  const push = (cells, cls="") => rows.push({cells, cls});
  push(["一","發包材料","","","","",""], "section");
  draft.materialRows.forEach((r,i) => { if(r.name)
    push([i+1, r.name, r.unit, r.qty, fmt(r.price), fmt(rowTotal(r)), r.remark]); });
  push([draft.materialRows.filter(r=>r.name).length+1, "雜項材料", "式", 1,
        fmt(c.misc), fmt(c.misc), `${Math.round(draft.rates.misc*100)}%`]);
  push(["", `小計:${fmt(c.material)}`, "", "", "", "", ""], "subtotal");
  push(["二","發包工資","","","","",""], "section");
  draft.laborRows.forEach((r,i) => { if(r.name)
    push([i+1, r.name, r.unit, r.qty, fmt(r.price), fmt(rowTotal(r)), r.remark]); });
  NOTE_LINES.forEach((line,i) => rows.push({note:line, noteIndex:i}));
  push(["", `小計:${fmt(c.labor)}`, "", "", "", "", ""], "subtotal");
  push(["三","職業安全衛生費","","","","",""], "section");
  push(["","（含工安人員、環安衛生設施環境清理）","","","","",""]);
  push([1,"環安衛費用","式",1,fmt(c.safety),fmt(c.safety),
        `${Math.round(draft.rates.safety*100)}%`]);
  push(["四","管理利潤/工程保險","式",1,fmt(c.management),fmt(c.management),
        `${Math.round(draft.rates.management*100)}%`]);
  rows.push({blankTotal:true});
  return rows;
}
function summaryRows(){
  const c = calc();
  const rows = [
    {cells:["壹","配管及配電工程","","","","",""], cls:"section"},
    {cells:["一","發包材料","式",1,fmt(c.material),fmt(c.material),""]},
    {cells:["二","發包工資","式",1,fmt(c.labor),fmt(c.labor),""]},
    {cells:["三","職業安全衛生費","式",1,fmt(c.safety),fmt(c.safety),
            `${Math.round(draft.rates.safety*100)}%`]},
    {cells:["四","管理利潤/工程保險","式",1,fmt(c.management),fmt(c.management),
            `${Math.round(draft.rates.management*100)}%`]},
    {blankTotal:true}];
  while(rows.length < 26) rows.push({cells:["","","","","","",""]});
  return rows;
}
function paginate(rows){
  const pages = []; let cur = [];
  for(const r of rows){
    if(cur.length === 26){ pages.push(cur); cur = []; }
    if(cur.length === 25 && r.cls === "section"){ pages.push(cur); cur = []; }
    cur.push(r);
  }
  if(cur.length) pages.push(cur);
  return pages.map(p => { while(p.length<26) p.push({cells:["","","","","","",""]}); return p; });
}
function shrinkStyle(text, colWidth){
  const len = String(text??"").length;
  const fit = Math.floor(colWidth * 1.9);
  if(len <= fit) return "";
  return `font-size:${Math.max(7, 11*fit/len).toFixed(1)}pt;`;
}
function rowHtml(r){
  if(r.note !== undefined){
    const border = r.noteIndex===0 ? "border-bottom:none"
      : r.noteIndex===2 ? "border-top:none" : "border-top:none;border-bottom:none";
    return `<tr><td colspan="2" class="note-cell" style="${border}">${esc(r.note)}</td>
      <td></td><td></td><td></td><td></td><td></td></tr>`;
  }
  if(r.blankTotal){
    const c = calc();
    return `<tr><td></td><td class="center">以 下 空 白</td><td></td><td></td>
      <td class="right">總計</td><td class="right">${fmt(c.total)}</td>
      <td>一+二+三+四</td></tr>`;
  }
  const cells = r.cells;
  return "<tr>" + cells.map((v,i) => {
    const cls = i===0||i===2||i===3 ? "center" : i===4||i===5 ? "right" : "";
    const slash = (i===4||i===5) && cells[1] && (v==="0"||v===0)
      ? "background:linear-gradient(to top right,transparent calc(50% - .5px),#000 calc(50% - .5px),#000 calc(50% + .5px),transparent calc(50% + .5px));" : "";
    const shown = (i===4||i===5) && cells[1] && (v==="0"||v===0) ? "" : v;
    return `<td class="${cls} ${i===1||i===6?"wrap":""}"
      style="${shrinkStyle(v,COLS[i])}${slash}">${esc(shown)}</td>`;
  }).join("") + "</tr>";
}
function pageHtml(contentRows, pageNo, totalPages){
  const h = draft.header, f = draft.footer;
  const colgroup = "<colgroup>" + COLS.map(w =>
    `<col style="width:${(w/COLS.reduce((a,b)=>a+b,0)*100).toFixed(2)}%">`).join("") + "</colgroup>";
  return `<div class="page">
    <div class="header-block">
      <div class="company"><img src="${window.LOGO_DATA_URI}" alt="">${esc(h.company)}
        <span class="plant">${esc(h.plant)}</span></div>
      <div class="title">工程估價單
        <span class="pageno">第 ${pageNo} 頁 / 共 ${totalPages} 頁</span></div>
      <div class="hrow"><span>發包單號</span><span class="f">${esc(h.estimateNo)}</span>
        <span>設計者</span><span class="f">${esc(h.designer)}</span>
        <span>預定開工</span><span class="f">${esc(h.startDate)}</span></div>
      <div class="hrow"><span>工程名稱</span><span class="f" style="flex:2.2">${esc(h.projectName)}</span>
        <span>預定完工</span><span class="f">${esc(h.finishDate)}</span></div>
      <div class="hrow"><span>工程地點</span><span class="f" style="flex:2.2">${esc(h.location)}</span>
        <span>電話</span><span class="f phone">${esc(h.phone)}</span></div>
      <div class="hrow"><span>日期</span><span class="f">${esc(h.date)}</span></div>
    </div>
    <table>${colgroup}
      <tr><th>項目</th><th>名稱</th><th>單位</th><th>數量</th><th>單價</th><th>總價</th><th>備註</th></tr>
      ${contentRows.slice(0,26).map(rowHtml).join("")}
    </table>
    <div class="footer-block">
      <div class="footer-line">總價 新台幣 百 拾 萬 千 百 拾 元正NT$</div>
      <div class="footer-line">付款條件：${esc(f.paymentTerms)}</div>
      <div class="footer-line">廠商報價：${esc(f.vendorQuote)}　負責人：${esc(f.responsible)}</div>
      <div class="footer-line">地址：${esc(f.address)}　電話：${esc(f.footerPhone)}</div>
    </div></div>`;
}
function buildPages(){
  const detail = paginate(detailRows());
  const all = [summaryRows(), ...detail];
  return all.map((rows,i) => pageHtml(rows, i+1, all.length));
}
function scalePages(){
  document.querySelectorAll(".page").forEach(p => {
    const w = 612 * 96/72;
    const s = Math.min(1, (innerWidth-24)/w);
    p.style.transform = `scale(${s})`;
    p.style.marginBottom = `${-(792*96/72)*(1-s)}px`;
  });
}
const openPreview = () => {
  $("appView").classList.add("hidden");
  $("previewView").classList.remove("hidden");
  $("pages").innerHTML = buildPages().join("");
  scalePages();
};
$("previewBtn").onclick = openPreview;
$("printPdfBtn").onclick = openPreview;
$("backEditBtn").onclick = () => {
  $("previewView").classList.add("hidden");
  $("appView").classList.remove("hidden");
};
$("printBtn").onclick = () => window.print();
addEventListener("resize", scalePages);

function fileBase(){
  const name = (draft.header.projectName||"").replace(/[/\\:*?"<>|\r\n]/g,"").trim();
  return name ? `${name}_機械估價單` : "機械估價單";
}
function downloadBlob(blob, filename){
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = filename; a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href), 4000);
}
$("downloadPdfBtn").onclick = async () => {
  loading(true, "產生 PDF 中…");
  try{
    document.querySelectorAll(".page").forEach(p=>{p.style.transform="none";p.style.marginBottom="0";});
    const {jsPDF} = window.jspdf;
    const pdf = new jsPDF({unit:"pt", format:"letter", orientation:"portrait"});
    const pages = document.querySelectorAll(".page");
    for(let i=0;i<pages.length;i++){
      const canvas = await html2canvas(pages[i], {scale:2, backgroundColor:"#ffffff"});
      if(i>0) pdf.addPage("letter","portrait");
      pdf.addImage(canvas.toDataURL("image/png"), "PNG", 0, 0, 612, 792);
    }
    const filename = fileBase() + ".pdf";
    downloadBlob(pdf.output("blob"), filename);
    await recordOutput("pdf", filename, pages.length);
    toast("PDF 已下載並存入成品管理");
  }catch(err){ toast("PDF 產生失敗：" + err.message); }
  loading(false); scalePages();
};
$("excelBtn").onclick = async () => {
  loading(true, "產生 Excel 中…");
  try{
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("估價單明細", {
      pageSetup:{paperSize:1, orientation:"portrait", fitToPage:false}});
    COLS.forEach((w,i)=> ws.getColumn(i+1).width = w);
    const thin = {style:"thin", color:{argb:"FF000000"}};
    const border = {top:thin,left:thin,bottom:thin,right:thin};
    const font = {name:"標楷體", size:11};
    let rowNo = 0;
    const addRow = (cells, opts={}) => {
      rowNo++;
      const row = ws.getRow(rowNo); row.height = 20;
      cells.forEach((v,i) => {
        const cell = row.getCell(i+1);
        cell.value = v === "" ? null : v;
        cell.font = font; cell.border = border;
        cell.alignment = {vertical:"middle", wrapText:i===1||i===6,
          horizontal:[0,2,3].includes(i)?"center":[4,5].includes(i)?"right":"left"};
        if(opts.fill) cell.fill = {type:"pattern", pattern:"solid",
          fgColor:{argb:"FFD9E1EC"}};
        if(typeof v === "number" && i>=4) cell.numFmt = '#,##0';
      });
      return rowNo;
    };
    const h = draft.header, f = draft.footer;
    const allPages = [summaryRows(), ...paginate(detailRows())];
    allPages.forEach((content, pi) => {
      const start = rowNo + 1;
      addRow(["", h.company, "", "", "", "", h.plant]);
      ws.mergeCells(start,2,start,6);
      ws.getRow(start).getCell(2).font = {name:"標楷體", size:20};
      ws.getRow(start).getCell(2).alignment = {horizontal:"center", vertical:"middle"};
      addRow(["", "工程估價單", "", "", "", "", `第 ${pi+1} 頁 / 共 ${allPages.length} 頁`]);
      ws.mergeCells(start+1,2,start+1,6);
      ws.getRow(start+1).getCell(2).font = {name:"標楷體", size:16};
      ws.getRow(start+1).getCell(2).alignment = {horizontal:"center", vertical:"middle"};
      addRow(["發包單號", h.estimateNo, "設計者", h.designer, "預定開工", "", h.startDate]);
      addRow(["工程名稱", h.projectName, "", "", "預定完工", "", h.finishDate]);
      ws.mergeCells(start+3,2,start+3,4);
      addRow(["工程地點", h.location, "", "", "電話", "", h.phone]);
      ws.mergeCells(start+4,2,start+4,4);
      addRow(["日期", h.date, "", "", "", "", ""]);
      addRow(["項目","名稱","單位","數量","單價","總價","備註"]);
      content.slice(0,26).forEach(r => {
        if(r.note !== undefined){
          const rn = addRow([r.note,"","","","","",""], {fill:true});
          ws.mergeCells(rn,1,rn,2);
          const cell = ws.getRow(rn).getCell(1);
          cell.alignment = {horizontal:"left", vertical:"middle"};
          if(r.noteIndex>0) cell.border = {...border, top:{style:null}};
          if(r.noteIndex<2) cell.border = {...cell.border, bottom:{style:null}};
        } else if(r.blankTotal){
          addRow(["","以 下 空 白","","","總計",calc().total,"一+二+三+四"]);
        } else {
          const cells = r.cells.map((v,i) =>
            (i===3||i===4||i===5) && v!=="" && !isNaN(String(v).replace(/,/g,""))
              ? Number(String(v).replace(/,/g,"")) : v);
          const rn = addRow(cells);
          if(typeof cells[3]==="number" && typeof cells[4]==="number")
            ws.getRow(rn).getCell(6).value =
              {formula:`ROUND(D${rn}*E${rn},0)`, result:cells[5]};
        }
      });
      addRow(["總價 新台幣 百 拾 萬 千 百 拾 元正NT$","","","","","",""]);
      ws.mergeCells(rowNo,1,rowNo,7);
      addRow([`付款條件：${f.paymentTerms}`,"","","","","",""]);
      ws.mergeCells(rowNo,1,rowNo,7);
      addRow([`廠商報價：${f.vendorQuote}　負責人：${f.responsible}`,"","","","","",""]);
      ws.mergeCells(rowNo,1,rowNo,7);
      addRow([`地址：${f.address}　電話：${f.footerPhone}`,"","","","","",""]);
      ws.mergeCells(rowNo,1,rowNo,7);
      if(pi < allPages.length-1) ws.rowBreaks.push({id:rowNo, man:1});
    });
    try{
      const img = Uint8Array.from(atob(window.LOGO_DATA_URI.split(",")[1]), c=>c.charCodeAt(0)).buffer;
      const imgId = wb.addImage({buffer:img, extension:"png"});
      ws.addImage(imgId, {tl:{col:0,row:0}, ext:{width:34,height:34}});
    }catch(e){ /* logo 失敗不擋輸出 */ }
    const buf = await wb.xlsx.writeBuffer();
    const filename = fileBase() + ".xlsx";
    downloadBlob(new Blob([buf],
      {type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}), filename);
    await recordOutput("excel", filename, allPages.length);
    toast("Excel 已下載並存入成品管理");
  }catch(err){ toast("Excel 產生失敗：" + err.message); }
  loading(false);
};

/* ---------- 啟動 ---------- */
document.getElementById("authLogo").src = window.LOGO_DATA_URI;
const _sl=document.getElementById("sheetLogo"); if(_sl) _sl.src = window.LOGO_DATA_URI;
if("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(()=>{});
(async () => {
  const {data} = await sb.auth.getSession();
  if(data.session){ user = data.session.user; enterApp(); }
  else { loading(false); $("authView").classList.remove("hidden"); }
})();

const _msP=document.getElementById("manualSavePdfBtn");
if(_msP) _msP.onclick=()=>{ document.querySelector('[data-tab="estimate"]').click(); openPreview(); };
const _msE=document.getElementById("manualSaveExcelBtn");
if(_msE) _msE.onclick=()=>$("excelBtn").click();
