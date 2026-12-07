<!-- One numbered step of a guide, e.g. for importing a key.
  The steps after the current one are greyed out, but visible, and the user cannot use them yet. -->
<vbox class="step" class:later={number > current} inert={number > current}>
  <hbox class="header">
    <hbox class="number" class:done={number < current}>
      {#if number < current}
        <DoneIcon size="16px" />
      {:else}
        {number}
      {/if}
    </hbox>
    <hbox class="title">{title}</hbox>
  </hbox>
  <vbox class="content">
    {#if explanation}
      <hbox class="explanation">{explanation}</hbox>
    {/if}
    <slot />
  </vbox>
</vbox>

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
    gap: 4px;
    margin-block: 8px;
  }
  .step.later {
    opacity: 40%;
  }
  .number {
    justify-content: center;
    align-items: center;
    flex-shrink: 0;
    box-sizing: border-box;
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
  .header {
    align-items: center;
    gap: 12px;
  }
  .content {
    gap: 4px;
    margin-inline-start: 36px; /* number and gap */
  }
  .title {
    font-weight: bold;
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
