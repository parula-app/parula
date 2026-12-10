import type { EMail } from "../../logic/Mail/EMail";
import type { Topic } from "../../logic/Topic/Topic";
import { selectedSearchTab } from "./Selected";
import { SearchView } from "./LeftPane/SearchSwitcher.svelte";
import { MustangApp } from "../AppsBar/MustangApp";
import { openApp } from "../AppsBar/selectedApp";
import { AppWindow } from "../MainWindow/AppWindow";
import ComposerWindow from "./Composer/ComposerWindow.svelte";
import { MailBody } from "../../logic/Mail/MailBody";
import { showError } from "../Util/error";
import { getLocalStorage } from "../Util/LocalStorage";
import { OAuth2Tab, oAuth2TabsOpen } from "../../logic/Auth/UI/OAuth2Tab";
import { appGlobal } from "../../logic/app";
import { PromiseAllDone } from "../../logic/util/flow/PromiseAllDone";
import mailIcon from '../asset/icon/appBar/mail.svg?raw';
import EditIcon from "lucide-svelte/icons/pencil";
import AuthIcon from "lucide-svelte/icons/key-round";
import { derived, get, writable } from "svelte/store";
import type { Component } from "svelte";
import { ArrayColl, type Collection } from "svelte-collections";
import { gt } from "../../l10n/l10n";

export class MailMustangApp extends MustangApp {
  id = "mail";
  name = gt`Mail`;
  icon = mailIcon;
  appURL = "/mail";
  /** The window that shows the composer. The Lookout frontend sets its own, in each of its main windows. */
  composerWindow = AppWindow.perMainWindow(() => writable<Component<{ mail: EMail }>>(ComposerWindow));
  /** Mails that the user is writing outside of the composer sub-apps, e.g. Lookout's inline replies. Per window, see `AppWindow.perWindow()`. */
  inlineDrafts: Collection<EMail> = AppWindow.perWindow(() => new ArrayColl<EMail>());

  /**
   * Opens the mail composer.
   * In a main window, as part of the Mail app, unless the user wants it always in a new window.
   * In other windows, in a new window.
   */
  writeMail(mail: EMail) {
    let appWindow = AppWindow.current();
    if (!appWindow.isMainWindow || getLocalStorage("mail.send.newWindow", false).value) {
      this.writeMailInNewWindow(mail)
        .catch(showError);
      return;
    }
    let composerApp = new WriteMailMustangApp();
    composerApp.title = derived(mail, () => mail.subject ?? composerApp.name);
    composerApp.windowParams = { mail: mail };
    mailMustangApp.subApps.add(composerApp);
    openApp(composerApp, composerApp.windowParams);
  }

  showTopic(topic: Topic) {
    AppWindow.current().mainWindow.uiState(selectedSearchTab).set(SearchView.Topic);
    super.showTopic(topic);
  }

  async writeMailInNewWindow(mail: EMail) {
    await AppWindow.current().open(get(this.composerWindow), { mail }, 1000);
  }

  /** The mails that the user is writing, if they already have some text of the user */
  draftsWithText(): ArrayColl<EMail> {
    let drafts = new ArrayColl<EMail>();
    for (let app of this.subApps) {
      if (app instanceof WriteMailMustangApp && new MailBody(app.windowParams.mail.html).hasUserText) {
        drafts.add(app.windowParams.mail);
      }
    }
    for (let appWindow of AppWindow.all) {
      for (let mail of appWindow.uiState(this.inlineDrafts)) {
        if (new MailBody(mail.html).hasUserText) {
          drafts.add(mail);
        }
      }
    }
    return drafts;
  }

  /** @see `ComposeActions.saveDraftOnQuit()` */
  async saveDraftsOnQuit(): Promise<void> {
    let saves = new PromiseAllDone();
    for (let mail of this.draftsWithText()) {
      saves.add(mail.compose.saveDraftOnQuit());
    }
    await saves.wait();
  }

  login(tab: OAuth2Tab): LoginDialogMustangApp {
    let loginApp = new LoginDialogMustangApp();
    let account = tab.oAuth2.account;
    loginApp.title = derived(account, () => gt`Login to ${account.name}`);
    loginApp.windowParams = { dialog: tab };
    mailMustangApp.subApps.add(loginApp);
    openApp(loginApp, loginApp.windowParams);
    return loginApp;
  }
}

export const mailMustangApp = new MailMustangApp();

export class WriteMailMustangApp extends MustangApp {
  id = "mail-write";
  name = gt`Compose`;
  icon = EditIcon;
  appURL = "/mail/compose";
}

export class LoginDialogMustangApp extends MustangApp {
  id = "auth-login";
  name = gt`Login`;
  icon = AuthIcon;
  appURL = "/login";
}

const tabsObserver = {
  added(tabs: OAuth2Tab[]) {
    for (let tab of tabs) {
      // TODO simplify, using URLs? But remove correctly.
      tab.mustangApp = mailMustangApp.login(tab);
    }
  },
  removed(tabs: OAuth2Tab[]) {
    for (let tab of tabs) {
      mailMustangApp.subApps.remove(tab.mustangApp);
    }
    openApp(mailMustangApp, {});
  },
};
oAuth2TabsOpen.registerObserver(tabsObserver);
(appGlobal as any)._oAuth2TabsObserver = tabsObserver; // HACK to keep it alive
