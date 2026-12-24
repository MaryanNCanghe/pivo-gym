(() => {
  "use strict";

  const $id = id => document.getElementById(id);
  const say = text => { $id("syncMessage").textContent = text; };
  const RUN = "shortcuts://run-shortcut?name=Pivo%20Steps";
  let away = false;   // the Shortcuts app was opened from here

  async function post(url) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "X-CSRFToken": document.cookie.match(/csrftoken=([^;]+)/)?.[1] || "" },
    });
    if (!res.ok) throw new Error();
    return res.json();
  }

  // The new total arrives while the user is in Shortcuts, so show it when they return
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && away) location.reload();
  });

  if (!$id("healthSync").hasAttribute("data-setup")) {
    $id("syncUpdate").onclick = () => { away = true; };
    $id("syncDisconnect").onclick = async () => {
      if (!confirm("Stop receiving steps from Apple Health?")) return;
      try {
        await post("/api/steps/key/delete/");
        location.reload();
      } catch {
        say("Couldn't disconnect. Please try again.");
      }
    };
    return;
  }

  if (!/iPhone/.test(navigator.userAgent)) {
    $id("syncSteps").hidden = true;
    $id("syncOther").hidden = false;
    return;
  }

  // Hands the key to the shortcut, which remembers it
  $id("syncConnect").onclick = async () => {
    const btn = $id("syncConnect");
    btn.disabled = true;
    try {
      const { key } = await post("/api/steps/key/");
      away = true;
      location.href = `${RUN}&input=text&text=${encodeURIComponent(key)}`;
      say("Opening Shortcuts. If it says the shortcut wasn't found, do step 1 first.");
    } catch {
      say("Couldn't connect. Please try again.");
    }
    btn.disabled = false;
  };
})();
