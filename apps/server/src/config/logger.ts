import pino, { type Logger } from 'pino';

export type LogLevel = 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';

export interface CreateLoggerOptions {
  level?: LogLevel;
  nodeEnv?: string;
}

/**
 * Create a structured Pino logger instance with secret redaction enabled.
 */
export function createLogger(options: CreateLoggerOptions = {}): Logger {
  const level = options.level ?? 'info';
  const nodeEnv = options.nodeEnv ?? process.env.NODE_ENV ?? 'development';

  return pino({
    level,
    base: {
      service: 'bash-server',
      env: nodeEnv,
    },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: [
        'req.headers.authorization',
        'authorization',
        '*.token',
        '*.refreshToken',
        '*.apiKey',
        '*.password',
      ],
      censor: '[REDACTED]',
    },
  });
}

export type { Logger };
