import fs from "node:fs";
import path from "node:path";
import puppeteer from "puppeteer-core";

const gameURL = process.env.GAME_URL;
const testPhone = process.env.TEST_PHONE;
if (!gameURL || !testPhone) {
  throw new Error("GAME_URL and TEST_PHONE are required");
}

const evidencePath =
  process.env.EVIDENCE_JSON || path.resolve("test-results/step5-e2e.json");
const screenshotPath =
  process.env.SCREENSHOT || path.resolve("test-results/step5-game.png");
const checks = [];
const pageErrors = [];
const failedRequests = [];
let saveWrites = 0;
let verificationCode = "";
let providerStorageKey = "";
let failNextSave = false;
let expectedSaveAbort = false;

const check = (name, ok, detail = undefined) => {
  if (!ok) throw new Error(detail ? `${name}: ${detail}` : name);
  checks.push(name);
  console.log("PASS", name);
};

const text = (page) => page.evaluate(() => document.body.innerText);
const waitText = (page, value) =>
  page.waitForFunction(
    (expected) => document.body.innerText.includes(expected),
    {},
    value,
  );

function e2eURL() {
  const url = new URL(gameURL);
  url.searchParams.set("e2e", "1");
  return url.toString();
}

async function waitEntry(page) {
  await page.waitForSelector("#entry-view:not([hidden])", { timeout: 30000 });
  await waitText(page, "游客游玩");
  await waitText(page, "登录参与");
}

const geometry = (page) =>
  page.evaluate(() => window.__defenseTest?.geometry?.() ?? null);

async function clickCanvas(page, point) {
  const canvas = await page.waitForSelector("#game canvas", { visible: true });
  const box = await canvas.boundingBox();
  if (!box) throw new Error("game canvas has no bounding box");
  await page.mouse.click(box.x + point.x, box.y + point.y);
}

async function startRun(page) {
  await page.waitForFunction(
    () => {
      const button = document.querySelector("#start-game");
      return (
        button instanceof HTMLButtonElement &&
        !button.disabled &&
        !button.hidden
      );
    },
    { timeout: 30000 },
  );
  await page.click("#start-game");
  await page.waitForFunction(
    () => (window.__defenseTest?.geometry?.()?.spots?.length ?? 0) > 0,
    { timeout: 15000 },
  );
}

async function buildOnSpot(page, spotIndex, towerType) {
  const initial = await geometry(page);
  const spot = initial.spots.find((item) => item.index === spotIndex);
  if (!spot) throw new Error(`spot ${spotIndex} not found`);
  await clickCanvas(page, spot);
  await page.waitForFunction(
    () => window.__defenseTest.geometry().panel !== null,
    { timeout: 5000 },
  );
  const withPanel = await geometry(page);
  const button = withPanel.buttons.find(
    (item) => item.action?.kind === "build" && item.action.type === towerType,
  );
  if (!button) throw new Error(`build button ${towerType} not found`);
  await clickCanvas(page, button);
  await page.waitForFunction(
    () =>
      window.__defenseTest
        .geometry()
        .buttons.some((item) => item.action?.kind === "upgrade"),
    { timeout: 5000 },
  );
}

async function panelAction(page, kind) {
  const current = await geometry(page);
  const button = current.buttons.find((item) => item.action?.kind === kind);
  if (!button) throw new Error(`panel action ${kind} not found`);
  await clickCanvas(page, button);
}

async function finishRun(page, won) {
  await page.evaluate((result) => window.__defenseTest.finish(result), won);
  await page.waitForSelector("#result-panel:not([hidden])", { timeout: 10000 });
}

