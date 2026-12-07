<!-- One numbered step of a guide, e.g. for importing a key.
  The steps after the current one are greyed out, but visible, and the user cannot use them yet. -->
<hbox class="step" class:later={number > current} inert={number > current}>
  <hbox class="number" class:done={number < current}>
    {#if number < current}
      <DoneIcon size="16px" />
    {:else}
      {number}
    {/if}
  </hbox>
  <vbox class="content" flex>
    <hbox class="title">{title}</hbox>
    {#if explanation}
      <hbox class="explanation">{explanation}</hbox>
    {/if}
    <slot />
  </vbox>
</hbox>

<script lang="ts">
  import DoneIcon from "lucide-svelte/icons/check";

  export let number: number;
  /** The number of the step that the user is at */
  export let current: number;
  export let title: string;
  export let explanation: string = null;
</script>

<style>
  .step {
    align-items: start;
    gap: 12px;
    margin-block: 8px;
  }
  .step.later {
    opacity: 40%;
  }
  .number {
    justify-content: center;
    align-items: center;
    flex-shrink: 0;
    width: 24px;
    height: 24px;
    border-radius: 50%;
    border: 1px solid currentColor;
    font-weight: bold;
  }
  .number.done {
    background-color: green;
    border-color: green;
    color: white;
  }
  .content {
    gap: 4px;
  }
  .title {
    font-weight: bold;
    min-height: 24px;
    align-items: center;
  }
  .explanation {
    opacity: 70%;
  }
  :global(.lookout-window) .number.done {
    background-color: var(--lo-success);
    border-color: var(--lo-success);
  }
  :global(.lookout-window) .explanation {
    opacity: 100%;
    color: var(--lo-fg-secondary);
    font-size: var(--lo-font-size-small);
  }
</style>
