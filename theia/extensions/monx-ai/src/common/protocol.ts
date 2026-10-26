export const MonxAi = Symbol.for("monx.ai");
export const MONX_AI_PATH = "/services/monx/ai";
export interface MonxAi {
  configure(): Promise<{
    configured: boolean;
    modelName: string;
    adapter: "gateway" | "development-provider";
  }>;
}
