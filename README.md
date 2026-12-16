# 工程估價單生成器（GitHub PWA＋Supabase 版）

專門給機械工程估價：設備安裝／維修／拆裝／更換、配管、銲接、支撐鋼構與輔助吊裝。
設備本體採購由其他單位負責，不含在本估價；電氣、儀表、土建不混入。

## 架構

- **GitHub**：只放程式碼（本 repo），GitHub Pages 發布成 PWA 網址。
- **Supabase**：放資料（單價資料庫、設備資料庫、草稿、成品、登入帳號）。
  初始單價與設備資料不在 repo 裡，登入後才讀得到；程式裡只有公開的 publishable key，
  資料靠 Row Level Security 權限規則保護，沒登入讀不到任何資料。
- **權限**：一般使用者可開估價單、看資料庫；管理員（admin）才能改單價與設備資料庫。

## 本機啟動

```bash
cd mechanical-estimate-pwa
python3 -m http.server 8765
# 開 http://localhost:8765
```

任何靜態伺服器都可以（`npx serve .` 等）。直接用 `file://` 開會因 service worker 與
模組限制無法完整運作，請用本機伺服器。

## 使用

1. 開網址，用 Email＋密碼註冊／登入（首次註冊可能要到信箱點確認連結）。
2. 估價單頁：選設備＋工作類型＋單位（單位可不選，選了工資列名稱帶單位前綴如「抄一 靴式壓榨安裝」，區分多台同型設備），確認後直接加入工資列，可重複選多台，設備單價直接在工資列自填（工程名稱自行填寫，不自動帶入）；材料／工資點名稱欄兩層下拉選填
   （分類→項目，可跨分類搜尋），只填數量與備註，備註會自動帶入。
3. 列印／存 PDF、下載 Excel，格式固定（Letter、每頁 37 列、標楷體、無營業稅）。
   下載會自動存入成品管理，可載入修改。
4. 手機加入主畫面即可像 App 使用；程式可離線開啟，但資料讀寫需要網路。

## 注意

- Supabase 免費專案閒置約一週會暫停，連不上時到 Supabase 後台 Resume。
- 工資單價依公司規定（新屋廠設計組不銹鋼配管基準工資 2019/08/05），不輕易更新；
  材料單價依比價更新。
- 設備拆裝工資 5 筆單價為預設帶入值，估價單設備工資列單價可直接自填修改。

## 雲端功能

- **預帶文字**：公司名／廠別／設計者／電話／付款條件等存在 Supabase
  `app_settings`（key `header_defaults`），登入後帶入新草稿；管理員可在估價單頁
  「預帶文字」修改。預帶值不在 repo 裡。
- **成品原檔**：下載 PDF／Excel 時同時上傳檔案本體到 Supabase Storage private
  bucket `finished-products`（路徑以本人 uuid 開頭，RLS 僅本人可存取），
  成品管理「重新下載」優先下載原檔，無原檔才用草稿快照重新產生；
  上傳失敗不擋本機下載，會跳提示。手動存成品走同一流程。
- **載入本機檔案**：工具列「載入本機檔案」可解析 .xlsx／.xls（估價單明細表，
  跳過彙總頁與重複頁首頁尾）與有文字層的 PDF（新版下載 PDF 含隱形文字層，
  OMP 類模板亦可）；圖片型／掃描 PDF 會明確報錯且不動草稿。
  解析後先預覽確認，預設原檔單價，編輯頁可切換「原檔單價／使用資料庫單價」，
  對應不到資料庫的列維持原價並標示「無資料庫對應」。
- **單價資料庫**：管理員可複製項目；新增選項、複製與手動改價會標示「手填」
  （`price_items.is_manual`）。「還原原始資料」把單價還原為種子資料
  （材料 596＋工資 295，種子存 Supabase 私有表 `seed_price_items`，僅 admin
  可讀寫，不在 repo），執行前有確認框。

## 第三方函式庫（vendor/）

| 檔案 | 來源 | 授權 |
|---|---|---|
| supabase.js | Supabase JS | MIT（vendor/supabase-LICENSE） |
| html2canvas.min.js | html2canvas | MIT |
| jspdf.umd.min.js | jsPDF | MIT |
| exceljs.min.js | ExcelJS | MIT |
| xlsx.full.min.js | SheetJS xlsx 0.18.5（cdn.jsdelivr.net/npm/xlsx@0.18.5） | Apache-2.0（vendor/xlsx-LICENSE） |
| pdf.min.js / pdf.worker.min.js | Mozilla pdf.js pdfjs-dist 3.11.174（cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174） | Apache-2.0（vendor/pdfjs-LICENSE） |
