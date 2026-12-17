export type GameAssetFile = {
  path: string;
  size_bytes: number;
  sha256: string;
  media_type: string;
  url: string;
};

export type GameAssetEntry = {
  id: string;
  asset_uri: string;
  aliases?: string[];
  filename: string;
  media_type: string;
  primary_path?: string;
  files: GameAssetFile[];
};

type AssetManifest = {
  manifest_version: number;
  assets: GameAssetEntry[];
};

let entries = new Map<string, GameAssetEntry>();
let sourceEntries = new Map<string, { path: string; media_type: string }>();
let loaded: Promise<void> | undefined;

function manifestURL(): string {
  return new URL("assets/game-assets.json", document.baseURI).href;
}

export const GameAssets = {
  async load(): Promise<void> {
    if (!loaded) {
      loaded = (async () => {
        const response = await fetch(manifestURL(), {
          credentials: "same-origin",
          cache: "no-store",
        });
        if (response.ok) {
          const manifest = (await response.json()) as AssetManifest;
          if (
            manifest.manifest_version !== 1 ||
            !Array.isArray(manifest.assets)
          ) {
            throw new Error("游戏素材清单格式无效");
          }
          const next = new Map<string, GameAssetEntry>();
          for (const entry of manifest.assets) {
            next.set(entry.id, entry);
            next.set(entry.asset_uri, entry);
            for (const alias of entry.aliases ?? []) next.set(alias, entry);
          }
          entries = next;
        } else if (response.status !== 404) {
          throw new Error("游戏素材清单读取失败");
        }
        try {
          const sourceResponse = await fetch(
            new URL("assets/assets.manifest.json", document.baseURI).href,
            { credentials: "same-origin", cache: "no-store" },
          );
          if (sourceResponse.ok) {
            const source = (await sourceResponse.json()) as {
              version?: number;
              assets?: Array<{
                id?: string;
                path?: string;
                media_type?: string;
                files?: Array<{ path?: string; media_type?: string }>;
              }>;
            };
            if (source.version === 1 && Array.isArray(source.assets)) {
              for (const item of source.assets) {
                if (!item.id || !item.path) continue;
                sourceEntries.set(item.id, {
                  path: item.path,
                  media_type: item.media_type || "",
                });
              }
            }
          }
        } catch {
          // Source manifest is only needed for assets generated in the current run.
        }
      })();
    }
    return loaded;
  },

  get(idOrURI: string): GameAssetEntry | undefined {
    return entries.get(idOrURI);
  },

  url(idOrURI: string, path?: string): string {
    const entry = entries.get(idOrURI);
    if (!entry) {
      const source = sourceEntries.get(idOrURI);
      if (source) {
        const relative = source.path.startsWith("public/assets/generated/")
          ? source.path.slice("public/assets/generated/".length)
          : source.path.replace(/^public\//, "");
        return new URL(`assets/generated/${relative}`, document.baseURI).href;
      }
      throw new Error(`未知游戏素材：${idOrURI}`);
    }
    const target = path || entry.primary_path || entry.files[0]?.path;
    const file = entry.files.find((item) => item.path === target);
    if (!file) throw new Error(`素材 ${idOrURI} 缺少文件 ${target}`);
    return file.url;
  },

  files(idOrURI: string): GameAssetFile[] {
    return entries.get(idOrURI)?.files ?? [];
  },
};
