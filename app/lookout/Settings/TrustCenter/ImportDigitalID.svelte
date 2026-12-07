<vbox class="digital-id">
  <FormGrid columns="150px minmax(0, 1fr)">
    <span>{$t`E-mail address`}</span>
    <ComboBox options={identityOptions} bind:value={identity} label={$t`E-mail address`} />
  </FormGrid>
  <EncryptionStep number={1} current={step}
    title={$t`Import File *=> File that contains the Digital ID to import`}
    explanation={$t`The file with your Digital ID, from your certificate authority, your company, or your backup.`}>
    <hbox class="file">
      <TextField value={file?.name ?? ""} readonly label={$t`Import File *=> File that contains the Digital ID to import`} />
      <DialogButton label={$t`Browse… *=> Choose a file on the computer`} onClick={onBrowse} errorCallback={showError} />
    </hbox>
  </EncryptionStep>
  <EncryptionStep number={2} current={step}
    title={$t`Password`}>
    <TextField type="password" bind:value={passphrase} bind:inputEl={passwordInput} label={$t`Password`} />
  </EncryptionStep>
  <EncryptionStep number={3} current={step}
    title={$t`Digital ID Name`}>
    <TextField bind:value={name} label={$t`Digital ID Name`} />
  </EncryptionStep>
  <ErrorMessageInline ex={error} />
</vbox>

<FileSelector bind:this={fileSelector} {acceptFileTypes} />

<script lang="ts">
  import type { MailIdentity } from "../../../logic/Mail/MailIdentity";
  import { identityLabel, importDigitalID } from "./DigitalIDs";
  import { needsPassphrase } from "../../../logic/Mail/Encryption/KeyUtils";
  import EncryptionStep from "../../../frontend/Settings/Mail/Account/EncryptionStep.svelte";
  import DialogButton from "../../Shared/Dialog/DialogButton.svelte";
  import FormGrid from "../../Shared/Form/FormGrid.svelte";
  import TextField from "../../Shared/Form/TextField.svelte";
  import ComboBox from "../../Shared/Form/ComboBox.svelte";
  import FileSelector from "../../../frontend/Mail/Composer/Attachments/FileSelector.svelte";
  import ErrorMessageInline from "../../../frontend/Shared/ErrorMessageInline.svelte";
  import { createEventDispatcher, tick } from "svelte";
  import { t } from "../../../l10n/l10n";

  export let identity: MailIdentity;
  export let identities: MailIdentity[];
  /** out */
  export let okDisabled: string | false = false;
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
  let error: Error | null = null;
  /** Here in the dialog, because the notification bar of the window is behind the dialog */
  export function showError(ex: Error) {
    error = ex;
  }

  $: identityOptions = identities.map(listed => ({ value: listed, label: identityLabel(listed) }));
  /** 1: The user picks the file, 2: The user enters its password, 3: The user may name it */
  $: step = !file ? 1 : needsPassword && !passphrase ? 2 : 3;
  $: okDisabled = step == 1 ? $t`Choose the file to import` : step == 2 && $t`Enter the password for this file`;

  async function onBrowse() {
    error = null;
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

  export async function save() {
    error = null;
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
