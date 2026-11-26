// ClinicQueue GitHub Pages Showcase: Accessible Tabs (focusgroup + beforematch + fallback),
// Copy Button (Invoker Commands + click fallback + VoiceOver dedupe), and EN | zh-HK | RU i18n.

(() => {
  'use strict';

  // ---------------- 1. Tri-lingual i18n (EN | 繁體中文 | RU) ----------------
  const STORAGE_KEY = 'clinicqueue_docs_lang';

  function normalizeLang(raw) {
    if (!raw) return null;
    const v = raw.trim().toLowerCase();
    if (v === 'en' || v.startsWith('en-')) return 'en';
    if (v === 'zh-hk' || v === 'zh-tw' || v === 'zh' || v === 'hk' || v === 'tc') return 'zh-HK';
    if (v === 'ru' || v.startsWith('ru-')) return 'ru';
    return null;
  }

  const I18N = {
    en: {
      pageTitle: 'ClinicQueue — Electronic Clinic Queue Management System',
      skipLink: 'Skip to main content',
      navGallery: 'Live Panels',
      navArchitecture: 'Architecture',
      navQuickstart: 'Quick Start',
      navAuthor: 'Author',
      eyebrow: 'Deployed in Daily Outpatient Clinic Operations · EN / 繁體中文 (HK) / RU',
      heroTitle: 'Real-Time Electronic Queue Engine for High-Throughput Clinics',
      heroLead: 'Single-process Fastify 5 + SQLite WAL + WebSocket architecture powering 5 live browser panels, anti-starvation priority scheduling, silent thermal receipt printing, and native Hong Kong Traditional Chinese localization.',
      ctaGallery: 'Explore 5 Live Panels',
      ctaRepo: 'View Source on GitHub',
      kpiTitle: 'Measured Production Impact',
      kpiSub: 'Real-world clinical deployment results & automated load verification.',
      kpi1Val: '-50%',
      kpi1Label: 'Patient Wait Time',
      kpi1Delta: '30 min → 15 min average',
      kpi2Val: '-40%',
      kpi2Label: 'Window Service Time',
      kpi2Delta: '5 min → 3 min average',
      kpi3Val: '60 / 60',
      kpi3Label: 'Automated Tests Passing',
      kpi3Delta: 'Unit, HTTP, WS & SQLite race',
      kpi4Val: '0',
      kpi4Label: 'Duplicate Tickets (300 Burst)',
      kpi4Delta: 'ACID BEGIN IMMEDIATE + Idempotency',
      galleryTitle: 'Interactive Panel Gallery',
      gallerySub: 'Real screenshots captured directly from the running application — including native Hong Kong Traditional Chinese (zh-HK) mode.',
      tabDisplayEn: 'TV Display (EN)',
      tabDisplayHk: 'TV Display (繁體中文)',
      tabKioskEn: 'Visitor Kiosk (EN)',
      tabKioskHk: 'Visitor Kiosk (繁體中文)',
      tabOperator: 'Operator Console',
      tabAdminTree: 'Reason Tree Builder',
      tabAdminStats: 'Clinic Analytics',
      tabDesk: 'Reception Desk',
      capDisplayEnTitle: 'Public Lobby TV Display — Flow Layout',
      capDisplayEnDesc: 'Dual active call cards differentiate "In Service" vs "Now Calling", paired with a "Get Ready" preview strip, waiting grid, Web Audio chime, tri-lingual Web Speech API announcements, and 7 switchable layouts.',
      capDisplayHkTitle: 'Public Lobby TV Display — Native Hong Kong Localization (zh-HK)',
      capDisplayHkDesc: 'One-click or URL (?lang=zh-HK) localization translates clinic titles, service windows, queue statuses, clock/date formatting, and Cantonese/HK speech announcements instantaneously.',
      capKioskEnTitle: 'Touchscreen Visitor Kiosk — Branching Reason Tree',
      capKioskEnDesc: 'High-contrast medical touchscreen built for rapid self-service check-in. Enforces anti-pinch-zoom guards, inactivity auto-reset, idempotent ticket issuance, and silent thermal receipt printing.',
      capKioskHkTitle: 'Visitor Kiosk — Hong Kong Traditional Chinese Service Menu',
      capKioskHkDesc: 'Authentic Hong Kong medical terminology (初次診症檢查, 覆診預約, 抽血及化驗, 一般查詢) with dynamic breadcrumb navigation and localized 80mm/58mm thermal ticket printout.',
      capOperatorTitle: 'Operator Console — Lease Control & Continuous Flow',
      capOperatorDesc: 'Session-bound exclusive window leases with 20s heartbeats, Enter-key continuous dispatch (atomic complete-and-call-next), live shift throughput KPIs, and FIFO-bypass audit prompts.',
      capAdminTreeTitle: 'Admin Control Center — Visual Reason Tree Builder',
      capAdminTreeDesc: 'Create, reorder, reparent, or disable multi-level kiosk categories and service buttons with cycle protection, optimistic versioning, and an instant live touch-tile preview.',
      capAdminStatsTitle: 'Clinic Throughput Analytics & CSV Export',
      capAdminStatsDesc: 'Tracks daily issued, served, no-show rate, average wait duration, and average window handling time across custom date ranges with one-click CSV export.',
      capDeskTitle: 'Reception Desk — Assisted Ticketing & VIP Boost',
      capDeskDesc: 'Dedicated staff console for walk-in assistance with capability-gated VIP priority (+10), server-side print job monitoring, and safe retry warnings preventing paper duplicates.',
      archTitle: 'Architecture & Engineering Deep Dive',
      archSub: 'Designed for zero-ops local reliability inside clinic networks without external message brokers or cloud dependencies.',
      deep1Tag: 'Scheduling Algorithm',
      deep1Title: 'Weighted Priority + Anti-Starvation Aging',
      deep1P1: 'Short 3-minute certificate and lab pickups receive a higher service base_priority (+30) so quick visits never clog behind 30-minute check-ups, while waiting tickets earn +2 points per minute (capped at +50) to guarantee zero starvation.',
      deep2Tag: 'Hardware & Printing',
      deep2Title: 'Silent Thermal Printing & Orientation Fix',
      deep2P1: 'Solves Chromium blank 0×0 iframe bugs and landscape auto-rotation on short 80mm × 55mm rolls by rendering in a real-width iframe, measuring exact post-font DOM height (+2mm), locking Portrait in a native C# .NET 8 WebView2 host, and offering 3 paper-saving templates plus ruler calibration.',
      deep3Tag: 'Concurrency & Sync',
      deep3Title: 'Single-Process SQLite WAL + Event Replay',
      deep3P1: 'Ticket mutations and domain events commit atomically inside BEGIN IMMEDIATE transactions with a partial UNIQUE index locking one active ticket per window. Reconnecting WebSocket panels send lastEventId to catch up losslessly.',
      deep4Tag: 'Internationalization',
      deep4Title: 'Built-In EN / 繁體中文 (HK) / RU i18n',
      deep4P1: 'Zero-dependency tri-lingual engine synchronizes UI panels, default medical catalogs, printed thermal slips, calibration sheets, and Web Speech API voices via localStorage or ?lang= query parameters.',
      qsTitle: 'Quick Start & Local Demo Accounts',
      qsSub: 'Clone, build, and launch all 5 panels on a single Node.js 22+ process in under 60 seconds.',
      qsBar: 'Shell · Local Production Build',
      copyLabel: 'Copy',
      copyAria: 'Copy Quick Start shell commands',
      copiedText: 'Copied',
      failedText: 'Copy failed',
      tableCaption: 'Auto-Seeded Local Demo Credentials (Empty DATA_DIR)',
      thUser: 'Username',
      thPass: 'Password',
      thRole: 'Role',
      thScope: 'Assigned Scope',
      scopeAdmin: 'Full system & analytics',
      scopeOp1: 'Window 1 · General Intake',
      scopeOp2: 'Window 2 · Express & Certificates',
      svgPanelsTitle: '5 Real-Time Browser Panels',
      svgPanelsSub: 'React 19 SPA · EN | 繁體中文 | RU',
      svgPanelKiosk: '/kiosk · Touch + Silent Print',
      svgPanelDisplay: '/display · Lobby TV + Voice',
      svgPanelOp: '/operator · Lease + Auto-Call',
      svgPanelAdmin: '/admin · Tree, Weights, CSV',
      svgPanelDesk: '/desk · Assisted + VIP (+10)',
      svgCoreTitle: 'Single Node.js Process (Fastify 5)',
      svgCoreSub: 'Zero external Redis / Broker · Local LAN Ready',
      svgCoreApi: 'REST API · CSRF · Idempotency-Key',
      svgCoreSched: 'Weighted Priority + Aging Scheduler',
      svgCoreWs: 'WebSocket Hub (lastEventId Replay)',
      svgCorePrint: 'PrintService (Mock / System / ESC-POS)',
      svgDbTitle: 'SQLite WAL (ACID)',
      svgDb1: '• BEGIN IMMEDIATE locks',
      svgDb2: '• Partial UNIQUE window lock',
      svgDb3: '• Transactional events table',
      svgDb4: '• Daily counters & audit trail',
      svgHostTitle: 'C# .NET 8 WebView2 Host',
      svgHost1: 'Fullscreen Windows Kiosk Shell',
      svgHost2: 'Native Portrait PrintAsync (80/58mm)',
      authorTitle: 'Dmitrii Alekhin',
      authorEmail: 'Email Dmitrii',
      authorGithub: 'GitHub Repository',
      footerLeft: 'ClinicQueue · MIT License · © 2026 Dmitrii Alekhin',
      footerRight: 'Built with Fastify 5, React 19, TypeScript, SQLite WAL & WebSocket',
    },
    'zh-HK': {
      pageTitle: 'ClinicQueue — 醫療電子輪候管理系統',
      skipLink: '跳至主要內容',
      navGallery: '實機介面',
      navArchitecture: '系統架構',
      navQuickstart: '快速啟動',
      navAuthor: '關於作者',
      eyebrow: '已於實體門診日常營運部署 · 支援 EN / 繁體中文 (香港) / RU',
      heroTitle: '專為高流量診所打造的即時電子輪候引擎',
      heroLead: '以單一 Node.js (Fastify 5 + SQLite WAL + WebSocket) 進程驅動五大即時瀏覽器介面，內建防飢餓加權排程演算法、靜音熱感紙列印引擎，以及原生香港繁體中文介面與廣東話語音廣播。',
      ctaGallery: '瀏覽五大實機介面',
      ctaRepo: '檢視 GitHub 原始碼',
      kpiTitle: '實際門診營運成效',
      kpiSub: '真實診所上線前後對比數據與高併發自動化壓力測試結果。',
      kpi1Val: '-50%',
      kpi1Label: '病人平均輪候時間',
      kpi1Delta: '由 30 分鐘降至 15 分鐘',
      kpi2Val: '-40%',
      kpi2Label: '櫃檯平均辦理時間',
      kpi2Delta: '由 5 分鐘降至 3 分鐘',
      kpi3Val: '60 / 60',
      kpi3Label: '自動化測試全數通過',
      kpi3Delta: '涵蓋單元、HTTP、WS 與 SQLite 競態',
      kpi4Val: '0',
      kpi4Label: '300 併發重複籌號數',
      kpi4Delta: 'ACID 交易鎖定 + 冪等保護',
      galleryTitle: '實機介面互動預覽',
      gallerySub: '以下截圖全部擷取自實際運作中的系統，包含香港繁體中文 (zh-HK) 原生在地化介面。',
      tabDisplayEn: '候診大屏 (EN)',
      tabDisplayHk: '候診大屏 (繁體中文)',
      tabKioskEn: '自助取籌機 (EN)',
      tabKioskHk: '自助取籌機 (繁體中文)',
      tabOperator: '櫃檯控制台',
      tabAdminTree: '分類樹編輯器',
      tabAdminStats: '診所營運分析',
      tabDesk: '接待處發籌台',
      capDisplayEnTitle: '候診室電視大屏 — 現代流式版面',
      capDisplayEnDesc: '雙櫃檯大字顯示區分「正在辦理」與「現正叫號」，配合「請作準備」預告列、輪候網格、提示音效、三語語音叫號及 7 款可切換版面。',
      capDisplayHkTitle: '候診室電視大屏 — 原生香港繁體中文 (zh-HK)',
      capDisplayHkDesc: '一鍵或透過網址參數 (?lang=zh-HK) 即時切換診所標題、櫃檯名稱、輪候狀態、香港日期格式以及廣東話／英文語音廣播。',
      capKioskEnTitle: '觸控自助取籌機 — 多層級服務分類樹',
      capKioskEnDesc: '專為門診觸控終端設計的高對比介面，具備防多指縮放、閒置自動重置、冪等防重複發籌與靜音熱感紙出票。',
      capKioskHkTitle: '自助取籌機 — 香港醫療繁體中文服務選單',
      capKioskHkDesc: '採用貼合香港門診習慣的專業用語（初次診症檢查、覆診預約、抽血及化驗、一般查詢），支援多層麵包屑導覽與繁體中文熱感紙列印。',
      capOperatorTitle: '櫃檯職員控制台 — 租約鎖定與連續叫號',
      capOperatorDesc: '綁定工作階段的專屬櫃檯租約與 20 秒心跳機制，支援 Enter 鍵一鍵「完成並叫下一位」連續服務、即時當值吞吐統計與插隊審計記錄。',
      capAdminTreeTitle: '系統管理後台 — 視覺化分類樹編輯器',
      capAdminTreeDesc: '無需停機即可新增、排序、調整層級或停用取籌機按鈕，內建循環參照檢查、樂觀鎖版本控制及即時按鈕外觀預覽。',
      capAdminStatsTitle: '診所營運分析與 CSV 匯出',
      capAdminStatsDesc: '按自訂日期範圍統計每日發籌量、完成數、過號率、平均等候與辦理時間，支援一鍵匯出 CSV 報表。',
      capDeskTitle: '接待處發籌台 — 職員協助發籌與 VIP 加權',
      capDeskDesc: '供接待職員協助長者或緊急個案發籌，支援權限控管的 VIP 優先權重 (+10)、伺服器列印隊列狀態追蹤及防重複列印提醒。',
      archTitle: '系統架構與核心工程亮點',
      archSub: '專為零運維本地診所內網打造，無需外部訊息佇列或雲端依賴即可確保高可用與交易一致性。',
      deep1Tag: '排程演算法',
      deep1Title: '加權優先級 + 防飢餓老化機制',
      deep1P1: '3 分鐘快速服務（如領取報告、醫生證明書）具備較高基礎權重 (+30)，避免被 30 分鐘初診堵塞；同時所有輪候籌號每等候 1 分鐘自動累加 +2 分（上限 +50），確保長時診症絕不出現飢餓延遲。',
      deep2Tag: '硬體與列印',
      deep2Title: '靜音熱感紙列印與方向旋轉修正',
      deep2P1: '徹底解決 Chrome 隱藏 0×0 iframe 空白頁與 80mm×55mm 短紙張自動橫向裁切問題：以實體寬度 iframe 載入字型後精準量測高度 (+2mm)，配合原生 C# .NET 8 WebView2 鎖定直向靜音列印，並提供 3 種省紙版面與刻度尺校準。',
      deep3Tag: '併發與即時同步',
      deep3Title: '單進程 SQLite WAL + 交易事件重播',
      deep3P1: '所有籌號狀態變更與領域事件皆於同一 BEGIN IMMEDIATE 交易內寫入，配合部分唯一索引鎖定單一櫃檯僅能服務一筆籌號；斷線重連之 WebSocket 端點透過 lastEventId 無縫補齊遺漏事件。',
      deep4Tag: '多語言在地化',
      deep4Title: '內建 EN / 繁體中文 (香港) / RU 三語支援',
      deep4P1: '零外部套件依賴的三語系統，透過 localStorage 或 ?lang= 網址參數即時同步五大面板、預設醫療服務目錄、紙本籌號及語音廣播引擎。',
      qsTitle: '快速啟動與本地示範帳戶',
      qsSub: '僅需 Node.js 22+ 環境，60 秒內即可在本地編譯並啟動全部五大面板。',
      qsBar: '終端機 · 本地編譯啟動',
      copyLabel: '複製',
      copyAria: '複製快速啟動指令',
      copiedText: '已複製',
      failedText: '複製失敗',
      tableCaption: '首次啟動自動建立之本地示範帳戶（空 DATA_DIR）',
      thUser: '用戶名稱',
      thPass: '密碼',
      thRole: '角色',
      thScope: '指派權限與櫃檯',
      scopeAdmin: '完整系統管理與營運分析',
      scopeOp1: '1 號櫃檯 · 一般門診登記',
      scopeOp2: '2 號櫃檯 · 快速辦理與證明書',
      svgPanelsTitle: '五大即時瀏覽器介面',
      svgPanelsSub: 'React 19 SPA · EN | 繁體中文 | RU',
      svgPanelKiosk: '/kiosk · 觸控發籌與靜音列印',
      svgPanelDisplay: '/display · 候診大屏與語音廣播',
      svgPanelOp: '/operator · 櫃檯租約與自動叫號',
      svgPanelAdmin: '/admin · 分類樹、權重、CSV',
      svgPanelDesk: '/desk · 職員協助與 VIP (+10)',
      svgCoreTitle: '單一 Node.js 進程 (Fastify 5)',
      svgCoreSub: '零 Redis / 外部佇列 · 適用診所內網',
      svgCoreApi: 'REST API · CSRF · 冪等鍵保護',
      svgCoreSched: '加權優先 + 防飢餓老化排程器',
      svgCoreWs: 'WebSocket 中心 (lastEventId 重播)',
      svgCorePrint: 'PrintService (Mock / System / ESC-POS)',
      svgDbTitle: 'SQLite WAL (ACID)',
      svgDb1: '• BEGIN IMMEDIATE 寫入鎖定',
      svgDb2: '• 單櫃檯唯一活躍籌號索引',
      svgDb3: '• 同交易寫入 events 事件表',
      svgDb4: '• 每日發籌計數與審計日誌',
      svgHostTitle: 'C# .NET 8 WebView2 外殼',
      svgHost1: '全螢幕 Windows 取籌機封鎖殼',
      svgHost2: '原生直向靜音 PrintAsync (80/58mm)',
      authorTitle: 'Dmitrii Alekhin（德米特里·阿列欣）',
      authorEmail: '電郵聯絡',
      authorGithub: 'GitHub 專案庫',
      footerLeft: 'ClinicQueue · MIT 授權 · © 2026 Dmitrii Alekhin',
      footerRight: '以 Fastify 5、React 19、TypeScript、SQLite WAL 與 WebSocket 構建',
    },
    ru: {
      pageTitle: 'ClinicQueue — Электронная очередь для клиник',
      skipLink: 'Перейти к основному содержимому',
      navGallery: 'Панели',
      navArchitecture: 'Архитектура',
      navQuickstart: 'Быстрый старт',
      navAuthor: 'Автор',
      eyebrow: 'Внедрено в ежедневную работу клиники · EN / 繁體中文 (HK) / RU',
      heroTitle: 'Электронная очередь реального времени для клиник',
      heroLead: 'Единый процесс Fastify 5 + SQLite WAL + WebSocket для пяти браузерных панелей: взвешенный планировщик без голодания длинных визитов, тихая термопечать талонов и встроенная локализация EN / 繁體中文 / RU.',
      ctaGallery: 'Смотреть 5 панелей',
      ctaRepo: 'Исходный код на GitHub',
      kpiTitle: 'Подтверждённый эффект в продакшене',
      kpiSub: 'Метрики реального внедрения в клинике и результаты нагрузочного тестирования.',
      kpi1Val: '-50%',
      kpi1Label: 'Время ожидания пациента',
      kpi1Delta: '30 мин → 15 мин в среднем',
      kpi2Val: '-40%',
      kpi2Label: 'Время обслуживания в окне',
      kpi2Delta: '5 мин → 3 мин в среднем',
      kpi3Val: '60 / 60',
      kpi3Label: 'Автотестов пройдено',
      kpi3Delta: 'Домен, HTTP, WS и гонки SQLite',
      kpi4Val: '0',
      kpi4Label: 'Дублей при burst 300 запросов',
      kpi4Delta: 'ACID BEGIN IMMEDIATE + идемпотентность',
      galleryTitle: 'Интерактивная галерея панелей',
      gallerySub: 'Живые скриншоты работающего приложения, включая локализацию на традиционный китайский для Гонконга (zh-HK).',
      tabDisplayEn: 'Табло (EN)',
      tabDisplayHk: 'Табло (繁體中文)',
      tabKioskEn: 'Киоск (EN)',
      tabKioskHk: 'Киоск (繁體中文)',
      tabOperator: 'Оператор',
      tabAdminTree: 'Дерево причин',
      tabAdminStats: 'Аналитика',
      tabDesk: 'Стойка',
      capDisplayEnTitle: 'Табло зала ожидания — режим «Поток»',
      capDisplayEnDesc: 'Крупные карточки двух окон с разделением «Идёт приём» / «Вызывается», блок «Приготовьтесь», сетка очереди, звуковой сигнал, голосовое объявление на 3 языках и 7 стилей макета.',
      capDisplayHkTitle: 'Табло зала ожидания — локализация для Гонконга (zh-HK)',
      capDisplayHkDesc: 'Переключение в один клик или через ?lang=zh-HK мгновенно локализует название клиники, окна, статусы очереди, формат даты и речевой синтезатор.',
      capKioskEnTitle: 'Сенсорный киоск — ветвящееся дерево причин',
      capKioskEnDesc: 'Крупные сенсорные плитки с защитой от масштабирования, автосбросом по неактивности, идемпотентной выдачей талона и тихой термопечатью.',
      capKioskHkTitle: 'Сенсорный киоск — традиционный китайский (Гонконг)',
      capKioskHkDesc: 'Медицинская терминология Гонконга (初次診症檢查, 覆診預約, 抽血及化驗, 一般查詢), навигация с «хлебными крошками» и локализованная печать чека 80/58 мм.',
      capOperatorTitle: 'Панель оператора — lease окна и непрерывный приём',
      capOperatorDesc: 'Исключительная аренда окна с heartbeat каждые 20 с, атомарный «Завершить и вызвать следующего» по Enter, статистика смены и аудит обхода FIFO.',
      capAdminTreeTitle: 'Админ-панель — визуальный конструктор дерева',
      capAdminTreeDesc: 'Создание, сортировка, перенос и отключение веток дерева причин с защитой от циклов, версионированием и живым предпросмотром кнопки киоска.',
      capAdminStatsTitle: 'Аналитика пропускной способности и CSV',
      capAdminStatsDesc: 'Ежедневная сводка выданных/обслуженных талонов, процента неявок, среднего ожидания и длительности приёма с выгрузкой в CSV.',
      capDeskTitle: 'Стойка выдачи — помощь регистратора и VIP-приоритет',
      capDeskDesc: 'Ручная выдача талонов с правом приоритета (+10), мониторингом серверной очереди печати и защитой от дублирования чеков.',
      archTitle: 'Архитектура и инженерные решения',
      archSub: 'Спроектировано для надёжной локальной работы в сети клиники без облачных сервисов и внешних брокеров.',
      deep1Tag: 'Алгоритм очереди',
      deep1Title: 'Взвешенный приоритет + aging против голодания',
      deep1P1: 'Быстрые 3-минутные обращения получают повышенный base_priority (+30), не застревая за 30-минутными осмотрами, а длинные визиты накапливают +2 балла за каждую минуту ожидания (потолок +50).',
      deep2Tag: 'Оборудование и печать',
      deep2Title: 'Тихая термопечать и исправление ориентации ленты',
      deep2P1: 'Устранены пустые листы из скрытых iframe 0×0 и автоповорот коротких чеков 80×55 мм в альбомный режим: расчёт точной высоты после загрузки шрифтов (+2 мм), нативная оболочка C# .NET 8 WebView2, 3 эконом-шаблона и калибровочная линейка.',
      deep3Tag: 'Конкурентность и WS',
      deep3Title: 'Один процесс SQLite WAL + журнал событий',
      deep3P1: 'Переходы талонов и записи events фиксируются в одной транзакции BEGIN IMMEDIATE, частичный UNIQUE-индекс гарантирует один активный талон на окно, а WebSocket догоняет события по lastEventId.',
      deep4Tag: 'Локализация',
      deep4Title: 'Встроенная поддержка EN / 繁體中文 (HK) / RU',
      deep4P1: 'Три языка без внешних зависимостей синхронизируют интерфейс всех 5 панелей, демо-каталог, печатный талон и озвучку табло через localStorage или параметр ?lang=.',
      qsTitle: 'Быстрый старт и локальные демо-аккаунты',
      qsSub: 'Клонируйте, соберите и запустите все 5 панелей на одном процессе Node.js 22+ менее чем за минуту.',
      qsBar: 'Терминал · Локальная сборка',
      copyLabel: 'Копировать',
      copyAria: 'Копировать команды быстрого старта',
      copiedText: 'Скопировано',
      failedText: 'Ошибка копирования',
      tableCaption: 'Демо-аккаунты при первом запуске (пустой DATA_DIR)',
      thUser: 'Логин',
      thPass: 'Пароль',
      thRole: 'Роль',
      thScope: 'Назначение и права',
      scopeAdmin: 'Полный доступ и аналитика',
      scopeOp1: 'Окно 1 · Общий приём',
      scopeOp2: 'Окно 2 · Экспресс и справки',
      svgPanelsTitle: '5 браузерных панелей',
      svgPanelsSub: 'React 19 SPA · EN | 繁體中文 | RU',
      svgPanelKiosk: '/kiosk · Сенсор + тихая печать',
      svgPanelDisplay: '/display · Табло + голос',
      svgPanelOp: '/operator · Lease + автовызов',
      svgPanelAdmin: '/admin · Дерево, веса, CSV',
      svgPanelDesk: '/desk · Стойка + VIP (+10)',
      svgCoreTitle: 'Один процесс Node.js (Fastify 5)',
      svgCoreSub: 'Без Redis и брокеров · Локальная сеть',
      svgCoreApi: 'REST API · CSRF · Idempotency-Key',
      svgCoreSched: 'Взвешенный приоритет + aging',
      svgCoreWs: 'WebSocket-хаб (replay lastEventId)',
      svgCorePrint: 'PrintService (Mock / System / ESC-POS)',
      svgDbTitle: 'SQLite WAL (ACID)',
      svgDb1: '• Блокировки BEGIN IMMEDIATE',
      svgDb2: '• Частичный UNIQUE на окно',
      svgDb3: '• Транзакционная таблица events',
      svgDb4: '• Суточные счётчики и аудит',
      svgHostTitle: 'Оболочка C# .NET 8 WebView2',
      svgHost1: 'Полноэкранный киоск Windows',
      svgHost2: 'Нативный Portrait PrintAsync',
      authorTitle: 'Дмитрий Алёхин (Dmitrii Alekhin)',
      authorEmail: 'Написать письмо',
      authorGithub: 'Репозиторий GitHub',
      footerLeft: 'ClinicQueue · Лицензия MIT · © 2026 Dmitrii Alekhin',
      footerRight: 'Fastify 5, React 19, TypeScript, SQLite WAL и WebSocket',
    },
  };

  let currentLang =
    normalizeLang(new URLSearchParams(window.location.search).get('lang')) ||
    normalizeLang((() => { try { return localStorage.getItem(STORAGE_KEY); } catch { return null; } })()) ||
    'en';

  const langButtons = Array.from(document.querySelectorAll('.lang-group button[data-lang]'));

  function applyLang(lang) {
    currentLang = I18N[lang] ? lang : 'en';
    const dict = I18N[currentLang];
    document.documentElement.lang = currentLang;
    document.title = dict.pageTitle;
    try { localStorage.setItem(STORAGE_KEY, currentLang); } catch { /* ignore */ }
    for (const el of document.querySelectorAll('[data-i18n]')) {
      const key = el.getAttribute('data-i18n');
      if (key && Object.hasOwn(dict, key)) el.textContent = dict[key];
    }
    for (const el of document.querySelectorAll('[data-i18n-aria]')) {
      const key = el.getAttribute('data-i18n-aria');
      if (key && Object.hasOwn(dict, key)) el.setAttribute('aria-label', dict[key]);
    }
    for (const btn of langButtons) {
      btn.setAttribute('aria-pressed', String(btn.dataset.lang === currentLang));
    }
  }

  for (const btn of langButtons) {
    btn.addEventListener('click', () => {
      applyLang(btn.dataset.lang);
      const url = new URL(window.location.href);
      if (url.searchParams.has('lang')) {
        url.searchParams.set('lang', currentLang);
        window.history.replaceState({}, '', url.toString());
      }
    });
  }

  applyLang(currentLang);

  // ---------------- 2. Accessible Tabbed Gallery (`tabs` guidance) ----------------
  const tablist = document.querySelector('.tablist');
  const tabs = tablist ? Array.from(tablist.querySelectorAll('[role="tab"]')) : [];
  const panels = Array.from(document.querySelectorAll('.tab-panels > [role="tabpanel"]'));

  function selectTab(selected, { scrollTab = true } = {}) {
    if (!selected) return;
    for (const tab of tabs) {
      const isSelected = tab === selected;
      tab.setAttribute('aria-selected', String(isSelected));
      tab.toggleAttribute('focusgroupstart', isSelected);
      if (!Object.hasOwn(HTMLElement.prototype, 'focusGroup')) {
        tab.tabIndex = isSelected ? 0 : -1;
      }
    }
    for (const panel of panels) {
      const match = panel.getAttribute('aria-labelledby') === selected.id;
      if (match) {
        panel.removeAttribute('hidden');
        panel.setAttribute('tabindex', '0');
      } else {
        panel.hidden = 'until-found';
        panel.removeAttribute('tabindex');
      }
    }
    if (scrollTab) {
      selected.scrollIntoView({ block: 'nearest', inline: 'nearest', container: 'nearest' });
    }
  }

  // Initialize roving tabindex fallback for browsers without native focusgroup
  if (!Object.hasOwn(HTMLElement.prototype, 'focusGroup')) {
    for (const tab of tabs) {
      tab.tabIndex = tab.getAttribute('aria-selected') === 'true' ? 0 : -1;
    }
  }

  for (const tab of tabs) {
    tab.addEventListener('click', () => selectTab(tab));
    tab.addEventListener('focus', () => selectTab(tab));
    tab.addEventListener('keydown', (ev) => {
      const idx = tabs.indexOf(tab);
      let nextIdx = -1;
      if (ev.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
      else if (ev.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
      else if (ev.key === 'Home') nextIdx = 0;
      else if (ev.key === 'End') nextIdx = tabs.length - 1;
      if (nextIdx >= 0) {
        ev.preventDefault();
        tabs[nextIdx].focus();
      }
    });
  }

  // Sync tab selection when browser Find-in-Page matches hidden="until-found" content
  for (const panel of panels) {
    panel.addEventListener('beforematch', () => {
      const tab = document.getElementById(panel.getAttribute('aria-labelledby') || '');
      if (tab) selectTab(tab);
    });
  }

  // IntersectionObserver edge-fade fallback when scroll-driven animations are unsupported
  if (tablist && tabs.length > 1 && !CSS.supports('animation-timeline', 'scroll()')) {
    tablist.classList.add('io-fallback');
    const [first, last] = [tabs[0], tabs[tabs.length - 1]];
    const observer = new IntersectionObserver((entries) => {
      for (const { target, intersectionRatio } of entries) {
        tablist.classList.toggle(target === first ? 'more-start' : 'more-end', intersectionRatio < 1);
      }
    }, { root: tablist, threshold: 1, rootMargin: '1px' });
    observer.observe(first);
    observer.observe(last);
  }

  // ---------------- 3. Copy Button (`copy-button` guidance) ----------------
  const timers = new WeakMap();
  let lastAnnouncement = '';

  function report(button, ok) {
    const tip = button.nextElementSibling;
    if (!tip) return;
    clearTimeout(timers.get(button));
    button.removeAttribute('data-copied');
    button.removeAttribute('data-failed');
    const dict = I18N[currentLang];
    let message = ok ? dict.copiedText : dict.failedText;
    if (message === lastAnnouncement) message += '\u00A0';
    lastAnnouncement = message;
    tip.textContent = '';
    void button.offsetWidth;
    button.setAttribute(ok ? 'data-copied' : 'data-failed', '');
    requestAnimationFrame(() => { tip.textContent = message; });
    timers.set(button, setTimeout(() => {
      button.removeAttribute('data-copied');
      button.removeAttribute('data-failed');
      tip.textContent = '';
    }, 2000));
  }

  async function copy(button, target) {
    const text = target.matches('input, textarea') ? target.value : target.innerText.trim();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      report(button, true);
    } catch {
      report(button, false);
    }
  }

  if ('CommandEvent' in window) {
    document.addEventListener('command', (event) => {
      if (event.command === '--copy' && event.source && event.target) {
        void copy(event.source, event.target);
      }
    }, true);
  } else {
    document.addEventListener('click', (event) => {
      if (event.defaultPrevented) return;
      const button = event.target instanceof Element ? event.target.closest('button[command="--copy"]') : null;
      if (!button) return;
      const target = document.getElementById(button.getAttribute('commandfor') || '');
      if (target) void copy(button, target);
    });
  }
})();
