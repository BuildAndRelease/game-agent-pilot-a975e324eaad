# Phaser game template

Versioned starter used when the platform creates a game repository. It contains the mandatory guest/login entry, `ms-web-sdk@0.4.29` adapter, activity context, JSON save adapter and a deterministic Phaser validation game. Games do not contain a platform server.

The activity URL must identify `game_id`, `activity_id` and `release_id` in the query string or in a `/games/<game_id>/activities/<activity_id>/` path plus `release_id`. The first business screen is always the guest/login choice. Guest progress stays in memory and never calls the save API.

## Standard activity signals

Every save includes a schema v3 `last_run` object: `completed`, `value`,
`secondary_value`, and `achieved_at`. `leaderboard` remains the player's
lifetime best for the permanent base save, while `last_run` records the result
of the most recently completed run even when it does not beat the lifetime
best. The platform uses post-participation completed runs to build each
activity score from zero; pre-activity lifetime scores never seed an activity
leaderboard.

Every save also includes a `daily` object using Asia/Shanghai: `period_date`, `participated`, `completed_runs`, `play_seconds`, and `primary_progress`. `game.manifest.json.reward_targets` declares the ranking reward period and daily task presets, and `contract/daily-task-cases.json` proves their conditions. `npm run contract:check` rejects missing fields, invalid task declarations, or fixture mismatches. Business users select a declared task preset rather than entering schema paths.

The top bar exposes an explicit **活动中心** after formal login. It contains
total ranking, my result, my rewards, and physical-award address tabs. Guest
and preview modes remain unable to view formal rankings or rewards.

## Gameplay viewport invariant

Entry, login and reward screens remain readable card layouts. Once the player enters `#game-view`, gameplay must own the entire browser viewport: `#game-view`, `#game`, and the Phaser canvas are `100vw × 100dvh` with no max-width card. HUD, progress and exit controls are safe-area overlays.

Phaser uses `Scale.RESIZE`; scenes must use `this.scale.width/height` and handle resize/orientation changes. The official release gate includes `game-fullscreen` and fails if the game view or canvas is smaller than the viewport by more than 2 px, if body scrolling is not locked, or if the gameplay screen is nested in the old card container.

```sh
npm ci
npm run typecheck
npm run test:unit
npm run build
```

The platform copies only regular, non-hidden files from this directory into the game repository during initialization. `schema/save.schema.json` and `rules/ruleset.json` are registered by the platform before an activity is created; the runtime uses the activity response rather than trusting URL-provided versions.

## GameAssets 与三层素材

平台在构建前生成 `public/assets/game-assets.json`（忽略提交）。游戏代码必须通过 `src/platform/game-assets.ts`：

```ts
import { GameAssets } from "./platform/game-assets";
await GameAssets.load();
const textureURL = GameAssets.url(assetVersionId);
const modelURL = GameAssets.url(assetVersionId, "model.glb");
```

不要硬编码 `assets/imported/`、`assets/generated/`、COS 或签名 URL；素材字节不进入 Git 或发布 ZIP。Agent 在同一次 run 中生成的新素材放在 `public/assets/generated/`，并写入 `public/assets/assets.manifest.json`：

```json
{
  "version": 1,
  "assets": [
    {
      "id": "stable-id",
      "filename": "hero.png",
      "media_type": "image/png",
      "path": "public/assets/generated/hero.png",
      "sha256": "<64 lowercase hex>",
      "size_bytes": 1234,
      "license_ref": "agent_generated"
    }
  ]
}
```

平台在 run 成功后异步入库，并重建使用短期签名 URL 的预览。正式发布使用不可变公开 CDN URL。

## 塔防守卫（固定路线塔防）

- 入口：`index.html` 的 `#entry-view` 保留“登录参与 / 游客游玩”两条路径；游戏内容在 `src/main.ts` 中接入 `DefenseGame`。
- 纯逻辑层：`src/game/defense/`（`config.ts` 塔/敌人/12 波波次表与路径，`engine.ts` 经济、战斗推进与事件，`score.ts` 计分，`icon.ts` 图标解析与矢量降级，`sfx.ts` 程序化 WebAudio 音效）。
- 渲染与输入：`src/game/scenes/defense/`（`DefenseScene.ts` 绘制 16:9 战场、塔/敌人/特效与建塔/升级/出售面板，`DefenseGame.ts` 为 Phaser 启动封装）。画布始终铺满视口，场景在顶部 HUD 下方自适应居中缩放。
- 玩法：4 种塔（箭塔/炮塔/冰塔/毒素塔）各 3 级，10 个固定建塔点位，4 种敌人，12 波（第 6、12 波为首领）。建塔与升级花费金币，出售返还总投入的 70%。毒素塔命中后施加持续伤害（每 500ms 结算一跳），同级或更强命中刷新持续时间、不叠加，毒杀奖励计入施加毒素的塔。
- 分数：通关波次分（每波 100）+ 剩余生命分（每点 20）+ 剩余金币分（每金 2）；结算写入 `leaderboard.value`（历史最高分）与 `leaderboard.secondary_value`（对应通关用时，毫秒）；`daily.primary_progress` 记录当日消灭敌人数。
- 游戏图标：通过 `GameAssets.url("730d405838fae9d5f5e27805e529a5bc")` 加载并显示在加载页、入口页、游戏标题与结算面板；位图不可用时回退为程序内矢量 SVG 图标。
- 自动化验证钩子：URL 带 `?e2e=1` 时暴露 `window.__defenseTest`（`finish(won)` 与 `geometry()`），仅供 `tests/e2e.mjs` 使用。
