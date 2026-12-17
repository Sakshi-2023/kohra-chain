// A steady clock that keeps running when the tab is hidden behind another one.
// Browsers slow a hidden page's own timers to about once a minute, but not a worker's.
setInterval(() => postMessage("tick"), 250);
