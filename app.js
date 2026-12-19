"use strict";
/* 工程估價單生成器 PWA 版：UI/UX、字型排版、操作模式、預覽、儲存
   與單機版一致；只允許差異：登入畫面、資料來源（Supabase）。 */
const SUPABASE_URL = "https://xdjsjjeoiyvntbxnsmdt.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_7zT9ql9MuVgC56hIRJQN5w_uIAlOZNu";
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmt = (n) => Math.round(Number(n) || 0).toLocaleString("zh-TW");
const roundHalfUp = (n) => Math.floor(Number(n) + 0.5);
const parseNonNeg = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; };
const pctText = (v) => String(Math.round(parseNonNeg(v) * 10000) / 100);
const isAdmin = () => profile && profile.role === "admin";

let user = null, profile = null, catalog = {material: [], labor: []}, equipment = [];
let draftId = null, headerDefaults = null;
let view = "estimate", preview = false, printNotice = "";
let sheetZoom = "fit", sheetScale = 1, showHelp = false;
let pdfBusy = false, excelBusy = false, importBusy = false;
let saveStatusText = "";
const saveTimers = {draft: null, catalog: null, equipment: null};

const EQUIP_FEE_NAMES = ["鷹架搭設", "堆高機", "吊車費用", "高空作業車費用"];
const WORK_TYPE_MAP = {
  "新增安裝": {laborName: "設備安裝", rowSuffix: "安裝"},
  "更換": {laborName: "設備更換", rowSuffix: "更換"},
  "拆除": {laborName: "設備拆除", rowSuffix: "拆除"},
  "維修拆裝": {laborName: "設備拆裝", rowSuffix: "拆裝"},
};
const WORK_TYPES = Object.keys(WORK_TYPE_MAP);
/* 單位編制（LEO 提供）：選設備時可選單位，用來區分多台同型設備；
   工資列名稱帶單位前綴（如「抄一 靴式壓榨安裝」），不選單位不帶前綴。 */
const UNIT_GROUPS = [
  {group: "紙車", units: ["抄一", "抄二", "抄三"]},
  {group: "製漿", units: ["漿一", "漿三"]},
  {group: "汽電", units: ["汽一", "汽二", "汽三"]},
  {group: "其他", units: ["調成", "環保", "沼氣能源", "原料", "加工"]},
];
const ALL_UNITS = UNIT_GROUPS.flatMap((g) => g.units);
const validUnit = (u) => ALL_UNITS.includes(u) ? u : "";
const equipmentRowName = (entry) => {
  const unit = validUnit(entry?.unit);
  const suffix = WORK_TYPE_MAP[entry?.workType]?.rowSuffix || "";
  return `${unit ? unit + " " : ""}${String(entry?.name || "").replaceAll("輥", "轆")}${suffix}`;
};
const NOTE_LINES = ["（以上報價需包含工具準備、配合試車、安",
                    "全防護措施連工帶料製作及安裝及配合夜",
                    "間加班費用）"];
const COLS = [4.88, 37, 4.88, 4.88, 11, 11, 15.5];
const COL_TOTAL = 89.14;
const COL_PCT = COLS.map((w) => (w / COL_TOTAL) * 100);
const OPS_COL_PX = 104;
const EDIT_COL_PCT = COL_PCT.map((pct) => (pct * (752 - OPS_COL_PX)) / 752);
const PAGE_CONTENT_ROWS = 27;

