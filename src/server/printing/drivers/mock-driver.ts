import { EscPosDriver, type DriverOptions } from './escpos-driver';
import { SystemDriver } from './system-driver';
// Mock-драйвер: логирует структурированную запись в stdout и возвращает completed.
// Реальный принтер (ESC/POS, cloud gateway, фискальный адаптер) подключается здесь же,
// реализовав PrintDriver; логика очереди и выдачи не меняется.
import type { PrintDriver, PrintDriverResult, PrintJobData } from '../print-driver';

export class MockDriver implements PrintDriver {
  readonly name = 'mock';

  capabilities() {
    return { supportsCopies: true, supportsStatus: false, supportsIdempotency: true };
  }

  async health() {
    return { state: 'ready' as const, detail: 'Mock driver: jobs are logged without feeding paper' };
  }

  async print(job: PrintJobData): Promise<PrintDriverResult> {
    // Simulate a fast receipt printer.
    await new Promise((resolve) => setTimeout(resolve, 120));
    console.log(
      JSON.stringify({
        log: 'print.mock',
        jobId: job.jobId,
        number: job.document.number,
        service: job.document.service,
        copies: job.copies,
        note: 'Job accepted by mock driver; no paper printed',
      }),
    );
    return { status: 'completed', externalJobId: `mock-${job.jobId}` };
  }

  async close() {
    /* noop */
  }
}

export function createDriver(kind: string, options: DriverOptions = {}): PrintDriver {
  switch (kind) {
    case 'escpos': return new EscPosDriver(options);
    case 'system': return new SystemDriver(options);
    case 'mock':
      return new MockDriver();
    default:
      throw new Error(`Unknown print driver "${kind}"; expected mock, system, or escpos`);
  }
}