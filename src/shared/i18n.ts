// Shared tri-lingual dictionary & catalog localization helper: English (default), Traditional Chinese (HK), Russian.
export type Locale = 'en' | 'zh-HK' | 'ru';

export const LOCALES: readonly { code: Locale; label: string; nativeName: string; intl: string }[] = [
  { code: 'en', label: 'EN', nativeName: 'English', intl: 'en-US' },
  { code: 'zh-HK', label: '繁體', nativeName: '繁體中文 (香港)', intl: 'zh-HK' },
  { code: 'ru', label: 'RU', nativeName: 'Русский', intl: 'ru-RU' },
] as const;

export function normalizeLocale(raw?: string | null): Locale | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  if (v === 'en' || v.startsWith('en-')) return 'en';
  if (v === 'zh-hk' || v === 'zh-tw' || v === 'zh' || v === 'hk' || v === 'tc') return 'zh-HK';
  if (v === 'ru' || v.startsWith('ru-')) return 'ru';
  return null;
}

export function intlLocale(lang: Locale): string {
  return lang === 'zh-HK' ? 'zh-HK' : lang === 'ru' ? 'ru-RU' : 'en-US';
}

// Known default demo seed texts mapped to zh-HK and ru. Custom admin entries pass through unchanged.
const CATALOG_MAP: Record<string, { 'zh-HK': string; ru: string }> = {
  'ClinicQueue — Demo Medical Center': {
    'zh-HK': 'ClinicQueue 示範醫療中心',
    ru: 'ClinicQueue — Демо-клиника',
  },
  'Please select your reason for visit': {
    'zh-HK': '請選擇您所需的醫療服務',
    ru: 'Выберите причину обращения',
  },
  'Please retain your ticket until called': {
    'zh-HK': '請妥善保存籌號，直至叫號辦理',
    ru: 'Сохраните талон до окончания обслуживания',
  },
  'General Intake': {
    'zh-HK': '普通科及登記',
    ru: 'Универсальное окно',
  },
  'Express & Certificates': {
    'zh-HK': '快速辦理及證明',
    ru: 'Справки и экспресс-окно',
  },
  'Medical Consultations': {
    'zh-HK': '醫療診症及檢查',
    ru: 'Медицинский приём',
  },
  'Check-ups, follow-ups & lab work': {
    'zh-HK': '體格檢查、覆診及抽血化驗',
    ru: 'Осмотры, повторные визиты и анализы',
  },
  'Fast-track certificates, results & insurance': {
    'zh-HK': '醫生證明書、領取報告及保險理賠',
    ru: 'Справки, выдача результатов и документы',
  },
  'Initial Check-Up': {
    'zh-HK': '初次診症檢查',
    ru: 'Первичный осмотр',
  },
  'Full patient intake (~30 min)': {
    'zh-HK': '全面健康評估（約 30 分鐘）',
    ru: 'Полный первичный приём (~30 мин)',
  },
  'Medical: Initial Check-Up': {
    'zh-HK': '診症：初次檢查',
    ru: 'Приём: Первичный осмотр',
  },
  'Comprehensive initial medical check-up and patient intake.': {
    'zh-HK': '提供全面初次體格檢查及新症登記評估。',
    ru: 'Полный первичный медицинский осмотр и оформление карты.',
  },
  'Follow-Up Visit': {
    'zh-HK': '覆診預約',
    ru: 'Повторный приём',
  },
  'Scheduled review (~15 min)': {
    'zh-HK': '醫生覆診及檢視報告（約 15 分鐘）',
    ru: 'Плановый осмотр и разбор анализов (~15 мин)',
  },
  'Medical: Follow-Up Visit': {
    'zh-HK': '診症：覆診預約',
    ru: 'Приём: Повторный визит',
  },
  'Scheduled physician follow-up and diagnostic review.': {
    'zh-HK': '安排醫生覆診及跟進診斷結果。',
    ru: 'Повторная консультация врача и оценка результатов обследования.',
  },
  'Lab & Blood Work': {
    'zh-HK': '抽血及化驗',
    ru: 'Анализы и забор крови',
  },
  'Fast-track sample (~5 min)': {
    'zh-HK': '快速抽血及樣本採集（約 5 分鐘）',
    ru: 'Быстрый забор биоматериала (~5 мин)',
  },
  'Medical: Lab & Blood Work': {
    'zh-HK': '診症：抽血及化驗',
    ru: 'Приём: Анализы и лаборатория',
  },
  'Fast-track phlebotomy and laboratory sample collection.': {
    'zh-HK': '快速抽血及化驗室樣本採集服務。',
    ru: 'Ускоренный забор крови и лабораторных образцов.',
  },
  'General Inquiry': {
    'zh-HK': '一般查詢',
    ru: 'Общие вопросы',
  },
  'Referrals & info (~3 min)': {
    'zh-HK': '轉介信及預約查詢（約 3 分鐘）',
    ru: 'Направления и запись (~3 мин)',
  },
  'Medical: General Inquiry': {
    'zh-HK': '診症：一般查詢',
    ru: 'Приём: Общие вопросы',
  },
  'General clinical questions, referrals, and appointment scheduling.': {
    'zh-HK': '處理一般醫療查詢、專科轉介及預約安排。',
    ru: 'Справочные вопросы, направления и запись на приём.',
  },
  'Preventive Screening': {
    'zh-HK': '預防性體檢',
    ru: 'Профилактический осмотр',
  },
  'Health assessment (~15 min)': {
    'zh-HK': '職業及預防健康檢查（約 15 分鐘）',
    ru: 'Профосмотр и диспансеризация (~15 мин)',
  },
  'Express: Preventive Screening': {
    'zh-HK': '快速：預防性體檢',
    ru: 'Экспресс: Профосмотр',
  },
  'Preventive and occupational health screening.': {
    'zh-HK': '提供預防性健康評估及入職身體檢查。',
    ru: 'Профилактическое и периодическое медицинское обследование.',
  },
  'Medical Certificate': {
    'zh-HK': '醫生證明書',
    ru: 'Медицинская справка',
  },
  'Clearance & forms (~3 min)': {
    'zh-HK': '入職、旅遊或體能證明（約 3 分鐘）',
    ru: 'Оформление справок и заключений (~3 мин)',
  },
  'Express: Medical Certificate': {
    'zh-HK': '快速：醫生證明書',
    ru: 'Экспресс: Медсправка',
  },
  'Fitness-to-work, travel, or sports medical clearance certificate.': {
    'zh-HK': '簽發入職健康證明、旅遊或運動體格證明書。',
    ru: 'Оформление справок для работы, учёбы, спорта или поездок.',
  },
  'Lab Results Pickup': {
    'zh-HK': '領取化驗報告',
    ru: 'Выдача результатов',
  },
  'Printed reports (~3 min)': {
    'zh-HK': '領取檢驗報告及診斷紀錄（約 3 分鐘）',
    ru: 'Получение готовых анализов (~3 мин)',
  },
  'Express: Lab Results Pickup': {
    'zh-HK': '快速：領取化驗報告',
    ru: 'Экспресс: Выдача анализов',
  },
  'Collection of printed diagnostic reports and laboratory results.': {
    'zh-HK': '領取已完成的列印化驗報告及影像診斷結果。',
    ru: 'Получение распечатанных результатов анализов и заключений.',
  },
  'Records & Insurance': {
    'zh-HK': '醫療紀錄及保險',
    ru: 'Документы и страхование',
  },
  'Billing & claims (~3 min)': {
    'zh-HK': '醫療保險索償及收據（約 3 分鐘）',
    ru: 'Полисы, счета и выписки (~3 мин)',
  },
  'Express: Records & Insurance': {
    'zh-HK': '快速：紀錄及保險',
    ru: 'Экспресс: Страхование и выписки',
  },
  'Insurance claims, billing receipts, and patient record updates.': {
    'zh-HK': '辦理保險索償表格、收據及更新病歷資料。',
    ru: 'Страховые документы, квитанции и обновление медкарты.',
  },
  'Administrator': { 'zh-HK': '系統管理員', ru: 'Администратор' },
  'Window 1 Operator': { 'zh-HK': '1 號櫃檯職員', ru: 'Оператор Окна 1' },
  'Window 2 Operator': { 'zh-HK': '2 號櫃檯職員', ru: 'Оператор Окна 2' },
  'Reception Desk': { 'zh-HK': '接待處發籌台', ru: 'Стойка выдачи' },
};

