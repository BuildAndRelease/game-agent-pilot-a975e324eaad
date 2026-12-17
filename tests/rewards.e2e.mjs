import fs from "node:fs";
import path from "node:path";
import puppeteer from "puppeteer-core";

const gameURL = process.env.GAME_URL;
const testPhone = process.env.TEST_PHONE;
if (!gameURL || !testPhone)
  throw new Error("GAME_URL and TEST_PHONE are required");
const evidencePath =
  process.env.EVIDENCE_JSON ||
  path.resolve("test-results/step10-reward-center.json");
const screenshotPath =
  process.env.SCREENSHOT ||
  path.resolve("test-results/step10-reward-center.png");
const checks = [];
const pageErrors = [];
const failedRequests = [];
let verificationCode = "";
const check = (name, ok, detail = "") => {
  if (!ok) throw new Error(detail ? `${name}: ${detail}` : name);
  checks.push(name);
  console.log("PASS", name);
};
const browser = await puppeteer.launch({
  executablePath:
    process.env.CHROME_PATH ||
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  headless: true,
});
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("requestfailed", (request) => {
    if (request.url().startsWith(new URL(gameURL).origin))
      failedRequests.push(request.url());
  });
  page.on("response", async (response) => {
    if (!response.url().includes("/messageSend/verifyCode")) return;
    try {
      const data = await response.json();
      const code = data?.result?.data;
      if (code !== undefined && code !== null) verificationCode = String(code);
    } catch {}
  });
  await page.goto(gameURL, { waitUntil: "networkidle0", timeout: 60000 });
  await page.waitForSelector("#entry-view:not([hidden])", { timeout: 30000 });
  await page.click("#login-button");
  await page.waitForFunction(() => {
    const input = document.querySelector("#phone");
    const send = document.querySelector("#send-code");
    return (
      input instanceof HTMLInputElement &&
      !input.disabled &&
      send instanceof HTMLButtonElement &&
      !send.disabled
    );
  });
  await page.type("#phone", testPhone);
  await page.click("#send-code");
  const deadline = Date.now() + 30000;
  while (!verificationCode && Date.now() < deadline)
    await new Promise((resolve) => setTimeout(resolve, 100));
  if (!verificationCode) throw new Error("verification code unavailable");
  await page.type("#verify-code", verificationCode);
  await page.click("#login-submit");
  await page.waitForSelector("#game-view:not([hidden])", { timeout: 60000 });
  await page.click("#open-rewards");
  await page.waitForSelector("#reward-view:not([hidden])", { timeout: 30000 });
  check(
    "activity center exposes ranking entry",
    (await page.$$eval("[data-activity-tab]", (nodes) =>
      nodes.map((node) => node.textContent?.trim()),
    )).includes("总排行榜"),
  );
  await page.click('[data-activity-tab="me"]');
  await page.waitForSelector('[data-activity-panel="me"]:not([hidden])');
  check(
    "my activity result tab is visible",
    ((await page.$eval("#reward-me", (node) => node.textContent || "")) || "")
      .length > 0,
  );
  await page.click('[data-activity-tab="awards"]');
  await page.waitForSelector('[data-activity-panel="awards"]:not([hidden])');
  await page.waitForFunction(
    () =>
      document.querySelector("#reward-rules")?.textContent?.includes("奖励") &&
      document.querySelector("#reward-awards")?.textContent?.includes("CDK"),
    { timeout: 30000 },
  );
  const rules = await page.$eval(
    "#reward-rules",
    (node) => node.textContent || "",
  );
  const awards = await page.$eval(
    "#reward-awards",
    (node) => node.textContent || "",
  );
  const points = await page.$eval(
    "#reward-points",
    (node) => node.textContent || "",
  );
  check(
    "reward rules visible",
    rules.includes("排行榜") || rules.includes("每日任务"),
  );
  check("points visible", points.includes("10"));
  check("CDK award visible", awards.includes("CDK"));
  check("physical award visible", awards.includes("实物"));
  check("address state visible", awards.includes("地址已提交"));
  const buttons = await page.$$("#reward-awards button");
  for (const button of buttons) {
    if (
      (await button.evaluate((node) => node.textContent)).includes("查看 CDK")
    ) {
      await button.click();
      break;
    }
  }
  await page.waitForSelector(".cdk-code", { timeout: 10000 });
  check("own CDK can be revealed", true);
  await page.click('[data-activity-tab="address"]');
  await page.waitForSelector('[data-activity-panel="address"]:not([hidden])');
  const addressText = await page.$eval(
    "#reward-address-panel",
    (node) => node.textContent || "",
  );
  check(
    "reward address tab is visible",
    addressText.includes("收货地址") && addressText.includes("实物"),
  );
  await page.screenshot({ path: screenshotPath, fullPage: true });
  check(
    "mobile reward layout does not overflow",
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  check("no page exceptions", pageErrors.length === 0, pageErrors.join(" | "));
  check(
    "no unexpected same-origin request failures",
    failedRequests.length === 0,
    failedRequests.join(" | "),
  );
  const evidence = {
    checked_at: new Date().toISOString(),
    result: "passed",
    game_url: gameURL,
    checks,
    count: checks.length,
    screenshot: path.basename(screenshotPath),
    page_errors: pageErrors,
    failed_requests: failedRequests,
    secrets_emitted: false,
  };
  fs.mkdirSync(path.dirname(evidencePath), { recursive: true });
  fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + "\n");
  console.log(JSON.stringify({ result: "passed", checks: checks.length }));
} finally {
  await browser.close();
}
