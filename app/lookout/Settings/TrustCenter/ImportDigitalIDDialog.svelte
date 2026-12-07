<Dialog title={$t`Import Digital ID`} okLabel={$t`Import`} onOK={onOK} okDisabled={!file && $t`Choose the file to import`} width="600px" on:close>
  <vbox class="digital-id">
    <span class="hint">{$t`Import the Digital ID from the file to your computer. You must use the password you entered while exporting the certificate to this file.`}</span>
    <FormGrid columns="150px minmax(0, 1fr) minmax(104px, max-content)">
      <span>{$t`E-mail address`}</span>
      <ComboBox options={identityOptions} bind:value={identity} label={$t`E-mail address`} />
      <span />
      <span>{$t`Import File *=> File that contains the Digital ID to import`}</span>
      <TextField value={file?.name ?? ""} readonly label={$t`Import File *=> File that contains the Digital ID to import`} />
      <DialogButton label={$t`Browse… *=> Choose a file on the computer`} onClick={onBrowse} />
      <span>{$t`Password`}</span>
      <TextField type="password" bind:value={passphrase} label={$t`Password`} />
      <span />
      <span>{$t`Digital ID Name`}</span>
      <TextField bind:value={name} label={$t`Digital ID Name`} />
      <span />
    </FormGrid>
  </vbox>
</Dialog>

<FileSelector bind:this={fileSelector} {acceptFileTypes} />

<script lang="ts">
  import type { MailIdentity } from "../../../logic/Mail/MailIdentity";
  import { identityLabel, importDigitalID } from "./DigitalIDs";
  import Dialog from "../../Shared/Dialog/Dialog.svelte";
  import DialogButton from "../../Shared/Dialog/DialogButton.svelte";
  import FormGrid from "../../Shared/Form/FormGrid.svelte";
  import TextField from "../../Shared/Form/TextField.svelte";
  import ComboBox from "../../Shared/Form/ComboBox.svelte";
  import FileSelector from "../../../frontend/Mail/Composer/Attachments/FileSelector.svelte";
  import { createEventDispatcher } from "svelte";
  import { t } from "../../../l10n/l10n";

  export let identity: MailIdentity;
  export let identities: MailIdentity[];
  const dispatch = createEventDispatcher<{ change: MailIdentity }>();

  let fileSelector: FileSelector;
  // <copied from="../../../frontend/Settings/Mail/Account/EncryptionImport.svelte">
  const acceptFileTypes = [ "application/pgp-secret-keys", ".asc", "application/pkcs8", "application/x-pem-file", ".key", "application/x-pkcs12", ".p12", ".pfx", "text/plain" ];
  // </copied>
  let file: File | null = null;
  let passphrase = "";
  let name = "";

  $: identityOptions = identities.map(listed => ({ value: listed, label: identityLabel(listed) }));

  async function onBrowse() {
    let selected = await fileSelector.selectFile();
    if (selected) {
      file = selected;
    }
  }

  async function onOK() {
    await importDigitalID(identity, file, passphrase, name);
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
</style>
