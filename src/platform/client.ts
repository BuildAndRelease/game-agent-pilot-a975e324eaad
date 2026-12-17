import type { GameLocator } from "./locator";
import type {
  GameContext,
  GameSession,
  LeaderboardView,
  RewardCenter,
  RewardContact,
  RewardRanking,
  SaveRead,
  SaveRecord,
  SaveRequest,
} from "./types";

interface APIEnvelope<T> {
  data: T;
  request_id: string;
}

interface APIErrorBody {
  error?: {
    code?: string;
    message?: string;
    retryable?: boolean;
    details?: Record<string, unknown>;
  };
  request_id?: string;
}

export class PlatformError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public retryable = false,
    public details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "PlatformError";
  }
}

export class PlatformClient {
  private csrfToken = "";

  constructor(private readonly locator: GameLocator) {}

  private get gamePath() {
    return `/api/v1/game/games/${encodeURIComponent(this.locator.gameID)}`;
  }

  private activityPath(activityID: string) {
    return `${this.gamePath}/activities/${encodeURIComponent(activityID)}`;
  }

  private async csrf(): Promise<string> {
    if (this.csrfToken) return this.csrfToken;
    const response = await this.request<{ csrf_token: string }>(
      "/api/v1/game/auth/csrf",
      "GET",
      undefined,
      false,
    );
    this.csrfToken = response.csrf_token;
    return this.csrfToken;
  }

  private async request<T>(
    path: string,
    method: "GET" | "POST" | "PUT" | "DELETE",
    body?: unknown,
    csrf = method !== "GET",
  ): Promise<T> {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (csrf) headers["X-CSRF-Token"] = await this.csrf();

    let response: Response;
    try {
      response = await fetch(path, {
        method,
        credentials: "same-origin",
        cache: "no-store",
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new PlatformError(
        0,
        "NETWORK_ERROR",
        "网络连接失败，请检查网络后重试",
        true,
      );
    }

    if (response.status === 204) return undefined as T;
    const payload = (await response.json().catch(() => ({}))) as
      APIEnvelope<T> | APIErrorBody;
    if (!response.ok) {
      const error = (payload as APIErrorBody).error;
      throw new PlatformError(
        response.status,
        error?.code ?? "REQUEST_FAILED",
        error?.message ?? "请求失败，请稍后重试",
        error?.retryable ?? response.status >= 500,
        error?.details ?? {},
      );
    }
    return (payload as APIEnvelope<T>).data;
  }

  getContext(): Promise<GameContext> {
    const query = new URLSearchParams();
    if (this.locator.releaseID) query.set("release_id", this.locator.releaseID);
    return this.request<GameContext>(
      this.gamePath + "/context" + (query.toString() ? `?${query.toString()}` : ""),
      "GET",
    );
  }

  exchangeSession(providerAccessToken: string): Promise<GameSession> {
    return this.request<GameSession>("/api/v1/game/sessions", "POST", {
      provider_access_token: providerAccessToken,
      game_id: this.locator.gameID,
      ...(this.locator.releaseID
        ? { release_id: this.locator.releaseID }
        : {}),
    });
  }

  loadSave(releaseID: string): Promise<SaveRead> {
    return this.request<SaveRead>(
      `${this.gamePath}/save?release_id=${encodeURIComponent(releaseID)}`,
      "GET",
    );
  }

  save(request: SaveRequest): Promise<SaveRecord> {
    return this.request<SaveRecord>(this.gamePath + "/save", "PUT", request);
  }

  rewards(activityID: string): Promise<RewardCenter> {
    return this.request<RewardCenter>(this.activityPath(activityID) + "/rewards", "GET");
  }

  rewardRanking(activityID: string, ruleID?: string, periodDate?: string): Promise<RewardRanking> {
    const query = new URLSearchParams();
    if (ruleID) query.set("rule_id", ruleID);
    if (periodDate) query.set("period_date", periodDate);
    return this.request<RewardRanking>(
      this.activityPath(activityID) +
        "/rankings" +
        (query.toString() ? `?${query.toString()}` : ""),
      "GET",
    );
  }

  cdk(activityID: string, awardID: string): Promise<{ award_id: string; codes: string[] }> {
    return this.request(
      this.activityPath(activityID) + "/rewards/" + encodeURIComponent(awardID) + "/cdk",
      "GET",
    );
  }

  loadProfileAddress(activityID: string): Promise<{
    exists: boolean;
    address: RewardContact | null;
  }> {
    return this.request(this.activityPath(activityID) + "/profile/address", "GET");
  }

  saveProfileAddress(
    activityID: string,
    address: RewardContact,
  ): Promise<{ saved: boolean; address: RewardContact }> {
    return this.request(this.activityPath(activityID) + "/profile/address", "PUT", address);
  }

  saveAwardAddress(
    activityID: string,
    awardID: string,
    address: RewardContact,
  ): Promise<{
    award_id: string;
    address_state: "submitted";
    version: number;
  }> {
    return this.request(
      this.activityPath(activityID) + "/rewards/" + encodeURIComponent(awardID) + "/address",
      "PUT",
      address,
    );
  }

  leaderboard(activityID: string): Promise<LeaderboardView> {
    return this.request<LeaderboardView>(
      this.activityPath(activityID) + "/leaderboard?view=live",
      "GET",
    );
  }

  async logout(): Promise<void> {
    await this.request<void>(
      "/api/v1/game/sessions/current?game_id=" +
        encodeURIComponent(this.locator.gameID),
      "DELETE",
    );
    this.csrfToken = "";
  }
}
