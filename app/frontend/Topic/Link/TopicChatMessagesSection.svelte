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
  <TopicChatMessages links={links as ChatMessageLink[]} view={$chatViewSetting.value} />
</TopicSection>

<script lang="ts">
  import type { Topic } from "../../../logic/Topic/Topic";
  import { TopicLinkType } from "../../../logic/Topic/Link/TopicLink";
  import type { ChatMessageLink } from "../../../logic/Topic/Link/ChatMessageLink";
  import type { MustangApp } from "../../AppsBar/MustangApp";
  import TopicSection from "../Page/TopicSection.svelte";
  import TopicChatMessages from "./TopicChatMessages.svelte";
  import IslandSwitcher from "../../Shared/IslandSwitcher.svelte";
  import Button from "../../Shared/Button.svelte";
  import ListIcon from "lucide-svelte/icons/list";
  import ConversationIcon from "lucide-svelte/icons/messages-square";
  import { getLocalStorage } from "../../Util/LocalStorage";
  import { t } from "../../../l10n/l10n";

  export let topic: Topic;
  export let app: MustangApp;
  /** in/out */
  export let expanded = true;
  export let hasItems = true;

  const chatViewSetting = getLocalStorage("topic.chat.view", "list");
</script>