export function localizeText(text: string | null | undefined, lang: Locale): string {
  if (!text) return '';
  if (lang === 'en') return text;
  const hit = CATALOG_MAP[text];
  return hit ? hit[lang] : text;
}

export const RECEIPT_STRINGS: Record<Locale, {
  ticketTitle: string;
  position: string;
  posShort: string;
  estWait: string;
  designs: {
    standard: { title: string; description: string };
    compact: { title: string; description: string };
    ultra: { title: string; description: string };
  };
  calHeading: string;
  calMeta: (w: number, m: number, c: number) => string;
  calFrame: (c: number) => string;
  calHint: (c: number) => string;
}> = {
  en: {
    ticketTitle: 'Queue Ticket',
    position: 'Position',
    posShort: 'Pos',
    estWait: 'Est. wait',
    designs: {
      standard: { title: 'Standard', description: 'Full text, dashed dividers, and generous margins' },
      compact: { title: 'Compact (Eco)', description: 'Balanced choice: tight spacing with all ticket details' },
      ultra: { title: 'Ultra-Eco (Max Savings)', description: 'Header, ticket number, service, time, and queue position only' },
    },
    calHeading: 'PRINT CALIBRATION',
    calMeta: (w, m, c) => `Roll ${w} mm · margins ${m}+${m} · printable area ${c} mm`,
    calFrame: (c) => `Frame ${c} mm`,
    calHint: (c) => `Measure the printed ruler: it should be exactly ${c} mm with an unclipped border.`,
  },
  'zh-HK': {
    ticketTitle: '輪候籌號',
    position: '輪候次序',
    posShort: '次序',
    estWait: '預計等候',
    designs: {
      standard: { title: '標準版', description: '完整內容、分隔線與寬鬆版面間距' },
      compact: { title: '精簡省紙版', description: '均衡排版：保留所有資訊同時節省熱感紙' },
      ultra: { title: '極致省紙版', description: '僅列印標題、籌號、服務名稱、時間與次序' },
    },
    calHeading: '列印尺寸校準',
    calMeta: (w, m, c) => `紙捲 ${w} mm · 邊距 ${m}+${m} · 可列印寬度 ${c} mm`,
    calFrame: (c) => `校準框 ${c} mm`,
    calHint: (c) => `請以尺量度列印刻度：寬度應正好為 ${c} mm 且邊框完整無裁切。`,
  },
  ru: {
    ticketTitle: 'Талон очереди',
    position: 'Позиция',
    posShort: 'Поз',
    estWait: 'Ожидание',
    designs: {
      standard: { title: 'Стандартный', description: 'Полный текст, разделители и просторные отступы' },
      compact: { title: 'Компактный (эконом)', description: 'Рациональный выбор: плотные строки, все данные' },
      ultra: { title: 'Ультра-эконом', description: 'Только заголовок, номер, услуга, время и позиция' },
    },
    calHeading: 'ТЕСТ ПЕЧАТИ',
    calMeta: (w, m, c) => `Лента ${w} мм · поля ${m}+${m} · область печати ${c} мм`,
    calFrame: (c) => `Рамка ${c} мм`,
    calHint: (c) => `Измерьте линейкой шкалу: она должна быть ровно ${c} мм без обрезки рамки.`,
  },
};
