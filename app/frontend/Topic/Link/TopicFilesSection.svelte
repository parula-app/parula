<!-- The files and folders of the topic -->
<TopicSection {topic} type={TopicLinkType.File} {app} bind:expanded {hasItems} let:links>
  <TopicFiles links={links as FileLink[]} />
</TopicSection>

<script lang="ts">
  import type { Topic } from "../../../logic/Topic/Topic";
  import { TopicLinkType } from "../../../logic/Topic/Link/TopicLink";
  import type { FileLink } from "../../../logic/Topic/Link/FileLink";
  import type { MustangApp } from "../../AppsBar/MustangApp";
  import TopicSection from "../Page/TopicSection.svelte";
  import TopicFiles from "./TopicFiles.svelte";

  export let topic: Topic;
  export let app: MustangApp;
  /** in/out */
  export let expanded = true;
  export let hasItems = true;
</script>
