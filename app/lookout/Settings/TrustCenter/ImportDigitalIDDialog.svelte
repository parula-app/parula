<Dialog title={$t`Import Digital ID`} okLabel={$t`Import`} onOK={onOK}
  okDisabled={step == 1 ? $t`Choose the file to import` : step == 2 && $t`Enter the password for this file`}
  width="600px" on:close>
  <vbox class="digital-id">
    <FormGrid columns="150px minmax(0, 1fr)">
      <span>{$t`E-mail address`}</span>
      <ComboBox options={identityOptions} bind:value={identity} label={$t`E-mail address`} />
    </FormGrid>
    <EncryptionStep number={1} current={step}
      title={$t`Import File *=> File that contains the Digital ID to import`}
      explanation={$t`The file with your Digital ID, from your certificate authority or your backup.`}>
      <hbox class="file">
        <TextField value={file?.name ?? ""} readonly label={$t`Import File *=> File that contains the Digital ID to import`} />
        <DialogButton label={$t`Browse… *=> Choose a file on the computer`} onClick={onBrowse} />
      </hbox>
    </EncryptionStep>
    <EncryptionStep number={2} current={step}
      title={$t`Password`}
      explanation={file && !needsPassword ? $t`This file has no password.` : $t`The password that you chose for this file.`}>
      <TextField type="password" bind:value={passphrase} bind:inputEl={passwordInput} label={$t`Password`} />
    </EncryptionStep>
    <EncryptionStep number={3} current={step}
      title={$t`Digital ID Name`}>
      <TextField bind:value={name} label={$t`Digital ID Name`} />
    </EncryptionStep>
  </vbox>
</Dialog>

<FileSelector bind:this={fileSelector} {acceptFileTypes} />

<script lang="ts">
  import type { MailIdentity } from "../../../logic/Mail/MailIdentity";
  import { identityLabel, importDigitalID } from "./DigitalIDs";
  import { needsPassphrase } from "../../../logic/Mail/Encryption/KeyUtils";
  import EncryptionStep from "../../../frontend/Settings/Mail/Account/EncryptionStep.svelte";
  import Dialog from "../../Shared/Dialog/Dialog.svelte";
  import DialogButton from "../../Shared/Dialog/DialogButton.svelte";
  import FormGrid from "../../Shared/Form/FormGrid.svelte";
  import TextField from "../../Shared/Form/TextField.svelte";
  import ComboBox from "../../Shared/Form/ComboBox.svelte";
  import FileSelector from "../../../frontend/Mail/Composer/Attachments/FileSelector.svelte";
  import { createEventDispatcher, tick } from "svelte";
  import { t } from "../../../l10n/l10n";

  export let identity: MailIdentity;
  export let identities: MailIdentity[];
  const dispatch = createEventDispatcher<{ change: MailIdentity }>();

  let fileSelector: FileSelector;
  // <copied from="../../../frontend/Settings/Mail/Account/EncryptionImport.svelte">
  const acceptFileTypes = [ "application/pgp-secret-keys", ".asc", "application/pkcs8", "application/x-pem-file", ".key", "application/x-pkcs12", ".p12", ".pfx", "text/plain" ];
  // </copied>
  let file: File | null = null;
  let needsPassword = false;
  let passphrase = "";
  let passwordInput: HTMLInputElement | HTMLTextAreaElement;
  let name = "";

  $: identityOptions = identities.map(listed => ({ value: listed, label: identityLabel(listed) }));
  /** 1: The user picks the file, 2: The user enters its password, 3: The user may name it */
  $: step = !file ? 1 : needsPassword && !passphrase ? 2 : 3;

  async function onBrowse() {
    let selected = await fileSelector.selectFile();
    if (!selected) {
      return;
    }
    needsPassword = await needsPassphrase(selected);
    file = selected;
    passphrase = "";
    if (needsPassword) {
      await tick();
      passwordInput.focus();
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
  .file {
    gap: 8px;
    align-items: center;
  }
  .file :global(.lo-field) {
    flex: 1 1 0;
    min-width: 0;
  }
</style>
