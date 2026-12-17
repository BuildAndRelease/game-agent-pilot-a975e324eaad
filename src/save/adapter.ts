import type { GameLocator } from "../platform/locator";
import { PlatformClient, PlatformError } from "../platform/client";
import type {
  GameContext,
  GameSaveData,
  SaveRecord,
  SaveRequest,
} from "../platform/types";
import {
  applyFinishedRun,
  createEmptyProgress,
  type FinishedRunInput,
} from "../game/domain/progress";

interface PendingSave {
  request: SaveRequest;
}

export class SaveAdapter {
  revision = 0;
  data: GameSaveData = createEmptyProgress();
  private pending: PendingSave | null = null;

  constructor(
    private readonly client: PlatformClient,
    private readonly locator: GameLocator,
    private readonly context: GameContext,
  ) {}

  async load(): Promise<{ exists: boolean; data: GameSaveData }> {
    const loaded = await this.client.loadSave(this.context.release_id);
    if (!loaded.exists || !loaded.record) {
      this.revision = 0;
      this.data = createEmptyProgress();
      return { exists: false, data: this.data };
    }
    this.revision = loaded.record.meta.revision;
    this.data = loaded.record.data;
    this.pending = null;
    return { exists: true, data: this.data };
  }

  async saveFinished(run: FinishedRunInput): Promise<SaveRecord> {
    if (this.pending) return this.retryPending();
    this.data = applyFinishedRun(this.data, run);
    this.pending = {
      request: {
        save_slot: "default",
        ruleset_version: this.context.ruleset_version,
        schema_version: this.context.schema_version,
        release_id: this.context.release_id,
        expected_revision: this.revision,
        request_id: crypto.randomUUID(),
        data: this.data,
      },
    };
    return this.retryPending();
  }

  async retryPending(): Promise<SaveRecord> {
    if (!this.pending) throw new Error("没有待重试的保存");
    const saved = await this.client.save(this.pending.request);
    this.revision = saved.meta.revision;
    this.data = saved.data;
    this.pending = null;
    return saved;
  }

  hasPendingSave(): boolean {
    return this.pending !== null;
  }

  getData(): GameSaveData {
    return this.data;
  }
}

export function userFacingSaveError(error: unknown): string {
  if (!(error instanceof PlatformError)) return "保存失败，请稍后重试";
  if (error.code === "SAVE_CONFLICT")
    return "存档已在其他页面更新，请重新进入活动读取最新进度。";
  if (error.code === "ACTIVITY_NOT_WRITABLE") return "活动已结束，本次成绩未保存。";
  if (error.code === "ACTIVITY_NOT_JOINED") return "请从活动入口重新登录后参与。";
  if (error.code === "SCHEMA_INVALID") return "本次成绩不符合活动规则，未保存。";
  if (error.code === "UNAUTHENTICATED" || error.code === "SESSION_EXPIRED")
    return "登录已失效，请重新登录后继续。";
  if (error.code === "IDEMPOTENCY_CONFLICT")
    return "保存请求发生冲突，请重新进入活动。";
  return error.message || "保存失败，请稍后重试";
}
