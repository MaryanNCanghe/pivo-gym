(() => {
  "use strict";

  const $id = id => document.getElementById(id);
  const say = text => { $id("syncMessage").textContent = text; };
  const connected = !!$id("syncDisconnect");

  async function post(url) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "X-CSRFToken": document.cookie.match(/csrftoken=([^;]+)/)?.[1] || "" },
    });
    if (!res.ok) throw new Error();
    return res.json();
  }

  $id("syncNewKey").onclick = async () => {
    if (connected && !confirm("Your current key will stop working, and you'll need to paste the new one into the shortcut. Continue?")) return;
    try {
      const { key } = await post("/api/steps/key/");
      $id("syncKey").textContent = key;
      $id("syncUrl").textContent = `${location.origin}/api/steps/sync/`;
      $id("syncKeyBox").hidden = false;
      $id("syncHelp").open = true;
      if (!connected) $id("syncNewKey").hidden = true;
      say("Key ready. Now follow the steps below.");
    } catch {
      say("Couldn't create a key. Please try again.");
    }
  };

  if (connected) $id("syncDisconnect").onclick = async () => {
    if (!confirm("Stop receiving steps from Apple Health?")) return;
    try {
      await post("/api/steps/key/delete/");
      location.reload();
    } catch {
      say("Couldn't disconnect. Please try again.");
    }
  };

  document.querySelectorAll("[data-copy]").forEach(btn => {
    btn.onclick = async () => {
      const source = $id(btn.dataset.copy);
      try {
        await navigator.clipboard.writeText(source.textContent);
        btn.textContent = "Copied ✓";
        setTimeout(() => { btn.textContent = "Copy"; }, 2000);
      } catch {
        getSelection().selectAllChildren(source);
        say("Press and hold the selected text to copy it.");
      }
    };
  });
})();