const blankRow = () => ({name: "", unit: "", price: 0, qty: "", remark: "", category: ""});
function todayStr(){
  const d = new Date(), p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function equipmentFeeRows(){
  return EQUIP_FEE_NAMES.map((n) => {
    const it = catalog.labor.find((x) => x.name === n);
    return it ? {name: it.name, unit: it.unit, price: Number(it.price), qty: "",
                 remark: "", category: it.category} : blankRow();
  });
}
/* 預帶文字來自 app_settings header_defaults（不寫死在程式碼）；
   設備費用 4 列＋2 空列，清空後亦然。 */
function defaultDraft(){
  const d = {
    header: {company: "", plant: "", estimateNo: "", designer: "", startDate: "",
             projectName: "", finishDate: "", location: "", phone: "", date: todayStr()},
    footer: {paymentTerms: "", vendorQuote: "", responsible: "", address: "", footerPhone: ""},
    rates: {misc: 0.10, miscLabor: 0.10, safety: 0.02, management: 0.10},
    materialRows: [blankRow(), blankRow(), blankRow()],
    laborRows: [...equipmentFeeRows(), blankRow(), blankRow()],
    miscLabor: "",
    equipmentList: [], equipment: null, workType: "",
    imported: false, importedFrom: "", priceMode: "original",
    defaultsApplied: true,
  };
  if(headerDefaults){
    Object.assign(d.header, headerDefaults.header || {});
    Object.assign(d.footer, headerDefaults.footer || {});
    if(!d.header.date) d.header.date = todayStr();
  }
  return d;
}
let draft = defaultDraft();
function normalizeDraft(parsed){
  const base = defaultDraft();
  const baseRates = {...base.rates}; /* Object.assign 會覆寫 base.rates，先留底 */
  const d = Object.assign(base, parsed || {});
  d.header = Object.assign({}, base.header, (parsed || {}).header || {});
  d.footer = Object.assign({}, base.footer, (parsed || {}).footer || {});
  d.rates = Object.assign({}, baseRates, (parsed || {}).rates || {});
  if(!Array.isArray(d.materialRows) || !d.materialRows.length) d.materialRows = base.materialRows;
  if(!Array.isArray(d.laborRows) || !d.laborRows.length) d.laborRows = base.laborRows;
  if(d.miscLabor === undefined || d.miscLabor === null) d.miscLabor = "";
  /* 零星工程改費率制（比照零星材料）：舊草稿無 rates.miscLabor 時，
     舊手填金額 >0 且工資明細合計 >0 則換算費率保留原金額；
     金額為空/0（或明細合計為 0 無法換算）則費率預設 10%。
     miscLabor 欄位保留相容舊快照，但不再參與計算。 */
  const savedMiscLaborRate = ((parsed || {}).rates || {}).miscLabor;
  if(!Number.isFinite(Number(savedMiscLaborRate)) || savedMiscLaborRate === null ||
     savedMiscLaborRate === "" || Number(savedMiscLaborRate) < 0){
    const oldAmount = parseNonNeg(d.miscLabor);
    const laborSum = d.laborRows.reduce((sum, r) => sum + rowTotal(r || {}), 0);
    d.rates.miscLabor = (oldAmount > 0 && laborSum > 0)
      ? oldAmount / laborSum : baseRates.miscLabor;
  } else {
    d.rates.miscLabor = Number(savedMiscLaborRate);
  }
  /* 多台設備：舊格式單一 equipment/workType 遷移為 equipmentList 清單 */
  if(!Array.isArray(d.equipmentList)) d.equipmentList = [];
  if(!d.equipmentList.length && d.equipment && d.equipment.name){
    d.equipmentList = [{...d.equipment, workType: d.workType || "更換"}];
  }
  d.equipmentList = d.equipmentList.filter((e) => e && e.name)
    .map((e) => ({...e, unit: validUnit(e.unit)})); /* 舊草稿無單位 → 不帶前綴 */
  const lastEquip = d.equipmentList[d.equipmentList.length - 1];
  d.equipment = lastEquip || null;
  d.workType = lastEquip ? (lastEquip.workType || "") : "";
  d.defaultsApplied = !!((parsed || {}).defaultsApplied);
  return d;
}
function draftHasContent(d){
  const canon = (x) => JSON.stringify({
    header: x.header, footer: x.footer, rates: x.rates, miscLabor: x.miscLabor,
    imported: x.imported, importedFrom: x.importedFrom, priceMode: x.priceMode,
    equipmentList: x.equipmentList || [],
    materialRows: x.materialRows, laborRows: x.laborRows});
  return canon(d) !== canon(defaultDraft());
}

/* ---------- 保存狀態：短（≤9字）工具列固定寬 9em，長訊息懸浮卡 ---------- */
function setSaveStatus(text){
  saveStatusText = text || "";
  const shown = saveStatusText || "草稿會自動保存";
  const long = shown.length > 9 ? shown : "";
  $("saveStatus").textContent = long ? " " : shown;
  const box = $("longStatus");
  if(long){
    box.innerHTML = `<p role="status">${esc(long)}</p>
      <button type="button" aria-label="關閉提示" id="longStatusClose">關閉</button>`;
    box.classList.remove("hidden");
    $("longStatusClose").onclick = () => setSaveStatus("");
  } else {
    box.classList.add("hidden");
    box.innerHTML = "";
  }
}
function loading(on, text){
  $("loading").classList.toggle("hidden", !on);
  if(text) $("loadingText").textContent = text;
}

/* ---------- 備註自動帶入（單機版關鍵字與優先序） ---------- */
function autoRemark(kind, item){
  const text = `${item.category || ""} ${item.name || ""}`;
  if(kind === "labor"){
    if((item.category || "").includes("銲口") || (item.name || "").includes("銲口"))
      return "含酸洗,不得以噴塗及拋光處理";
    return "";
  }
  if(text.includes("閥")) return "須提供材料證明";
  if(text.includes("鋼管")) return "允強、彰源";
  if(text.includes("螺栓") || /u[\s-]*bolt/i.test(text)) return "A2-70";
  const fitting = ["彎頭", "三通", "搭接短管", "法蘭", "大小頭", "立布",
                   "內牙接頭", "由任", "管帽", "卜申"];
  if(fitting.some((k) => text.includes(k))) return "需固融化、酸洗";
  return "";
}

/* ---------- 計算 ---------- */
function rowTotal(r){
  return Math.round(parseNonNeg(r.qty) * Math.round(parseNonNeg(r.price)));
}
function calc(){
  const matRows = draft.materialRows.reduce((s, r) => s + rowTotal(r), 0);
  const misc = Math.round(matRows * parseNonNeg(draft.rates.misc));
  const material = matRows + misc;
  const laborRows = draft.laborRows.reduce((s, r) => s + rowTotal(r), 0);
  const miscLaborAmount = Math.round(laborRows * parseNonNeg(draft.rates.miscLabor));
  const labor = laborRows + miscLaborAmount;
  const safety = Math.round(labor * parseNonNeg(draft.rates.safety));
  const management = Math.round(labor * parseNonNeg(draft.rates.management));
  return {matRows, misc, material, laborRows, miscLaborAmount, labor, safety, management,
          total: material + labor + safety + management};
}

/* ---------- fitCellText（sheetSpec.ts 移植：canvas 量測、0.25px 步進、最小 4px） ---------- */
const SHEET_FONT = `"DFKai-SB", "標楷體", "KaiTi", "LXGW WenKai TC", serif`;
let measureCtx;
function getMeasureCtx(){
  if(measureCtx !== undefined) return measureCtx;
  try{ measureCtx = document.createElement("canvas").getContext("2d"); }
  catch(e){ measureCtx = null; }
  return measureCtx;
}
function estimateWidth(text, size){
  let w = 0;
  for(const ch of text) w += (ch.codePointAt(0) ?? 0) > 0x2e7f ? size : size * 0.52;
  return w;
}
function fitCellText(text, availWidth, availHeight, opts){
  const base = 15;
  opts = opts || {};
  if(!text) return {fontSize: base, lineHeight: base * 1.35, lines: [""]};
  const spacing = opts.letterSpacing ?? 0;
  const ctx = getMeasureCtx();
  const measure = (t, size) => {
    let w;
    if(ctx){ ctx.font = `${size}px ${SHEET_FONT}`; w = ctx.measureText(t).width; }
    else w = estimateWidth(t, size);
    return w + spacing * Math.max(0, t.length - 1);
  };
  const wrap = (size) => {
    if(opts.noWrap) return text.split("\n");
    const lines = [];
    for(const segment of text.split("\n")){
      let line = "";
      for(const ch of segment){
        if(line && measure(line + ch, size) > availWidth){
          lines.push(line);
          line = ch === " " ? "" : ch;
        } else line += ch;
      }
      lines.push(line);
    }
    return lines;
  };
  const evaluate = (size) => {
    const lines = wrap(size);
    const lineHeight = size * (lines.length > 1 ? 1.2 : 1.35);
    return {fontSize: size, lineHeight, lines};
  };
  const fits = (r) =>
    r.lines.every((l) => measure(l, r.fontSize) <= availWidth + 0.01) &&
    r.lines.length * r.lineHeight <= availHeight + 0.01;
  const minSize = 4;
  const steps = Math.round((base - minSize) / 0.25);
  let lo = 0, hi = steps;
  if(fits(evaluate(base))) return evaluate(base);
  while(lo < hi){
    const mid = Math.ceil((lo + hi) / 2);
    if(fits(evaluate(minSize + mid * 0.25))) lo = mid;
    else hi = mid - 1;
  }
  return evaluate(minSize + lo * 0.25);
}
function colDesignWidth(col, colSpan, edit){
  const pcts = edit ? EDIT_COL_PCT : COL_PCT;
  let pct = 0;
  for(let i = 0; i < colSpan; i++) pct += pcts[col + i] ?? 0;
  return (752 * pct) / 100;
}
function fitFor(text, col, opts){
  opts = opts || {};
  const width = colDesignWidth(col, opts.colSpan ?? 1, opts.edit ?? false) -
    4 * 2 - 1 - (opts.extraPad ?? 0);
  return fitCellText(text, width, 28.76 * (opts.rows ?? 1) - 2, {
    letterSpacing: opts.letterSpacing, noWrap: opts.noWrap});
}
function fitStyle(fit){
  return `--fit-font:${fit.fontSize}px;--fit-line:${fit.lineHeight}px`;
}
function fitTextHtml(text, col, opts){
  opts = opts || {};
  const fit = fitFor(text, col, {
    colSpan: opts.colSpan, rows: opts.rows, edit: opts.edit,
    extraPad: opts.extraPad, letterSpacing: opts.letterSpacing,
    noWrap: opts.align !== undefined && opts.align !== "left"});
  const align = opts.align ? `text-align:${opts.align};` : "";
  const ls = opts.letterSpacing ? `letter-spacing:${opts.letterSpacing}px;` : "";
  const amt = opts.amt ? ` data-amt="${opts.amt}"` : "";
  const sub = opts.subtotal ? ` data-subtotal="${opts.subtotal}"` : "";
  return `<span class="fit-text" style="display:block;${fitStyle(fit)};${align}${ls}"${amt}${sub}>` +
    fit.lines.map((line) => `<span class="fit-line">${esc(line)}</span>`).join("") + `</span>`;
}

/* ---------- 登入與資料載入（資料來源差異） ---------- */
async function ensureProfile(){
  const {data} = await sb.from("profiles").select("*").eq("id", user.id).maybeSingle();
  if(data){ profile = data; return; }
  const {data: ins, error} = await sb.from("profiles")
    .insert({id: user.id, email: user.email, role: "user"}).select().single();
  profile = error ? {role: "user", email: user.email} : ins;
}
async function fetchAll(table, order){
  const out = [], page = 1000;
  for(let from = 0;; from += page){
    const {data, error} = await sb.from(table).select("*")
      .order(order).range(from, from + page - 1);
    if(error) throw error;
    out.push(...data);
    if(data.length < page) break;
  }
  return out;
}
async function loadData(){
  loading(true, "載入估價單、單價與設備資料中…");
  const [prices, equip] = await Promise.all([
    fetchAll("price_items", "sort_order"), fetchAll("equipment", "sort_order")]);
  catalog.material = prices.filter((p) => p.kind === "material");
  catalog.labor = prices.filter((p) => p.kind === "labor");
  equipment = equip;
  const {data: setting} = await sb.from("app_settings").select("value")
    .eq("key", "header_defaults").maybeSingle();
  headerDefaults = setting ? setting.value : null;
  const {data: d} = await sb.from("drafts").select("*")
    .eq("owner", user.id).order("updated_at", {ascending: false}).limit(1).maybeSingle();
  if(d){
    draftId = d.id;
    draft = normalizeDraft(d.content);
    /* 舊草稿（預帶文字上線前建立、無 defaultsApplied 標記）補預帶文字：
       只補空白欄位、不覆寫已填內容；明細有無內容不影響判斷
       （設備費用預帶列曾讓舊草稿被誤判為已有內容而沒補上）。
       補完標記並存回，之後使用者自行清空欄位不會被再補回。 */
    if(!draft.defaultsApplied){
      const def = defaultDraft();
      for(const k of Object.keys(def.header))
        if(def.header[k] && !draft.header[k]) draft.header[k] = def.header[k];
      for(const k of Object.keys(def.footer))
        if(def.footer[k] && !draft.footer[k]) draft.footer[k] = def.footer[k];
      if(!draft.laborRows.some((r) => r.name)) draft.laborRows = def.laborRows;
      draft.defaultsApplied = true;
      sb.from("drafts").update({content: draft}).eq("id", draftId)
        .then(() => {}, () => {});
    }
  } else {
    draft = defaultDraft();
  }
  loading(false);
}
async function enterApp(){
  try{
    await ensureProfile();
    await loadData();
  } catch(e){
    loading(false);
    $("authView").classList.remove("hidden");
    $("authMsg").textContent = "資料載入失敗，請檢查連線後重新登入。";
    return;
  }
  $("authView").classList.add("hidden");
  $("appView").classList.remove("hidden");
  $("userInfo").textContent = user.email + (isAdmin() ? "（管理員）" : "");
  setSaveStatus("");
  renderAll();
}
$("loginBtn").onclick = async () => {
  loading(true, "載入估價單、單價與設備資料中…");
  const {data, error} = await sb.auth.signInWithPassword(
    {email: $("authEmail").value.trim(), password: $("authPassword").value});
  if(error){ loading(false); $("authMsg").textContent = "登入失敗：" + error.message; return; }
  user = data.user; enterApp();
};
$("registerBtn").onclick = async () => {
  loading(true, "載入估價單、單價與設備資料中…");
  const {data, error} = await sb.auth.signUp(
    {email: $("authEmail").value.trim(), password: $("authPassword").value});
  loading(false);
  if(error){ $("authMsg").textContent = "註冊失敗：" + error.message; return; }
  if(data.session){ user = data.user; enterApp(); }
  else $("authMsg").textContent = "註冊完成，請到信箱點確認連結後再登入。";
};
$("logoutBtn").onclick = async () => { await sb.auth.signOut(); location.reload(); };

/* ---------- 保存：草稿 600ms、單價/設備 400ms debounce ---------- */
function queueSave(){
  setSaveStatus("保存中…");
  clearTimeout(saveTimers.draft);
  saveTimers.draft = setTimeout(saveDraft, 600);
}
async function saveDraft(){
  const payload = {owner: user.id, title: draft.header.projectName || "",
                   content: draft, updated_at: new Date().toISOString()};
  let error;
  if(draftId){ ({error} = await sb.from("drafts").update(payload).eq("id", draftId)); }
  else{
    const r = await sb.from("drafts").insert(payload).select("id").single();
    error = r.error; if(r.data) draftId = r.data.id;
  }
  setSaveStatus(error ? "草稿保存失敗，請檢查連線後再修改一次" : "草稿已自動保存");
}
function queueCatalogSave(){
  setSaveStatus("保存中…");
  clearTimeout(saveTimers.catalog);
  saveTimers.catalog = setTimeout(
    () => setSaveStatus("單價資料庫已保存"), 400);
}
function queueEquipmentSave(){
  setSaveStatus("保存中…");
  clearTimeout(saveTimers.equipment);
  saveTimers.equipment = setTimeout(
    () => setSaveStatus("設備資料庫已保存"), 400);
}
function catalogSaveFailed(){
  clearTimeout(saveTimers.catalog);
  setSaveStatus("單價資料庫保存失敗，請檢查連線後再修改一次");
}
function equipmentSaveFailed(){
  clearTimeout(saveTimers.equipment);
  setSaveStatus("設備資料庫保存失敗，請檢查連線後再修改一次");
}

/* ---------- 自訂確認框（不用原生 confirm） ---------- */
function openModal(html, overlayClass){
  const m = $("modal");
  m.className = "modal-overlay" + (overlayClass ? " " + overlayClass : "");
  m.innerHTML = html;
  m.classList.remove("hidden");
}
function closeModal(){
  const m = $("modal");
  m.classList.add("hidden");
  m.innerHTML = "";
}
$("modal").addEventListener("pointerdown", (e) => {
  if(e.target === $("modal") && $("modal").dataset.dismissable !== "0") closeModal();
});
function askConfirm(title, body, confirmLabel, onConfirm){
  openModal(`<div class="modal-card" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <h2>${esc(title)}</h2>
    <p class="modal-body">${esc(body)}</p>
    <div class="modal-actions">
      <button type="button" class="btn-secondary-text" id="confirmCancel">取消</button>
      <button type="button" class="btn-confirm-danger" id="confirmYes">${esc(confirmLabel)}</button>
    </div></div>`);
  $("confirmCancel").onclick = closeModal;
  $("confirmYes").onclick = () => { closeModal(); onConfirm(); };
}

/* ---------- 放大編輯（符合寬度 zoom<0.65 時點格開啟，即時寫回） ---------- */
let cellEdit = null;
function compactEdit(){ return !preview && sheetScale < 0.65; }
function openCellEditor(config){
  cellEdit = config;
  const input = config.multiline
    ? `<textarea class="cell-edit-input" id="cellEditInput" rows="3" aria-label="${esc(config.label)}（放大編輯）">${esc(config.value)}</textarea>`
    : `<input class="cell-edit-input" id="cellEditInput" type="${config.type || "text"}"
        ${config.type === "number" ? 'min="0" step="any" inputmode="decimal"' : ""}
        aria-label="${esc(config.label)}（放大編輯）" value="${esc(config.value)}">`;
  openModal(`<div class="modal-card drawer-card" role="dialog" aria-modal="true"
      aria-label="${esc(config.label)}放大編輯">
    <h2>${esc(config.label)}</h2>
    ${config.hint ? `<p class="cell-edit-hint">${esc(config.hint)}</p>` : ""}
    ${input}
    <button type="button" class="cell-edit-done" id="cellEditDone">完成</button>
  </div>`, "drawer");
  const box = $("cellEditInput");
  box.focus();
  box.oninput = () => { cellEdit.value = box.value; cellEdit.onChange(box.value); };
  box.onkeydown = (e) => { if(e.key === "Enter" && !config.multiline) closeModal(); };
  $("cellEditDone").onclick = closeModal;
}

/* ---------- 紙面內容模型（編輯／預覽／PDF／Excel 共用） ---------- */
function ratePct(key){
  const v = Math.round(parseNonNeg(draft.rates[key]) * 10000) / 100;
  return String(v);
}
function catalogMatch(kind, name, unit){
  return catalog[kind].some((x) => x.name === name && x.unit === unit) ||
         catalog[kind].some((x) => x.name === name);
}
function opTd(){ return preview ? "" : `<td class="no-print"></td>`; }

function isEquipmentRow(kind, row){ return kind === "labor" && row.category === "設備拆裝"; }
function detailRowItem(kind, row, index){
  const label = `${kind === "material" ? "材料" : "工資"}第 ${index + 1} 列`;
  const priceNum = parseNonNeg(row.price);
  const total = rowTotal(row);
  const slash = row.name.trim() !== "" && priceNum === 0;
  const cells = [
    {text: String(index + 1), align: "center"},
    {text: row.name},
    {text: row.unit, align: "center"},
    {text: String(row.qty ?? ""), align: "center"},
    {text: priceNum === 0 ? "" : fmt(Math.round(priceNum)), align: "right", slash},
    {text: slash || total === 0 ? "" : fmt(total), align: "right", slash},
    {text: row.remark || ""},
  ];
  let html;
  if(preview){
    html = `<tr data-row="${kind}:${index}">
      <td class="center">${fitTextHtml(String(index + 1), 0, {align: "center"})}</td>
      <td>${fitTextHtml(row.name, 1)}</td>
      <td class="center">${fitTextHtml(row.unit, 2, {align: "center"})}</td>
      <td class="center">${fitTextHtml(String(row.qty ?? ""), 3, {align: "center"})}</td>
      <td class="num${slash ? " slash" : ""}">${fitTextHtml(cells[4].text, 4, {align: "right"})}</td>
      <td class="num${slash ? " slash" : ""}">${fitTextHtml(cells[5].text, 5, {align: "right"})}</td>
      <td>${fitTextHtml(row.remark || "", 6)}</td></tr>`;
  } else {
    const nameFit = fitFor(row.name || "點選選擇項目…", 1, {edit: true, extraPad: 22});
    const dbUnmatched = draft.priceMode === "database" && row.origPrice !== undefined &&
      row.name.trim() !== "" && !catalogMatch(kind, row.name, row.unit);
    const qtyFit = fitFor(String(row.qty ?? ""), 3, {edit: true, extraPad: 8, noWrap: true});
    const equipRow = isEquipmentRow(kind, row);
    const priceFit = fitFor(priceNum ? String(Math.round(priceNum)) : "", 4, {edit: true, extraPad: 8, noWrap: true});
    const noteFit = fitFor(row.remark || "", 6, {edit: true, extraPad: 8});
    html = `<tr data-row="${kind}:${index}">
      <td class="center">${fitTextHtml(String(index + 1), 0, {align: "center", edit: true})}</td>
      <td><button type="button" class="name-btn fit-text" style="${fitStyle(nameFit)}"
        data-pick="${kind}:${index}"
        aria-label="${esc(label)}名稱（點選開啟選單選取，項目與單價請至單價資料庫修改）"
        aria-haspopup="listbox">
        <span style="min-width:0" class="${row.name ? "" : "placeholder"}">${
          nameFit.lines.map((l) => `<span class="fit-line">${esc(l)}</span>`).join("")}</span>
        <span aria-hidden="true" class="caret no-print">▼</span></button></td>
      <td class="center" aria-label="${esc(label)}單位（選取後自動帶入，不可修改）">${
        fitTextHtml(row.unit, 2, {align: "center", edit: true})}</td>
      <td><input class="field fit-text center-input" style="${fitStyle(qtyFit)}"
        data-qty="${kind}:${index}" data-cell="qty:${kind}:${index}"
        aria-label="${esc(label)}數量" type="number" min="0" step="any"
        value="${esc(row.qty ?? "")}"></td>
      ${equipRow
        ? `<td><input class="field fit-text num-input" style="${fitStyle(priceFit)}"
            data-price="${kind}:${index}" data-cell="price:${kind}:${index}"
            aria-label="${esc(label)}單價（設備單價可自填）" type="number" min="0" step="any"
            placeholder="自填單價" value="${priceNum ? esc(String(Math.round(priceNum))) : ""}"></td>`
        : `<td class="num${slash ? " slash" : ""}" aria-label="${esc(label)}單價（選取後自動帶入，不可修改）">${
            fitTextHtml(priceNum ? fmt(Math.round(priceNum)) : "", 4, {align: "right", edit: true})}</td>`}
      <td class="num${slash && !equipRow ? " slash" : ""}" data-rowtotal="${kind}:${index}" aria-label="${esc(label)}總價">${
        fitTextHtml(total ? fmt(total) : "", 5, {align: "right", edit: true})}</td>
      <td><textarea class="field fit-text note-input" style="${fitStyle(noteFit)}"
        data-remark="${kind}:${index}" data-cell="remark:${kind}:${index}"
        aria-label="${esc(label)}備註" rows="1">${esc(row.remark || "")}</textarea></td>
      <td class="no-print ops-cell">${dbUnmatched
        ? `<span class="unmatched" title="資料庫無此項，維持原檔單價">無此項</span>` : ""}
        <button type="button" class="copy-btn" data-copy="${kind}:${index}"
          aria-label="複製${esc(label)}" title="複製此列">複製</button><button
          type="button" class="del-btn" data-del="${kind}:${index}"
          aria-label="刪除${esc(label)}" title="刪除此列">刪除</button></td></tr>`;
  }
  return {kind: "detail", rows: 1, html, cells: [cells]};
}
function sectionItem(mark, title){
  const e = !preview;
  return {kind: "section", rows: 1,
    html: `<tr><td class="center">${fitTextHtml(mark, 0, {align: "center", edit: e})}</td>
      <td>${fitTextHtml(title, 1, {edit: e})}</td><td></td><td></td><td></td><td></td><td></td>${opTd()}</tr>`,
    cells: [[{text: mark, align: "center"}, {text: title}]]};
}
function feeItem(mark, name, amount, amtKey, noteHtml, noteText){
  const e = !preview;
  return {kind: "detail", rows: 1,
    html: `<tr><td class="center">${fitTextHtml(mark, 0, {align: "center", edit: e})}</td>
      <td>${fitTextHtml(name, 1, {edit: e})}</td>
      <td class="center">${fitTextHtml("式", 2, {align: "center", edit: e})}</td>
      <td class="center">${fitTextHtml("1", 3, {align: "center", edit: e})}</td>
      <td class="num">${fitTextHtml(fmt(amount), 4, {align: "right", edit: e, amt: amtKey})}</td>
      <td class="num">${fitTextHtml(fmt(amount), 5, {align: "right", edit: e, amt: amtKey})}</td>
      <td class="rate-note">${noteHtml}</td>${opTd()}</tr>`,
    cells: [[{text: mark, align: "center"}, {text: name}, {text: "式", align: "center"},
             {text: "1", align: "center"}, {text: fmt(amount), align: "right"},
             {text: fmt(amount), align: "right"}, {text: noteText || ""}]]};
}
function rateInputHtml(key, label){
  return `<span class="rate-wrap"><span class="rate-inline"><input
    class="field num-input" data-rate="${key}" data-cell="rate:${key}"
    aria-label="${esc(label)}費率（百分比）" type="number" min="0" step="any"
    value="${esc(ratePct(key))}">%</span></span>`;
}
function subtotalItem(amount, key){
  const e = !preview;
  return {kind: "total", rows: 1,
    html: `<tr><td></td><td>${fitTextHtml(`小計:${fmt(amount)}`, 1, {edit: e, subtotal: key})}</td>
      <td></td><td></td><td></td><td></td><td></td>${opTd()}</tr>`,
    cells: [[{text: ""}, {text: `小計:${fmt(amount)}`}]]};
}
function belowBlankItem(c){
  const e = !preview;
  return {kind: "total", rows: 1,
    html: `<tr><td></td>
      <td class="center">${fitTextHtml("以下空白", 1, {align: "center", letterSpacing: 9, edit: e})}</td>
      <td></td><td></td>
      <td class="num">${fitTextHtml("總計", 4, {align: "right", edit: e})}</td>
      <td class="num">${fitTextHtml(fmt(c.total), 5, {align: "right", edit: e, amt: "total"})}</td>
      <td>${fitTextHtml("一+二+三+四", 6, {edit: e})}</td>${opTd()}</tr>`,
    cells: [[{text: ""}, {text: "以下空白", align: "center", letterSpacing: 9}, {text: ""},
             {text: ""}, {text: "總計", align: "right"}, {text: fmt(c.total), align: "right"},
             {text: "一+二+三+四"}]]};
}
function buildItems(){
  const c = calc();
  const e = !preview;
  const noteItem = {kind: "note", rows: 3,
    html: NOTE_LINES.map((line, i) => `<tr>
      <td colspan="2" class="note-grey${i > 0 ? " note-no-top" : ""}${i < 2 ? " note-no-bottom" : ""}">${
        fitTextHtml(line, 0, {colSpan: 2, edit: e})}</td>
      <td></td><td></td><td></td><td></td><td></td>${opTd()}</tr>`).join(""),
    cells: NOTE_LINES.map((line, i) => [{text: line, colSpan: 2, grey: true,
      noTopBorder: i > 0, noBottomBorder: i < 2}])};
  const safetyNoteItem = {kind: "note", rows: 1,
    html: `<tr><td></td><td>${fitTextHtml("（含工安人員、環安衛生設施環境清理）", 1, {edit: e})}</td>
      <td></td><td></td><td></td><td></td><td></td>${opTd()}</tr>`,
    cells: [[{text: ""}, {text: "（含工安人員、環安衛生設施環境清理）"}]]};
  const detailItems = [
    sectionItem("壹", "配管及配電工程:"),
    sectionItem("一", "發包材料:"),
    ...draft.materialRows.map((r, i) => detailRowItem("material", r, i)),
    feeItem(String(draft.materialRows.length + 1), "零星材料", c.misc, "misc",
      preview ? fitTextHtml("", 6) : `<span class="rate-wrap">明細合計×${rateInputHtml("misc", "零星材料")}</span>`, ""),
    subtotalItem(c.material, "material"),
    sectionItem("二", "發包工資;"),
    ...draft.laborRows.map((r, i) => detailRowItem("labor", r, i)),
    feeItem(String(draft.laborRows.length + 1), "零星工程", c.miscLaborAmount, "miscLabor",
      preview ? fitTextHtml("", 6) : `<span class="rate-wrap">明細合計×${rateInputHtml("miscLabor", "零星工程")}</span>`, ""),
    noteItem,
    subtotalItem(c.labor, "labor"),
    sectionItem("三", "職業安全衛生費"),
    safetyNoteItem,
    feeItem("1", "環安衛費用", c.safety, "safety",
      preview ? fitTextHtml(`${ratePct("safety")}%`, 6) : rateInputHtml("safety", "環安衛"),
      `${ratePct("safety")}%`),
    feeItem("四", "管理利潤/工程保險", c.management, "management",
      preview ? fitTextHtml(`${ratePct("management")}%`, 6) : rateInputHtml("management", "管理利潤/工程保險"),
      `${ratePct("management")}%`),
    belowBlankItem(c),
  ];
  const summaryItems = [
    sectionItem("壹", "配管及配電工程:"),
    feeItem("一", "發包材料:", c.material, "material", fitTextHtml("", 6, {edit: e}), ""),
    feeItem("二", "發包工資;", c.labor, "labor", fitTextHtml("", 6, {edit: e}), ""),
    feeItem("三", "職業安全衛生費", c.safety, "safety",
      fitTextHtml(`${ratePct("safety")}%`, 6, {edit: e}), `${ratePct("safety")}%`),
    feeItem("四", "管理利潤/工程保險", c.management, "management",
      fitTextHtml(`${ratePct("management")}%`, 6, {edit: e}), `${ratePct("management")}%`),
    belowBlankItem(c),
  ];
  return {summaryItems, detailItems, calc: c};
}
/* 分頁：每頁內容 27 列；區段不落頁尾、小計不孤單、說明三格不拆頁 */
function paginate(items){
  const result = [];
  let current = [], used = 0;
  for(const it of items){
    const sectionAtBottom = it.kind === "section" && used > 0 &&
      used + it.rows === PAGE_CONTENT_ROWS;
    if(current.length > 0 && (used + it.rows > PAGE_CONTENT_ROWS || sectionAtBottom)){
      if(it.kind === "total" && used + it.rows > PAGE_CONTENT_ROWS && current.length > 1){
        const last = current[current.length - 1];
        if(last && last.kind === "detail" && last.rows === 1){
          current = current.slice(0, -1);
          result.push(current);
          current = [last];
          used = last.rows;
        } else { result.push(current); current = []; used = 0; }
      } else { result.push(current); current = []; used = 0; }
    }
    current.push(it);
    used += it.rows;
  }
  if(current.length > 0 || result.length === 0) result.push(current);
  return result;
}
function buildPages(){
  const {summaryItems, detailItems} = buildItems();
  return [summaryItems, ...paginate(detailItems)];
}

/* ---------- 估價單頁渲染 ---------- */
function colGroupHtml(){
  const widths = preview ? COL_PCT : EDIT_COL_PCT;
  return `<colgroup>${widths.map((w) => `<col style="width:${w}%">`).join("")}${
    preview ? "" : `<col class="no-print" style="width:${OPS_COL_PX}px">`}</colgroup>`;
}
const fmtDate = (s) => String(s || "").split("-").join("/");
function headerFieldHtml(label, key, suffix, opts){
  opts = opts || {};
  const aria = label.replace(/[:：]$/, "") + suffix;
  if(preview){
    const raw = draft.header[key] || "";
    return `<div class="header-underline${opts.blue ? " tel-blue" : ""}">
      <span>${esc(label)}</span>
      <span class="static-val">${esc(opts.type === "date" ? fmtDate(raw) : raw)}</span></div>`;
  }
  return `<label class="header-underline${opts.blue ? " tel-blue" : ""}">
    <span>${esc(label)}</span>
    <input class="field" data-header="${key}" data-cell="header:${key}"
      aria-label="${esc(aria)}" type="${opts.type || "text"}"
      value="${esc(draft.header[key] || "")}"></label>`;
}
function footerFieldHtml(label, key, suffix){
  const aria = label.replace(/[:：]$/, "") + suffix;
  if(preview){
    return `<div class="foot-field"><span>${esc(label)}</span>
      <span class="static-val">${esc(draft.footer[key] || "")}</span></div>`;
  }
  return `<label class="foot-field"><span>${esc(label)}</span>
    <input class="field" data-footer="${key}" data-cell="footer:${key}"
      aria-label="${esc(aria)}" value="${esc(draft.footer[key] || "")}"></label>`;
}
function pageHtml(pageItems, pageIdx, totalPages){
  const suffix = pageIdx === 0 ? "" : `（第 ${pageIdx + 1} 頁）`;
  const usedRows = pageItems.reduce((s, it) => s + it.rows, 0);
  const blankCount = Math.max(0, PAGE_CONTENT_ROWS - usedRows);
  const company = preview
    ? `<div class="company-static">${esc(draft.header.company)}</div>
       <div class="plant-static">${esc(draft.header.plant)}</div>`
    : `<input class="field company-input" style="font-size:26px;letter-spacing:2px"
         data-header="company" data-cell="header:company"
         aria-label="公司或廠名${esc(suffix)}" value="${esc(draft.header.company)}">
       <input class="field plant-input" style="font-size:24px;letter-spacing:2px"
         data-header="plant" data-cell="header:plant"
         aria-label="廠名${esc(suffix)}" value="${esc(draft.header.plant)}">`;
  return `<div class="sheet page-sheet" style="zoom:${sheetScale}"
    aria-label="估價單第 ${pageIdx + 1} 頁，共 ${totalPages} 頁${pageIdx === 0 ? "（彙總頁）" : "（明細頁）"}">
    <div class="page-head">
      <div class="company-row">
        <img src="${window.LOGO_DATA_URI}" alt="" aria-hidden="true" width="46" height="46">
        ${company}
      </div>
      <div class="title-row"><h1>工程估價單</h1>
        <span class="pageno">第 ${pageIdx + 1} 頁 / 共 ${totalPages} 頁</span></div>
      <div class="head-grid">
        <div class="head-cell">${headerFieldHtml("發包單號:", "estimateNo", suffix)}</div>
        <div class="head-cell">${headerFieldHtml("設計:", "designer", suffix)}</div>
        <div class="head-cell">${headerFieldHtml("預計開工日:", "startDate", suffix, {type: "date"})}</div>
        <div class="head-cell">${headerFieldHtml("工程名稱:", "projectName", suffix)}</div>
        <div class="head-cell"></div>
        <div class="head-cell">${headerFieldHtml("預計完工日:", "finishDate", suffix, {type: "date"})}</div>
        <div class="head-cell">${headerFieldHtml("工程地點:", "location", suffix)}</div>
        <div class="head-cell">${headerFieldHtml("TEL:", "phone", suffix, {blue: true})}</div>
        <div class="head-cell">${headerFieldHtml("日期:", "date", suffix, {type: "date"})}</div>
      </div>
    </div>
    <table aria-label="工程估價單${pageIdx === 0 ? "彙總" : "明細"}第 ${pageIdx + 1} 頁">
      ${colGroupHtml()}
      <thead><tr>${["項目", "名稱", "單位", "數量", "單價", "總價", "備註"]
        .map((t, i) => `<th>${fitTextHtml(t, i, {align: "center", edit: !preview})}</th>`).join("")}${
        preview ? "" : `<th class="no-print">操作</th>`}</tr></thead>
      <tbody>
        ${pageItems.map((it) => it.html).join("")}
        ${Array.from({length: blankCount}, () =>
          `<tr aria-hidden="true"><td></td><td></td><td></td><td></td><td></td><td></td><td></td>${opTd()}</tr>`).join("")}
      </tbody>
    </table>
    <div class="page-foot">
      <table aria-label="總價列">${colGroupHtml()}<tbody><tr>
        <td colspan="4">${fitTextHtml("總價 新台幣 百 拾 萬 千 百 拾 元正NT$", 0,
          {colSpan: 4, edit: !preview})}</td>
        <td></td><td></td><td></td>${opTd()}
      </tr></tbody></table>
      <div class="leading-7">
        ${footerFieldHtml("付款辦法:", "paymentTerms", suffix)}
        <div class="foot-grid">
          ${footerFieldHtml("廠商報價:", "vendorQuote", suffix)}
          ${footerFieldHtml("負責人:", "responsible", suffix)}
          ${footerFieldHtml("地址:", "address", suffix)}
          ${footerFieldHtml("電話:", "footerPhone", suffix)}
        </div>
      </div>
    </div>
  </div>`;
}
function priceModeCounts(){
  let matched = 0, unmatched = 0;
  for(const [kind, rows] of [["material", draft.materialRows], ["labor", draft.laborRows]])
    for(const r of rows){
      if(!r.name || r.origPrice === undefined) continue;
      if(catalogMatch(kind, r.name, r.unit)) matched++; else unmatched++;
    }
  return {matched, unmatched};
}
function renderToolbar(){
  const bar = $("toolbarActions");
  let html = "";
  if(!preview){
    html += `<button type="button" class="btn-secondary minw-import" id="importBtn"
      ${importBusy ? "disabled" : ""}>${importBusy ? "解析檔案中…" : "載入本機檔案"}</button>`;
  }
  if(view === "estimate"){
    if(preview){
      html += `<button type="button" class="btn-secondary-text" id="backEditBtn">返回編輯</button>
        <button type="button" class="btn-accent-outline push-right" id="printBtn">列印</button>
        <button type="button" class="btn-accent minw-pdf" id="downloadPdfBtn"
          ${pdfBusy ? "disabled" : ""}>${pdfBusy ? "產生 PDF 中…" : "下載 PDF"}</button>
        <button type="button" class="btn-accent-outline minw-excel" id="downloadExcelBtn"
          style="padding-inline:20px" ${excelBusy ? "disabled" : ""}>${
          excelBusy ? "產生 Excel 中…" : "下載 Excel"}</button>`;
    } else {
      html += `<button type="button" class="btn-danger-outline" id="clearBtn">清空重填</button>
        ${isAdmin() ? `<button type="button" class="btn-secondary" id="defaultsBtn">預帶文字</button>` : ""}
        <button type="button" class="btn-accent-outline push-right" id="previewBtn">列印預覽</button>
        <button type="button" class="btn-accent-outline minw-excel" id="excelBtn"
          ${excelBusy ? "disabled" : ""}>${excelBusy ? "產生 Excel 中…" : "下載 Excel"}</button>
        <button type="button" class="btn-accent" id="printPdfBtn">列印 / 存 PDF</button>`;
    }
  }
  bar.innerHTML = html;
  const on = (id, fn) => { const el = $(id); if(el) el.onclick = fn; };
  on("importBtn", () => $("importFile").click());
  on("clearBtn", () => askConfirm("清空重填",
    "確定要清空整張估價單嗎？表頭、明細、費率與頁尾都會回到空白（單價資料庫不受影響）。",
    "確定清空", () => {
      draft = defaultDraft();
      preview = false; printNotice = "";
      renderAll();
      setSaveStatus("已清空");
      saveDraft().then(() => {
        if(saveStatusText === "草稿已自動保存") setSaveStatus("已清空");
      }).catch(() => setSaveStatus("清空保存失敗，請再試一次"));
    }));
  on("defaultsBtn", openDefaultsEditor);
  on("previewBtn", () => openPrintPreview(false));
  on("printPdfBtn", () => openPrintPreview(true));
  on("excelBtn", downloadExcel);
  on("backEditBtn", () => { preview = false; printNotice = ""; renderAll(); });
  on("printBtn", () => {
    try{ window.print(); } catch(e){ /* 擋下列印時改用下載 PDF */ }
    printNotice = "已送出列印指令；若列印對話框沒有出現，請按「下載 PDF」取得檔案後再列印。";
    renderEstimate();
  });
  on("downloadPdfBtn", downloadPdf);
  on("downloadExcelBtn", downloadExcel);
  /* 單價切換列 */
  const pm = $("priceModeBar");
  if(view === "estimate" && !preview && draft.importedFrom){
    const {matched, unmatched} = priceModeCounts();
    pm.classList.remove("hidden");
    pm.innerHTML = `<span class="pm-title">已載入本機檔案「${esc(draft.importedFrom)}」</span>
      <div class="segmented px16" role="group" aria-label="單價來源切換">
        <button type="button" data-pricemode="original" aria-pressed="${draft.priceMode !== "database"}"
          class="${draft.priceMode !== "database" ? "active" : ""}">原檔單價</button>
        <button type="button" data-pricemode="database" aria-pressed="${draft.priceMode === "database"}"
          class="${draft.priceMode === "database" ? "active" : ""}">使用資料庫單價</button>
      </div>
      <details class="collapse-box pm-note"><summary>單價來源說明，點此展開</summary><div class="collapse-body" role="status">${draft.priceMode === "database"
        ? `目前使用資料庫單價：${matched} 列已改為資料庫現價，${unmatched} 列資料庫無此項維持原檔單價（列上標示「無此項」）。`
        : `目前保留原檔單價；資料庫對應 ${matched} 列、無此項 ${unmatched} 列，切換後對應列改用資料庫現價。`}</div></details>`;
    pm.querySelectorAll("[data-pricemode]").forEach((b) =>
      b.onclick = () => switchPriceMode(b.dataset.pricemode));
  } else {
    pm.classList.add("hidden");
    pm.innerHTML = "";
  }
}
function renderEquipBar(){
  const bar = $("equipBar");
  if(preview){ bar.innerHTML = ""; return; }
  const list = draft.equipmentList || [];
  const chips = list.map((sel, i) => {
    const name = equipmentRowName(sel); /* 含單位前綴，區分多台同型設備 */
    return `<span class="equip-chip">${esc(name)}
      <button type="button" class="equip-chip-x" data-equip-remove="${i}"
        aria-label="移除已選設備 ${esc(name)}">✕</button></span>`;
  }).join("");
  bar.innerHTML = `<div class="equip-bar" aria-label="選設備">
    <span class="equip-text${list.length ? " selected" : ""}">${list.length
      ? `已選設備（${list.length} 台）：${chips}<span class="dim">（設備本體廠內提供，不列採購價；可再選下一台）</span>`
      : `<details class="collapse-box"><summary>說明：選設備＋工作類型＋單位，確認後加入工資列，點此展開</summary><div class="collapse-body">機械工程估價：選設備＋工作類型＋單位（可不選，用來區分多台同型設備），確認後直接加入工資列，可選多台；工程名稱請自行填寫；設備本體廠內提供，不列採購價。</div></details>`}</span>
    <button type="button" class="btn-accent" id="pickEquipBtn">${list.length ? "再選一台設備" : "選設備"}</button>
    <button type="button" class="btn-accent-outline" id="autoGenBtn">自動生成</button>
    <button type="button" class="btn-secondary" id="sortMaterialBtn">材料整理排序</button>
    <button type="button" class="btn-secondary" id="sortLaborBtn">工資整理排序</button>
  </div>`;
  $("pickEquipBtn").onclick = openEquipmentPicker;
  $("autoGenBtn").onclick = openAutoGenerate;
  $("sortMaterialBtn").onclick = () => sortDraftRows("material");
  $("sortLaborBtn").onclick = () => sortDraftRows("labor");
  bar.querySelectorAll("[data-equip-remove]").forEach((b) => b.onclick = () => {
    draft.equipmentList.splice(Number(b.dataset.equipRemove), 1);
    const last = draft.equipmentList[draft.equipmentList.length - 1];
    draft.equipment = last || null;
    draft.workType = last ? (last.workType || "") : "";
    renderEstimate(); queueSave();
  });
}
function renderInfoBar(pagesCount){
  $("infoBar").innerHTML = `<div class="info-bar">
    <span class="page-info">第 1 頁彙總＋明細 ${pagesCount - 1} 頁・共 ${pagesCount} 頁（每頁 37 列，Letter 直式）</span>
    <div class="segmented" role="group" aria-label="紙面顯示大小">
      <button type="button" data-zoom="fit" aria-pressed="${sheetZoom === "fit"}"
        class="${sheetZoom === "fit" ? "active" : ""}">符合寬度</button>
      <button type="button" data-zoom="large" aria-pressed="${sheetZoom === "large"}"
        class="${sheetZoom === "large" ? "active" : ""}">放大編輯</button>
    </div>
    ${preview ? "" : `<button type="button" class="btn-secondary" id="helpBtn"
      aria-expanded="${showHelp}">說明 ${showHelp ? "▲" : "▼"}</button>`}
  </div>`;
  $("infoBar").querySelectorAll("[data-zoom]").forEach((b) => b.onclick = () => {
    sheetZoom = b.dataset.zoom;
    applyZoom();
    renderInfoBar(buildPages().length);
  });
  const helpBtn = $("helpBtn");
  if(helpBtn) helpBtn.onclick = () => { showHelp = !showHelp; renderEstimate(); };
  $("helpPanel").innerHTML = (!preview && showHelp)
    ? `<p class="help-panel">第 1 頁為彙總頁（自動計算），第 2 頁起為明細頁。估價單只能選填：名稱欄點選開啟兩層選單（分類 → 項目，材料 ${fmt(catalog.material.length)} 筆、工資 ${fmt(catalog.labor.length)} 筆含「設備費用」），選取自動帶入單位、單價與備註，名稱／單位在估價單上不可修改，一般項目單價請至單價資料庫修改，設備工資列單價可直接在估價單上自填；需要新項目用選單底部「＋ 新增選項」或到資料庫新增後再選取。可填的只有數量、備註、設備單價、費率與頁首頁尾欄位；零星材料與零星工程皆以明細合計×費率計算，費率可直接在備註欄修改。材料與工資明細列高固定 20，名稱或備註太長時字級自動縮小塞入格內，不撐高列。既有估價單可按「載入本機檔案」選 PDF／Excel 載入編輯，單價預設保留原檔價格，可切換使用資料庫單價。機械工程可按「選設備」選造紙設備＋工作類型＋單位（單位可不選，選了工資列名稱帶單位前綴如「抄一 靴式壓榨安裝」，用來區分多台同型設備；工程名稱自行填寫，不會自動帶入），確認後直接加入拆裝工資列，可重複選多台設備，設備單價直接在工資列單價欄自填；設備清單在「設備資料庫」頁籤維護。手機／平板紙面預設「符合寬度」完整顯示，點數量、備註或頁首頁尾格會開放大編輯；切換「放大編輯」可放大紙面左右滑動填寫。</p>`
    : "";
  const notice = $("previewNotice");
  if(preview){
    notice.classList.remove("hidden");
    notice.innerHTML = `<details class="collapse-box"><summary>列印預覽說明，點此展開</summary><div class="collapse-body">${esc(printNotice ||
      "列印預覽（Letter 直式、每頁 37 列）：工具列與編輯按鈕不會印出。確認無誤後按「列印」、「下載 PDF」或「下載 Excel」，按「返回編輯」可繼續修改，草稿不會遺失。")}</div></details>`;
  } else notice.classList.add("hidden");
}
function applyZoom(){
  const wrap = $("sheetWrap");
  const avail = wrap ? wrap.clientWidth : 880;
  const fitScale = Math.min(1, avail / 880);
  sheetScale = sheetZoom === "large"
    ? Math.min(1, Math.max(fitScale, 0.85)) : fitScale;
  document.querySelectorAll(".page-sheet").forEach((el) => {
    el.style.zoom = sheetScale;
  });
}
function renderEstimate(){
  document.body.classList.toggle("print-preview", preview);
  renderToolbar();
  renderEquipBar();
  const pages = buildPages();
  renderInfoBar(pages.length);
  $("sheets").innerHTML = pages.map((items, i) => pageHtml(items, i, pages.length)).join("");
  $("floatingBtns").classList.toggle("hidden", preview || view !== "estimate");
  applyZoom();
}
function openPrintPreview(withPrint){
  preview = true;
  printNotice = withPrint
    ? "已開啟列印預覽（Letter 直式、每頁 37 列）。若列印對話框沒有出現，請按上方「下載 PDF」，或使用瀏覽器的列印功能。"
    : "";
  view = "estimate";
  syncTabs();
  renderAll();
  window.scrollTo(0, 0);
  if(withPrint){
    setTimeout(() => { try{ window.print(); } catch(e){} }, 450);
  }
}
/* 金額就地更新（輸入數量/費率時不重繪整頁、不失焦） */
function updateAmounts(){
  const c = calc();
  const values = {misc: c.misc, material: c.material, labor: c.labor,
                  safety: c.safety, management: c.management, total: c.total,
                  miscLabor: c.miscLaborAmount};
  document.querySelectorAll("[data-amt]").forEach((el) => {
    const v = values[el.dataset.amt];
    if(v === undefined) return;
    const text = fmt(v);
    el.innerHTML = `<span class="fit-line">${esc(text)}</span>`;
  });
  document.querySelectorAll("[data-subtotal]").forEach((el) => {
    const v = el.dataset.subtotal === "material" ? c.material : c.labor;
    el.innerHTML = `<span class="fit-line">小計:${fmt(v)}</span>`;
  });
}
function updateRowTotalCell(kind, index){
  const row = (kind === "material" ? draft.materialRows : draft.laborRows)[index];
  const cell = document.querySelector(`[data-rowtotal="${kind}:${index}"]`);
  if(!cell || !row) return;
  const total = rowTotal(row);
  const fit = fitFor(total ? fmt(total) : "", 5, {align: "right", edit: true, noWrap: true});
  cell.innerHTML = `<span class="fit-text" style="display:block;${fitStyle(fit)};text-align:right">` +
    fit.lines.map((l) => `<span class="fit-line">${esc(l)}</span>`).join("") + `</span>`;
}

/* ---------- 紙面輸入事件（委派） ---------- */
function applyCellValue(desc, value){
  const parts = desc.split(":");
  if(parts[0] === "header"){
    draft.header[parts[1]] = value;
    document.querySelectorAll(`[data-header="${parts[1]}"]`).forEach((el) => {
      if(el.value !== value) el.value = value;
    });
  } else if(parts[0] === "footer"){
    draft.footer[parts[1]] = value;
    document.querySelectorAll(`[data-footer="${parts[1]}"]`).forEach((el) => {
      if(el.value !== value) el.value = value;
    });
  } else if(parts[0] === "qty" || parts[0] === "remark"){
    const kind = parts[1], index = Number(parts[2]);
    if(parts[0] === "qty" && value.startsWith("-")) return;
    const row = (kind === "material" ? draft.materialRows : draft.laborRows)[index];
    if(!row) return;
    row[parts[0] === "qty" ? "qty" : "remark"] = value;
    document.querySelectorAll(`[data-${parts[0]}="${kind}:${index}"]`).forEach((el) => {
      if(el.value !== value) el.value = value;
    });
    if(parts[0] === "qty"){ updateRowTotalCell(kind, index); updateAmounts(); }
  } else if(parts[0] === "price"){
    const kind = parts[1], index = Number(parts[2]);
    if(value.startsWith("-")) return;
    const row = (kind === "material" ? draft.materialRows : draft.laborRows)[index];
    if(!row || !isEquipmentRow(kind, row)) return;
    row.price = value === "" ? 0 : Number(value) || 0;
    document.querySelectorAll(`[data-price="${kind}:${index}"]`).forEach((el) => {
      if(el.value !== value) el.value = value;
    });
    updateRowTotalCell(kind, index); updateAmounts();
  } else if(parts[0] === "rate"){
    if(value.startsWith("-")) return;
    draft.rates[parts[1]] = (Number(value) || 0) / 100;
    document.querySelectorAll(`[data-rate="${parts[1]}"]`).forEach((el) => {
      if(el.value !== value) el.value = value;
    });
    updateAmounts();
  }
  queueSave();
}
function cellEditorConfig(desc){
  const parts = desc.split(":");
  const headerLabels = {company: "公司或廠名", plant: "廠名", estimateNo: "發包單號",
    designer: "設計", startDate: "預計開工日", projectName: "工程名稱",
    finishDate: "預計完工日", location: "工程地點", phone: "TEL", date: "日期"};
  const footerLabels = {paymentTerms: "付款辦法", vendorQuote: "廠商報價",
    responsible: "負責人", address: "地址", footerPhone: "電話"};
  const rateLabels = {misc: "零星材料", miscLabor: "零星工程", safety: "環安衛", management: "管理利潤/工程保險"};
  if(parts[0] === "header"){
    const key = parts[1];
    return {label: headerLabels[key] || key, value: draft.header[key] || "",
      type: ["startDate", "finishDate", "date"].includes(key) ? "date" : "text",
      onChange: (v) => applyCellValue(desc, v)};
  }
  if(parts[0] === "footer"){
    return {label: footerLabels[parts[1]] || parts[1],
      value: draft.footer[parts[1]] || "", type: "text",
      onChange: (v) => applyCellValue(desc, v)};
  }
  if(parts[0] === "qty" || parts[0] === "remark"){
    const kind = parts[1], index = Number(parts[2]);
    const row = (kind === "material" ? draft.materialRows : draft.laborRows)[index];
    const label = `${kind === "material" ? "材料" : "工資"}第 ${index + 1} 列${
      parts[0] === "qty" ? "數量" : "備註"}`;
    return {label, value: String(row?.[parts[0] === "qty" ? "qty" : "remark"] ?? ""),
      type: parts[0] === "qty" ? "number" : "text",
      multiline: parts[0] === "remark",
      hint: parts[0] === "qty"
        ? (row?.name ? `${row.name}（單位 ${row.unit || "—"}）` : "尚未選取項目")
        : (row?.name || undefined),
      onChange: (v) => applyCellValue(desc, v)};
  }
  if(parts[0] === "price"){
    const kind = parts[1], index = Number(parts[2]);
    const row = (kind === "material" ? draft.materialRows : draft.laborRows)[index];
    if(!row || !isEquipmentRow(kind, row)) return null;
    const v = parseNonNeg(row.price);
    return {label: `工資第 ${index + 1} 列單價（設備單價可自填）`,
      value: v ? String(Math.round(v)) : "", type: "number",
      hint: row.name || undefined,
      onChange: (val) => applyCellValue(desc, val)};
  }
  if(parts[0] === "rate"){
    return {label: `${rateLabels[parts[1]]}費率（百分比）`,
      value: ratePct(parts[1]), type: "number", hint: "單位：%",
      onChange: (v) => applyCellValue(desc, v)};
  }
  return null;
}
$("sheets").addEventListener("input", (e) => {
  const el = e.target.closest("[data-cell]");
  if(!el) return;
  applyCellValue(el.dataset.cell, el.value);
  /* 數量/備註字級即時重算 */
  const desc = el.dataset.cell;
  if(desc.startsWith("qty:")){
    const fit = fitFor(el.value, 3, {edit: true, extraPad: 8, noWrap: true});
    el.style.setProperty("--fit-font", fit.fontSize + "px");
    el.style.setProperty("--fit-line", fit.lineHeight + "px");
  } else if(desc.startsWith("price:")){
    const fit = fitFor(el.value, 4, {edit: true, extraPad: 8, noWrap: true});
    el.style.setProperty("--fit-font", fit.fontSize + "px");
    el.style.setProperty("--fit-line", fit.lineHeight + "px");
  } else if(desc.startsWith("remark:")){
    const fit = fitFor(el.value, 6, {edit: true, extraPad: 8});
    el.style.setProperty("--fit-font", fit.fontSize + "px");
    el.style.setProperty("--fit-line", fit.lineHeight + "px");
  }
});
$("sheets").addEventListener("pointerdown", (e) => {
  const el = e.target.closest("[data-cell]");
  if(!el || !compactEdit()) return;
  const config = cellEditorConfig(el.dataset.cell);
  if(!config) return;
  e.preventDefault();
  el.blur();
  openCellEditor(config);
});
$("sheets").addEventListener("click", (e) => {
  const pick = e.target.closest("[data-pick]");
  if(pick){
    const [kind, index] = pick.dataset.pick.split(":");
    toggleDropdown(kind, Number(index), pick);
    return;
  }
  const copy = e.target.closest("[data-copy]");
  if(copy){
    const [kind, index] = copy.dataset.copy.split(":");
    const arr = kind === "material" ? draft.materialRows : draft.laborRows;
    arr.splice(Number(index) + 1, 0, {...arr[Number(index)]});
    renderEstimate(); queueSave();
    return;
  }
  const del = e.target.closest("[data-del]");
  if(del){
    const [kind, index] = del.dataset.del.split(":");
    const arr = kind === "material" ? draft.materialRows : draft.laborRows;
    arr.splice(Number(index), 1);
    renderEstimate(); queueSave();
  }
});
function addRow(kind){
  const arr = kind === "material" ? draft.materialRows : draft.laborRows;
  arr.push(blankRow());
  renderEstimate();
  queueSave();
  const index = arr.length - 1;
  requestAnimationFrame(() => {
    const el = document.querySelector(`[data-pick="${kind}:${index}"]`);
    if(el){
      el.scrollIntoView({behavior: "smooth", block: "center"});
      el.focus({preventScroll: true});
    }
  });
}
$("addMaterialBtn").onclick = () => addRow("material");
$("addLaborBtn").onclick = () => addRow("labor");
let resizeTimer = null;
let lastNarrow = matchMedia("(max-width: 767px)").matches;
addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    applyZoom();
    const narrow = matchMedia("(max-width: 767px)").matches;
    if(narrow !== lastNarrow){
      lastNarrow = narrow;
      if(view === "catalog") renderCatalog();
      else if(view === "outputs") drawOutputs();
      else if(view === "equipment") renderEquipment();
    }
  }, 80);
});

