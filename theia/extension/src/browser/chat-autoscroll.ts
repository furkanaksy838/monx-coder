/**
 * The chat follows the conversation (27 Nov 2026): after the user sends a message, and while an answer or its cards
 * grow, the list stays at the bottom. Someone who scrolled up to read an older message is left there (Theia's
 * "Son mesaja git" button brings them back). Theia's own follow lost the bottom when the cards grew after rendering.
 */
const NEAR = 160; // px from the bottom that still counts as "at the bottom"

function scroller(host: HTMLElement): HTMLElement | null {
  const tree = host.querySelector<HTMLElement>(".chat-tree-view-widget");
  if (!tree) return null;
  if (tree.scrollHeight > tree.clientHeight + 1) return tree;
  // the virtualised list scrolls inside the tree widget
  for (const el of Array.from(tree.querySelectorAll<HTMLElement>("*"))) {
    const style = getComputedStyle(el);
    if ((style.overflowY === "auto" || style.overflowY === "scroll") && el.scrollHeight > el.clientHeight + 1) return el;
  }
  return tree;
}

export function followChat(host: HTMLElement): () => void {
  let follow = true;
  let forceUntil = 0;
  let watched: HTMLElement | null = null;
  const atBottom = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight < NEAR;
  const onScroll = () => {
    if (watched && Date.now() > forceUntil) follow = atBottom(watched);
  };
  const toBottom = () => {
    const el = scroller(host);
    if (!el) return;
    if (el !== watched) {
      watched?.removeEventListener("scroll", onScroll);
      watched = el;
      el.addEventListener("scroll", onScroll, { passive: true });
    }
    if (follow || Date.now() < forceUntil) el.scrollTop = el.scrollHeight;
  };
  let frame = 0;
  const schedule = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      toBottom();
    });
  };
  // a sent message: follow again, also when the user had scrolled up
  const sent = (e: Event) => {
    const target = e.target as Element | null;
    const send = e instanceof KeyboardEvent
      ? e.key === "Enter" && !e.shiftKey && !!target?.closest?.(".theia-ChatInput")
      : !!target?.closest?.(".theia-ChatInputOptions-right .option:not(.monx-mic):not(.monx-voice)");
    if (!send) return;
    follow = true;
    forceUntil = Date.now() + 4000;
    schedule();
  };
  const observer = new MutationObserver(schedule);
  observer.observe(host, { childList: true, subtree: true, characterData: true });
  const resize = new ResizeObserver(schedule);
  resize.observe(host);
  host.addEventListener("keydown", sent, true);
  host.addEventListener("click", sent, true);
  schedule();
  return () => {
    observer.disconnect();
    resize.disconnect();
    host.removeEventListener("keydown", sent, true);
    host.removeEventListener("click", sent, true);
    watched?.removeEventListener("scroll", onScroll);
    if (frame) cancelAnimationFrame(frame);
  };
}
