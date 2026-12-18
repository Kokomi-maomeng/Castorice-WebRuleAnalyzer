import type { KeyboardEvent as ReactKeyboardEvent } from "react";

const textInputTypes = new Set([
  "text",
  "search",
  "url",
  "tel",
  "email",
  "password",
  "number",
]);

// Keep the same column when moving between rows. Inputs outside these
// explicit lists (editors, selects and radio groups) keep their native keys.
export function moveListFocus(
  event: ReactKeyboardEvent<HTMLElement>,
  columns: string[],
) {
  const { target, currentTarget: list, key } = event;
  if (
    event.defaultPrevented ||
    event.nativeEvent.isComposing ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.shiftKey ||
    !["ArrowDown", "ArrowUp", "Home", "End"].includes(key) ||
    !(target instanceof HTMLElement) ||
    !list.contains(target)
  )
    return;
  const selector =
    target === list
      ? columns[0]
      : columns.find((column) => target.matches(column));
  if (!selector) return;
  const items = Array.from(list.querySelectorAll<HTMLElement>(selector));
  const index = items.indexOf(target);
  const next =
    key === "Home"
      ? items[0]
      : key === "End"
        ? items.at(-1)
        : key === "ArrowDown"
          ? items[index + 1]
          : index < 0
            ? items.at(-1)
            : items[index - 1];
  if (!next) return;
  event.preventDefault();
  next.focus({ preventScroll: true });
  next.scrollIntoView?.({ block: "nearest", inline: "nearest" });
}

export function isApplicationSelectAll(event: KeyboardEvent) {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    !(event.ctrlKey || event.metaKey) ||
    event.altKey ||
    event.shiftKey ||
    event.key.toLowerCase() !== "a"
  )
    return false;

  const target = event.target;
  return !(
    (target instanceof HTMLElement && target.isContentEditable) ||
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLInputElement && textInputTypes.has(target.type))
  );
}

export function selectAllInList(
  event: ReactKeyboardEvent<HTMLElement>,
  select: () => void,
) {
  if (
    event.target instanceof Node &&
    event.currentTarget.contains(event.target) &&
    isApplicationSelectAll(event.nativeEvent)
  ) {
    event.preventDefault();
    select();
  }
}
