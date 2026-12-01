import { simulate } from './engine.js';
self.addEventListener('message', ({ data }) => {
  try { self.postMessage({ id: data.id, result: simulate(data.config) }); }
  catch (error) { self.postMessage({ id: data.id, error: error instanceof Error ? error.message : String(error) }); }
});
