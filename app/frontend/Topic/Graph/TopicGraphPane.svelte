<vbox class="topic-graph-pane" flex>
  <TopicGraphOrTOC bind:selectedTopic {highlightTopic} />
  <hbox class="switcher">
    <IslandSwitcher>
      <Button
        label={$t`Graph`}
        onClick={() => switchTo("graph")}
        selected={view == "graph"}
        />
      <Button
        label={$t`Table of contents`}
        onClick={() => switchTo("toc")}
        selected={view == "toc"}
        />
    </IslandSwitcher>
  </hbox>
  <GlobalSearchBar />
</vbox>

<script lang="ts">
  import type { Topic } from "../../../logic/Topic/Topic";
  import GlobalSearchBar from "../../MainWindow/GlobalSearchBar.svelte";
  import { rootTopic } from "../../../logic/Topic/TopicAccounts";
  import { getLocalStorage } from "../../Util/LocalStorage";
  import IslandSwitcher from "../../Shared/IslandSwitcher.svelte";
  import Button from "../../Shared/Button.svelte";
  import TopicGraphOrTOC from "./TopicGraphOrTOC.svelte";
  import { t } from "../../../l10n/l10n";

  /** in/out */
  export let selectedTopic = rootTopic;
  /** The subtopic that the page is scrolled to */
  export let highlightTopic: Topic | null = null;

  let viewSetting = getLocalStorage("topic.graphPane.view", "toc");
  $: view = $viewSetting.value;

  function switchTo(newView: string) {
    viewSetting.value = newView;
  }
</script>

<style>
  .topic-graph-pane {
    background-color: var(--leftbar-bg);
    color: var(--leftbar-fg);
  }
  .switcher {
    margin: 6px 8px;
  }
</style>
