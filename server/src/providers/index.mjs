import { createDemoProvider } from './demo.mjs';
import { createFashnProvider } from './fashn.mjs';
import { createGeminiProvider } from './gemini.mjs';
import { createGeminiScreener } from './screen.mjs';

// Returns the main try-on provider plus, when available, a "poser" that can
// re-pose a finished try-on for providers that only keep the original pose.
export function createProviders(config, { fetchImpl } = {}) {
  const gemini = config.geminiKey
    ? createGeminiProvider({ apiKey: config.geminiKey, model: config.geminiModel, fetchImpl })
    : null;

  let main;
  switch (config.provider) {
    case 'gemini':
      main = gemini || createGeminiProvider({ apiKey: config.geminiKey, model: config.geminiModel, fetchImpl });
      break;
    case 'fashn':
      main = createFashnProvider({ apiKey: config.fashnKey, model: config.fashnModel, fetchImpl });
      break;
    case 'demo':
      main = createDemoProvider();
      break;
    default:
      throw new Error(`Unknown CAMERINO_PROVIDER "${config.provider}" (use auto, gemini, fashn or demo)`);
  }
  const poser = main.capabilities.poses ? null : gemini;
  const screener = config.screen ? createGeminiScreener({ apiKey: config.geminiKey, model: config.screenModel, fetchImpl }) : null;
  return { main, poser, screener };
}
