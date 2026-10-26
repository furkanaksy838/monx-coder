import React, { useLayoutEffect, useRef, useState } from "react";
import { Widget, MessageLoop } from "@theia/core/lib/browser/widgets/widget";
import { WidgetManager } from "@theia/core/lib/browser/widget-manager";
import { ChatViewWidget } from "@theia/ai-chat-ui/lib/browser/chat-view-widget";

/**
 * Lumino throws "Widget is not attached." when React already removed the host
 * (e.g. switching to another Fiori page); that error blanked the whole screen
 * and left the widget flagged as attached, so it could not come back.
 */
function release(widget: Widget) {
  if (!widget.isAttached) return;
  if (widget.node.isConnected) {
    Widget.detach(widget);
    return;
  }
  MessageLoop.sendMessage(widget, Widget.Msg.BeforeDetach);
  widget.node.remove();
  MessageLoop.sendMessage(widget, Widget.Msg.AfterDetach);
}
/** The real Theia AI view is attached inside the Fiori pane, not a second page. */
export function TheiaChatSlot({ manager }: { manager: WidgetManager }) {
  const host = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");
  // Layout cleanup runs before React removes the host from the page, so the
  // Theia widget (and its own children) detach while still connected.
  useLayoutEffect(() => {
    let cancelled = false,
      widget: ChatViewWidget | undefined,
      resize: ResizeObserver | undefined;
    void manager
      .getOrCreateWidget<ChatViewWidget>(ChatViewWidget.ID)
      .then((created) => {
        if (cancelled) return;
        widget = created;
        created.title.closable = false;
        if (created.parent) created.parent = null;
        release(created);
        created.node.style.cssText = "width:100%;height:100%;min-height:0;";
        Widget.attach(created, host.current!);
        const layout = () => {
          if (!host.current || created.isDisposed) return;
          const size = host.current.getBoundingClientRect();
          MessageLoop.sendMessage(
            created,
            new Widget.ResizeMessage(size.width, size.height),
          );
          created.update();
        };
        resize = new ResizeObserver(layout);
        resize.observe(host.current!);
        layout();
      })
      .catch((error) => {
        if (!cancelled) setError(error.message);
      });
    return () => {
      cancelled = true;
      resize?.disconnect();
      if (widget) release(widget);
    };
  }, [manager]);
  return (
    <div className="monx-native-chat" data-chat-host="theia-ai" ref={host}>
      {error && <p role="alert">Theia sohbeti açılamadı: {error}</p>}
    </div>
  );
}
