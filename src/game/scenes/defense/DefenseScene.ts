import Phaser from "phaser";
import {
  ENEMIES,
  MAX_TOWER_LEVEL,
  PATH,
  ROAD_HALF_WIDTH,
  STAGE,
  TOTAL_WAVES,
  TOWERS,
  TOWER_SPOTS,
  TOWER_TYPES,
  WAVES,
  pointAtDistance,
  towerStats,
  type TowerLevelStats,
  type TowerType,
} from "../../defense/config";
import {
  buildTower,
  buildCost,
  createState,
  displayWave,
  finishRun,
  isFinished,
  sellRefund,
  sellTower,
  startNextWave,
  step,
  towerAtSpot,
  upgradeCost,
  upgradeTower,
  type DefenseEvent,
  type DefenseState,
  type EnemyState,
  type RunResult,
  type TowerState,
} from "../../defense/engine";

const FONT =
  '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif';
const PANEL_HEIGHT = 168;
const SPOT_HIT_RADIUS = 60;

export interface HudSnapshot {
  running: boolean;
  finished: boolean;
  wave: number;
  totalWaves: number;
  lives: number;
  gold: number;
  phase: DefenseState["phase"];
  countdownSeconds: number | null;
  canStartWave: boolean;
  nextWaveIsBoss: boolean;
  elapsedMs: number;
  speed: 1 | 2;
  paused: boolean;
}

export interface DefenseCallbacks {
  onReady(): void;
  onHud(snapshot: HudSnapshot): void;
  onFinish(result: RunResult): void;
  getInsets(): { top: number; bottom: number };
  playSfx(name: string): void;
}

type Selection =
  | { kind: "spot"; spotIndex: number; previewType: TowerType }
  | { kind: "tower"; towerId: number }
  | null;

type PanelAction =
  | { kind: "build"; type: TowerType }
  | { kind: "upgrade"; towerId: number }
  | { kind: "sell"; towerId: number }
  | { kind: "close" };

interface PanelButton {
  x: number;
  y: number;
  w: number;
  h: number;
  action: PanelAction;
  disabled: boolean;
}

interface Effect {
  kind:
    | "arrow"
    | "shell"
    | "frostBeam"
    | "venom"
    | "mist"
    | "bubble"
    | "blast"
    | "spark"
    | "puff"
    | "slowPulse";
  start: number;
  duration: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  radius: number;
  color: number;
}

export class DefenseScene extends Phaser.Scene {
  private state: DefenseState = createState();
  private running = false;
  private paused = false;
  private speed: 1 | 2 = 1;
  private selection: Selection = null;
  private panelButtons: PanelButton[] = [];
  private panelMessage = "";
  private panelMessageUntil = 0;
  private panelSignature = "";
  private effects: Effect[] = [];

  private backdrop!: Phaser.GameObjects.Graphics;
  private world!: Phaser.GameObjects.Container;
  private staticLayer!: Phaser.GameObjects.Graphics;
  private dynamicLayer!: Phaser.GameObjects.Graphics;
  private panelContainer!: Phaser.GameObjects.Container;
  private pauseOverlay!: Phaser.GameObjects.Container;
  private bannerLayer!: Phaser.GameObjects.Container;

  private panelRect: { x: number; y: number; w: number; h: number } | null = null;
  private scaleFactor = 1;
  private offsetX = 0;
  private offsetY = 0;
  private lastHudKey = "";
  private lastInsetsKey = "";
  private lastLayoutCheck = 0;
  private enemyFlash = new Map<number, number>();
  private poisonFlash = new Map<number, number>();
  private leakFlashUntil = 0;

  constructor(private readonly callbacks: DefenseCallbacks) {
    super("defense");
  }

