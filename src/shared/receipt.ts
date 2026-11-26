import type { PrintDocument } from '../server/printing/print-driver';
import { intlLocale, localizeText, RECEIPT_STRINGS, type Locale } from './i18n';

export const ticketDesigns = {
  standard: { title: 'Standard', mm: 120, range: '110–130', description: 'Full text, dashed dividers, and generous margins' },
  compact: { title: 'Compact (Eco)', mm: 75, range: '65–80', description: 'Balanced choice: tight spacing with all ticket details' },
  ultra: { title: 'Ultra-Eco (Max Savings)', mm: 40, range: '35–45', description: 'Header, ticket number, service, time, and queue position only' },
} as const;

export function receiptLayout(d: PrintDocument) {
  const lang: Locale = d.locale ?? 'en';
  const loc = intlLocale(lang);
  const str = RECEIPT_STRINGS[lang];
  const design = d.ticketDesign ?? 'standard';
  const ultra = design === 'ultra';
  const columns = d.paperWidth === '58mm' ? 24 : 36;
  const single = (s: string) => Array.from(s.replace(/\s+/g, ' ').trim()).slice(0, columns).join('');
  const date = new Date(d.issuedAt);
  const time = date.toLocaleTimeString(loc, { timeZone: d.timezone, hour: '2-digit', minute: '2-digit', hour12: false });
  const stamp = design === 'standard'
    ? date.toLocaleString(loc, { timeZone: d.timezone })
    : ultra
      ? time
      : `${date.toLocaleDateString(loc, { timeZone: d.timezone })} ${time}`;
  const meta = [
    d.showDateTime !== false ? stamp : '',
    d.showPosition !== false && d.position != null ? `${design === 'standard' ? str.position : str.posShort}: ${d.position}` : '',
  ].filter(Boolean);
  const headerRaw = localizeText(d.headerText || d.organization, lang);
  const subRaw = localizeText(d.subHeaderText, lang);
  const svcRaw = localizeText(d.service, lang);
  const reasonRaw = localizeText(d.reason, lang);
  const footerRaw = localizeText(d.footer, lang);
  return {
    header: ultra ? single(headerRaw) : headerRaw,
    subheader: ultra ? '' : subRaw,
    lines: [
      d.showService !== false ? (ultra ? single(svcRaw) : svcRaw) : '',
      !ultra && d.showReason !== false ? reasonRaw : '',
      ...(design === 'standard' ? meta : [meta.join(' | ')]),
      !ultra && d.showEta !== false && d.etaText ? `${str.estWait}: ${d.etaText}` : '',
      !ultra ? d.customText : '',
    ].filter((s): s is string => !!s),
    footer: ultra ? (!/[\r\n]/.test(footerRaw) && Array.from(footerRaw.trim()).length <= columns ? footerRaw.trim() : '') : footerRaw,
  };
}

// Shared by the live preview and the isolated browser/desktop print document.
export const receiptDesignCss = `
.ticket-design-standard { padding: 3mm 0; }
.ticket-design-compact { padding: 0; line-height: 1.15; }
.ticket-design-compact p, .ticket-design-compact h2 { margin: 1.5mm 0; }
.ticket-design-compact .receipt-number { font-size: 26pt; margin: 2mm 0; }
.ticket-design-compact hr { width: 55%; margin: 1mm auto; }
.ticket-design-ultra { padding: 0; margin: 0 auto; line-height: 1.1; font-size: 10pt; }
.ticket-design-ultra p, .ticket-design-ultra h2 { margin: 1mm 0; }
.ticket-design-ultra h2 { font-size: 11pt; }
.ticket-design-ultra .receipt-number { font-size: 29pt; font-weight: bold; margin: 1mm 0; }
.ticket-design-ultra hr { display: none; }
`;

export interface ReceiptPrintOptions {
  /** Exact page height in mm. Defaults to a design estimate, refined after rendering in the print iframe. */
  heightMm?: number;
  /** Unprintable thermal roll margins (left & right) in mm. Typically 4 mm on 80 mm rolls. */
  safeMarginMm?: number;
  /** Print document locale for <html lang> and title. */
  locale?: Locale;
}

/**
 * Isolated print document (iframe / native WebView2 host).
 * Page width matches roll width, unprintable margins are inset, content is centered and top-aligned.
 */
export function receiptPrintHtml(markup: string, width: 58 | 80, design: 'standard' | 'compact' | 'ultra', options: ReceiptPrintOptions = {}) {
  const estimatedHeight = options.heightMm ?? (design === 'standard' ? 125 : design === 'ultra' ? 42 : 76);
  const safe = Math.max(0, Math.min(8, options.safeMarginMm ?? 4));
  const lang: Locale = options.locale ?? 'en';
  const title = RECEIPT_STRINGS[lang].ticketTitle;
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style id="receipt-page-style">
    @page { size: ${width}mm ${estimatedHeight}mm; margin: 0; }
    *, *::before, *::after { box-sizing: border-box; }
    html, body { margin: 0 !important; padding: 0 !important; height: auto !important; min-height: 0 !important; width: ${width}mm !important; max-width: ${width}mm !important; overflow: hidden !important; display: block !important; }
    body { color: black; background: white; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .printable-ticket { display: flow-root !important; position: static !important; float: none !important; transform: none !important; width: ${width}mm !important; max-width: ${width}mm !important; margin: 0 auto !important; padding: 0 ${safe}mm !important; font-family: 'Segoe UI', 'Noto Sans TC', monospace, sans-serif; text-align: center; font-size: 12pt; overflow: hidden; overflow-wrap: anywhere; word-break: break-word; }
    .printable-ticket * { max-width: 100% !important; }
    h2 { font-size: 14pt; white-space: pre-wrap; }
    p { margin: 3mm 0; white-space: pre-wrap; }
    hr { border: 0; border-top: 1px dashed black; }
    .receipt-number { font-size: 32pt; font-weight: bold; margin: 5mm 0; white-space: nowrap; }
    .cal-ruler { position: relative; height: 10mm; border: 1px solid black; margin: 2mm 0 4mm; }
    .cal-tick { position: absolute; top: 0; font-size: 7pt; line-height: 1; transform: translateX(-50%); white-space: nowrap; }
    .cal-tick::after { content: ''; position: absolute; left: 50%; top: 4mm; width: 1px; height: 5mm; background: black; }
    .cal-box { border: 1px solid black; padding: 2mm 0; margin: 2mm 0; font-size: 9pt; }
    ${receiptDesignCss}
  </style></head><body>${markup}</body></html>`;
}

/** Calibration test sheet verifying physical roll width & printer driver scale. */
export function receiptCalibrationHtml(width: 58 | 80, safeMarginMm = 4, now = new Date(), locale: Locale = 'en') {
  const content = width - safeMarginMm * 2;
  const s = RECEIPT_STRINGS[locale];
  const ticks: string[] = [];
  for (let mm = 0; mm <= content; mm += 10) ticks.push(`<span class="cal-tick" style="left:${(mm / content) * 100}%">${mm}</span>`);
  return `<div class="printable-ticket">
    <h2>${s.calHeading}</h2>
    <p>${s.calMeta(width, safeMarginMm, content)}</p>
    <div class="cal-ruler">${ticks.join('')}</div>
    <div class="cal-box">${s.calFrame(content)}</div>
    <p>${now.toLocaleString(intlLocale(locale))}</p>
    <hr />
    <p>${s.calHint(content)}</p>
  </div>`;
}
