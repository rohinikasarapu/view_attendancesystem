'use strict';

const { createLogger, format, transports } = require('winston');

const level = process.env.NODE_ENV === 'production' ? 'info' : 'debug';

const logger = createLogger({
  level,
  silent: process.env.NODE_ENV === 'test',
  format: format.combine(
    format.timestamp(),
    format.errors({ stack: true }),
    process.env.NODE_ENV === 'production'
      ? format.json()
      : format.combine(
          format.colorize(),
          format.printf(({ timestamp, level: lvl, message, stack, ...meta }) => {
            const extra = Object.keys(meta).length ? ` ${JSON.stringify(meta)}` : '';
            return `${timestamp} ${lvl}: ${stack || message}${extra}`;
          })
        )
  ),
  transports: [new transports.Console()],
});

module.exports = logger;
