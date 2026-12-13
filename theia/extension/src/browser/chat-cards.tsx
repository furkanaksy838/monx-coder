import React, { useEffect, useState } from "react";
import { inject, injectable } from "@theia/core/shared/inversify";
import type { ChatResponsePartRenderer } from "@theia/ai-chat-ui/lib/browser/chat-response-part-renderer";
import type { ResponseNode } from "@theia/ai-chat-ui/lib/browser/chat-tree-view/chat-view-tree-widget";
import type { ChatResponseContent } from "@theia/ai-chat";
import { ChatService } from "@theia/ai-chat";
import { ThemeProvider } from "@ui5/webcomponents-react/ThemeProvider";
import { MonxSap } from "monx-sap/lib/common/protocol";
import { MonxCodeContext } from "monx-ai/lib/browser/bridge";
import type { MonxAskContent, MonxChangeContent, MonxDevPlanContent, MonxPackageContent, MonxPlanContent, MonxProgressContent } from "monx-ai/lib/browser/bridge";
import { DevPlanCard } from "../../../../src/DevPlanCard";
import { createHttpServices } from "../../../../src/http-services";
import type { DeveloperServices } from "../../../../src/contracts";
import { PackageCard, PlanCard } from "../../../../src/PlanCard";
import { AskCard, askAnswerText } from "../../../../src/AskCard";
import { planApprovalText } from "../../../../src/plan";
import { rememberPackage } from "../../../../src/PackagePicker";
import { DraftCard, WorkcopyCard, type ChangeState } from "../../../../src/ChangeCard";
import { workcopyFromWorkspace } from "../../../../src/workcopy";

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

