<!-- No UI. The emails, contacts etc. of the selected topic and its subtopics, for the topic view of an app. -->

<script lang="ts">
  import type { Topic, LinkTarget } from "../../logic/Topic/Topic";
  import type { TopicLinkType } from "../../logic/Topic/Link/TopicLink";
  import { selectedTopic } from "./selected";
  import { catchErrors } from "../Util/error";
  import { ArrayColl } from "svelte-collections";

  export let type: TopicLinkType;
  /** out */
  export let targets: ArrayColl<LinkTarget>;

  $: topicLinks = $selectedTopic?.links;
  $: $topicLinks, catchErrors(() => load($selectedTopic));
  async function load(topic: Topic | null) {
    let found = topic ? await topic.linkTargets(type, true) : new ArrayColl<LinkTarget>();
    if (topic != $selectedTopic) { // The user already chose another topic
      return;
    }
    targets = found;
  }
</script>
