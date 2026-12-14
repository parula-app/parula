<svelte:component this={apple ? ShareAppleIcon : ShareIcon} {size} />

<script lang="ts">
  import { getOSName } from "../Util/util";
  import ShareIcon from "lucide-svelte/icons/share-2";
  import ShareAppleIcon from "lucide-svelte/icons/share";

  export let size: string | number = "16px";

  /** The share icon that users of macOS and iOS know. The others know `share-2`, e.g. Windows, Android and Linux. */
  const apple = getOSName() == "macintosh" || navigator.userAgent.includes("iPhone") || navigator.userAgent.includes("iPad");
</script>
