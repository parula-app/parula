<Dialog title={$t`Export Digital ID`} okLabel={$t`Export…`} onOK={() => content.save()} {okDisabled} width="600px" on:close>
  <ExportDigitalID bind:identity {identities} bind:okDisabled bind:this={content} on:change />
</Dialog>

<script lang="ts">
  import type { MailIdentity } from "../../../logic/Mail/MailIdentity";
  import ExportDigitalID from "./ExportDigitalID.svelte";
  import Dialog from "../../Shared/Dialog/Dialog.svelte";
  import { t } from "../../../l10n/l10n";

  export let identity: MailIdentity;
  export let identities: MailIdentity[];

  let content: ExportDigitalID;
  let okDisabled: string | false = false;
</script>
