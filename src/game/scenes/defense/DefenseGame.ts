import Phaser from "phaser";
import { DefenseScene, type DefenseCallbacks } from "./DefenseScene";

export type { DefenseCallbacks, HudSnapshot } from "./DefenseScene";

/**
 * Thin Phaser bootstrap for the tower defense scene.
 * The canvas always fills its parent; the scene fits the 16:9 map inside.
 */
export class DefenseGame {
  private readonly game: Phaser.Game;
  private readonly scene: DefenseScene;
  private ready = false;
  private pendingBegin = false;

  constructor(parent: HTMLElement, callbacks: DefenseCallbacks) {
    this.scene = new DefenseScene({
      ...callbacks,
      onReady: () => {
        this.ready = true;
        if (this.pendingBegin) {
          this.pendingBegin = false;
          this.scene.begin();
        }
        callbacks.onReady();
      },
    });
    this.game = new Phaser.Game({
      type: Phaser.AUTO,
      parent,
      width: Math.max(1, parent.clientWidth),
      height: Math.max(1, parent.clientHeight),
      backgroundColor: "#07130f",
      scene: [this.scene],
      scale: {
        mode: Phaser.Scale.RESIZE,
        autoCenter: Phaser.Scale.NO_CENTER,
      },
      render: { antialias: true, pixelArt: false },
    });
  }

  isReady() {
    return this.ready;
  }

  begin() {
    // Phaser creates the scene asynchronously; queue a begin requested during startup.
    if (!this.ready) {
      this.pendingBegin = true;
      return;
    }
    this.scene.begin();
  }

  setSpeed(speed: 1 | 2) {
    this.scene.setSpeed(speed);
  }

  togglePause() {
    this.scene.togglePause();
  }

  setPaused(paused: boolean) {
    this.scene.setPaused(paused);
  }

  startWave() {
    this.scene.startWave();
  }

  refreshLayout() {
    if (this.ready) this.scene.refreshLayout();
  }

  debugFinish(won: boolean) {
    if (this.ready) this.scene.debugFinish(won);
  }

  debugGeometry() {
    return this.ready ? this.scene.debugGeometry() : null;
  }

  destroy() {
    this.game.destroy(true);
  }
}
