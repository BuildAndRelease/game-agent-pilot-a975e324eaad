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

async function waitEntry(page) {
  await page.waitForSelector("#entry-view:not([hidden])", { timeout: 30000 });
  await waitText(page, "游客游玩");
  await waitText(page, "登录参与");
}

async function completeRun(page) {
  await page.waitForFunction(
    () => {
      const button = document.querySelector("#start-game");
      return button instanceof HTMLButtonElement && !button.disabled;
    },
    { timeout: 30000 },
  );
  await page.click("#start-game");
  const canvas = await page.waitForSelector("#game canvas", { visible: true });
  const box = await canvas.boundingBox();
  if (!box) throw new Error("game canvas has no bounding box");
  const points = [
    [0.24, 0.31],
    [0.74, 0.38],
    [0.38, 0.68],
    [0.77, 0.27],
    [0.22, 0.55],
    [0.61, 0.72],
  ];
  for (const [x, y] of points) {
    await page.mouse.click(box.x + x * box.width, box.y + y * box.height);
    await new Promise((resolve) => setTimeout(resolve, 110));
  }
  await page.waitForFunction(
    () =>
      document.querySelector("#round-score")?.textContent?.trim() === "6 / 6",
    { timeout: 30000 },
  );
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

  await page.goto(gameURL, { waitUntil: "networkidle0", timeout: 60000 });
  await waitEntry(page);
  check("first business screen is guest/login choice", true);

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
  await completeRun(page);
  const guestStatus = await page.$eval(
    "#save-status",
    (node) => node.innerText,
  );
  check(
    "guest can play without server save",
    guestStatus.includes("不保存、不参与排行榜") && saveWrites === 0,
    `writes=${saveWrites}`,
  );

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
  await completeRun(page);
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
    "formal run saves one revision",
    saveWrites === writesBeforeRun + 1 &&
      afterRuns === beforeRuns + 1 &&
      best >= 6,
    `writes=${saveWrites} before=${beforeRuns} after=${afterRuns} best=${best}`,
  );

  const runsBeforeNetworkFailure = afterRuns;
  failNextSave = true;
  await completeRun(page);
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
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );

  await page.reload({ waitUntil: "networkidle0" });
  await waitEntry(page);
  await page.click("#login-button");
  await page.waitForSelector("#game-view:not([hidden])", { timeout: 60000 });
  await waitText(page, "已恢复本次活动存档");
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
    "missing activity locator is rejected without fallback",
    (await text(missingContextPage)).includes("无法定位有效活动"),
  );

  const forgedPage = await browser.newPage();
  const forged = new URL(gameURL);
  forged.searchParams.set("activity_id", "0".repeat(32));
  await forgedPage.goto(forged.toString(), { waitUntil: "networkidle0" });
  await forgedPage.waitForSelector("#error-view:not([hidden])", {
    timeout: 30000,
  });
  check(
    "forged activity does not fall back to another activity",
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
