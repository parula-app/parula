// @vitest-environment happy-dom
// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../../logic/app";
import { MailAccount } from "../../../../logic/Mail/MailAccount";
import { Folder, SpecialFolder } from "../../../../logic/Mail/Folder";
import { DummyMailStorage } from "../../../../logic/Mail/Store/DummyMailStorage";
import { FilterRuleAction, LocalFilterRule } from "../../../../logic/Mail/FilterRules/FilterRuleAction";
import { ServerFilterRule } from "../../../../logic/Mail/FilterRules/ServerFilterRule";
import { FilterMoment } from "../../../../logic/Mail/FilterRules/FilterMoments";
import { availableTags, getTagByName } from "../../../../logic/Abstract/Tag";
import Rules from "../../../../frontend/Settings/Mail/Rules.svelte";
import { flushSync, mount, unmount } from "svelte";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

beforeAll(() => {
  (globalThis as any).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

/** `json.readOnly`: The server doesn't allow changes. `json.parts`: The parts that we don't understand. */
class TestServerRule extends ServerFilterRule {
  get isReadOnly(): boolean {
    return this.json.readOnly == true;
  }
  protected get sections(): Record<string, Record<string, any>> {
    return { "": this.json.parts ?? {} };
  }
  protected isUnderstood(): boolean {
    return false;
  }
}

/** Optionally with a server that runs filter rules */
class TestAccount extends MailAccount {
  hasServerRules = false;
  /** The names of the server rules, for each save */
  readonly uploads: string[][] = [];

  get canServerFilterRules(): boolean {
    return this.hasServerRules;
  }
  newServerFilterRule(json: any): ServerFilterRule {
    return new TestServerRule(this, json);
  }
  protected async fetchServerFilterRules(): Promise<FilterRuleAction[]> {
    return this.filterRuleActions.contents.filter(rule => rule.serverID).map(rule => rule.clone());
  }
  protected async uploadServerFilterRules(rules: FilterRuleAction[]): Promise<void> {
    this.uploads.push(rules.map(rule => rule.name));
    for (let rule of rules) {
      rule.serverID ??= "id-" + rule.name;
    }
  }
}

let account: TestAccount;
let target: HTMLElement;
let app: any;

beforeEach(() => {
  availableTags.clear();
  getTagByName("Important");
  getTagByName("Later");
  appGlobal.remoteApp = {} as any;
  account = new TestAccount();
  account.name = "Test";
  account.emailAddress = "user@example.com";
  account.storage = new DummyMailStorage();
  for (let [name, specialFolder] of [["INBOX", SpecialFolder.Inbox], ["Archive", SpecialFolder.Archive]] as const) {
    let folder = new Folder(account);
    folder.name = folder.id = name;
    folder.specialFolder = specialFolder;
    account.rootFolders.add(folder);
  }
});

afterEach(() => {
  unmount(app);
  target.remove();
});

function showRulesPage() {
  target = document.createElement("div");
  document.body.append(target);
  app = mount(Rules, { target, props: { account } });
  flushSync();
}

function newRule(name: string): FilterRuleAction {
  let rule = new LocalFilterRule(account);
  rule.name = name;
  account.filterRuleActions.add(rule);
  return rule;
}

/** @param json @see `TestServerRule` */
function newServerRule(name: string, json: any): ServerFilterRule {
  let rule = account.newServerFilterRule(null);
  rule.name = name;
  rule.serverID = "rule-1";
  rule.json = json;
  account.filterRuleActions.add(rule);
  return rule;
}

function click(el: HTMLElement) {
  el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  flushSync();
}

/** In the Action box, not in the Criteria */
function checkbox(label: string): HTMLElement {
  let found = [...target.querySelectorAll("vbox.rule-action > hbox.checkbox")]
    .filter(el => el.querySelector("label")?.textContent.trim().startsWith(label));
  expect(found.length, `checkbox ${label}`).toBe(1);
  return found[0] as HTMLElement;
}

/** true = checked, false = explicitly off, null = indetermined */
function checkboxState(label: string): boolean | null {
  let el = checkbox(label);
  return el.classList.contains("on") ? true :
    el.classList.contains("off") ? false : null;
}

function clickRule(name: string) {
  let row = [...target.querySelectorAll("hbox.rule-item")]
    .find(el => el.textContent.trim() == name);
  click(row.parentElement as HTMLElement);
}

function clickFolder(name: string) {
  let line = [...target.querySelectorAll("vbox.rule-action hbox.folder")]
    .find(el => el.querySelector("hbox.label")?.textContent.trim() == name);
  click(line as HTMLElement);
}

function clickTag(name: string) {
  let bubble = [...target.querySelectorAll("vbox.rule-action hbox.tag")]
    .find(el => el.textContent.trim() == name);
  click(bubble as HTMLElement);
}

test("The tag action shows the tags to select, and stays checked", () => {
  newRule("Newsletters");
  showRulesPage();

  expect(checkboxState("Tags")).toBe(null);
  expect(target.textContent).not.toContain("Important");
  click(checkbox("Tags"));

  expect(checkboxState("Tags")).toBe(true);
  expect(target.textContent).toContain("Important");
  expect(target.textContent).toContain("Later");
});

test("The folder action shows the folders to select, and stays checked", () => {
  newRule("Newsletters");
  showRulesPage();

  expect(checkboxState("Move to folder")).toBe(null);
  click(checkbox("Move to folder"));

  expect(checkboxState("Move to folder")).toBe(true);
  expect(target.textContent).toContain("Archive");
});

test("The folder that the user picks is set on the rule", () => {
  let rule = newRule("Newsletters");
  showRulesPage();

  click(checkbox("Move to folder"));
  clickFolder("Archive");

  expect(checkboxState("Move to folder")).toBe(true);
  expect(rule.toFolder?.name).toBe("Archive");
});

test("The delete action clears the tag and folder actions", () => {
  let rule = newRule("Newsletters");
  showRulesPage();

  click(checkbox("Tags"));
  clickTag("Important");
  click(checkbox("Delete"));

  expect(checkboxState("Delete")).toBe(true);
  expect(checkboxState("Tags")).toBe(null);
  expect(rule.addTags.isEmpty).toBe(true);
});

test("The tag stays selected while the user sets other actions", () => {
  let rule = newRule("Newsletters");
  showRulesPage();

  click(checkbox("Tags"));
  clickTag("Important");
  click(checkbox("Mark as read"));

  expect(checkboxState("Tags")).toBe(true);
  expect(rule.addTags.contents.map(tag => tag.name)).toEqual(["Important"]);
  expect(rule.markAsRead).toBe(true);
});

test("The tag action of one rule is not shown for another rule", () => {
  let tagged = newRule("Newsletters");
  tagged.addTags.add(getTagByName("Important"));
  newRule("Bills");
  showRulesPage();

  clickRule("Newsletters");
  expect(checkboxState("Tags")).toBe(true);

  clickRule("Bills");
  expect(checkboxState("Tags")).toBe(null);
});

test("A tag action is still shown after selecting another rule and back", () => {
  newRule("Newsletters");
  newRule("Bills");
  showRulesPage();

  clickRule("Newsletters");
  click(checkbox("Tags"));
  clickTag("Important");
  clickRule("Bills");
  clickRule("Newsletters");

  expect(checkboxState("Tags")).toBe(true);
  expect(target.textContent).toContain("Important");
});

function runByRadio(label: string): HTMLInputElement {
  let found = [...target.querySelectorAll("hbox.run-by label.radio")]
    .filter(el => el.textContent.trim() == label);
  expect(found.length, `radio ${label}`).toBe(1);
  return found[0].querySelector("input");
}

test("Only an account whose server runs rules offers to let the server run the rule", () => {
  newRule("Newsletters");
  showRulesPage();

  expect(target.querySelector("hbox.run-by")).toBeNull();
});

test("The user lets the mail server run a rule", async () => {
  account.hasServerRules = true;
  let rule = newRule("Newsletters");
  rule.markAsRead = true;
  showRulesPage();
  expect(runByRadio("The mail server").checked).toBe(false);

  let radio = runByRadio("The mail server");
  radio.checked = true;
  radio.dispatchEvent(new Event("change", { bubbles: true }));
  flushSync();
  rule = account.filterRuleActions.first;
  expect(account.filterRuleActions.length).toBe(1);
  expect(rule.server).toBe(true);
  expect(rule.markAsRead).toBe(true);
  expect(runByRadio("The mail server").checked).toBe(true);
  let save = [...target.querySelectorAll("button")].find(button => button.textContent.includes("Save"));
  click(save);

  await vi.waitFor(() => expect(account.uploads).toEqual([["Newsletters"]]));
  expect(rule.serverID).toBe("id-Newsletters");
});

test("The user lets Mustang run a server rule again", async () => {
  account.hasServerRules = true;
  newServerRule("Newsletters", {}).markAsRead = true;
  showRulesPage();
  await account.refreshServerFilterRules(); // after the refresh of the page

  let radio = runByRadio("Mustang");
  radio.checked = true;
  radio.dispatchEvent(new Event("change", { bubbles: true }));
  flushSync();
  let rule = account.filterRuleActions.first;
  expect(rule.server).toBe(false);
  expect(rule.markAsRead).toBe(true);
  let save = [...target.querySelectorAll("button")].find(button => button.textContent.includes("Save"));
  click(save);

  await vi.waitFor(() => expect(account.uploads).toEqual([[]]));
  expect(account.filterRuleActions.contents).toEqual([rule]);
});

test("A rule that the mail server cannot run says why, and stays with us", () => {
  account.hasServerRules = true;
  newRule("Sent mails").when = FilterMoment.Outgoing;
  showRulesPage();

  expect(runByRadio("The mail server").disabled).toBe(true);
  expect(target.querySelector(".server-notes").textContent).toContain("Sent mails");
});

test("A server rule that the server doesn't allow to change is read-only, and shows the parts that we can't show", () => {
  account.hasServerRules = true;
  newServerRule("Newsletters", { readOnly: true, parts: { StopProcessingRules: true } });
  showRulesPage();

  expect(target.textContent).toContain("Stop processing rules");
  expect(target.querySelector("input[name=name]").hasAttribute("inert")).toBe(true);
  let save = [...target.querySelectorAll("button")].find(button => button.textContent.includes("Save"));
  expect(save.disabled).toBe(true);
  expect(runByRadio("Mustang").disabled).toBe(true);
});

test("When the server rules become read-only while the page is open, the page shows it", async () => {
  account.hasServerRules = true;
  newServerRule("Newsletters", {});
  showRulesPage();
  await vi.waitFor(() => expect(account.filterRuleActions.first.serverID).toBe("rule-1"));
  expect(target.querySelector("input[name=name]").hasAttribute("inert")).toBe(false);

  // e.g. the server says that classic Outlook keeps its own copy of the rules
  account.serverFilterRulesReadonly = "Outlook keeps a copy";
  flushSync();

  expect(target.textContent).toContain("Outlook keeps a copy");
  expect(target.querySelector("input[name=name]").hasAttribute("inert")).toBe(true);
});

test("A server rule with parts that we can't show stays editable, but can't move to us", () => {
  account.hasServerRules = true;
  newServerRule("Newsletters", { parts: { StopProcessingRules: true } });
  showRulesPage();

  expect(target.textContent).toContain("Stop processing rules");
  expect(target.querySelector("input[name=name]").hasAttribute("inert")).toBe(false);
  expect(runByRadio("Mustang").disabled).toBe(true);
  expect(runByRadio("The mail server").disabled).toBe(false);
});

test("A server rule says at once when the server can't check a criterion, and can't be saved then", async () => {
  account.hasServerRules = true;
  let rule = newServerRule("Newsletters", {});
  let refresh = vi.spyOn(account, "refreshServerFilterRules");
  showRulesPage();
  await refresh.mock.results[0].value;
  let save = [...target.querySelectorAll("button")].find(button => button.textContent.includes("Save"));
  expect(save.disabled).toBe(false);

  rule.criteria.hasAttachmentMIMETypes.add("video/mp4");
  flushSync();
  expect(target.querySelector(".server-notes").textContent).toContain("Newsletters");
  expect(save.disabled).toBe(true);

  rule.criteria.hasAttachmentMIMETypes.clear();
  flushSync();
  expect(target.querySelector(".server-notes")).toBe(null);
  expect(save.disabled).toBe(false);
});

test("When the server rule is loaded again, the page shows the criteria and actions of the server", async () => {
  account.hasServerRules = true;
  let rule = newServerRule("Newsletters", {});
  vi.spyOn(account as any, "fetchServerFilterRules").mockResolvedValue([rule.clone()]);
  // The server doesn't have the user's change, e.g. because saving failed
  rule.criteria.bodyText = "apple";
  rule.markAsRead = true;
  let refresh = vi.spyOn(account, "refreshServerFilterRules");
  showRulesPage();
  await refresh.mock.results[0].value;
  flushSync();

  expect(rule.criteria.bodyText).toBe(null);
  expect(target.querySelector<HTMLInputElement>("input[type=search]").value).toBe("");
  expect(checkboxState("Mark as read")).toBe(null);
});

/** In the Criteria box */
function criterion(label: string): HTMLElement {
  let found = [...target.querySelectorAll("vbox.search-criteria > hbox.checkbox")]
    .filter(el => el.querySelector("label")?.textContent.trim().startsWith(label));
  expect(found.length, `criterion ${label}`).toBe(1);
  return found[0] as HTMLElement;
}

test("For a server rule, the criteria and actions that the server can't run are disabled, and say why", async () => {
  account.hasServerRules = true;
  newServerRule("Newsletters", {});
  let refresh = vi.spyOn(account, "refreshServerFilterRules");
  showRulesPage();
  await refresh.mock.results[0].value;

  for (let el of [criterion("Sent by me"), criterion("Unread"), checkbox("Add star"), checkbox("Mark as spam")]) {
    expect(el.classList.contains("disabled")).toBe(true);
    expect(el.title).toContain("mail server");
  }
  expect(criterion("Person").classList.contains("disabled")).toBe(false);
  expect(checkbox("Delete").classList.contains("disabled")).toBe(false);

  click(criterion("Attachment"));
  let types = target.querySelector<HTMLElement>("vbox.search-criteria .listbox");
  expect(types.title).toContain("mail server");
  expect(types.querySelector("[inert]")).toBeTruthy();
});

test("For a rule that we run, all criteria and actions can be set", () => {
  account.hasServerRules = true;
  newRule("Newsletters");
  showRulesPage();

  for (let el of [criterion("Sent by me"), criterion("Unread"), checkbox("Add star"), checkbox("Mark as spam")]) {
    expect(el.classList.contains("disabled")).toBe(false);
  }
});

test("A server rule offers no 'not starred' and no 'mark as unread', because the server can't run them", async () => {
  account.hasServerRules = true;
  let rule = newServerRule("Newsletters", {});
  let refresh = vi.spyOn(account, "refreshServerFilterRules");
  showRulesPage();
  await refresh.mock.results[0].value;

  click(criterion("Starred"));
  expect(rule.criteria.isStarred).toBe(true);
  click(criterion("Starred"));
  expect(rule.criteria.isStarred).toBe(null);

  click(checkbox("Mark as read"));
  expect(rule.markAsRead).toBe(true);
  click(checkbox("Mark as read"));
  expect(rule.markAsRead).toBe(null);
  expect(rule.cannotRunOnServer).toBe(null);
});

test("While the server rules can't change, a new rule says why the mail server can't run it", () => {
  account.hasServerRules = true;
  // e.g. classic Outlook has rules that the server doesn't have
  account.serverFilterRulesReadonly = "Outlook keeps a copy";
  showRulesPage();

  click(target.querySelector("button[title='Add new rule']"));

  expect(runByRadio("The mail server").disabled).toBe(true);
  expect(target.textContent).toContain("Outlook keeps a copy");
});
