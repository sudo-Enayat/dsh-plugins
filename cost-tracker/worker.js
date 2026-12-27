import childProcess from 'node:child_process';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const backend = fileURLToPath(new URL('./backend.py', import.meta.url));
const requestTimeout = 120_000;
const shutdownGrace = 1_000;

export function createWorker() {
  const pending = new Map();
  let nextId = 0;
  let child;
  let terminalCode;
  let exited = false;
  let shutdownTimer;

  function settle(id, error, result) {
    const entry = pending.get(id);
    if (!entry) return;
    pending.delete(id);
    clearTimeout(entry.timer);
    if (error !== undefined) entry.reject(new Error(error));
    else entry.resolve(result);
  }

  function stop(code) {
    if (terminalCode) return;
    terminalCode = code;
    for (const id of pending.keys()) settle(id, code);
    if (!child || exited) return;

    // Give the backend a chance to clean up on stdin EOF before terminating it.
    shutdownTimer = setTimeout(() => child.kill(), shutdownGrace);
    shutdownTimer.unref();
    child.stdin.end();
  }

  function onExit() {
    exited = true;
    clearTimeout(shutdownTimer);
    stop('worker_exit');
  }

  try {
    const localAppData = process.env.LOCALAPPDATA;
    if (!localAppData || !path.isAbsolute(localAppData)) throw new Error('missing LOCALAPPDATA');
    const executable = path.join(localAppData, 'ModelCostTracker', 'venv', 'Scripts', 'python.exe');
    child = childProcess.spawn(executable, ['-I', '-u', backend], {
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
  } catch {
    stop('worker_spawn');
  }

  if (child) {
    child.on('error', () => stop('worker_spawn'));
    child.once('exit', onExit);
    child.once('close', onExit);
    child.stdin.on('error', () => stop('worker_io'));
    child.stdout.on('error', () => stop('worker_io'));

    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on('error', () => stop('worker_io'));
    lines.on('close', () => stop('worker_exit'));
    lines.on('line', (line) => {
      if (terminalCode) return;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        stop('worker_protocol');
        return;
      }
      if (!message || !Number.isSafeInteger(message.id)) {
        stop('worker_protocol');
        return;
      }
      if (!pending.has(message.id)) return;
      if (typeof message.error === 'string' && !Object.hasOwn(message, 'result')) {
        settle(message.id, message.error);
      } else if (Object.hasOwn(message, 'result') && !Object.hasOwn(message, 'error')) {
        settle(message.id, undefined, message.result);
      } else {
        stop('worker_protocol');
      }
    });
  }

  return {
    request(payload) {
      if (terminalCode) return Promise.reject(new Error(terminalCode));
      const id = ++nextId;
      let line;
      try {
        if (!payload || typeof payload.action !== 'string') throw new Error('missing action');
        line = JSON.stringify({ ...payload, id }) + '\n';
      } catch {
        return Promise.reject(new Error('worker_payload'));
      }

      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => settle(id, 'worker_timeout'), requestTimeout);
        pending.set(id, { resolve, reject, timer });
        try {
          child.stdin.write(line, (error) => {
            if (error) stop('worker_io');
          });
        } catch {
          stop('worker_io');
        }
      });
    },
    close() {
      stop('worker_closed');
    },
  };
}