/** Guest run: build, upgrade, sell, start a wave, toggle speed/pause, then finish. */
async function guestRun(page) {
  await startRun(page);
  await buildOnSpot(page, 0, "archer");
  await page.waitForFunction(
    () => document.querySelector("#hud-gold")?.textContent?.trim() === "160",
    { timeout: 5000 },
  );
  check("building an archer costs 60 gold", true);
  await panelAction(page, "upgrade");
  await page.waitForFunction(
    () => document.querySelector("#hud-gold")?.textContent?.trim() === "90",
    { timeout: 5000 },
  );
  check("upgrading to level 2 costs 70 gold", true);
  await panelAction(page, "sell");
  await page.waitForFunction(
    () => document.querySelector("#hud-gold")?.textContent?.trim() === "181",
    { timeout: 5000 },
  );
  check("selling refunds 70% of invested gold", true);

  await buildOnSpot(page, 5, "frost");
  await page.waitForFunction(
    () => document.querySelector("#hud-gold")?.textContent?.trim() === "101",
    { timeout: 5000 },
  );

  // Four tower cards (archer / cannon / frost / poison) must all be tappable.
  const beforePoison = await geometry(page);
  const spot9 = beforePoison.spots.find((item) => item.index === 9);
  if (!spot9) throw new Error("spot 9 not found");
  await clickCanvas(page, spot9);
  await page.waitForFunction(
    () => window.__defenseTest.geometry().buttons.filter((b) => b.action?.kind === "build").length === 4,
    { timeout: 5000 },
  );
  const fourCards = await geometry(page);
  const buildTypes = fourCards.buttons
    .filter((item) => item.action?.kind === "build")
    .map((item) => item.action.type);
  check(
    "empty spot shows all four tower cards",
    ["archer", "cannon", "frost", "poison"].every((type) => buildTypes.includes(type)),
    buildTypes.join(","),
  );
  const poisonCard = fourCards.buttons.find(
    (item) => item.action?.kind === "build" && item.action.type === "poison",
  );
  const cardRect = fourCards.panel;
  check(
    "poison card fits inside the build panel",
    Boolean(poisonCard && cardRect) &&
      poisonCard.x - 20 >= cardRect.x - 1 &&
      poisonCard.x + 20 <= cardRect.x + cardRect.w + 1 &&
      poisonCard.y - 16 >= cardRect.y - 1 &&
      poisonCard.y + 16 <= cardRect.y + cardRect.h + 1,
  );
  await clickCanvas(page, poisonCard);
  await page.waitForFunction(
    () => document.querySelector("#hud-gold")?.textContent?.trim() === "31",
    { timeout: 5000 },
  );
  check("building a poison tower costs 70 gold", true);
  await page.waitForFunction(
    () => window.__defenseTest
      .geometry()
      .buttons.some((item) => item.action?.kind === "upgrade" && item.disabled),
    { timeout: 5000 },
  );
  check("poison upgrade button is disabled when gold is short", true);
  await panelAction(page, "sell");
  await page.waitForFunction(
    () => document.querySelector("#hud-gold")?.textContent?.trim() === "80",
    { timeout: 5000 },
  );
  check("selling a level-1 poison tower refunds 49 gold (70%)", true);

  await page.waitForSelector("#hud-next-wave:not([hidden])", { timeout: 5000 });
  await page.click("#hud-next-wave");
  await page.waitForFunction(
    () => document.querySelector("#hud-wave")?.textContent?.trim() === "1 / 12",
    { timeout: 5000 },
  );
  check("manual wave start begins wave 1", true);

  await page.click("#hud-speed");
  await page.waitForFunction(
    () => document.querySelector("#hud-speed")?.textContent?.trim() === "2x",
    { timeout: 5000 },
  );
  await page.click("#hud-pause");
  await page.waitForFunction(
    () => document.querySelector("#hud-pause")?.textContent?.trim() === "继续",
    { timeout: 5000 },
  );
  await page.click("#hud-pause");
  await page.waitForFunction(
    () => document.querySelector("#hud-pause")?.textContent?.trim() === "暂停",
    { timeout: 5000 },
  );
  check("speed and pause controls toggle", true);
  await finishRun(page, false);
}

