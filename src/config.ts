import { resolve } from 'node:path';

export interface Config {
  port: number;
  dataDir: string;
}

/** Reads settings from the environment, so nothing else touches process.env. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = Number(env.PORT || 3100);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`Invalid PORT: ${env.PORT}`);
  return { port, dataDir: resolve(env.DATA_DIR || './data') };
}
