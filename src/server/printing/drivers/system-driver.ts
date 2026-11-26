import { receiptLayout } from '../../../shared/receipt';
import type { PrintDocument } from '../print-driver';
import { spawn } from 'node:child_process';
import type { PrintDriver, PrintDriverResult, PrintJobData } from '../print-driver';

// Все параметры передаются без shell; данные принтера не исполняются как код.
export function systemPrintCommand(platform: NodeJS.Platform, copies: number, printer?: string) {
  if (platform === 'win32') {
    const script = "$ErrorActionPreference = 'Stop'; [Console]::InputEncoding = [System.Text.Encoding]::UTF8; " +
      "$receipt = [Console]::In.ReadToEnd(); for ($i = 0; $i -lt " + copies + "; $i++) { " +
      "$receipt | Out-Printer" + (printer ? " -Name $env:QUEUE_SYSTEM_PRINTER" : "") + " }";
    return { command: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')] };
  }
  return { command: 'lpr', args: [...(printer ? ['-P', printer] : []), '-#', String(copies)] };
}
export class SystemDriver implements PrintDriver {
  readonly name = 'system';
  constructor(private options: { devicePath?: string } = {}) {}
  capabilities() { return { supportsCopies: true, supportsStatus: false, supportsIdempotency: false }; }
  async health() { return { state: 'degraded' as const, detail: process.platform === 'win32' ? 'Requires Windows PowerShell and an installed system printer' : 'Requires lpr/CUPS and an installed system printer' }; }
  async print(job: PrintJobData): Promise<PrintDriverResult> {
    const text = systemReceipt(job.document);
    if (!Number.isInteger(job.copies) || job.copies < 1 || job.copies > 3) throw new Error('Invalid print copies');
    const { command, args } = systemPrintCommand(process.platform, job.copies, this.options.devicePath);
    await new Promise<void>((resolve, reject) => {
      const child = spawn(command, args, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'], env: { ...process.env, QUEUE_SYSTEM_PRINTER: this.options.devicePath ?? '' } });
      let error = '';
      const timer = setTimeout(() => { child.kill(); reject(new Error('system print timeout')); }, 10_000);
      child.stderr.on('data', chunk => { error = (error + String(chunk)).slice(-500); });
      child.once('error', err => { clearTimeout(timer); reject(err); });
      child.stdin.on('error', err => { clearTimeout(timer); reject(err); });
      child.once('close', code => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error(`${command}: ${error || code}`)); });
      child.stdin.end(text, 'utf8');
    });
    return { status: 'accepted' };
  }
  async close() {}
}

export function systemReceipt(d: PrintDocument): string {
  const layout = receiptLayout(d);
  const design = d.ticketDesign ?? 'standard';
  const separator = design === 'ultra' ? '' : '-'.repeat(design === 'compact' ? 16 : 24);
  return [layout.header, layout.subheader, separator, d.number, ...layout.lines, separator, layout.footer]
    .filter(Boolean).join('\n') + '\n'.repeat(design === 'ultra' ? 1 : design === 'compact' ? 2 : 3);
}