/* ---------- 兩層下拉選單 ---------- */
let ddState = null;
function toggleDropdown(kind, index, anchor){
  if(ddState && ddState.kind === kind && ddState.index === index){
    closeDropdown();
    return;
  }
  openDropdown(kind, index, anchor);
}
function placeDropdown(){
  if(!ddState) return;
  const dd = $("dropdown");
  const rect = ddState.anchor.getBoundingClientRect();
  const vv = window.visualViewport;
  const viewW = vv?.width ?? innerWidth;
  const viewH = vv?.height ?? innerHeight;
  const viewTop = vv?.offsetTop ?? 0;
  const viewLeft = vv?.offsetLeft ?? 0;
  const width = viewW < 640 ? viewW - 16 : Math.min(440, viewW * 0.86);
  const left = viewLeft + Math.max(8, Math.min(rect.left - viewLeft, viewW - width - 8));
  const spaceBelow = viewTop + viewH - rect.bottom - 8;
  const spaceAbove = rect.top - viewTop - 8;
  dd.style.width = width + "px";
  dd.style.left = left + "px";
  if(spaceBelow >= 320 || spaceBelow >= spaceAbove){
    dd.style.top = (rect.bottom + 4) + "px";
    dd.style.bottom = "auto";
    dd.style.maxHeight = Math.min(560, Math.max(200, spaceBelow - 4)) + "px";
  } else {
    dd.style.top = "auto";
    dd.style.bottom = (innerHeight - rect.top + 4) + "px";
    dd.style.maxHeight = Math.min(560, Math.max(200, spaceAbove - 4)) + "px";
  }
}
function openDropdown(kind, index, anchor){
  ddState = {kind, index, anchor, category: null, query: "",
             highlight: 0, shownCount: 120, adding: false, formError: ""};
  const items = catalog[kind];
  const cats = [...new Set(items.map((x) => x.category))];
  const kindLabel = kind === "material" ? "材料" : "工資";
  const dd = $("dropdown");
  dd.innerHTML = `
    <div class="dd-title"><span>${kindLabel}選單：共 ${fmt(items.length)} 筆・${cats.length} 分類</span>
      <button type="button" id="ddClose" aria-label="關閉${kindLabel}選單">關閉 ✕</button></div>
    <div class="dd-search"><input id="ddSearch" aria-label="搜尋${kindLabel}選項"
      placeholder="搜尋${kindLabel}（跨分類）…" autocomplete="off"></div>
    <div class="dd-body" id="ddBody"></div>
    <div class="dd-foot" id="ddFoot"></div>`;
  dd.classList.remove("hidden");
  placeDropdown();
  $("ddClose").onclick = closeDropdown;
  const search = $("ddSearch");
  search.oninput = () => {
    ddState.query = search.value;
    ddState.highlight = 0;
    ddState.shownCount = 120;
    renderDropdownBody();
  };
  search.onkeydown = dropdownKeydown;
  $("ddBody").onscroll = () => {
    const el = $("ddBody");
    if(el.scrollTop + el.clientHeight > el.scrollHeight - 240 &&
       ddState.shownCount < ddVisibleItems().length){
      ddState.shownCount += 200;
      renderDropdownBody(true);
    }
  };
  renderDropdownBody();
  renderDropdownFoot();
  if(matchMedia("(pointer: fine)").matches) search.focus({preventScroll: true});
}
function closeDropdown(){
  $("dropdown").classList.add("hidden");
  $("dropdown").innerHTML = "";
  ddState = null;
}
document.addEventListener("pointerdown", (e) => {
  if(ddState && !$("dropdown").contains(e.target) &&
     !e.target.closest("[data-pick]")) closeDropdown();
});
document.addEventListener("keydown", (e) => {
  if(e.key === "Escape"){ closeDropdown(); closeModal(); }
});
addEventListener("resize", placeDropdown);
addEventListener("scroll", placeDropdown, true);
function ddCategories(){
  const map = new Map();
  for(const it of catalog[ddState.kind]){
    if(!map.has(it.category)) map.set(it.category, []);
    map.get(it.category).push(it);
  }
  return [...map.entries()].map(([name, items]) => ({name, items}));
}
function ddVisibleItems(){
  const q = ddState.query.trim().toLowerCase();
  if(q) return catalog[ddState.kind].filter((it) =>
    it.name.toLowerCase().includes(q) || it.category.toLowerCase().includes(q));
  if(ddState.category)
    return ddCategories().find((c) => c.name === ddState.category)?.items ?? [];
  return [];
}
function ddItemHtml(item, idx, showCategory){
  return `<button type="button" class="dd-item${idx === ddState.highlight ? " highlight" : ""}"
    data-dd-id="${item.id}" data-idx="${idx}" role="option"
    aria-selected="${idx === ddState.highlight}">
    <span>${esc(item.name)}${showCategory
      ? `<span class="cat-note">（${esc(item.category)}）</span>` : ""}</span>
    <span class="price-note">${esc(item.unit)}・${Number(item.price) === 0
      ? "待定價" : fmt(item.price) + " 元"}${item.estimated ? "・推算待確認" : ""}</span></button>`;
}
function renderDropdownBody(keepScroll){
  const body = $("ddBody");
  if(!body || !ddState) return;
  const scrollTop = body.scrollTop;
  const q = ddState.query.trim();
  const visible = ddVisibleItems();
  const shown = visible.slice(0, ddState.shownCount);
  let html = "";
  if(q){
    html += `<p class="dd-status" role="status">搜尋「${esc(ddState.query)}」：共 ${fmt(visible.length)} 筆（跨分類）</p>`;
    if(visible.length === 0)
      html += `<p class="dd-empty">查無符合項目，可用下方「＋ 新增選項」新增後選取。</p>`;
    html += shown.map((item, idx) => ddItemHtml(item, idx, true)).join("");
  } else {
    html += ddCategories().map((cat) => {
      const open = ddState.category === cat.name;
      return `<button type="button" class="dd-cat${open ? " open" : ""}"
          data-dd-cat="${esc(cat.name)}" aria-expanded="${open}"
          aria-label="分類 ${esc(cat.name)}，共 ${cat.items.length} 筆">
          <span>${open ? "▼" : "▶"} ${esc(cat.name)}</span>
          <span class="count">${fmt(cat.items.length)} 筆</span></button>` +
        (open ? shown.map((item, idx) => ddItemHtml(item, idx, false)).join("") : "");
    }).join("");
  }
  if(visible.length > shown.length)
    html += `<p class="dd-more" role="status">已顯示 ${fmt(shown.length)} / ${fmt(visible.length)} 筆，向下捲動繼續載入，全部項目都在選單內。</p>`;
  body.innerHTML = html;
  if(keepScroll) body.scrollTop = scrollTop;
  body.querySelectorAll("[data-dd-cat]").forEach((el) => el.onclick = () => {
    ddState.category = ddState.category === el.dataset.ddCat ? null : el.dataset.ddCat;
    ddState.highlight = 0;
    ddState.shownCount = 120;
    renderDropdownBody();
  });
  body.querySelectorAll("[data-dd-id]").forEach((el) => {
    el.onmouseenter = () => {
      ddState.highlight = Number(el.dataset.idx);
      body.querySelectorAll(".dd-item").forEach((x) =>
        x.classList.toggle("highlight", Number(x.dataset.idx) === ddState.highlight));
    };
    el.onclick = () => {
      const item = catalog[ddState.kind].find((x) => x.id === Number(el.dataset.ddId));
      if(item){ pickItem(ddState.kind, ddState.index, item); closeDropdown(); }
    };
  });
}
function dropdownKeydown(e){
  const visible = ddVisibleItems();
  if(e.key === "ArrowDown"){
    e.preventDefault();
    if(visible.length === 0 && !ddState.query.trim()){
      const cats = ddCategories();
      if(cats.length){ ddState.category = cats[0].name; renderDropdownBody(); }
    } else if(visible.length > 0){
      const next = Math.min(ddState.highlight + 1, visible.length - 1);
      if(next >= ddState.shownCount) ddState.shownCount = next + 60;
      ddState.highlight = next;
      renderDropdownBody(true);
      document.querySelector(`#ddBody [data-idx="${next}"]`)
        ?.scrollIntoView({block: "nearest"});
    }
  } else if(e.key === "ArrowUp"){
    e.preventDefault();
    ddState.highlight = Math.max(ddState.highlight - 1, 0);
    renderDropdownBody(true);
    document.querySelector(`#ddBody [data-idx="${ddState.highlight}"]`)
      ?.scrollIntoView({block: "nearest"});
  } else if(e.key === "Enter"){
    const item = visible[ddState.highlight];
    if(item){ e.preventDefault(); pickItem(ddState.kind, ddState.index, item); closeDropdown(); }
  } else if(e.key === "Escape"){
    closeDropdown();
  }
}
function pickItem(kind, index, item){
  const rows = kind === "material" ? draft.materialRows : draft.laborRows;
  const prevName = rows[index].name || "";
  rows[index] = {name: item.name, unit: item.unit, price: Number(item.price),
    qty: rows[index].qty, remark: autoRemark(kind, item), category: item.category};
  /* 材料選到閥：自動帶入同管徑短管／法蘭／Packing／螺栓（法蘭口兩側各一組），
     插入閥列後方，可自行刪除；同一列重選閥不重複帶入。 */
  let added = 0;
  if(kind === "material" && valveSizeOf(item.name) && !valveSizeOf(prevName)){
    const qty = parseNonNeg(rows[index].qty) || 1;
    const companions = valveCompanionItems(item.name, qty)
      .filter((c) => !rows.slice(index + 1, index + 5)
        .some((r) => (r.name || "").trim() === c.item.name.trim()));
    companions.sort((a, b) => compareAutoRows(
      {kind: "material", name: a.item.name, category: a.item.category},
      {kind: "material", name: b.item.name, category: b.item.category}));
    rows.splice(index + 1, 0, ...companions.map((c) => ({
      name: c.item.name, unit: c.item.unit, price: Number(c.item.price),
      qty: c.qty, remark: autoRemark("material", c.item),
      category: c.item.category})));
    added = companions.length;
  }
  renderEstimate();
  queueSave();
  if(added) setSaveStatus(`已自動帶入閥配套短管／法蘭／Packing／螺栓 ${added} 列，用不到可刪除，數量請再確認。`);
}
function renderDropdownFoot(){
  const foot = $("ddFoot");
  if(!foot || !ddState) return;
  const kindLabel = ddState.kind === "material" ? "材料" : "工資";
  if(!ddState.adding){
    foot.innerHTML = `<button type="button" class="dd-add-btn" id="ddAddBtn">＋ 新增選項（存入單價資料庫）</button>`;
    $("ddAddBtn").onclick = () => {
      ddState.adding = true;
      ddState.formError = "";
      renderDropdownFoot();
      const cat = $("aoCat"), name = $("aoName");
      if(cat) cat.value = ddState.category || "";
      if(name) name.value = ddState.query.trim();
    };
    return;
  }
  const cats = ddCategories().map((c) => c.name);
  foot.innerHTML = `<div class="dd-add-form" aria-label="新增${kindLabel}選項">
    <p class="form-title">新增${kindLabel}選項</p>
    <div class="dd-add-grid">
      <label>分類<input id="aoCat" aria-label="新選項分類" list="aoCats"
        placeholder="選現有或自填新分類">
        <datalist id="aoCats">${cats.map((c) => `<option value="${esc(c)}">`).join("")}</datalist></label>
      <label>名稱（必填）<input id="aoName" aria-label="新選項名稱"></label>
      <label>單位<input id="aoUnit" aria-label="新選項單位" placeholder="如 M、PC、式、hr"></label>
      <label>單價（必填）<input id="aoPrice" class="right" aria-label="新選項單價"
        type="number" min="0" step="any"></label>
    </div>
    ${ddState.formError ? `<p class="form-error" role="alert">${esc(ddState.formError)}</p>` : ""}
    <div class="dd-add-actions">
      <button type="button" class="btn-accent" id="aoSave">新增並帶入本列</button>
      <button type="button" class="btn-secondary" id="aoCancel">取消</button>
    </div></div>`;
  $("aoCancel").onclick = () => {
    ddState.adding = false; ddState.formError = ""; renderDropdownFoot();
  };
  $("aoSave").onclick = async () => {
    const name = $("aoName").value.trim();
    const category = $("aoCat").value.trim() || "自訂分類";
    const unit = $("aoUnit").value.trim() || "式";
    const priceRaw = $("aoPrice").value;
    const price = Number(priceRaw);
    if(!name){ ddState.formError = "請填寫名稱。"; renderDropdownFoot(); return; }
    if(priceRaw.trim() === "" || !Number.isFinite(price) || price < 0){
      ddState.formError = "請填寫正確的單價（0 以上數字）。";
      renderDropdownFoot();
      return;
    }
    const rec = {kind: ddState.kind, category, name, unit,
      base_price: Math.round(price), markup: 1, price: Math.round(price),
      sort_order: 9999, is_manual: false};
    const {data, error} = await sb.from("price_items").insert(rec).select().single();
    if(error){ catalogSaveFailed(); return; }
    catalog[ddState.kind].push(data);
    queueCatalogSave();
    const kind = ddState.kind, index = ddState.index;
    pickItem(kind, index, data);
    /* 新增後選單保持開啟、展開該分類並 highlight 新項目 */
    openDropdown(kind, index,
      document.querySelector(`[data-pick="${kind}:${index}"]`) || ddState?.anchor);
    if(ddState){
      ddState.category = category;
      const idx = catalog[kind].filter((x) => x.category === category).length - 1;
      ddState.shownCount = Math.max(120, idx + 1);
      ddState.highlight = idx;
      renderDropdownBody();
      document.querySelector(`#ddBody [data-idx="${idx}"]`)
        ?.scrollIntoView({block: "nearest"});
    }
  };
}

/* ---------- 選設備 ---------- */
const normEquipText = (s) => String(s || "").replaceAll("輥", "轆")
  .replaceAll("散漿機", "碎漿機").replaceAll("散漿", "碎漿").toLowerCase();
function equipSearchText(e){
  return normEquipText([e.name, ...(e.aliases || []), e.plant_no, e.area,
    e.subsystem, e.note, ...(e.pipeline_tags || [])].join(" "));
}
function filterEquipment(list, kw, area, system, tag){
  const q = normEquipText(kw.trim());
  return list.filter((e) =>
    (!area || e.area === area) &&
    (!system || e.subsystem === system) &&
    (!tag || (e.pipeline_tags || []).includes(tag)) &&
    (!q || equipSearchText(e).includes(q)));
}
function openEquipmentPicker(){
  let chosen = null;
  let workType = draft.workType || "更換";
  let unit = ""; /* 單位可不選；每次開啟預設不選，避免誤帶上一台的單位 */
  const areas = [...new Set(equipment.map((e) => e.area))];
  const systems = [...new Set(equipment.map((e) => e.subsystem).filter(Boolean))];
  const tags = [...new Set(equipment.flatMap((e) => e.pipeline_tags || []))];
  const areaCount = (a) => equipment.filter((e) => e.area === a).length;
  const tagCount = (t) => equipment.filter((e) => (e.pipeline_tags || []).includes(t)).length;
  openModal(`<div class="modal-card w-xl picker-card" role="dialog" aria-modal="true" aria-label="選設備">
    <div class="picker-head"><h2>選設備</h2>
      <button type="button" id="peClose">關閉 ✕</button></div>
    <details class="collapse-box"><summary>說明：選設備＋工作類型＋單位，點此展開</summary><div class="collapse-body">選一台設備＋工作類型＋單位（可不選），按「加入工資列」直接加入，可重複選多台；選了單位，工資列名稱帶單位前綴，用來區分多台同型設備；工程名稱請自行填寫，選設備不會帶入或覆寫；設備本體廠內提供，不列採購價。</div></details>
    <div style="margin-top:12px"><input class="manager-input" id="peSearch"
      placeholder="搜尋設備名稱、別名或廠內編號…" aria-label="搜尋設備"></div>
    <div class="picker-filters">
      <select class="manager-input" id="peArea" aria-label="依大區篩選">
        <option value="">全部大區</option>
        ${areas.map((a) => `<option value="${esc(a)}">${esc(a)}（${areaCount(a)} 台）</option>`).join("")}
      </select>
      <select class="manager-input" id="peSystem" aria-label="依子系統篩選">
        <option value="">全部子系統</option>
        ${systems.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join("")}
      </select>
      <select class="manager-input" id="peTag" aria-label="依管線類別篩選">
        <option value="">全部管線類別</option>
        ${tags.map((t) => `<option value="${esc(t)}">${esc(t)}（${tagCount(t)} 台）</option>`).join("")}
      </select>
    </div>
    <p class="picker-status" id="peCount" role="status"></p>
    <div class="picker-list" id="peList"></div>
    <p class="work-label">工作類型</p>
    <div class="work-pills" id="peWork">
      ${WORK_TYPES.map((w) => `<button type="button" data-work="${w}"
        class="${w === workType ? "active" : ""}" aria-pressed="${w === workType}">${w}</button>`).join("")}
    </div>
    <div id="peUnit">
      <div class="unit-head"><p class="work-label">單位（可不選）</p>
        <button type="button" data-unit="" class="unit-none active" aria-pressed="true">不選單位</button></div>
      <div class="unit-grid">
        ${UNIT_GROUPS.map((g) => `<div class="unit-col">
          <span class="unit-group-label">${esc(g.group)}</span>
          ${g.units.map((u) => `<button type="button" data-unit="${esc(u)}"
            aria-pressed="false">${esc(u)}</button>`).join("")}
        </div>`).join("")}
      </div>
    </div>
    <p class="picker-chosen" id="peChosen" role="status"></p>
    <div class="picker-actions sticky-actions">
      <button type="button" class="btn-secondary-text" id="peCancel">取消</button>
      <button type="button" class="btn-accent" id="peConfirm">加入工資列</button>
    </div></div>`, "drawer");
  const draw = () => {
    const hits = filterEquipment(equipment, $("peSearch").value,
      $("peArea").value, $("peSystem").value, $("peTag").value);
    $("peCount").textContent =
      `符合 ${fmt(hits.length)} 台，顯示前 ${Math.min(60, hits.length)} 台，請搜尋或依子系統篩選縮小範圍`;
    $("peList").innerHTML = hits.length
      ? hits.slice(0, 60).map((e) => `<button type="button"
          class="picker-item${chosen && chosen.id === e.id ? " selected" : ""}"
          data-eid="${e.id}">
          <span>${esc(e.name.replaceAll("輥", "轆"))}</span>
          <span class="sub">${esc(e.area)} ＞ ${esc(e.subsystem || "")}${e.plant_no ? "・" + esc(e.plant_no) : ""}</span>
        </button>`).join("")
      : `<p class="picker-empty">查無符合設備，請換關鍵字或到「設備資料庫」新增。</p>`;
    $("peList").querySelectorAll("[data-eid]").forEach((el) => el.onclick = () => {
      chosen = equipment.find((e) => e.id === Number(el.dataset.eid));
      draw();
    });
    const confirmBtn = $("peConfirm");
    confirmBtn.disabled = !chosen;
    $("peChosen").textContent = chosen
      ? `${chosen.area} ＞ ${chosen.subsystem || ""} ＞ ${chosen.name.replaceAll("輥", "轆")}・${workType}${unit ? "・" + unit : ""}；工資列名稱：${equipmentRowName({name: chosen.name, workType, unit})}；工程名稱請自行填寫`
      : "尚未選設備，請在上方清單點選一台。";
  };
  ["peSearch", "peArea", "peSystem", "peTag"].forEach((id) => $(id).oninput = draw);
  $("peWork").querySelectorAll("[data-work]").forEach((b) => b.onclick = () => {
    workType = b.dataset.work;
    $("peWork").querySelectorAll("[data-work]").forEach((x) => {
      x.classList.toggle("active", x === b);
      x.setAttribute("aria-pressed", x === b);
    });
    draw();
  });
  $("peUnit").querySelectorAll("[data-unit]").forEach((b) => b.onclick = () => {
    unit = validUnit(b.dataset.unit);
    $("peUnit").querySelectorAll("[data-unit]").forEach((x) => {
      const on = (x.dataset.unit || "") === unit;
      x.classList.toggle("active", on);
      x.setAttribute("aria-pressed", on);
    });
    draw();
  });
  $("peClose").onclick = closeModal;
  $("peCancel").onclick = closeModal;
  $("peConfirm").onclick = () => {
    if(!chosen) return;
    const name = chosen.name.replaceAll("輥", "轆");
    const entry = {id: chosen.id, name, area: chosen.area,
      system: chosen.subsystem || "", workType, unit};
    if(!Array.isArray(draft.equipmentList)) draft.equipmentList = [];
    draft.equipmentList.push(entry);
    draft.equipment = entry;
    draft.workType = workType;
    closeModal();
    addEquipmentLaborRow(entry);
  };
  draw();
}
function addEquipmentLaborRow(entry){
  const sel = entry || draft.equipment;
  if(!sel) return;
  const map = WORK_TYPE_MAP[sel.workType || draft.workType];
  const labor = catalog.labor.find((i) => i.category === "設備拆裝" && i.name === map.laborName)
    || catalog.labor.find((i) => i.name === map.laborName);
  const rowName = equipmentRowName(sel); /* 選了單位帶前綴，如「抄一 靴式壓榨安裝」 */
  const newRow = {name: rowName, unit: labor?.unit ?? "台",
    price: labor ? Number(labor.price) : 0, qty: 1,
    remark: "設備本體廠內提供", category: "設備拆裝"};
  const blankIdx = draft.laborRows.findIndex((r) => !r.name.trim());
  if(blankIdx >= 0) draft.laborRows[blankIdx] = newRow;
  else draft.laborRows.push(newRow);
  renderEstimate();
  queueSave();
  setSaveStatus(labor && Number(labor.price) > 0
    ? `已加入工資列「${rowName}」數量 1 ${newRow.unit}、單價 ${fmt(labor.price)} 元（取自單價資料庫「${map.laborName}」，可在估價單上直接自填修改），備註「設備本體廠內提供」。`
    : `已加入工資列「${rowName}」數量 1 ${newRow.unit}，請直接在該列單價欄自填設備單價，備註「設備本體廠內提供」。`);
}


/* ---------- 自動生成估價單（同步 Muse 版規格） ----------
   選設備＋工作類型＋一句話描述生成明細草稿；逐列標來源與信心，
   確認才附加寫入、不覆寫工程名稱。規格判斷、複雜度、高空、
   多段管路、支管三通／插管、氣動閥廠內提供、支撐鋼材與
   材料／工資排序皆依 Muse 版規格；輸出格式凍結不變。 */
const AUTO_BOLT_MAP = {
  "1/4": ["M12 * 40螺栓連帽", 4], "3/8": ["M12 * 40螺栓連帽", 4],
  "1/2": ["M12 * 40螺栓連帽", 4], "3/4": ["M12 * 50螺栓連帽", 4],
  "1": ["M16 * 50螺栓連帽", 4], "1 1/4": ["M16 * 50螺栓連帽", 4],
  "1 1/2": ["M16 * 50螺栓連帽", 4], "2": ["M16 * 50螺栓連帽", 4],
  "2 1/2": ["M16 * 50螺栓連帽", 8], "3": ["M16 * 50螺栓連帽", 8],
  "4": ["M16 * 55螺栓連帽", 8], "5": ["M20 * 60螺栓連帽", 8],
  "6": ["M20 * 60螺栓連帽", 12], "8": ["M20 * 65螺栓連帽", 12],
  "10": ["M22 * 50螺栓連帽", 16], "12": ["M22 * 55螺栓連帽", 16],
  "14": ["M24 * 65螺栓連帽", 20], "16": ["M24 * 80螺栓連帽", 20],
  "18": ["M24 * 90螺栓連帽", 24], "20": ["M24 * 95螺栓連帽", 24],
};
const AUTO_COMPLEXITY = [
  {key: "simple", label: "簡單", factor: 1.0},
  {key: "general", label: "一般", factor: 1.15},
  {key: "complex", label: "複雜", factor: 1.3},
  {key: "messy", label: "很雜亂", factor: 1.5},
];
const autoComplexityOf = (key) =>
  AUTO_COMPLEXITY.find((c) => c.key === key) || AUTO_COMPLEXITY[1];
/* 逐字稿同音容錯：校正後才解析，預覽標示校正對照 */
const AUTO_HOMOPHONES = [
  ["三漿機", "散漿機"], ["啟動閥", "氣動閥"], ["發蘭", "法蘭"],
  ["焊接", "銲接"], ["應架", "鷹架"], ["推高機", "堆高機"],
  ["調車", "吊車"], ["醬料", "漿料"], ["蒸氣", "蒸汽"],
  ["百水", "白水"], ["超紙", "抄紙"],
];
const CN_NUM = {零: 0, 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5,
  六: 6, 七: 7, 八: 8, 九: 9};
