<hbox bind:this={anchorEl}>
  <Button
    label={$t`Add to my topics…`}
    classes="filled"
    onClick={() => popupOpen = !popupOpen}
    />
</hbox>
<Popup bind:popupOpen popupAnchor={anchorEl} placement="bottom-end" boundaryElSel="body" topLayer>
  <TopicPicker {name} {onChoose} on:close={() => popupOpen = false} />
</Popup>

<script lang="ts">
  import type { Topic } from "../../../logic/Topic/Topic";
  import TopicPicker from "../Picker/TopicPicker.svelte";
  import Popup from "../../Shared/Popup.svelte";
  import Button from "../../Shared/Button.svelte";
  import { t } from "../../../l10n/l10n";

  /** Of the topic that the user adds */
  export let name: string;
  /** Adds it under the topic that the user chose */
  export let onChoose: (parent: Topic) => Promise<void>;

  let popupOpen = false;
  let anchorEl: HTMLElement;
</script>
