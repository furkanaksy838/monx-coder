import React, { useState } from "react";
import { inject, injectable } from "@theia/core/shared/inversify";
import type { ChatResponsePartRenderer } from "@theia/ai-chat-ui/lib/browser/chat-response-part-renderer";
import type { ResponseNode } from "@theia/ai-chat-ui/lib/browser/chat-tree-view/chat-view-tree-widget";
import type { ChatResponseContent } from "@theia/ai-chat";
import { ChatService } from "@theia/ai-chat";
import { ThemeProvider } from "@ui5/webcomponents-react/ThemeProvider";
import { MonxSap } from "monx-sap/lib/common/protocol";
import type { MonxPlanContent } from "monx-ai/lib/browser/bridge";
import { createHttpServices } from "../../../../src/http-services";
import type { DeveloperServices } from "../../../../src/contracts";
import { PlanCard } from "../../../../src/PlanCard";
import { planApprovalText } from "../../../../src/PlanDialog";
import { rememberPackage } from "../../../../src/PackagePicker";

/** "Bu görev için hatırla": the package of a chat session, until the browser tab closes. */
const rememberedKey = (sessionId: string) => `monx.planPackage.${sessionId}`;
function remembered(sessionId: string): string {
  try {
    return sessionStorage.getItem(rememberedKey(sessionId)) || "";
  } catch {
    return "";
  }
}
function remember(sessionId: string, pkg: string | null) {
  try {
    if (pkg) sessionStorage.setItem(rememberedKey(sessionId), pkg);
    else sessionStorage.removeItem(rememberedKey(sessionId));
  } catch {
    /* storage off: nothing to remember */
  }
}

/**
 * The monX chat cards (26 Nov 2026): the object plan renders as a card in the chat answer instead of a window over
 * the editor. Onayla, Reddet and Revize answer in the same conversation; the card then shrinks to one line.
 */
@injectable()
export class MonxChatCardRenderer implements ChatResponsePartRenderer<ChatResponseContent> {
  @inject(ChatService) protected readonly chat!: ChatService;
  @inject(MonxSap) protected readonly sap!: MonxSap;
  private services?: DeveloperServices;

  canHandle(content: ChatResponseContent): number {
    return content.kind === "monx-plan" ? 100 : -1;
  }

  render(content: ChatResponseContent, node: ResponseNode): React.ReactNode {
    const card = content as unknown as MonxPlanContent;
    return (
      <ThemeProvider>
        <PlanCardHost
          card={card}
          services={this.developerServices()}
          sessionId={node.sessionId}
          send={(text) => void this.chat.sendRequest(node.sessionId, { text })}
        />
      </ThemeProvider>
    );
  }

  /** The same services the Coder workbench uses; package search goes through the Theia SAP service (ADT). */
  private developerServices(): DeveloperServices {
    if (!this.services) {
      const all = createHttpServices("/api/monx");
      this.services = { ...all, searchSapObjects: (query, type) => this.sap.search(query, type) };
    }
    return this.services;
  }
}

function PlanCardHost({ card, services, sessionId, send }: {
  card: MonxPlanContent;
  services: DeveloperServices;
  sessionId: string;
  send: (text: string) => void;
}) {
  const [state, setState] = useState(card.state);
  const close = (next: "approved" | "rejected", result: string) => {
    card.state = next;
    card.result = result;
    setState(next);
  };
  return (
    <PlanCard
      plan={card.plan}
      services={services}
      state={state}
      result={card.result}
      initialPackage={remembered(sessionId)}
      onApprove={(approved, extras, keep) => {
        rememberPackage(approved.package);
        remember(sessionId, keep ? approved.package : null);
        close("approved", `${approved.package} · ${approved.objects.length} nesne`);
        send(planApprovalText(approved, extras));
      }}
      onReject={() => {
        close("rejected", `${card.plan.objects.length} nesne`);
        send("Nesne planını reddediyorum; kod yazma. Ne istediğimi yeniden anlatacağım.");
      }}
      onRevise={(text) => {
        close("rejected", "Revize istendi");
        send(`Planı düzelt: ${text}`);
      }}
    />
  );
}
