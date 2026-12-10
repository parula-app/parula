<!-- The chat messages of the topic -->
<TopicSection {topic} type={TopicLinkType.ChatMessage} {app} bind:expanded {hasItems} let:links>
  <IslandSwitcher slot="actions">
    <Button
      label={$t`Compact list`}
      icon={ListIcon}
      iconOnly
      onClick={() => { chatViewSetting.value = "list"; }}
      selected={$chatViewSetting.value == "list"}
      />
    <Button
      label={$t`Conversation`}
      icon={ConversationIcon}
      iconOnly
      onClick={() => { chatViewSetting.value = "conversation"; }}
      selected={$chatViewSetting.value == "conversation"}
      />
  </IslandSwitcher>
  {@const sortedLinks = sortBySent(links as ChatMessageLink[])}
  <vbox class="chat-messages {$chatViewSetting.value}">
    {#each sortedLinks as link, i (link)}
      {@const message = link.target}
      {@const previousMessage = sortedLinks[i - 1]?.target}
      <DateSeparator {message} {previousMessage} />
      {#if $chatViewSetting.value == "conversation"}
        <Message {message} {previousMessage} hideHeaderFollowup={true} />
      {:else}
        <hbox class="message" class:outgoing={message.outgoing}>
          <Clickable onClick={() => openChatRoomFromOtherApp(message.room)} disabled={!message.room}>
            <hbox class="row">
              <span class="sender">{(message.from ?? message.contact)?.name}</span>
              <span class="text">{message.text}</span>
              <span class="time font-small">{getTimeString(message.sent)}</span>
            </hbox>
          </Clickable>
          {#if !TopicImport.of(link.topic)?.readonly}
            <Button plain
              label={$t`Remove from topic`}
              icon={RemoveIcon}
              iconOnly
              iconSize="12px"
              classes="remove"
              onClick={() => link.topic.removeLink(link)}
              />
          {/if}
        </hbox>
      {/if}
    {/each}
  </vbox>
</TopicSection>

<script lang="ts">
  import type { Topic } from "../../../logic/Topic/Topic";
  import { TopicLinkType } from "../../../logic/Topic/Link/TopicLink";
  import type { ChatMessageLink } from "../../../logic/Topic/Link/ChatMessageLink";
  import type { MustangApp } from "../../AppsBar/MustangApp";
  import { openChatRoomFromOtherApp } from "../../Chat/open";
  import TopicSection from "./TopicSection.svelte";
  import DateSeparator from "../../Chat/MessageView/DateSeparator.svelte";
  import Message from "../../Chat/MessageView/Message.svelte";
  import Clickable from "../../Shared/Clickable.svelte";
  import IslandSwitcher from "../../Shared/IslandSwitcher.svelte";
  import Button from "../../Shared/Button.svelte";
  import ListIcon from "lucide-svelte/icons/list";
  import ConversationIcon from "lucide-svelte/icons/messages-square";
  import RemoveIcon from "lucide-svelte/icons/x";
  import { TopicImport } from "../../../logic/Topic/Import/TopicImport";
  import { getTimeString } from "../../../logic/util/date";
  import { getLocalStorage } from "../../Util/LocalStorage";
  import { t } from "../../../l10n/l10n";

  export let topic: Topic;
  export let app: MustangApp;
  /** in/out */
  export let expanded = true;
  export let hasItems = true;

  /** "list": a line per message. "conversation": speech bubbles, as in the Chat app. */
  const chatViewSetting = getLocalStorage("topic.chat.view", "list");

  function sortBySent(links: ChatMessageLink[]): ChatMessageLink[] {
    return links.toSorted((a, b) => a.target.sent.getTime() - b.target.sent.getTime());
  }
</script>

<style>
  .chat-messages.list {
    gap: 4px;
  }
  .chat-messages.list :global(.date-separator) {
    margin: -1px 0px;
    padding: 0px;
    width: auto;
    align-self: start;
    font-size: 10px;
    line-height: 1;
  }
  .message {
    align-items: center;
    border-radius: 6px;
    box-shadow: 0px 1px 3px rgba(var(--shadow-color), 10%);
  }
  .message.outgoing {
    background-color: var(--chat-bubble-outgoing-bg);
    color: var(--chat-bubble-outgoing-fg);
    box-shadow: none;
  }
  .message:hover {
    background-color: var(--hover-bg);
    color: var(--hover-fg);
  }
  .row {
    flex: 1;
    min-width: 0;
    align-items: baseline;
    gap: 12px;
    padding: 4px 10px;
  }
  .sender {
    flex: 0 0 120px;
    font-weight: bold;
  }
  .sender, .text {
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .text {
    flex: 1;
  }
  .time {
    opacity: 70%;
  }
  .message:not(:hover) :global(.remove) {
    visibility: hidden;
  }
</style>
