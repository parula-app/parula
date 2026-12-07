<!-- Guides the user to an S/MIME key with a certificate:
  Create the secret key, request the certificate from a CA, and add the certificate -->
<vbox class="smime-steps">
  <MultiStep number={1} {current}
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
  </MultiStep>
  <MultiStep number={2} {current}
    title={$t`Certificate request`}
    explanation={$t`A certificate confirms that this email address is yours. Certificate authorities (CA) or your company can issue certificates. Save this request, and upload it on the website of a CA. The request contains your name, your email address and the public part of your key, but not your secret key.`}>
    <EncryptionCertificateRequest {key} {identity} onSaved={() => { requestSaved = true; error = null; }} errorCallback={showError} />
  </MultiStep>
  <MultiStep number={3} {current}
    title={$t`Certificate`}
    explanation={$t`The CA checks that the email address is yours, and then gives you the certificate file.`}>
    <hbox class="buttons">
      <Button
        label={$t`Add certificate…`}
        icon={FileIcon}
        onClick={onAddCertificate}
        errorCallback={showError}
        />
    </hbox>
  </MultiStep>
  <ErrorMessageInline ex={error} />
</vbox>

<FileSelector {acceptFileTypes} bind:this={fileSelector} />

<script lang="ts">
  import { SMIMEPrivateKey } from "../../../../logic/Mail/Encryption/SMIME/SMIMEPrivateKey";
  import { MailIdentity } from "../../../../logic/Mail/MailIdentity";
  import { readPublicKeyFile } from "../../../../logic/Mail/Encryption/KeyUtils";
  import MultiStep from "../../../Shared/MultiStep.svelte";
  import EncryptionCertificateRequest from "./EncryptionCertificateRequest.svelte";
  import FileSelector from "../../../Mail/Composer/Attachments/FileSelector.svelte";
  import ErrorMessageInline from "../../../Shared/ErrorMessageInline.svelte";
  import Button from "../../../Shared/Button.svelte";
  import PlusIcon from "lucide-svelte/icons/plus";
  import FileIcon from "lucide-svelte/icons/file-lock";
  import { assert } from "../../../../logic/util/util";
  import { gt, t } from "../../../../l10n/l10n";

  export let identity: MailIdentity;
  /** null, until the user created it in step 1 */
  export let key: SMIMEPrivateKey = null;
  /** For a post-quantum encryption key, e.g. "mlKem768". Its request is signed by our signing key. RFC 9883 */
  export let kem: string = null;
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
    key = await SMIMEPrivateKey.createNewPrivateKey(identity.emailAddress, kem);
    identity.encryptionPrivateKeys.add(key);
    await identity.account.save();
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
  .buttons {
    gap: 8px;
    flex-wrap: wrap;
    margin-block-start: 4px;
  }
</style>
