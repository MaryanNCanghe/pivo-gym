/* The list of group chats on the Community page. */
(() => {
  "use strict";

  const $id = id => document.getElementById(id);
  const list = $id("groupList"), form = $id("groupNew"), search = $id("groupSearch"), error = $id("groupNewError");
  const FEW = 5;   // shown before "Show all"
  let showAll = false, groups = [];

  function el(tag, className, content = "") {
    return Object.assign(document.createElement(tag), { className, textContent: content });
  }

  function row(g) {
    const item = el("li", "group-row");
    const link = el("a", "group-open");
    link.href = `/community/groups/${encodeURIComponent(g.tag)}/`;
    link.append(el("strong", "", `#${g.tag}`),
      el("small", "", `${g.members} member${g.members === 1 ? "" : "s"}${g.description ? ` · ${g.description}` : ""}`));
    item.append(link);
    if (g.unread) {
      const badge = el("span", "group-unread", g.unread > 99 ? "99+" : g.unread);
      badge.setAttribute("aria-label", `${g.unread} new messages`);
      item.append(badge);
    }
    if (g.joined) {
      const open = el("a", "btn-outline-min group-join", "Open");
      open.href = link.href;
      item.append(open);
    } else {
      const btn = el("button", "btn-primary-min group-join", "Join");
      btn.type = "button";
      btn.onclick = async () => {
        btn.disabled = true;
        try {
          await jsonPost(`/api/groups/${g.id}/join/`, { join: true });
          location.href = link.href;
        } catch {
          btn.disabled = false;
          btn.textContent = "Try again";
        }
      };
      item.append(btn);
    }
    return item;
  }

  function draw() {
    const few = !showAll && !search.value.trim();
    // Joined groups are never hidden behind "Show all"
    const count = few ? Math.max(FEW, groups.filter(g => g.joined).length) : groups.length;
    list.replaceChildren(...groups.slice(0, count).map(row));
    if (!groups.length) {
      list.append(el("li", "group-none", search.value.trim() ? "No group with this tag yet. Open it with ＋ New!" : "No groups yet. Open the first one!"));
    }
    $id("groupAll").hidden = count >= groups.length;
    search.hidden = groups.length <= FEW && !search.value;
  }

  let asked = 0;
  async function load() {
    const turn = ++asked;
    try {
      const res = await fetch(`/api/groups/?q=${encodeURIComponent(search.value.trim())}`, { cache: "no-store" });
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (turn !== asked) return;   // the user typed on
      groups = data.groups;
      draw();
    } catch {
      list.replaceChildren(el("li", "group-none", "Couldn't load the groups. Please reload the page."));
    }
  }

  let wait = null;
  search.addEventListener("input", () => { clearTimeout(wait); wait = setTimeout(load, 250); });
  $id("groupAll").onclick = () => { showAll = true; draw(); };
  $id("groupNewBtn").onclick = e => {
    form.hidden = !form.hidden;
    e.currentTarget.setAttribute("aria-expanded", String(!form.hidden));
    if (!form.hidden) form.elements.tag.focus();
  };
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const send = form.querySelector("[type=submit]");
    send.disabled = true;
    error.textContent = "";
    try {
      const { tag } = await jsonPost("/api/groups/", { tag: form.elements.tag.value, description: form.elements.description.value });
      location.href = `/community/groups/${encodeURIComponent(tag)}/`;
    } catch (err) {
      error.textContent = "Couldn't open the group. Please try again.";
      try { error.textContent = JSON.parse(err.message).error || error.textContent; } catch { /* not from the server */ }
      send.disabled = false;
    }
  });

  load();
  // Coming back from a chat with the back button: the counts have changed
  window.addEventListener("pageshow", e => { if (e.persisted) load(); });
})();
