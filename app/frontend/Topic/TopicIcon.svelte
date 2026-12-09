<!-- The icon of the Topic app, as component, e.g. for buttons -->
<Icon data={topicIcon} {size} />

<script lang="ts">
  import Icon from "../Shared/Icon.svelte";
  import topicIcon from "../asset/icon/appBar/topic.svg?raw";

  export let size = "24px";
</script>
