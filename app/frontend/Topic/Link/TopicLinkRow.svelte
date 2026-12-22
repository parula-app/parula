<hbox class="link" class:not-found={!link.target && !content}>
  <Clickable onClick={onOpen} disabled={!link.target && !content} tooltip={imp && !link.target && !content ? $t`Not shared` : null}>
    <hbox class="target">
      <svelte:component this={icon} size="16px" />
      <hbox class="name">{link.name}</hbox>
      {#if link.date}
        <hbox class="date font-small">{getDateTimeString(link.date)}</hbox>
      {/if}
    </hbox>
  </Clickable>
  {#if !imp?.readonly}
    <Button plain
      label={$t`Remove from topic`}
      icon={RemoveIcon}
      iconOnly
      onClick={() => link.topic.removeLink(link)}
      />
  {/if}
</hbox>

<script lang="ts">
  import { TopicLinkType, type TopicLink } from "../../../logic/Topic/Link/TopicLink";
  import { Person } from "../../../logic/Abstract/Person";
  import { CalEvent } from "../../../logic/Calendar/Event";
  import { ChatMessage } from "../../../logic/Chat/ChatMessage";
  import { openPersonFromOtherApp } from "../../Contacts/open";
  import { openEvent } from "../../Calendar/open";
  import { openChatRoomFromOtherApp } from "../../Chat/open";
  import { openFileFromOtherApp } from "../../Files/open";
  import Clickable from "../../Shared/Clickable.svelte";
  import Button from "../../Shared/Button.svelte";
  import PersonIcon from "lucide-svelte/icons/user-round";
  import EventIcon from "lucide-svelte/icons/calendar";
  import ChatIcon from "lucide-svelte/icons/message-circle";
  import EMailIcon from "lucide-svelte/icons/mail";
  import FileIcon from "lucide-svelte/icons/file";
  import FolderIcon from "lucide-svelte/icons/folder";
  import RemoveIcon from "lucide-svelte/icons/x";
  import { getDateTimeString } from "../../../logic/util/date";
  import { TopicImport } from "../../../logic/Topic/Import/TopicImport";
  import type { File } from "../../../logic/Files/File";
  import { Directory } from "../../../logic/Files/Directory";
  import { t } from "../../../l10n/l10n";

  /** A link to a contact, event or chat message, or a link whose target we did not find */
  export let link: TopicLink;

  const kIcons: Record<TopicLinkType, ConstructorOfATypedSvelteComponent> = {
    [TopicLinkType.Person]: PersonIcon,
    [TopicLinkType.CalEvent]: EventIcon,
    [TopicLinkType.ChatMessage]: ChatIcon,
    [TopicLinkType.EMail]: EMailIcon,
    [TopicLinkType.File]: FileIcon,
    [TopicLinkType.Folder]: FolderIcon,
  };
  $: icon = kIcons[link.type];
  /** Someone shared the topic with the user */
  $: imp = TopicImport.of(link.topic);
  /** The copy of the file or folder that the other user shared, if the user doesn't have it. Emails etc. @see `Topic.findLinkTargets()` */
  let content: File | Directory | null = null;
  $: imp && !link.target && link.isInSection(TopicLinkType.File) && findContent(imp)
    .catch(console.error);
  async function findContent(imp: TopicImport) {
    content = await imp.linkContent(link);
  }

  async function onOpen() {
    let target = link.target;
    if (content instanceof Directory) {
      openFileFromOtherApp(content);
    } else if (!target) {
      await content.openOSApp();
    }
    if (target instanceof Person) {
      openPersonFromOtherApp(target);
    } else if (target instanceof CalEvent) {
      openEvent(target, false);
    } else if (target instanceof ChatMessage) {
      openChatRoomFromOtherApp(target.room);
    }
  }
</script>

<style>
  .link {
    align-items: center;
  }
  .target {
    flex: 1;
    min-width: 0;
    align-items: center;
    gap: 8px;
    padding-block: 4px;
  }
  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .date {
    opacity: 60%;
  }
  .not-found {
    opacity: 60%;
  }
</style>
