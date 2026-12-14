<hbox class="add-to-topic" bind:this={anchorEl}>
  {#if round}
    <RoundButton
      {icon}
      {iconSize}
      label={$t`Add to topic`}
      onClick={() => { popupOpen = !popupOpen; }}
      classes="small plain"
      padding="2px"
      />
  {:else}
    <Button plain
      {icon}
      {iconSize}
      iconOnly
      label={$t`Add to topic`}
      onClick={() => { popupOpen = !popupOpen; }}
      />
  {/if}
</hbox>
<Popup bind:popupOpen popupAnchor={anchorEl} {placement} boundaryElSel="body" topLayer>
  <TopicPicker {target} on:close={() => popupOpen = false} />
</Popup>

<script lang="ts">
  import type { LinkTarget } from "../../../logic/Topic/Topic";
  import TopicPicker from "./TopicPicker.svelte";
  import Popup from "../../Shared/Popup.svelte";
  import Button from "../../Shared/Button.svelte";
  import RoundButton from "../../Shared/RoundButton.svelte";
  import TopicIcon from "../TopicIcon.svelte";
  import type { Placement } from "@popperjs/core";
  import { t } from "../../../l10n/l10n";

  /** The email, contact etc. to add to a topic */
  export let target: LinkTarget;
  export let icon: ConstructorOfATypedSvelteComponent = TopicIcon;
  export let iconSize = "16px";
  /** With a circle, like the (+) in the tag list */
  export let round = false;
  export let placement: Placement = "bottom-end";
  /** in/out */
  export let popupOpen = false;

  let anchorEl: HTMLElement;
</script>
