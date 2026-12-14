{#if sharee.isGroup}
  <hbox class="avatar group" style:width={size} style:height={size}>
    <GroupIcon size="16px" />
  </hbox>
{:else}
  <hbox class="avatar font-smallest" style:width={size} style:height={size}
    style:background-color={consistentColor(sharee.id)}>
    {initials}
  </hbox>
{/if}

<script lang="ts">
  import type { Sharee } from "../../../logic/Files/Share";
  import { consistentColor } from "../../../logic/Abstract/personColor";
  import GroupIcon from "lucide-svelte/icons/users";

  export let sharee: Sharee;
  export let size = "28px";

  $: words = sharee.name.split(" ").filter(word => word);
  $: initials = ((words[0]?.[0] ?? "") + (words.length > 1 ? words.at(-1)[0] : "")).toUpperCase();
</script>

<style>
  .avatar {
    flex: none;
    align-items: center;
    justify-content: center;
    border-radius: 100px;
    color: white;
    font-weight: bold;
  }
  .avatar.group {
    background-color: var(--offset-bg);
    color: var(--offset-fg);
  }
</style>
