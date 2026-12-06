<vbox class="key-import">
  {#if showImport || showCreateSMIME}
    <hbox class="header">
      <hbox class="title">{showImport ? $t`Import secret key` : $t`New S/MIME key`}</hbox>
      <hbox flex />
      <RoundButton
        label={$t`Close`}
        icon={CloseIcon}
        onClick={onClose}
        border={false}
        classes="plain close"
        padding="4px"
        />
    </hbox>
  {/if}
  {#if showImport}
    <MultiStep number={1} current={importStep}
      title={$t`Key file`}
      explanation={$t`The file with your secret key, from your backup, your company, or your certificate authority.`}>
      <hbox class="file">
        <Button
          label={$t`Select file…`}
          icon={FileIcon}
          onClick={onSelectFile}
          errorCallback={showError}
          />
        {#if file}
          <hbox class="filename">{file.name}</hbox>
        {/if}
      </hbox>
    </MultiStep>
    <MultiStep number={2} current={importStep}
      title={$t`Password`}>
      <hbox class="password">
        <input type="password" bind:value={passphrase} bind:this={passwordInput}
          on:keydown={event => onKeyEnter(event, () => catchErrors(onImportWithPassword, showError))} />
        <Button
          label={$t`Import`}
          onClick={onImportWithPassword}
          errorCallback={showError}
          classes="password-ok"
          />
      </hbox>
    </MultiStep>
    <ErrorMessageInline ex={error} />
  {:else if showCreateSMIME}
    <EncryptionSMIMESteps {identity} {kem} onDone={onClose} />
  {:else}
    <hbox class="import">
      <hbox class="label">{$t`Import from`}</hbox>
      <hbox class="buttons">
        <hbox bind:this={appsButton}>
          <!--
          <Button
            label={$t`App`}
            icon={AppIcon}
            onClick={onImportFromApps}
            />
          -->
        </hbox>
        <Button
          label={$t`File`}
          icon={FileIcon}
          onClick={onImportFromFile}
          />
        <hbox class="spacer" />
        <RoundButton
          label={$t`Close`}
          icon={CloseIcon}
          onClick={onClose}
          border={false}
          classes="plain close"
          padding="4px"
          />
      </hbox>
    </hbox>
    <hbox class="create buttons">
      <Checkbox
        bind:checked={postQuantumSignatures}
        label={$t`Post-quantum signatures`}
        />
      <Button
        label={$t`Create new PGP key`}
        icon={PlusIcon}
        onClick={onCreateNewPGP}
        />
      <Button
        label={$t`Create new S/MIME key`}
        icon={PlusIcon}
        onClick={() => onCreateNewSMIME()}
        />
    </hbox>
    {#if postQuantumSignatures}
      <hbox class="create">{$t`Thunderbird and many other apps can't read this key yet`}</hbox>
    {/if}
    <hbox class="create buttons">
      <vbox>
        <label>
          <input type="radio" value={true} bind:group={useDualMLKEM} />
          {$t`ML-KEM and ECDH combined: secret as long as one of the two is unbroken (recommended)`}
        </label>
        <label>
          <input type="radio" value={false} bind:group={useDualMLKEM} />
          {$t`Only ML-KEM: what public certificate authorities issue for now`}
        </label>
      </vbox>
      <!-- The partner of ML-KEM must also exchange keys: ECDH or RSA-OAEP. P-256: on the short list of the composite draft (section 10.3) and in CA/B Forum ballot SMC019; X25519 isn't. -->
      <Button
        label={$t`Create new post-quantum S/MIME encryption key`}
        icon={PlusIcon}
        onClick={() => onCreateNewSMIME(useDualMLKEM ? "MLKEM768-ECDH-P256-SHA3-256" : "mlKem768")}
        />
    </hbox>
  {/if}
</vbox>

<FileSelector {acceptFileTypes} bind:this={fileSelector} />

<Menu bind:isMenuOpen={isAppsMenuOpen} anchor={appsButton}>
  <MenuItem label="Thunderbird" onClick={onImportFromThunderbird} />
  <MenuItem label="Outlook" onClick={onImportFromOutlook} />
  <MenuItem label="Apple Mail" onClick={onImportFromAppleMail} />
  <MenuItem label="GnuPG" onClick={onImportFromGnuPG} />
</Menu>

<script lang="ts">
  import { PGPPrivateKey } from "../../../../logic/Mail/Encryption/PGP/PGPPrivateKey";
  import { SMIMEPrivateKey } from "../../../../logic/Mail/Encryption/SMIME/SMIMEPrivateKey";
  import { MailIdentity } from "../../../../logic/Mail/MailIdentity";
  import { importPrivateKey, needsPassphrase, readPrivateKeyFile } from "../../../../logic/Mail/Encryption/KeyUtils";
  import MultiStep from "../../../Shared/MultiStep.svelte";
  import EncryptionSMIMESteps from "./EncryptionSMIMESteps.svelte";
  import FileSelector from "../../../Mail/Composer/Attachments/FileSelector.svelte";
  import ErrorMessageInline from "../../../Shared/ErrorMessageInline.svelte";
  import Menu from "../../../Shared/Menu/Menu.svelte";
  import MenuItem from "../../../Shared/Menu/MenuItem.svelte";
  import RoundButton from "../../../Shared/RoundButton.svelte";
  import Button from "../../../Shared/Button.svelte";
  import Checkbox from "../../../Shared/Checkbox.svelte";
  import PlusIcon from "lucide-svelte/icons/plus";
  import FileIcon from "lucide-svelte/icons/file-lock";
  import AppIcon from "lucide-svelte/icons/app-window";
  import CloseIcon from "lucide-svelte/icons/x";
  import { onKeyEnter } from "../../../Util/util";
  import { catchErrors } from "../../../Util/error";
  import { assert } from "../../../../logic/util/util";
  import { tick } from "svelte";
  import { gt, t } from "../../../../l10n/l10n";

  export let identity: MailIdentity;
  /** in/out */
  export let isOpen: boolean;
  export let showObsolete: boolean;

  function onClose() {
    showImport = false;
    showCreateSMIME = false;
    isOpen = false;
  }

  let showImport = false;
  /** 1: The user picks the file, 2: The user enters its password */
  let importStep = 1;
  let file: File | null = null;
  let passphrase = "";
  let passwordInput: HTMLInputElement;
  let error: Error | null = null;
  function showError(ex: Error) {
    error = ex;
  }

  async function onImportFromFile() {
    showImport = true;
    await onSelectFile();
  }

  let fileSelector: FileSelector;
  const acceptFileTypes = [ "application/pgp-secret-keys", ".asc", "application/pkcs8", "application/x-pem-file", ".key", "application/x-pkcs12", ".p12", ".pfx", "text/plain" ];
  async function onSelectFile() {
    error = null;
    importStep = 1;
    file = await fileSelector.selectFile();
    if (!file) {
      return;
    }
    if (!await needsPassphrase(file)) {
      await importFile("");
      return;
    }
    importStep = 2;
    await tick();
    passwordInput.focus();
  }

  async function onImportWithPassword() {
    error = null;
    await importFile(passphrase);
  }

  async function importFile(passphrase: string) {
    let fileContent = await readPrivateKeyFile(file, passphrase);
    let key = await importPrivateKey(fileContent, passphrase);
    let existing = identity.encryptionPrivateKeys.find(existing => existing.id == key.id);
    if (!existing) {
      identity.encryptionPrivateKeys.add(key);
    } else if (existing instanceof SMIMEPrivateKey) {
      // Re-import of the same key, possibly with new certificates in the file
      await existing.addCertificates(fileContent);
    }
    if (key.obsolete) {
      showObsolete = true;
    }
    onClose();
    await identity.account.save();
  }

  let isAppsMenuOpen = false;
  let appsButton: HTMLElement;
  async function onImportFromApps() {
    isAppsMenuOpen = true;
  }
  async function onImportFromThunderbird() {
    isOpen = false;
  }
  async function onImportFromGnuPG() {
    isOpen = false;
  }
  async function onImportFromOutlook() {
    isOpen = false;
  }
  async function onImportFromAppleMail() {
    isOpen = false;
  }

  let postQuantumSignatures = false;
  async function onCreateNewPGP() {
    assert(!identity.isCatchAll, gt`Cannot create keys for catch-all email addresses. Please create an identity with a specific email address.`);
    let key = await PGPPrivateKey.createNewPrivateKey({
      realname: identity.realname,
      emailAddress: identity.emailAddress,
      postQuantumSignatures,
    });
    identity.encryptionPrivateKeys.add(key);
    isOpen = false;
    await identity.account.save();
  }

  let useDualMLKEM = true;

  let showCreateSMIME = false;
  /** For a post-quantum encryption key, e.g. "mlKem768" */
  let kem: string = null;
  function onCreateNewSMIME(newKEM: string = null) {
    kem = newKEM;
    showCreateSMIME = true;
    isOpen = true; // Stay open, when step 1 adds the new key
  }
  </script>

<style>
  .key-import {
    background-color: var(--offset-bg);
    color: var(--offset-fg);
    border-radius: 2px;
    box-shadow: 1px 1px 1px 0px rgba(0, 0, 0, 15%);
    margin: 4px 0px;
    padding: 12px 16px;
  }
  .import {
    align-items: center;
    margin-block-start: 8px;
    margin-block-end: 8px;
  }
  .create {
    justify-content: end;
    margin-block-end: 4px;
  }
  .label {
    margin-inline-end: 12px;
  }
  .header {
    align-items: center;
    margin-block-end: 4px;
  }
  .title {
    font-weight: bold;
  }
  .file,
  .password {
    align-items: center;
    gap: 12px;
  }
  .password input {
    flex: 1 1 0;
    min-width: 0;
  }
  .filename {
    overflow-wrap: anywhere;
  }
  .buttons {
    gap: 8px;
    flex-wrap: wrap;
  }
  .import .buttons {
    justify-content: end;
    flex: 1 1 0;
  }
  .spacer {
    flex: 1 1 0;
  }
  .buttons :global(.close) {
    align-self: start;
    margin-inline-end: -8px;
    margin-block-start: -4px;
  }
</style>
