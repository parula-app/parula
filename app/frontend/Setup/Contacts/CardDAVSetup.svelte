<Header
  title={$t`Set up your existing CardDAV addressbook`}
  subtitle=""
/>
{#if isOAuth2Login}
  <OAuth2Login account={config}
    onContinue={() => catchErrors(verifyLogin, errorUI.showError)}
    onCancel={() => isOAuth2Login = false}
    onError={errorUI.showError}
    />
{:else}
  <vbox flex class="account">
    <grid>
      <label for="name">{$t`Name of the addressbook`}</label>
      <input type="text" bind:value={config.name} name="name"
        placeholder={$t`Private`} autofocus />
      <label for="name">{$t`Server URL`}</label>
      <input type="text" bind:value={config.url} name="url"
        placeholder="https://dav.yourcompany.com/contacts/" />
      <label for="name">{$t`Username`}</label>
      <input type="text" bind:value={config.username} name="username"
        placeholder={$t`fred`} />
      <label for="authMethod">{$t`Authentication method`}</label>
      <select bind:value={config.authMethod} name="authMethod">
        <option value={AuthMethod.Password}>{$t`Password`}</option>
        <option value={AuthMethod.OAuth2}>OAuth2 / {$t`MFA *=> Multi-factor authentication`}</option>
      </select>
      {#if config.authMethod == AuthMethod.Password}
        <label for="name">{$t`Password`}</label>
        <Password bind:password={config.password} />
      {/if}
    </grid>
  </vbox>
{/if}

<ErrorMessageInline bind:this={errorUI} />

<ButtonsBottom
  onContinue={() => catchErrors(onContinue, errorUI.showError)}
  canContinue={!!config.name && !!config.url && !!config.username}
  showContinue={!isOAuth2Login}
  canCancel={true}
  onCancel={onCancel}
  />

<script lang="ts">
  import type { Addressbook } from "../../../logic/Contacts/Addressbook";
  import { AuthMethod } from "../../../logic/Abstract/Account";
  import { getOAuth2BuiltIn } from "../../../logic/Auth/OAuth2Util";
  import CardDavSelectAddressbook from "./CardDAVSelectAddressbook.svelte";
  import Password from "../Shared/Password.svelte";
  import OAuth2Login from "../Shared/OAuth2Login.svelte";
  import ButtonsBottom from "../Shared/ButtonsBottom.svelte";
  import Header from "../Shared/Header.svelte";
  import ErrorMessageInline from "../../Shared/ErrorMessageInline.svelte";
  import { catchErrors } from "../../Util/error";
  import { assert } from "../../../logic/util/util";
  import { gt, t } from "../../../l10n/l10n";

  /** in/out */
  export let config: Addressbook;
  /** out */
  export let showPage: ConstructorOfATypedSvelteComponent;
  export let onCancel = (event: Event) => undefined;

  let errorUI: ErrorMessageInline;
  let isOAuth2Login = false;
  config.authMethod ||= AuthMethod.Password;

  async function onContinue() {
    errorUI.clearError();
    if (config.authMethod == AuthMethod.OAuth2) {
      config.oAuth2 ??= getOAuth2BuiltIn(config);
      assert(config.oAuth2, gt`Could not find OAuth2 config for ${config.url}`);
      isOAuth2Login = true;
    } else {
      await verifyLogin();
    }
  }

  async function verifyLogin() {
    isOAuth2Login = false;
    await config.verifyLogin();
    showPage = CardDavSelectAddressbook;
  }
</script>

<style>
  grid {
    grid-template-columns: max-content auto;
    align-items: center;
    margin: 32px;
    gap: 8px 24px;
  }
</style>
