import {
  ContainerModule,
  inject,
  injectable,
} from "@theia/core/shared/inversify";
import {
  CommandContribution,
  CommandRegistry,
  MessageService,
} from "@theia/core";
import { MonxCodeContext } from "monx-ai/lib/browser/bridge";
import { validateLocal } from "../../../../../src/domain";
@injectable()
class ManifestContribution implements CommandContribution {
  @inject(MonxCodeContext) protected readonly context!: MonxCodeContext;
  @inject(MessageService) protected readonly messages!: MessageService;
  registerCommands(commands: CommandRegistry) {
    commands.registerCommand(
      {
        id: "monx.agents.validateManifest",
        label: "MONX: Ajan manifestini doğrula",
      },
      {
        isEnabled: () => this.context.workspace?.mode === "agent",
        execute: () => {
          const ws = this.context.workspace;
          if (!ws) return;
          const issues = validateLocal(ws).filter(
            (item) => item.path === "monx.agent.yaml",
          );
          return issues.length
            ? this.messages.warn(issues.map((item) => item.message).join("\n"))
            : this.messages.info(
                "Manifest yerel şema kontrollerinden geçti. Çalıştırma ve yayın testi yapılmadı.",
              );
        },
      },
    );
  }
}
export default new ContainerModule((bind) =>
  bind(CommandContribution).to(ManifestContribution).inSingletonScope(),
);
