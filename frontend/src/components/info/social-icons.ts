import type { ComponentType } from "react";
import { LinkedInIcon, MessengerIcon, XIcon, YouTubeIcon } from "@/components/ui/icons-chat";
import { FacebookIcon, InstagramIcon, WhatsAppIcon } from "@/components/ui/icons-footer";
import { chatChannels, type ChatChannel } from "@/lib/chat-channels";
import type { Store } from "@/lib/store-api";

type Icon = ComponentType<{ className?: string }>;

const ICONS: Partial<Record<ChatChannel["id"], Icon>> = {
  facebook: FacebookIcon,
  messenger: MessengerIcon,
  twitter: XIcon,
  instagram: InstagramIcon,
  linkedin: LinkedInIcon,
  youtube: YouTubeIcon,
  whatsapp: WhatsAppIcon,
};

export type SocialLink = ChatChannel & { Icon: Icon };

/**
 * The store's social pages from Site Information, each with its icon. Messenger
 * only with `messenger`: the contact page's Follow Us never listed it.
 * chatChannels turns a page name or handle into a full link, as the chat button does.
 */
export function socialLinksOf(store: Store | null, { messenger = false } = {}): SocialLink[] {
  return chatChannels(store).flatMap((channel) => {
    const Icon = ICONS[channel.id];
    if (!Icon || (channel.id === "messenger" && !messenger)) return [];
    return [{ ...channel, Icon }];
  });
}
