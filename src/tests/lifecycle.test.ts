import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { EventBus, type LiveSocket } from '../server/services/events';
import { acquireLock, releaseLock } from '../server/db/connection';

test('EventBus shutdown closes, terminates and clears every socket even after errors', () => {
  const bus = new EventBus();
  const calls: string[] = [];
  for (const broken of [true, false]) {
    bus.track({
      close(code: number, reason: string) {
        assert.equal(code, 1001); assert.equal(reason, 'Server shutdown');
        calls.push('close');
        if (broken) throw new Error('broken close');
      },
      terminate() { calls.push('terminate'); },
    } as unknown as LiveSocket);
  }
  bus.closeAllSockets();
  assert.deepEqual(calls, ['close', 'terminate', 'close', 'terminate']);
  assert.deepEqual(bus.allSockets(), []);
  bus.closeAllSockets();
  assert.equal(calls.length, 4);
});

test('lock recovers a terminated owner and refuses a live owner', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'queue-lock-'));
  const lock = path.join(dir, 'server.lock');
  const child = spawn(process.execPath, ['-e', '']);
  await once(child, 'exit');
  fs.writeFileSync(lock, String(child.pid));
  acquireLock(lock);
  assert.equal(fs.readFileSync(lock, 'utf8'), String(process.pid));
  assert.throws(() => acquireLock(lock), /holds the database lock/);
  releaseLock(lock);
  assert.equal(fs.existsSync(lock), false);
});

test('release never removes a lock belonging to another owner', () => {
  const lock = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'queue-lock-')), 'server.lock');
  fs.writeFileSync(lock, 'other-owner');
  releaseLock(lock);
  assert.equal(fs.readFileSync(lock, 'utf8'), 'other-owner');
});
