import http from 'node:http';
import { createApp } from './app.mjs';
import { loadConfig } from './config.mjs';
import { createProviders } from './providers/index.mjs';
import { createUsers } from './users.mjs';

export function createCamerino({ env = process.env, fetchImpl } = {}) {
  const config = loadConfig(env);
  const providers = createProviders(config, { fetchImpl });
  const users = createUsers({ config, providers, fetchImpl });
  const server = http.createServer(createApp({ config, users }));
  // store and service belong to the owner, the original single user.
  return { config, store: users.owner.store, service: users.owner.service, users, server };
}
