/* One group chat: shows messages, and looks for new ones while the page is open. */
(() => {
  "use strict";

  const $id = id => document.getElementById(id);
  const group = JSON.parse($id("groupInfo").textContent);
  const api = `/api/groups/${group.id}`;

  $id("groupJoin")?.addEventListener("click", async e => {
    e.target.disabled = true;
    try {
      await jsonPost(`${api}/join/`, { join: true });
      location.reload();
    } catch {
      e.target.disabled = false;
      alert("Couldn't join. Please try again.");
    }
  });
  if (!group.joined) return;

  // ── Leave, or delete when it is the user's own group ─────────
  const leave = $id("groupLeave");
  leave.hidden = false;
  leave.textContent = group.mine ? "Delete" : "Leave";
  leave.onclick = async () => {
    if (!confirm(group.mine ? `Delete #${group.tag} and all its messages for everyone?` : `Leave #${group.tag}?`)) return;
    try {
      await jsonPost(group.mine ? `${api}/delete/` : `${api}/join/`, { join: false });
      location.href = "/community/";
    } catch {
      alert("That didn't work. Please try again.");
    }
  };

  // ── Messages ─────────────────────────────────────────────────
  const list = $id("groupMessages"), form = $id("groupForm"), text = $id("groupText"), error = $id("groupError");
  const shown = new Map();   // id -> message
  const rows = new Map();    // id -> its place on the page, kept so pictures don't load again

  function el(tag, className, content) {
    const node = document.createElement(tag);
    node.className = className;
    if (content) node.textContent = content;
    return node;
  }

  function button(className, label, onclick) {
    const node = el("button", className, label);
    node.type = "button";
    node.onclick = onclick;
    return node;
  }

  // The message that is answered, small: used above the answer and above the text box
  function quote(q) {
    const parts = [el("strong", "", q.mine ? "You" : q.username), el("span", "", q.text || "Photo")];
    if (q.image) parts.unshift(Object.assign(new Image(), { src: q.image.url, alt: "" }));
    return parts;
  }

  function goTo(id) {
    const row = rows.get(id);
    if (!row) return;   // further back than the messages on screen
    row.scrollIntoView({ block: "center", behavior: "smooth" });
    row.classList.remove("found");
    void row.offsetWidth;   // lets the highlight play again
    row.classList.add("found");
  }

  function picture(m) {
    const { url, width, height } = m.image;
    const open = button("group-picture", "", () => view(m));
    const img = new Image();
    img.alt = `Photo from ${m.mine ? "you" : m.user.username}`;
    img.loading = "lazy";
    // The size is known before it loads, so the chat doesn't jump
    img.style.width = `${Math.round(width * Math.min(240 / width, 320 / height))}px`;
    img.style.aspectRatio = `${width} / ${height}`;
    img.src = url;
    open.append(img);
    return open;
  }

  async function remove(m) {
    if (!confirm("Delete this message?")) return;
    try {
      await jsonPost(`/api/groups/messages/${m.id}/delete/`);
    } catch {
      alert("Couldn't delete it. Please try again.");
      return;
    }
    shown.delete(m.id);
    shown.forEach(other => { if (other.reply_to?.id === m.id) other.reply_to = null; });
    if (replyTo?.id === m.id) setReply(null);
    rows.clear();
    draw();
  }

  function bubble(m) {
    const row = el("div", `group-msg${m.mine ? " mine" : ""}`);
    if (!m.mine) {
      const face = el("span", "group-face", m.user.avatar ? "" : m.user.initials);
      if (m.user.avatar) face.append(Object.assign(new Image(), { src: m.user.avatar, alt: "" }));
      row.append(face);
    }
    const box = el("div", "group-box");
    if (!m.mine) box.append(el("strong", "group-name", m.user.username));
    if (m.reply_to) {
      const answered = button("group-quote", "", () => goTo(m.reply_to.id));
      answered.append(...quote(m.reply_to));
      box.append(answered);
    }
    if (m.image) box.append(picture(m));
    if (m.text) box.append(el("p", "group-bubble", m.text));
    const foot = el("small", "group-foot", new Date(m.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
    foot.append(button("group-action", "Reply", () => setReply(m)));
    if (m.can_delete) foot.append(button("group-action", "Delete", () => remove(m)));
    box.append(foot);
    row.append(box);
    return row;
  }

  function draw() {
    let day = "";
    const nodes = [];
    for (const m of [...shown.values()].sort((a, b) => a.id - b.id)) {
      const date = new Date(m.at).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
      if (date !== day) nodes.push(el("div", "group-day", day = date));
      if (!rows.has(m.id)) rows.set(m.id, bubble(m));
      nodes.push(rows.get(m.id));
    }
    list.replaceChildren(...nodes);
    $id("groupEmpty").hidden = shown.size > 0;
  }

  // On phones and tablets the page scrolls inside #appScroll, see the bottom bar in pivo.css
  const scroller = () => matchMedia("(max-width: 767px), (pointer: coarse)").matches ? $id("appScroll") : document.documentElement;
  const atBottom = () => { const s = scroller(); return s.clientHeight + s.scrollTop >= s.scrollHeight - 120; };
  const toBottom = () => scroller().scrollTo(0, scroller().scrollHeight);
  // While a message is being sent, the newest known id may skip over someone else's
  let newest = 0;

  async function get(query = "") {
    const res = await fetch(`${api}/messages/${query}`, { cache: "no-store" });
    if (res.status === 403 || res.status === 404) { location.href = "/community/"; throw new Error(); }
    if (!res.ok) throw new Error();
    return res.json();
  }

  function take(messages) {
    messages.forEach(m => { shown.set(m.id, m); newest = Math.max(newest, m.id); });
    draw();
  }

  // Every 4 seconds in a lively chat, every 15 when it has been quiet for two minutes
  let timer = null, lastNews = Date.now(), checking = false;
  async function check() {
    clearTimeout(timer);
    if (document.hidden || checking) return;
    checking = true;
    try {
      const { messages } = await get(newest ? `?after=${newest}` : "");
      if (messages.length) {
        const follow = atBottom();
        lastNews = Date.now();
        take(messages);
        if (follow) toBottom();
      }
    } catch { /* tried again next time */ }
    checking = false;
    clearTimeout(timer);
    timer = setTimeout(check, Date.now() - lastNews < 120000 ? 4000 : 15000);
  }
  document.addEventListener("visibilitychange", check);

  $id("groupOlder").onclick = async e => {
    e.target.disabled = true;
    try {
      const height = scroller().scrollHeight;
      const data = await get(`?before=${Math.min(...shown.keys())}`);
      take(data.messages);
      e.target.hidden = !data.more;
      scroller().scrollBy(0, scroller().scrollHeight - height);   // stay at the same message
    } catch { /* can be tapped again */ }
    e.target.disabled = false;
  };

  const grow = () => { text.style.height = "auto"; text.style.height = `${Math.min(text.scrollHeight + 2, 130)}px`; };
  text.addEventListener("input", grow);
  // Enter sends on a computer; on a phone it makes a new line
  text.addEventListener("keydown", e => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && matchMedia("(pointer: fine)").matches) {
      e.preventDefault();
      form.requestSubmit();
    }
  });

  // ── Reply and photo, waiting above the text box ─────────────
  let replyTo = null, photo = "";

  function setReply(m) {
    replyTo = m;
    $id("groupReply").hidden = !m;
    $id("groupReplyTo").replaceChildren(...(m ? quote({ ...m, username: m.user.username }) : []));
    if (m) text.focus();
  }
  $id("groupReplyClose").onclick = () => setReply(null);

  function setPhoto(dataUrl) {
    photo = dataUrl;
    $id("groupPhoto").hidden = !dataUrl;
    if (dataUrl) $id("groupPhotoImg").src = dataUrl;
    else $id("groupPhotoImg").removeAttribute("src");
  }
  $id("groupPhotoClose").onclick = () => setPhoto("");
  $id("groupPick").onclick = () => $id("groupFile").click();
  $id("groupFile").onchange = async e => {
    const file = e.target.files[0];
    e.target.value = "";   // the same photo can be picked again
    if (!file) return;
    error.textContent = "";
    try {
      let small = await shrinkPhoto(file, 1280, 0.8);
      if (small.length > 2_000_000) small = await shrinkPhoto(file, 900, 0.7);
      setPhoto(small);
    } catch {
      error.textContent = "That file can't be opened as a photo";
    }
  };

  const viewer = $id("groupViewer");
  let viewed = null;
  function view(m) {
    viewed = m;
    $id("groupViewerImg").src = m.image.url;
    $id("groupViewerImg").alt = `Photo from ${m.user.username}`;
    viewer.showModal();
  }
  viewer.onclick = e => { if (e.target.id !== "groupViewerImg") viewer.close(); };
  $id("groupViewerReply").onclick = () => { viewer.close(); setReply(viewed); };

  let sending = false;
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const value = text.value.trim();
    if (sending || !(value || photo)) return;
    sending = true;
    form.classList.add("sending");
    error.textContent = "";
    try {
      const { message } = await jsonPost(`${api}/messages/`, {
        text: value, image: photo.split(",")[1] || "", reply_to: replyTo?.id,
      });
      shown.set(message.id, message);   // "newest" stays, so messages sent just before this one still arrive
      draw();
      text.value = "";
      setPhoto("");
      setReply(null);
      grow();
      toBottom();
      lastNews = Date.now();
      check();
    } catch {
      error.textContent = "Couldn't send, try again";
    }
    sending = false;
    form.classList.remove("sending");
    text.focus();
  });

  get().then(data => {
    take(data.messages);
    $id("groupOlder").hidden = !data.more;
    toBottom();
  }).catch(() => { error.textContent = "Couldn't load the messages"; }).finally(() => { timer = setTimeout(check, 4000); });
})();