const browser = await puppeteer.launch({
  executablePath:
    process.env.CHROME_PATH ||
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  headless: true,
  acceptInsecureCerts: false,
});

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
  await page.setRequestInterception(true);
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("request", (request) => {
    if (request.method() === "PUT" && request.url().endsWith("/save")) {
      saveWrites += 1;
      if (failNextSave) {
        failNextSave = false;
        expectedSaveAbort = true;
        void request.abort("failed");
        return;
      }
    }
    void request.continue();
  });
  page.on("requestfailed", (request) => {
    if (expectedSaveAbort && request.url().endsWith("/save")) {
      expectedSaveAbort = false;
      return;
    }
    if (request.url().startsWith(new URL(gameURL).origin)) {
      failedRequests.push({
        url: request.url(),
        reason: request.failure()?.errorText,
      });
    }
  });
  page.on("response", async (response) => {
    if (!response.url().includes("/messageSend/verifyCode")) return;
    try {
      const payload = await response.json();
      const code = payload?.result?.data;
      if (code !== undefined && code !== null) verificationCode = String(code);
    } catch {
      // A non-JSON response is handled by the visible login failure state.
    }
  });

  await page.goto(e2eURL(), { waitUntil: "networkidle0", timeout: 60000 });
  await waitEntry(page);
  check("first business screen is guest/login choice", true);
  await page.waitForFunction(
    () => {
      const icon = document.querySelector("#entry-icon");
      return icon instanceof HTMLImageElement && icon.complete && icon.naturalWidth > 0;
    },
    { timeout: 15000 },
  );
  check("entry shows the game icon (bitmap or vector fallback)", true);

  await page.click("#guest-button");
  await waitText(page, "游客进度不保存、不参与排行榜");
  await page.waitForFunction(
    () => Boolean(document.querySelector("#game canvas")),
    { timeout: 30000 },
  );
  const fullscreen = await page.evaluate(() => {
    const view = document.querySelector("#game-view");
    const canvas = document.querySelector("#game canvas");
    if (!(view instanceof HTMLElement) || !(canvas instanceof HTMLElement))
      return null;
    const viewRect = view.getBoundingClientRect();
    const canvasRect = canvas.getBoundingClientRect();
    return {
      viewport: [innerWidth, innerHeight],
      view: [viewRect.x, viewRect.y, viewRect.width, viewRect.height],
      canvas: [canvasRect.x, canvasRect.y, canvasRect.width, canvasRect.height],
      bodyScreen: document.body.dataset.screen || "",
      overflow: getComputedStyle(document.body).overflow,
    };
  });
  check(
    "gameplay fills the browser viewport",
    Boolean(
      fullscreen &&
        fullscreen.bodyScreen === "game" &&
        fullscreen.overflow === "hidden" &&
        Math.abs(fullscreen.view[0]) <= 2 &&
        Math.abs(fullscreen.view[1]) <= 2 &&
        fullscreen.view[2] >= fullscreen.viewport[0] - 2 &&
        fullscreen.view[3] >= fullscreen.viewport[1] - 2 &&
        Math.abs(fullscreen.canvas[0]) <= 2 &&
        Math.abs(fullscreen.canvas[1]) <= 2 &&
        fullscreen.canvas[2] >= fullscreen.viewport[0] - 2 &&
        fullscreen.canvas[3] >= fullscreen.viewport[1] - 2,
    ),
    JSON.stringify(fullscreen),
  );

  await guestRun(page);
  const guestStatus = await page.$eval("#save-status", (node) => node.innerText);
  const guestNote = await page.$eval("#result-note", (node) => node.innerText);
  check(
    "guest settlement does not write a save and explains it",
    guestStatus.includes("不保存、不参与排行榜") &&
      guestNote.includes("不保存、不参与排行榜") &&
      saveWrites === 0,
    `writes=${saveWrites}`,
  );
  await page.waitForFunction(
    () => {
      const icon = document.querySelector("#result-icon");
      return icon instanceof HTMLImageElement && icon.complete && icon.naturalWidth > 0;
    },
    { timeout: 10000 },
  );
  check("settlement panel shows the game icon", true);

  await page.reload({ waitUntil: "networkidle0" });
  await waitEntry(page);
  check("guest progress is not restored after reload", true);

  await page.click("#login-button");
  await page.waitForFunction(
    () => {
      const input = document.querySelector("#phone");
      const send = document.querySelector("#send-code");
      return (
        input instanceof HTMLInputElement &&
        !input.disabled &&
        send instanceof HTMLButtonElement &&
        !send.disabled
      );
    },
    { timeout: 60000 },
  );
  await page.type("#phone", "123");
  await page.click("#send-code");
  await waitText(page, "请输入有效的 11 位手机号");
  check("invalid phone stays on login screen", true);
  await page.$eval("#phone", (input) => {
    input.value = "";
  });
  await page.type("#phone", testPhone);
  await page.click("#send-code");
  await page.waitForFunction(
    () => {
      const button = document.querySelector("#send-code");
      return (
        button instanceof HTMLButtonElement &&
        button.disabled &&
        button.innerText.includes("秒后重发")
      );
    },
    { timeout: 30000 },
  );
  const codeDeadline = Date.now() + 30000;
  while (!verificationCode && Date.now() < codeDeadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  check(
    "verification code is returned only to the test runtime",
    Boolean(verificationCode),
  );
  check("resend countdown is active", true);
  await page.type("#verify-code", verificationCode);
  await page.click("#login-submit");
  await page.waitForSelector("#game-view:not([hidden])", { timeout: 60000 });
  await page.waitForFunction(() =>
    Boolean(document.querySelector("#completed-runs")),
  );
  providerStorageKey = await page.evaluate(
    () =>
      Object.keys(localStorage).find((item) =>
        item.startsWith("ms-web_game-agent:ms-token:"),
      ) || "",
  );
  check(
    "provider token storage is scoped to environment and app",
    Boolean(providerStorageKey),
  );

  const beforeRuns = Number.parseInt(
    await page.$eval("#completed-runs", (node) => node.textContent || "0"),
    10,
  );
  const writesBeforeRun = saveWrites;
  await startRun(page);
  await buildOnSpot(page, 0, "archer");
  await page.waitForSelector("#hud-next-wave:not([hidden])", { timeout: 5000 });
  await page.click("#hud-next-wave");
  await finishRun(page, true);
  await page.waitForFunction(
    () => document.querySelector("#save-status")?.innerText.includes("已保存"),
    { timeout: 30000 },
  );
  const afterRuns = Number.parseInt(
    await page.$eval("#completed-runs", (node) => node.textContent || "0"),
    10,
  );
  const best = Number.parseInt(
    await page.$eval("#best-score", (node) => node.textContent || "0"),
    10,
  );
  check(
    "formal run saves one revision with the best score",
    saveWrites === writesBeforeRun + 1 &&
      afterRuns === beforeRuns + 1 &&
      best >= 1200,
    `writes=${saveWrites} before=${beforeRuns} after=${afterRuns} best=${best}`,
  );
  check(
    "settlement panel reports the win",
    (await page.$eval("#result-title", (node) => node.innerText)).includes(
      "防守胜利",
    ),
  );

  const runsBeforeNetworkFailure = afterRuns;
  failNextSave = true;
  await page.waitForFunction(
    () => {
      const button = document.querySelector("#result-restart");
      return button instanceof HTMLButtonElement && !button.disabled;
    },
    { timeout: 10000 },
  );
  await page.click("#result-restart");
  await page.waitForFunction(
    () => {
      const test = window.__defenseTest;
      return Boolean(test) && test.geometry()?.spots?.length > 0;
    },
    { timeout: 15000 },
  );
  await finishRun(page, true);
  await waitText(page, "网络连接失败");
  await page.waitForSelector("#retry-save:not([hidden])", { timeout: 10000 });
  await page.click("#retry-save");
  await page.waitForFunction(
    () => document.querySelector("#save-status")?.innerText.includes("已保存"),
    { timeout: 30000 },
  );
  const runsAfterRetry = Number.parseInt(
    await page.$eval("#completed-runs", (node) => node.textContent || "0"),
    10,
  );
  check(
    "network failure keeps a retryable formal save",
    runsAfterRetry === runsBeforeNetworkFailure + 1,
    `before=${runsBeforeNetworkFailure} after=${runsAfterRetry}`,
  );

  await page.screenshot({ path: screenshotPath, fullPage: true });
  check(
    "mobile game layout does not overflow",
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  );

  await page.reload({ waitUntil: "networkidle0" });
  await waitEntry(page);
  await page.click("#login-button");
  await page.waitForSelector("#game-view:not([hidden])", { timeout: 60000 });
  await waitText(page, "已恢复基础存档");
  const restoredRuns = Number.parseInt(
    await page.$eval("#completed-runs", (node) => node.textContent || "0"),
    10,
  );
  check(
    "same account restores saved progress",
    restoredRuns === runsAfterRetry,
  );

  await page.click("#leave-game");
  await waitEntry(page);
  await page.evaluate((key) => {
    localStorage.setItem(key, "bearer invalid-provider-token");
  }, providerStorageKey);
  await page.click("#login-button");
  await waitText(page, "登录已过期");
  await page.waitForFunction(
    () => {
      const input = document.querySelector("#phone");
      return input instanceof HTMLInputElement && !input.disabled;
    },
    { timeout: 60000 },
  );
  check("logout and an invalid provider token return to login", true);

  const missingContextPage = await browser.newPage();
  const templateRoot = new URL("/game-template/", gameURL).toString();
  await missingContextPage.goto(templateRoot, { waitUntil: "networkidle0" });
  await missingContextPage.waitForSelector("#error-view:not([hidden])", {
    timeout: 30000,
  });
  check(
    "missing game locator is rejected without fallback",
    (await text(missingContextPage)).includes("无法定位游戏"),
  );

  const forgedPage = await browser.newPage();
  const forged = new URL(gameURL);
  forged.searchParams.set("activity_id", "0".repeat(32));
  forged.searchParams.set("game_id", "forged-game");
  await forgedPage.goto(forged.toString(), { waitUntil: "networkidle0" });
  await forgedPage.waitForSelector("#error-view:not([hidden])", {
    timeout: 30000,
  });
  check(
    "forged game locator does not fall back to another game",
    !(await text(forgedPage)).includes("游客游玩"),
  );

  check(
    "no browser exceptions",
    pageErrors.length === 0,
    pageErrors.join(" | "),
  );
  check(
    "no unexpected same-origin request failures",
    failedRequests.length === 0,
    JSON.stringify(failedRequests),
  );

  const evidence = {
    checked_at: new Date().toISOString(),
    result: "passed",
    game_url: gameURL,
    checks,
    count: checks.length,
    browser: await browser.version(),
    save_writes: saveWrites,
    restored_completed_runs: restoredRuns,
    page_errors: pageErrors,
    failed_requests: failedRequests,
    screenshot: path.basename(screenshotPath),
    secrets_emitted: false,
  };
  fs.mkdirSync(path.dirname(evidencePath), { recursive: true });
  fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + "\n");
  console.log(JSON.stringify({ result: "passed", checks: checks.length }));
} finally {
  await browser.close();
}
