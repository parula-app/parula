<Header
  title={$t`Set up your Google Drive`}
  subtitle=""
/>
<vbox flex class="account">
  <grid>
    <label for="name">{$t`Account name`}</label>
    <input type="text" bind:value={config.name} name="name"
      placeholder={$t`Private`} autofocus />
    <label for="mail">{$t`Your Google account`}</label>
    <select bind:value={mail} name="mail" on:change={() => catchErrors(onSelectMail)}>
      {#each googleMailAccounts as account}
        <option value={account}>{account.emailAddress}</option>
      {/each}
      <option value={null}>{$t`New Google account`}</option>
    </select>
  </grid>
</vbox>

<ErrorMessageInline bind:this={errorUI} />

<ButtonsBottom
  onContinue={() => catchErrors(onContinue, errorUI.showError)}
  canContinue={!!config.name && !!mail}
  canCancel={true}
  onCancel={onCancel}
  />

<script lang="ts">
  import type { FileSharingAccount } from "../../../logic/Files/FileSharingAccount";
  import { GoogleDriveAccount } from "../../../logic/Files/Google/GoogleDriveAccount";
  import { goTo } from "../../AppsBar/selectedApp";
  import ButtonsBottom from "../Shared/ButtonsBottom.svelte";
  import Header from "../Shared/Header.svelte";
  import ErrorMessageInline from "../../Shared/ErrorMessageInline.svelte";
  import { catchErrors } from "../../Util/error";
  import { t } from "../../../l10n/l10n";

  /** in/out */
  export let config: FileSharingAccount;
  /** out */
  export let showPage: ConstructorOfATypedSvelteComponent;
  export let onCancel = (event: Event) => undefined;

  let errorUI: ErrorMessageInline;
  const googleMailAccounts = GoogleDriveAccount.googleMailAccounts;
  let mail = googleMailAccounts[0];

  async function onContinue() {
    errorUI.clearError();
    await (config as GoogleDriveAccount).addForMailAccount(mail);
    showPage = null;
    await config.syncOnStartup();
  }

  function onSelectMail() {
    if (!mail) {
      goTo("/setup/mail", {});
    }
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
