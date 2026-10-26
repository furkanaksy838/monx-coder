import { injectable } from "@theia/core/shared/inversify";
import { ApplicationShell } from "@theia/core/lib/browser/shell/application-shell";
import type { Layout } from "@theia/core/lib/browser/widgets/widget";
import { AIChatContribution } from "@theia/ai-chat-ui/lib/browser/ai-chat-ui-contribution";
import type { OpenViewArguments } from "@theia/core/lib/browser/shell/view-contribution";
import type { ChatViewWidget } from "@theia/ai-chat-ui/lib/browser/chat-view-widget";
import {AICustomAgentsFrontendApplicationContribution} from '@theia/ai-chat/lib/browser/custom-agent-frontend-application-contribution';
import type {CommandRegistry} from '@theia/core';
import { CommonCommands } from "@theia/core/lib/browser/common-commands";
import { ChatInputPasteContribution } from "@theia/ai-chat-ui/lib/browser/chat-input-paste-contribution";
import { ImageContextVariable } from "@theia/ai-chat/lib/common/image-context-variable";
import { base64 } from "./chat-input-extras";

/**
 * MONX is the product shell. Its Fiori header, explorer and panes own layout; Theia's status bar
 * and the main area's tab strip are not shown (monX Coder has its own status line and tabs).
 */
@injectable()
export class MonxApplicationShell extends ApplicationShell {
  protected createLayout(): Layout {
    this.mainPanel.mode = "single-document";
    this.addClass("monx-shell");
    return this.createBoxLayout([this.mainPanel], [1], {
      direction: "top-to-bottom",
      spacing: 0,
    });
  }
}
@injectable()
export class EmbeddedChatContribution extends AIChatContribution {
  async initializeLayout(): Promise<void> {
    /* Fiori chat-slot owns attachment. */
  }
  async openView(
    options: Partial<OpenViewArguments> = {},
  ): Promise<ChatViewWidget> {
    const widget = await this.widget;
    if (options.activate) widget.activate();
    return widget;
  }
  async closeView(): Promise<ChatViewWidget | undefined> {
    return this.tryGetWidget();
  }
}
/** MONX agents are registered by monx-ai; do not scan the host's config disk. */
@injectable()
export class MonxCustomAgentContribution extends AICustomAgentsFrontendApplicationContribution {
  onStart():void{}
  registerCommands(_commands:CommandRegistry):void{}
}
/**
 * Ctrl+V in the chat input: a screenshot becomes an image chip with a preview (as the paperclip does),
 * not Theia's "#imageContext:pasted_image" text. Anything else is pasted as usual.
 */
@injectable()
export class MonxChatPaste extends ChatInputPasteContribution {
  private pasted = 0;
  protected async execute(): Promise<void> {
    const widget = this.chatInputFocusService.getFocused();
    if (!widget) return;
    const images: Blob[] = [];
    try {
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((t) => t === "image/png" || t === "image/jpeg");
        if (type) images.push(await item.getType(type));
      }
    } catch {
      /* no clipboard permission or no image: plain paste below */
    }
    if (!images.length) {
      await this.commandRegistry.executeCommand(CommonCommands.PASTE.id);
      return;
    }
    for (const image of images) {
      const extension = image.type === "image/jpeg" ? "jpg" : "png";
      widget.addContext(
        ImageContextVariable.createRequest({
          name: `ekran_goruntusu_${++this.pasted}.${extension}`,
          data: await base64(image),
          mimeType: image.type,
        }),
      );
    }
  }
}
