<!-- Guides the user to an S/MIME key with a certificate:
  Create the secret key, request the certificate from a CA, and add the certificate.
  Post-quantum: An ML-DSA key for signing and an ML-KEM key for encryption, each with its certificate -->
<vbox class="smime-steps">
  <MultiStep number={1} {current}
    title={$t`Secret key`}
    explanation={postQuantum
      ? $t`Your secret keys stay on this device. A post-quantum key can only sign or only decrypt, so you get 2 keys: one with which you sign your emails, and one with which you read encrypted emails.`
      : $t`Your secret key stays on this device. With it, you sign your emails, and you read encrypted emails.`}>
    {#if !key}
      <Checkbox
        bind:checked={postQuantum}
        label={$t`Post-quantum signatures and encryption`}
        />
      {#if postQuantum}
        <vbox class="post-quantum">
          <vbox>
            <label>
              <input type="radio" value={true} bind:group={useDualMLDSA} />
              {$t`ML-DSA and ECDSA combined: valid as long as one of the two is unbroken (recommended)`}
            </label>
            <label>
              <input type="radio" value={false} bind:group={useDualMLDSA} />
              {$t`Only ML-DSA: what public certificate authorities issue for now`}
            </label>
          </vbox>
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
          <hbox>{$t`Thunderbird and many other apps can't read this key yet`}</hbox>
        </vbox>
      {/if}
      <hbox class="buttons">
        <Button
          label={postQuantum ? $t`Create post-quantum key` : $t`Create secret key`}
          icon={PlusIcon}
          onClick={onCreateKey}
          errorCallback={showError}
          />
      </hbox>
    {/if}
  </MultiStep>
  <MultiStep number={2} {current}
    title={postQuantum ? $t`Certificate request for signing` : $t`Certificate request`}
    explanation={$t`A certificate confirms that this email address is yours. Certificate authorities (CA) or your company can issue certificates. Save this request, and upload it on the website of a CA. The request contains your name, your email address and the public part of your key, but not your secret key.`}>
    <EncryptionCertificateRequest {key} {identity} onSaved={() => { requestSaved = true; error = null; }} errorCallback={showError} />
  </MultiStep>
  <MultiStep number={3} {current}
    title={postQuantum ? $t`Certificate for signing` : $t`Certificate`}
    explanation={$t`The CA checks that the email address is yours, and then gives you the certificate file.`}>
    <hbox class="buttons">
      <Button
        label={$t`Add certificate…`}
        icon={FileIcon}
        onClick={() => onAddCertificate(key)}
        errorCallback={showError}
        />
    </hbox>
  </MultiStep>
  {#if postQuantum}
    <MultiStep number={4} {current}
      title={$t`Certificate request for encryption`}
      explanation={$t`Your key for encryption needs its own certificate. Save this request too, and upload it to the same CA.`}>
      {#if kemKey}
        <EncryptionCertificateRequest key={kemKey} {identity} onSaved={() => { kemRequestSaved = true; error = null; }} errorCallback={showError} />
      {/if}
    </MultiStep>
    <MultiStep number={5} {current}
      title={$t`Certificate for encryption`}
      explanation={$t`The CA gives you a second certificate file, for encryption.`}>
      <hbox class="buttons">
        <Button
          label={$t`Add certificate…`}
          icon={FileIcon}
          onClick={() => onAddCertificate(kemKey)}
          errorCallback={showError}
          />
      </hbox>
    </MultiStep>
  {/if}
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
  import Checkbox from "../../../Shared/Checkbox.svelte";
  import PlusIcon from "lucide-svelte/icons/plus";
  import FileIcon from "lucide-svelte/icons/file-lock";
  import { assert } from "../../../../logic/util/util";
  import { gt, t } from "../../../../l10n/l10n";

  export let identity: MailIdentity;
  /** null, until the user created it in step 1 */
  export let key: SMIMEPrivateKey = null;
  /** Creates an ML-DSA key for signing as `key`, and an ML-KEM key for encryption as `kemKey`, because none can do both */
  export let postQuantum = false;
  /** After the user added the certificate */
  export let onDone: () => void;

  /** Post-quantum: `key` signs its request, once `key` has its certificate. RFC 9883 */
  let kemKey: SMIMEPrivateKey = null;
  let useDualMLDSA = true;
  let useDualMLKEM = true;

  /** A key from before probably waits for its certificate */
  let requestSaved = !!key;
  let certificateAdded = false;
  let kemRequestSaved = false;
  $: current = !key ? 1 : !requestSaved ? 2 : !certificateAdded ? 3 : !kemRequestSaved ? 4 : 5;

  let error: Error | null = null;
  function showError(ex: Error) {
    error = ex;
  }

  async function onCreateKey() {
    error = null;
    assert(!identity.isCatchAll, gt`Cannot create keys for catch-all email addresses. Please create an identity with a specific email address.`);
    if (postQuantum) {
      key = await SMIMEPrivateKey.createNewPrivateKey(identity.emailAddress, useDualMLDSA ? "MLDSA65-ECDSA-P256-SHA512" : "mlDsa65");
      // The partner of ML-KEM must also exchange keys: ECDH or RSA-OAEP. P-256: on the short list of the composite draft (section 10.3) and in CA/B Forum ballot SMC019; X25519 isn't.
      kemKey = await SMIMEPrivateKey.createNewPrivateKey(identity.emailAddress, useDualMLKEM ? "MLKEM768-ECDH-P256-SHA3-256" : "mlKem768");
      identity.encryptionPrivateKeys.addAll([key, kemKey]);
    } else {
      key = await SMIMEPrivateKey.createNewPrivateKey(identity.emailAddress);
      identity.encryptionPrivateKeys.add(key);
    }
    await identity.account.save();
  }

  let fileSelector: FileSelector;
  const acceptFileTypes = [ "application/x-x509-email-cert", "application/x-x509-ca-cert", "application/pkix-cert", ".crt", "application/x-pem-file", ".pem", ".p7b", ".p7c" ];
  async function onAddCertificate(waitingKey: SMIMEPrivateKey) {
    error = null;
    let file = await fileSelector.selectFile();
    if (!file) {
      return;
    }
    let fileContent = await readPublicKeyFile(file);
    await waitingKey.addCertificateFile(fileContent);
    await identity.account.save();
    if (kemKey && waitingKey == key) {
      certificateAdded = true;
      return;
    }
    onDone();
  }
</script>

<style>
  .post-quantum {
    gap: 8px;
    margin-inline-start: 24px;
  }
  .buttons {
    gap: 8px;
    flex-wrap: wrap;
    margin-block-start: 4px;
  }
</style>
