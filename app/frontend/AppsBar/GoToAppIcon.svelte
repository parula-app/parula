<!-- The app icon with an arrow out to the top right, like Lucide's `circle-arrow-out-up-right` with the app icon instead of the circle -->
<hbox class="go-to-app" style="width: {size}; height: {size};">
  <hbox class="app-icon">
    <AppIcon icon={app.icon} {size} />
  </hbox>
  <svg class="arrow" viewBox="0 0 24 24" width={size} height={size}>
    <path d="M22 2 14 10" />
    <path d="M16 2h6v6" />
  </svg>
</hbox>

<script lang="ts">
  import type { MustangApp } from "./MustangApp";
  import AppIcon from "./AppIcon.svelte";

  export let app: MustangApp;
  /** CSS size, e.g. "16px" */
  export let size = "16px";
</script>

<style>
  .go-to-app {
    position: relative;
    flex: none;
  }
  .app-icon {
    /* Room for the arrow */
    clip-path: polygon(0 0, 45% 0, 45% 55%, 100% 55%, 100% 100%, 0 100%);
  }
  .arrow {
    position: absolute;
    inset: 0;
    fill: none;
    stroke: currentColor;
    stroke-width: 2.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
</style>
