<script lang="ts">
  import { appGlobal } from "../../../logic/app";
  import { appName, siteRoot } from "../../../logic/build";
  import { openExternalURL } from "../../../logic/util/os-integration";
  import { SystemNotification, NotificationKinds } from "../../Shared/SystemNotification";
  import { catchErrors, minorError } from "../../Util/error";
  import { k1DayS } from "../../../logic/util/date";
  import { sleep } from "../../../logic/util/util";
  import { gt } from "../../../l10n/l10n";
  import { onMount } from "svelte";

  onMount(() => catchErrors(updateListener));

  /** Tells the user once per app start that a new version is available,
   * if this installation can't install updates itself, e.g. one from the MSI.
   * Otherwise, electron-updater downloads the update and notifies. */
  async function updateListener() {
    // #if [!WEBMAIL && !MOBILE]
    if (await appGlobal.remoteApp.canInstallUpdate()) {
      return;
    }
    while (!await haveUpdate()) {
      await sleep(k1DayS);
    }
    let notification = new SystemNotification(new NotificationKinds(["popup"]),
      gt`Update for ${appName}`, gt`A new version is available. Click here to download it.`, "Update");
    notification.onClick = () => catchErrors(() => openExternalURL(siteRoot + "/download"));
    await notification.show();
    // #endif
  }

  async function haveUpdate(): Promise<boolean> {
    try {
      return await appGlobal.remoteApp.checkForUpdate();
    } catch (ex) {
      minorError(ex); // e.g. offline, so try again tomorrow
      return false;
    }
  }
</script>
