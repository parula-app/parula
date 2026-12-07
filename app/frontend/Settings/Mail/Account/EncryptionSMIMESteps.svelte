<!-- Guides the user to an S/MIME key with a certificate:
  Create the secret key, request the certificate from a CA, and add the certificate -->
<vbox class="smime-steps">
  <EncryptionStep number={1} {current}
    title={$t`Secret key`}
    explanation={$t`Your secret key stays on this device. With it, you sign your emails, and you read encrypted emails.`}>
    {#if !key}
      <hbox class="buttons">
        <Button
          label={$t`Create secret key`}
          icon={PlusIcon}
          onClick={onCreateKey}
          errorCallback={showError}
          />
      </hbox>
    {/if}
  </EncryptionStep>
  <EncryptionStep number={2} {current}
    title={$t`Certificate request`}
    explanation={$t`A certificate confirms that this email address is yours. Certificate authorities (CA) issue certificates. Save this request, and upload it on the website of a CA. The request contains your name, your email address and the public part of your key, but not your secret key.`}>
    <form bind:this={CSRForm}>
      <hbox>
        <hbox class="label">{$t`EMail address`}</hbox>
        <input type="email" bind:value={CSRParams.E} spellcheck={false} required />
      </hbox>
      <hbox>
        <hbox class="label">{$t`Common name`}</hbox>
        <input type="text" bind:value={CSRParams.CN} spellcheck={false} required />
      </hbox>
      {#if CSRParams.OU != undefined}
        <hbox>
          <hbox class="label">{$t`Organizational Unit`}</hbox>
          <input type="text" bind:value={CSRParams.OU} spellcheck={false} />
        </hbox>
      {/if}
      {#if CSRParams.O != undefined}
        <hbox>
          <hbox class="label">{$t`Organization`}</hbox>
          <input type="text" bind:value={CSRParams.O} spellcheck={false} />
        </hbox>
      {/if}
      {#if CSRParams.L != undefined}
        <hbox>
          <hbox class="label">{$t`City / Locality`}</hbox>
          <input type="text" bind:value={CSRParams.L} spellcheck={false} />
        </hbox>
      {/if}
      {#if CSRParams.ST != undefined}
        <hbox>
          <hbox class="label">{$t`State / Region`}</hbox>
          <input type="text" bind:value={CSRParams.ST} spellcheck={false} />
        </hbox>
      {/if}
      {#if CSRParams.C != undefined}
        <hbox>
          <hbox class="label">{$t`Country code`}</hbox>
          <input type="text" bind:value={CSRParams.C} spellcheck={false} size=2 minlength=2 maxlength=2 pattern="[A-Za-z]+" />
        </hbox>
      {/if}
      <hbox class="buttons">
        <Button
          label={$t`Save certificate request to file...`}
          icon={FileIcon}
          onClick={onExportCSR}
          errorCallback={showError}
          />
        <ButtonMenu buttonIcon={PlusIcon} label={$t`Toggle fields`}>
          <MenuItem
            label={$t`EMail address`}
            disabled={true}
            classes="font-normal" />
          <MenuItem
            label={$t`Common name`}
            disabled={true}
            classes="font-normal" />
          <MenuItem
            label={$t`Organizational unit`}
            onClick={() => toggleCSRParam("OU")}
            classes="font-normal" />
          <MenuItem
            label={$t`Organization`}
            onClick={() => toggleCSRParam("O")}
            classes="font-normal" />
          <MenuItem
            label={$t`City / Locality`}
            onClick={() => toggleCSRParam("L")}
            classes="font-normal" />
          <MenuItem
            label={$t`State / Region`}
            onClick={() => toggleCSRParam("ST")}
            classes="font-normal" />
          <MenuItem
            label={$t`Country`}
            onClick={() => toggleCSRParam("C")}
            classes="font-normal" />
        </ButtonMenu>
      </hbox>
    </form>
  </EncryptionStep>
  <EncryptionStep number={3} {current}
    title={$t`Certificate`}
    explanation={$t`The CA checks that the email address is yours, and then gives you the certificate file. Add it here.`}>
    <hbox class="buttons">
      <Button
        label={$t`Add certificate…`}
        icon={FileIcon}
        onClick={onAddCertificate}
        errorCallback={showError}
        />
    </hbox>
  </EncryptionStep>
  <ErrorMessageInline ex={error} />
</vbox>

<FileSelector {acceptFileTypes} bind:this={fileSelector} />

<script lang="ts">
  import { SMIMEPrivateKey } from "../../../../logic/Mail/Encryption/SMIME/SMIMEPrivateKey";
  import { MailIdentity } from "../../../../logic/Mail/MailIdentity";
  import { readPublicKeyFile } from "../../../../logic/Mail/Encryption/KeyUtils";
  import { saveBlobAsFile } from "../../../Util/util";
  import EncryptionStep from "./EncryptionStep.svelte";
  import FileSelector from "../../../Mail/Composer/Attachments/FileSelector.svelte";
  import ErrorMessageInline from "../../../Shared/ErrorMessageInline.svelte";
  import ButtonMenu from "../../../Shared/Menu/ButtonMenu.svelte";
  import MenuItem from "../../../Shared/Menu/MenuItem.svelte";
  import Button from "../../../Shared/Button.svelte";
  import PlusIcon from "lucide-svelte/icons/plus";
  import FileIcon from "lucide-svelte/icons/file-lock";
  import { assert } from "../../../../logic/util/util";
  import { gt, t } from "../../../../l10n/l10n";

  export let identity: MailIdentity;
  /** null, until the user created it in step 1 */
  export let key: SMIMEPrivateKey = null;
  /** After the user added the certificate */
  export let onDone: () => void;

  /** A key from before probably waits for its certificate */
  let requestSaved = !!key;
  $: current = !key ? 1 : requestSaved ? 3 : 2;

  let error: Error | null = null;
  function showError(ex: Error) {
    error = ex;
  }

  async function onCreateKey() {
    error = null;
    assert(!identity.isCatchAll, gt`Cannot create keys for catch-all email addresses. Please create an identity with a specific email address.`);
    key = await SMIMEPrivateKey.createNewPrivateKey(identity.emailAddress);
    identity.encryptionPrivateKeys.add(key);
    await identity.account.save();
  }

  let CSRParams: Record<string, string | undefined> = {
    E: identity.emailAddress,
    CN: identity.realname,
    C: new Intl.Locale(navigator.language).region,
  };
  let CSRForm: HTMLFormElement;
  function toggleCSRParam(field: string) {
    CSRParams[field] = CSRParams[field] == undefined ? "" : undefined;
  }
  async function onExportCSR() {
    error = null;
    CSRParams.C = CSRParams.C?.toUpperCase();
    if (CSRForm.reportValidity()) {
      await saveBlobAsFile(await key.generateCSRFile(CSRParams));
      requestSaved = true;
    }
  }

  let fileSelector: FileSelector;
  const acceptFileTypes = [ "application/x-x509-email-cert", "application/x-x509-ca-cert", "application/pkix-cert", ".crt", "application/x-pem-file", ".pem", ".p7b", ".p7c" ];
  async function onAddCertificate() {
    error = null;
    let file = await fileSelector.selectFile();
    if (!file) {
      return;
    }
    let fileContent = await readPublicKeyFile(file);
    await key.addCertificateFile(fileContent);
    await identity.account.save();
    onDone();
  }
</script>

<style>
  form {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  form .label {
    min-width: 8em;
    margin-inline-end: 8px;
    opacity: 65%;
  }
  .buttons {
    gap: 8px;
    flex-wrap: wrap;
    margin-block-start: 4px;
  }
</style>
