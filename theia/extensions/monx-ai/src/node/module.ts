import {
  ContainerModule,
  inject,
  injectable,
} from "@theia/core/shared/inversify";
import { ConnectionContainerModule } from "@theia/core/lib/node/messaging/connection-container-module";
import { OpenAiLanguageModelsManager } from "@theia/ai-openai/lib/common";
import { MonxAi, MONX_AI_PATH } from "monx-ai/lib/common/protocol";
import { resolve } from "node:path";
import { serverEnvironment } from "../../../../../server/environment";
@injectable()
class GatewayConnection implements MonxAi {
  @inject(OpenAiLanguageModelsManager)
  protected readonly manager!: OpenAiLanguageModelsManager;
  async configure() {
    const env = serverEnvironment(
      resolve(process.env.MONX_PROJECT_ROOT!),
      "development",
    );
    // The chat answers through Minra (Azure, over SAP's /sap/bc/ymonx relay); a Theia language model is
    // registered only when a MONX AI gateway is configured.
    const key = env.MONX_AI_GATEWAY_KEY;
    const model = env.MONX_AI_MODEL;
    const url = env.MONX_AI_GATEWAY_URL;
    if (!key || !model || !url)
      return { configured: false, modelName: "Minra · Azure (SAP üzerinden)", adapter: "gateway" as const };
    if (new URL(url).protocol !== "https:")
      throw new Error("Model bağlantısı HTTPS olmalı.");
    await this.manager.createOrUpdateLanguageModels({
      id: "monx-coder",
      model,
      url,
      apiKey: key,
      apiVersion: undefined,
      maxRetries: 1,
      useResponseApi: false,
      enableStreaming: true,
      developerMessageSettings: "system",
      supportsStructuredOutput: false,
    });
    return {
      configured: true,
      modelName: "MONX AI Gateway",
      adapter: "gateway" as const,
    };
  }
}
const connection = ConnectionContainerModule.create(
  ({ bind, bindBackendService }) => {
    bind(MonxAi).to(GatewayConnection).inSingletonScope();
    bindBackendService(MONX_AI_PATH, MonxAi);
  },
);
export default new ContainerModule((bind) =>
  bind(ConnectionContainerModule).toConstantValue(connection),
);
