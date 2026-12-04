import { bigmapHash, ENGINE_HASH_TICKS } from '../bigmapHash.ts';

const result = document.getElementById('result');
if (result === null) throw new Error('engine hash page: #result is missing');

// After load, so navigation finishes before the long synchronous run blocks the page.
window.addEventListener('load', () => {
  setTimeout(() => {
    const start = performance.now();
    try {
      result.dataset.hash = bigmapHash();
      result.dataset.ms = String(Math.round(performance.now() - start));
      result.textContent = `${ENGINE_HASH_TICKS} ticks: ${result.dataset.hash}`;
    } catch (error) {
      result.dataset.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
      result.textContent = 'failed';
    }
  });
});
