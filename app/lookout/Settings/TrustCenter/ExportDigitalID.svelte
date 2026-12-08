<vbox class="digital-id">
  <span class="hint">{$t`Export the Digital ID information into a file. You will need the password below to import the file again.`}</span>
  <FormGrid columns="150px minmax(0, 1fr)">
    <span>{$t`E-mail address`}</span>
    <ComboBox options={identityOptions} bind:value={identity} label={$t`E-mail address`} />
    <span>{$t`Digital ID`}</span>
    <ComboBox options={keyOptions} bind:value={exportKey} label={$t`Digital ID`} />
    {#each keyParts as keyPart}
      <span>{keyParts.length > 1 ? (keyPart == exportKey ? $t`Signing key password` : $t`Encryption key password`) : $t`Password`}</span>
      <TextField value={withPrivateKey ? keyPart?.passphrase ?? "" : ""} readonly
        label={$t`Password`} disabled={!withPrivateKey} classes="code" />
    {/each}
  </FormGrid>
  <Checkbox label={$t`Include the private key`} bind:checked={withPrivateKey} />
  <Checkbox label={$t`Delete Digital ID from System`} bind:checked={deleteAfterExport}
    disabled={!withPrivateKey} />
</vbox>

<script lang="ts">
  import type { MailIdentity } from "../../../logic/Mail/MailIdentity";
  import { allDigitalIDs, keyName, digitalIDLabel, identityLabel, exportDigitalID, removeDigitalID, type DigitalID } from "./DigitalIDs";
  import { keyPairs } from "../../../logic/Mail/Encryption/KeyUtils";
  import { showMessageBox } from "../../Shared/Dialog/MessageBox";
  import FormGrid from "../../Shared/Form/FormGrid.svelte";
  import TextField from "../../Shared/Form/TextField.svelte";
  import ComboBox from "../../Shared/Form/ComboBox.svelte";
  import Checkbox from "../../Shared/Form/Checkbox.svelte";
  import { createEventDispatcher } from "svelte";
  import { t } from "../../../l10n/l10n";

  export let identity: MailIdentity;
  export let identities: MailIdentity[];
  /** out */
  export let okDisabled: string | false = false;
  const dispatch = createEventDispatcher<{ change: MailIdentity }>();

  let exportKey: DigitalID | null = null;
  let withPrivateKey = true;
  let deleteAfterExport = false;

  $: identityOptions = identities.map(listed => ({ value: listed, label: identityLabel(listed) }));
  $: pairs = keyPairs(allDigitalIDs(identity));
  $: keyOptions = pairs.map(pair => ({ value: pair[0], label: digitalIDLabel(pair[0]) }));
  $: keyParts = pairs.find(pair => pair[0] == exportKey) ?? [exportKey];
  $: if (!pairs.some(pair => pair[0] == exportKey)) {
    exportKey = pairs[0]?.[0] ?? null;
  }
  $: okDisabled = !exportKey && $t`There is no Digital ID for ${identity.emailAddress} yet`;

  export async function save() {
    for (let keyPart of keyParts) {
      await exportDigitalID(identity, keyPart, withPrivateKey);
    }
    if (withPrivateKey && deleteAfterExport &&
        await showMessageBox($t`Delete Digital ID`, $t`You will no longer be able to read messages that are encrypted with this Digital ID, neither old nor new ones, unless you import the exported file again. Do you want to delete the Digital ID ${keyName(exportKey)} from this computer?`)) {
      await removeDigitalID(identity, keyParts);
    }
    dispatch("change", identity);
  }
</script>

<style>
  .digital-id {
    gap: 12px;
  }
  .hint {
    color: var(--lo-fg-secondary);
    font-size: var(--lo-font-size-small);
  }
  .digital-id :global(input.code) {
    font-family: "Cascadia Mono", Consolas, monospace;
  }
</style>