function parseCnNumber(s){
  if(!s) return NaN;
  if(s.includes("點")){
    const [a, b] = s.split("點");
    const frac = [...(b || "")].map((c) => CN_NUM[c] ?? "").join("");
    return Number(`${parseCnNumber(a)}.${frac}`);
  }
  let total = 0, current = 0, seen = false;
  for(const ch of s){
    if(ch in CN_NUM){ current = CN_NUM[ch]; seen = true; }
    else if(ch === "十"){ total += (current || 1) * 10; current = 0; seen = true; }
    else if(ch === "百"){ total += (current || 1) * 100; current = 0; seen = true; }
    else return NaN;
  }
  return seen ? total + current : NaN;
}
function normalizeAutoText(raw){
  let text = String(raw || "").replaceAll("”", "\"").replaceAll("″", "\"")
    .replaceAll("＂", "\"");
  const corrections = [];
  const fix = (from, to) => {
    if(text.includes(from)){
      text = text.split(from).join(to);
      if(!corrections.some((c) => c.from === from)) corrections.push({from, to});
    }
  };
  for(const [from, to] of AUTO_HOMOPHONES) fix(from, to);
  /* 乾燥鋼→乾燥缸（乾燥鋼管／鋼材不校正） */
  if(/乾燥鋼(?![管材])/.test(text)){
    text = text.replace(/乾燥鋼(?![管材])/g, "乾燥缸");
    corrections.push({from: "乾燥鋼", to: "乾燥缸"});
  }
  /* 中文數字：八吋、十米、十二吋、二十米、兩個彎頭… */
  text = text.replace(/([零一二兩三四五六七八九十百]+(?:點[零一二三四五六七八九]+)?)\s*(吋|寸|米|公尺|個|支|片|組|道|處|台|只|小時|平方)/g,
    (m, num, unit) => {
      const n = parseCnNumber(num);
      if(!Number.isFinite(n)) return m;
      corrections.push({from: m.trim(), to: `${n}${unit}`});
      return `${n}${unit}`;
    });
  /* 贅字忽略（只影響解析，不影響原描述顯示） */
  const parsed = text.replace(/那個|這個|然後|就是|幫我|麻煩|一下|啊|啦|喔|嗯|欸/g, "");
  return {text, parsed, corrections};
}
function autoSizeIn(t){
  const frac = t.match(/(\d+)\s+(\d+)\/(\d+)\s*(?:"|吋|寸|in\b)/i);
  if(frac) return `${frac[1]} ${frac[2]}/${frac[3]}`;
  const plainFrac = t.match(/(?<![\d/])(\d+)\/(\d+)\s*(?:"|吋|寸|in\b)/i);
  if(plainFrac) return `${plainFrac[1]}/${plainFrac[2]}`;
  const whole = t.match(/(\d+(?:\.\d+)?)\s*(?:"|吋|寸|in\b)/i);
  return whole ? String(Number(whole[1])) : "";
}
function autoSizeNum(size){
  const s = String(size || "").trim();
  const m = s.match(/^(\d+)\s+(\d+)\/(\d+)/);
  if(m) return Number(m[1]) + Number(m[2]) / Number(m[3]);
  const f = s.match(/^(\d+)\/(\d+)/);
  if(f) return Number(f[1]) / Number(f[2]);
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : 0;
}
function parseAutoDescription(text){
  const t = String(text || "");
  const mainClause = t.match(/主管[^，。；;]*/);
  const size = (mainClause && autoSizeIn(mainClause[0])) || autoSizeIn(t);
  const lenM = t.match(/(\d+(?:\.\d+)?)\s*(?:米|公尺|m\b|M\b)/);
  const length = lenM ? Number(lenM[1]) : 0;
  const countOf = (keys) => {
    for(const k of keys){
      const after = t.match(new RegExp(k + "\\s*(\\d+(?:\\.\\d+)?)\\s*(?:個|支|片|組|道|處)?"));
      if(after) return Number(after[1]);
      const before = t.match(new RegExp("(\\d+(?:\\.\\d+)?)\\s*(?:個|支|片|組|道|處)\\s*" + k));
      if(before) return Number(before[1]);
    }
    return 0;
  };
  const valveType = /氣動閥/.test(t) ? "氣動閥"
    : /逆止閥/.test(t) ? "逆止閥"
    : /球塞閥|球閥/.test(t) ? (/牙口/.test(t) ? "牙口球塞閥" : "球塞閥")
    : /閘刀閥|閘閥/.test(t) ? "閘刀閥"
    : /閥/.test(t) ? "閥" : "";
  let valves = 0, valvesExplicit = false;
  if(valveType){
    const after = t.match(/(?:氣動閥|閘刀閥|閘閥|球塞閥|球閥|逆止閥|閥)\s*(\d+(?:\.\d+)?)\s*(?:個|支|台|只)/);
    const before = t.match(/(\d+(?:\.\d+)?)\s*(?:個|支|台|只)\s*(?:\d+(?:\s+\d+\/\d+|\/\d+)?\s*(?:"|吋|寸)\s*)?(?:氣動閥|閘刀閥|閘閥|球塞閥|球閥|逆止閥|閥)/);
    valves = after ? Number(after[1]) : before ? Number(before[1]) : 1;
    valvesExplicit = !!(after || before);
  }
  const qtyAfter = (keys, units) => {
    for(const k of keys){
      const m = t.match(new RegExp(k + "\\s*(\\d+(?:\\.\\d+)?)\\s*(?:" + units + ")"));
      if(m) return Number(m[1]);
    }
    return 0;
  };
  /* 支管：同尺寸／明寫管徑；同尺寸管路亦視為支管接管 */
  let branchSize = "", branchSame = false;
  const branchM = t.match(/支管\s*(同尺寸|同徑)?\s*(\d+(?:\s+\d+\/\d+|\/\d+)?\s*(?:"|吋|寸))?/);
  if(branchM && (branchM[1] || branchM[2])){
    branchSame = !!branchM[1];
    branchSize = branchSame ? size : autoSizeIn(branchM[2] || "");
  } else if(/同尺寸/.test(t) && size){
    branchSame = true;
    branchSize = size;
  }
  return {size, length, elbows: countOf(["彎頭"]), flanges: countOf(["法蘭"]),
          supports: countOf(["支撐", "SUPPORT"]), cuts: countOf(["切口"]),
          welds: countOf(["銲口"]), valveType, valves, valvesExplicit,
          branchSize, branchSame, insertPipe: /插管/.test(t),
          craneHours: qtyAfter(["吊車"], "小時|hr|時"),
          forkliftHours: qtyAfter(["堆高機"], "小時|hr|時"),
          aerialHours: qtyAfter(["高空作業車", "高空車"], "小時|hr|時"),
          scaffoldArea: qtyAfter(["鷹架"], "平方|m2|㎡"),
          highWork: /高空|屋頂|高處/.test(t),
          lifting: /吊裝|吊運/.test(t),
          night: /夜間|夜班/.test(t),
          testRun: /試車/.test(t),
          acidWash: /酸洗/.test(t)};
}
/* 規格判斷：明寫優先；蒸汽／高壓／汽電／壓縮空氣／鍋爐→20S+20K，
   漿料／白水／藥液／一般水→10S+10K；面板可指定 */
function judgeAutoSpec(text, panelChoice){
  const t = String(text || "");
  if(panelChoice === "10" || panelChoice === "20")
    return {spec: panelChoice, reason: `面板指定 ${panelChoice}S+${panelChoice}K`};
  const explicit = t.match(/(10|20)\s*[SK]/i);
  if(explicit) return {spec: explicit[1], reason: `描述明寫 ${explicit[0].toUpperCase()}`};
  const high = t.match(/蒸汽|高壓|汽電|壓縮空氣|空壓|鍋爐/);
  if(high) return {spec: "20", reason: `介質「${high[0]}」屬蒸汽／高壓類`};
  const low = t.match(/漿料|白水|藥液|清水|製程水|冷卻水|廢水|污泥|一般/);
  if(low) return {spec: "10", reason: `介質「${low[0]}」屬一般漿料／水類`};
  return {spec: "10", reason: "未提介質，依一般配管判斷"};
}
function judgeAutoComplexity(text, panelChoice){
  if(AUTO_COMPLEXITY.some((c) => c.key === panelChoice))
    return {...autoComplexityOf(panelChoice), reason: "面板指定"};
  const t = String(text || "");
  if(/很雜亂|非常雜亂|極複雜/.test(t))
    return {...autoComplexityOf("messy"), reason: "描述提及很雜亂"};
  if(/繞管|雜亂|複雜|障礙多|狹窄|管線密集/.test(t))
    return {...autoComplexityOf("complex"), reason: "描述提及繞管／雜亂，自動複雜"};
  if(/簡單|直管直走|空曠/.test(t))
    return {...autoComplexityOf("simple"), reason: "描述提及簡單"};
  return {...autoComplexityOf("general"), reason: "預設一般"};
}
/* 高空三段：不用／高空車 4hr／高空車＋鷹架 4hr+10m2；
   關鍵字自動選，明寫數量優先 */
function judgeAutoHigh(text, p, panelChoice){
  if(panelChoice === "none") return {mode: "none", reason: "面板指定不用高空"};
  if(panelChoice === "aerial") return {mode: "aerial", reason: "面板指定高空車"};
  if(panelChoice === "aerialScaffold")
    return {mode: "aerialScaffold", reason: "面板指定高空車＋鷹架"};
  const t = String(text || "");
  if(p.scaffoldArea > 0 || /鷹架/.test(t))
    return {mode: "aerialScaffold", reason: "描述提及鷹架"};
  if(p.aerialHours > 0 || p.highWork)
    return {mode: "aerial", reason: "描述提及高空／屋頂"};
  return {mode: "none", reason: "未提及高空作業"};
}
/* 敘述設備辨識：541 台名稱／別名關鍵字，工作類型依最近關鍵字，
   單位提示（如抄三）；「進某設備」只作接管端點，兼工作提及才升級；
   網部／壓榨部通稱與堆高機／吊車不誤判；已選不重複 */
const AUTO_GENERIC_EQUIP = ["網部", "壓榨部", "乾燥部", "堆高機", "吊車",
  "高空作業車", "高空車", "鷹架", "紙機", "抄紙機"];
const AUTO_WORK_KEYWORDS = [
  ["維修拆裝", /維修|拆裝|檢修|修理|保養拆/],
  ["更換", /更換|換新|換掉|更新/],
  ["拆除", /拆除|拆掉|移除|廢除/],
  ["新增安裝", /新增安裝|新裝|加裝|安裝/],
];
function detectAutoEquipment(text, selectedEntries, defaultWorkType){
  const t = String(text || "").replaceAll("散漿機", "碎漿機")
    .replaceAll("輥", "轆");
  const selectedIds = new Set((selectedEntries || []).map((e) => String(e.id)));
  const mentions = [];
  for(const e of equipment || []){
    const keys = [e.name, ...(e.aliases || [])]
      .map((k) => String(k || "").trim().replaceAll("輥", "轆")
        .replaceAll("散漿機", "碎漿機"))
      .filter((k) => k.length >= 2 && !AUTO_GENERIC_EQUIP.includes(k));
    for(const key of [...new Set(keys)]){
      let idx = t.indexOf(key);
      while(idx >= 0){
        mentions.push({equip: e, key, index: idx, end: idx + key.length});
        idx = t.indexOf(key, idx + 1);
      }
    }
  }
  /* 長關鍵字優先，去除重疊（如碎漿機進料螺旋蓋過碎漿機） */
  mentions.sort((a, b) => (b.key.length - a.key.length) || (a.index - b.index));
  const claimed = [];
  const kept = [];
  for(const m of mentions){
    if(claimed.some(([s, e]) => m.index < e && m.end > s)) continue;
    claimed.push([m.index, m.end]);
    kept.push(m);
  }
  kept.sort((a, b) => a.index - b.index);
  const byEquip = new Map();
  for(const m of kept){
    const before = t.slice(Math.max(0, m.index - 4), m.index);
    const endpoint = /(進|進入|接至|接到|送進|送至|回至|至|到)$/.test(before.trim()) ||
      /進$/.test(before);
    if(!byEquip.has(m.equip.id)) byEquip.set(m.equip.id, []);
    byEquip.get(m.equip.id).push({...m, endpoint});
  }
  const detected = [], endpoints = [], alreadySelected = [];
  for(const [id, list] of byEquip){
    const e = list[0].equip;
    const workMention = list.find((m) => !m.endpoint);
    if(!workMention){
      endpoints.push(e.name.replaceAll("輥", "轆"));
      continue;
    }
    if(selectedIds.has(String(id))){
      alreadySelected.push(e.name.replaceAll("輥", "轆"));
      continue;
    }
    /* 工作類型：離設備提及最近的關鍵字（同句優先） */
    let best = null;
    for(const [wt, re] of AUTO_WORK_KEYWORDS){
      const g = new RegExp(re.source, "g");
      let mm;
      while((mm = g.exec(t))){
        const dist = Math.min(Math.abs(mm.index - workMention.end),
          Math.abs(workMention.index - (mm.index + mm[0].length)));
        const sameClause = !/[，。；;]/.test(t.slice(
          Math.min(mm.index, workMention.index),
          Math.max(mm.index, workMention.end)));
        const score = dist + (sameClause ? 0 : 1000);
        if(!best || score < best.score) best = {wt, score};
      }
    }
    const workType = best && best.score < 1000 ? best.wt
      : (WORK_TYPES.includes(defaultWorkType) ? defaultWorkType : "更換");
    /* 單位提示：設備前方最近的單位名稱（如抄三靴式壓榨） */
    let unit = "";
    const beforeText = t.slice(Math.max(0, workMention.index - 10),
      workMention.index);
    for(const u of ALL_UNITS) if(beforeText.includes(u)) unit = u;
    detected.push({
      entry: {id: e.id, name: e.name.replaceAll("輥", "轆"), area: e.area,
        system: e.subsystem || "", workType, unit, fromText: true},
      matched: list[0].key, workType, unit});
  }
  return {detected, endpoints, alreadySelected};
}
function findCatalogItem(kind, name){
  return (catalog[kind] || []).find((x) => x.name.trim() === name.trim()) || null;
}
function findAutoItem(kind, names, pattern){
  for(const n of names || []){
    const it = findCatalogItem(kind, n);
    if(it) return it;
  }
  if(pattern)
    return (catalog[kind] || []).find((x) => pattern.test(x.name.trim())) || null;
  return null;
}
/* 材料名稱不帶長度（固定長度規格如立布 100mm、U BOLT 規格保留），
   長度寫備註 */
function cleanAutoMaterialName(name){
  return String(name || "").trim()
    .replace(/\(\d+(?:\.\d+)?M\)/gi, "")
    .replace(/\*\d+(?:\.\d+)?M(?=\s|\(|$)/gi, "")
    .trim();
}
function autoRow(kind, item, qty, source, confidence, remark, extra){
  if(!item) return null;
  return {kind, name: kind === "material"
      ? cleanAutoMaterialName(item.name) : String(item.name).trim(),
    unit: item.unit, price: Number(item.price) || 0,
    qty, category: item.category || "",
    source: item.estimated ? `${source}・推算待確認` : source,
    confidence: item.estimated ? "低" : confidence,
    remark: remark !== undefined ? remark : autoRemark(kind, item),
    checked: true, ...(extra || {})};
}
function autoSynthRow(kind, name, unit, qty, source, confidence, remark, extra){
  return {kind, name, unit, price: 0, qty, category: "", source, confidence,
    remark: remark || "", checked: true, ...(extra || {})};
}
/* 閥配套：同管徑搭接短管＋法蘭＋Packing＋螺栓，法蘭口閥兩側各一組；
   規格跟閥名 10K／20K 同步（20K 配 20S 短管） */
function valveSizeOf(name){
  const n = String(name || "").trim();
  if(!n.includes("閥")) return "";
  const m = n.match(/^(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?)"/);
  return m ? m[1].replace(/\s+/, " ") : "";
}
function valveSides(name){
  const n = String(name || "");
  if(n.includes("牙口")) return 1;
  return (n.includes("法蘭口") || /10K|20K/.test(n)) ? 2 : 1;
}
function valveCompanionItems(valveName, valveQty){
  const size = valveSizeOf(valveName);
  if(!size) return [];
  const spec = /20K/.test(valveName) ? "20" : "10";
  const sets = valveSides(valveName) * (parseNonNeg(valveQty) || 1);
  const out = [];
  const add = (item, qty) => { if(item) out.push({item, qty}); };
  add(findAutoItem("material", [`${size}"*${spec}S 搭接短管(SUS304)`]), sets);
  add(findAutoItem("material", [`${size}"*${spec}K 法蘭(SS400)`]), sets);
  add(findAutoItem("material", [`${size}"*${spec}K*3t Packing(PTFE)`]), sets);
  const bolt = AUTO_BOLT_MAP[size];
  if(bolt) add(findCatalogItem("material", bolt[0]), sets * bolt[1]);
  return out;
}
/* ---------- 排序：材料設備→閥→管→管件→其他（同類管徑大到小）；
   工資設備→直管→加工→零件裝配→工具機（同類尺寸小到大） ---------- */
function autoRowSizeNum(name){
  const m = String(name || "").match(/^(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?)"/);
  return m ? autoSizeNum(m[1]) : 0;
}
function materialSortRank(row){
  const n = row.name || "", cat = row.category || "";
  if(cat.includes("設備") || n.includes("設備本體")) return 0;
  if(n.includes("閥")) return 1;
  if(/鋼管|不銹鋼管|碳鋼管|軟管/.test(n)) return 2;
  if(/彎頭|三通|搭接短管|法蘭|Packing|大小頭|立布|由任|由令|管帽|卜申|內牙接頭|伸縮接頭/.test(n)) return 3;
  return 4;
}
function laborSortRank(row){
  const n = (row.name || "").trim(), cat = row.category || "";
  if(cat === "設備拆裝") return 0;
  if(EQUIP_FEE_NAMES.includes(n) || /堆高機|吊車|高空作業車|鷹架搭設/.test(n)) return 4;
  if(n.includes("直管裝配")) return 1;
  if(/銲口|切口|插管|法蘭銲接|牙口彎頭/.test(n)) return 2;
  return 3; /* 閥安裝／軟管／管架／SUPPORT／U BOLT／牙口／由令／特殊製作 */
}
function compareAutoRows(a, b){
  if(a.kind !== b.kind) return a.kind === "material" ? -1 : 1;
  if(a.kind === "material"){
    const r = materialSortRank(a) - materialSortRank(b);
    if(r) return r;
    const s = autoRowSizeNum(b.name) - autoRowSizeNum(a.name);
    if(s) return s;
  } else {
    const r = laborSortRank(a) - laborSortRank(b);
    if(r) return r;
    const s = autoRowSizeNum(a.name) - autoRowSizeNum(b.name);
    if(s) return s;
  }
  return 0; /* 同類同尺寸保持原順序（stable sort） */
}
const sortAutoRows = (rows) => [...rows].sort(compareAutoRows);
/* 編輯頁整理排序：只排非空白列，空白列留最後；既有草稿不強制重排，
   按按鈕才排 */
function sortDraftRows(kind){
  const arr = kind === "material" ? draft.materialRows : draft.laborRows;
  const filled = arr.filter((r) => String(r.name || "").trim());
  const blanks = arr.filter((r) => !String(r.name || "").trim());
  const sorted = filled.map((r) => ({...r, kind})).sort(compareAutoRows)
    .map(({kind: _k, ...r}) => r);
  const target = kind === "material" ? "materialRows" : "laborRows";
  draft[target] = [...sorted, ...blanks];
  renderEstimate();
  queueSave();
  setSaveStatus(kind === "material"
    ? "材料已整理排序：設備→閥→管→管件→其他，同類管徑大到小。"
    : "工資已整理排序：設備→直管→加工→零件裝配→工具機，同類尺寸小到大。");
}
/* 同規格合併：同名同單位同單價合併數量，分組標示併列 */
function mergeAutoRows(rows){
  const out = [], map = new Map();
  const confRank = {高: 3, 中: 2, 低: 1};
  for(const r of rows){
    const key = [r.kind, r.name, r.unit, r.price].join("|");
    const exist = map.get(key);
    if(!exist){
      const copy = {...r};
      map.set(key, copy);
      out.push(copy);
      continue;
    }
    exist.qty = Math.round((parseNonNeg(exist.qty) + parseNonNeg(r.qty)) * 10) / 10;
    if(r.group && exist.group && !exist.group.includes(r.group))
      exist.group = `${exist.group}＋${r.group}`;
    else if(r.group && !exist.group) exist.group = r.group;
    if((confRank[r.confidence] || 2) < (confRank[exist.confidence] || 2))
      exist.confidence = r.confidence;
    exist.explicit = !!(exist.explicit && r.explicit);
    if(/鋼管|不銹鋼管|碳鋼管/.test(exist.name))
      exist.remark = `約${exist.qty}M`;
  }
  return out;
}
/* 高空加權：分散隱含，只增推算工資數量（單列≤20%），明寫數量不增，
   工資單價不改，零星 10% 上限不併入，估價單不顯示加權字樣 */
function applyAutoHighWeight(rows, mode){
  const rate = mode === "aerialScaffold" ? 0.20 : mode === "aerial" ? 0.15 : 0;
  if(!rate) return {rows, rate: 0, before: 0, after: 0};
  let before = 0, after = 0;
  const out = rows.map((r) => {
    if(r.kind !== "labor" || r.explicit || r.category === "設備拆裝" ||
       EQUIP_FEE_NAMES.includes(r.name.trim())) return r;
    const qty = parseNonNeg(r.qty);
    if(qty <= 0) return r;
    before += Math.round(qty * r.price);
    const scaled = qty * (1 + rate);
    const isLength = r.unit === "M" || r.unit === "hr";
    const newQty = isLength ? Math.round(scaled * 10) / 10
      : Math.max(qty, Math.round(scaled));
    after += Math.round(newQty * r.price);
    return {...r, qty: newQty, weighted: true};
  });
  return {rows: out, rate, before, after};
}
function autoSegmentRows(seg, ctx){
  const rows = [];
  const push = (r) => { if(r) rows.push({...r, group: seg.label}); };
  const s = seg.size, spec = seg.spec, L = seg.length;
  const f = seg.complexity.factor;
  const conf = f >= 1.3 ? "低" : "中";
  const scaled = (base) => Math.max(1, Math.round(base * f));
  const elbows = seg.elbows || scaled(2);
  const flangePairs = seg.flanges ? Math.ceil(seg.flanges / 2) : scaled(2);
  const flanges = seg.flanges || flangePairs * 2;
  const supports = seg.supports || Math.max(1, Math.ceil(L / 6));
  const cuts = seg.cuts || scaled(2);
  let welds = seg.welds || Math.round(
    (Math.ceil(L / 6) + elbows * 2 + flanges) * f);
  if(seg.tee) welds += seg.welds ? 0 : 2;
  const mat = (names, pattern, qty, confidence, remark, extra) =>
    push(autoRow("material", findAutoItem("material", names, pattern),
      qty, "數量推算", confidence, remark, extra));
  const lab = (names, pattern, qty, confidence, remark, extra) =>
    push(autoRow("labor", findAutoItem("labor", names, pattern),
      qty, "數量推算", confidence, remark, extra));
  /* 明寫管長材料不放大：10M 就是 10M */
  mat([`${s}"*${spec}S 不銹鋼管(SUS304)`], null, L, "中", `約${L}M`,
    {explicit: true});
  mat([`${s}"*${spec}S 90ﾟ銲接彎頭(SUS304)`], null, elbows,
    seg.elbows ? "中" : conf, undefined, {explicit: !!seg.elbows});
  if(seg.tee === "equal"){
    mat([`${s}"*${spec}S 同徑三通(SUS304)`],
      new RegExp(`^${s.replace("/", "\\/")}"\\*${spec}S.*三通`), 1, "中",
      "同尺寸支管用等徑三通", {explicit: true});
  } else if(seg.tee === "reducer"){
    const item = findAutoItem("material",
      [`${seg.mainSize}"*${s}"*${spec}S 異徑三通(SUS304)`,
       `${seg.mainSize}"*${s}" 異徑三通(SUS304)`],
      /異徑三通/);
    if(item) push(autoRow("material", item, 1, "數量推算", "中",
      "支管小於主管用異徑三通", {explicit: true}));
    else mat([`${seg.mainSize}"*${s}"*${spec}S 不銹鋼銲接同心大小頭(SUS304)`],
      null, 1, "低", "異徑三通（資料庫無此項，暫以大小頭替代待確認）",
      {explicit: true});
  }
  mat([`${s}"*${spec}S 搭接短管(SUS304)`], null, flanges, conf);
  mat([`${s}"*${spec}K 法蘭(SS400)`], null, flanges,
    seg.flanges ? "中" : conf, undefined, {explicit: !!seg.flanges});
  mat([`${s}"*${spec}K*3t Packing(PTFE)`], null, flangePairs, conf);
  const bolt = AUTO_BOLT_MAP[s];
  if(bolt) mat([bolt[0]], null, flangePairs * bolt[1], conf);
  /* 支撐鋼材：SUPPORT 每 6 米一組無條件進位；槽鐵／角鐵 KG 計價，
     預設 SS400，不鏽鋼支撐才 SUS304；備註只顯示約幾 M */
  const sizeNum = autoSizeNum(s);
  const steelRemark = `約${Math.round(supports * 1.5 * 10) / 10}M`;
  const channelKg = Math.round(12 * supports * f);
  const angleKg = Math.round(6 * supports * f);
  const stainless = ctx.stainlessSupport;
  const angleItem = stainless
    ? findAutoItem("material", ["不鏽鋼角鐵50*50*5t(SUS304)"],
        /角鐵50\*50.*SUS304|角鋼50\*50.*SUS304/)
    : findAutoItem("material", ["角鐵50*50*5t(SS400)", "等邊角鐵50*50*5t(SS400)"],
        /角鐵50\*50|角鋼50\*50/);
  const pushAngle = () => {
    if(angleItem) push(autoRow("material", angleItem, angleKg,
      "數量推算", conf, steelRemark));
    else push(autoSynthRow("material",
      stainless ? "角鐵50*50*5t(SUS304)" : "角鐵50*50*5t(SS400)", "KG",
      angleKg, "數量推算", "低", steelRemark));
  };
  if(sizeNum > 4){
    const channelSpec = sizeNum >= 12 ? "150*75*6.5t" : "100*50*5t";
    const channelItem = stainless
      ? findAutoItem("material",
          [`不鏽鋼槽鐵${channelSpec}(SUS304)`, `不鏽鋼槽鐵${channelSpec.replace("t", "MM")}(SUS304)`],
          /不銹鋼槽鐵|不鏽鋼槽鐵/)
      : findAutoItem("material",
          [`槽鐵${channelSpec}(SS400)`, `槽鐵${channelSpec}(6M)(SS400)`],
          new RegExp(`槽鐵${channelSpec.replace(/\*/g, "\\*")}`));
    if(channelItem) push(autoRow("material", channelItem, channelKg,
      "數量推算", conf, steelRemark));
    else push(autoSynthRow("material",
      stainless ? `槽鐵${channelSpec}(SUS304)` : `槽鐵${channelSpec}(SS400)`,
      "KG", channelKg, "數量推算", "低", steelRemark));
  }
  pushAngle();
  mat([`${s}"U BOLT(M20*248mm)(SUS304)`],
    new RegExp(`^${s.replace("/", "\\/")}"U BOLT`), supports, conf);
  /* 工資：銲口／直管裝配／切口／SUPPORT，複雜度連動推算數量 */
  lab([`${s}"銲口(氬銲)`], null, welds, seg.welds ? "中" : conf,
    undefined, {explicit: !!seg.welds});
  lab([`${s}"直管裝配`], null, Math.round(L * f * 10) / 10, conf);
  lab([`${s}"切口`], null, cuts, seg.cuts ? "中" : conf,
    undefined, {explicit: !!seg.cuts});
  lab([`${s}"SUPPORT製作安裝`], null, supports,
    seg.supports ? "中" : conf, undefined, {explicit: !!seg.supports});
  lab([`${s}"U BOLT 裝配`], null, supports, conf);
  if(seg.insertPipe){
    lab([`${seg.insertSize || s}"90ﾟ插管`, `${seg.insertSize || s}"45ﾟ插管`], null, 1, "中",
      "支管小於主管，明寫插管", {explicit: true});
  }
  /* 閥：本體＋配套短管／法蘭／Packing／螺栓＋安裝工資；
     氣動閥廠內提供不計價（單價總價斜線），小管牙口不分規格 */
  if(seg.valves > 0 && seg.valveType){
    const smallThreaded = sizeNum <= 2;
    let valveName = "", laborNames = [];
    if(seg.valveType === "氣動閥"){
      valveName = `${s}"${spec}K 氣動閥(SUS304)`;
      laborNames = [`${s}"氣動閥安裝`];
    } else if(seg.valveType === "逆止閥"){
      valveName = `${s}"${spec}K 橫式逆止閥(SUS304)`;
      laborNames = [`${s}"逆止閥安裝`];
    } else if(seg.valveType === "牙口球塞閥" || smallThreaded){
      valveName = `${s}"10K 手動牙口全流量球塞閥(SUS316)二片式`;
      laborNames = [`${s}"牙口球塞閥安裝`];
    } else if(seg.valveType === "球塞閥"){
      valveName = `${s}"${spec}K 手動法蘭口球塞閥(SUS304)`;
      laborNames = [`${s}"手動法蘭口球塞閥安裝`];
    } else {
      valveName = `${s}"${spec}K 手動法蘭口閘刀閥(SUS304)`;
      laborNames = [`${s}"手動法蘭口閘刀閥安裝`];
    }
    const valveItem = findAutoItem("material", [valveName],
      seg.valveType === "氣動閥"
        ? new RegExp(`^${s.replace("/", "\\/")}".*氣動閥`) : null);
    const valveConf = seg.valveType === "閥" ? "低" : "中";
    if(seg.valveType === "氣動閥"){
      /* 廠內提供：單價 0、備註廠內提供，紙面單價總價畫斜線不計價 */
      if(valveItem) push({...autoRow("material", valveItem, seg.valves,
        "數量推算", valveConf, "廠內提供",
        {explicit: !!seg.valvesExplicit}), price: 0});
      else push(autoSynthRow("material", valveName, "只", seg.valves,
        "數量推算", valveConf, "廠內提供",
        {explicit: !!seg.valvesExplicit}));
    } else if(valveItem){
      push(autoRow("material", valveItem, seg.valves, "數量推算", valveConf,
        undefined, {explicit: !!seg.valvesExplicit}));
    }
    const companionBase = valveItem ? valveItem.name : valveName;
    for(const c of valveCompanionItems(companionBase, seg.valves))
      push(autoRow("material", c.item, c.qty, "數量推算", "中"));
    const laborItem = findAutoItem("labor", laborNames);
    if(laborItem) push(autoRow("labor", laborItem, seg.valves,
      "數量推算", "中", undefined, {explicit: !!seg.valvesExplicit}));
    else if(seg.valveType === "氣動閥")
      push(autoSynthRow("labor", `${s}"氣動閥安裝`, "只", seg.valves,
        "數量推算", "低", "", {explicit: !!seg.valvesExplicit}));
  }
  return rows;
}
function parseAutoSegments(parsedText, p, opts){
  const panelSegs = (opts.segments || []).filter((sg) =>
    sg && (String(sg.content || "").trim() || sg.size || sg.length));
  if(panelSegs.length){
    return panelSegs.map((sg, i) => {
      const content = normalizeAutoText(sg.content || "").parsed;
      const sp = parseAutoDescription(content);
      const specJudge = judgeAutoSpec(content || parsedText, opts.specMode);
      return {label: sg.label || `第${i + 1}段`,
        content, size: sg.size || sp.size || p.size,
        length: parseNonNeg(sg.length) || sp.length,
        valveType: sg.valveType || sp.valveType,
        valves: parseNonNeg(sg.valves) || sp.valves,
        valvesExplicit: parseNonNeg(sg.valves) > 0 || sp.valvesExplicit,
        elbows: sp.elbows, flanges: sp.flanges, supports: sp.supports,
        cuts: sp.cuts, welds: sp.welds,
        complexity: judgeAutoComplexity(content || parsedText,
          sg.complexity && sg.complexity !== "auto" ? sg.complexity
            : opts.complexityMode),
        spec: specJudge.spec, specReason: specJudge.reason};
    }).filter((sg) => sg.size && sg.length > 0);
  }
  /* 描述多段：每個子句各有管徑＋長度時分段，規格逐段判斷 */
  const clauses = parsedText.split(/[，。；;]/).map((c) => c.trim())
    .filter(Boolean);
  const clauseSegs = clauses.map((c) => ({clause: c, sp: parseAutoDescription(c)}))
    .filter((x) => x.sp.size && x.sp.length > 0);
  const complexity = judgeAutoComplexity(parsedText, opts.complexityMode);
  if(clauseSegs.length >= 2){
    return clauseSegs.map((x, i) => {
      const specJudge = judgeAutoSpec(x.clause, opts.specMode);
      return {label: i === 0 ? "主管" : `第${i + 1}段`, content: x.clause,
        size: x.sp.size, length: x.sp.length,
        valveType: x.sp.valveType, valves: x.sp.valves,
        valvesExplicit: x.sp.valvesExplicit,
        elbows: x.sp.elbows, flanges: x.sp.flanges,
        supports: x.sp.supports, cuts: x.sp.cuts, welds: x.sp.welds,
        complexity: judgeAutoComplexity(x.clause, opts.complexityMode),
        spec: specJudge.spec, specReason: specJudge.reason};
    });
  }
  if(!p.size || !(p.length > 0)) return [];
  const specJudge = judgeAutoSpec(parsedText, opts.specMode);
  const seg = {label: "主管", content: parsedText, size: p.size,
    length: p.length, valveType: p.valveType, valves: p.valves,
    valvesExplicit: p.valvesExplicit, elbows: p.elbows,
    flanges: p.flanges, supports: p.supports, cuts: p.cuts, welds: p.welds,
    complexity, spec: specJudge.spec, specReason: specJudge.reason};
  /* 支管接管：同尺寸必須等徑三通不能插管；支管較小才可插管／
     異徑三通，明寫插管才插管 */
  if(p.branchSize){
    if(autoSizeNum(p.branchSize) >= autoSizeNum(p.size)){
      seg.tee = "equal";
      seg.branchNote = "同尺寸支管不能插管，用等徑三通";
    } else if(p.insertPipe){
      seg.insertPipe = true;
      seg.insertSize = p.branchSize;
      seg.branchNote = "支管小於主管且明寫插管，用插管";
    } else {
      seg.tee = "reducer";
      seg.mainSize = p.size;
      seg.size = p.size;
      seg.branchNote = "支管小於主管，用異徑三通";
      /* 異徑三通以支管尺寸標示：另加一列處理 */
      seg.reducerBranch = p.branchSize;
    }
  }
  return [seg];
}

/* 鐵件類工作平台：工作平台／走道／樓梯／欄杆／支撐架／平台依面積或
   長寬推算槽鐵／角鐵公斤（預設 SS400、寫不鏽鋼才 SUS304）、格柵網
   面積（預設鍍鋅 30*3t、不鏽鋼 30*3t(SUS304)，明寫規格優先；
   花紋鋼板資料庫有才帶、沒有改帶格柵網）、製作安裝、銲接與吊車
   輔助；明寫面積／公斤照寫不放大，信心中。鷹架作業平台／平台車
   不算鐵件。係數與 Muse 版一致：平台槽鐵 20KG/M2、角鐵 8KG/M2；
   走道 16／7KG/M2（沒寫寬 0.8M）；欄杆一律 1 1/2"*10S 不鏽鋼管
   (SUS304)，上中下三道橫管＋立柱（高 1.1M、間距約 1M）依長度
   推算，不用角鐵；延伸平台外露三邊各加一道斜撐角鐵；爬梯以
   角鐵兩側立柱＋踏棍推算、不用格柵踏面；樓梯每座槽鐵 55KG、
   角鐵 25KG、踏面格柵網 1.5M2；支撐架每組 60／30KG
   （與平台併述 30／15KG）。 */
function parseAutoIronwork(text){
  const t = String(text || "").replaceAll("鷹架作業平台", "")
    .replaceAll("平台車", "");
  const hasPlatform = /工作平台|平台/.test(t);
  const hasWalkway = /走道/.test(t);
  const hasStairs = /樓梯/.test(t);
  const hasRailing = /欄杆|欄干|扶手/.test(t);
  const hasSupportFrame = /支撐架|支架平台/.test(t);
  const hasLadder = /爬梯|直梯/.test(t);
  const hasExtension = /向外延伸|外伸|延伸平台|延伸/.test(t);
  const hasCheckerPlate = /花紋鋼板/.test(t);
  const hasAntiSlip = /防滑板/.test(t);
  const hasToePlate = /踢腳板/.test(t);
  const hasSafetyGate = /安全門/.test(t);
  const hasSafetyChain = /安全鏈條|鏈條/.test(t);
  const hasHoistFrame = /檢修吊架|吊架/.test(t);
  const hasToolRack = /工具架/.test(t);
  const hasCaster = /萬向輪/.test(t);
  const hasAccessory = hasToePlate || hasSafetyGate || hasSafetyChain ||
    hasHoistFrame || hasToolRack || hasCaster;
  const structural = hasPlatform || hasWalkway || hasStairs || hasRailing ||
    hasSupportFrame || hasLadder;
  if(!structural && !hasAccessory && !hasCheckerPlate && !hasAntiSlip)
    return null;
  const labels = [];
  if(hasPlatform) labels.push("工作平台");
  if(hasWalkway) labels.push("走道");
  if(hasStairs) labels.push("樓梯");
  if(hasRailing) labels.push("欄杆");
  if(hasSupportFrame) labels.push("支撐架");
  if(hasExtension && hasPlatform) labels.push("延伸平台");
  if(hasLadder) labels.push("爬梯");
  if(hasCheckerPlate) labels.push("花紋鋼板");
  if(hasAntiSlip) labels.push("防滑板");
  if(hasToePlate) labels.push("踢腳板");
  if(hasSafetyGate) labels.push("安全門");
  if(hasSafetyChain) labels.push("安全鏈條");
  if(hasHoistFrame) labels.push("檢修吊架");
  if(hasToolRack) labels.push("工具架");
  if(hasCaster) labels.push("萬向輪");
  const stainless = /不鏽鋼|不銹鋼|SUS304/.test(t);
  const dimM = t.match(/(\d+(?:\.\d+)?)\s*(?:M|米|公尺)?\s*[*xX×]\s*(\d+(?:\.\d+)?)\s*(?:M|米|公尺)/i);
  const areaM = t.match(/(\d+(?:\.\d+)?)\s*(?:平方|M2|㎡)/i);
  let platformArea = 0, areaBasis = "";
  if(hasPlatform){
    if(dimM){
      platformArea = Number(dimM[1]) * Number(dimM[2]);
      areaBasis = `平台 ${dimM[1]}M*${dimM[2]}M＝${platformArea}M2（明寫長寬照寫不放大）`;
    } else if(areaM){
      platformArea = Number(areaM[1]);
      areaBasis = `平台 ${platformArea}M2（明寫面積照寫不放大）`;
    } else {
      platformArea = 6;
      areaBasis = "未寫尺寸，平台以 3M*2M＝6M2 推算，請確認";
    }
  }
  let walkwayArea = 0;
  if(hasWalkway){
    const lenM = t.match(/走道[^，。；;]*?(\d+(?:\.\d+)?)\s*(?:M|米|公尺)/i);
    const widthM = t.match(/寬\s*(\d+(?:\.\d+)?)\s*(?:M|米|公尺)/i);
    const len = lenM ? Number(lenM[1]) : 6;
    const width = widthM ? Number(widthM[1]) : 0.8;
    walkwayArea = Math.round(len * width * 10) / 10;
    areaBasis += `${areaBasis ? "；" : ""}走道 ${len}M*${width}M＝${walkwayArea}M2${lenM ? "" : "（長度推算，請確認）"}`;
  }
  const countNear = (keys, units, fallback) => {
    for(const k of keys){
      const after = t.match(new RegExp(k + "\\s*(\\d+(?:\\.\\d+)?)\\s*(?:" + units + ")"));
      if(after) return Number(after[1]);
      const before = t.match(new RegExp("(\\d+(?:\\.\\d+)?)\\s*(?:" + units + ")\\s*" + k));
      if(before) return Number(before[1]);
    }
    return fallback;
  };
  const stairs = hasStairs ? countNear(["樓梯"], "座|組|支", 1) : 0;
  const supportFrames = hasSupportFrame
    ? countNear(["支撐架"], "組|座|支", 1) : 0;
  let railingLen = 0;
  if(hasRailing){
    const explicit = countNear(["欄杆", "欄干", "扶手"], "M|米|公尺", 0);
    if(explicit > 0) railingLen = explicit;
    else if(dimM && hasExtension)
      /* 延伸平台貼既有平台一邊，外露三邊：正面長邊＋兩側短邊 */
      railingLen = Math.max(Number(dimM[1]), Number(dimM[2])) +
        2 * Math.min(Number(dimM[1]), Number(dimM[2]));
    else if(dimM) railingLen = Math.max(0, 2 * (Number(dimM[1]) + Number(dimM[2])) - 1);
    else if(platformArea > 0)
      railingLen = Math.max(0, Math.round((4 * Math.sqrt(platformArea) - 1) * 10) / 10);
    else railingLen = 10;
    areaBasis += `${areaBasis ? "；" : ""}欄杆${hasExtension && dimM ? "外露三邊" : ""}約 ${railingLen}M，不鏽鋼管三道＋立柱`;
  }
  const ladders = hasLadder ? countNear(["爬梯", "直梯"], "座|組|支", 1) : 0;
  const countLoose = (keys, units, fallback) => {
    for(const k of keys){
      const m = t.match(new RegExp(k + "[^，。；;0-9]{0,4}(\\d+(?:\\.\\d+)?)\\s*(?:" + units + ")"));
      if(m) return Number(m[1]);
    }
    return countNear(keys, units, fallback);
  };
  const safetyGates = hasSafetyGate
    ? countLoose(["安全門"], "樘|組|座", 1) : 0;
  const safetyChains = hasSafetyChain
    ? countLoose(["安全鏈條", "鏈條"], "組|條", 1) : 0;
  const hoistFrames = hasHoistFrame
    ? countNear(["檢修吊架", "吊架"], "組|座|支", 1) : 0;
  const toolRacks = hasToolRack
    ? countNear(["工具架"], "組|座|支", 1) : 0;
  let casters = 0;
  if(hasCaster){
    const explicitCasters = countNear(["萬向輪"], "個|顆|只", 0);
    const casterSets = countNear(["萬向輪"], "組", 0);
    casters = explicitCasters || (casterSets ? casterSets * 4 : 4);
  }
  let toePlateLen = 0;
  if(hasToePlate){
    const explicitToe = countNear(["踢腳板"], "M|米|公尺", 0);
    toePlateLen = explicitToe || railingLen ||
      (dimM ? Math.max(0, 2 * (Number(dimM[1]) + Number(dimM[2])) - 1) : 0) ||
      (platformArea > 0
        ? Math.max(0, Math.round((4 * Math.sqrt(platformArea) - 1) * 10) / 10)
        : 10);
    areaBasis += `${areaBasis ? "；" : ""}踢腳板 H100 約 ${toePlateLen}M`;
  }
  if(safetyGates) areaBasis += `${areaBasis ? "；" : ""}自閉安全門 ${safetyGates} 樘`;
  if(safetyChains) areaBasis += `${areaBasis ? "；" : ""}安全鏈條 ${safetyChains} 組`;
  if(ladders) areaBasis += `${areaBasis ? "；" : ""}爬梯 ${ladders} 座（角鐵踏棍）`;
  if(hasExtension && hasPlatform)
    areaBasis += `${areaBasis ? "；" : ""}延伸平台外露三邊斜撐`;
  if(stairs) areaBasis += `${areaBasis ? "；" : ""}樓梯 ${stairs} 座`;
  if(supportFrames) areaBasis += `${areaBasis ? "；" : ""}支撐架 ${supportFrames} 組`;
  const explicitKg = (key) => {
    const m = t.match(new RegExp(key + "\\s*(\\d+(?:\\.\\d+)?)\\s*(?:KG|公斤)", "i"));
    return m ? Number(m[1]) : 0;
  };
  const channelKg = explicitKg("槽鐵") || Math.round(
    platformArea * 20 + walkwayArea * 16 + stairs * 55 +
    supportFrames * (hasPlatform ? 30 : 60));
  /* 欄杆改不鏽鋼管，不再計入角鐵公斤；延伸斜撐三邊各一道
     （約 1.5M/道）、爬梯角鐵立柱＋踏棍（約 40KG/座）計入角鐵 */
  const braceKg = hasExtension && hasPlatform ? Math.round(3 * 1.5 * 3.77) : 0;
  const ladderKg = ladders * 40;
  const angleKg = explicitKg("角鐵") || Math.round(
    platformArea * 8 + walkwayArea * 7 + stairs * 25 + braceKg + ladderKg +
    supportFrames * (hasPlatform ? 15 : 30));
  const railingPosts = railingLen > 0 ? Math.ceil(railingLen / 1) + 1 : 0;
  const railingPipeM = railingLen > 0
    ? Math.round((railingLen * 3 + railingPosts * 1.1) * 10) / 10 : 0;
  const gratingArea = Math.round(
    (platformArea + walkwayArea + stairs * 1.5) * 10) / 10;
  const specM = t.match(/(25\*3t|30\*3t|38\*5t|50\*5t)/i);
  return {labels, stainless, platformArea, walkwayArea, stairs, ladders,
    hasExtension, braceKg, ladderKg, railingPosts, railingPipeM,
    supportFrames, railingLen, channelKg, angleKg, gratingArea,
    gratingSpec: specM ? specM[1].toLowerCase() : "30*3t",
    checkerPlate: hasCheckerPlate, antiSlip: hasAntiSlip,
    surfaceSpec: (t.match(/(?:花紋鋼板|防滑板)\s*(3t|4\.5t|6t)/i) || [])[1]
      ?.toLowerCase() || "4.5t",
    toePlateLen, safetyGates, safetyChains, hoistFrames, toolRacks,
    casters, structural,
    gateDouble: /雙扇/.test(t), chainDouble: /雙道/.test(t),
    casterSize: (t.match(/萬向輪[^，。；;]*?([456])\s*吋/) || [])[1] || "5",
    noCrane: /不要吊車|不用吊車|免吊車/.test(t),
    areaBasis: areaBasis || labels.join("、")};
}
function autoIronworkRows(iron){
  const rows = [];
  const push = (r) => { if(r) rows.push({...r, group: "鐵件"}); };
  const mat = (item, qty, remark) => {
    if(item && qty > 0) push(autoRow("material", item, qty,
      "數量推算", "中", remark));
  };
  const channelItem = iron.stainless
    ? findAutoItem("material", ["不鏽鋼槽鐵100*50*5t(SUS304)"],
        /不鏽鋼槽鐵100/)
    : findAutoItem("material", ["槽鐵100*50*5t(SS400)"], /槽鐵100\*50/);
  mat(channelItem, iron.channelKg,
    `約${Math.round(iron.channelKg / 9.36 * 10) / 10}M`);
  const angleItem = iron.stainless
    ? findAutoItem("material", ["不鏽鋼等邊角鐵50*50*5t(SUS304)"],
        /不鏽鋼.*角鐵50/)
    : findAutoItem("material", ["等邊角鐵50*50*5t(SS400)"],
        /角鐵50\*50/);
  mat(angleItem, iron.angleKg,
    `約${Math.round(iron.angleKg / 3.77 * 10) / 10}M`);
  if(iron.railingPipeM > 0){
    const railItem = findAutoItem("material",
      ['1 1/2"*10S 不鏽鋼管(SUS304)'], /1 1\/2.*10S.*不鏽鋼管/);
    mat(railItem, iron.railingPipeM,
      `欄杆三道＋立柱${iron.railingPosts}支`);
  }
  if(iron.gratingArea > 0){
    const surfaceName = iron.checkerPlate
      ? (iron.stainless
          ? `不鏽鋼花紋鋼板${iron.surfaceSpec}(SUS304)`
          : `花紋鋼板${iron.surfaceSpec}(SS400)`)
      : iron.antiSlip
        ? (iron.stainless
            ? `不鏽鋼防滑板${iron.surfaceSpec}(SUS304)`
            : `防滑板${iron.surfaceSpec}(SS400)`)
        : null;
    const surfaceItem = surfaceName
      ? findAutoItem("material", [surfaceName],
          iron.checkerPlate ? /花紋鋼板/ : /防滑板/)
      : null;
    if(surfaceItem){
      mat(surfaceItem, iron.gratingArea, `約${iron.gratingArea}M2`);
    } else {
      const gratingName = iron.stainless
        ? `不鏽鋼格柵網${iron.gratingSpec}(SUS304)`
        : `鍍鋅格柵網${iron.gratingSpec}`;
      const gratingItem = findAutoItem("material", [gratingName],
        iron.stainless ? /不鏽鋼格柵網/ : /鍍鋅格柵網/);
      mat(gratingItem, iron.gratingArea, `約${iron.gratingArea}M2`);
    }
  }
  if(iron.toePlateLen > 0){
    const toeItem = iron.stainless
      ? findAutoItem("material", ["不鏽鋼踢腳板H100*3t(SUS304)"],
          /不鏽鋼踢腳板/)
      : findAutoItem("material", ["踢腳板H100*3t(SS400)"], /踢腳板H100/);
    mat(toeItem, iron.toePlateLen, `約${iron.toePlateLen}M`);
  }
  if(iron.safetyGates > 0)
    mat(findAutoItem("material",
      [iron.gateDouble ? "自閉安全門(雙扇)" : "自閉安全門(單扇)"],
      /自閉安全門/), iron.safetyGates, "開口防護");
  if(iron.safetyChains > 0)
    mat(findAutoItem("material",
      [iron.chainDouble ? "安全鏈條(雙道)" : "安全鏈條(單道)"],
      /安全鏈條/), iron.safetyChains, "開口防護");
  if(iron.hoistFrames > 0)
    mat(findAutoItem("material", ["檢修吊架"], /檢修吊架/),
      iron.hoistFrames, "");
  if(iron.toolRacks > 0)
    mat(findAutoItem("material", ["工具架"], /工具架/),
      iron.toolRacks, "");
  if(iron.casters > 0)
    mat(findAutoItem("material",
      [`萬向輪含煞車${iron.casterSize}吋`], /萬向輪含煞車/),
      iron.casters, "含煞車");
  if(!iron.structural) return rows;
  const fabQty = Math.max(1,
    Math.ceil(Math.max(iron.gratingArea, iron.platformArea +
      iron.walkwayArea, 1) / 2));
  const fabItem = findAutoItem("labor", ['4"SUPPORT製作安裝'],
    /SUPPORT製作安裝/);
  if(fabItem) push(autoRow("labor", fabItem, fabQty, "數量推算", "中",
    "工作平台製作安裝（每約 2M2 一組）"));
  const weldQty = Math.max(4, Math.round(
    (iron.platformArea + iron.walkwayArea) * 2 + iron.stairs * 4 +
    (iron.ladders || 0) * 6 + (iron.railingLen || 0) * 2 +
    (iron.hasExtension ? 6 : 0) + iron.supportFrames * 4));
  const weldItem = findAutoItem("labor", ['2"銲口(氬銲)']);
  if(weldItem) push(autoRow("labor", weldItem, weldQty, "數量推算", "中",
    "含酸洗,不得以噴塗及拋光處理"));
  return rows;
}

function generateAutoRows(entries, description, opts){
  opts = opts || {};
  const norm = normalizeAutoText(description);
  const parsedText = norm.parsed;
  const p = parseAutoDescription(parsedText);
  const detectedInfo = detectAutoEquipment(parsedText, entries,
    opts.workTypeDefault);
  const allEntries = [...(entries || []),
    ...detectedInfo.detected.map((d) => d.entry)];
  const rows = [];
  const push = (r) => { if(r) rows.push(r); };
  const equipLabor = (entry, laborName, suffix) => {
    const item = catalog.labor.find((i) => i.category === "設備拆裝" && i.name === laborName)
      || findCatalogItem("labor", laborName);
    const unit = validUnit(entry.unit);
    const name = `${unit ? unit + " " : ""}${String(entry.name).replaceAll("輥", "轆")}${suffix}`;
    push({kind: "labor", name, unit: item?.unit || "台",
      price: item ? Number(item.price) || 0 : 0, qty: 1,
      category: "設備拆裝", source: entry.fromText ? "敘述辨識" : "工程模板",
      confidence: "高", remark: "設備本體廠內提供", checked: true,
      explicit: true});
  };
  const fee = (name, qty, confidence, explicit) => {
    const exist = rows.find((r) => r.kind === "labor" && r.name.trim() === name);
    if(exist){
      if(qty > 0) exist.qty = qty;
      if(explicit) exist.explicit = true;
      if(confidence === "中" && exist.confidence === "低") exist.confidence = "中";
      return;
    }
    push(autoRow("labor", findCatalogItem("labor", name), qty, "設備費用",
      confidence, "", {explicit: !!explicit}));
  };
  const workTypes = new Set();
  for(const entry of allEntries){
    const wt = WORK_TYPES.includes(entry.workType) ? entry.workType : "更換";
    workTypes.add(wt);
    if(wt === "更換"){
      equipLabor(entry, "設備拆除", "拆除");
      equipLabor(entry, "設備安裝", "安裝");
      equipLabor(entry, "校正／試車配合", "校正試車");
    } else if(wt === "新增安裝"){
      equipLabor(entry, "設備安裝", "安裝");
      equipLabor(entry, "校正／試車配合", "校正試車");
    } else if(wt === "拆除"){
      equipLabor(entry, "設備拆除", "拆除");
    } else {
      equipLabor(entry, "設備拆裝", "拆裝");
      equipLabor(entry, "校正／試車配合", "校正試車");
    }
  }
  if(workTypes.has("更換")){ fee("吊車費用", 4, "中"); fee("堆高機", 4, "中"); }
  if(workTypes.has("新增安裝")){ fee("吊車費用", 4, "中"); fee("堆高機", 4, "中"); }
  if(workTypes.has("拆除")){ fee("吊車費用", 4, "中"); fee("堆高機", 2, "中"); }
  /* 管路段：逐段生成、同規格合併、分組標示 */
  const segments = parseAutoSegments(parsedText, p, opts);
  const ctx = {stainlessSupport: /不鏽鋼支撐|不銹鋼支撐|SUS304支撐/.test(parsedText)};
  let segRows = [];
  for(const seg of segments){
    if(seg.tee === "reducer" && seg.reducerBranch){
      const mainSeg = {...seg, tee: null};
      segRows.push(...autoSegmentRows(mainSeg, ctx));
      const item = findAutoItem("material",
        [`${seg.mainSize}"*${seg.reducerBranch}"*${seg.spec}S 異徑三通(SUS304)`],
        /異徑三通/);
      if(item) segRows.push({...autoRow("material", item, 1, "數量推算",
        "中", "支管小於主管用異徑三通", {explicit: true}), group: seg.label});
      else {
        const alt = findAutoItem("material",
          [`${seg.mainSize}"*${seg.reducerBranch}"*${seg.spec}S 不銹鋼銲接同心大小頭(SUS304)`]);
        if(alt) segRows.push({...autoRow("material", alt, 1, "數量推算",
          "低", "異徑三通（資料庫無此項，暫以大小頭替代待確認）",
          {explicit: true}), group: seg.label});
      }
    } else {
      segRows.push(...autoSegmentRows(seg, ctx));
    }
  }
  /* 無管長但有閥：仍帶閥本體＋配套＋安裝（以描述管徑） */
  if(!segments.length && p.size && p.valves > 0){
    const specJudge = judgeAutoSpec(parsedText, opts.specMode);
    const valveSeg = {label: "閥", size: p.size, length: 0,
      valveType: p.valveType, valves: p.valves,
      valvesExplicit: p.valvesExplicit, spec: specJudge.spec,
      complexity: judgeAutoComplexity(parsedText, opts.complexityMode)};
    const onlyValve = autoSegmentRows({...valveSeg, length: 6}, ctx)
      .filter((r) => r.name.includes("閥") || /搭接短管|法蘭\(|Packing|螺栓連帽/.test(r.name));
    segRows.push(...onlyValve);
  }
  rows.push(...mergeAutoRows(segRows));
  /* 鐵件類工作平台：槽鐵／角鐵／格柵網／製作安裝／銲接／吊車輔助 */
  const ironwork = parseAutoIronwork(parsedText);
  if(ironwork){
    rows.push(...autoIronworkRows(ironwork));
    if(!ironwork.noCrane) fee("吊車費用", 4, "中");
  }
  /* 高空三段與輔助關鍵字 */
  const high = judgeAutoHigh(parsedText, p, opts.highMode);
  if(high.mode === "aerial" || high.mode === "aerialScaffold"){
    fee("高空作業車費用", p.aerialHours || 4, "中", p.aerialHours > 0);
    if(high.mode === "aerialScaffold")
      fee("鷹架搭設", p.scaffoldArea || 10, "中", p.scaffoldArea > 0);
  }
  if(p.lifting || p.craneHours > 0 || p.forkliftHours > 0){
    fee("吊車費用", p.craneHours || 4, "中", p.craneHours > 0);
    fee("堆高機", p.forkliftHours || 4, "中", p.forkliftHours > 0);
  }
  if(p.testRun && !rows.some((r) => r.name.includes("校正試車"))){
    const item = catalog.labor.find((i) => i.category === "設備拆裝" &&
      i.name === "校正／試車配合") || findCatalogItem("labor", "校正／試車配合");
    if(item) push({kind: "labor", name: item.name, unit: item.unit || "式",
      price: Number(item.price) || 0, qty: 1, category: "設備拆裝",
      source: "工程模板", confidence: "中", remark: "配合試車", checked: true,
      explicit: true});
  }
  if(p.night){
    for(const r of rows.filter((x) => x.kind === "labor" &&
        !EQUIP_FEE_NAMES.includes(x.name.trim())))
      if(!String(r.remark || "").includes("夜間加班"))
        r.remark = r.remark ? `${r.remark}；含夜間加班` : "含夜間加班";
  }
  if(p.acidWash){
    const welds = rows.filter((r) => r.name.includes("銲口"));
    if(welds.length){
      for(const r of welds) r.remark = "含酸洗,不得以噴塗及拋光處理";
    } else {
      for(const r of rows.filter((x) => x.kind === "labor" &&
          !EQUIP_FEE_NAMES.includes(x.name.trim())))
        if(!String(r.remark || "").includes("酸洗"))
          r.remark = r.remark ? `${r.remark}；含酸洗` : "含酸洗";
    }
  }
  const sorted = sortAutoRows(rows);
  const weight = applyAutoHighWeight(sorted,
    opts.weightEnabled === false ? "none" : high.mode);
  const result = sortAutoRows(weight.rows);
  result.meta = {
    corrections: norm.corrections,
    detected: detectedInfo.detected,
    endpoints: detectedInfo.endpoints,
    alreadySelected: detectedInfo.alreadySelected,
    entries: allEntries,
    segments: segments.map((sg) => ({label: sg.label, size: sg.size,
      length: sg.length, spec: sg.spec, specReason: sg.specReason,
      complexity: sg.complexity, branchNote: sg.branchNote || ""})),
    complexity: judgeAutoComplexity(parsedText, opts.complexityMode),
    high,
    weight: {rate: weight.rate, before: weight.before, after: weight.after,
      enabled: opts.weightEnabled !== false},
    parsed: p,
    ironwork,
  };
  return result;
}
function appendAutoRows(rows, entries){
  /* 自動生成確認寫入時清理：工資預帶設備費用列數量空白者用不到移除
     （生成已帶入同名列時也避免與預帶空白列重複）；已填數量保留。
     寫入順序與預覽一致（材料／工資各自排序後附加）。 */
  const beforeFees = draft.laborRows.length;
  draft.laborRows = draft.laborRows.filter((r) =>
    !(EQUIP_FEE_NAMES.includes(String(r.name || "").trim()) &&
      parseNonNeg(r.qty) === 0));
  const removedFees = beforeFees - draft.laborRows.length;
  let mat = 0, lab = 0;
  for(const r of sortAutoRows(rows)){
    const target = r.kind === "material" ? draft.materialRows : draft.laborRows;
    const row = {name: r.name, unit: r.unit, price: r.price, qty: r.qty,
      remark: r.remark || "", category: r.category || ""};
    const blankIdx = target.findIndex((x) => !String(x.name || "").trim());
    if(blankIdx >= 0) target[blankIdx] = row; else target.push(row);
    if(r.kind === "material") mat++; else lab++;
  }
  for(const e of entries || []){
    if(!draft.equipmentList.some((x) => x.id === e.id && x.unit === e.unit &&
        x.workType === e.workType)) draft.equipmentList.push(e);
  }
  const last = draft.equipmentList[draft.equipmentList.length - 1];
  draft.equipment = last || null;
  draft.workType = last ? (last.workType || "") : draft.workType;
  return {mat, lab, removedFees};
}
function openAutoGenerate(){
  let entries = (draft.equipmentList || []).map((e) => ({...e}));
  let workType = draft.workType || "更換";
  let unit = "";
  let area = "";
  let specMode = "auto", complexityMode = "auto", highMode = "auto";
  let weightEnabled = true;
  let panelSegments = [];
  let genRows = null;
  const areas = [...new Set(equipment.map((e) => e.area))];
  const areaCount = (a) => equipment.filter((e) => e.area === a).length;
  openModal(`<div class="modal-card w-xl picker-card auto-card" role="dialog" aria-modal="true" aria-label="自動生成估價單">
    <div class="picker-head"><h2>自動生成估價單</h2>
      <button type="button" id="agClose">關閉 ✕</button></div>
    <details class="collapse-box"><summary>說明：選設備＋工作類型＋一句話描述生成明細草稿，點此展開</summary>
    <div class="auto-help collapse-body">
      <p>選設備（可多台）＋工作類型＋一句話描述，生成明細草稿預覽；逐列勾選、改數量後確認附加到目前估價單，不覆寫表頭與工程名稱。設備列單價加入後在估價單上自填。</p>
      <p>描述可寫管徑、長度、閥、彎頭／法蘭數量、介質（蒸汽／高壓／汽電／壓縮空氣／鍋爐自動 20S+20K，漿料／白水／藥液自動 10S+10K，明寫優先）；敘述提到的設備會自動辨識帶模板，「進某設備」只作接管端點；同尺寸支管用等徑三通不能插管，支管較小才可插管／異徑三通；氣動閥廠內提供不計價；繞管／雜亂自動複雜；高空／屋頂自動帶高空車，提鷹架再加鷹架；鐵件類（工作平台／走道／樓梯／爬梯／欄杆／支撐架／平台，例：一樓半平台向外延伸1M*2M含欄杆，一樓外面往上爬梯）依面積或長寬推算槽鐵／角鐵公斤（預設SS400、寫不鏽鋼才SUS304；欄杆一律1 1/2吋10S不鏽鋼管三道＋立柱，延伸平台外露三邊斜撐，爬梯角鐵踏棍）、格柵網面積（預設鍍鋅30*3t、不鏽鋼SUS304，花紋鋼板／防滑板面材、踢腳板、安全門、安全鏈條、檢修吊架、工具架、萬向輪提到就帶）、製作安裝、銲接與吊車輔助，明寫面積／長寬數量照寫不放大，預覽標推算理由、信心中。逐字稿同音字（散漿機、氣動閥、法蘭、鷹架、堆高機、吊車、漿料、蒸汽、白水、抄紙、乾燥缸）與中文數字（八吋、十米）會自動校正並在預覽標示。</p>
    </div></details>
    <div style="margin-top:12px"><input class="manager-input" id="agSearch"
      placeholder="搜尋設備名稱、別名或廠內編號，點選加入（可多台）…" aria-label="搜尋設備"></div>
    <div class="auto-area-row" id="agAreas" role="group" aria-label="依大區篩選設備">
      <button type="button" data-ag-area="" class="active" aria-pressed="true">全部（${fmt(equipment.length)} 台）</button>
      ${areas.map((a) => `<button type="button" data-ag-area="${esc(a)}"
        aria-pressed="false">${esc(a)}（${areaCount(a)} 台）</button>`).join("")}
    </div>
    <p class="picker-status" id="agCount" role="status"></p>
    <div class="picker-list auto-equip-list" id="agList"></div>
    <p class="work-label">工作類型（套用到新加入的設備）</p>
    <div class="work-pills" id="agWork">
      ${WORK_TYPES.map((w) => `<button type="button" data-work="${w}"
        class="${w === workType ? "active" : ""}" aria-pressed="${w === workType}">${w}</button>`).join("")}
    </div>
    <div id="agUnit">
      <div class="unit-head"><p class="work-label">單位（可不選）</p>
        <button type="button" data-unit="" class="unit-none active" aria-pressed="true">不選單位</button></div>
      <div class="unit-grid">
        ${UNIT_GROUPS.map((g) => `<div class="unit-col">
          <span class="unit-group-label">${esc(g.group)}</span>
          ${g.units.map((u) => `<button type="button" data-unit="${esc(u)}" aria-pressed="false">${esc(u)}</button>`).join("")}
        </div>`).join("")}
      </div>
    </div>
    <p class="picker-chosen" id="agChosen" role="status"></p>
    <label class="auto-desc-label">一句話描述
      <textarea class="manager-input auto-desc" id="agDesc" rows="2"
        placeholder="例如：抄三靴式壓榨機更換，主管 8 吋拉一隻同尺寸管路 10M 進散漿機，中間加氣動閥控制，屋頂高空作業"></textarea></label>
    <p class="work-label">規格判斷</p>
    <div class="work-pills auto-pills-3" id="agSpec">
      <button type="button" data-spec="auto" class="active" aria-pressed="true">自動判斷</button>
      <button type="button" data-spec="10" aria-pressed="false">10S+10K</button>
      <button type="button" data-spec="20" aria-pressed="false">20S+20K</button>
    </div>
    <p class="work-label">複雜度</p>
    <div class="work-pills auto-pills-5" id="agComplexity">
      <button type="button" data-complexity="auto" class="active" aria-pressed="true">自動（一般）</button>
      ${AUTO_COMPLEXITY.map((c) => `<button type="button" data-complexity="${c.key}"
        aria-pressed="false">${c.label} ${c.factor}</button>`).join("")}
    </div>
    <p class="work-label">高空作業</p>
    <div class="work-pills auto-pills-4" id="agHigh">
      <button type="button" data-high="auto" class="active" aria-pressed="true">自動判斷</button>
      <button type="button" data-high="none" aria-pressed="false">不用</button>
      <button type="button" data-high="aerial" aria-pressed="false">高空車 4hr</button>
      <button type="button" data-high="aerialScaffold" aria-pressed="false">高空車＋鷹架</button>
    </div>
    <div class="unit-head"><p class="work-label">多段管路（選填，填了以分段為準）</p>
      <button type="button" class="unit-none" id="agAddSegment">＋ 新增一段</button></div>
    <div id="agSegments"></div>
    <div class="picker-actions">
      <button type="button" class="btn-secondary-text" id="agCancel">取消</button>
      <button type="button" class="btn-accent" id="agGenerate">生成明細草稿</button>
    </div>
    <div id="agPreview"></div>
    <div id="agConfirmBar" class="auto-confirm-bar hidden">
      <span id="agConfirmTotal" role="status"></span>
      <button type="button" class="btn-accent" id="agConfirm">確認寫入估價單</button>
    </div>
  </div>`, "drawer");
  const drawList = () => {
    const hits = filterEquipment(equipment, $("agSearch").value, area, "", "");
    $("agCount").textContent =
      `符合 ${fmt(hits.length)} 台（清單顯示 5 項高度，捲動可達全部）`;
    $("agList").innerHTML = hits.length
      ? hits.map((e) => `<button type="button" class="picker-item" data-eid="${e.id}">
          <span>${esc(e.name.replaceAll("輥", "轆"))}</span>
          <span class="sub">${esc(e.area)} ＞ ${esc(e.subsystem || "")}${e.plant_no ? "・" + esc(e.plant_no) : ""}</span></button>`).join("")
      : `<p class="picker-empty">查無符合設備。</p>`;
    $("agList").querySelectorAll("[data-eid]").forEach((el) => el.onclick = () => {
      const e = equipment.find((x) => x.id === Number(el.dataset.eid));
      if(!e) return;
      entries.push({id: e.id, name: e.name.replaceAll("輥", "轆"), area: e.area,
        system: e.subsystem || "", workType, unit});
      genRows = null; drawChosen(); drawPreview();
    });
  };
  const drawChosen = () => {
    $("agChosen").innerHTML = entries.length
      ? `已選 ${entries.length} 台：` + entries.map((e, i) =>
          `<span class="equip-chip">${esc(equipmentRowName(e))}
            <button type="button" class="equip-chip-x" data-ag-remove="${i}"
              aria-label="移除 ${esc(equipmentRowName(e))}">✕</button></span>`).join(" ")
      : "尚未選設備（也可以只寫描述生成，敘述提到的設備會自動辨識）。";
    $("agChosen").querySelectorAll("[data-ag-remove]").forEach((b) => b.onclick = () => {
      entries.splice(Number(b.dataset.agRemove), 1);
      genRows = null; drawChosen(); drawPreview();
    });
  };
  const drawSegments = () => {
    $("agSegments").innerHTML = panelSegments.map((sg, i) => `
      <div class="auto-segment" data-seg="${i}">
        <div class="unit-head"><strong>第${i + 1}段</strong>
          <button type="button" class="auto-del" data-seg-del="${i}"
            aria-label="刪除第${i + 1}段">✕</button></div>
        <input class="manager-input" data-seg-field="content" value="${esc(sg.content || "")}"
          placeholder="內容（如：蒸汽管、漿料管進碎漿機）" aria-label="第${i + 1}段內容">
        <div class="auto-segment-grid">
          <input class="manager-input" data-seg-field="size" value="${esc(sg.size || "")}"
            placeholder="管徑（如 8）" aria-label="第${i + 1}段管徑">
          <input class="manager-input" data-seg-field="length" type="number" min="0" step="any"
            value="${esc(sg.length || "")}" placeholder="長度 M" aria-label="第${i + 1}段長度">
          <select class="manager-input" data-seg-field="valveType" aria-label="第${i + 1}段閥種類">
            ${["", "氣動閥", "閘刀閥", "球塞閥", "牙口球塞閥", "逆止閥"].map((v) =>
              `<option value="${v}" ${sg.valveType === v ? "selected" : ""}>${v || "無閥"}</option>`).join("")}
          </select>
          <input class="manager-input" data-seg-field="valves" type="number" min="0" step="any"
            value="${esc(sg.valves || "")}" placeholder="閥數量" aria-label="第${i + 1}段閥數量">
          <select class="manager-input" data-seg-field="complexity" aria-label="第${i + 1}段複雜度">
            <option value="auto" ${!sg.complexity || sg.complexity === "auto" ? "selected" : ""}>複雜度自動</option>
            ${AUTO_COMPLEXITY.map((c) => `<option value="${c.key}"
              ${sg.complexity === c.key ? "selected" : ""}>${c.label} ${c.factor}</option>`).join("")}
          </select>
        </div>
      </div>`).join("");
    $("agSegments").querySelectorAll("[data-seg-field]").forEach((el) => {
      el.oninput = el.onchange = () => {
        const i = Number(el.closest("[data-seg]").dataset.seg);
        panelSegments[i][el.dataset.segField] = el.value;
      };
    });
    $("agSegments").querySelectorAll("[data-seg-del]").forEach((b) => b.onclick = () => {
      panelSegments.splice(Number(b.dataset.segDel), 1);
      drawSegments();
    });
  };
  const regenerate = () => {
    genRows = generateAutoRows(entries, $("agDesc").value, {
      specMode, complexityMode, highMode, weightEnabled,
      segments: panelSegments, workTypeDefault: workType});
    drawPreview();
  };
  const drawPreview = () => {
    const box = $("agPreview");
    const confirmBar = $("agConfirmBar");
    if(!genRows){ box.innerHTML = ""; confirmBar.classList.add("hidden"); return; }
    if(!genRows.length){
      confirmBar.classList.add("hidden");
      box.innerHTML = `<p class="picker-empty">生成不到明細：請選設備，或在描述寫管徑與長度／閥（例如「10 吋 20 米，閘刀閥 2 個」）或鐵件（例如「工作平台3M*2M含欄杆樓梯」）。</p>`;
      return;
    }
    const meta = genRows.meta || {};
    const metaLines = [];
    if(meta.corrections?.length)
      metaLines.push(`逐字稿校正：${meta.corrections.map((c) =>
        `${c.from}→${c.to}`).join("、")}`);
    if(meta.detected?.length)
      metaLines.push(`敘述辨識設備：${meta.detected.map((d) =>
        `${d.unit ? d.unit + " " : ""}${d.entry.name}（${d.workType}）`).join("、")}`);
    if(meta.endpoints?.length)
      metaLines.push(`接管端點（不帶設備工資）：${meta.endpoints.join("、")}`);
    if(meta.alreadySelected?.length)
      metaLines.push(`已選設備不重複帶入：${meta.alreadySelected.join("、")}`);
    for(const sg of meta.segments || [])
      metaLines.push(`${sg.label}：${sg.size}" ${sg.length}M，規格 ${sg.spec}S+${sg.spec}K（${sg.specReason}），複雜度${sg.complexity.label} ${sg.complexity.factor}${sg.branchNote ? "；" + sg.branchNote : ""}`);
    if(meta.ironwork)
      metaLines.push(`鐵件判斷：${meta.ironwork.labels.join("、")}，${meta.ironwork.areaBasis}；槽鐵／角鐵公斤、格柵網面積、製作安裝、銲接與吊車輔助依推算帶入，信心中（${meta.ironwork.stainless ? "不鏽鋼 SUS304" : "預設 SS400＋鍍鋅格柵網，寫不鏽鋼才 SUS304"}），請確認規格與數量再寫入。`);
    if(meta.high)
      metaLines.push(`高空：${meta.high.mode === "none" ? "不用"
        : meta.high.mode === "aerial" ? "高空車 4hr" : "高空車 4hr＋鷹架 10m2"}（${meta.high.reason}）`);
    const section = (kind, title) => {
      const items = genRows.map((r, i) => ({r, i})).filter((x) => x.r.kind === kind);
      if(!items.length) return "";
      return `<p class="work-label">${title}</p><div class="auto-rows">` + items.map(({r, i}) => `
        <div class="auto-row">
          <label class="auto-check"><input type="checkbox" data-ag-check="${i}" ${r.checked ? "checked" : ""}>
            <span class="auto-name">${esc(r.name)}${r.remark
              ? `<span class="auto-remark">（${esc(r.remark)}）</span>` : ""}</span></label>
          <span class="auto-meta">${esc(r.unit)}・${r.price === 0 && r.remark === "廠內提供"
            ? "廠內提供不計價" : "單價 " + fmt(r.price)}${r.category === "設備拆裝" ? "（自填）" : ""}</span>
          <span class="auto-badge">${r.group ? esc(r.group) + "・" : ""}${esc(r.source)}・信心${esc(r.confidence)}${r.explicit ? "・明寫" : ""}</span>
          <input class="manager-input auto-qty" type="number" min="0" step="any"
            data-ag-qty="${i}" value="${esc(r.qty)}" aria-label="${esc(r.name)}數量">
          <button type="button" class="auto-del" data-ag-del="${i}" aria-label="刪除 ${esc(r.name)}">✕</button>
        </div>`).join("") + `</div>`;
    };
    const total = genRows.filter((r) => r.checked)
      .reduce((s, r) => s + Math.round(parseNonNeg(r.qty) * r.price), 0);
    const w = meta.weight || {};
    const weightHtml = w.rate > 0 ? `
      <label class="auto-weight"><input type="checkbox" id="agWeight"
        ${weightEnabled ? "checked" : ""}>
        高空試算已分散調整（差額約 ${fmt(w.after - w.before)} 元），取消勾選還原</label>` : "";
    box.innerHTML = (metaLines.length
        ? `<details class="collapse-box auto-meta-box"><summary>備註標示提醒（${metaLines.length} 項）：${esc(metaLines[0])}</summary><div class="collapse-body">${metaLines.map((l) =>
            `<p>${esc(l)}</p>`).join("")}</div></details>` : "") +
      section("material", "材料（設備→閥→管→管件→其他）") +
      section("labor", "工資（設備→直管→加工→零件裝配→工具機）") +
      weightHtml;
    confirmBar.classList.remove("hidden");
    $("agConfirmTotal").textContent =
      `勾選合計（不含零星與費率）：${fmt(total)} 元`;
    box.querySelectorAll("[data-ag-check]").forEach((c) => c.onchange = () => {
      genRows[Number(c.dataset.agCheck)].checked = c.checked; drawPreview();
    });
    box.querySelectorAll("[data-ag-qty]").forEach((inp) => inp.onchange = () => {
      genRows[Number(inp.dataset.agQty)].qty = parseNonNeg(inp.value); drawPreview();
    });
    box.querySelectorAll("[data-ag-del]").forEach((b) => b.onclick = () => {
      genRows.splice(Number(b.dataset.agDel), 1); drawPreview();
    });
    const weightBox = $("agWeight");
    if(weightBox) weightBox.onchange = () => {
      weightEnabled = weightBox.checked;
      regenerate();
    };
    $("agConfirm").onclick = () => {
      const chosen = genRows.filter((r) => r.checked && parseNonNeg(r.qty) > 0);
      if(!chosen.length) return;
      const {mat, lab, removedFees} = appendAutoRows(chosen,
        genRows.meta?.entries || entries);
      closeModal();
      renderEstimate();
      queueSave();
      setSaveStatus(`自動生成已附加材料 ${mat} 列、工資 ${lab} 列到估價單${removedFees ? `，預帶設備費用空白列已移除 ${removedFees} 列` : ""}，表頭與工程名稱未更動；設備列單價請在估價單上自填，數量請再確認。`);
    };
  };
  $("agSearch").oninput = drawList;
  $("agAreas").querySelectorAll("[data-ag-area]").forEach((b) => b.onclick = () => {
    area = b.dataset.agArea;
    $("agAreas").querySelectorAll("[data-ag-area]").forEach((x) => {
      x.classList.toggle("active", x === b);
      x.setAttribute("aria-pressed", x === b);
    });
    drawList();
  });
  $("agWork").querySelectorAll("[data-work]").forEach((b) => b.onclick = () => {
    workType = b.dataset.work;
    $("agWork").querySelectorAll("[data-work]").forEach((x) => {
      x.classList.toggle("active", x === b);
      x.setAttribute("aria-pressed", x === b);
    });
  });
  $("agUnit").querySelectorAll("[data-unit]").forEach((b) => b.onclick = () => {
    unit = validUnit(b.dataset.unit);
    $("agUnit").querySelectorAll("[data-unit]").forEach((x) => {
      const on = (x.dataset.unit || "") === unit;
      x.classList.toggle("active", on);
      x.setAttribute("aria-pressed", on);
    });
  });
  const pillGroup = (id, attr, set) => {
    $(id).querySelectorAll(`[data-${attr}]`).forEach((b) => b.onclick = () => {
      set(b.dataset[attr]);
      $(id).querySelectorAll(`[data-${attr}]`).forEach((x) => {
        x.classList.toggle("active", x === b);
        x.setAttribute("aria-pressed", x === b);
      });
    });
  };
  pillGroup("agSpec", "spec", (v) => { specMode = v; });
  pillGroup("agComplexity", "complexity", (v) => { complexityMode = v; });
  pillGroup("agHigh", "high", (v) => { highMode = v; });
  $("agAddSegment").onclick = () => {
    panelSegments.push({content: "", size: "", length: "",
      valveType: "", valves: "", complexity: "auto"});
    drawSegments();
  };
  const desc = $("agDesc");
  const growDesc = () => {
    desc.style.height = "auto";
    desc.style.height = Math.max(56, desc.scrollHeight) + "px";
  };
  desc.oninput = growDesc;
  growDesc();
  $("agGenerate").onclick = () => {
    regenerate();
    $("agPreview").scrollIntoView({block: "nearest"});
  };
  $("agClose").onclick = closeModal;
  $("agCancel").onclick = closeModal;
  drawList(); drawChosen(); drawSegments();
}

/* ---------- 預帶文字（admin，資料來源差異） ---------- */
function openDefaultsEditor(){
  const h = (headerDefaults && headerDefaults.header) || {};
  const f = (headerDefaults && headerDefaults.footer) || {};
  const field = (id, label, val) =>
    `<label>${label}<input class="manager-input" id="df_${id}" value="${esc(val || "")}"></label>`;
  openModal(`<div class="modal-card w-lg scroll-modal" role="dialog" aria-modal="true" aria-label="預帶文字">
    <h2>預帶文字（新草稿自動帶入）</h2>
    <div class="form-grid" style="margin-top:12px">
      ${field("company", "公司名稱", h.company)}${field("plant", "廠別", h.plant)}
      ${field("designer", "設計者", h.designer)}${field("phone", "電話", h.phone)}
      ${field("paymentTerms", "付款條件", f.paymentTerms)}
      ${field("vendorQuote", "廠商報價", f.vendorQuote)}
      ${field("responsible", "負責人", f.responsible)}
      ${field("address", "地址", f.address)}${field("footerPhone", "頁尾電話", f.footerPhone)}
    </div>
    <div class="modal-actions">
      <button type="button" class="btn-secondary-text" id="dfCancel">取消</button>
      <button type="button" class="btn-confirm-accent" id="dfSave">儲存</button>
    </div></div>`);
  $("dfCancel").onclick = closeModal;
  $("dfSave").onclick = async () => {
    const val = (id) => $("df_" + id).value.trim();
    headerDefaults = {
      header: {company: val("company"), plant: val("plant"),
               designer: val("designer"), phone: val("phone")},
      footer: {paymentTerms: val("paymentTerms"), vendorQuote: val("vendorQuote"),
               responsible: val("responsible"), address: val("address"),
               footerPhone: val("footerPhone")}};
    const {error} = await sb.from("app_settings")
      .upsert({key: "header_defaults", value: headerDefaults,
               updated_at: new Date().toISOString()});
    if(error){ setSaveStatus("預帶文字儲存失敗，請檢查連線後再修改一次"); return; }
    closeModal();
    setSaveStatus("預帶文字已儲存，新草稿會自動帶入");
  };
}

/* ---------- 分頁切換 ---------- */
function syncTabs(){
  document.querySelectorAll("#tabs button").forEach((b) =>
    b.classList.toggle("active", b.dataset.tab === view));
  $("mainEstimate").classList.toggle("hidden", view !== "estimate");
  $("tab-equipment").classList.toggle("hidden", view !== "equipment");
  $("tab-catalog").classList.toggle("hidden", view !== "catalog");
  $("tab-outputs").classList.toggle("hidden", view !== "outputs");
}
$("tabs").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-tab]");
  if(!btn) return;
  view = btn.dataset.tab;
  if(view !== "estimate"){ preview = false; printNotice = ""; }
  syncTabs();
  renderAll();
});
function renderAll(){
  syncTabs();
  renderToolbar();
  if(view === "estimate") renderEstimate();
  else if(view === "equipment") renderEquipment();
  else if(view === "catalog") renderCatalog();
  else if(view === "outputs") renderOutputs();
  $("floatingBtns").classList.toggle("hidden", view !== "estimate" || preview);
}


function bindSearchInput(id, onValue){
  const el = $(id);
  if(!el) return;
  let composing = false;
  el.addEventListener("compositionstart", () => { composing = true; });
  el.addEventListener("compositionend", () => {
    composing = false;
    onValue(el.value);
  });
  el.addEventListener("input", () => { if(!composing) onValue(el.value); });
}

/* ---------- 設備資料庫 ---------- */
const PIPE_ACCESSORIES = {
  "漿料管": ["蝶閥", "刀閘閥", "磁式流量計", "濃度計", "膨脹接頭"],
  "白水管": ["蝶閥", "止回閥", "Y 型過濾器", "流量計"],
  "清水／製程水": ["球閥", "減壓閥", "過濾器", "壓力表"],
  "蒸汽管": ["截止閥", "安全閥", "疏水閥", "減壓閥", "膨脹彎管", "保溫", "管架"],
  "冷凝水管": ["疏水閥", "止回閥", "Y 型過濾器", "流量計"],
  "沼氣管": ["阻火器", "水封", "洩壓閥", "冷凝水排放閥", "氣體偵測器", "防爆接線"],
  "SRF／燃料風送": ["旋轉閥", "風送管", "彎頭耐磨襯", "袋式除塵器"],
  "煙氣管": ["煙道", "膨脹接頭", "擋板閥", "採樣口", "CEMS 探頭"],
  "壓縮空氣": ["球閥", "過濾器", "調壓閥", "油水分離器"],
  "化學藥品": ["球閥", "止回閥", "安全閥", "防腐管材", "洩漏收集盤"],
  "冷卻水": ["蝶閥", "止回閥", "膨脹接頭", "流量計"],
  "鍋爐給水／純水": ["止回閥", "調節閥", "流量計", "取樣冷卻器"],
  "廢水／污泥": ["刀閘閥", "止回閥", "流量計", "液位計"],
};
let equipState = {kw: "", area: "", system: "", tag: "", showAll: false, form: null, formError: ""};
function renderEquipment(){
  const areas = [...new Set(equipment.map((e) => e.area))];
  const systems = [...new Set(equipment.map((e) => e.subsystem).filter(Boolean))];
  const tags = [...new Set(equipment.flatMap((e) => e.pipeline_tags || []))];
  const areaSummary = areas.map((a) =>
    `${a} ${equipment.filter((e) => e.area === a).length} 台`).join("、");
  const hits = filterEquipment(equipment, equipState.kw, equipState.area,
    equipState.system, equipState.tag);
  const shown = equipState.showAll ? hits : hits.slice(0, 100);
  const form = equipState.form;
  $("tab-equipment").innerHTML = `
    <div class="manager-head">
      <details class="collapse-box" style="flex:1;min-width:0"><summary>設備共 ${fmt(equipment.length)} 台，點此展開各區台數</summary><div class="collapse-body">${esc(areaSummary)}。設備本體由其他單位採購，估價只算安裝、維修、拆裝、更換工料。</div></details>
      ${isAdmin() ? `<button type="button" class="btn-accent" id="addEquipBtn" style="padding-inline:16px">＋ 新增設備</button>` : ""}
    </div>
    <div class="manager-tools">
      <input class="manager-input" id="equipSearch" type="search"
        placeholder="搜尋設備名稱、別名（英文/型式）或廠內編號…" aria-label="搜尋設備"
        value="${esc(equipState.kw)}">
      <select id="equipArea" aria-label="依大區篩選">
        <option value="">全部大區</option>
        ${areas.map((a) => `<option value="${esc(a)}" ${equipState.area === a ? "selected" : ""}>${esc(a)}（${equipment.filter((e) => e.area === a).length} 台）</option>`).join("")}
      </select>
      <select id="equipSystem" aria-label="依子系統篩選">
        <option value="">全部子系統</option>
        ${systems.map((s) => `<option value="${esc(s)}" ${equipState.system === s ? "selected" : ""}>${esc(s)}</option>`).join("")}
      </select>
      <select id="equipTag" aria-label="依管線類別篩選">
        <option value="">全部管線類別</option>
        ${tags.map((t) => `<option value="${esc(t)}" ${equipState.tag === t ? "selected" : ""}>${esc(t)}（${equipment.filter((e) => (e.pipeline_tags || []).includes(t)).length} 台）</option>`).join("")}
      </select>
    </div>
    ${equipState.tag ? `<details class="collapse-box"><summary>管線類別「${esc(equipState.tag)}」說明，點此展開</summary><div class="collapse-body">管線類別「${esc(equipState.tag)}」為推論整理，待確認；管路附件：${esc((PIPE_ACCESSORIES[equipState.tag] || []).join("、"))}（附件清單供相關項目推薦使用，不列入材料項目）</div></details>` : ""}
    ${form ? equipmentFormHtml(form) : ""}
    <p class="desc" role="status">符合 ${fmt(hits.length)} 台${hits.length > shown.length ? `，顯示前 ${shown.length} 台` : ""}</p>
    ${hits.length === 0
      ? `<div class="empty-state">查無符合設備，可用「＋ 新增設備」新增。</div>`
      : `<div class="cards grid2">${shown.map(equipmentCardHtml).join("")}</div>`}
    ${hits.length > shown.length
      ? `<div class="show-all-row"><button type="button" class="btn-secondary-text" id="equipShowAll">顯示全部 ${fmt(hits.length)} 台</button></div>` : ""}`;
  bindSearchInput("equipSearch", (v) => {
    equipState.kw = v; equipState.showAll = false;
    renderEquipment();
    const el = $("equipSearch");
    el.focus(); el.setSelectionRange(el.value.length, el.value.length);
  });
  $("equipArea").onchange = (e) => { equipState.area = e.target.value; equipState.showAll = false; renderEquipment(); };
  $("equipSystem").onchange = (e) => { equipState.system = e.target.value; equipState.showAll = false; renderEquipment(); };
  $("equipTag").onchange = (e) => { equipState.tag = e.target.value; equipState.showAll = false; renderEquipment(); };
  const addBtn = $("addEquipBtn");
  if(addBtn) addBtn.onclick = () => {
    equipState.form = {id: null, area: equipState.area || areas[0] || "", subsystem: "",
      name: "", aliases: "", plant_no: "", spec: "", weight: "", pipe_size: "",
      note: "", tags: "", inferred: false};
    equipState.formError = "";
    renderEquipment();
  };
  const showAllBtn = $("equipShowAll");
  if(showAllBtn) showAllBtn.onclick = () => { equipState.showAll = true; renderEquipment(); };
  $("tab-equipment").querySelectorAll("[data-editequip]").forEach((b) =>
    b.onclick = () => {
      const e = equipment.find((x) => x.id === Number(b.dataset.editequip));
      equipState.form = {id: e.id, area: e.area, subsystem: e.subsystem || "",
        name: e.name, aliases: (e.aliases || []).join("、"), plant_no: e.plant_no || "",
        spec: e.spec || "", weight: e.weight || "", pipe_size: e.pipe_size || "",
        note: e.note || "", tags: (e.pipeline_tags || []).join("、"),
        inferred: !!e.inferred};
      equipState.formError = "";
      renderEquipment();
      window.scrollTo(0, 0);
    });
  $("tab-equipment").querySelectorAll("[data-delequip]").forEach((b) =>
    b.onclick = () => {
      const e = equipment.find((x) => x.id === Number(b.dataset.delequip));
      askConfirm("刪除設備",
        `確定要刪除設備「${e.name}」（${e.area}＞${e.subsystem || ""}）嗎？刪除後選設備清單將不再出現；估價單的工程名稱與明細不受影響。`,
        "確定刪除", async () => {
          const {error} = await sb.from("equipment").delete().eq("id", e.id);
          if(error){ equipmentSaveFailed(); return; }
          equipment = equipment.filter((x) => x.id !== e.id);
          if(equipState.form?.id === e.id) equipState.form = null;
          queueEquipmentSave();
          renderEquipment();
        });
    });
  if(form) bindEquipmentForm();
}
function equipmentCardHtml(e){
  const alias = (e.aliases || []).length ? `（${esc(e.aliases.join("、"))}）` : "";
  const specs = [e.spec ? `規格 ${e.spec}` : "", e.weight ? `重量 ${e.weight}` : "",
                 e.pipe_size ? `接管 ${e.pipe_size}` : ""].filter(Boolean).join("・");
  return `<article class="item-card">
    <p class="card-name">${esc(e.name.replaceAll("輥", "轆"))}<span class="muted" style="font-weight:400;font-size:14px">${alias}</span></p>
    <p class="card-sub">${esc(e.area)} ＞ ${esc(e.subsystem || "")}${e.plant_no ? `・廠內編號 ${esc(e.plant_no)}` : ""}</p>
    ${(e.pipeline_tags || []).length ? `<p class="card-line">管線：${esc(e.pipeline_tags.join("、"))}</p>` : ""}
    ${specs ? `<p class="card-line">${esc(specs)}</p>` : ""}
    ${e.note ? `<p class="card-sub">${esc(e.note)}</p>` : ""}
    ${isAdmin() ? `<div class="card-actions">
      <button type="button" class="act-accent" data-editequip="${e.id}">編輯</button>
      <button type="button" class="act-danger" data-delequip="${e.id}">刪除</button>
    </div>` : ""}
  </article>`;
}
function equipmentFormHtml(form){
  const areas = [...new Set(equipment.map((e) => e.area))];
  const systems = [...new Set(equipment.map((e) => e.subsystem).filter(Boolean))];
  const field = (key, label, extra) =>
    `<label>${label}<input class="manager-input" id="ee_${key}" value="${esc(form[key] ?? "")}" ${extra || ""}></label>`;
  return `<div class="form-card" aria-label="${form.id ? "編輯設備" : "新增設備"}">
    <h2>${form.id ? "編輯設備" : "新增設備"}</h2>
    <div class="form-grid">
      <label>大區<input class="manager-input" id="ee_area" list="eeAreas" value="${esc(form.area)}">
        <datalist id="eeAreas">${areas.map((a) => `<option value="${esc(a)}">`).join("")}</datalist></label>
      <label>子系統<input class="manager-input" id="ee_subsystem" list="eeSystems"
        placeholder="如 壓榨部、乾燥部" value="${esc(form.subsystem)}">
        <datalist id="eeSystems">${systems.map((s) => `<option value="${esc(s)}">`).join("")}</datalist></label>
      ${field("name", "設備名稱")}
      ${field("aliases", "別名（英文/型式）")}
      ${field("plant_no", "廠內編號")}
      ${field("spec", "規格")}
      <label>重量<input class="manager-input" id="ee_weight" placeholder="12,500 kg" value="${esc(form.weight)}"></label>
      <label>接管尺寸<input class="manager-input" id="ee_pipe_size" placeholder="4&quot; 10K" value="${esc(form.pipe_size)}"></label>
      ${field("note", "備註")}
      ${field("tags", "管線類別（頓號分隔）")}
    </div>
    ${equipState.formError ? `<p class="form-error" role="alert">${esc(equipState.formError)}</p>` : ""}
    <div class="form-actions">
      <button type="button" class="btn-secondary-text" id="eeCancel">取消</button>
      <button type="button" class="btn-accent" id="eeSave">儲存設備</button>
    </div></div>`;
}
function bindEquipmentForm(){
  $("eeCancel").onclick = () => { equipState.form = null; renderEquipment(); };
  $("eeSave").onclick = async () => {
    const val = (k) => $("ee_" + k).value.trim();
    const rawName = val("name");
    const name = rawName.replaceAll("輥", "轆");
    const aliases = val("aliases").split(/[、,，]/).map((s) => s.trim()).filter(Boolean);
    if(rawName.includes("輥") && !aliases.includes(rawName)) aliases.push(rawName);
    const rec = {area: val("area"), subsystem: val("subsystem"), name,
      aliases, plant_no: val("plant_no"), spec: val("spec"), weight: val("weight"),
      pipe_size: val("pipe_size"), note: val("note"),
      pipeline_tags: val("tags").split(/[、,，]/).map((s) => s.trim()).filter(Boolean),
      inferred: equipState.form.inferred || false,
      updated_at: new Date().toISOString()};
    if(!name){ equipState.formError = "設備名稱不可空白。"; renderEquipment(); return; }
    if(!rec.area){ equipState.formError = "大區不可空白。"; renderEquipment(); return; }
    const id = equipState.form.id;
    const q = id ? sb.from("equipment").update(rec).eq("id", id).select().single()
                 : sb.from("equipment").insert({...rec, sort_order: 9999}).select().single();
    const {data, error} = await q;
    if(error){ equipmentSaveFailed(); return; }
    if(id) equipment[equipment.findIndex((x) => x.id === id)] = data;
    else equipment.push(data);
    equipState.form = null;
    queueEquipmentSave();
    renderEquipment();
  };
}

/* ---------- 單價資料庫 ---------- */
let catalogState = {kind: "material", kw: "", category: "", showAll: false,
                    form: null, formError: "", dupAck: false};
const ceilPrice = (base, markup) => Math.ceil(base * markup - 1e-9);
function renderCatalog(){
  const kind = catalogState.kind;
  const kindLabel = kind === "material" ? "材料" : "工資";
  const items = catalog[kind];
  const cats = [...new Set(items.map((x) => x.category))];
  const q = catalogState.kw.trim().toLowerCase();
  const hits = items.filter((x) =>
    (!catalogState.category || x.category === catalogState.category) &&
    (!q || x.name.toLowerCase().includes(q) || x.category.toLowerCase().includes(q) ||
     String(x.note || "").toLowerCase().includes(q)));
  const shown = catalogState.showAll ? hits : hits.slice(0, 100);
  const narrow = matchMedia("(max-width: 767px)").matches;
  const form = catalogState.form;
  $("tab-catalog").innerHTML = `
    <div class="manager-head">
      <div class="segmented kind-seg" role="tablist" aria-label="資料庫種類">
        <button type="button" data-kind="material" role="tab"
          aria-selected="${kind === "material"}" class="${kind === "material" ? "active" : ""}">材料（${fmt(catalog.material.length)} 筆）</button>
        <button type="button" data-kind="labor" role="tab"
          aria-selected="${kind === "labor"}" class="${kind === "labor" ? "active" : ""}">工資（${fmt(catalog.labor.length)} 筆）</button>
      </div>
      ${isAdmin() ? `<button type="button" class="btn-accent" id="addCatalogBtn"
          style="flex:1;padding-inline:16px">＋ 新增${kindLabel}項目</button>
        <button type="button" class="btn-danger-outline" id="restoreSeedBtn"
          style="flex:1">還原原始估價資料</button>` : ""}
    </div>
    ${kind === "labor" ? `<p class="desc strong">工資單價依公司規定（新屋廠設計組不銹鋼配管基準工資 2019/08/05），可修改，但不輕易更新。</p>` : ""}
    <details class="collapse-box"><summary>單價計算與更新說明，點此展開</summary><div class="collapse-body desc">計價單價＝ROUNDUP（基礎單價 × 加權倍數）。直接修改計價單價會標示「手填」，之後改基礎單價或倍數不會自動覆寫，可按「依公式重算」恢復自動計算。修改資料庫不會改動已填入估價明細的金額，重新選取項目時才帶入新單價。材料單價已於 2026-12-14 依上傳的 21 份估價 Excel 明細更新 133 項（取實際單價平均數）；3 項異常同日核准處理：1/2"雙頭立布 87→25 元、槽鐵150*75*6.5t 40→39 元/KG、3"*10S 90ﾟ銲接彎頭保留 385 元；工資單價依公司規定基準工資（2019/08/05），同日核對僅更正 3"牙口球塞閥安裝 279→276 元，其餘未更動，可修改但不輕易更新。標示「推算待確認」者為推算單價（共 130 筆），確認後可在編輯中取消標示；槽鐵／角鐵備註欄含單位重量，估價單備註仍只顯示約幾 M。工資類「設備費用」（鷹架搭設 310 元/m2、堆高機 1,500 元/hr、吊車費用 2,400 元/hr、高空作業車費用 1,700 元/hr）平均單價為估算值，可自行修改；「設備拆裝」（設備安裝／拆除／拆裝／更換、校正／試車配合）單價可在估價單設備工資列直接自填，資料庫價格僅作預設帶入。</div></details>
    <div class="manager-tools">
      <input class="manager-input" id="catalogSearch" type="search"
        placeholder="搜尋名稱或分類關鍵字…" aria-label="搜尋單價項目關鍵字"
        value="${esc(catalogState.kw)}">
      <select id="catalogCategory" aria-label="依分類篩選">
        <option value="">全部分類</option>
        ${cats.map((c) => `<option value="${esc(c)}" ${catalogState.category === c ? "selected" : ""}>${esc(c)}</option>`).join("")}
      </select>
    </div>
    ${form ? catalogFormHtml(form, kindLabel, cats) : ""}
    <p class="desc" role="status">符合 ${fmt(hits.length)} 筆（其中推算待確認 ${fmt(hits.filter((x) => x.estimated).length)} 筆）${hits.length > shown.length ? `，顯示前 ${shown.length} 筆` : ""}</p>
    ${hits.length === 0
      ? `<div class="empty-state">查無符合項目。</div>`
      : narrow
        ? `<div class="cards">${shown.map(catalogCardHtml).join("")}</div>`
        : catalogTableHtml(shown)}
    ${hits.length > shown.length
      ? `<div class="show-all-row"><button type="button" class="btn-secondary-text" id="catalogShowAll">顯示全部 ${fmt(hits.length)} 筆</button></div>` : ""}`;
  $("tab-catalog").querySelectorAll("[data-kind]").forEach((b) => b.onclick = () => {
    catalogState.kind = b.dataset.kind;
    catalogState.category = "";
    catalogState.showAll = false;
    catalogState.form = null;
    renderCatalog();
  });
  bindSearchInput("catalogSearch", (v) => {
    catalogState.kw = v; catalogState.showAll = false;
    renderCatalog();
    const el = $("catalogSearch");
    el.focus(); el.setSelectionRange(el.value.length, el.value.length);
  });
  $("catalogCategory").onchange = (e) => {
    catalogState.category = e.target.value; catalogState.showAll = false; renderCatalog();
  };
  const addBtn = $("addCatalogBtn");
  if(addBtn) addBtn.onclick = () => {
    catalogState.form = {id: null,
      category: catalogState.category || cats[0] || "", name: "",
      unit: kind === "material" ? "PC" : "式", base_price: "",
      markup: kind === "material" ? "1.1" : "1", price: "", is_manual: false,
      estimated: false, note: ""};
    catalogState.formError = ""; catalogState.dupAck = false;
    renderCatalog();
  };
  const restoreBtn = $("restoreSeedBtn");
  if(restoreBtn) restoreBtn.onclick = () => askConfirm("還原原始估價資料",
    "確定要還原嗎？單價資料庫將回到原始材料 803 筆（含槽鐵／角鐵、氣動閥、異徑三通、碳鋼 sch.40、不鏽鋼軟管、格柵網、鐵板、花紋鋼板、防滑板、踢腳板、工作平台配件、萬向輪等擴充項目，其中推算待確認 163 筆）與工資 295 筆（依公司規定基準工資 2019/08/05，含設備費用 4 筆與設備拆裝 5 筆待定價），您新增或修改的項目會被清除；目前估價草稿與設備資料庫不會被清空。",
    "確定還原", async () => {
      setSaveStatus("保存中…");
      const {error} = await sb.rpc("restore_seed_prices");
      if(error){ setSaveStatus("還原保存失敗，請再試一次"); return; }
      const prices = await fetchAll("price_items", "sort_order");
      catalog.material = prices.filter((p) => p.kind === "material");
      catalog.labor = prices.filter((p) => p.kind === "labor");
      setSaveStatus("已還原原始估價資料");
      renderCatalog();
    });
  const showAllBtn = $("catalogShowAll");
  if(showAllBtn) showAllBtn.onclick = () => { catalogState.showAll = true; renderCatalog(); };
  bindCatalogActions(kind, kindLabel);
  if(form) bindCatalogForm(kind, kindLabel);
}
function catalogCardHtml(x){
  return `<article class="item-card">
    <p class="card-name">${esc(x.name)}${x.is_manual ? `<span class="badge-manual">手填</span>` : ""}${x.estimated ? `<span class="badge-estimated">推算待確認</span>` : ""}</p>
    <p class="card-sub">${esc(x.category)}・單位 ${esc(x.unit)}</p>
    ${x.note ? `<p class="card-note">${esc(x.note)}</p>` : ""}
    <dl class="card-amounts">
      <div><dt>基礎單價</dt><dd>${fmt(x.base_price)}</dd></div>
      <div><dt>加權倍數</dt><dd>${esc(x.markup)}</dd></div>
      <div><dt>計價單價</dt><dd>${Number(x.price) === 0 ? "待定價" : fmt(x.price)}</dd></div>
    </dl>
    ${isAdmin() ? `<div class="card-actions">
      <button type="button" class="act-accent" data-editcat="${x.id}">編輯</button>
      <button type="button" class="act-border" data-copycat="${x.id}">複製</button>
      <button type="button" class="act-danger" data-delcat="${x.id}">刪除</button>
    </div>` : ""}
  </article>`;
}
function catalogTableHtml(shown){
  return `<div class="table-wrap"><table class="manager-table">
    <thead><tr><th>分類</th><th>名稱</th><th>單位</th>
      <th class="right">基礎單價</th><th class="right">加權倍數</th>
      <th class="right">計價單價</th>${isAdmin() ? "<th>操作</th>" : ""}</tr></thead>
    <tbody>${shown.map((x) => `<tr>
      <td>${esc(x.category)}</td>
      <td>${esc(x.name)}${x.is_manual ? `<span class="badge-manual">手填</span>` : ""}${x.estimated ? `<span class="badge-estimated">推算待確認</span>` : ""}${x.note ? `<div class="card-note">${esc(x.note)}</div>` : ""}</td>
      <td>${esc(x.unit)}</td>
      <td class="right num">${fmt(x.base_price)}</td>
      <td class="right num">${esc(x.markup)}</td>
      <td class="right num">${Number(x.price) === 0 ? "待定價" : fmt(x.price)}</td>
      ${isAdmin() ? `<td class="row-actions">
        <button type="button" class="act-accent" data-editcat="${x.id}">編輯</button>
        <button type="button" class="act-border" data-copycat="${x.id}">複製</button>
        <button type="button" class="act-danger" data-delcat="${x.id}">刪除</button></td>` : ""}
    </tr>`).join("")}</tbody></table></div>`;
}
function bindCatalogActions(kind, kindLabel){
  const openForm = (x, copy) => {
    catalogState.form = {id: copy ? null : x.id, category: x.category,
      name: copy ? `${x.name}（複製）` : x.name, unit: x.unit,
      base_price: String(x.base_price), markup: String(x.markup),
      price: String(x.price), is_manual: !!x.is_manual,
      estimated: !!x.estimated, note: x.note || ""};
    catalogState.formError = ""; catalogState.dupAck = false;
    renderCatalog();
    window.scrollTo(0, 0);
  };
  $("tab-catalog").querySelectorAll("[data-editcat]").forEach((b) =>
    b.onclick = () => openForm(catalog[kind].find((x) => x.id === Number(b.dataset.editcat)), false));
  $("tab-catalog").querySelectorAll("[data-copycat]").forEach((b) =>
    b.onclick = () => openForm(catalog[kind].find((x) => x.id === Number(b.dataset.copycat)), true));
  $("tab-catalog").querySelectorAll("[data-delcat]").forEach((b) =>
    b.onclick = () => {
      const x = catalog[kind].find((v) => v.id === Number(b.dataset.delcat));
      askConfirm("刪除單價項目",
        `確定要刪除${kindLabel}「${x.name}」嗎？刪除後下拉選單將不再出現；已填入估價明細的列不受影響。`,
        "確定刪除", async () => {
          const {error} = await sb.from("price_items").delete().eq("id", x.id);
          if(error){ catalogSaveFailed(); return; }
          catalog[kind] = catalog[kind].filter((v) => v.id !== x.id);
          if(catalogState.form?.id === x.id) catalogState.form = null;
          queueCatalogSave();
          renderCatalog();
        });
    });
}
function catalogFormHtml(form, kindLabel, cats){
  const duplicate = catalog[catalogState.kind].some((i) =>
    i.id !== form.id && i.category.trim() === String(form.category).trim() &&
    i.name.trim() === String(form.name).trim() && String(form.name).trim() !== "");
  return `<div class="form-card" aria-label="${form.id ? "編輯單價項目" : "新增單價項目"}">
    <h2>${form.id ? `編輯${kindLabel}項目` : `新增${kindLabel}項目`}</h2>
    <div class="form-grid">
      <label>分類（可選既有或自填新分類）
        <input class="manager-input" id="ec_category" list="catalogCategories"
          aria-label="分類" value="${esc(form.category)}">
        <datalist id="catalogCategories">${cats.map((c) => `<option value="${esc(c)}">`).join("")}</datalist></label>
      <label class="span2">名稱
        <input class="manager-input" id="ec_name" aria-label="名稱" value="${esc(form.name)}"></label>
      <label>單位<input class="manager-input" id="ec_unit" aria-label="單位" value="${esc(form.unit)}"></label>
      <label>基礎單價（元）<input class="manager-input" id="ec_base" aria-label="基礎單價"
        type="number" min="0" step="any" value="${esc(form.base_price)}"></label>
      <label>加權倍數<input class="manager-input" id="ec_markup" aria-label="加權倍數"
        type="number" min="0" step="any" value="${esc(form.markup)}"></label>
      <label class="span2">備註（note，如槽鐵單位重量；不帶入估價單備註）
        <input class="manager-input" id="ec_note" aria-label="備註"
        value="${esc(form.note || "")}"></label>
      <label>推算待確認
        <input type="checkbox" id="ec_estimated" aria-label="推算待確認"
        ${form.estimated ? "checked" : ""} style="width:20px;height:20px"></label>
      <label>計價單價（元）${form.is_manual ? "・手填" : "・自動計算"}
        <input class="manager-input" id="ec_price" aria-label="計價單價"
        type="number" min="0" step="any" value="${esc(form.price)}"></label>
    </div>
    ${form.is_manual ? `<button type="button" class="recalc-btn" id="ecRecalc">依公式重算（ROUNDUP 基礎單價 × 倍數）</button>` : ""}
    ${catalogState.formError ? `<p class="form-error" role="alert">${esc(catalogState.formError)}</p>` : ""}
    <div class="form-actions">
      <button type="button" class="btn-secondary-text" id="ecCancel">取消</button>
      <button type="button" class="btn-accent" id="ecSave">${duplicate && catalogState.dupAck ? "仍要儲存" : "儲存項目"}</button>
    </div></div>`;
}
function bindCatalogForm(kind, kindLabel){
  const form = catalogState.form;
  const sync = () => {
    form.category = $("ec_category").value;
    form.name = $("ec_name").value;
    form.unit = $("ec_unit").value;
    form.base_price = $("ec_base").value;
    form.markup = $("ec_markup").value;
    form.price = $("ec_price").value;
    form.note = $("ec_note") ? $("ec_note").value : (form.note || "");
    form.estimated = $("ec_estimated") ? $("ec_estimated").checked
      : !!form.estimated;
  };
  const recalc = () => {
    sync();
    if(form.is_manual) return;
    const base = Number(form.base_price), markup = Number(form.markup);
    form.price = Number.isFinite(base) && Number.isFinite(markup) && markup > 0
      ? String(ceilPrice(Math.max(base, 0), markup)) : "";
    $("ec_price").value = form.price;
    catalogState.dupAck = false;
  };
  $("ec_base").oninput = recalc;
  $("ec_markup").oninput = recalc;
  $("ec_price").oninput = () => {
    if(!form.is_manual){
      form.is_manual = true;
      const label = $("ec_price").closest("label");
      if(label && label.firstChild)
        label.firstChild.textContent = "計價單價（元）・手填";
      if(!$("ecRecalc")){
        const btn = document.createElement("button");
        btn.type = "button"; btn.className = "recalc-btn"; btn.id = "ecRecalc";
        btn.textContent = "依公式重算（ROUNDUP 基礎單價 × 倍數）";
        btn.onclick = () => {
          sync();
          const base = Number(form.base_price), markup = Number(form.markup);
          form.is_manual = false;
          form.price = Number.isFinite(base) && Number.isFinite(markup) && markup > 0
            ? String(ceilPrice(Math.max(base, 0), markup)) : form.price;
          renderCatalog();
        };
        $("ec_price").closest(".form-grid").after(btn);
      }
    }
    catalogState.dupAck = false;
  };
  const recalcBtn = $("ecRecalc");
  if(recalcBtn) recalcBtn.onclick = () => {
    sync();
    const base = Number(form.base_price), markup = Number(form.markup);
    form.is_manual = false;
    form.price = Number.isFinite(base) && Number.isFinite(markup) && markup > 0
      ? String(ceilPrice(Math.max(base, 0), markup)) : form.price;
    renderCatalog();
  };
  $("ecCancel").onclick = () => { catalogState.form = null; renderCatalog(); };
  $("ecSave").onclick = async () => {
    sync();
    const name = form.name.trim(), category = form.category.trim(), unit = form.unit.trim();
    const basePrice = Number(form.base_price), markup = Number(form.markup),
          price = Number(form.price);
    const fail = (msg) => { catalogState.formError = msg; renderCatalog(); };
    if(!name) return fail("名稱不可空白。");
    if(!category) return fail("分類不可空白。");
    if(!unit) return fail("單位不可空白。");
    if(!Number.isFinite(basePrice) || basePrice < 0) return fail("基礎單價不可為負數。");
    if(!Number.isFinite(markup) || markup <= 0) return fail("加權倍數需大於 0。");
    if(!Number.isFinite(price) || price < 0) return fail("計價單價不可為負數。");
    const duplicate = catalog[kind].some((i) =>
      i.id !== form.id && i.category.trim() === category &&
      i.name.trim() === name && name !== "");
    if(duplicate && !catalogState.dupAck){
      catalogState.dupAck = true;
      return fail(`提醒：「${category}」分類中已有同名項目「${name}」。確認要儲存請再按一次儲存。`);
    }
    const rec = {kind, category, name, unit, base_price: basePrice, markup,
      price: Math.round(price), is_manual: !!form.is_manual,
      estimated: !!form.estimated, note: String(form.note || "").trim(),
      updated_at: new Date().toISOString()};
    const q = form.id
      ? sb.from("price_items").update(rec).eq("id", form.id).select().single()
      : sb.from("price_items").insert({...rec, sort_order: 9999}).select().single();
    const {data, error} = await q;
    if(error){ catalogSaveFailed(); return; }
    if(form.id) catalog[kind][catalog[kind].findIndex((v) => v.id === form.id)] = data;
    else catalog[kind].push(data);
    catalogState.form = null;
    queueCatalogSave();
    renderCatalog();
  };
}

/* ---------- 成品管理 ---------- */
let outputs = [];
let outputState = {kw: "", kind: "", notice: "", busy: "", infoId: null,
                   loading: false, loadError: false};
const fmtTime = (iso) => new Date(iso).toLocaleString("zh-TW", {hour12: false});
async function renderOutputs(){
  outputState.loading = true;
  drawOutputs();
  const {data, error} = await sb.from("finished_products").select("*")
    .eq("owner", user.id).order("created_at", {ascending: false});
  outputState.loading = false;
  outputState.loadError = !!error;
  outputs = error ? [] : data;
  drawOutputs();
}
function drawOutputs(){
  const kw = outputState.kw.trim().toLowerCase();
  const hits = outputs.filter((o) =>
    (!outputState.kind || o.kind === outputState.kind) &&
    (!kw || o.filename.toLowerCase().includes(kw) ||
     (o.project_name || "").toLowerCase().includes(kw) ||
     (o.estimate_no || "").toLowerCase().includes(kw)));
  const narrow = matchMedia("(max-width: 767px)").matches;
  $("tab-outputs").innerHTML = `
    <div class="manager-head">
      <h2 class="page-title">成品管理</h2>
      <span class="count-text">共 ${fmt(outputs.length)} 筆，符合 ${fmt(hits.length)} 筆</span>
      <span class="spacer"></span>
      <button type="button" class="btn-accent-outline" id="outImportBtn"
        ${importBusy ? "disabled" : ""}>${importBusy ? "解析檔案中…" : "載入本機檔案（PDF、Excel）"}</button>
      <button type="button" class="btn-accent" id="manualSavePdfBtn" style="padding-inline:16px"
        ${outputState.busy ? "disabled" : ""}>${outputState.busy === "pdf" ? "保存中…" : "把目前草稿存為 PDF 成品"}</button>
      <button type="button" class="btn-accent-outline" id="manualSaveExcelBtn"
        ${outputState.busy ? "disabled" : ""}>${outputState.busy === "excel" ? "保存中…" : "把目前草稿存為 Excel 成品"}</button>
    </div>
    <details class="collapse-box"><summary>成品保存與載入修改說明，點此展開</summary><div class="collapse-body desc">每次下載 PDF 或 Excel 會自動存一份到這裡；也可按上方按鈕把目前草稿存為成品留版（不下載）。要修改之前儲存的估價單，按該筆「載入修改」即可把產出當下的內容載回編輯畫面繼續改，修改後下載會產生新成品、原成品保留不覆寫。同名成品多次產出分開保留，重新整理後仍在。手邊既有的估價單 PDF／Excel 檔案（包含舊成品下載的檔案）可按「載入本機檔案」解析後載入編輯，單價預設保留原檔價格，可在編輯頁切換使用資料庫單價。</div></details>
    <div class="manager-tools">
      <input class="manager-input" id="outputSearch" type="search"
        placeholder="搜尋工程名稱或檔名…" aria-label="搜尋成品"
        value="${esc(outputState.kw)}">
      <div class="segmented px16" role="group" aria-label="成品類型篩選">
        ${[["", "全部"], ["pdf", "PDF"], ["excel", "Excel"]].map(([v, label]) =>
          `<button type="button" data-outkind="${v}" aria-pressed="${outputState.kind === v}"
            class="${outputState.kind === v ? "active" : ""}">${label}</button>`).join("")}
      </div>
    </div>
    ${outputState.notice ? `<p class="notice" role="status">${esc(outputState.notice)}</p>` : ""}
    ${outputState.loading
      ? `<p class="desc" role="status">載入成品清單中…</p>`
      : outputState.loadError
        ? `<div class="empty-state">成品清單載入失敗。<br>
             <button type="button" class="btn-secondary-text" id="outReload" style="margin-top:12px">重新載入</button></div>`
        : hits.length === 0
          ? `<div class="empty-state">${outputs.length === 0
              ? "尚無成品。下載 PDF／Excel 後會自動存到這裡，或按上方按鈕把目前草稿存為成品。"
              : "查無符合的成品，請調整搜尋或篩選。"}</div>`
          : narrow
            ? `<div class="cards">${hits.map(outputCardHtml).join("")}</div>`
            : outputTableHtml(hits)}`;
  bindSearchInput("outputSearch", (v) => {
    outputState.kw = v;
    drawOutputs();
    const el = $("outputSearch");
    el.focus(); el.setSelectionRange(el.value.length, el.value.length);
  });
  $("tab-outputs").querySelectorAll("[data-outkind]").forEach((b) =>
    b.onclick = () => { outputState.kind = b.dataset.outkind; drawOutputs(); });
  $("outImportBtn").onclick = () => $("importFile").click();
  $("manualSavePdfBtn").onclick = () => manualSaveOutput("pdf");
  $("manualSaveExcelBtn").onclick = () => manualSaveOutput("excel");
  const reload = $("outReload");
  if(reload) reload.onclick = renderOutputs;
  bindOutputActions();
}
function outputInfoHtml(o){
  const size = o.file_size ? `${fmt(o.file_size)} bytes` : "（未記錄）";
  const snapRates = o.draft_snapshot
    ? normalizeDraft(JSON.parse(JSON.stringify(o.draft_snapshot))).rates : null;
  return `<dl class="info-dl">
    <dt>檔名</dt><dd>${esc(o.filename)}</dd>
    <dt>工程名稱</dt><dd>${esc(o.project_name || "")}</dd>
    <dt>發包單號</dt><dd>${esc(o.estimate_no || "")}</dd>
    <dt>類型</dt><dd>${o.kind === "pdf" ? "PDF" : "Excel"}</dd>
    <dt>總計金額</dt><dd>NT$ ${fmt(o.total)}</dd>
    <dt>頁數</dt><dd>${o.pages ? o.pages + " 頁" : "—"}</dd>
    <dt>檔案大小</dt><dd>${size}</dd>
    <dt>產出時間</dt><dd>${fmtTime(o.created_at)}</dd>
    ${snapRates ? `<dt>費率</dt><dd>零星材料 ${pctText(snapRates.misc)}%、零星工程 ${pctText(snapRates.miscLabor)}%、環安衛 ${pctText(snapRates.safety)}%、管理利潤/工程保險 ${pctText(snapRates.management)}%</dd>` : ""}
    <dt>草稿快照</dt><dd>${o.draft_snapshot ? "有（可載入修改）" : "無（只能重新下載）"}</dd>
  </dl>`;
}
function outputActionsHtml(o, card){
  const noSnap = !o.draft_snapshot;
  const cls = card
    ? {a: "act-accent", b: "act-border", d: "act-danger"}
    : {a: "act-accent", b: "act-border", d: "act-danger"};
  return `<button type="button" class="${cls.a}" data-loadout="${o.id}"
      ${noSnap ? "disabled" : ""}>載入修改</button>
    <button type="button" class="${cls.b}" data-redl="${o.id}"
      ${outputState.busy === "redl:" + o.id ? "disabled" : ""}>${
      outputState.busy === "redl:" + o.id ? "下載中…" : "重新下載"}</button>
    <button type="button" class="${cls.b}" data-info="${o.id}">查看資訊</button>
    <button type="button" class="${cls.d}" data-delout="${o.id}">刪除</button>
    ${noSnap ? `<span class="muted" style="font-size:12px">舊成品無草稿資料，只能重新下載</span>` : ""}`;
}
function outputCardHtml(o){
  return `<article class="item-card">
    <p class="card-name"><span class="badge-kind">${o.kind === "pdf" ? "PDF" : "Excel"}</span>
      ${esc(o.filename)}</p>
    <dl class="card-amounts cols2">
      <div><dt>工程名稱</dt><dd>${esc(o.project_name || "")}</dd></div>
      <div><dt>發包單號</dt><dd>${esc(o.estimate_no || "")}</dd></div>
      <div><dt>總計金額</dt><dd>NT$ ${fmt(o.total)}</dd></div>
      <div><dt>頁數</dt><dd>${o.pages ? o.pages + " 頁" : "—"}</dd></div>
      <div><dt>產出時間</dt><dd>${fmtTime(o.created_at)}</dd></div>
    </dl>
    <div class="card-actions">${outputActionsHtml(o, true)}</div>
    ${outputState.infoId === o.id ? outputInfoHtml(o) : ""}
  </article>`;
}
function outputTableHtml(hits){
  return `<div class="table-wrap"><table class="manager-table">
    <thead><tr><th>類型</th><th>檔名</th><th>工程名稱</th><th>發包單號</th>
      <th class="right">總計金額</th><th class="right">頁數</th><th>產出時間</th><th>操作</th></tr></thead>
    <tbody>${hits.map((o) => `<tr>
      <td><span class="badge-kind">${o.kind === "pdf" ? "PDF" : "Excel"}</span></td>
      <td>${esc(o.filename)}</td>
      <td>${esc(o.project_name || "")}</td>
      <td>${esc(o.estimate_no || "")}</td>
      <td class="right num">NT$ ${fmt(o.total)}</td>
      <td class="right num">${o.pages || "—"}</td>
      <td>${fmtTime(o.created_at)}</td>
      <td class="row-actions">${outputActionsHtml(o, false)}</td></tr>
      ${outputState.infoId === o.id
        ? `<tr><td colspan="8">${outputInfoHtml(o)}</td></tr>` : ""}`).join("")}
    </tbody></table></div>`;
}
function bindOutputActions(){
  $("tab-outputs").querySelectorAll("[data-loadout]").forEach((b) =>
    b.onclick = () => {
      const o = outputs.find((v) => v.id === b.dataset.loadout);
      if(!o.draft_snapshot){
        setSaveStatus(`成品「${o.filename}」沒有草稿資料，無法載入修改，只能重新下載。`);
        return;
      }
      const doLoad = () => {
        try{
          draft = normalizeDraft(JSON.parse(JSON.stringify(o.draft_snapshot)));
          preview = false; printNotice = "";
          view = "estimate";
          renderAll();
          queueSave();
          setSaveStatus(`已載入成品「${o.filename}」（${fmtTime(o.created_at)} 產出）到編輯畫面，可繼續修改；修改後下載會產生新成品，原成品保留不覆寫。`);
        } catch(e){
          setSaveStatus(`載入成品「${o.filename}」失敗，請再試一次。`);
        }
      };
      if(draftHasContent(draft)){
        askConfirm("載入修改",
          `載入成品「${o.filename}」會覆蓋目前編輯中的草稿（頁首頁尾、明細、數量、備註與費率都會換成該成品產出當下的內容）。確定要載入嗎？`,
          "確定載入", doLoad);
      } else doLoad();
    });
  $("tab-outputs").querySelectorAll("[data-info]").forEach((b) =>
    b.onclick = () => {
      outputState.infoId = outputState.infoId === b.dataset.info ? null : b.dataset.info;
      drawOutputs();
    });
  $("tab-outputs").querySelectorAll("[data-redl]").forEach((b) =>
    b.onclick = async () => {
      const o = outputs.find((v) => v.id === b.dataset.redl);
      outputState.busy = "redl:" + o.id;
      drawOutputs();
      let ok = false;
      if(o.storage_path){
        const {data, error} = await sb.storage.from("finished-products")
          .download(o.storage_path);
        if(!error && data){ downloadBlob(data, o.filename); ok = true; }
      }
      outputState.busy = "";
      outputState.notice = ok
        ? `已重新下載：${o.filename}`
        : `重新下載失敗：${o.filename}，請再試一次。`;
      drawOutputs();
    });
  $("tab-outputs").querySelectorAll("[data-delout]").forEach((b) =>
    b.onclick = () => {
      const o = outputs.find((v) => v.id === b.dataset.delout);
      askConfirm("刪除成品",
        `確定要刪除成品「${o.filename}」（${o.kind === "pdf" ? "PDF" : "Excel"}，${fmtTime(o.created_at)} 產出）嗎？檔案本體與草稿快照將一併刪除，無法復原；同名的其他成品不受影響。`,
        "確定刪除", async () => {
          const {error} = await sb.from("finished_products").delete().eq("id", o.id);
          if(error){
            outputState.notice = `刪除失敗：${o.filename}，請再試一次。`;
            drawOutputs();
            return;
          }
          if(o.storage_path)
            await sb.storage.from("finished-products").remove([o.storage_path]);
          outputState.notice = `已刪除成品：${o.filename}`;
          renderOutputs();
        });
    });
}
async function recordOutput(kind, filename, pages, blob){
  const c = calc();
  let storagePath = null;
  if(blob){
    const safe = filename.replace(/[^\w.\-]+/g, "_");
    storagePath = `${user.id}/${crypto.randomUUID()}-${safe}`;
    const {error: upErr} = await sb.storage.from("finished-products")
      .upload(storagePath, blob, {contentType: blob.type, upsert: false});
    if(upErr) return false;
  }
  const {error} = await sb.from("finished_products").insert({
    owner: user.id, filename, project_name: draft.header.projectName,
    estimate_no: draft.header.estimateNo, kind, total: c.total,
    pages: pages || null, storage_path: storagePath,
    draft_snapshot: JSON.parse(JSON.stringify(draft))});
  if(error){
    if(storagePath) await sb.storage.from("finished-products").remove([storagePath]);
    return false;
  }
  if(view === "outputs") renderOutputs();
  return true;
}
async function manualSaveOutput(kind){
  if(outputState.busy) return;
  const label = kind === "pdf" ? "PDF" : "Excel";
  outputState.busy = kind;
  outputState.notice = `正在把目前草稿存為 ${label} 成品…`;
  drawOutputs();
  try{
    const {blob, filename, pages} = kind === "pdf"
      ? await buildPdfBlob() : await buildExcelBlob();
    const saved = await recordOutput(kind, filename, pages, blob);
    if(!saved) throw new Error("save failed");
    outputState.notice = kind === "pdf"
      ? `已把目前草稿存為 PDF 成品：${filename}（共 ${pages} 頁，總計 NT$ ${fmt(calc().total)}）。`
      : `已把目前草稿存為 Excel 成品：${filename}（總計 NT$ ${fmt(calc().total)}）。`;
  } catch(e){
    outputState.notice = `存為 ${label} 成品失敗，請再試一次。`;
  } finally {
    outputState.busy = "";
    if(view === "outputs") renderOutputs();
  }
}

/* ---------- 輸出（Letter、37列、欄寬、列高20、標楷體；與預覽同一紙面模型） ---------- */
function estimateFilename(ext){
  const cleaned = (draft.header.projectName || "")
    .replace(/[\/\\:*?"<>|\u0000-\u001f\u007f]/g, "").trim().replace(/[. ]+$/, "");
  return cleaned ? `${cleaned}_機械估價單.${ext}` : `機械估價單.${ext}`;
}
function downloadBlob(blob, filename){
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
async function buildPdfBlob(){
  const savedPreview = preview;
  preview = true;
  const pages = buildPages();
  const holder = document.createElement("div");
  holder.style.cssText = "position:absolute;left:-9999px;top:0;width:880px;background:#fff";
  holder.innerHTML = pages.map((items, i) => pageHtml(items, i, pages.length)).join("");
  preview = savedPreview;
  holder.querySelectorAll(".page-sheet").forEach((el) => {
    el.style.zoom = 1;
    el.style.marginBottom = "0";
    el.style.boxShadow = "none";
  });
  document.body.appendChild(holder);
  try{
    const {jsPDF} = window.jspdf;
    const pdf = new jsPDF({unit: "pt", format: "letter", orientation: "portrait"});
    const pageEls = holder.querySelectorAll(".page-sheet");
    for(let i = 0; i < pageEls.length; i++){
      const canvas = await html2canvas(pageEls[i], {scale: 2, backgroundColor: "#ffffff"});
      if(i > 0) pdf.addPage("letter", "portrait");
      pdf.addImage(canvas.toDataURL("image/png"), "PNG", 0, 0, 612, 792);
    }
    /* 隱形文字層（不影響視覺格式）：讓下載的 PDF 之後可再載入編輯 */
    try{
      const payload = btoa(unescape(encodeURIComponent(JSON.stringify(draft))));
      pdf.setPage(1);
      pdf.setFontSize(4);
      for(let i = 0; i < payload.length; i += 180)
        pdf.text("MEPWA1:" + payload.slice(i, i + 180), 2, 6 + (i / 180) * 5,
          {renderingMode: "invisible"});
    } catch(e){ /* 文字層失敗不擋下載 */ }
    return {blob: pdf.output("blob"), filename: estimateFilename("pdf"),
            pages: pageEls.length};
  } finally {
    holder.remove();
  }
}
async function downloadPdf(){
  if(pdfBusy) return;
  pdfBusy = true;
  printNotice = "正在產生 PDF…";
  renderToolbar();
  renderInfoBar(buildPages().length);
  try{
    const {blob, filename, pages} = await buildPdfBlob();
    downloadBlob(blob, filename);
    const saved = await recordOutput("pdf", filename, pages, blob);
    printNotice = saved
      ? `PDF 已下載：${filename}（共 ${pages} 頁，Letter 直式），並已存入成品管理。`
      : `PDF 已下載：${filename}（共 ${pages} 頁，Letter 直式）；存入成品管理失敗，請稍後再試。`;
  } catch(e){
    printNotice = "PDF 產生失敗，請改按「列印」並在列印對話框選擇「另存為 PDF」。";
  } finally {
    pdfBusy = false;
    renderEstimate();
  }
}
async function buildExcelBlob(){
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("估價單明細", {
    pageSetup: {paperSize: 1, orientation: "portrait", fitToPage: false}});
  COLS.forEach((w, i) => ws.getColumn(i + 1).width = w);
  const thin = {style: "thin", color: {argb: "FF000000"}};
  const border = {top: thin, left: thin, bottom: thin, right: thin};
  const font = {name: "標楷體", size: 12};
  let rowNo = 0;
  const addRow = (cells, opts) => {
    opts = opts || {};
    rowNo++;
    const row = ws.getRow(rowNo);
    row.height = 20;
    cells.forEach((v, i) => {
      const cell = row.getCell(i + 1);
      cell.value = v === "" || v === undefined ? null : v;
      cell.font = font;
      cell.border = border;
      cell.alignment = {vertical: "middle", wrapText: i === 1 || i === 6,
        horizontal: [0, 2, 3].includes(i) ? "center" : [4, 5].includes(i) ? "right" : "left"};
      if(opts.fill) cell.fill = {type: "pattern", pattern: "solid",
        fgColor: {argb: "FFD9E1EC"}};
      if(typeof v === "number" && i >= 4) cell.numFmt = "#,##0";
    });
    return rowNo;
  };
  const h = draft.header, f = draft.footer;
  const savedPreview = preview;
  preview = true;
  const allPages = buildPages();
  preview = savedPreview;
  const fmtD = (s) => String(s || "").split("-").join("/");
  allPages.forEach((items, pi) => {
    const start = rowNo + 1;
    addRow(["", h.company, "", "", "", "", h.plant]);
    ws.mergeCells(start, 2, start, 6);
    ws.getRow(start).getCell(2).font = {name: "標楷體", size: 20};
    ws.getRow(start).getCell(2).alignment = {horizontal: "center", vertical: "middle"};
    addRow(["", "工程估價單", "", "", "", "", `第 ${pi + 1} 頁 / 共 ${allPages.length} 頁`]);
    ws.mergeCells(start + 1, 2, start + 1, 6);
    ws.getRow(start + 1).getCell(2).font = {name: "標楷體", size: 16};
    ws.getRow(start + 1).getCell(2).alignment = {horizontal: "center", vertical: "middle"};
    addRow(["發包單號:", h.estimateNo, "設計:", h.designer, "預計開工日:", "", fmtD(h.startDate)]);
    addRow(["工程名稱:", h.projectName, "", "", "預計完工日:", "", fmtD(h.finishDate)]);
    ws.mergeCells(start + 3, 2, start + 3, 4);
    addRow(["工程地點:", h.location, "", "", "TEL:", h.phone, `日期:${fmtD(h.date)}`]);
    ws.mergeCells(start + 4, 2, start + 4, 4);
    addRow(["項目", "名稱", "單位", "數量", "單價", "總價", "備註"]);
    const contentRows = [];
    for(const it of items) for(const cells of it.cells) contentRows.push(cells);
    while(contentRows.length < PAGE_CONTENT_ROWS)
      contentRows.push([{text: ""}, {text: ""}, {text: ""}, {text: ""},
                        {text: ""}, {text: ""}, {text: ""}]);
    for(const cells of contentRows.slice(0, PAGE_CONTENT_ROWS)){
      const first = cells[0] || {text: ""};
      if(first.colSpan === 2 && first.grey){
        const rn = addRow([first.text, "", "", "", "", "", ""], {fill: true});
        ws.mergeCells(rn, 1, rn, 2);
        const cell = ws.getRow(rn).getCell(1);
        cell.alignment = {horizontal: "left", vertical: "middle"};
        if(first.noTopBorder) cell.border = {...border, top: {style: null}};
        if(first.noBottomBorder)
          cell.border = {...cell.border, bottom: {style: null}};
        continue;
      }
      const values = [];
      for(let i = 0; i < 7; i++){
        const c = cells[i] || {text: ""};
        let v = c.text ?? "";
        if((i === 3 || i === 4 || i === 5) && v !== "" &&
           !isNaN(String(v).replace(/,/g, "")))
          v = Number(String(v).replace(/,/g, ""));
        values.push(v);
      }
      const rn = addRow(values);
      cells.forEach((c, i) => {
        if(c && c.align)
          ws.getRow(rn).getCell(i + 1).alignment = {
            vertical: "middle", wrapText: i === 1 || i === 6,
            horizontal: c.align};
      });
      if(typeof values[3] === "number" && typeof values[4] === "number" &&
         typeof values[5] === "number")
        ws.getRow(rn).getCell(6).value =
          {formula: `ROUND(D${rn}*E${rn},0)`, result: values[5]};
    }
    const totalRn = addRow(["總價 新台幣 百 拾 萬 千 百 拾 元正NT$", "", "", "", "", "", ""]);
    ws.mergeCells(totalRn, 1, totalRn, 4);
    addRow([`付款辦法:${f.paymentTerms}`, "", "", "", "", "", ""]);
    ws.mergeCells(rowNo, 1, rowNo, 7);
    addRow([`廠商報價:${f.vendorQuote}　負責人:${f.responsible}`, "", "", "", "", "", ""]);
    ws.mergeCells(rowNo, 1, rowNo, 7);
    addRow([`地址:${f.address}　電話:${f.footerPhone}`, "", "", "", "", "", ""]);
    ws.mergeCells(rowNo, 1, rowNo, 7);
    if(pi < allPages.length - 1) ws.rowBreaks.push({id: rowNo, man: 1});
  });
  try{
    const img = Uint8Array.from(atob(window.LOGO_DATA_URI.split(",")[1]),
      (c) => c.charCodeAt(0)).buffer;
    const imgId = wb.addImage({buffer: img, extension: "png"});
    ws.addImage(imgId, {tl: {col: 0, row: 0}, ext: {width: 37, height: 37}});
  } catch(e){ /* logo 失敗不擋輸出 */ }
  const buf = await wb.xlsx.writeBuffer();
  return {blob: new Blob([buf],
      {type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}),
    filename: estimateFilename("xlsx"), pages: allPages.length};
}
async function downloadExcel(){
  if(excelBusy) return;
  excelBusy = true;
  renderToolbar();
  try{
    const {blob, filename, pages} = await buildExcelBlob();
    downloadBlob(blob, filename);
    const saved = await recordOutput("excel", filename, pages, blob);
    const message = saved
      ? `Excel 已下載：${filename}（只有「估價單明細」工作表，公式可再編輯重算），並已存入成品管理。`
      : `Excel 已下載：${filename}（只有「估價單明細」工作表，公式可再編輯重算）；存入成品管理失敗，請稍後再試。`;
    printNotice = message;
    if(!preview) setSaveStatus(message);
  } catch(e){
    printNotice = "Excel 產生失敗，請再試一次。";
    if(!preview) setSaveStatus("Excel 產生失敗，請再試一次");
  } finally {
    excelBusy = false;
    if(view === "estimate") renderEstimate();
    else renderToolbar();
  }
}

/* ---------- 載入本機 PDF / Excel 編輯 ---------- */
const impNum = (v) => {
  if(typeof v === "number") return v;
  const s = String(v ?? "").replace(/,/g,"").trim();
  if(s === "") return null;
  const n = Number(s);
  return isNaN(n) ? null : n;
};
const impStr = (v) => v == null ? "" : String(v).trim();
function impDate(v){
  if(v instanceof Date && !isNaN(v)) return v.toISOString().slice(0,10);
  const s = impStr(v);
  const m = s.match(/(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
  if(m) return `${m[1]}-${m[2].padStart(2,"0")}-${m[3].padStart(2,"0")}`;
  return s;
}
function parseEstimateRows(allRows){
  const rows = allRows.map(r => {
    const a = Array.isArray(r) ? r.slice(0,7) : [r];
    while(a.length < 7) a.push("");
    return a;
  }).filter(r => r.some(c => impStr(c) !== ""));
  if(!rows.length) throw new Error("檔案沒有可解析的內容");
  const d = defaultDraft();
  d.header = {company:"",plant:"",estimateNo:"",designer:"",startDate:"",
    projectName:"",finishDate:"",location:"",phone:"",date:""};
  d.footer = {paymentTerms:"",vendorQuote:"",responsible:"",address:"",footerPhone:""};
  d.miscLabor = "";
  const setH = (k,v) => { if(v && !d.header[k]) d.header[k] = v; };
  const setF = (k,v) => { if(v && !d.footer[k]) d.footer[k] = v; };
  let seenHeaderRow = false;
  rows.forEach((r, ri) => {
    const cells = r.map(impStr);
    if(cells[0] === "項目" && cells[1] === "名稱") seenHeaderRow = true;
    if(cells.some(c => c === "工程估價單") && ri > 0){
      const prev = rows[ri-1].map(impStr).filter(Boolean)
        .sort((a,b)=>b.length-a.length)[0] || "";
      if(prev && !/項目|名稱/.test(prev)){
        const m = prev.match(/^(.*?)[\s　]+(\S+廠)$/);
        if(m){ setH("company", m[1].trim()); setH("plant", m[2].trim()); }
        else setH("company", prev);
      }
    }
    cells.forEach((c, ci) => {
      if(!c) return;
      const next = cells.slice(ci+1).find(x=>x) || "";
      const grab = (re) => { const m = c.match(re); return m ? (m[1].trim() || next) : null; };
      let v;
      if((v = grab(/^發包單號[:：]?\s*(.*)$/)) !== null) setH("estimateNo", v);
      else if((v = grab(/^設計(?:者)?[:：]?\s*(.*)$/)) !== null) setH("designer", v);
      else if((v = grab(/^工程名稱[:：]?\s*(.*)$/)) !== null) setH("projectName", v);
      else if((v = grab(/^工程地點[:：]?\s*(.*)$/)) !== null) setH("location", v);
      else if((v = grab(/^(?:預定開工|預計開工日?)[:：]?\s*(.*)$/)) !== null) setH("startDate", impDate(v));
      else if((v = grab(/^(?:預定完工|預計完工日?)[:：]?\s*(.*)$/)) !== null) setH("finishDate", impDate(v));
      else if((v = grab(/^TEL[:：]?\s*(.*)$/i)) !== null) setH("phone", v);
      else if((v = grab(/^日期[:：]?\s*(.*)$/)) !== null) setH("date", impDate(v));
      else if((v = grab(/^付款(?:辦法|條件)[:：]?\s*(.*)$/)) !== null) setF("paymentTerms", v);
      else if(c.startsWith("廠商報價")){
        const m = c.match(/^廠商報價[:：]?\s*(.*?)(?:[　\s]+負責人[:：]?\s*(.*))?$/);
        if(m){ setF("vendorQuote", m[1].trim()); if(m[2]) setF("responsible", m[2].trim()); }
      }
      else if((v = grab(/^負責人[:：]?\s*(.*)$/)) !== null) setF("responsible", v);
      else if(c.startsWith("地址")){
        const m = c.match(/^地址[:：]?\s*(.*?)(?:[　\s]+電話[:：]?\s*(.*))?$/);
        if(m){ setF("address", m[1].trim()); if(m[2]) setF("footerPhone", m[2].trim()); }
      }
      else if((v = grab(/^電話[:：]?\s*(.*)$/)) !== null){
        if(!seenHeaderRow) setH("phone", v); else setF("footerPhone", v);
      }
    });
  });
  /* 依「項目/名稱」表頭切頁，跳過彙總頁（壹）與重複頁首頁尾 */
  const chunks = []; let cur = [];
  for(const r of rows){
    const cells = r.map(impStr);
    if(cells[0] === "項目" && cells[1] === "名稱"){
      if(cur.length) chunks.push(cur);
      cur = []; continue;
    }
    cur.push(r);
  }
  if(cur.length) chunks.push(cur);
  const material = [], labor = [];
  let mode = null;
  let importedMiscLaborAmount = null, importedMiscLaborRate = false;
  const rateFrom = (r) => {
    const m = impStr(r[6]).match(/([\d.]+)\s*%/);
    if(m) return Number(m[1]) / 100;
    const n = impNum(r[6]);
    return (n !== null && n > 0 && n < 1) ? n : null;
  };
  for(const chunk of chunks){
    for(const r of chunk){
      const item = impStr(r[0]), name = impStr(r[1]).replace(/[:;：；]$/,"");
      if(!name) continue;
      if(item === "壹"){ mode = "summary"; continue; }
      /* 彙總頁的一～四是金額列（式＋單價），明細頁是空的章節列 */
      const isAmountSection = impStr(r[2]) === "式" && impNum(r[4]) !== null;
      if(name.startsWith("發包材料")){
        mode = isAmountSection ? "summary" : "material"; continue; }
      if(name.startsWith("發包工資")){
        mode = isAmountSection ? "summary" : "labor"; continue; }
      if(name.startsWith("職業安全衛生費")){ mode = "safety";
        const rate = rateFrom(r); if(rate !== null) d.rates.safety = rate; continue; }
      if(name.startsWith("管理利潤")){ mode = "done";
        const rate = rateFrom(r); if(rate !== null) d.rates.management = rate; continue; }
      if(/^[雜\u96f6].材料$/.test(name)){ const rate = rateFrom(r);
        if(rate !== null) d.rates.misc = rate; continue; }
      if(name === "零星工程"){
        const rate = rateFrom(r);
        if(rate !== null){ d.rates.miscLabor = rate; importedMiscLaborRate = true; }
        const p = impNum(r[4]);
        if(p !== null) importedMiscLaborAmount = p;
        continue; }
      if(name === "環安衛費用"){ const rate = rateFrom(r);
        if(rate !== null) d.rates.safety = rate; continue; }
      if(/^(小計|總計|以\s*下\s*空\s*白|總價|付款|廠商報價|地址|負責人|電話)/.test(name)) continue;
      if(name.startsWith("（以上報價") || name.startsWith("全防護措施") ||
         name.startsWith("間加班費用") || name.startsWith("（含工安")) continue;
      if(mode !== "material" && mode !== "labor") continue;
      const qty = impNum(r[3]), price = impNum(r[4]);
      if(qty === null && price === null) continue;
      const row = {name:name, unit:impStr(r[2]), price:price ?? 0,
        qty:qty === null ? "" : qty, remark:impStr(r[6]), category:"",
        origPrice:price ?? 0, dbPrice:null};
      (mode === "material" ? material : labor).push(row);
    }
  }
  if(!material.length && !labor.length)
    throw new Error("找不到估價明細列（發包材料／發包工資），請確認是估價單檔案");
  d.materialRows = material.length ? material : [blankRow()];
  d.laborRows = labor.length ? labor : [blankRow()];
  /* 零星工程列金額換算費率（備註已有費率時以費率為準）：
     金額（含 0）÷工資明細合計，保留原檔金額；無此列或明細合計為 0
     時維持預設 10%。 */
  if(importedMiscLaborAmount !== null){
    const laborSum = d.laborRows.reduce((sum, r) => sum + rowTotal(r || {}), 0);
    if(!importedMiscLaborRate && laborSum > 0 && importedMiscLaborAmount >= 0)
      d.rates.miscLabor = importedMiscLaborAmount / laborSum;
  }
  return d;
}
function matchDatabasePrices(d){
  let unmatched = 0;
  const match = (kind, rows) => rows.forEach(r => {
    if(!r.name) return;
    const hit = catalog[kind].find(x => x.name === r.name && x.unit === r.unit)
      || catalog[kind].find(x => x.name === r.name);
    r.origPrice = Number(r.price) || 0;
    r.dbPrice = hit ? Number(hit.price) : null;
    if(hit) r.category = hit.category;
    else unmatched++;
  });
  match("material", d.materialRows); match("labor", d.laborRows);
  return unmatched;
}
async function parseExcelFile(file){
  if(typeof XLSX === "undefined") throw new Error("Excel 解析函式庫未載入");
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, {type:"array", cellDates:true});
  let sheetName = wb.SheetNames.find(n => n.includes("估價單明細"));
  if(!sheetName){
    sheetName = wb.SheetNames.find(n => {
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[n], {header:1, defval:""});
      return rows.some(r => r.some(c => impStr(c).startsWith("發包材料")));
    });
  }
  if(!sheetName) throw new Error("找不到「估價單明細」工作表");
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName],
    {header:1, defval:"", raw:true});
  return parseEstimateRows(rows);
}
async function parsePdfFile(file){
  if(typeof pdfjsLib === "undefined") throw new Error("PDF 解析函式庫未載入");
  if(!pdfjsLib.GlobalWorkerOptions.workerSrc)
    pdfjsLib.GlobalWorkerOptions.workerSrc = "vendor/pdf.worker.min.js";
  const buf = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({data:buf}).promise;
  const allRows = []; let textLen = 0; const chunks = [];
  for(let p=1; p<=pdf.numPages; p++){
    const page = await pdf.getPage(p);
    const tc = await page.getTextContent();
    const items = tc.items.filter(i => i.str && i.str.trim());
    items.forEach(i => { textLen += i.str.length;
      if(i.str.startsWith("MEPWA1:")) chunks.push(i.str.slice(7)); });
    if(chunks.length) continue;
    const lines = [];
    for(const i of items){
      const y = i.transform[5];
      let line = lines.find(l => Math.abs(l.y - y) <= 2);
      if(!line){ line = {y, items:[]}; lines.push(line); }
      line.items.push({x:i.transform[4], str:i.str});
    }
    lines.sort((a,b)=>b.y-a.y);
    lines.forEach(l => l.items.sort((a,b)=>a.x-b.x));
    const joinItems = (items) => items.reduce((s,i) => {
      const t = i.str.trim(); if(!t) return s;
      if(!s) return t;
      return s + (/[A-Za-z0-9]$/.test(s) && /^[A-Za-z0-9]/.test(t) ? " " : "") + t;
    }, "");
    const headLine = lines.find(l => {
      const t = joinItems(l.items);
      return t.includes("項目") && t.includes("名稱") && t.includes("單位");
    });
    if(!headLine){
      lines.forEach(l => allRows.push(["", joinItems(l.items)]));
      continue;
    }
    /* 欄界依凍結欄寬比例推算（表頭文字置中，x 不對齊欄位） */
    const pageWidth = page.getViewport({scale:1}).width;
    const left = Math.min(...headLine.items.map(i=>i.x)) - 4;
    const width = pageWidth - left * 2;
    const totalCol = COLS.reduce((a,b)=>a+b,0);
    let acc = 0;
    const bounds = COLS.map((w,i) => {
      const b = i===0 ? -Infinity : left + width * acc / totalCol;
      acc += w; return b;
    });
    for(const l of lines){
      const cells = ["","","","","","",""];
      for(const it of l.items){
        let col = 0;
        for(let i=1;i<7;i++) if(bounds[i] !== null && it.x >= bounds[i]) col = i;
        const t = it.str.trim(); if(!t) continue;
        cells[col] = cells[col]
          ? cells[col] + (/[A-Za-z0-9]$/.test(cells[col]) && /^[A-Za-z0-9]/.test(t) ? " " : "") + t
          : t;
      }
      allRows.push(cells);
    }
  }
  if(chunks.length){
    try{
      const json = decodeURIComponent(escape(atob(chunks.join(""))));
      const d = normalizeDraft(JSON.parse(json));
      return d;
    }catch(e){ /* 文字層損壞時改走一般解析 */ }
  }
  if(textLen < 50)
    throw new Error("這份 PDF 沒有文字層（圖片型／掃描檔），無法解析。請改用新版下載的 PDF 或 Excel 檔。");
  return parseEstimateRows(allRows);
}
function previewImport(d, filename, unmatched){
  const matched = [...d.materialRows, ...d.laborRows]
    .filter((r) => r.name && r.dbPrice !== null && r.dbPrice !== undefined).length;
  const saved = draft;
  draft = d;
  const total = calc().total;
  draft = saved;
  const ext = filename.split(".").pop().toUpperCase();
  openModal(`<div class="modal-card w-lg scroll-modal" role="dialog" aria-modal="true"
      aria-label="載入本機檔案預覽">
    <h2>載入本機檔案預覽</h2>
    <p class="modal-body" style="word-break:break-all">${esc(filename)}（${esc(ext)}）</p>
    <dl class="import-dl">
      <dt>工程名稱</dt><dd>${esc(d.header.projectName || "（空白）")}</dd>
      <dt>發包單號</dt><dd>${esc(d.header.estimateNo || "（空白）")}</dd>
      <dt>材料明細</dt><dd>${d.materialRows.length} 列</dd>
      <dt>工資明細</dt><dd>${d.laborRows.length} 列</dd>
      <dt>費率</dt><dd>零星材料 ${pctText(d.rates.misc)}%、零星工程 ${pctText(d.rates.miscLabor)}%、環安衛 ${pctText(d.rates.safety)}%、管理利潤/工程保險 ${pctText(d.rates.management)}%</dd>
      <dt>原檔總計</dt><dd>（檔案未標示）</dd>
      <dt>載入後總計</dt><dd><strong>NT$ ${fmt(total)}</strong>（保留原檔單價計算）</dd>
      <dt>資料庫對應</dt><dd>${matched} 列對應到資料庫、${unmatched} 列資料庫無此項；載入後可用「使用資料庫單價」切換，對不到的列維持原檔單價。</dd>
    </dl>
    ${draftHasContent(draft)
      ? `<p class="import-cover" role="alert">目前草稿已有內容，確認載入會覆蓋目前草稿（頁首頁尾、明細、數量、備註與費率）。</p>` : ""}
    <div class="modal-actions">
      <button type="button" class="btn-secondary-text" id="importNo">取消</button>
      <button type="button" class="btn-confirm-accent" id="importYes">確認載入</button>
    </div></div>`);
  $("importNo").onclick = closeModal;
  $("importYes").onclick = () => {
    draft = d;
    draft.imported = true;
    draft.importedFrom = filename;
    draft.priceMode = "original";
    preview = false; printNotice = "";
    view = "estimate";
    closeModal();
    renderAll();
    queueSave();
    setSaveStatus(`已載入本機檔案「${filename}」：材料 ${d.materialRows.length} 列、工資 ${d.laborRows.length} 列，單價保留原檔價格（資料庫對應 ${matched} 列、無此項 ${unmatched} 列），可繼續修改。`);
  };
}
function switchPriceMode(mode){
  if(!draft.importedFrom || draft.priceMode === mode) return;
  draft.priceMode = mode;
  for(const [kind, rows] of [["material", draft.materialRows], ["labor", draft.laborRows]]){
    for(const r of rows){
      if(!r.name || r.origPrice === undefined) continue;
      const hit = catalog[kind].find((x) => x.name === r.name && x.unit === r.unit)
        || catalog[kind].find((x) => x.name === r.name);
      r.dbPrice = hit ? Number(hit.price) : null;
      r.price = mode === "database" && hit ? Number(hit.price) : r.origPrice;
    }
  }
  const {matched, unmatched} = priceModeCounts();
  renderEstimate();
  queueSave();
  setSaveStatus(mode === "database"
    ? `已切換為使用資料庫單價：${matched} 列改為資料庫現價，${unmatched} 列資料庫無此項維持原檔單價，總計即時重算。`
    : `已切回原檔單價：${matched + unmatched} 列恢復原檔價格，總計即時重算。`);
}
$("importFile").onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if(!file || importBusy) return;
  importBusy = true;
  renderToolbar();
  if(view === "outputs") drawOutputs();
  try{
    const ext = file.name.split(".").pop().toLowerCase();
    let d;
    if(ext === "xlsx" || ext === "xls") d = await parseExcelFile(file);
    else if(ext === "pdf") d = await parsePdfFile(file);
    else throw new Error("只支援 .xlsx／.xls／.pdf");
    const unmatched = matchDatabasePrices(d);
    previewImport(d, file.name, unmatched);
  } catch(err){
    openModal(`<div class="modal-card w-md" role="alertdialog" aria-modal="true"
        aria-label="載入本機檔案失敗">
      <h2>載入本機檔案失敗</h2>
      <p class="modal-body" role="alert">${esc(err.message || String(err))}</p>
      <p class="modal-body">目前草稿未被更動。</p>
      <div class="modal-actions">
        <button type="button" class="btn-confirm-accent" id="importErrOk">知道了</button>
      </div></div>`);
    $("importErrOk").onclick = closeModal;
  } finally {
    importBusy = false;
    renderToolbar();
    if(view === "outputs") drawOutputs();
  }
};

/* ---------- 啟動 ---------- */
/* iOS/Android 無標楷體，靠 webfont 霞鶩文楷 TC；載入完成後重繪，
   讓紙面縮字以楷體字寬重新量測。 */
if(document.fonts && document.fonts.load){
  Promise.all([
    document.fonts.load('16px "LXGW WenKai TC"', "工程估價單"),
    document.fonts.load('700 16px "LXGW WenKai TC"', "工程估價單"),
  ]).then(() => { if(user) renderAll(); }).catch(() => {});
}
document.getElementById("authLogo").src = window.LOGO_DATA_URI;
if("serviceWorker" in navigator)
  navigator.serviceWorker.register("sw.js").catch(() => {});
(async () => {
  const {data} = await sb.auth.getSession();
  if(data.session){ user = data.session.user; enterApp(); }
  else { loading(false); $("authView").classList.remove("hidden"); }
})();
