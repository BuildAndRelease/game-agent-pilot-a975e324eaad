import "./style.css";
import type { DefenseGame as DefenseGameInstance } from "./game/scenes/defense/DefenseGame";
import type { HudSnapshot } from "./game/scenes/defense/DefenseScene";
import type { RunResult } from "./game/defense/engine";
import { Sfx } from "./game/defense/sfx";
import {
  FALLBACK_ICON_DATA_URL,
  bindIconImage,
  resolveGameIcon,
} from "./game/defense/icon";
import {
  applyFinishedRun,
  createEmptyProgress,
  type FinishedRunInput,
} from "./game/domain/progress";
import { PlatformClient, PlatformError } from "./platform/client";
import { LoginSDK } from "./platform/ms-web-sdk";
import { GameAssets } from "./platform/game-assets";
import {
  isPreviewMode,
  readGameLocator,
  type GameLocator,
} from "./platform/locator";
import type {
  GameActivitySummary,
  GameContext,
  GameSaveData,
  GameSession,
  PlayerAward,
  RewardCenter,
  RewardContact,
  RewardRanking,
} from "./platform/types";
import { SaveAdapter, userFacingSaveError } from "./save/adapter";

type Screen = "boot" | "entry" | "login" | "game" | "reward" | "error";
type IdentityMode = "guest" | "formal";
type ActivityCenterTab = "ranking" | "me" | "awards" | "address";

function element<T extends HTMLElement>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`缺少页面元素 ${selector}`);
  return found;
}

const views: Record<Screen, HTMLElement> = {
  boot: element("#boot-view"),
  entry: element("#entry-view"),
  login: element("#login-view"),
  game: element("#game-view"),
  reward: element("#reward-view"),
  error: element("#error-view"),
};
const activityTitle = element<HTMLElement>("#activity-title");
const activityMeta = element<HTMLElement>("#activity-meta");
const environmentBadge = element<HTMLElement>("#environment-badge");
const guestButton = element<HTMLButtonElement>("#guest-button");
const loginButton = element<HTMLButtonElement>("#login-button");
const loginBack = element<HTMLButtonElement>("#login-back");
const loginForm = element<HTMLFormElement>("#login-form");
const phoneInput = element<HTMLInputElement>("#phone");
const codeInput = element<HTMLInputElement>("#verify-code");
const sendCodeButton = element<HTMLButtonElement>("#send-code");
const loginSubmit = element<HTMLButtonElement>("#login-submit");
const loginMessage = element<HTMLElement>("#login-message");
const identityBadge = element<HTMLElement>("#identity-badge");
const hudWave = element<HTMLOutputElement>("#hud-wave");
const hudLives = element<HTMLOutputElement>("#hud-lives");
const hudGold = element<HTMLOutputElement>("#hud-gold");
const hudNextWave = element<HTMLButtonElement>("#hud-next-wave");
const hudSpeed = element<HTMLButtonElement>("#hud-speed");
const hudPause = element<HTMLButtonElement>("#hud-pause");
const hudMute = element<HTMLButtonElement>("#hud-mute");
const bestScore = element<HTMLOutputElement>("#best-score");
const completedRuns = element<HTMLOutputElement>("#completed-runs");
const gameContainer = element<HTMLElement>("#game");
const gameTop = element<HTMLElement>("#game-top");
const gameFooter = element<HTMLElement>("#game-footer");
const gameStatus = element<HTMLElement>("#game-status");
const saveStatus = element<HTMLElement>("#save-status");
const startGameButton = element<HTMLButtonElement>("#start-game");
const retrySaveButton = element<HTMLButtonElement>("#retry-save");
const resultPanel = element<HTMLElement>("#result-panel");
const resultTitle = element<HTMLElement>("#result-title");
const resultSubtitle = element<HTMLElement>("#result-subtitle");
const resultBreakdown = element<HTMLElement>("#result-breakdown");
const resultScoreLine = element<HTMLElement>("#result-score-line");
const resultNote = element<HTMLElement>("#result-note");
const resultIcon = element<HTMLImageElement>("#result-icon");
const resultRestart = element<HTMLButtonElement>("#result-restart");
const leaveGameButton = element<HTMLButtonElement>("#leave-game");
const brandIcon = element<HTMLImageElement>("#brand-icon");
const bootIcon = element<HTMLImageElement>("#boot-icon");
const entryIcon = element<HTMLImageElement>("#entry-icon");
const gameIconTitle = element<HTMLImageElement>("#game-icon-title");
const favicon = element<HTMLLinkElement>("#game-favicon");
const openRewardsButton = element<HTMLButtonElement>("#open-rewards");
const rewardBackButton = element<HTMLButtonElement>("#reward-back");
const rewardMessage = element<HTMLElement>("#reward-message");
const activitySelector = element<HTMLSelectElement>("#activity-selector");
const rewardRulesContainer = element<HTMLElement>("#reward-rules");
const rewardRankingContainer = element<HTMLElement>("#reward-ranking");
const rewardMeContainer = element<HTMLElement>("#reward-me");
const rewardPointsContainer = element<HTMLElement>("#reward-points");
const rewardAwardsContainer = element<HTMLElement>("#reward-awards");
const rewardAddressList = element<HTMLElement>("#reward-address-list");
const rewardAddressForm = element<HTMLFormElement>("#reward-address-form");
const rewardAwardID = element<HTMLInputElement>("#reward-award-id");
const errorTitle = element<HTMLElement>("#error-title");
const errorMessage = element<HTMLElement>("#error-message");
const retryContextButton = element<HTMLButtonElement>("#retry-context");

