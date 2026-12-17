import type { H5PublicAuth } from "./types";

interface SDKResponse<T = unknown> {
  code?: number;
  desc?: string;
  msg?: string;
  result?: { data?: T };
}

interface MSWebSDK {
  init(options: {
    app_id: string;
    app_key: string;
    app_public_key: string;
    channel_id: string;
    localTokenKey?: string;
    baseUrl: string;
  }): void;
  getPhoneCode(input: { phone: string }): Promise<SDKResponse>;
  mobileAndCodeLogin(input: {
    mobile: string;
    mobileVerifyCode: string;
  }): Promise<SDKResponse<{ accessToken?: string; token?: string }>>;
  getToken?(): string;
  logout?(): void;
}

declare global {
  interface Window {
    MSWEBSDK?: MSWebSDK;
  }
}

const SDK_VERSION = "0.4.29";
const SDK_ORIGIN = "https://ms-fb-cdp-store.gxpan.cn";
const GATEWAYS = {
  test: "https://fat-webadmin-ms.gxpan.cn/test-public-gateway",
  prod: "https://pub-gw.uu.cc/public-gateway",
} as const;

let sdkPromise: Promise<MSWebSDK> | undefined;

function normalizeToken(value: string): string {
  return value.replace(/^bearer\s+/i, "").trim();
}

function loadScript(version: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      "script[data-game-agent-ms-sdk]",
    );
    if (existing) {
      if (existing.dataset.loaded === "true") resolve();
      else {
        existing.addEventListener("load", () => resolve(), { once: true });
        existing.addEventListener(
          "error",
          () => reject(new Error("登录 SDK 加载失败")),
          { once: true },
        );
      }
      return;
    }
    const script = document.createElement("script");
    script.src = `${SDK_ORIGIN}/mssdk/ov-mssdk-web-${version}.min.js`;
    script.async = true;
    script.dataset.gameAgentMsSdk = "true";
    script.addEventListener(
      "load",
      () => {
        script.dataset.loaded = "true";
        resolve();
      },
      { once: true },
    );
    script.addEventListener(
      "error",
      () => reject(new Error("登录 SDK 加载失败，请检查网络")),
      { once: true },
    );
    document.head.append(script);
  });
}

async function loadSDK(auth: H5PublicAuth): Promise<MSWebSDK> {
  if (auth.provider !== "ms-web-sdk" || auth.sdk_version !== SDK_VERSION) {
    throw new Error("活动配置了不受支持的登录 SDK");
  }
  if (!sdkPromise) {
    sdkPromise = loadScript(auth.sdk_version).then(() => {
      if (!window.MSWEBSDK) throw new Error("登录 SDK 未正确加载");
      return window.MSWEBSDK;
    });
  }
  const sdk = await sdkPromise;
  // Callers provide env only. The adapter owns the gateway mapping required by
  // ms-web-sdk 0.4.29, so game code never accepts or supplies an arbitrary URL.
  sdk.init({
    app_id: auth.app_id,
    app_key: auth.app_key,
    app_public_key: auth.app_public_key,
    channel_id: auth.channel_id,
    localTokenKey: `game-agent:ms-token:${auth.env}:${auth.app_id}`,
    baseUrl: GATEWAYS[auth.env],
  });
  return sdk;
}

function providerMessage(response: SDKResponse, fallback: string): string {
  return response.msg || response.desc || fallback;
}

export class LoginSDK {
  private constructor(
    private readonly sdk: MSWebSDK,
    private readonly tokenKey: string,
  ) {}

  static async create(auth: H5PublicAuth): Promise<LoginSDK> {
    return new LoginSDK(
      await loadSDK(auth),
      `game-agent:ms-token:${auth.env}:${auth.app_id}`,
    );
  }

  existingToken(): string {
    const stored = localStorage.getItem(`ms-web_${this.tokenKey}`) || "";
    return normalizeToken(stored || this.sdk.getToken?.() || "");
  }

  async sendCode(phone: string): Promise<void> {
    const response = await this.sdk.getPhoneCode({ phone });
    if (response.code !== 0) {
      throw new Error(providerMessage(response, "验证码发送失败"));
    }
  }

  async login(phone: string, code: string): Promise<string> {
    const response = await this.sdk.mobileAndCodeLogin({
      mobile: phone,
      mobileVerifyCode: code,
    });
    if (response.code !== 0) {
      throw new Error(providerMessage(response, "登录失败，请检查验证码"));
    }
    const token = normalizeToken(
      response.result?.data?.accessToken ||
        response.result?.data?.token ||
        this.sdk.getToken?.() ||
        "",
    );
    if (!token) throw new Error("登录未返回有效凭证");
    return token;
  }

  logout(): void {
    try {
      this.sdk.logout?.();
    } catch {
      // Platform session revocation and local token removal still run below.
    }
    localStorage.removeItem(`ms-web_${this.tokenKey}`);
  }
}
