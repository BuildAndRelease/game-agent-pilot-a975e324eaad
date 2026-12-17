export function isPreviewMode(location: LocatorInput): boolean {
  return (
    location.pathname.startsWith("/preview/") ||
    new URLSearchParams(location.search).get("preview") === "1"
  );
}

export interface GameLocator {
  gameID: string;
  releaseID?: string;
}

interface LocatorInput {
  pathname: string;
  search: string;
}

function decoded(value: string | null): string {
  return value ? decodeURIComponent(value.trim()) : "";
}

export function readGameLocator(location: LocatorInput): GameLocator {
  const params = new URLSearchParams(location.search);
  const gamePath = location.pathname.match(/\/games\/([^/]+)\/?$/);
  const gameID = decoded(params.get("game_id")) || decoded(gamePath?.[1] ?? null);
  const releaseID = decoded(params.get("release_id"));
  if (!gameID) {
    throw new Error("缺少 game_id，无法定位游戏");
  }
  return { gameID, ...(releaseID ? { releaseID } : {}) };
}
