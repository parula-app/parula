<vbox class="chat-messages {view}">
  {#each sortedLinks as link, i (link)}
    {@const message = link.target as ChatMessage}
    {@const previousMessage = sortedLinks[i - 1]?.target as ChatMessage}
    <DateSeparator {message} {previousMessage} />
    {#if view == "conversation"}
      <Message {message} {previousMessage} hideHeaderFollowup={true} />
    {:else}
      <hbox class="message" class:outgoing={message.outgoing}>
        <Clickable onClick={() => openChatRoomFromOtherApp(message.room)}>
          <hbox class="row">
            <span class="sender">{(message.from ?? message.contact)?.name}</span>
            <span class="text">{message.text}</span>
            <span class="time font-small">{getTimeString(message.sent)}</span>
          </hbox>
        </Clickable>
        <Button plain
          label={$t`Remove from topic`}
          icon={RemoveIcon}
          iconOnly
          iconSize="12px"
          classes="remove"
          onClick={() => link.topic.removeLink(link)}
          />
      </hbox>
    {/if}
  {/each}
</vbox>

<script lang="ts">
  import type { TopicLink } from "../../../logic/Topic/Link/TopicLink";
  import type { ChatMessage } from "../../../logic/Chat/ChatMessage";
  import { openChatRoomFromOtherApp } from "../../Chat/open";
  import DateSeparator from "../../Chat/MessageView/DateSeparator.svelte";
  import Message from "../../Chat/MessageView/Message.svelte";
  import Clickable from "../../Shared/Clickable.svelte";
  import Button from "../../Shared/Button.svelte";
  import RemoveIcon from "lucide-svelte/icons/x";
  import { getTimeString } from "../../../logic/util/date";
  import { t } from "../../../l10n/l10n";

  /** Links to chat messages that we found */
  export let links: TopicLink[];
  /** "list": a line per message. "conversation": speech bubbles, as in the Chat app. */
  export let view: string;

  $: sortedLinks = links.toSorted((a, b) => (a.target as ChatMessage).sent.getTime() - (b.target as ChatMessage).sent.getTime());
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