/** The request a change card wrote to last in a chat session: the next card of that chat preselects it. */
const requestKey = (sessionId: string) => `monx.cardRequest.${sessionId}`;
function sessionRequest(sessionId: string): string {
  try {
    return sessionStorage.getItem(requestKey(sessionId)) || "";
  } catch {
    return "";
  }
}
function keepSessionRequest(sessionId: string, request: string) {
  try {
    if (request) sessionStorage.setItem(requestKey(sessionId), request);
  } catch {
    /* storage off */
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
  @inject(MonxCodeContext) protected readonly context!: MonxCodeContext;
  private services?: DeveloperServices;

  canHandle(content: ChatResponseContent): number {
    return content.kind === "monx-plan" || content.kind === "monx-change" || content.kind === "monx-progress" ||
      content.kind === "monx-package" || content.kind === "monx-ask" || content.kind === "monx-devplan" ? 100 : -1;
  }

  render(content: ChatResponseContent, node: ResponseNode): React.ReactNode {
    const send = (text: string) => void this.chat.sendRequest(node.sessionId, { text });
    if (content.kind === "monx-ask") {
      const card = content as unknown as MonxAskContent;
      return <AskCardHost card={card} send={send} />;
    }
    if (content.kind === "monx-package")
      return (
        <PackageCardHost card={content as unknown as MonxPackageContent} services={this.developerServices()}
          sessionId={node.sessionId} send={send} />
      );
    if (content.kind === "monx-devplan") {
      // U-1: the one plan card of Ajanı uygula, in its own chat; agent.py opens in the editor as the code agent
      const services = this.developerServices();
      const card = content as unknown as MonxDevPlanContent;
      if (!services.engine || !services.planStep) return null;
      return (
        <ThemeProvider>
          <DevPlanCard agentId={card.agentId} engine={services.engine} planStep={services.planStep} inline
            returnHandoff={services.returnAgentTemplate}
            onCode={(gen) => this.context.cardCommand({ action: "plan-code", gen })} />
        </ThemeProvider>
      );
    }
    if (content.kind === "monx-progress")
      return <ProgressLine content={content as unknown as MonxProgressContent} node={node} />;
    if (content.kind === "monx-change")
      return (
        <ChangeCardHost card={content as unknown as MonxChangeContent} services={this.developerServices()}
          context={this.context} sessionId={node.sessionId} send={send} />
      );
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

function AskCardHost({ card, send }: { card: MonxAskContent; send: (text: string) => void }) {
  const [state, setState] = useState(card.state);
  return (
    <AskCard title={card.title} intro={card.intro} fields={card.fields} state={state} result={card.result}
      onSend={(values) => {
        const text = askAnswerText(card.title, card.fields, values);
        card.state = "answered";
        card.result = card.fields.map((f) => `${f.label}: ${values[f.key].join(", ") || "—"}`).join(" · ");
        setState("answered");
        send(text);
      }}
      onCancel={() => {
        card.state = "cancelled";
        setState("cancelled");
        send(`${card.title}: vazgeçtim.`);
      }} />
  );
}

function PackageCardHost({ card, services, sessionId, send }: {
  card: MonxPackageContent;
  services: DeveloperServices;
  sessionId: string;
  send: (text: string) => void;
}) {
  const [state, setState] = useState(card.state);
  return (
    <PackageCard
      summary={card.summary}
      module={card.module}
      services={services}
      state={state}
      result={card.result}
      initialPackage={remembered(sessionId)}
      onChoose={(pkg) => {
        rememberPackage(pkg);
        remember(sessionId, pkg);
        card.state = "chosen";
        card.result = pkg;
        setState("chosen");
        send(`Paket: ${pkg}. Devam et; ilk nesneyi hazırla.`);
      }}
      onCancel={() => {
        card.state = "cancelled";
        setState("cancelled");
        send("Vazgeçtim; şimdilik bir şey oluşturma.");
      }}
    />
  );
}

/** A working copy or a draft as a card; its answer stays on the content object (a re-render shows it closed). */
function ChangeCardHost({ card, services, context, sessionId, send }: {
  card: MonxChangeContent;
  services: DeveloperServices;
  context: MonxCodeContext;
  sessionId: string;
  send: (text: string) => void;
}) {
  const [state, setState] = useState<ChangeState>(card.state);
  const update = (next: ChangeState, result: string) => {
    card.state = next;
    card.result = result;
    setState(next);
  };
  const change = card.change;
  if (change.kind === "workcopy") {
    const id = change.copy.id;
    return (
      <WorkcopyCard
        copy={change.copy}
        live={() => workcopyFromWorkspace(context.workcopies.get(id)) || change.copy}
        services={services}
        state={state}
        result={card.result}
        applyResult={card.applyResult}
        initialRequest={sessionRequest(sessionId)}
        onState={(next, result, applyResult) => {
          if (applyResult) card.applyResult = applyResult;
          const was = card.state;
          update(next, result);
          // 27 Nov 2026: the model hears what SAP did, so it offers the next step (VexHub); one short turn
          if (next === "applied" && was !== "applied" && applyResult?.applied)
            send(writtenNote(change.copy.objects.map((o) => o.name), applyResult.request || "", applyResult.activated !== false));
          if (next === "rolledback" && was !== "rolledback")
            send(`SAP'deki yazmayı geri aldım: ${change.copy.objects.map((o) => o.name).join(", ")}. Kod yazma; kısaca durumu özetle.`);
        }}
        onApplied={(result) => {
          if (result.applied && result.request) keepSessionRequest(sessionId, result.request);
          context.cardCommand({ action: "applied", workspaceId: id, workcopy: change.copy, result });
        }}
        send={send}
        onDiff={() => context.cardCommand({ action: "diff", workspaceId: id, workcopy: change.copy })}
        onShow={() => context.cardCommand({ action: "show", workspaceId: id, workcopy: change.copy })}
      />
    );
  }
  return (
    <DraftCard
      approval={change.approval}
      source={change.source}
      type={change.type}
      ddic={change.ddic}
      services={services}
      state={state}
      result={card.result}
      initialRequest={sessionRequest(sessionId)}
      onState={update}
      onWritten={(request) => {
        keepSessionRequest(sessionId, request);
        send(writtenNote([change.approval.name], request, true));
        context.cardCommand({ action: "draft-written", proposalId: change.proposalId, name: change.approval.name,
          approval: change.approval, request });
      }}
      send={send}
      onDiff={() => context.cardCommand({ action: "draft-diff", proposalId: change.proposalId, name: change.approval.name })}
      onShow={() => context.cardCommand({ action: "show", proposalId: change.proposalId, name: change.approval.name })}
    />
  );
}

/** The note a card's write sends to the model: what SAP has now; the model answers with one next step. */
function writtenNote(names: string[], request: string, active: boolean): string {
  return `SAP'ye yazıldı${active ? " ve aktive edildi" : " (inaktif)"}: ${names.join(", ")}` +
    `${request ? ` · request ${request}` : " · yerel ($TMP)"}. Kod yazma; bir cümleyle sonraki adımı öner (ör. test, ATC).`;
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
const STEP_ICON = { running: "codicon-loading codicon-modifier-spin", ok: "codicon-check", error: "codicon-error" };

/** What the answer did in SAP so far: "Kaynak okuma  ZMM_REPORT" (the agent polls the brain's live steps). */
function ProgressSteps({ steps }: { steps: MonxProgressContent["steps"] }) {
  return (
    <ol className="mxc-progress-steps">
      {steps.map((s, i) => (
        <li key={i} className={s.state}>
          <span className={`codicon ${STEP_ICON[s.state] || STEP_ICON.running}`} />
          <span>{s.label}</span>
          {s.object && <code title={s.object}>{s.object}</code>}
        </li>
      ))}
    </ol>
  );
}

/** A still "Düşünüyor" (no running clock) while the brain works, "Hâlâ hazırlanıyor" while a parked answer is
 *  fetched; once it works in SAP the line opens and lists the steps (which program, what it did). When the answer is
 *  there a quiet "Düşündü · 0:42" whose steps open on a click (nothing for a quick one without SAP steps). */
function ProgressLine({ content, node }: { content: MonxProgressContent; node: ResponseNode }) {
  const [, tick] = useState(0);
  const [open, setOpen] = useState<boolean | undefined>(undefined);   // undefined: open while it works
  const finished = () => content.phase === "done" || !!(node as { response?: { isComplete?: boolean } }).response?.isComplete;
  useEffect(() => {
    if (finished()) return;
    const timer = window.setInterval(() => {
      tick((n) => n + 1);
      if (finished()) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const steps = content.steps || [];
  const shown = finished() ? open === true : open !== false;
  const toggle = steps.length ? () => setOpen(!shown) : undefined;
  if (finished()) {
    const took = (content.doneAt || content.startedAt) - content.startedAt;
    if (took < 3000 && !steps.length) return null;
    return (
      <div className={`mxc-progress done${steps.length ? " has-steps" : ""}`}>
        <button type="button" className="mxc-progress-head" onClick={toggle} disabled={!toggle} aria-expanded={shown}>
          <span className="codicon codicon-check" /> Düşündü · <time>{clock(took)}</time>
          {steps.length > 0 && <span className={`codicon codicon-chevron-${shown ? "down" : "right"}`} />}
        </button>
        {shown && <ProgressSteps steps={steps} />}
      </div>
    );
  }
  return (
    <div className={`mxc-progress${steps.length ? " has-steps" : ""}`} role="status" aria-live="off">
      <button type="button" className="mxc-progress-head" onClick={toggle} disabled={!toggle} aria-expanded={shown}>
        <span className="codicon codicon-loading codicon-modifier-spin" />
        <span className="mxc-progress-dots">{content.phase === "waiting" ? "Hâlâ hazırlanıyor" : "Düşünüyor"}</span>
        {steps.length > 0 && <span className={`codicon codicon-chevron-${shown ? "down" : "right"}`} />}
      </button>
      {shown && steps.length > 0 && <ProgressSteps steps={steps} />}
    </div>
  );
}
