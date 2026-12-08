import { ASSETS } from "../generated/assets.ts";

export type IconName =
  | "youtube"
  | "instagram"
  | "x"
  | "tiktok"
  | "facebook"
  | "linkedin"
  | "telegram"
  | "website"
  | "play"
  | "arrow-right"
  | "arrow-left"
  | "external"
  | "close"
  | "live"
  | "camera"
  | "copy"
  | "check"
  | "search"
  | "mail"
  | "book"
  | "question"
  | "lock"
  | "menu"
  | "trash"
  | "thumb-up"
  | "thumb-down"
  | "credit-mark";

export function Icon(props: { name: IconName; class?: string }) {
  return (
    <svg class={props.class ? `icon ${props.class}` : "icon"} aria-hidden="true" focusable="false">
      <use href={`${ASSETS.icons}#${props.name}`} />
    </svg>
  );
}
