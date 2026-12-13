<Header
  title={$t`Set up your Google Drive`}
  subtitle=""
/>
<vbox flex class="account">
  <grid>
    <label for="name">{$t`Account name`}</label>
    <input type="text" bind:value={config.name} name="name"
      placeholder={$t`Private`} autofocus />
    <label for="username">{$t`Your Google account`}</label>
    <input type="email" bind:value={config.username} name="username"
      placeholder="fred@gmail.com" />
  </grid>
</vbox>

<ErrorMessageInline bind:this={errorUI} />

<ButtonsBottom
  onContinue={() => catchErrors(onContinue, errorUI.showError)}
  canContinue={!!config.name && !!config.username}
  canCancel={true}
  onCancel={onCancel}
  />

<script lang="ts">
  import type { FileSharingAccount } from "../../../logic/Files/FileSharingAccount";
  import type { GoogleDriveAccount } from "../../../logic/Files/Google/GoogleDriveAccount";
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

  async function onContinue() {
    errorUI.clearError();
    config.username = config.username.trim();
    await (config as GoogleDriveAccount).addForEmailAddress(config.username);
    showPage = null;
    await config.syncOnStartup();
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
