// Isolated receipt printing: real-width iframe matching thermal roll, measured @page height,
// font readiness check, and single print() invocation (or native WebView2 bridge).
import type { Locale } from '@shared/i18n';
import { receiptCalibrationHtml, receiptPrintHtml, type ReceiptPrintOptions } from '@shared/receipt';

export type TicketDesign = 'standard' | 'compact' | 'ultra';

export interface PrintTicketRequest {
  markup: string;
  widthMm: 58 | 80;
  design: TicketDesign;
  locale?: Locale;
  safeMarginMm?: number;
  /** Retry attempts on print error (default 2). */
  attempts?: number;
}

export interface PrintTicketResult {
  widthMm: number;
  heightMm: number;
  contentHeightMm: number;
  attempts: number;
}

const MM_PER_PX = 25.4 / 96;
const FRAME_ID = 'kiosk-print-frame';

function waitForLoad(frame: HTMLIFrameElement, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('print frame timeout')), timeoutMs);
    frame.addEventListener('load', () => { clearTimeout(timer); resolve(); }, { once: true });
  });
}

async function renderFrame(frame: HTMLIFrameElement, html: string): Promise<Document> {
  frame.srcdoc = html;
  await waitForLoad(frame, 10_000);
  const doc = frame.contentDocument;
  if (!doc) throw new Error('print frame unavailable');
  await doc.fonts?.ready;
  return doc;
}

/**
 * Prints a receipt ticket and returns measured physical dimensions in mm.
 */
export async function printTicket(request: PrintTicketRequest): Promise<PrintTicketResult> {
  const { widthMm, design, locale } = request;
  const safeMarginMm = request.safeMarginMm ?? 4;
  const attempts = Math.max(1, request.attempts ?? 2);
  const options: ReceiptPrintOptions = { safeMarginMm, locale };

  let lastError: unknown = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    document.getElementById(FRAME_ID)?.remove();
    const frame = document.createElement('iframe');
    frame.id = FRAME_ID;
    frame.title = 'Ticket print frame';
    frame.setAttribute('aria-hidden', 'true');
    // Non-zero iframe dimensions prevent Chrome from intermittently printing blank pages.
    frame.style.cssText = `position:fixed;top:0;right:0;width:${widthMm}mm;height:400px;border:0;opacity:0;pointer-events:none;z-index:-1;background:#fff`;
    try {
      document.body.appendChild(frame);
      const doc = await renderFrame(frame, receiptPrintHtml(request.markup, widthMm, design, options));
      const ticket = doc.querySelector('.printable-ticket');
      if (!ticket) throw new Error('receipt markup missing');
      const contentHeightMm = Math.ceil(ticket.getBoundingClientRect().height * MM_PER_PX);
      const heightMm = Math.max(40, Math.min(600, contentHeightMm + 2));
      const pageStyle = doc.getElementById('receipt-page-style');
      if (pageStyle?.textContent) {
        pageStyle.textContent = pageStyle.textContent.replace(
          /@page\s*\{[^}]*\}/,
          `@page { size: ${widthMm}mm ${heightMm}mm; margin: 0; }`,
        );
      }

      const desktopHost = window as Window & { queueDesktopPrint?: (html: string) => Promise<void> };
      if (typeof desktopHost.queueDesktopPrint === 'function') {
        await desktopHost.queueDesktopPrint(`<!doctype html>${doc.documentElement.outerHTML}`);
      } else {
        const view = frame.contentWindow;
        if (!view) throw new Error('print frame unavailable');
        view.focus();
        view.print();
      }
      return { widthMm, heightMm, contentHeightMm, attempts: attempt };
    } catch (error) {
      lastError = error;
      await new Promise(resolve => setTimeout(resolve, 400));
    } finally {
      setTimeout(() => { if (frame.isConnected) frame.remove(); }, 15_000);
    }
  }
  throw lastError instanceof Error ? lastError : new Error('print failed');
}

/** Prints a physical ruler calibration test sheet matching the roll width. */
export async function printCalibration(widthMm: 58 | 80, safeMarginMm = 4, locale: Locale = 'en'): Promise<PrintTicketResult> {
  return printTicket({
    markup: receiptCalibrationHtml(widthMm, safeMarginMm, new Date(), locale),
    widthMm,
    design: 'standard',
    locale,
    safeMarginMm,
    attempts: 1,
  });
}
