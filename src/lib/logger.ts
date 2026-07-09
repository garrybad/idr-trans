// ============================================
// SANCA ANCHOR - Logger Utility
// ============================================

type LogLevel = 'debug' | 'info' | 'warn' | 'error';

interface LogEntry {
  timestamp: string;
  level: LogLevel;
  context: string;
  message: string;
  data?: Record<string, unknown>;
}

function formatLog(entry: LogEntry): string {
  const prefix = `[${entry.timestamp}] [${entry.level.toUpperCase()}] [${entry.context}]`;
  const dataStr = entry.data ? ` ${JSON.stringify(entry.data)}` : '';
  return `${prefix} ${entry.message}${dataStr}`;
}

function createLogEntry(
  level: LogLevel,
  context: string,
  message: string,
  data?: Record<string, unknown>
): LogEntry {
  return {
    timestamp: new Date().toISOString(),
    level,
    context,
    message,
    data,
  };
}

export function createLogger(context: string) {
  return {
    debug(message: string, data?: Record<string, unknown>) {
      if (process.env.NODE_ENV === 'development') {
        const entry = createLogEntry('debug', context, message, data);
        console.debug(formatLog(entry));
      }
    },

    info(message: string, data?: Record<string, unknown>) {
      const entry = createLogEntry('info', context, message, data);
      console.info(formatLog(entry));
    },

    warn(message: string, data?: Record<string, unknown>) {
      const entry = createLogEntry('warn', context, message, data);
      console.warn(formatLog(entry));
    },

    error(message: string, data?: Record<string, unknown>) {
      const entry = createLogEntry('error', context, message, data);
      console.error(formatLog(entry));
    },
  };
}
