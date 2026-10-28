// Browser test: the canvas view. Boards, notes, linking in words, selection, moving notes and boards.
// Needs the app running on a THROWAWAY canvas file, so your own canvas is not touched:
//   PowerShell:  $env:MEETING_ASSISTANT_CANVAS = "$env:TEMP\test-canvas.db"; meeting-assistant serve --port 8766
//   then:        cd tests/browser && npm install && npm run canvas      (APP=http://127.0.0.1:8766/)
// SHOTS=<folder> also saves light and dark screenshots.
const puppeteer = require("puppeteer-core");
const assert = require("assert");
const CHROME = process.env.CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const APP = process.env.APP || "http://127.0.0.1:8766/";
const SHOTS = process.env.SHOTS;
let step = "start";  // named in the failure message

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--window-size=1440,900"] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setRequestInterception(true);
  page.on("request", (r) => r.url().endsWith("/api/transcribe")  // no speech model needed for this test
    ? r.respond({ status: 200, contentType: "application/json", body: '{"text":"","seconds":0}' }) : r.continue());
  await page.evaluateOnNewDocument(() => { try { localStorage.removeItem("cvView"); } catch {} });
  await page.goto(APP, { waitUntil: "networkidle0" });

  const get = () => page.evaluate(() => fetch("/api/canvas").then((r) => r.json()));
  const start = await get();
  assert.strictEqual(start.boards.length, 0, "test needs an empty canvas file (see the top of this file)");
  assert.strictEqual(await page.evaluate(() => document.body.dataset.view), "canvas", "the app opens on the canvas");
  assert.ok(await page.$eval("#cvEmpty", (e) => !e.hidden), "empty canvas says so");

  // two boards through the toolbar button, then named in place
  step = 'two boards through the toolbar button, then named in place';
  const addBoard = async (name) => {
    const n = (await page.$$(".bd")).length;                        // counted before the click: it can be quick
    await page.click("#cvAddBoard");
    await page.waitForFunction((n) => document.querySelectorAll(".bd").length === n, {}, n + 1);
    await page.waitForFunction(() => document.activeElement?.classList.contains("bd-name"));
    await page.keyboard.type(name); await page.keyboard.press("Enter");
    await page.waitForFunction((n) => cv.data.boards.some((b) => b.name === n), {}, name);
  };
  await addBoard("staging");
  await page.evaluate(() => { cv.view.x -= 760; cvApplyView(); });  // look elsewhere, so the next board doesn't overlap
  await addBoard("deployment");
  let s = await get();
  const [staging, deploy] = s.boards;
  assert.deepStrictEqual(s.boards.map((b) => b.name), ["staging", "deployment"]);

  // a note on each board, typed in
  step = 'a note on each board, typed in';
  const addNote = async (board, owner, task) => {
    await page.click(`[data-node="${board}"] .bd-add`);
    await page.waitForFunction(() => document.activeElement?.classList.contains("task"));
    await page.keyboard.type(task);
    await page.keyboard.press("Tab");                                  // leaving the field saves it
    const id = await page.evaluate(() => document.activeElement.closest(".cn").dataset.node);
    await page.focus(`[data-node="${id}"] .owner`);
    await page.keyboard.type(owner); await page.keyboard.press("Enter");
    await page.waitForFunction((i, o) => cv.data.notes.find((n) => n.id === i)?.owner === o, {}, id, owner);
    return id;
  };
  await page.click("#cvFit");                                      // both boards in view
  const loadTest = await addNote(staging.id, "Ram", "run the load test");
  const ship = await addNote(deploy.id, "Akhash", "ship the release");
  await page.click("#cvFit");

  // link in words: deployment's ⇢, then click staging, then "staging must be done first"
  step = 'link in words: deployment\'s ⇢, then click staging, then "staging must be done first"';
  await page.click(`[data-link="${deploy.id}"]`);
  await page.click(`[data-node="${staging.id}"] .bd-count`);
  await page.waitForSelector("#cvPop:not([hidden])");
  await page.type("#cvLabel", "staging is production-ready");
  await page.click('#cvPop [data-k="b"]');
  await page.waitForFunction(() => cv.data.edges.length === 1);
  s = await get();
  assert.deepStrictEqual([s.edges[0].src, s.edges[0].dst, s.edges[0].kind], [deploy.id, staging.id, "depends_on"]);
  assert.ok(await page.$('.cv-edge.depends_on line.ln[marker-end]'), "dependency drawn as an arrow");

  // a related note-to-note link
  step = 'a related note-to-note link';
  await page.click(`[data-link="${ship}"]`);
  await page.click(`[data-node="${loadTest}"] .due span`);
  await page.waitForSelector("#cvPop:not([hidden])");
  await page.click('#cvPop [data-k="rel"]');
  await page.waitForFunction(() => cv.data.edges.length === 2);
  assert.ok(await page.$eval("#cvPop", (p) => getComputedStyle(p).display === "none"), "the popover closes after linking");

  // selecting deployment shows what it waits for
  step = 'selecting deployment shows what it waits for';
  await page.click(`[data-node="${deploy.id}"] .bd-count`);
  await page.waitForFunction((id) => !document.querySelector("#cvInfo").hidden && document.querySelector(`#cvInfo [data-go="${id}"]`), {}, staging.id);
  assert.ok(await page.$eval(`[data-node="${staging.id}"]`, (e) => e.classList.contains("waits")), "staging marked as waited for");
  if (SHOTS) {
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
    await page.screenshot({ path: `${SHOTS}/canvas-light.png` });
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
    await page.click('.theme [data-theme="system"]');
    await page.screenshot({ path: `${SHOTS}/canvas-dark.png` });
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  }

  // a loop is refused with a message, nothing added
  step = 'a loop is refused with a message, nothing added';
  await page.click(`[data-link="${staging.id}"]`);
  await page.click(`[data-node="${deploy.id}"] .bd-count`);
  await page.waitForSelector("#cvPop:not([hidden])");
  await page.click('#cvPop [data-k="b"]');                         // "deployment first": would be a loop
  await page.waitForFunction(() => document.querySelector("#toast").textContent.includes("loop"));
  assert.strictEqual((await get()).edges.length, 2);

  // reverse a link from its popover
  step = 'reverse a link from its popover';
  const e1 = s.edges[0].id;
  await page.evaluate((id) => {
    const l = document.querySelector(`[data-edge="${id}"] .hit`), r = l.getBoundingClientRect();
    cvEdgePop(id, { clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 });
  }, e1);
  await page.click('#cvPop [data-k="flip"]');
  await page.waitForFunction((sid) => cv.data.edges.some((e) => e.kind === "depends_on" && e.src === sid), {}, staging.id);

  // move a note to the other board (HTML drag and drop, dispatched)
  step = 'move a note to the other board (HTML drag and drop, dispatched)';
  await page.evaluate((note, board) => {
    const dt = new DataTransfer();
    document.querySelector(`[data-node="${note}"] .grip`).dispatchEvent(new DragEvent("dragstart", { dataTransfer: dt, bubbles: true }));
    const target = document.querySelector(`[data-node="${board}"]`);
    target.dispatchEvent(new DragEvent("dragover", { dataTransfer: dt, bubbles: true, cancelable: true }));
    target.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, ship, staging.id);
  await page.waitForFunction((n, b) => cv.data.notes.find((x) => x.id === n)?.board === b, {}, ship, staging.id);

  // drag a board by its header: the new place is saved
  step = 'drag a board by its header: the new place is saved';
  const pb = await (await page.$(`[data-node="${deploy.id}"] .bd-head .port`)).boundingBox();
  const before = (await get()).boards.find((b) => b.id === deploy.id);
  const gx = pb.x - 24, gy = pb.y + pb.height / 2;                  // empty header space, left of the ⇢ button
  await page.mouse.move(gx, gy);
  await page.mouse.down(); await page.mouse.move(gx + 100, gy + 80, { steps: 6 }); await page.mouse.up();
  await page.waitForFunction((id, x) => fetch("/api/canvas").then((r) => r.json()).then((d) => d.boards.find((b) => b.id === id).x !== x), {}, deploy.id, before.x);

  // delete a board: its notes and links go with it
  step = 'delete a board: its notes and links go with it';
  page.once("dialog", (d) => d.accept());
  await page.click(`[data-node="${staging.id}"] .bd-del`);
  await page.waitForFunction(() => cv.data.boards.length === 1);
  s = await get();
  assert.deepStrictEqual([s.notes.length, s.edges.length], [0, 0]);

  // the meeting recorder is one click away, and back
  step = 'the meeting recorder is one click away, and back';
  await page.click('.views [data-view="meeting"]');
  assert.ok(await page.$eval("main", (m) => getComputedStyle(m).display !== "none"), "meeting view shows");
  await page.click('.views [data-view="canvas"]');

  await browser.close();
  assert.deepStrictEqual(errors, [], "no page errors");
  console.log("PASS: canvas boards, notes, links, selection, moves, deletes");
})().catch((e) => { console.error(`FAIL at "${step}":`, e.message); process.exit(1); });
