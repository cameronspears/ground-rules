// The dev server lets a page profile itself (new Profiler(...) in the console, Chrome's JS self-profiling): how big battles
// are timed in the browser. Everything else is Vite's defaults.
// Workers are built as modules: the rules' worker (src/rules.worker.ts) loads the game's modules once it has the page's settings.
export default { server: { headers: { 'Document-Policy': 'js-profiling' } }, worker: { format: 'es' } };
