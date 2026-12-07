<Dialog title={$t`Import Digital ID`} okLabel={$t`Import`} onOK={() => content.save()} {okDisabled}
  errorCallback={ex => content.showError(ex)} width="600px" on:close>
  <ImportDigitalID bind:identity {identities} bind:okDisabled bind:this={content} on:change />
</Dialog>

<script lang="ts">
  import type { MailIdentity } from "../../../logic/Mail/MailIdentity";
  import ImportDigitalID from "./ImportDigitalID.svelte";
  import Dialog from "../../Shared/Dialog/Dialog.svelte";
  import { t } from "../../../l10n/l10n";

  export let identity: MailIdentity;
  export let identities: MailIdentity[];

  let content: ImportDigitalID;
  let okDisabled: string | false = false;
</script>
