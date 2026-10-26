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
    const gateway = !!env.MONX_AI_GATEWAY_URL;
    const key = gateway ? env.MONX_AI_GATEWAY_KEY : env.NVIDIA_API_KEY;
    const model = gateway ? env.MONX_AI_MODEL : env.NVIDIA_MODEL;
    const url = gateway ? env.MONX_AI_GATEWAY_URL : env.NVIDIA_BASE_URL;
    if (!key || !model || !url)
      return {
        configured: false,
        modelName: "Model yapılandırılmadı",
        adapter: gateway
          ? ("gateway" as const)
          : ("development-provider" as const),
      };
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
      modelName: gateway ? "MONX AI Gateway" : "NVIDIA Nemotron · geliştirme",
      adapter: gateway
        ? ("gateway" as const)
        : ("development-provider" as const),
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
