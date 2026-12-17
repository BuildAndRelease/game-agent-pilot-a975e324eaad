export interface H5PublicAuth {
  provider: string;
  sdk_version: string;
  env: "test" | "prod";
  app_id: string;
  app_key: string;
  app_public_key: string;
  channel_group_id: string;
  channel_id: string;
  pkg_name: string;
  token_type: string;
  game_version: string;
  build_number: string;
  use_union_id: boolean;
  heart_beat_interval: number;
  heart_beat_duration: number;
}


export interface GameActivitySummary {
  activity_id: string;
  name: string;
  activity_type: "leaderboard" | "daily_task";
  metric_key: string;
  starts_at: string;
  ends_at: string;
}

export interface GameContext {
  game_id: string;
  release_id: string;
  title: string;
  ruleset_version: string;
  schema_version: number;
  server_time: string;
  release_compatible: boolean;
  public_rules: Record<string, unknown>;
  capabilities: string[];
  active_activities: GameActivitySummary[];
  auth?: H5PublicAuth;
}

export interface GameSession {
  session_id: string;
  expires_at: string;
  user_public: { display_name?: string };
  game_id: string;
  activities: GameActivitySummary[];
}

export interface SaveMeta {
  game_id: string;
  activity_id?: string;
  user_id: string;
  save_slot: "default";
  ruleset_version: string;
  schema_version: number;
  release_id: string;
  revision: number;
  updated_at: string;
}

export interface GameSaveData {
  state: {
    completed_runs: number;
    total_stars: number;
  };
  leaderboard: {
    eligible: boolean;
    value: number;
    secondary_value: number;
    achieved_at: string;
  };
  stats: {
    finished_run_count: number;
    finished_duration_ms: number;
  };
  last_run: {
    completed: boolean;
    value: number;
    secondary_value: number;
    achieved_at: string;
  };
  daily: {
    period_date: string;
    participated: boolean;
    completed_runs: number;
    play_seconds: number;
    primary_progress: number;
  };
}

export interface SaveRecord {
  meta: SaveMeta;
  data: GameSaveData;
}

export interface SaveRead {
  exists: boolean;
  revision: number;
  record: SaveRecord | null;
}

export interface SaveRequest {
  save_slot: "default";
  ruleset_version: string;
  schema_version: number;
  release_id: string;
  expected_revision: number;
  request_id: string;
  data: GameSaveData;
}

export interface LeaderboardView {
  activity_id: string;
  view: "final";
  state: string;
  snapshot_id: string | null;
  rows: Array<{
    rank: number;
    tie_group: number;
    user_public: Record<string, unknown>;
    metrics: Record<string, unknown>;
  }>;
}

export interface PlayerRewardRule {
  rule_id: string;
  activity_id: string;
  criterion_type: "rank" | "daily_task";
  period_type: "daily" | "final";
  label?: string;
  description?: string;
  secondary_label?: string;
  resource_id: string;
  resource_name: string;
  resource_kind: "physical" | "cdk" | "points";
  quantity_per_award: number;
  primary_field?: string;
  primary_order?: "asc" | "desc";
  secondary_field?: string;
  secondary_order?: "asc" | "desc";
  rank_from?: number;
  rank_to?: number;
  task_field?: string;
  task_operator?: string;
  task_value?: unknown;
}

export interface PlayerAward {
  award_id: string;
  activity_id: string;
  resource_id: string;
  resource_name: string;
  resource_kind: "physical" | "cdk" | "points";
  quantity: number;
  status: "granted";
  address_state: "none" | "awaiting_address" | "submitted";
  granted_at: string;
}

export interface RewardCenter {
  awards: PlayerAward[];
  rules: PlayerRewardRule[];
  point_balances: Array<{
    resource_id: string;
    name: string;
    balance: number;
  }>;
}

export interface RewardRanking {
  rule_id: string;
  period_key: string;
  items: Array<{
    user_id: string;
    display_name: string;
    rank: number;
    tie_group: number;
    metrics: Record<string, unknown>;
  }>;
  me: {
    user_id: string;
    display_name: string;
    rank: number;
    tie_group: number;
    metrics: Record<string, unknown>;
  } | null;
}

export interface RewardContact {
  recipient_name: string;
  phone: string;
  province: string;
  city: string;
  district: string;
  address_detail: string;
}
