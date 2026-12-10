<hbox class="persons-toolbar window-drag">
  {#if $hasTopicApp && !appGlobal.isMobile} <!-- `RoomsM` has no topic view -->
    <IslandSwitcher faint={$selectedChatView == ChatView.Accounts}>
      <Button
        label={$t`Accounts`}
        icon={ChatIcon}
        iconOnly
        onClick={() => $selectedChatView = ChatView.Accounts}
        selected={$selectedChatView == ChatView.Accounts}
        />
      <Button
        label={$t`Topic`}
        icon={TopicIcon}
        iconOnly={$selectedChatView != ChatView.Topic}
        onClick={() => $selectedChatView = ChatView.Topic}
        selected={$selectedChatView == ChatView.Topic}
        />
    </IslandSwitcher>
  {/if}
  {#if $selectedChatView == ChatView.Topic}
    <TopicDropDown bind:selectedTopic={$selectedTopic} />
  {:else}
    <AccountSelectorRound bind:selectedAccount {accounts} iconDefault={ChatIcon} />
  {/if}
  <hbox flex />
  <hbox class="buttons">
    {#if !$selectedAccount?.isLoggedIn}
      <RoundButton
        label={$t`Login`}
        icon={LoginIcon}
        classes="small"
        iconSize="12px"
        onClick={() => $selectedAccount.loginAndStartup(true)}
        />
    {/if}
    <ButtonMenu bind:isMenuOpen={isButtonMenuOpen}>
      <RoundButton
        slot="control"
        label={$t`New chat`}
        icon={AddIcon}
        iconSize="22px"
        padding="9px"
        onClick={() => isButtonMenuOpen = !isButtonMenuOpen}
        classes="large create"
        />
      <MenuItem
        label={$t`Chat with person`}
        onClick={() => dialogOpenPerson = true}
        />
      <MenuItem
        label={$t`Open existing chat room`}
        onClick={() => dialogOpenChatRoom = true}
        />
      <MenuItem
        label={$t`Create new chat room`}
        onClick={() => dialogNewChatRoom = true}
        />
    </ButtonMenu>
  </hbox>
</hbox>
{#if dialogOpenPerson}
  <vbox class="dialog">
    <hbox class="account">
      {$t`Chat with`}
      <AccountDropDown accounts={appGlobal.chatAccounts} bind:selectedAccount filterByWorkspace={true} />
      <RoundButton
        label={$t`Open`}
        onClick={() => dialogOpenPerson = false}
        icon={XIcon}
        iconSize="16px"
        padding="2px"
        />
    </hbox>
    <PersonAutocomplete skipPersonFunc={filterPerson} onAddPerson={openChatWithPerson} />
    <hbox class="label or">{$t`or enter chat ID`}</hbox>
    <hbox>
      <input type="text" bind:value={chatID} />
      <RoundButton
        label={$t`Open`}
        onClick={onOpenChatID}
        icon={OpenIcon}
        />
    </hbox>
  </vbox>
{:else if dialogOpenChatRoom}
  <vbox class="dialog">
    <hbox class="account">
      {$t`Open chat room`}
      <AccountDropDown accounts={appGlobal.chatAccounts} bind:selectedAccount filterByWorkspace={true} />
      <RoundButton
        label={$t`Open`}
        onClick={() => dialogOpenChatRoom = false}
        icon={XIcon}
        iconSize="16px"
        padding="2px"
        />
    </hbox>
    <input type="text" bind:value={chatID} />
    <hbox class="buttons">
      <RoundButton
        label={$t`Open`}
        onClick={onOpenChatRoom}
        icon={OpenIcon}
        />
    </hbox>
  </vbox>
{:else if dialogNewChatRoom}
{/if}


<script lang="ts">
  import type { ChatAccount } from "../../logic/Chat/ChatAccount";
  import type { PersonUID } from "../../logic/Abstract/PersonUID";
  import { ChatView, selectedChatView } from "./selected";
  import type { ChatRoom } from "../../logic/Chat/ChatRoom";
  import type { ChatMessage } from "../../logic/Chat/ChatMessage";
  import type { Topic } from "../../logic/Topic/Topic";
  import { TopicLinkType } from "../../logic/Topic/Link/TopicLink";
  import { selectedTopic } from "../Topic/selected";
  import TopicDropDown from "../Topic/TopicDropDown.svelte";
  import TopicIcon from "../Topic/TopicIcon.svelte";
  import { hasTopicApp } from "../Topic/TopicMustangApp";
  import IslandSwitcher from "../Shared/IslandSwitcher.svelte";
  import Button from "../Shared/Button.svelte";
  import AccountSelectorRound from "../Shared/AccountSelectorRound.svelte";
  import PersonAutocomplete from "../Contacts/PersonAutocomplete/PersonAutocomplete.svelte";
  import ButtonMenu from "../Shared/Menu/ButtonMenu.svelte";
  import MenuItem from "../Shared/Menu/MenuItem.svelte";
  import RoundButton from "../Shared/RoundButton.svelte";
  import AddIcon from "lucide-svelte/icons/plus";
  import ChatIcon from "lucide-svelte/icons/message-square-text";
  import LoginIcon from "lucide-svelte/icons/key-round";
  import OpenIcon from "lucide-svelte/icons/circle-arrow-right";
  import XIcon from "lucide-svelte/icons/x";
  import { ArrayColl, Collection } from "svelte-collections";
  import { catchErrors } from "../Util/error";
  import { t } from "../../l10n/l10n";
  import AccountDropDown from "../Shared/AccountDropDown.svelte";
  import { appGlobal } from "../../logic/app";

  export let accounts: Collection<ChatAccount>;
  export let selectedAccount: ChatAccount;
  /** out: The chats with messages of the selected topic and its subtopics */
  export let topicRooms = new ArrayColl<ChatRoom>();

  $: if (!$hasTopicApp && $selectedChatView == ChatView.Topic) { $selectedChatView = ChatView.Accounts; }
  $: topicLinks = $selectedTopic?.links;
  $: $topicLinks, $selectedChatView == ChatView.Topic && catchErrors(() => showTopic($selectedTopic));
  async function showTopic(topic: Topic | null) {
    let found = topic ? await topic.linkTargets(TopicLinkType.ChatMessage, true) : new ArrayColl();
    if (topic != $selectedTopic) { // User already chose another topic
      return;
    }
    topicRooms = new ArrayColl([...new Set((found.contents as ChatMessage[]).map(message => message.room))]);
  }

  let isButtonMenuOpen = false;
  let dialogOpenPerson = false;
  let dialogOpenChatRoom = false;
  let dialogNewChatRoom = false;

  function filterPerson(person: PersonUID): boolean {
    if (selectedAccount.protocol == "whatsapp") {
      return person.findPerson()?.phoneNumbers.hasItems;
    }
    return person.findPerson()?.chatAccounts.some(ce => ce.protocol == selectedAccount.protocol);
  }
  function openChatWithPerson(person: PersonUID) {
    let room = selectedAccount.newRoom(false);
    room.contact = selectedAccount.getPersonUID(person.emailAddress);
    selectedAccount.rooms.add(room);
    dialogOpenPerson = false;
  }

  let chatID: string;
  function onOpenChatID() {
    let room = selectedAccount.newRoom(false);
    room.contact = selectedAccount.getPersonUID(chatID);
    selectedAccount.rooms.add(room);
  }
  let chatRoomID: string;
  function onOpenChatRoom() {
    let room = selectedAccount.newRoom(false);
    room.contact = selectedAccount.getPersonUID(chatRoomID); // TODO which contact for group?;
    selectedAccount.rooms.add(room);
  }
</script>

<style>
  .persons-toolbar {
    margin: 10px 12px 10px 16px;
    align-items: center;
  }
  .dialog {
    margin: 32px 32px;
  }
  .dialog .account {
    margin-block-end: 12px;
    align-items: center;
  }
  .label.or {
    margin-block: 6px;
  }
</style>
