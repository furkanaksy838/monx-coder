import { injectable } from "@theia/core/shared/inversify";
import { ApplicationShell } from "@theia/core/lib/browser/shell/application-shell";
import type { Layout } from "@theia/core/lib/browser/widgets/widget";
import { AIChatContribution } from "@theia/ai-chat-ui/lib/browser/ai-chat-ui-contribution";
import type { OpenViewArguments } from "@theia/core/lib/browser/shell/view-contribution";
import type { ChatViewWidget } from "@theia/ai-chat-ui/lib/browser/chat-view-widget";
import {AICustomAgentsFrontendApplicationContribution} from '@theia/ai-chat/lib/browser/custom-agent-frontend-application-contribution';
import type {CommandRegistry} from '@theia/core';
import { ChatInputPasteContribution } from "@theia/ai-chat-ui/lib/browser/chat-input-paste-contribution";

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
 * Ctrl+V in the chat input is the browser's own paste, never a command (24 Nov 2026). Theia's chat binds
 * ctrlcmd+v to a command that reads the clipboard with the async Clipboard API (a permission prompt, refused on
 * many machines) and then falls back to document.execCommand("paste"), which browsers ignore: nothing was pasted.
 * Theia itself leaves ctrlcmd+v unbound in browsers for this reason. monX Coder's editors use the textarea input
 * (editContext off, module.tsx), so the native paste event reaches them; a pasted screenshot is turned into an
 * image chip by the paste listener in chat-input-extras. The command stays for menus; only the key is not bound.
 */
@injectable()
export class MonxChatPaste extends ChatInputPasteContribution {
  registerKeybindings(): void {
    /* no ctrlcmd+v: the native paste event does it without a clipboard permission */
  }
}
