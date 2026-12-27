export type ClientLogLevel = 'info' | 'warn' | 'error';

let globalHandlersInstalled = false;

function writeClientLog(level: ClientLogLevel, source: string, message: string, detail?: unknown) {
  const prefix = `[Fourfold:${source}] ${message}`;
  if (level === 'error') {
    console.error(prefix, detail ?? '');
  } else if (level === 'warn') {
    console.warn(prefix, detail ?? '');
  } else {
    console.info(prefix, detail ?? '');
  }
}

export function logInfo(source: string, message: string, detail?: unknown) {
  writeClientLog('info', source, message, detail);
}

export function logWarn(source: string, message: string, detail?: unknown) {
  writeClientLog('warn', source, message, detail);
}

export function logError(source: string, message: string, detail?: unknown) {
  writeClientLog('error', source, message, detail);
}

export function installGlobalErrorHandlers() {
  if (globalHandlersInstalled || typeof window === 'undefined') return;
  globalHandlersInstalled = true;

  window.addEventListener('error', (event) => {
    logError(
      'window',
      event.message || 'Uncaught runtime error',
      event.error || `${event.filename || 'unknown'}:${event.lineno}:${event.colno}`
    );
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const msg =
      reason instanceof Error
        ? reason.message
        : typeof reason === 'string'
        ? reason
        : 'Unhandled promise rejection';
    logError('promise', msg, reason);
  });
}
