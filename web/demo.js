// Three phones on one page, so anyone can see a warning without three devices.
// Each frame is the normal phone page with its own connection. They only talk to each other through the server.
const query = new URLSearchParams(location.search);
query.set("room", `demo-${crypto.getRandomValues(new Uint32Array(1))[0].toString(16)}`); // so visitors don't meet each other's buses
const frames = [...document.querySelectorAll("iframe")];
const start = document.getElementById("start");

document.getElementById("control").href = `control.html?${query}`;
start.disabled = true;
Promise.all(frames.map((frame) => new Promise((resolve) => {
  frame.onload = resolve;
  frame.src = `index.html?${query}`;
}))).then(() => { start.disabled = false; });

start.onclick = () => {
  document.getElementById("intro").hidden = true;
  document.getElementById("demo").hidden = false;
  for (const frame of frames) {
    const page = frame.contentDocument;
    page.documentElement.dataset.framed = "";
    if (frame.dataset.bus !== "front") page.documentElement.dataset.watch = ""; // nothing to press here
    page.querySelector(`[data-start="${frame.dataset.bus}"]`).click();
  }
};