let locator: GameLocator;
let client: PlatformClient;
let context: GameContext;
let loginSDK: LoginSDK | undefined;
let saveAdapter: SaveAdapter | undefined;
let activeGame: DefenseGameInstance | undefined;
let prepareToken = 0;
let lastHud: HudSnapshot | null = null;
let iconSrc = FALLBACK_ICON_DATA_URL;
const sfx = new Sfx();
let formalSession: GameSession | undefined;
let joinedActivities: GameActivitySummary[] = [];
let selectedActivityID = "";
let selectedAwardActivity = "";
let activeActivityTab: ActivityCenterTab = "ranking";
let identityMode: IdentityMode = "guest";
let currentData: GameSaveData = createEmptyProgress();
let countdownTimer: number | undefined;

interface DefenseTestHook {
  finish(won: boolean): void;
  geometry(): unknown;
}

declare global {
  interface Window {
    __defenseTest?: DefenseTestHook;
  }
}

function e2eHookEnabled(): boolean {
  return new URLSearchParams(window.location.search).get("e2e") === "1";
}

document.body.dataset.screen = "boot";

function setScreen(screen: Screen) {
  document.body.dataset.screen = screen;
  for (const [name, view] of Object.entries(views)) {
    view.hidden = name !== screen;
  }
}

