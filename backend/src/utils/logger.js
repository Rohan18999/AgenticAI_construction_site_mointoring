const LEVEL_WEIGHT = { debug: 10, info: 20, warn: 30, error: 40 };

function emit(level, message, meta = {}) {
  const min = LEVEL_WEIGHT[process.env.LOG_LEVEL] || LEVEL_WEIGHT.info;
  if (LEVEL_WEIGHT[level] < min) return;
  const line = JSON.stringify({
    level,
    time: new Date().toISOString(),
    message,
    ...meta,
  });
  if (level === 'error') process.stderr.write(`${line}\n`);
  else process.stdout.write(`${line}\n`);
}

export const logger = {
  debug: (message, meta) => emit('debug', message, meta),
  info: (message, meta) => emit('info', message, meta),
  warn: (message, meta) => emit('warn', message, meta),
  error: (message, meta) => emit('error', message, meta),
};

export default logger;