  create() {
    this.backdrop = this.add.graphics().setDepth(0);
    this.world = this.add.container(0, 0).setDepth(1);
    this.staticLayer = this.add.graphics();
    this.dynamicLayer = this.add.graphics();
    this.world.add([this.staticLayer, this.dynamicLayer]);
    this.panelContainer = this.add.container(0, 0).setDepth(20);
    this.bannerLayer = this.add.container(0, 0).setDepth(30);
    this.pauseOverlay = this.add.container(0, 0).setDepth(25).setVisible(false);

    this.input.on("pointerdown", this.handlePointerDown, this);
    this.input.on("pointermove", this.handlePointerMove, this);
    this.scale.on(Phaser.Scale.Events.RESIZE, this.layout, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.scale.off(Phaser.Scale.Events.RESIZE, this.layout, this);
    });
    this.layout();
    this.emitHud(true);
    this.callbacks.onReady();
  }

  // ---------------------------------------------------------------- public API

  /** Start a fresh run (called when the player presses 开始防守). */
  begin() {
    this.state = createState();
    this.running = true;
    this.paused = false;
    this.speed = 1;
    this.selection = null;
    this.effects = [];
    this.enemyFlash.clear();
    this.poisonFlash.clear();
    this.panelMessage = "";
    this.panelSignature = "";
    this.leakFlashUntil = 0;
    this.panelContainer.removeAll(true);
    this.panelRect = null;
    this.panelButtons = [];
    this.layout();
    this.emitHud(true);
  }

  setSpeed(speed: 1 | 2) {
    this.speed = speed;
    this.emitHud(true);
  }

  setPaused(paused: boolean) {
    if (!this.running || this.isOver()) return;
    this.paused = paused;
    this.emitHud(true);
    this.layoutPauseOverlay();
  }

  togglePause() {
    this.setPaused(!this.paused);
  }

  startWave() {
    if (!this.running || this.paused || isFinished(this.state)) return;
    const result = startNextWave(this.state);
    if (result.ok) this.handleEvents(result.events);
    this.emitHud(true);
  }

  refreshLayout() {
    this.layout();
  }

  /** Test-only: end the run immediately. */
  debugFinish(won: boolean) {
    if (!this.running || isFinished(this.state)) return;
    this.handleEvents(finishRun(this.state, won));
  }

  /** Test-only: current screen-space geometry for canvas interactions. */
  debugGeometry() {
    return {
      scale: this.scaleFactor,
      offsetX: this.offsetX,
      offsetY: this.offsetY,
      width: this.scale.width,
      height: this.scale.height,
      spots: TOWER_SPOTS.map((spot) => ({
        index: spot.index,
        x: this.offsetX + spot.x * this.scaleFactor,
        y: this.offsetY + spot.y * this.scaleFactor,
      })),
      panel: this.panelRect ? { ...this.panelRect } : null,
      buttons: this.panelButtons.map((button) => ({
        x: button.x + button.w / 2,
        y: button.y + button.h / 2,
        action: button.action,
        disabled: button.disabled,
      })),
    };
  }

  private isOver() {
    return isFinished(this.state);
  }

  // ---------------------------------------------------------------- layout

  private insets(): { top: number; bottom: number } {
    try {
      return this.callbacks.getInsets();
    } catch {
      return { top: 0, bottom: 0 };
    }
  }

  private layout() {
    const width = Math.max(1, this.scale.width);
    const height = Math.max(1, this.scale.height);
    const insets = this.insets();
    this.lastInsetsKey = `${Math.round(insets.top)}:${Math.round(insets.bottom)}`;

    // Full-viewport backdrop.
    this.backdrop.clear();
    this.backdrop.fillStyle(0x07130f, 1);
    this.backdrop.fillRect(0, 0, width, height);
    this.backdrop.fillStyle(0x0e2a22, 0.55);
    this.backdrop.fillCircle(width * 0.5, height * 0.46, Math.max(width, height) * 0.55);
    this.backdrop.fillStyle(0x07130f, 0.55);
    this.backdrop.fillCircle(width * 0.5, height * 0.46, Math.max(width, height) * 0.36);

    // Compute where the 16:9 stage fits: below the DOM HUD, above the build panel.
    const top = Math.max(4, insets.top + 4);
    const panelOpen = this.selection !== null;
    const side = panelOpen && this.isSidePanel();
    const sideReserve = side ? this.sidePanelWidth() + 12 : 0;
    const bottom = panelOpen && !side ? PANEL_HEIGHT + 10 : Math.max(6, insets.bottom + 6);
    const padX = 8;
    const availW = Math.max(40, width - padX * 2 - sideReserve);
    const availH = Math.max(40, height - top - bottom);
    this.scaleFactor = Math.min(availW / STAGE.width, availH / STAGE.height);
    const stageW = STAGE.width * this.scaleFactor;
    const stageH = STAGE.height * this.scaleFactor;
    this.offsetX = padX + (availW - stageW) / 2;
    this.offsetY = top + (availH - stageH) / 2;
    this.world.setPosition(this.offsetX, this.offsetY).setScale(this.scaleFactor);

    this.drawStatic();
    this.drawPauseOverlay();
    this.panelSignature = "";
    this.rebuildPanel();
    this.renderDynamic();
  }

  private drawStatic() {
    const g = this.staticLayer;
    g.clear();
    // Stage ground.
    g.fillStyle(0x10332a, 1);
    g.fillRoundedRect(0, 0, STAGE.width, STAGE.height, 26);
    g.fillStyle(0x154035, 1);
    g.fillRoundedRect(10, 10, STAGE.width - 20, STAGE.height - 20, 20);
    // Subtle buildable grid patches.
    g.fillStyle(0x1a4a3d, 0.45);
    for (let gy = 0; gy < 6; gy += 1) {
      for (let gx = 0; gx < 10; gx += 1) {
        if ((gx + gy) % 2 === 0) continue;
        g.fillRoundedRect(40 + gx * 156, 36 + gy * 142, 110, 96, 14);
      }
    }
    // Decorative tufts (deterministic).
    g.fillStyle(0x2b6b53, 0.7);
    for (let i = 0; i < 46; i += 1) {
      const x = (i * 211 + 73) % (STAGE.width - 80) + 40;
      const y = (i * 137 + 31) % (STAGE.height - 80) + 40;
      if (this.distanceToPath(x, y) < ROAD_HALF_WIDTH + 58) continue;
      g.fillCircle(x, y, 5);
      g.fillCircle(x + 9, y + 4, 3.5);
    }
    // Road: border, surface, centre dashes.
    const points = PATH.points.map(([x, y]) => new Phaser.Math.Vector2(x, y));
    g.lineStyle(ROAD_HALF_WIDTH * 2 + 14, 0x081b16, 1);
    g.strokePoints(points, false, false);
    g.lineStyle(ROAD_HALF_WIDTH * 2, 0x4a4033, 1);
    g.strokePoints(points, false, false);
    g.lineStyle(ROAD_HALF_WIDTH * 2 - 14, 0x5c5140, 1);
    g.strokePoints(points, false, false);
    g.lineStyle(4, 0xd9c48a, 0.35);
    const dashStep = 58;
    for (let d = 20; d < PATH.total - 20; d += dashStep) {
      const a = pointAtDistance(d);
      const b = pointAtDistance(Math.min(PATH.total, d + 26));
      g.lineBetween(a.x, a.y, b.x, b.y);
    }
    // Direction chevrons.
    g.fillStyle(0xe9c86f, 0.28);
    for (let d = 120; d < PATH.total - 60; d += 260) {
      const p = pointAtDistance(d);
      const c = Math.cos(p.angle);
      const s = Math.sin(p.angle);
      const tip = { x: p.x + c * 18, y: p.y + s * 18 };
      const left = { x: p.x - c * 10 - s * 16, y: p.y - s * 10 + c * 16 };
      const right = { x: p.x - c * 10 + s * 16, y: p.y - s * 10 - c * 16 };
      g.fillTriangle(tip.x, tip.y, left.x, left.y, right.x, right.y);
    }

    // Entrance / exit markers.
    const start = pointAtDistance(0);
    g.fillStyle(0x2f8f5b, 1);
    g.fillRoundedRect(26, start.y - 78, 150, 44, 12);
    g.fillStyle(0x0c231c, 1);
    g.fillCircle(start.x + 94, start.y, 6);
    g.fillCircle(start.x + 118, start.y, 6);
    const end = pointAtDistance(PATH.total);
    g.fillStyle(0xa83a4a, 1);
    g.fillRoundedRect(STAGE.width - 176, end.y + 36, 150, 44, 12);

    // Labels live in the static layer as pooled text objects.
    this.staticLabels.forEach((label) => label.destroy());
    this.staticLabels = [
      this.makeWorldText(101, start.y - 56, "入口", 24, "#eafff0"),
      this.makeWorldText(STAGE.width - 101, end.y + 58, "出口", 24, "#fff0f0"),
      this.makeWorldText(
        STAGE.width - 44,
        40,
        "塔防守卫",
        30,
        "rgba(247,241,215,0.55)",
      ).setOrigin(1, 0),
    ];
  }

  private staticLabels: Phaser.GameObjects.Text[] = [];

  private makeWorldText(x: number, y: number, content: string, size: number, color: string) {
    const text = this.add
      .text(x, y, content, {
        fontFamily: FONT,
        fontSize: `${size}px`,
        color,
        fontStyle: "bold",
      })
      .setOrigin(0.5);
    this.world.add(text);
    return text;
  }

  private distanceToPath(x: number, y: number): number {
    let best = Number.POSITIVE_INFINITY;
    for (let d = 0; d <= PATH.total; d += 30) {
      const p = pointAtDistance(d);
      best = Math.min(best, Math.hypot(p.x - x, p.y - y));
    }
    return best;
  }

  // ---------------------------------------------------------------- input

  private toWorld(px: number, py: number) {
    return {
      x: (px - this.offsetX) / this.scaleFactor,
      y: (py - this.offsetY) / this.scaleFactor,
    };
  }

  private handlePointerDown(pointer: Phaser.Input.Pointer) {
    if (!this.running || isFinished(this.state)) return;
    if (this.paused) return;
    const px = pointer.x;
    const py = pointer.y;

    // 1) Build / upgrade / sell panel.
    if (this.panelRect) {
      const r = this.panelRect;
      if (px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) {
        const button = this.panelButtons.find(
          (b) => px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h,
        );
        if (button) this.runPanelAction(button);
        return;
      }
      if (this.isPointInPanelZone(px, py)) {
        // Tap captured by the panel sheet (outside buttons or hit rects): ignore.
        return;
      }
    }

    // 2) Tower spots in world space.
    const point = this.toWorld(px, py);
    const hitRadius = Math.max(
      SPOT_HIT_RADIUS,
      Math.min(110, 26 / Math.max(0.05, this.scaleFactor)),
    );
    let nearest: { index: number; distance: number } | null = null;
    for (const spot of TOWER_SPOTS) {
      const distance = Math.hypot(spot.x - point.x, spot.y - point.y);
      if (distance <= hitRadius && (!nearest || distance < nearest.distance)) {
        nearest = { index: spot.index, distance };
      }
    }
    if (nearest) {
      const tower = towerAtSpot(this.state, nearest.index);
      if (tower) {
        this.selection = { kind: "tower", towerId: tower.id };
      } else {
        const previewType: TowerType = "archer";
        this.selection = { kind: "spot", spotIndex: nearest.index, previewType };
        this.callbacks.playSfx("select");
      }
      this.panelMessage = "";
      this.onSelectionChanged();
      return;
    }
    // 3) Tap on empty ground closes the panel.
    if (this.selection) {
      this.selection = null;
      this.onSelectionChanged();
    }
  }

  private isPointInPanelZone(px: number, py: number): boolean {
    if (!this.panelRect) return false;
    const r = this.panelRect;
    if (this.isSidePanel()) {
      return px >= r.x - 8 && py >= 0;
    }
    // Full-width bottom sheet capture zone.
    return px >= 0 && px <= this.scale.width && py >= r.y - 8;
  }

  private isSidePanel(): boolean {
    return this.scale.width > this.scale.height * 1.15 && this.scale.height < 600;
  }

  private sidePanelWidth(): number {
    return Math.min(330, Math.max(230, this.scale.width * 0.4));
  }

  private handlePointerMove(pointer: Phaser.Input.Pointer) {
    // Desktop hover previews the range circle before committing.
    if (!this.running || !this.selection || this.selection.kind !== "spot") return;
    const button = this.panelButtons.find(
      (b) =>
        b.action.kind === "build" &&
        pointer.x >= b.x &&
        pointer.x <= b.x + b.w &&
        pointer.y >= b.y &&
        pointer.y <= b.y + b.h,
    );
    if (button && button.action.kind === "build" && this.selection.previewType !== button.action.type) {
      this.selection.previewType = button.action.type;
    }
  }

  private runPanelAction(button: PanelButton) {
    const action = button.action;
    if (action.kind === "close") {
      this.selection = null;
      this.onSelectionChanged();
      return;
    }
    if (button.disabled) {
      this.flashPanelMessage(
        action.kind === "build"
          ? `金币不足，还差 ${buildCost(action.type) - this.state.gold}`
          : action.kind === "upgrade"
            ? "金币不足，无法升级"
            : "已满级",
      );
      this.callbacks.playSfx("deny");
      return;
    }
    if (action.kind === "build" && this.selection?.kind === "spot") {
      const result = buildTower(this.state, this.selection.spotIndex, action.type);
      if (result.ok) {
        const tower = towerAtSpot(this.state, this.selection.spotIndex);
        this.callbacks.playSfx("build");
        this.spawnFloatText(
          TOWER_SPOTS[this.selection.spotIndex].x,
          TOWER_SPOTS[this.selection.spotIndex].y - 40,
          `-${buildCost(action.type)}`,
          "#ffd98a",
        );
        this.selection = tower ? { kind: "tower", towerId: tower.id } : null;
        this.onSelectionChanged();
        this.emitHud(true);
      }
      return;
    }
    if (action.kind === "upgrade") {
      const result = upgradeTower(this.state, action.towerId);
      if (result.ok) {
        const tower = this.state.towers.find((t) => t.id === action.towerId);
        this.callbacks.playSfx("upgrade");
        if (tower) {
          this.spawnFloatText(tower.x, tower.y - 44, `升级 Lv.${tower.level}`, "#aef2c0");
        }
        this.onSelectionChanged();
        this.emitHud(true);
      }
      return;
    }
    if (action.kind === "sell") {
      const tower = this.state.towers.find((t) => t.id === action.towerId);
      const refund = tower ? sellRefund(tower) : 0;
      const result = sellTower(this.state, action.towerId);
      if (result.ok) {
        this.callbacks.playSfx("sell");
        if (tower) this.spawnFloatText(tower.x, tower.y - 40, `+${refund}`, "#ffd98a");
        this.selection = null;
        this.onSelectionChanged();
        this.emitHud(true);
      }
    }
  }

  private flashPanelMessage(message: string) {
    this.panelMessage = message;
    this.panelMessageUntil = this.time.now + 1600;
    this.panelSignature = "";
    this.rebuildPanel();
  }

  private onSelectionChanged() {
    this.layout();
  }

  // ---------------------------------------------------------------- simulation

  update(time: number, delta: number) {
    if (time - this.lastLayoutCheck > 400) {
      this.lastLayoutCheck = time;
      const insets = this.insets();
      const key = `${Math.round(insets.top)}:${Math.round(insets.bottom)}`;
      if (key !== this.lastInsetsKey) this.layout();
    }
    if (this.running && !this.paused && !isFinished(this.state)) {
      const events = step(this.state, delta * this.speed);
      this.handleEvents(events);
    }
    if (this.panelMessage && time > this.panelMessageUntil) {
      this.panelMessage = "";
      this.panelSignature = "";
      this.rebuildPanel();
    }
    if (this.selection) {
      // Gold changes from kills can toggle affordability, so refresh the panel.
      const signature = this.currentPanelSignature();
      if (signature !== this.panelSignature) this.rebuildPanel();
    }
    this.renderDynamic();
    this.emitHud(false);
  }

  private currentPanelSignature(): string {
    if (!this.selection) return "none";
    const gold = this.state.gold;
    const message = this.panelMessage && this.time.now <= this.panelMessageUntil ? this.panelMessage : "";
    if (this.selection.kind === "spot") {
      return `spot:${this.selection.spotIndex}:${this.selection.previewType}:${gold}:${message}`;
    }
    const selectedId = this.selection.towerId;
    const tower = this.state.towers.find((t) => t.id === selectedId);
    return `tower:${tower?.id ?? -1}:${tower?.level ?? 0}:${gold}:${message}`;
  }

  private handleEvents(events: DefenseEvent[]) {
    const now = this.time.now;
    for (const event of events) {
      switch (event.type) {
        case "waveStart": {
          const config = WAVES[event.wave - 1];
          this.callbacks.playSfx(config.isBoss ? "boss" : "wave");
          this.showBanner(
            config.isBoss ? `第 ${event.wave} 波 · 首领来袭！` : `第 ${event.wave} 波开始`,
            config.isBoss ? "#ffb36b" : "#ffe9a8",
          );
          this.panelMessage = "";
          break;
        }
        case "bossSpawn":
          this.callbacks.playSfx("boss");
          this.showBanner("首领出现！", "#ff8c7a");
          break;
        case "shot": {
          if (event.towerType === "archer") {
            this.effects.push({
              kind: "arrow",
              start: now,
              duration: 110,
              x0: event.fromX,
              y0: event.fromY,
              x1: event.targetX,
              y1: event.targetY,
              radius: 7,
              color: 0xf4ffb0,
            });
          } else if (event.towerType === "cannon") {
            this.effects.push({
              kind: "shell",
              start: now,
              duration: 320,
              x0: event.fromX,
              y0: event.fromY,
              x1: event.targetX,
              y1: event.targetY,
              radius: event.splashRadius,
              color: 0xffb057,
            });
            this.effects.push({
              kind: "blast",
              start: now + 320,
              duration: 380,
              x0: event.targetX,
              y0: event.targetY,
              x1: event.targetX,
              y1: event.targetY,
              radius: event.splashRadius,
              color: 0xff9d3c,
            });
          } else if (event.towerType === "frost") {
            this.effects.push({
              kind: "frostBeam",
              start: now,
              duration: 200,
              x0: event.fromX,
              y0: event.fromY,
              x1: event.targetX,
              y1: event.targetY,
              radius: event.splashRadius,
              color: 0x8fdcff,
            });
            this.effects.push({
              kind: "blast",
              start: now,
              duration: 380,
              x0: event.targetX,
              y0: event.targetY,
              x1: event.targetX,
              y1: event.targetY,
              radius: event.splashRadius || 40,
              color: 0x7fd4ff,
            });
          } else {
            // Poison tower: lobbed venom glob followed by a corrosive mist puff.
            this.effects.push({
              kind: "venom",
              start: now,
              duration: 240,
              x0: event.fromX,
              y0: event.fromY,
              x1: event.targetX,
              y1: event.targetY,
              radius: 10,
              color: 0x9be564,
            });
            this.effects.push({
              kind: "mist",
              start: now + 220,
              duration: 460,
              x0: event.targetX,
              y0: event.targetY,
              x1: event.targetX,
              y1: event.targetY,
              radius: 38,
              color: 0x9be564,
            });
          }
          if (event.level >= 3) {
            this.effects.push({
              kind: "spark",
              start: now,
              duration: 160,
              x0: event.fromX,
              y0: event.fromY,
              x1: event.fromX,
              y1: event.fromY,
              radius: 20,
              color: TOWERS[event.towerType].accent,
            });
          }
          this.callbacks.playSfx(
            event.towerType === "archer"
              ? "shoot"
              : event.towerType === "cannon"
                ? "boom"
                : event.towerType === "frost"
                  ? "frost"
                  : "poison",
          );
          break;
        }
        case "hit":
          this.enemyFlash.set(event.enemyId, now);
          this.effects.push({
            kind: "spark",
            start: now,
            duration: 130,
            x0: event.x,
            y0: event.y,
            x1: event.x,
            y1: event.y,
            radius: 16,
            color: 0xfff3c4,
          });
          this.callbacks.playSfx("hit");
          break;
        case "slow":
          this.effects.push({
            kind: "slowPulse",
            start: now,
            duration: 400,
            x0: event.x,
            y0: event.y,
            x1: event.x,
            y1: event.y,
            radius: event.radius,
            color: 0x8fdcff,
          });
          break;
        case "poison":
          // Periodic DoT tick: bubbling + green flash only (no floating text).
          this.poisonFlash.set(event.enemyId, now);
          this.effects.push({
            kind: "bubble",
            start: now,
            duration: 420,
            x0: event.x,
            y0: event.y,
            x1: event.x,
            y1: event.y,
            radius: 24,
            color: 0x9be564,
          });
          this.callbacks.playSfx("poisonTick");
          break;
        case "kill": {
          this.effects.push({
            kind: "puff",
            start: now,
            duration: event.isBoss ? 700 : 320,
            x0: event.x,
            y0: event.y,
            x1: event.x,
            y1: event.y,
            radius: event.isBoss ? 90 : ENEMIES[event.enemyType].radius * 1.6,
            color: ENEMIES[event.enemyType].color,
          });
          this.spawnFloatText(event.x, event.y - 30, `+${event.reward}`, "#ffe08a");
          this.callbacks.playSfx(event.isBoss ? "bossDown" : "kill");
          if (event.isBoss) this.showBanner("首领被击败！", "#ffe08a");
          break;
        }
        case "leak":
          this.leakFlashUntil = now + 500;
          this.callbacks.playSfx("leak");
          this.showBanner(`-${event.damage} 生命`, "#ff8c7a");
          break;
        case "waveClear":
          this.callbacks.playSfx("reward");
          this.showBanner(`第 ${event.wave} 波清除 · +${event.bonus} 金币`, "#9ff0b6");
          break;
        case "finish":
          this.running = false;
          this.paused = false;
          this.selection = null;
          this.panelContainer.removeAll(true);
          this.panelRect = null;
          this.panelButtons = [];
          this.layout();
          this.callbacks.playSfx(event.won ? "win" : "lose");
          this.emitHud(true);
          this.callbacks.onFinish(event.result);
          break;
        default:
          break;
      }
    }
  }

  // ---------------------------------------------------------------- HUD

  private emitHud(force: boolean) {
    const state = this.state;
    const snapshot: HudSnapshot = {
      running: this.running,
      finished: isFinished(state),
      wave: displayWave(state),
      totalWaves: TOTAL_WAVES,
      lives: state.lives,
      gold: state.gold,
      phase: state.phase,
      countdownSeconds:
        state.phase === "preparing" && state.countdownMs !== null
          ? Math.max(0, Math.ceil(state.countdownMs / 1000))
          : null,
      canStartWave:
        this.running && state.phase === "preparing" && state.wave < TOTAL_WAVES,
      nextWaveIsBoss: Boolean(WAVES[Math.min(state.wave, TOTAL_WAVES - 1)]?.isBoss),
      elapsedMs: Math.round(state.elapsedMs),
      speed: this.speed,
      paused: this.paused,
    };
    const key = `${snapshot.running}|${snapshot.wave}|${snapshot.lives}|${snapshot.gold}|${snapshot.phase}|${snapshot.countdownSeconds}|${snapshot.canStartWave}|${Math.floor(snapshot.elapsedMs / 250)}|${snapshot.speed}|${snapshot.paused}|${snapshot.finished}`;
    if (force || key !== this.lastHudKey) {
      this.lastHudKey = key;
      this.callbacks.onHud(snapshot);
    }
  }

  // ---------------------------------------------------------------- rendering

  private renderDynamic() {
    const g = this.dynamicLayer;
    g.clear();
    const now = this.time.now;
    const state = this.state;

    // Tower spots.
    for (const spot of TOWER_SPOTS) {
      const tower = towerAtSpot(state, spot.index);
      if (tower) continue;
      const selected =
        this.selection?.kind === "spot" && this.selection.spotIndex === spot.index;
      const pulse = this.running && !state.started && spot.recommended
        ? 0.5 + 0.5 * Math.sin(now / 260)
        : 0;
      if (spot.recommended && this.running) {
        g.lineStyle(5, 0xffd66b, 0.35 + pulse * 0.5);
        g.strokeCircle(spot.x, spot.y, 46 + pulse * 8);
      }
      g.fillStyle(0x0b211b, 0.55);
      g.fillCircle(spot.x + 3, spot.y + 5, 38);
      g.fillStyle(selected ? 0x3c7a63 : 0x24594a, 1);
      g.fillCircle(spot.x, spot.y, 36);
      g.lineStyle(4, selected ? 0xffd66b : 0x6fb79b, 0.9);
      g.strokeCircle(spot.x, spot.y, 36);
      g.lineStyle(6, selected ? 0xffe9a8 : 0x9bd8bd, 0.9);
      g.lineBetween(spot.x - 13, spot.y, spot.x + 13, spot.y);
      g.lineBetween(spot.x, spot.y - 13, spot.x, spot.y + 13);
    }

    // Selected tower range ring.
    let preview: { x: number; y: number; radius: number; color: number } | null = null;
    if (this.selection?.kind === "tower") {
      const selectedId = this.selection.towerId;
      const tower = state.towers.find((t) => t.id === selectedId);
      if (tower) {
        const stats = towerStats(tower.type, tower.level);
        preview = { x: tower.x, y: tower.y, radius: stats.range, color: TOWERS[tower.type].accent };
      }
    } else if (this.selection?.kind === "spot") {
      const spot = TOWER_SPOTS[this.selection.spotIndex];
      const stats = towerStats(this.selection.previewType, 1);
      preview = { x: spot.x, y: spot.y, radius: stats.range, color: TOWERS[this.selection.previewType].accent };
    }
    if (preview && this.running) {
      g.fillStyle(preview.color, 0.1);
      g.fillCircle(preview.x, preview.y, preview.radius);
      g.lineStyle(4, preview.color, 0.9);
      g.strokeCircle(preview.x, preview.y, preview.radius);
    }

    // Towers.
    for (const tower of state.towers) this.drawTower(g, tower, now);

    // Enemies.
    for (const enemy of state.enemies) this.drawEnemy(g, enemy, now);

    // Effects.
    const active: Effect[] = [];
    for (const effect of this.effects) {
      if (now > effect.start + effect.duration) continue;
      active.push(effect);
      if (now < effect.start) continue;
      this.drawEffect(g, effect, now);
    }
    this.effects = active;

    // Leak flash (screen-space converted into world coords so it covers the stage).
    if (now < this.leakFlashUntil) {
      const alpha = ((this.leakFlashUntil - now) / 500) * 0.35;
      g.fillStyle(0xff4b45, alpha);
      g.fillRoundedRect(0, 0, STAGE.width, STAGE.height, 26);
    }
  }

  private drawTower(g: Phaser.GameObjects.Graphics, tower: TowerState, now: number) {
    const config = TOWERS[tower.type];
    const stats = towerStats(tower.type, tower.level);
    const r = 30;
    // Base.
    g.fillStyle(0x081914, 0.6);
    g.fillCircle(tower.x + 3, tower.y + 4, r + 4);
    g.fillStyle(0x143a2e, 1);
    g.fillCircle(tower.x, tower.y, r + 3);
    g.lineStyle(3, config.accent, 0.85);
    g.strokeCircle(tower.x, tower.y, r + 3);
    g.fillStyle(config.color, 1);
    if (tower.type === "archer") {
      g.fillTriangle(tower.x, tower.y - 24, tower.x - 19, tower.y + 16, tower.x + 19, tower.y + 16);
      g.lineStyle(4, config.accent, 1);
      g.lineBetween(tower.x - 16, tower.y - 2, tower.x + 16, tower.y - 2);
      g.lineBetween(tower.x, tower.y - 18, tower.x, tower.y + 10);
    } else if (tower.type === "cannon") {
      g.fillCircle(tower.x, tower.y + 2, 20);
      g.fillStyle(0x1d130a, 1);
      g.fillCircle(tower.x, tower.y + 2, 9);
      g.lineStyle(9, config.accent, 1);
      g.lineBetween(tower.x, tower.y + 2, tower.x + 20, tower.y - 18);
    } else if (tower.type === "frost") {
      const pts: Phaser.Math.Vector2[] = [];
      for (let i = 0; i < 6; i += 1) {
        const a = (Math.PI / 3) * i - Math.PI / 2;
        pts.push(new Phaser.Math.Vector2(tower.x + Math.cos(a) * 22, tower.y + Math.sin(a) * 22));
      }
      g.fillPoints(pts, true);
      g.lineStyle(3, config.accent, 1);
      g.strokePoints(pts, true, true);
      g.lineStyle(3, 0xffffff, 0.8);
      for (let i = 0; i < 3; i += 1) {
        const a = (Math.PI / 3) * i;
        g.lineBetween(
          tower.x + Math.cos(a) * 12,
          tower.y + Math.sin(a) * 12,
          tower.x - Math.cos(a) * 12,
          tower.y - Math.sin(a) * 12,
        );
      }
    } else {
      // Poison tower: venom flask with a cork, liquid bubbles and stray drips.
      g.fillStyle(0x2f5e1c, 1);
      g.fillRoundedRect(tower.x - 10, tower.y - 30, 20, 8, 4);
      g.fillStyle(config.color, 1);
      g.fillRoundedRect(tower.x - 7, tower.y - 25, 14, 16, 4);
      g.fillCircle(tower.x, tower.y + 3, 19);
      g.fillStyle(0x2c6b1d, 0.95);
      g.fillCircle(tower.x + 3, tower.y + 11, 7);
      g.fillStyle(config.accent, 0.95);
      g.fillCircle(tower.x - 7, tower.y - 1, 5.5);
      g.fillCircle(tower.x + 8, tower.y - 5, 3.5);
      const rise = (now / 520) % 1;
      g.fillStyle(config.accent, 0.75 * (1 - rise));
      g.fillCircle(tower.x - 2, tower.y - 8 - rise * 12, 3.5);
      // Dripping droplets around the base.
      g.fillStyle(config.accent, 0.95);
      g.fillCircle(tower.x - 22, tower.y + 15, 4);
      g.fillCircle(tower.x + 23, tower.y + 9, 3.5);
    }
    // Level pips.
    for (let i = 0; i < MAX_TOWER_LEVEL; i += 1) {
      const px = tower.x - 16 + i * 16;
      const py = tower.y + 37;
      g.fillStyle(i < tower.level ? 0xffd66b : 0x224439, 1);
      g.fillCircle(px, py, 5);
      if (i < tower.level) {
        g.lineStyle(2, 0x6b4a0d, 0.9);
        g.strokeCircle(px, py, 5);
      }
    }
    // Level-3 feedback ring (poison gets a drifting toxic haze instead).
    if (tower.level >= 3 && stats.poisonDps > 0) {
      const pulse = 0.5 + 0.5 * Math.sin(now / 280);
      g.fillStyle(0x9be564, 0.14 + pulse * 0.06);
      g.fillCircle(tower.x, tower.y, 38);
      g.lineStyle(2.5, 0x9be564, 0.7);
      g.strokeCircle(tower.x, tower.y, 38);
      g.lineStyle(2, 0xd7ff8a, 0.5);
      g.strokeCircle(tower.x, tower.y, 45 + pulse * 4);
      for (let i = 0; i < 5; i += 1) {
        const a = (now / 900 + (i * Math.PI * 2) / 5) % (Math.PI * 2);
        g.fillStyle(0xd7ff8a, 0.75);
        g.fillCircle(tower.x + Math.cos(a) * 42, tower.y + Math.sin(a) * 42, 4);
      }
    } else if (tower.level >= 3) {
      g.lineStyle(2, stats.slowFactor > 0 ? 0xaee6ff : 0xffe9a8, 0.5);
      g.strokeCircle(tower.x, tower.y, 38);
    }
  }

  private drawEnemy(g: Phaser.GameObjects.Graphics, enemy: EnemyState, now: number) {
    const config = ENEMIES[enemy.type];
    const pos = pointAtDistance(enemy.dist);
    const r = enemy.radius;
    const flashed = (this.enemyFlash.get(enemy.id) ?? 0) + 110 > now;
    const poisonFlashed = (this.poisonFlash.get(enemy.id) ?? 0) + 170 > now;
    const slowed = this.state.elapsedMs < enemy.slowUntilMs;
    const poisoned =
      enemy.poisonDps > 0 && this.state.elapsedMs < enemy.poisonUntilMs;

    // Ground shadow.
    g.fillStyle(0x03100c, 0.45);
    g.fillEllipse(pos.x, pos.y + r * 0.78, r * 1.9, r * 0.7);

    const body = flashed ? 0xffffff : config.color;
    if (enemy.type === "runner") {
      const c = Math.cos(pos.angle);
      const s = Math.sin(pos.angle);
      g.fillStyle(body, 1);
      g.fillTriangle(
        pos.x + c * (r + 8), pos.y + s * (r + 8),
        pos.x - c * r - s * r * 0.85, pos.y - s * r + c * r * 0.85,
        pos.x - c * r + s * r * 0.85, pos.y - s * r - c * r * 0.85,
      );
      g.lineStyle(3, config.accent, 0.95);
      g.strokeTriangle(
        pos.x + c * (r + 8), pos.y + s * (r + 8),
        pos.x - c * r - s * r * 0.85, pos.y - s * r + c * r * 0.85,
        pos.x - c * r + s * r * 0.85, pos.y - s * r - c * r * 0.85,
      );
    } else if (enemy.type === "brute") {
      g.fillStyle(body, 1);
      g.fillRoundedRect(pos.x - r, pos.y - r, r * 2, r * 2, 12);
      g.lineStyle(5, config.accent, 0.9);
      g.strokeRoundedRect(pos.x - r, pos.y - r, r * 2, r * 2, 12);
      g.fillStyle(0x2f2748, 1);
      g.fillRoundedRect(pos.x - r * 0.55, pos.y - r * 0.4, r * 1.1, r * 0.7, 6);
    } else if (enemy.type === "boss") {
      g.fillStyle(body, 1);
      g.fillCircle(pos.x, pos.y, r);
      g.lineStyle(6, config.accent, 0.95);
      g.strokeCircle(pos.x, pos.y, r);
      // Crown spikes.
      for (let i = -2; i <= 2; i += 1) {
        const bx = pos.x + i * r * 0.36;
        g.fillStyle(config.accent, 1);
        g.fillTriangle(bx - r * 0.16, pos.y - r * 0.86, bx + r * 0.16, pos.y - r * 0.86, bx, pos.y - r * 1.36);
      }
      g.fillStyle(0x2a0a14, 1);
      g.fillCircle(pos.x - r * 0.32, pos.y - r * 0.08, r * 0.14);
      g.fillCircle(pos.x + r * 0.32, pos.y - r * 0.08, r * 0.14);
      g.lineStyle(4, 0x2a0a14, 0.9);
      g.lineBetween(pos.x - r * 0.26, pos.y + r * 0.38, pos.x + r * 0.26, pos.y + r * 0.38);
    } else {
      g.fillStyle(body, 1);
      g.fillCircle(pos.x, pos.y, r);
      g.lineStyle(4, config.accent, 0.95);
      g.strokeCircle(pos.x, pos.y, r);
      g.fillStyle(0x2a1210, 1);
      g.fillCircle(pos.x - r * 0.3, pos.y - r * 0.12, r * 0.17);
      g.fillCircle(pos.x + r * 0.3, pos.y - r * 0.12, r * 0.17);
    }

    if (poisoned) {
      // Toxic tint + green bubbles; the ring sits outside the blue slow ring
      // so both statuses stay readable when they overlap.
      g.fillStyle(0x7bdc4a, 0.24);
      g.fillCircle(pos.x, pos.y, r + 2);
    }
    if (slowed) {
      g.fillStyle(0x86d6ff, 0.32);
      g.fillCircle(pos.x, pos.y, r + 2);
      g.lineStyle(4, 0xbdeaff, 0.95);
      g.strokeCircle(pos.x, pos.y, r + 5);
    }
    if (poisoned) {
      const ringR = r + (slowed ? 11 : 6);
      g.lineStyle(4, 0x9be564, 0.92);
      g.strokeCircle(pos.x, pos.y, ringR);
      for (let i = 0; i < 4; i += 1) {
        const phase = ((now / 460 + i / 4) % 1 + 1) % 1;
        const bx = pos.x + Math.sin(i * 2.3 + 0.7) * r * 0.8;
        const by = pos.y + r * 0.35 - phase * (r * 1.5 + 12);
        g.fillStyle(0xc8ff8a, (1 - phase) * 0.85);
        g.fillCircle(bx, by, 3 + (i % 2));
      }
    }
    if (flashed) {
      g.fillStyle(0xffffff, 0.45);
      g.fillCircle(pos.x, pos.y, r + 1);
    }
    if (poisonFlashed) {
      g.fillStyle(0x8dff5a, 0.38);
      g.fillCircle(pos.x, pos.y, r + 1);
    }

    // HP bar.
    const barW = enemy.isBoss ? 120 : Math.max(44, r * 2.2);
    const barH = enemy.isBoss ? 10 : 7;
    const bx = pos.x - barW / 2;
    const by = pos.y - r - (enemy.isBoss ? 34 : 16);
    const ratio = Math.max(0, Math.min(1, enemy.hp / enemy.maxHp));
    g.fillStyle(0x05130f, 0.85);
    g.fillRoundedRect(bx - 2, by - 2, barW + 4, barH + 4, 4);
    g.fillStyle(ratio > 0.5 ? 0x6fe08d : ratio > 0.25 ? 0xf0c75a : 0xef6a5a, 1);
    g.fillRoundedRect(bx, by, Math.max(2, barW * ratio), barH, 3);
  }

  private drawEffect(g: Phaser.GameObjects.Graphics, effect: Effect, now: number) {
    const t = Math.max(0, Math.min(1, (now - effect.start) / effect.duration));
    switch (effect.kind) {
      case "arrow": {
        const x = effect.x0 + (effect.x1 - effect.x0) * t;
        const y = effect.y0 + (effect.y1 - effect.y0) * t;
        const angle = Math.atan2(effect.y1 - effect.y0, effect.x1 - effect.x0);
        g.lineStyle(5, effect.color, 1);
        g.lineBetween(x, y, x - Math.cos(angle) * 22, y - Math.sin(angle) * 22);
        break;
      }
      case "shell": {
        const x = effect.x0 + (effect.x1 - effect.x0) * t;
        const y = effect.y0 + (effect.y1 - effect.y0) * t - Math.sin(t * Math.PI) * 70;
        g.fillStyle(0x1d130a, 0.5);
        g.fillCircle(x, y + 6, 11);
        g.fillStyle(effect.color, 1);
        g.fillCircle(x, y, 10);
        break;
      }
      case "blast": {
        const radius = effect.radius * (0.35 + 0.65 * t);
        g.lineStyle(8 * (1 - t) + 2, effect.color, (1 - t) * 0.95);
        g.strokeCircle(effect.x0, effect.y0, radius);
        g.fillStyle(effect.color, (1 - t) * 0.22);
        g.fillCircle(effect.x0, effect.y0, radius);
        break;
      }
      case "frostBeam": {
        g.lineStyle(7 * (1 - t) + 2, effect.color, (1 - t) * 0.9);
        g.lineBetween(effect.x0, effect.y0, effect.x1, effect.y1);
        break;
      }
      case "venom": {
        const x = effect.x0 + (effect.x1 - effect.x0) * t;
        const y = effect.y0 + (effect.y1 - effect.y0) * t - Math.sin(t * Math.PI) * 46;
        g.fillStyle(0x2c6b1d, 0.5);
        g.fillCircle(x - 4, y + 3, 10);
        g.fillStyle(effect.color, 1);
        g.fillCircle(x, y, 10);
        g.fillStyle(0xd7ff8a, 0.9);
        g.fillCircle(x - 3, y - 3, 3.5);
        break;
      }
      case "mist": {
        const radius = effect.radius * (0.45 + 0.65 * t);
        const alpha = (1 - t) * 0.42;
        g.fillStyle(effect.color, alpha);
        g.fillCircle(effect.x0 - radius * 0.35, effect.y0 + radius * 0.1, radius * 0.62);
        g.fillCircle(effect.x0 + radius * 0.35, effect.y0 + radius * 0.05, radius * 0.58);
        g.fillCircle(effect.x0, effect.y0 - radius * 0.28, radius * 0.6);
        g.lineStyle(3, 0xd7ff8a, (1 - t) * 0.7);
        g.strokeCircle(effect.x0, effect.y0, radius * 0.9);
        break;
      }
      case "bubble": {
        const alpha = 1 - t;
        g.lineStyle(3, effect.color, alpha * 0.7);
        g.strokeCircle(effect.x0, effect.y0, effect.radius * (0.5 + 0.5 * t));
        for (let i = 0; i < 3; i += 1) {
          const rise = Math.min(1, t * 1.15 + i * 0.08);
          const bx = effect.x0 + Math.sin(i * 2.1 + t * 5) * effect.radius * 0.7;
          const by = effect.y0 - rise * effect.radius * 1.9;
          g.fillStyle(0xc8ff8a, alpha * (0.85 - i * 0.15));
          g.fillCircle(bx, by, 5 - i);
          g.fillStyle(0x2c6b1d, alpha * 0.5);
          g.fillCircle(bx + 1, by + 1, 1.8);
        }
        break;
      }
      case "spark": {
        g.fillStyle(effect.color, (1 - t) * 0.9);
        g.fillCircle(effect.x0, effect.y0, effect.radius * (0.4 + t * 0.8));
        break;
      }
      case "puff": {
        const radius = effect.radius * (0.3 + t * 0.9);
        g.fillStyle(effect.color, (1 - t) * 0.55);
        g.fillCircle(effect.x0, effect.y0, radius);
        g.lineStyle(5, 0xfff1c9, (1 - t) * 0.8);
        g.strokeCircle(effect.x0, effect.y0, radius);
        break;
      }
      case "slowPulse": {
        g.lineStyle(4, effect.color, (1 - t) * 0.8);
        g.strokeCircle(effect.x0, effect.y0, effect.radius * (0.4 + t * 0.6));
        break;
      }
    }
  }

  private spawnFloatText(x: number, y: number, content: string, color: string) {
    const text = this.add
      .text(x, y, content, {
        fontFamily: FONT,
        fontSize: "30px",
        color,
        fontStyle: "bold",
        stroke: "#04120d",
        strokeThickness: 6,
      })
      .setOrigin(0.5);
    this.world.add(text);
    this.tweens.add({
      targets: text,
      y: y - 52,
      alpha: 0,
      duration: 760,
      ease: "Cubic.easeOut",
      onComplete: () => text.destroy(),
    });
  }

  private showBanner(message: string, color: string) {
    const width = Math.max(1, this.scale.width);
    const height = Math.max(1, this.scale.height);
    const text = this.add
      .text(width / 2, height * 0.26, message, {
        fontFamily: FONT,
        fontSize: `${Math.max(18, Math.min(30, width * 0.045))}px`,
        color,
        fontStyle: "bold",
        stroke: "#04120d",
        strokeThickness: 8,
        align: "center",
      })
      .setOrigin(0.5)
      .setAlpha(0)
      .setScale(0.85);
    this.bannerLayer.add(text);
    this.tweens.add({
      targets: text,
      alpha: 1,
      scale: 1,
      duration: 180,
      ease: "Back.easeOut",
    });
    this.tweens.add({
      targets: text,
      alpha: 0,
      y: text.y - 26,
      delay: 1400,
      duration: 420,
      onComplete: () => text.destroy(),
    });
  }

  // ---------------------------------------------------------------- panel UI

  private rebuildPanel() {
    const signature = this.currentPanelSignature();
    this.panelSignature = signature;
    this.panelContainer.removeAll(true);
    this.panelButtons = [];
    this.panelRect = null;

    if (!this.selection) return;
    if (this.selection.kind === "tower") {
      const selectedId = this.selection.towerId;
      const tower = this.state.towers.find((t) => t.id === selectedId);
      if (!tower) {
        this.selection = null;
        return;
      }
      this.buildTowerPanel(tower);
    } else {
      this.buildSpotPanel(this.selection.spotIndex, this.selection.previewType);
    }
  }

  private panelFrame(): { x: number; y: number; w: number; h: number } {
    const width = Math.max(1, this.scale.width);
    const height = Math.max(1, this.scale.height);
    if (this.isSidePanel()) {
      const w = this.sidePanelWidth();
      const top = Math.max(4, this.insets().top + 4);
      return { x: width - w - 6, y: top, w, h: Math.max(190, height - top - 8) };
    }
    const w = Math.min(width - 12, 660);
    const h = Math.min(PANEL_HEIGHT, height - 12);
    return { x: (width - w) / 2, y: height - h - 6, w, h };
  }

  private addPanelText(
    x: number,
    y: number,
    content: string,
    size: number,
    color: string,
    originX = 0,
    originY = 0,
    weight: "bold" | "normal" = "bold",
  ): Phaser.GameObjects.Text {
    const text = this.add
      .text(x, y, content, {
        fontFamily: FONT,
        fontSize: `${size}px`,
        color,
        fontStyle: weight,
        wordWrap: { width: 0, useAdvancedWrap: false },
      })
      .setOrigin(originX, originY);
    this.panelContainer.add(text);
    return text;
  }

  private addPanelButton(
    g: Phaser.GameObjects.Graphics,
    rect: { x: number; y: number; w: number; h: number },
    label: string,
    sublabel: string,
    action: PanelAction,
    options: { disabled?: boolean; primary?: boolean; danger?: boolean } = {},
  ) {
    const { disabled = false, primary = false, danger = false } = options;
    const fill = disabled ? 0x26332e : danger ? 0x6e2a2e : primary ? 0x2f6b4f : 0x1f4639;
    const border = disabled ? 0x3a4a43 : danger ? 0xe58a8a : primary ? 0xffd66b : 0x72b89d;
    g.fillStyle(fill, disabled ? 0.55 : 1);
    g.fillRoundedRect(rect.x, rect.y, rect.w, rect.h, 10);
    g.lineStyle(2, border, disabled ? 0.5 : 0.95);
    g.strokeRoundedRect(rect.x, rect.y, rect.w, rect.h, 10);
    const labelColor = disabled ? "#7d8c85" : danger ? "#ffe1e1" : "#fff6d9";
    const main = this.add
      .text(rect.x + rect.w / 2, rect.y + rect.h / 2 - (sublabel ? 9 : 0), label, {
        fontFamily: FONT,
        fontSize: `${rect.h >= 42 ? 15 : 13}px`,
        color: labelColor,
        fontStyle: "bold",
      })
      .setOrigin(0.5);
    this.panelContainer.add(main);
    if (sublabel) {
      const sub = this.add
        .text(rect.x + rect.w / 2, rect.y + rect.h / 2 + 11, sublabel, {
          fontFamily: FONT,
          fontSize: "11px",
          color: disabled ? "#6f7d77" : "#d6e6dd",
        })
        .setOrigin(0.5);
      this.panelContainer.add(sub);
    }
    this.panelButtons.push({ ...rect, action, disabled });
  }

  /** Small vector glyph shared by the build cards and side-docked rows. */
  private drawTowerGlyph(
    g: Phaser.GameObjects.Graphics,
    type: TowerType,
    cx: number,
    cy: number,
    r: number,
    color: number,
    accent: number,
    alpha = 1,
  ) {
    g.fillStyle(color, alpha);
    if (type === "archer") {
      g.fillTriangle(cx, cy - r * 1.15, cx - r, cy + r * 0.85, cx + r, cy + r * 0.85);
    } else if (type === "cannon") {
      g.fillCircle(cx, cy, r);
      g.fillStyle(0x1d130a, alpha);
      g.fillCircle(cx + r * 0.15, cy - r * 0.15, r * 0.38);
      g.lineStyle(Math.max(2, r * 0.38), accent, alpha);
      g.lineBetween(cx, cy, cx + r * 0.85, cy - r * 0.85);
    } else if (type === "frost") {
      g.fillCircle(cx, cy, r);
      g.lineStyle(Math.max(2, r * 0.18), accent, alpha);
      g.strokeCircle(cx, cy, r);
      g.lineStyle(Math.max(1.5, r * 0.16), 0xffffff, alpha * 0.85);
      g.lineBetween(cx - r * 0.6, cy, cx + r * 0.6, cy);
      g.lineBetween(cx, cy - r * 0.6, cx, cy + r * 0.6);
    } else {
      // Poison flask glyph.
      g.fillRoundedRect(cx - r * 0.3, cy - r * 1.25, r * 0.6, r * 0.9, r * 0.2);
      g.fillCircle(cx, cy + r * 0.3, r * 0.95);
      g.fillStyle(accent, alpha * 0.9);
      g.fillCircle(cx - r * 0.3, cy + r * 0.1, r * 0.27);
      g.fillCircle(cx + r * 0.32, cy + r * 0.5, r * 0.18);
    }
  }

  private towerExtraLine(type: TowerType, stats: TowerLevelStats): string {
    if (type === "archer") return `攻速 ${(1000 / stats.intervalMs).toFixed(1)}/秒`;
    if (type === "cannon") {
      return `溅射 ${stats.splashRadius} · 间隔 ${(stats.intervalMs / 1000).toFixed(1)}秒`;
    }
    if (type === "frost") {
      return `减速 ${Math.round(stats.slowFactor * 100)}% · ${(stats.slowDurationMs / 1000).toFixed(1)}秒`;
    }
    return `毒伤 ${stats.poisonDps}/秒 · 持续 ${(stats.poisonDurationMs / 1000).toFixed(1)}秒`;
  }

  private towerSideExtra(type: TowerType, stats: TowerLevelStats): string {
    const config = TOWERS[type];
    if (type === "archer") return `${config.tagline} · ${(1000 / stats.intervalMs).toFixed(1)} 次/秒`;
    if (type === "cannon") return `${config.tagline} · 溅射 ${stats.splashRadius}`;
    if (type === "frost") return `${config.tagline} · 减速 ${Math.round(stats.slowFactor * 100)}%`;
    return `${config.tagline} · 毒伤 ${stats.poisonDps}/秒×${(stats.poisonDurationMs / 1000).toFixed(1)}秒`;
  }

  private buildSpotPanel(spotIndex: number, previewType: TowerType) {
    const rect = this.panelFrame();
    this.panelRect = rect;
    const g = this.add.graphics();
    this.panelContainer.add(g);
    g.fillStyle(0x06130f, 0.95);
    g.fillRoundedRect(rect.x, rect.y, rect.w, rect.h, 16);
    g.lineStyle(2, 0x3d6b59, 0.9);
    g.strokeRoundedRect(rect.x, rect.y, rect.w, rect.h, 16);

    const spot = TOWER_SPOTS[spotIndex];
    const message = this.panelMessage && this.time.now <= this.panelMessageUntil ? this.panelMessage : "";
    this.addPanelText(
      rect.x + 14,
      rect.y + 9,
      spot.recommended ? "选择防御塔 · 推荐点位" : "选择防御塔",
      15,
      "#ffe9a8",
    );
    const towerCount = TOWER_TYPES.length;
    if (this.isSidePanel()) {
      this.addPanelText(
        rect.x + 14,
        rect.y + 32,
        message || "点击卡片建造 · 悬停预览射程",
        11,
        message ? "#ff9b8f" : "#9fb7ab",
        0,
        0,
        "normal",
      );
      const rowGap = 6;
      const topPad = 52;
      // Rows split the available height evenly for any number of tower types.
      const rowH = (rect.h - topPad - 8 - rowGap * (towerCount - 1)) / towerCount;
      const showExtra = rowH >= 66;
      TOWER_TYPES.forEach((type, index) => {
        const config = TOWERS[type];
        const stats = config.levels[0];
        const affordable = this.state.gold >= stats.cost;
        const active = previewType === type;
        const x = rect.x + 10;
        const y = rect.y + topPad + index * (rowH + rowGap);
        const w = rect.w - 20;
        g.fillStyle(active ? 0x1b4a3b : 0x123329, affordable ? 1 : 0.55);
        g.fillRoundedRect(x, y, w, rowH, 12);
        g.lineStyle(active ? 3 : 2, active ? 0xffd66b : affordable ? config.accent : 0x44564f, affordable ? 0.95 : 0.5);
        g.strokeRoundedRect(x, y, w, rowH, 12);
        const glyphR = Math.min(14, Math.max(9, rowH * 0.22));
        this.drawTowerGlyph(
          g,
          type,
          x + 26,
          y + rowH / 2,
          glyphR,
          config.color,
          config.accent,
          affordable ? 1 : 0.5,
        );
        this.addPanelText(x + 50, y + (showExtra ? 7 : 6), config.name, 15, affordable ? "#fff6dd" : "#90a199");
        this.addPanelText(x + w - 10, y + (showExtra ? 8 : 7), `${stats.cost} 金`, 13, affordable ? "#ffd66b" : "#d98880", 1, 0);
        this.addPanelText(
          x + 50,
          y + (showExtra ? 28 : 29),
          `伤害 ${stats.damage} · 射程 ${stats.range} · 间隔 ${(stats.intervalMs / 1000).toFixed(1)}秒`,
          11,
          "#d9e8e0",
          0,
          0,
          "normal",
        );
        if (showExtra) {
          this.addPanelText(
            x + 50,
            y + 46,
            this.towerSideExtra(type, stats),
            11,
            type === "poison" ? "#bdf08f" : "#a9c4b6",
            0,
            0,
            "normal",
          );
        }
        this.panelButtons.push({
          x,
          y,
          w,
          h: rowH,
          action: { kind: "build", type },
          disabled: !affordable,
        });
      });
      return;
    }
    this.addPanelText(
      rect.x + rect.w - 14,
      rect.y + 9,
      message || "点击卡片建造（悬停预览射程）",
      12,
      message ? "#ff9b8f" : "#9fb7ab",
      1,
      0,
      "normal",
    );

    const gap = 8;
    const padding = 10;
    const availW = rect.w - padding * 2;
    // Four cards side by side need >= 128px each; on narrow screens fall back
    // to a 2x2 grid so every card stays legible and tappable.
    let cols = towerCount;
    if ((availW - gap * (cols - 1)) / cols < 128) cols = Math.min(towerCount, 2);
    const rows = Math.ceil(towerCount / cols);
    const cardW = (availW - gap * (cols - 1)) / cols;
    const rowGap = 6;
    const cardY = rect.y + 38;
    const cardH = (rect.h - 48 - rowGap * (rows - 1)) / rows;
    const shortCard = cardH < 100;
    TOWER_TYPES.forEach((type, index) => {
      const config = TOWERS[type];
      const stats = config.levels[0];
      const affordable = this.state.gold >= stats.cost;
      const active = previewType === type;
      const x = rect.x + padding + (index % cols) * (cardW + gap);
      const y = cardY + Math.floor(index / cols) * (cardH + rowGap);
      g.fillStyle(active ? 0x1b4a3b : 0x123329, affordable ? 1 : 0.55);
      g.fillRoundedRect(x, y, cardW, cardH, 12);
      g.lineStyle(active ? 3 : 2, active ? 0xffd66b : affordable ? config.accent : 0x44564f, affordable ? 0.95 : 0.5);
      g.strokeRoundedRect(x, y, cardW, cardH, 12);
      const extraColor = type === "poison" ? "#bdf08f" : "#a9c4b6";
      if (shortCard) {
        // 2x2 compact card: glyph left, three text rows right.
        this.drawTowerGlyph(g, type, x + 24, y + cardH / 2, 11, config.color, config.accent, affordable ? 1 : 0.5);
        this.addPanelText(x + 44, y + 6, config.name, 13, affordable ? "#fff6dd" : "#90a199");
        this.addPanelText(x + cardW - 8, y + 7, `${stats.cost} 金`, 12, affordable ? "#ffd66b" : "#d98880", 1, 0);
        this.addPanelText(
          x + 44,
          y + 25,
          `伤害 ${stats.damage} · 射程 ${stats.range}`,
          10,
          "#d9e8e0",
          0,
          0,
          "normal",
        );
        this.addPanelText(
          x + 44,
          y + 40,
          this.towerSideExtra(type, stats),
          10,
          extraColor,
          0,
          0,
          "normal",
        );
      } else {
        const compact = cardW < 125;
        this.drawTowerGlyph(g, type, x + 22, y + 24, 13, config.color, config.accent, affordable ? 1 : 0.5);
        this.addPanelText(x + 42, y + 9, config.name, compact ? 14 : 16, affordable ? "#fff6dd" : "#90a199");
        this.addPanelText(x + 42, y + 28, `${stats.cost} 金`, 13, affordable ? "#ffd66b" : "#d98880");
        this.addPanelText(x + 10, y + 46, config.tagline, compact ? 10 : 11, "#b8cfc3", 0, 0, "normal");
        this.addPanelText(
          x + 10,
          y + 64,
          `伤害 ${stats.damage} · 射程 ${stats.range}`,
          compact ? 10 : 11,
          "#d9e8e0",
          0,
          0,
          "normal",
        );
        this.addPanelText(x + 10, y + 82, this.towerExtraLine(type, stats), compact ? 10 : 11, extraColor, 0, 0, "normal");
      }
      // Hidden hit area for this card (whole card is a button).
      this.panelButtons.push({
        x,
        y,
        w: cardW,
        h: cardH,
        action: { kind: "build", type },
        disabled: !affordable,
      });
    });
  }

  private buildTowerPanel(tower: TowerState) {
    const rect = this.panelFrame();
    this.panelRect = rect;
    const g = this.add.graphics();
    this.panelContainer.add(g);
    g.fillStyle(0x06130f, 0.95);
    g.fillRoundedRect(rect.x, rect.y, rect.w, rect.h, 16);
    g.lineStyle(2, 0x3d6b59, 0.9);
    g.strokeRoundedRect(rect.x, rect.y, rect.w, rect.h, 16);

    const config = TOWERS[tower.type];
    const stats = towerStats(tower.type, tower.level);
    const next = tower.level < MAX_TOWER_LEVEL ? config.levels[tower.level] : null;
    const upgradePrice = upgradeCost(tower);
    const refund = sellRefund(tower);

    this.addPanelText(
      rect.x + 14,
      rect.y + 9,
      `${config.name} · Lv.${tower.level}${tower.level >= MAX_TOWER_LEVEL ? "（已满级）" : ""}`,
      16,
      "#ffe9a8",
    );
    this.addPanelText(
      rect.x + rect.w - 14,
      rect.y + 9,
      "点空白处关闭",
      12,
      "#9fb7ab",
      1,
      0,
      "normal",
    );

    const statLine = (s: typeof stats) =>
      `伤害 ${s.damage} · 射程 ${s.range} · 间隔 ${(s.intervalMs / 1000).toFixed(2)}秒` +
      (s.splashRadius > 0 ? ` · 范围 ${s.splashRadius}` : "") +
      (s.slowFactor > 0 ? ` · 减速 ${Math.round(s.slowFactor * 100)}%/${(s.slowDurationMs / 1000).toFixed(1)}秒` : "") +
      (s.poisonDps > 0 ? ` · 毒伤 ${s.poisonDps}/秒×${(s.poisonDurationMs / 1000).toFixed(1)}秒` : "");
    const narrow = rect.w < 540;
    const message = this.panelMessage && this.time.now <= this.panelMessageUntil ? this.panelMessage : "";
    const infoSize = narrow ? 11 : 13;
    if (narrow) {
      this.addPanelText(rect.x + 14, rect.y + 36, `当前：${statLine(stats)}`, infoSize, "#e7f2ec", 0, 0, "normal");
      if (next && upgradePrice !== null) {
        this.addPanelText(rect.x + 14, rect.y + 56, `升级后：${statLine(next)}`, infoSize, "#a9e6c0", 0, 0, "normal");
      } else {
        this.addPanelText(rect.x + 14, rect.y + 56, "已达到最高等级，出售按投入的 70% 返还。", infoSize, "#a9e6c0", 0, 0, "normal");
      }
      if (message) {
        this.addPanelText(rect.x + 14, rect.y + 76, message, 11, "#ff9b8f", 0, 0, "normal");
      }
      const gap = 8;
      const totalW = rect.w - 24;
      const upgradeW = Math.round(totalW * 0.62);
      const upgradeDisabled = !next || upgradePrice === null || this.state.gold < (upgradePrice ?? 0);
      const upgradeLabel = next && upgradePrice !== null ? `升级 Lv.${tower.level + 1}` : "已满级";
      const upgradeSub =
        next && upgradePrice !== null
          ? this.state.gold < upgradePrice
            ? `需要 ${upgradePrice} 金（金币不足）`
            : `${upgradePrice} 金`
          : "无需升级";
      this.addPanelButton(
        g,
        { x: rect.x + 12, y: rect.y + 98, w: upgradeW, h: 54 },
        upgradeLabel,
        upgradeSub,
        { kind: "upgrade", towerId: tower.id },
        { disabled: upgradeDisabled, primary: true },
      );
      this.addPanelButton(
        g,
        { x: rect.x + 12 + upgradeW + gap, y: rect.y + 98, w: totalW - upgradeW - gap, h: 54 },
        `出售 +${refund}`,
        "返还 70%",
        { kind: "sell", towerId: tower.id },
        { danger: true },
      );
      return;
    }

    this.addPanelText(rect.x + 14, rect.y + 40, `当前：${statLine(stats)}`, infoSize, "#e7f2ec", 0, 0, "normal");
    if (next && upgradePrice !== null) {
      this.addPanelText(rect.x + 14, rect.y + 62, `升级后：${statLine(next)}`, infoSize, "#a9e6c0", 0, 0, "normal");
    } else {
      this.addPanelText(rect.x + 14, rect.y + 62, "已达到最高等级", infoSize, "#a9e6c0", 0, 0, "normal");
    }
    this.addPanelText(
      rect.x + 14,
      rect.y + 86,
      `已投入 ${tower.invested} 金 · 累计伤害 ${tower.damageDealt} · 击杀 ${tower.kills}`,
      12,
      "#9fb7ab",
      0,
      0,
      "normal",
    );
    if (message) {
      this.addPanelText(rect.x + 14, rect.y + 108, message, 12, "#ff9b8f", 0, 0, "normal");
    } else {
      this.addPanelText(
        rect.x + 14,
        rect.y + 108,
        next
          ? tower.type === "poison"
            ? "升级会提升伤害、射程与持续毒伤。"
            : "升级会提升伤害、射程与攻速。"
          : "满级塔出售按总投入的 70% 返还。",
        12,
        "#7f9a8d",
        0,
        0,
        "normal",
      );
    }

    const btnW = Math.min(200, rect.w * 0.36);
    const btnX = rect.x + rect.w - 12 - btnW;
    const btnH = 46;
    const upgradeDisabled = !next || upgradePrice === null || this.state.gold < (upgradePrice ?? 0);
    const upgradeLabel = next && upgradePrice !== null ? `升级 Lv.${tower.level + 1}` : "已满级";
    const upgradeSub =
      next && upgradePrice !== null
        ? this.state.gold < upgradePrice
          ? `需要 ${upgradePrice} 金（金币不足）`
          : `${upgradePrice} 金`
        : "无需升级";
    this.addPanelButton(
      g,
      { x: btnX, y: rect.y + 14, w: btnW, h: btnH },
      upgradeLabel,
      upgradeSub,
      { kind: "upgrade", towerId: tower.id },
      { disabled: upgradeDisabled, primary: true },
    );
    this.addPanelButton(
      g,
      { x: btnX, y: rect.y + 14 + btnH + 8, w: btnW, h: btnH },
      `出售 +${refund} 金`,
      `返还投入 ${tower.invested} 的 70%`,
      { kind: "sell", towerId: tower.id },
      { danger: true },
    );
  }

  // ---------------------------------------------------------------- pause

  private layoutPauseOverlay() {
    this.drawPauseOverlay();
  }

  private drawPauseOverlay() {
    const width = Math.max(1, this.scale.width);
    const height = Math.max(1, this.scale.height);
    this.pauseOverlay.removeAll(true);
    this.pauseOverlay.setVisible(this.paused);
    if (!this.paused) return;
    const g = this.add.graphics();
    g.fillStyle(0x03100c, 0.62);
    g.fillRect(0, 0, width, height);
    this.pauseOverlay.add(g);
    const cardW = Math.min(340, width - 40);
    const cardH = 132;
    const cardX = (width - cardW) / 2;
    const cardY = (height - cardH) / 2;
    g.fillStyle(0x0b241d, 0.96);
    g.fillRoundedRect(cardX, cardY, cardW, cardH, 18);
    g.lineStyle(2, 0xffd66b, 0.85);
    g.strokeRoundedRect(cardX, cardY, cardW, cardH, 18);
    const title = this.add
      .text(width / 2, cardY + 44, "已暂停", {
        fontFamily: FONT,
        fontSize: "26px",
        color: "#ffe9a8",
        fontStyle: "bold",
      })
      .setOrigin(0.5);
    const hint = this.add
      .text(width / 2, cardY + 86, "点击顶部「继续」恢复战斗", {
        fontFamily: FONT,
        fontSize: "14px",
        color: "#c7d9cf",
      })
      .setOrigin(0.5);
    this.pauseOverlay.add([title, hint]);
  }
}
