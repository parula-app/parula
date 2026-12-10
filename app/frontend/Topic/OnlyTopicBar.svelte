<!-- Above an app that shows only the items of a topic, after `GoToAppIcon` on the topic page -->
<hbox class="only-topic-bar" role="status">
  <Button plain
    label={topic.name}
    tooltip={$t`Open topic ${topic.name}`}
    onClick={() => openTopic(topic)}
    >
    <GoToAppIcon slot="icon" app={topicMustangApp} />
  </Button>
  <hbox flex />
  <RoundButton
    label={$t`Show all`}
    icon={CloseIcon}
    iconSize="12px"
    padding="4px"
    classes="small"
    border={false}
    onClick={() => openApp($selectedApp, {})}
    />
</hbox>

<script lang="ts">
  import type { Topic } from "../../logic/Topic/Topic";
  import { topicMustangApp } from "./TopicMustangApp";
  import { openTopic } from "./open";
  import { openApp, selectedApp } from "../AppsBar/selectedApp";
  import GoToAppIcon from "../AppsBar/GoToAppIcon.svelte";
  import Button from "../Shared/Button.svelte";
  import RoundButton from "../Shared/RoundButton.svelte";
  import CloseIcon from "lucide-svelte/icons/x";
  import { t } from "../../l10n/l10n";

  export let topic: Topic;
</script>

<style>
  .only-topic-bar {
    flex-shrink: 0;
    align-items: center;
    gap: 8px;
    padding: 2px 8px;
    background-color: var(--offset-bg);
    color: var(--offset-fg);
  }
</style>
