<!-- The icon of the Topic app, as component, e.g. for buttons -->
<hbox class="topic-icon">
  <Icon data={topicIcon} {size} />
</hbox>

<script lang="ts">
  import Icon from "../Shared/Icon.svelte";
  import topicIcon from "../asset/icon/appBar/topic.svg?raw";

  export let size = "24px";
</script>

<style>
  /* The lines in the color of the text, e.g. white on a colored button. The <style> of the svg makes them black. */
  .topic-icon :global(.cls-1) {
    stroke: currentColor;
  }
  /* The circles too, on the colored background of a selected button */
  :global(.selected:not(.disabled)) .topic-icon :global(.cls-2) {
    stroke: currentColor;
  }
</style>
