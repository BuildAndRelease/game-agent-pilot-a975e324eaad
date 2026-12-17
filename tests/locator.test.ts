import { describe, expect, it } from "vitest";
import { isPreviewMode, readGameLocator } from "../src/platform/locator";

describe("game locator", () => {
  it("reads the stable direct game path", () => {
    expect(readGameLocator({ pathname: "/games/g2/", search: "" })).toEqual({
      gameID: "g2",
    });
  });

  it("ignores legacy activity parameters", () => {
    expect(
      readGameLocator({
        pathname: "/games/g2/",
        search: "?game_id=g2&activity_id=a1&release_id=r1",
      }),
    ).toEqual({ gameID: "g2", releaseID: "r1" });
  });

  it("detects platform preview routes and explicit preview mode", () => {
    expect(
      isPreviewMode({
        pathname: "/preview/games/g1/workspaces/w1/builds/b1/",
        search: "",
      }),
    ).toBe(true);
    expect(
      isPreviewMode({ pathname: "/game-template/", search: "?preview=1" }),
    ).toBe(true);
    expect(isPreviewMode({ pathname: "/game-template/", search: "" })).toBe(false);
  });

  it("rejects a page without any game locator", () => {
    expect(() =>
      readGameLocator({ pathname: "/game-template/", search: "" }),
    ).toThrow("无法定位游戏");
  });
});
