<!-- The certificate request (CSR) for an S/MIME key, which the user sends to a CA -->
<form bind:this={CSRForm}>
  {#if key?.isKEM}
    <hbox>{$t`Your S/MIME certificate for signing signs the request, and the request has its name and email address.`}</hbox>
  {:else}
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
        <hbox class="label">{$t`Country`}</hbox>
        <CountryDropDown bind:country={CSRParams.C} defaultCountry={CSRParams.E.split(".").pop()} />
      </hbox>
    {/if}
  {/if}
  <hbox class="buttons">
    <Button
      label={$t`Save certificate request to file...`}
      icon={FileIcon}
      onClick={onExportCSR}
      {errorCallback}
      />
    {#if !key?.isKEM}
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
    {/if}
  </hbox>
</form>

<script lang="ts">
  import { SMIMEPrivateKey } from "../../../../logic/Mail/Encryption/SMIME/SMIMEPrivateKey";
  import type { MailIdentity } from "../../../../logic/Mail/MailIdentity";
  import { saveBlobAsFile } from "../../../Util/util";
  import ButtonMenu from "../../../Shared/Menu/ButtonMenu.svelte";
  import MenuItem from "../../../Shared/Menu/MenuItem.svelte";
  import Button from "../../../Shared/Button.svelte";
  import CountryDropDown from "../../../Shared/CountryDropDown.svelte";
  import PlusIcon from "lucide-svelte/icons/plus";
  import FileIcon from "lucide-svelte/icons/file-lock";
  import { showError } from "../../../Util/error";
  import { t } from "../../../../l10n/l10n";

  export let key: SMIMEPrivateKey;
  export let identity: MailIdentity;
  /** After the user saved the request */
  export let onSaved: () => void;
  export let errorCallback = showError;

  let CSRParams: Record<string, string | undefined> = {
    E: identity.emailAddress,
    CN: identity.realname,
    C: "",
  };
  let CSRForm: HTMLFormElement;
  function toggleCSRParam(field: string) {
    CSRParams[field] = CSRParams[field] == undefined ? "" : undefined;
  }
  async function onExportCSR() {
    if (CSRForm.reportValidity()) {
      await saveBlobAsFile(key.isKEM ? await key.generateKEMCSRFile(SMIMEPrivateKey.requestSigningKey(identity)) : await key.generateCSRFile(CSRParams));
      onSaved();
    }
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