function showError(title: string, message: string) {
  errorTitle.textContent = title;
  errorMessage.textContent = message;
  setScreen("error");
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function renderData(data: GameSaveData) {
  bestScore.value = String(data.leaderboard.value);
  completedRuns.value = `${data.state.completed_runs} 局`;
}

function setSaveStatus(message: string, isError = false) {
  saveStatus.textContent = message;
  saveStatus.classList.toggle("error", isError);
}

function setLoginMessage(message: string, success = false) {
  loginMessage.textContent = message;
  loginMessage.classList.toggle("success", success);
}

function setLoginBusy(busy: boolean) {
  loginSubmit.disabled = busy;
  phoneInput.disabled = busy;
  codeInput.disabled = busy;
  if (busy && countdownTimer === undefined) sendCodeButton.disabled = true;
  if (!busy && countdownTimer === undefined) sendCodeButton.disabled = false;
}

function startCodeCountdown(seconds: number) {
  if (countdownTimer !== undefined) window.clearInterval(countdownTimer);
  let remaining = seconds;
  const render = () => {
    sendCodeButton.textContent = `${remaining} 秒后重发`;
    sendCodeButton.disabled = true;
  };
  render();
  countdownTimer = window.setInterval(() => {
    remaining -= 1;
    if (remaining <= 0) {
      if (countdownTimer !== undefined) window.clearInterval(countdownTimer);
      countdownTimer = undefined;
      sendCodeButton.textContent = "重新获取";
      sendCodeButton.disabled = false;
      return;
    }
    render();
  }, 1000);
}

async function enterFormalGame(session: GameSession) {
  formalSession = session;
  joinedActivities = session.activities ?? [];
  identityMode = "formal";
  if (!saveAdapter) {
    saveAdapter = new SaveAdapter(client, locator, context);
  }
  const loaded = await saveAdapter.load();
  currentData = loaded.data;
  renderData(currentData);
  setScreen("game");
  identityBadge.textContent = session.user_public.display_name
    ? `已登录 · ${session.user_public.display_name}`
    : "已登录玩家";
  openRewardsButton.hidden = joinedActivities.length === 0;
  leaveGameButton.textContent = "退出登录";
  const activeCount = joinedActivities.filter((activity) => {
    const now = Date.now();
    return Date.parse(activity.starts_at) <= now && Date.parse(activity.ends_at) > now;
  }).length;
  const historyCount = joinedActivities.length - activeCount;
  setSaveStatus(
    loaded.exists
      ? `已恢复基础存档；同步 ${activeCount} 个进行中活动，可查看 ${historyCount} 个历史活动。`
      : joinedActivities.length
        ? `首次登录；已自动加入 ${activeCount} 个进行中活动，可查看 ${historyCount} 个历史活动。`
        : "首次登录；当前没有进行中的活动，进度保存到基础存档。",
  );
  void prepareGame();
}

async function exchangeExistingToken(sdk: LoginSDK): Promise<boolean> {
  const token = sdk.existingToken();
  if (!token) return false;
  setLoginMessage("正在恢复登录状态…", true);
  setLoginBusy(true);
  try {
    const session = await client.exchangeSession(token);
    await enterFormalGame(session);
    return true;
  } catch (error) {
    if (error instanceof PlatformError && error.status === 401) {
      setLoginMessage("登录已过期，请重新验证手机号。");
      return false;
    }
    setLoginMessage(
      error instanceof Error ? error.message : "登录状态恢复失败，请重试。",
    );
    return false;
  } finally {
    setLoginBusy(false);
  }
}

async function openLogin() {
  if (!context.auth) {
    setLoginMessage("当前游戏未配置可用的登录服务，请选择游客游玩。");
    setScreen("login");
    return;
  }
  setScreen("login");
  setLoginMessage("正在准备登录…", true);
  setLoginBusy(true);
  try {
    loginSDK = await LoginSDK.create(context.auth);
    setLoginMessage("");
    const restored = await exchangeExistingToken(loginSDK);
    if (!restored) phoneInput.focus();
  } catch (error) {
    setLoginMessage(
      error instanceof Error ? error.message : "登录服务初始化失败",
    );
  } finally {
    setLoginBusy(false);
  }
}

async function sendCode() {
  if (!loginSDK) {
    setLoginMessage("登录服务尚未就绪，请稍后重试。");
    return;
  }
  const phone = phoneInput.value.trim();
  if (!/^1\d{10}$/.test(phone)) {
    setLoginMessage("请输入有效的 11 位手机号。");
    phoneInput.focus();
    return;
  }
  sendCodeButton.disabled = true;
  sendCodeButton.textContent = "发送中…";
  setLoginMessage("");
  try {
    await loginSDK.sendCode(phone);
    setLoginMessage("验证码已发送，请查看短信。", true);
    startCodeCountdown(60);
    codeInput.focus();
  } catch (error) {
    sendCodeButton.disabled = false;
    sendCodeButton.textContent = "重新获取";
    setLoginMessage(error instanceof Error ? error.message : "验证码发送失败");
  }
}

async function submitLogin(event: SubmitEvent) {
  event.preventDefault();
  if (!loginSDK) {
    setLoginMessage("登录服务尚未就绪，请稍后重试。");
    return;
  }
  const phone = phoneInput.value.trim();
  const code = codeInput.value.trim();
  if (!/^1\d{10}$/.test(phone) || !code) {
    setLoginMessage("请输入手机号和短信验证码。");
    return;
  }
  setLoginMessage("正在验证并进入游戏…", true);
  setLoginBusy(true);
  try {
    const token = await loginSDK.login(phone, code);
    const session = await client.exchangeSession(token);
    await enterFormalGame(session);
  } catch (error) {
    setLoginMessage(
      error instanceof Error ? error.message : "登录失败，请重试",
    );
  } finally {
    setLoginBusy(false);
  }
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}分${String(seconds).padStart(2, "0")}秒`;
}

function setResultNote(message: string, tone: "info" | "error" | "guest" | "success" = "info") {
  resultNote.textContent = message;
  resultNote.classList.toggle("error", tone === "error");
  resultNote.classList.toggle("guest", tone === "guest");
  resultNote.classList.toggle("success", tone === "success");
}

function updateResultBest(best: number) {
  resultScoreLine.textContent = `历史最高分：${best}`;
}

function showResultPanel(result: RunResult) {
  resultTitle.textContent = result.won ? "防守胜利！" : "防线失守";
  resultTitle.classList.toggle("lost", !result.won);
  resultSubtitle.textContent = result.won
    ? `成功守住全部 12 波敌人 · 用时 ${formatDuration(result.durationMS)}`
    : `撑过 ${result.wavesCleared} / 12 波 · 用时 ${formatDuration(result.durationMS)}`;
  const rows: Array<[string, string]> = [
    ["通关波次分", `${result.score.waveScore}（${result.wavesCleared} 波 × 100）`],
    ["剩余生命分", `${result.score.lifeScore}（${result.lives} 生命 × 20）`],
    ["剩余金币分", `${result.score.goldScore}（${result.gold} 金币 × 2）`],
    ["本局总分", `${result.totalScore}`],
    ["消灭敌人", `${result.kills} 个`],
  ];
  resultBreakdown.replaceChildren();
  for (const [label, value] of rows) {
    const dt = document.createElement("dt");
    dt.textContent = label;
    const dd = document.createElement("dd");
    dd.textContent = value;
    resultBreakdown.append(dt, dd);
  }
  updateResultBest(currentData.leaderboard.value);
  bindIconImage(resultIcon, iconSrc);
  resultNote.classList.remove("error", "guest", "success");
  resultNote.textContent = "";
  retrySaveButton.hidden = true;
  retrySaveButton.disabled = false;
  resultRestart.disabled = false;
  resultPanel.hidden = false;
}

function renderHud(hud: HudSnapshot) {
  lastHud = hud;
  hudWave.value = `${hud.wave} / ${hud.totalWaves}`;
  hudLives.value = String(hud.lives);
  hudGold.value = String(hud.gold);
  hudLives.classList.toggle("danger", hud.lives <= 5);
  hudSpeed.textContent = `${hud.speed}x`;
  hudSpeed.setAttribute("aria-pressed", String(hud.speed === 2));
  hudSpeed.disabled = !hud.running || hud.finished;
  hudPause.textContent = hud.paused ? "继续" : "暂停";
  hudPause.setAttribute("aria-pressed", String(hud.paused));
  hudPause.disabled = !hud.running || hud.finished;
  if (hud.canStartWave) {
    const targetWave = hud.wave === 0 ? 1 : hud.wave;
    const countdown =
      hud.countdownSeconds !== null && hud.countdownSeconds > 0
        ? `（${hud.countdownSeconds} 秒后自动开始）`
        : "";
    hudNextWave.hidden = false;
    hudNextWave.textContent = `${hud.countdownSeconds !== null ? "立即开始" : "开始"}第 ${targetWave} 波${countdown}`;
  } else {
    hudNextWave.hidden = true;
  }
}

async function persistFormalRun(run: FinishedRunInput) {
  if (!saveAdapter || !formalSession) return;
  startGameButton.disabled = true;
  retrySaveButton.hidden = true;
  retrySaveButton.disabled = true;
  resultRestart.disabled = true;
  setSaveStatus("正在保存游戏成绩…");
  setResultNote("正在保存成绩…");
  try {
    const saved = await saveAdapter.saveFinished(run);
    currentData = saved.data;
    renderData(currentData);
    updateResultBest(saved.data.leaderboard.value);
    gameStatus.textContent = run.won
      ? "防守胜利！游戏成绩已保存。"
      : "本局已结算，游戏成绩已保存。";
    setSaveStatus(
      `已保存 · 最高分 ${saved.data.leaderboard.value} · 已完成 ${saved.data.state.completed_runs} 局`,
    );
    setResultNote(
      `成绩已保存 · 历史最高分 ${saved.data.leaderboard.value} · 已完成 ${saved.data.state.completed_runs} 局`,
      "success",
    );
    retrySaveButton.hidden = true;
  } catch (error) {
    currentData = saveAdapter.getData();
    renderData(currentData);
    updateResultBest(currentData.leaderboard.value);
    gameStatus.textContent = "本局已结算，但游戏成绩尚未保存。";
    setSaveStatus(userFacingSaveError(error), true);
    setResultNote(`${userFacingSaveError(error)} 可点击「重试保存」保留本局成绩。`, "error");
    retrySaveButton.hidden = !saveAdapter.hasPendingSave();
    if (error instanceof PlatformError && error.status === 401) {
      formalSession = undefined;
      leaveGameButton.textContent = "返回登录";
    }
  } finally {
    retrySaveButton.disabled = false;
    resultRestart.disabled = saveAdapter.hasPendingSave();
  }
}

async function retrySave() {
  if (!saveAdapter) return;
  retrySaveButton.disabled = true;
  resultRestart.disabled = true;
  setSaveStatus("正在重试保存…");
  setResultNote("正在重试保存…");
  try {
    const saved = await saveAdapter.retryPending();
    currentData = saved.data;
    renderData(currentData);
    updateResultBest(saved.data.leaderboard.value);
    retrySaveButton.hidden = true;
    startGameButton.disabled = false;
    resultRestart.disabled = false;
    gameStatus.textContent = "本局已结算，游戏成绩已保存。";
    setSaveStatus(
      `已保存 · 最高分 ${saved.data.leaderboard.value} · 已完成 ${saved.data.state.completed_runs} 局`,
    );
    setResultNote(
      `成绩已保存 · 历史最高分 ${saved.data.leaderboard.value} · 已完成 ${saved.data.state.completed_runs} 局`,
      "success",
    );
  } catch (error) {
    setSaveStatus(userFacingSaveError(error), true);
    setResultNote(`${userFacingSaveError(error)} 可点击「重试保存」保留本局成绩。`, "error");
  } finally {
    retrySaveButton.disabled = false;
    resultRestart.disabled = saveAdapter.hasPendingSave();
  }
}

function handleFinish(result: RunResult) {
  gameFooter.hidden = false;
  startGameButton.hidden = true;
  hudNextWave.hidden = true;
  hudPause.disabled = true;
  hudSpeed.disabled = true;
  showResultPanel(result);
  const run: FinishedRunInput = {
    score: result.totalScore,
    durationMS: result.durationMS,
    kills: result.kills,
    won: result.won,
  };
  if (identityMode === "guest") {
    currentData = applyFinishedRun(currentData, run);
    renderData(currentData);
    updateResultBest(currentData.leaderboard.value);
    gameStatus.textContent = result.won ? "防守胜利！" : "防线失守，再试一次吧。";
    setSaveStatus("游客成绩仅本次有效，不保存、不参与排行榜。");
    setResultNote("游客模式：本局成绩仅本次有效，不保存、不参与排行榜。", "guest");
    resultRestart.disabled = false;
    return;
  }
  void persistFormalRun(run);
}

function previousShanghaiDate(): string {
  const previous = new Date(Date.now() - 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(previous);
}

function rewardRuleText(rule: RewardCenter["rules"][number]): string {
  if (rule.criterion_type === "daily_task") {
    return `每日任务：${rule.label || "完成活动任务"}，奖励 ${rule.resource_name} × ${rule.quantity_per_award}`;
  }
  const scope = rule.period_type === "daily" ? "每日榜" : "活动最终榜";
  const range =
    rule.rank_from && rule.rank_to
      ? `第 ${rule.rank_from}${rule.rank_to === rule.rank_from ? "" : `–${rule.rank_to}`} 名`
      : "指定名次";
  const tieBreak = rule.secondary_field
    ? `；同分时按${rule.secondary_label || "辅助排序条件"}优先`
    : "";
  return `${scope} ${range}：${rule.description || `按${rule.label || "有效成绩"}排名`}${tieBreak}，奖励 ${rule.resource_name} × ${rule.quantity_per_award}`;
}

function metricText(metrics: Record<string, unknown>): string {
  const labels: Array<[string, string]> = [
    ["leaderboard.value", "最高分"],
    ["leaderboard.secondary_value", "通关用时（毫秒）"],
    ["leaderboard.achieved_at", "达成时间"],
  ];
  const parts = labels.flatMap(([path, label]) => {
    const value = metrics[path];
    return value === undefined ? [] : [`${label}：${String(value)}`];
  });
  if (parts.length) return parts.join(" · ");
  return Object.entries(metrics)
    .map(([key, value]) => `${key}：${String(value)}`)
    .join(" · ");
}

function emptyMessage(container: HTMLElement, text: string) {
  const empty = document.createElement("p");
  empty.className = "muted";
  empty.textContent = text;
  container.replaceChildren(empty);
}

function renderRewardRules(rules: RewardCenter["rules"]) {
  rewardRulesContainer.replaceChildren();
  if (!rules.length) {
    emptyMessage(rewardRulesContainer, "当前活动暂无奖励规则。");
    return;
  }
  for (const rule of rules) {
    const item = document.createElement("article");
    item.className = "reward-center-item";
    const title = document.createElement("strong");
    title.textContent = rule.resource_name;
    const body = document.createElement("p");
    body.textContent = rewardRuleText(rule);
    item.append(title, body);
    rewardRulesContainer.append(item);
  }
}

function renderTotalRanking(ranking: RewardRanking | null) {
  rewardRankingContainer.replaceChildren();
  if (!ranking || ranking.items.length === 0) {
    emptyMessage(rewardRankingContainer, "当前还没有可展示的活动成绩。");
    return;
  }
  const list = document.createElement("ol");
  list.className = "activity-ranking-list";
  for (const row of ranking.items) {
    const item = document.createElement("li");
    if (ranking.me?.user_id === row.user_id) item.classList.add("is-me");
    item.textContent = `第 ${row.rank} 名 · ${row.display_name} · ${metricText(row.metrics)}`;
    list.append(item);
  }
  rewardRankingContainer.append(list);
}

function renderMyRanking(ranking: RewardRanking | null) {
  rewardMeContainer.replaceChildren();
  if (!ranking?.me) {
    emptyMessage(
      rewardMeContainer,
      "你还没有活动有效成绩。完成一局游戏后，从活动开始后的成绩会进入这里。",
    );
    return;
  }
  const item = document.createElement("article");
  item.className = "reward-center-item activity-my-result";
  const title = document.createElement("strong");
  title.textContent = `我的排名：第 ${ranking.me.rank} 名`;
  const body = document.createElement("p");
  body.textContent = metricText(ranking.me.metrics);
  item.append(title, body);
  rewardMeContainer.append(item);
}

function renderRewardAwards(data: RewardCenter) {
  rewardPointsContainer.replaceChildren();
  for (const balance of data.point_balances) {
    const badge = document.createElement("span");
    badge.textContent = `${balance.name}：${balance.balance}`;
    rewardPointsContainer.append(badge);
  }
  rewardAwardsContainer.replaceChildren();
  if (!data.awards.length) {
    emptyMessage(
      rewardAwardsContainer,
      "暂无已授奖记录。运营人工确认后会显示在这里。",
    );
    return;
  }
  for (const award of data.awards) {
    const item = document.createElement("article");
    item.className = "reward-center-item";
    const title = document.createElement("strong");
    title.textContent = `${award.resource_name} × ${award.quantity}`;
    const body = document.createElement("p");
    body.textContent =
      award.resource_kind === "physical"
        ? `已授奖 · ${award.address_state === "submitted" ? "地址已提交" : "待填地址"}`
        : "已授奖";
    item.append(title, body);
    if (award.resource_kind === "cdk") {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "查看 CDK";
      button.addEventListener("click", async () => {
        button.disabled = true;
        try {
          const result = await client.cdk(award.activity_id, award.award_id);
          const code = document.createElement("code");
          code.className = "cdk-code";
          code.textContent = result.codes.join("  ");
          item.append(code);
          button.remove();
        } catch (error) {
          rewardMessage.textContent = userFacingSaveError(error);
          button.disabled = false;
        }
      });
      item.append(button);
    }
    rewardAwardsContainer.append(item);
  }
}

function renderAddressAwards(data: RewardCenter) {
  rewardAddressList.replaceChildren();
  const physical = data.awards.filter(
    (award) => award.resource_kind === "physical",
  );
  if (!physical.length) {
    emptyMessage(rewardAddressList, "暂无可填写的实物奖励地址。");
    return;
  }
  for (const award of physical) {
    const item = document.createElement("article");
    item.className = "reward-center-item";
    const title = document.createElement("strong");
    title.textContent = award.resource_name;
    const state = document.createElement("p");
    state.textContent =
      award.address_state === "submitted" ? "地址已提交" : "等待填写地址";
    item.append(title, state);
    const button = document.createElement("button");
    button.type = "button";
    button.textContent =
      award.address_state === "submitted" ? "修改地址" : "填写收货地址";
    button.addEventListener("click", () =>
      showRewardAddressForm(award.award_id, award.activity_id),
    );
    item.append(button);
    rewardAddressList.append(item);
  }
}

function setActivityCenterTab(tab: ActivityCenterTab) {
  activeActivityTab = tab;
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    "[data-activity-tab]",
  )) {
    button.setAttribute(
      "aria-selected",
      String(button.dataset.activityTab === tab),
    );
  }
  for (const panel of document.querySelectorAll<HTMLElement>(
    "[data-activity-panel]",
  )) {
    panel.hidden = panel.dataset.activityPanel !== tab;
  }
}

function showRewardAddressForm(awardID: string, activityID: string) {
  rewardAwardID.value = awardID;
  selectedAwardActivity = activityID;
  rewardAddressForm.hidden = false;
  setActivityCenterTab("address");
  rewardAddressForm.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function renderRewardCenter(data: RewardCenter, ranking: RewardRanking | null) {
  renderRewardRules(data.rules);
  renderRewardAwards(data);
  renderAddressAwards(data);
  renderTotalRanking(ranking);
  renderMyRanking(ranking);
}

function syncActivitySelector() {
  const previous = selectedActivityID;
  activitySelector.replaceChildren();
  for (const activity of joinedActivities) {
    const option = document.createElement("option");
    option.value = activity.activity_id;
    const ended = Date.parse(activity.ends_at) <= Date.now();
    option.textContent = ended ? `${activity.name}（已结束）` : activity.name;
    activitySelector.append(option);
  }
  selectedActivityID = joinedActivities.some(
    (activity) => activity.activity_id === previous,
  )
    ? previous
    : joinedActivities[0]?.activity_id || "";
  activitySelector.value = selectedActivityID;
  activitySelector.disabled = joinedActivities.length <= 1;
}

function fillAddressForm(address: RewardContact | null) {
  const fields = [
    "recipient_name",
    "phone",
    "province",
    "city",
    "district",
    "address_detail",
  ] as const;
  for (const key of fields) {
    const input = rewardAddressForm.elements.namedItem(key);
    if (input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement) {
      input.value = address?.[key] || "";
    }
  }
}

async function loadActivityCenter() {
  if (!formalSession || !selectedActivityID) return;
  rewardMessage.textContent = "正在读取活动信息…";
  rewardAddressForm.hidden = true;
  try {
    const [data, ranking, address] = await Promise.all([
      client.rewards(selectedActivityID),
      client.rewardRanking(selectedActivityID).catch(() => null),
      client.loadProfileAddress(selectedActivityID),
    ]);
    fillAddressForm(address.exists ? address.address : null);
    await renderRewardCenter(data, ranking);
    rewardMessage.textContent = "";
  } catch (error) {
    rewardMessage.textContent = userFacingSaveError(error);
  }
}

async function openRewardCenter(activityID?: string) {
  if (!formalSession || joinedActivities.length === 0) return;
  if (activityID) selectedActivityID = activityID;
  syncActivitySelector();
  setScreen("reward");
  setActivityCenterTab("ranking");
  await loadActivityCenter();
}

async function submitRewardAddress(event: SubmitEvent) {
  event.preventDefault();
  if (!formalSession || !rewardAwardID.value || !selectedAwardActivity) return;
  const form = new FormData(rewardAddressForm);
  const address: RewardContact = {
    recipient_name: String(form.get("recipient_name") || "").trim(),
    phone: String(form.get("phone") || "").trim(),
    province: String(form.get("province") || "").trim(),
    city: String(form.get("city") || "").trim(),
    district: String(form.get("district") || "").trim(),
    address_detail: String(form.get("address_detail") || "").trim(),
  };
  try {
    await client.saveAwardAddress(
      selectedAwardActivity,
      rewardAwardID.value,
      address,
    );
    rewardMessage.textContent = "收货地址已保存";
    rewardAddressForm.hidden = true;
    await loadActivityCenter();
    setActivityCenterTab(activeActivityTab);
  } catch (error) {
    rewardMessage.textContent = userFacingSaveError(error);
  }
}

function resetHudIdle() {
  lastHud = null;
  hudWave.value = "0 / 12";
  hudLives.value = "20";
  hudLives.classList.remove("danger");
  hudGold.value = "220";
  hudNextWave.hidden = true;
  hudSpeed.textContent = "1x";
  hudSpeed.disabled = true;
  hudPause.textContent = "暂停";
  hudPause.disabled = true;
}

async function prepareGame() {
  if (identityMode === "formal" && saveAdapter?.hasPendingSave()) return;
  const token = (prepareToken += 1);
  activeGame?.destroy();
  activeGame = undefined;
  resultPanel.hidden = true;
  resetHudIdle();
  startGameButton.disabled = true;
  startGameButton.hidden = false;
  startGameButton.textContent = "开始防守";
  gameFooter.hidden = false;
  gameStatus.textContent =
    "点击「开始防守」进入战斗：先用金币在路边点位建塔，再开始波次。";
  retrySaveButton.hidden = true;
  resultRestart.disabled = false;
  const { DefenseGame } = await import("./game/scenes/defense/DefenseGame");
  if (token !== prepareToken) return;
  activeGame = new DefenseGame(gameContainer, {
    onReady() {
      if (token !== prepareToken) return;
      startGameButton.disabled = false;
      activeGame?.refreshLayout();
    },
    onHud(hud) {
      if (token !== prepareToken) return;
      renderHud(hud);
    },
    onFinish(result) {
      if (token !== prepareToken) return;
      handleFinish(result);
    },
    getInsets() {
      const top = Math.ceil(gameTop.getBoundingClientRect().bottom);
      return { top, bottom: 0 };
    },
    playSfx(name) {
      sfx.play(name);
    },
  });
  if (e2eHookEnabled()) {
    const game = activeGame;
    window.__defenseTest = {
      finish(won: boolean) {
        game.debugFinish(won);
      },
      geometry() {
        return game.debugGeometry();
      },
    };
  }
}

function beginRound() {
  if (!activeGame) return;
  sfx.unlock();
  startGameButton.disabled = true;
  startGameButton.hidden = true;
  gameFooter.hidden = true;
  resultPanel.hidden = true;
  gameStatus.textContent =
    "点击发光的推荐点位建塔，准备好后点击顶部「开始第 1 波」。";
  activeGame.begin();
}

function beginGuestGame() {
  identityMode = "guest";
  formalSession = undefined;
  joinedActivities = [];
  selectedActivityID = "";
  selectedAwardActivity = "";
  saveAdapter = undefined;
  currentData = createEmptyProgress();
  renderData(currentData);
  identityBadge.textContent = "游客";
  openRewardsButton.hidden = true;
  leaveGameButton.textContent = "返回选择";
  setSaveStatus("游客进度不保存、不参与排行榜。");
  setScreen("game");
  void prepareGame();
}

async function leaveGame() {
  leaveGameButton.disabled = true;
  try {
    if (formalSession) await client.logout();
  } catch {
    // A revoked/expired session still ends the local game entry path.
  }
  loginSDK?.logout();
  window.location.reload();
}

function applyGameIcon(src: string) {
  iconSrc = src;
  for (const image of [brandIcon, bootIcon, entryIcon, gameIconTitle, resultIcon]) {
    bindIconImage(image, src);
  }
  entryIcon.hidden = false;
  favicon.setAttribute("href", src);
}

async function initGameIcon() {
  applyGameIcon(FALLBACK_ICON_DATA_URL);
  const resolved = await resolveGameIcon();
  applyGameIcon(resolved.src);
}

async function boot() {
  setScreen("boot");
  applyGameIcon(FALLBACK_ICON_DATA_URL);
  void GameAssets.load()
    .then(() => initGameIcon())
    .catch(() => applyGameIcon(FALLBACK_ICON_DATA_URL));
  if (isPreviewMode(window.location)) {
    activityMeta.textContent = "预览模式 · 游客进度仅保存在本机，不参与排行榜。";
    environmentBadge.textContent = "平台预览";
    environmentBadge.hidden = false;
    loginButton.disabled = true;
    setScreen("entry");
    return;
  }
  try {
    locator = readGameLocator(window.location);
    client = new PlatformClient(locator);
    context = await client.getContext();
    if (context.game_id !== locator.gameID) {
      throw new Error("游戏上下文与页面定位信息不一致");
    }
    if (!context.release_compatible) {
      throw new Error("当前游戏代码版本与活动统计定义不兼容");
    }
    activityTitle.textContent = context.title;
    activityMeta.textContent = context.active_activities.length
      ? `当前 ${context.active_activities.length} 个活动进行中 · 登录后自动参与全部活动`
      : "当前没有进行中的活动 · 登录后保存基础进度";
    openRewardsButton.hidden = true;
    environmentBadge.textContent =
      context.auth?.env === "prod" ? "正式环境" : "测试环境";
    environmentBadge.hidden = false;
    if (!context.auth) loginButton.disabled = true;
    setScreen("entry");
  } catch (error) {
    showError(
      "游戏信息不可用",
      error instanceof Error ? error.message : "游戏信息读取失败，请重试",
    );
  }
}

guestButton.addEventListener("click", beginGuestGame);
loginButton.addEventListener("click", () => void openLogin());
loginBack.addEventListener("click", () => {
  setLoginMessage("");
  setScreen("entry");
});
sendCodeButton.addEventListener("click", () => void sendCode());
loginForm.addEventListener("submit", (event) => void submitLogin(event));
startGameButton.addEventListener("click", beginRound);
retrySaveButton.addEventListener("click", () => void retrySave());
hudNextWave.addEventListener("click", () => {
  sfx.unlock();
  activeGame?.startWave();
});
hudSpeed.addEventListener("click", () => {
  const next: 1 | 2 = lastHud?.speed === 2 ? 1 : 2;
  activeGame?.setSpeed(next);
});
hudPause.addEventListener("click", () => activeGame?.togglePause());
hudMute.addEventListener("click", () => {
  sfx.setMuted(!sfx.isMuted());
  hudMute.textContent = sfx.isMuted() ? "音效关" : "音效开";
  hudMute.setAttribute("aria-pressed", String(sfx.isMuted()));
  if (!sfx.isMuted()) {
    sfx.unlock();
    sfx.play("select");
  }
});
resultRestart.addEventListener("click", () => {
  if (resultRestart.disabled) return;
  void (async () => {
    await prepareGame();
    if (activeGame) beginRound();
  })();
});
leaveGameButton.addEventListener("click", () => void leaveGame());
openRewardsButton.addEventListener("click", () => void openRewardCenter());
activitySelector.addEventListener("change", () => {
  selectedActivityID = activitySelector.value;
  rewardAddressForm.hidden = true;
  setActivityCenterTab("ranking");
  void loadActivityCenter();
});
for (const button of document.querySelectorAll<HTMLButtonElement>(
  "[data-activity-tab]",
)) {
  button.addEventListener("click", () => {
    const tab = button.dataset.activityTab as ActivityCenterTab | undefined;
    if (tab) setActivityCenterTab(tab);
  });
}
rewardBackButton.addEventListener("click", () => setScreen("game"));
rewardAddressForm.addEventListener(
  "submit",
  (event) => void submitRewardAddress(event),
);
retryContextButton.addEventListener("click", () => window.location.reload());
window.addEventListener("pagehide", () => activeGame?.destroy(), {
  once: true,
});

void boot();
