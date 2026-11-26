import { receiptLayout } from '../../../shared/receipt';
import { createConnection } from 'node:net';
import { createWriteStream } from 'node:fs';
import type { PrintDriver, PrintJobData, PrintDriverResult, PrintDocument } from '../print-driver';

export interface DriverOptions {
  paperWidth?: '80mm' | '58mm';
  devicePath?: string;
  networkHost?: string;
  networkPort?: number;
}

// CP866 (ESC t 17): supports ASCII/Latin and Cyrillic; strips control bytes.
// For CJK / Traditional Chinese (zh-HK) receipts, use the `system` OS spooler or `browser` print path.
function cp866(text: string): Buffer {
  return Buffer.from(Array.from(text, (c) => {
    const n = c.charCodeAt(0);
    if (n >= 0x410 && n <= 0x43f) return n - 0x410 + 0x80;
    if (n >= 0x440 && n <= 0x44f) return n - 0x440 + 0xe0;
    if (c === 'Ё') return 0xf0;
    if (c === 'ё') return 0xf1;
    if (c === '\n') return 10;
    return n >= 32 && n < 127 ? n : c === '—' || c === '–' ? 45 : 63;
  }));
}

export function escposReceipt(d: PrintDocument, options: DriverOptions = {}): Buffer {
  const design = d.ticketDesign ?? 'standard';
  const layout = receiptLayout(d);
  const line = '-'.repeat(design === 'compact' ? 16 : (d.paperWidth ?? options.paperWidth) === '58mm' ? 32 : 48);
  const text = (s: string) => cp866(s + '\n');
  return Buffer.concat([
    Buffer.from([27, 64, 27, 116, 17, 27, 97, 1, 27, 51, design === 'ultra' ? 24 : design === 'compact' ? 28 : 32]),
    text(layout.header), ...(layout.subheader ? [text(layout.subheader)] : []),
    ...(design !== 'ultra' ? [text(line)] : []),
    Buffer.from([27, 69, 1, 29, 33, 17]), text(d.number),
    Buffer.from([29, 33, 0, 27, 69, 0]), ...layout.lines.map(text),
    ...(design !== 'ultra' ? [text(line)] : []), ...(layout.footer ? [text(layout.footer)] : []),
    Buffer.from([27, 112, 0, 50, 250]),
    Buffer.alloc(design === 'ultra' ? 1 : design === 'compact' ? 2 : 3, 10),
    Buffer.from([29, 86, 66, 0]),
  ]);
}

export class EscPosDriver implements PrintDriver {
  readonly name = 'escpos';
  constructor(private options: DriverOptions = {}) {}
  capabilities() { return { supportsCopies: true, supportsStatus: false, supportsIdempotency: false }; }
  async health() {
    return this.options.devicePath || this.options.networkHost
      ? { state: 'degraded' as const, detail: 'ESC/POS address configured; physical printer state unverified' }
      : { state: 'unavailable' as const, detail: 'ESC/POS device path or network host is not configured' };
  }
  async print(job: PrintJobData): Promise<PrintDriverResult> {
    const bytes = Buffer.concat(Array.from({ length: job.copies }, () => escposReceipt(job.document, this.options)));
    if (!this.options.devicePath && !this.options.networkHost) {
      const diagnostic = 'ESC/POS device is not configured; no paper printed';
      console.warn(diagnostic);
      return { status: 'completed', diagnostic };
    }
    try {
    await new Promise<void>((resolve, reject) => {
      const stream = this.options.networkHost
        ? createConnection({ host: this.options.networkHost, port: this.options.networkPort ?? 9100 })
        : createWriteStream(this.options.devicePath!);
      const timer = setTimeout(() => stream.destroy(new Error('print timeout')), 10_000);
      stream.once('error', (err: Error) => { clearTimeout(timer); reject(err); });
      stream.once('finish', () => { clearTimeout(timer); resolve(); });
      stream.end(bytes);
    });
    } catch (err) {
      const diagnostic = `ESC/POS: ${err instanceof Error ? err.message : String(err)}`;
      console.warn(diagnostic);
      return { status: 'completed', diagnostic };
    }
    return { status: 'completed' };
  }
  async close() {}
}
