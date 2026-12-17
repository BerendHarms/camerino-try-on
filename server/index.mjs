#!/usr/bin/env node
import { createCamerino } from './src/server.mjs';

const { config, server, service } = createCamerino();

server.listen(config.port, config.host, () => {
  const { providerLabel, demo } = service.status();
  console.log(`
  Camerino try-on server
  ──────────────────────
  Address : ${config.publicUrl}
  Token   : ${process.env.CAMERINO_TOKEN ? '(set by CAMERINO_TOKEN)' : config.token}
  Engine  : ${providerLabel}${demo ? '  (set GEMINI_API_KEY or FASHN_API_KEY for real try-ons)' : ''}
  Data    : ${config.dataDir}

  Chrome extension → paste the address and token in the Camerino side panel.
  Claude Code      → the plugin finds this server automatically (${config.configPath}).${
    config.connectorKey
      ? `\n  claude.ai        → connector URL (keep it secret): ${config.publicUrl}/mcp/${config.connectorKey}`
      : ''
  }
`);
});
