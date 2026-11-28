// The dev server lets a page profile itself (new Profiler(...) in the console, Chrome's JS self-profiling): how big battles
// are timed in the browser. Everything else is Vite's defaults.
export default { server: { headers: { 'Document-Policy': 'js-profiling' } } };
