document.addEventListener("DOMContentLoaded", () => {
  const csrftoken = document.cookie.match(/csrftoken=([^;]+)/)?.[1] || "";
  const feed = document.getElementById("feed");
  const feedEmpty = document.getElementById("feedEmpty");
  const feedEnd = document.getElementById("feedEnd");
  const loadMoreBtn = document.getElementById("loadMoreBtn");
  const postContent = document.getElementById("postContent");
  const postImageInput = document.getElementById("postImageInput");
  const postSubmitBtn = document.getElementById("postSubmitBtn");
  const imagePreviewWrap = document.getElementById("imagePreviewWrap");
  const imagePreviewImg = document.getElementById("imagePreviewImg");
  const removeImageBtn = document.getElementById("removeImageBtn");
  const composeAvatar = document.getElementById("composeAvatar");

  let currentPage = 1;
  let loading = false;
  let query = "";      // what the search bar looks for
  let feedTurn = 0;    // goes up when the feed starts again

  // ── Topics: a #tag in a post opens the posts about it ───────────
  const topic = postContent.dataset.topic || "";
  const startText = topic ? `#${topic} ` : "";   // a new post here belongs to the topic
  postContent.value = startText;

  function showText(box, text) {
    let end = 0;
    for (const m of text.matchAll(/(^|[^\p{L}\p{N}_&/#])(#([\p{L}\p{N}_]{2,30}))(?![\p{L}\p{N}_])/gu)) {
      const start = m.index + m[1].length;
      const link = document.createElement("a");
      link.className = "comm-topic";
      link.href = `/community/?tag=${encodeURIComponent(m[3].toLowerCase())}`;
      link.textContent = m[2];
      box.append(text.slice(end, start), link);
      end = start + m[2].length;
    }
    box.append(text.slice(end));
  }

  // ── Avatar color from username ──────────────────────────────────
  function avatarColor(name) {
    const palette = ["#e91e8c", "#c2185b", "#9c27b0", "#f48fb1", "#ab47bc"];
    let h = 0;
    for (let i = 0; i < name.length; i++) h = name.charCodeAt(i) + ((h << 5) - h);
    return palette[Math.abs(h) % palette.length];
  }

  function buildAvatar(user, size = 38, extraClass = "") {
    const div = document.createElement("div");
    div.className = `comm-avatar ${extraClass}`;
    div.style.width = size + "px";
    div.style.height = size + "px";
    div.style.fontSize = (size * 0.42) + "px";
    if (user.avatar) {
      const img = document.createElement("img");
      img.src = user.avatar;
      img.alt = user.username;
      div.appendChild(img);
    } else {
      div.textContent = user.initials;
      div.style.background = avatarColor(user.username);
    }
    return div;
  }

  // ── Seed compose avatar with current user's initial ─────────────
  // We'll derive it from the first post we load; meanwhile show a placeholder
  composeAvatar.textContent = "?";
  composeAvatar.style.background = "#8b9978";

  // ── Image / Video preview ────────────────────────────────────────
  postImageInput.addEventListener("change", () => {
    const file = postImageInput.files[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    const previewArea = imagePreviewWrap.querySelector(".comm-image-preview");
    // Remove any existing video element
    const existingVideo = previewArea.querySelector("video");
    if (existingVideo) existingVideo.remove();
    if (file.type.startsWith("video/")) {
      imagePreviewImg.hidden = true;
      const video = document.createElement("video");
      video.src = url;
      video.controls = true;
      video.style.cssText = "max-width:100%;border-radius:10px;display:block;";
      previewArea.insertBefore(video, imagePreviewImg);
    } else {
      imagePreviewImg.hidden = false;
      imagePreviewImg.src = url;
    }
    imagePreviewWrap.hidden = false;
  });

  removeImageBtn.addEventListener("click", () => {
    postImageInput.value = "";
    imagePreviewImg.src = "";
    imagePreviewImg.hidden = false;
    const previewArea = imagePreviewWrap.querySelector(".comm-image-preview");
    const existingVideo = previewArea && previewArea.querySelector("video");
    if (existingVideo) existingVideo.remove();
    imagePreviewWrap.hidden = true;
  });

  // ── Submit post ─────────────────────────────────────────────────
  postSubmitBtn.addEventListener("click", async () => {
    const content = postContent.value.trim();
    const file = postImageInput.files[0];
    if ((!content || content === startText.trim()) && !file) return;

    postSubmitBtn.disabled = true;
    postSubmitBtn.textContent = "Posting…";

    const fd = new FormData();
    fd.append("content", content);
    if (file) fd.append("image", file);

    try {
      const res = await fetch("/api/posts/", {
        method: "POST",
        headers: { "X-CSRFToken": csrftoken },
        body: fd,
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || "Failed");
      postContent.value = startText;
      postImageInput.value = "";
      imagePreviewImg.src = "";
      imagePreviewWrap.hidden = true;
      feedEmpty.hidden = true;
      feed.prepend(buildPostCard(data.post));
      // Seed compose avatar from own user
      updateComposeAvatar(data.post.user);
    } catch (err) {
      alert(err.message);
    } finally {
      postSubmitBtn.disabled = false;
      postSubmitBtn.textContent = "Post";
    }
  });

  function updateComposeAvatar(user) {
    composeAvatar.innerHTML = "";
    if (user.avatar) {
      const img = document.createElement("img");
      img.src = user.avatar;
      composeAvatar.appendChild(img);
    } else {
      composeAvatar.textContent = user.initials;
      composeAvatar.style.background = avatarColor(user.username);
    }
  }

  // ── Build post card ─────────────────────────────────────────────
  function buildPostCard(post) {
    const card = document.createElement("div");
    card.className = "comm-post";
    card.dataset.id = post.id;

    // Header
    const header = document.createElement("div");
    header.className = "comm-post-header";
    header.appendChild(buildAvatar(post.user));

    const meta = document.createElement("div");
    meta.className = "comm-post-meta";
    meta.innerHTML = `
      <div class="comm-post-username">${esc(post.user.username)}</div>
      <div class="comm-post-time">${esc(post.time_ago)}</div>
    `;
    header.appendChild(meta);

    if (post.is_mine) {
      const menuWrap = document.createElement("div");
      menuWrap.className = "comm-post-menu";
      const menuBtn = document.createElement("button");
      menuBtn.className = "comm-menu-btn";
      menuBtn.textContent = "···";
      const dropdown = document.createElement("div");
      dropdown.className = "comm-menu-dropdown";
      dropdown.hidden = true;
      const deleteBtn = document.createElement("button");
      deleteBtn.textContent = "Delete post";
      deleteBtn.addEventListener("click", async () => {
        if (!confirm("Delete this post?")) return;
        await fetch(`/api/posts/${post.id}/delete/`, { method: "POST", headers: { "X-CSRFToken": csrftoken } });
        card.remove();
        if (!feed.children.length) feedEmpty.hidden = false;
      });
      dropdown.appendChild(deleteBtn);
      menuBtn.addEventListener("click", e => {
        e.stopPropagation();
        dropdown.hidden = !dropdown.hidden;
      });
      document.addEventListener("click", () => { dropdown.hidden = true; }, { once: false });
      menuWrap.appendChild(menuBtn);
      menuWrap.appendChild(dropdown);
      header.appendChild(menuWrap);
    }

    card.appendChild(header);

    // Content
    if (post.content) {
      const p = document.createElement("div");
      p.className = "comm-post-content";
      showText(p, post.content);
      card.appendChild(p);
    }

    // Image or Video
    if (post.image) {
      const ext = post.image.split("?")[0].split(".").pop().toLowerCase();
      const videoExts = ["mp4", "webm", "ogg", "mov", "avi", "mkv"];
      if (videoExts.includes(ext)) {
        const video = document.createElement("video");
        video.className = "comm-post-image";
        video.src = post.image;
        video.controls = true;
        video.style.cssText = "max-width:100%;border-radius:10px;display:block;margin-top:.5rem;";
        card.appendChild(video);
      } else {
        const img = document.createElement("img");
        img.className = "comm-post-image";
        img.src = post.image;
        img.alt = "Post image";
        img.style.cursor = "zoom-in";
        img.addEventListener("click", e => {
          e.stopPropagation();
          openImgLightbox(post.image);
        });
        card.appendChild(img);
      }
    }

    // Tap on post content → open detail modal
    const tapArea = document.createElement("div");
    tapArea.className = "comm-tap-hint";
    tapArea.style.cssText = "font-size:.75rem;color:var(--muted);padding:.25rem 0 .1rem;cursor:pointer;";
    tapArea.textContent = "View post";
    tapArea.addEventListener("click", e => {
      e.stopPropagation();
      openPostModal(post.id, post, commentBtn);
    });
    card.appendChild(tapArea);

    // Actions
    const actions = document.createElement("div");
    actions.className = "comm-actions";

    const likeBtn = document.createElement("button");
    likeBtn.className = "comm-action-btn" + (post.liked_by_me ? " liked" : "");
    likeBtn.innerHTML = heartIcon(post.liked_by_me) + `<span>${post.likes_count}</span>`;
    likeBtn.addEventListener("click", async () => {
      const res = await fetch(`/api/posts/${post.id}/like/`, { method: "POST", headers: { "X-CSRFToken": csrftoken } });
      const data = await res.json();
      likeBtn.className = "comm-action-btn" + (data.liked ? " liked" : "");
      likeBtn.innerHTML = heartIcon(data.liked) + `<span>${data.likes_count}</span>`;
    });

    const commentCount = document.createElement("span");
    commentCount.className = "comm-comment-count";
    commentCount.textContent = post.comments_count;

    const commentBtn = document.createElement("button");
    commentBtn.className = "comm-action-btn";
    commentBtn.innerHTML = commentIcon() + `<span>${post.comments_count}</span>`;

    actions.appendChild(likeBtn);
    actions.appendChild(commentBtn);
    card.appendChild(actions);

    // Comments section (lazy)
    const commentsSection = document.createElement("div");
    commentsSection.className = "comm-comments";
    commentsSection.hidden = true;
    card.appendChild(commentsSection);

    let commentsLoaded = false;
    commentBtn.addEventListener("click", async () => {
      commentsSection.hidden = !commentsSection.hidden;
      if (!commentsSection.hidden && !commentsLoaded) {
        commentsLoaded = true;
        try {
          await loadComments(post.id, commentsSection, commentBtn);
        } catch {
          commentsLoaded = false;
          commentsSection.innerHTML = '<div class="comm-loading" style="padding:.5rem 0">Couldn\'t load the comments. Tap again to retry.</div>';
        }
      }
    });

    return card;
  }

  function heartIcon(filled) {
    return filled
      ? `<svg width="16" height="16" viewBox="0 0 24 24" fill="#e91e8c" stroke="#e91e8c" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>`
      : `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>`;
  }

  function commentIcon() {
    return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`;
  }

  // ── Comment threads ─────────────────────────────────────────────
  const REPLIES_SHOWN = 2;

  async function loadComments(postId, section, commentBtn) {
    section.innerHTML = '<div class="comm-loading" style="padding:.5rem 0">Loading…</div>';
    const res = await fetch(`/api/posts/${postId}/comments/`);
    if (!res.ok) throw new Error();
    const data = await res.json();
    section.innerHTML = "";
    buildThreads(postId, data.comments, section, commentBtn);
  }

  // Every comment starts a thread; all answers inside it hang on one line under it
  function buildThreads(postId, comments, section, commentBtn) {
    const threads = new Map(); // comment id -> its thread

    function add(c, isNew) {
      let thread = threads.get(c.parent);
      const isReply = !!thread;
      if (!isReply) {
        thread = document.createElement("div");
        thread.className = "comm-thread";
        section.insertBefore(thread, mainRow);
      }
      threads.set(c.id, thread);
      const el = buildComment(c, isReply && c.parent !== thread.rootId);
      if (!isReply) thread.rootId = c.id;
      thread.appendChild(el);
      el.querySelector(".comm-reply-btn").addEventListener("click", () => openReply(c, el));
      if (isNew) showAll(thread);
      else fold(thread);
    }

    function fold(thread) {
      const replies = [...thread.querySelectorAll(".comm-comment")].slice(1);
      const extra = replies.slice(REPLIES_SHOWN);
      if (!extra.length) return;
      extra.forEach(el => { el.hidden = true; });
      let more = thread.querySelector(".comm-more");
      if (!more) {
        more = document.createElement("button");
        more.type = "button";
        more.className = "comm-more";
        more.addEventListener("click", () => showAll(thread));
      }
      more.textContent = `View ${extra.length} more ${extra.length === 1 ? "reply" : "replies"}`;
      thread.appendChild(more);
    }

    function showAll(thread) {
      thread.querySelectorAll(".comm-comment").forEach(el => { el.hidden = false; });
      thread.querySelector(".comm-more")?.remove();
    }

    function openReply(c, el) {
      const open = section.querySelector(".comm-reply-row");
      const same = open?.previousElementSibling === el;
      open?.remove();
      if (same) return; // tapping Reply again closes it
      const row = buildInput(`Reply to ${c.user.username}…`, c.id, () => row.remove());
      row.classList.add("comm-reply-row");
      el.after(row);
      row.querySelector("input").focus();
    }

    function buildInput(placeholder, parent, done) {
      const row = document.createElement("div");
      row.className = "comm-comment-input-row";
      const input = document.createElement("input");
      input.className = "comm-comment-input";
      input.placeholder = placeholder;
      input.setAttribute("aria-label", placeholder);
      input.type = "text";
      const sendBtn = document.createElement("button");
      sendBtn.className = "comm-comment-send";
      sendBtn.type = "button";
      sendBtn.title = "Send";
      sendBtn.setAttribute("aria-label", "Send");
      sendBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>`;
      const error = document.createElement("small");
      error.className = "comm-comment-error";
      error.setAttribute("role", "alert");

      const send = async () => {
        const text = input.value.trim();
        if (!text || sendBtn.disabled) return;
        sendBtn.disabled = true;
        error.textContent = "";
        try {
          const res = await fetch(`/api/posts/${postId}/comments/`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-CSRFToken": csrftoken },
            body: JSON.stringify({ content: text, parent }),
          });
          const data = await res.json();
          if (!data.ok) throw new Error();
          input.value = "";
          done?.();
          add(data.comment, true);
          const countEl = commentBtn?.querySelector("span");
          if (countEl) countEl.textContent = parseInt(countEl.textContent || "0") + 1;
        } catch {
          error.textContent = "Couldn't send, try again";
        }
        sendBtn.disabled = false;
      };
      sendBtn.addEventListener("click", send);
      input.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); send(); } });
      row.append(input, sendBtn, error);
      return row;
    }

    const mainRow = buildInput("Write a comment…", null);
    section.appendChild(mainRow);
    comments.forEach(c => add(c, false));
  }

  function buildComment(c, showName) {
    const wrap = document.createElement("div");
    wrap.className = "comm-comment";
    wrap.appendChild(buildAvatar(c.user, 32, "comm-comment-avatar"));
    const body = document.createElement("div");
    body.className = "comm-comment-body";
    body.innerHTML = `
      <span class="comm-comment-user">${esc(c.user.username)}</span>
      <span class="comm-comment-time">${esc(c.time_ago)}</span>
      <div class="comm-comment-text">${showName ? `<span class="comm-mention">@${esc(c.reply_to)}</span> ` : ""}${esc(c.content)}</div>
      <button type="button" class="comm-reply-btn" aria-label="Reply to ${esc(c.user.username)}">Reply</button>
    `;
    wrap.appendChild(body);
    return wrap;
  }

  // ── Load feed ───────────────────────────────────────────────────
  async function loadPage(page) {
    if (loading && page > 1) return;
    loading = true;
    if (page === 1) {
      feedTurn++;
      feed.replaceChildren();
      feedEmpty.hidden = feedEnd.hidden = true;
    }
    const turn = feedTurn;
    const spinner = document.createElement("div");
    spinner.className = "comm-loading";
    spinner.textContent = "Loading…";
    feed.appendChild(spinner);

    try {
      const res = await fetch(`/api/posts/?page=${page}&tag=${encodeURIComponent(topic)}&q=${encodeURIComponent(query)}`);
      const data = await res.json();
      if (turn !== feedTurn) return;   // a newer search has started
      spinner.remove();

      if (!data.posts.length && page === 1) {
        feedEmpty.hidden = Boolean(query);
      }

      data.posts.forEach(p => {
        feed.appendChild(buildPostCard(p));
        // Seed compose avatar from the logged-in user's own post
        if (p.is_mine) updateComposeAvatar(p.user);
      });

      feedEnd.hidden = !data.has_more;
      currentPage = page;
      return data.posts.length;
    } catch {
      spinner.remove();
    } finally {
      if (turn === feedTurn) loading = false;
    }
  }

  loadMoreBtn.addEventListener("click", () => loadPage(currentPage + 1));

  // ── Image lightbox ──────────────────────────────────────────────
  function openImgLightbox(src) {
    const lb = document.getElementById("imgLightbox");
    document.getElementById("imgLightboxSrc").src = src;
    lb.style.display = "flex";
    lb.hidden = false;
  }

  // ── Post detail modal ───────────────────────────────────────────
  async function openPostModal(postId, postSnap, commentBtn) {
    const modal = document.getElementById("postModal");
    const content = document.getElementById("postModalContent");
    content.innerHTML = '<div style="text-align:center;padding:2rem;color:var(--muted);">Loading…</div>';
    modal.hidden = false;

    try {
      const commentsRes = await fetch(`/api/posts/${postId}/comments/`);
      const commentsData = await commentsRes.json();
      const post = postSnap;

      content.innerHTML = "";

      // Header
      const hdr = buildPostCard_header(post);
      content.appendChild(hdr);

      // Content text
      if (post.content) {
        const p = document.createElement("div");
        p.style.cssText = "margin:.6rem 0;font-size:.95rem;white-space:pre-wrap;overflow-wrap:anywhere;";
        showText(p, post.content);
        content.appendChild(p);
      }

      // Image
      if (post.image) {
        const ext = post.image.split(".").pop().toLowerCase();
        if (["mp4","webm","mov"].includes(ext)) {
          const v = document.createElement("video");
          v.src = post.image; v.controls = true;
          v.style.cssText = "width:100%;border-radius:10px;margin:.5rem 0;";
          content.appendChild(v);
        } else {
          const img = document.createElement("img");
          img.src = post.image;
          img.style.cssText = "width:100%;border-radius:10px;margin:.5rem 0;cursor:zoom-in;";
          img.addEventListener("click", () => openImgLightbox(post.image));
          content.appendChild(img);
        }
      }

      // Divider
      const hr = document.createElement("hr");
      hr.style.cssText = "border:none;border-top:1px solid var(--border);margin:.75rem 0;";
      content.appendChild(hr);

      const commWrap = document.createElement("div");
      content.appendChild(commWrap);
      buildThreads(postId, commentsData.comments, commWrap, commentBtn);

    } catch {
      content.innerHTML = '<p style="padding:1rem;color:var(--muted);">Failed to load post.</p>';
    }
  }

  function buildPostCard_header(post) {
    const hdr = document.createElement("div");
    hdr.className = "comm-post-header";
    hdr.style.marginBottom = ".4rem";
    hdr.appendChild(buildAvatar(post.user));
    const meta = document.createElement("div");
    meta.className = "comm-post-meta";
    meta.innerHTML = `
      <div class="comm-post-username">${esc(post.user.username)}</div>
      <div class="comm-post-time">${esc(post.time_ago)}</div>
    `;
    hdr.appendChild(meta);
    return hdr;
  }

  // Close post modal on backdrop click
  document.getElementById("postModal")?.addEventListener("click", function(e) {
    if (e.target === this) this.hidden = true;
  });

  // ── Search: topics, group chats, challenges and posts ───────────
  const searchForm = document.getElementById("commSearch");
  if (searchForm) {
    const input = searchForm.elements.q;
    const clear = document.getElementById("commSearchClear");
    const results = document.getElementById("searchResults");
    const usual = ["groupBoard", "challengeBoard", "topicBar", "composeBox"]
      .map(id => document.getElementById(id)).filter(Boolean);
    let searchTurn = 0, wait = null;

    const heading = text => Object.assign(document.createElement("h3"), { textContent: text });
    const message = text => Object.assign(document.createElement("p"), { className: "search-none", textContent: text });
    function part(title, box) {
      const section = document.createElement("section");
      section.append(heading(title), box);
      results.append(section);
    }
    function box(tag, className, items) {
      const el = document.createElement(tag);
      el.className = className;
      el.append(...items);
      return el;
    }

    async function find() {
      const text = input.value.trim();
      if (text === query) return;
      query = text;
      const turn = ++searchTurn;
      clear.hidden = !input.value;
      // Kept in the address, so the back button returns to the results
      history.replaceState(null, "", text ? `?q=${encodeURIComponent(text)}` : location.pathname);
      usual.forEach(el => { el.hidden = Boolean(text); });
      results.hidden = !text;
      const posts = loadPage(1);
      if (!text) {
        results.replaceChildren();
        loadChallenges();   // one may have been joined in the results
        return;
      }
      try {
        const res = await fetch(`/api/community/search/?q=${encodeURIComponent(text)}`);
        if (!res.ok) throw new Error(res.status);
        const found = await res.json();
        const postCount = await posts;
        if (turn !== searchTurn) return;   // typed on
        results.replaceChildren();
        if (found.topics.length) {
          part("Topics", box("div", "topic-bar", found.topics.map(([tag, count]) => {
            const link = document.createElement("a");
            link.href = `/community/?tag=${encodeURIComponent(tag)}`;
            link.append(`#${tag} `, Object.assign(document.createElement("small"), { textContent: count }));
            return link;
          })));
        }
        if (found.groups.length) part("Group chats", box("ul", "group-list", found.groups.map(window.buildGroupRow)));
        if (found.challenges.length) part("Challenges", box("div", "", found.challenges.map(buildChallengeCard)));
        if (postCount) results.append(heading("Posts"));
        if (!results.children.length) results.append(message(`Nothing found for “${text}”.`));
      } catch {
        if (turn === searchTurn) results.replaceChildren(message("The search didn't work. Please try again."));
      }
    }

    input.addEventListener("input", () => { clear.hidden = !input.value; clearTimeout(wait); wait = setTimeout(find, 300); });
    searchForm.addEventListener("submit", e => { e.preventDefault(); clearTimeout(wait); find(); input.blur(); });
    clear.addEventListener("click", () => { clearTimeout(wait); input.value = ""; find(); input.focus(); });

    input.value = new URLSearchParams(location.search).get("q") || "";
  }

  if (searchForm?.elements.q.value.trim()) searchForm.requestSubmit();
  else loadPage(1);

  // ── Challenge board ─────────────────────────────────────────────
  let challenges = [];
  let challengePage = 0;
  const challengesPerPage = window.matchMedia("(max-width: 767px)").matches ? 3 : 5;

  async function loadChallenges() {
    try {
      const res = await fetch('/api/challenges/');
      challenges = (await res.json()).challenges;
      showChallengePage(0);
    } catch {}
  }

  function showChallengePage(page) {
    const list = document.getElementById('challengeList');
    if (!list) return;
    const pages = Math.max(1, Math.ceil(challenges.length / challengesPerPage));
    challengePage = Math.min(Math.max(page, 0), pages - 1);

    if (challenges.length) {
      const start = challengePage * challengesPerPage;
      list.replaceChildren(...challenges.slice(start, start + challengesPerPage).map(buildChallengeCard));
    } else {
      list.innerHTML = '<p class="text-muted-pivo text-center" style="padding:1rem 0;">No challenges yet. Create the first one!</p>';
    }

    document.getElementById('challengePager').hidden = pages === 1;
    document.getElementById('challengePageLabel').textContent = `${challengePage + 1} of ${pages}`;
    document.getElementById('challengePrev').disabled = challengePage === 0;
    document.getElementById('challengeNext').disabled = challengePage === pages - 1;
  }

  function turnChallengePage(step) {
    showChallengePage(challengePage + step);
    document.getElementById('challengeBoard').scrollIntoView({ block: 'nearest' });
  }

  document.getElementById('challengePrev').addEventListener('click', () => turnChallengePage(-1));
  document.getElementById('challengeNext').addEventListener('click', () => turnChallengePage(1));

  function buildChallengeCard(c) {
    const card = document.createElement('div');
    card.className = 'comm-post challenge-card';
    card.id = `challenge-${c.id}`;

    const participantPills = (c.participants || []).map(u =>
      `<span class="challenge-participant-pill">${esc(u)}</span>`
    ).join('');
    const extraCount = c.participant_count - (c.participants || []).length;
    const moreLabel = extraCount > 0 ? `<span class="challenge-participant-pill more">+${extraCount} more</span>` : '';

    card.innerHTML = `
      <div class="challenge-info">
        <div class="challenge-title">${esc(c.title)}</div>
        ${c.description ? `<div class="challenge-desc">${esc(c.description)}</div>` : ''}
        <div class="challenge-meta">by ${esc(c.creator)} · ends ${esc(c.end_date)}</div>
      </div>
      <button type="button" class="challenge-join-btn btn-${c.is_joined ? 'outline' : 'primary'}-min">
        ${c.is_joined ? 'Leave' : 'Join'}
      </button>
      <div class="challenge-people">
        ${c.participant_count > 0
          ? `<span class="challenge-count">${c.participant_count} joined:</span>
             <span class="challenge-participants-row">${participantPills}${moreLabel}</span>`
          : 'No one joined yet — be first!'}
      </div>
    `;
    card.querySelector('.challenge-join-btn').addEventListener('click', async function() {
      const res = await fetch(`/api/challenges/${c.id}/join/`, { method: 'POST', headers: { 'X-CSRFToken': csrftoken } });
      const data = await res.json();
      c.is_joined = data.joined;
      c.participant_count = data.participant_count;
      c.participants = data.participants || c.participants;
      const newCard = buildChallengeCard(c);
      card.replaceWith(newCard);
    });
    return card;
  }

  window.createChallenge = async function() {
    const title = document.getElementById('challengeTitle').value.trim();
    const desc = document.getElementById('challengeDesc').value.trim();
    const endDate = document.getElementById('challengeEnd').value;
    if (!title) { alert('Please enter a challenge title.'); return; }
    const res = await fetch('/api/challenges/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrftoken },
      body: JSON.stringify({ title, description: desc, end_date: endDate }),
    });
    const data = await res.json();
    if (data.ok) {
      document.getElementById('challengeTitle').value = '';
      document.getElementById('challengeDesc').value = '';
      document.getElementById('challengeEnd').value = '';
      document.getElementById('challengeForm').hidden = true;
      await loadChallenges();
    } else {
      alert(data.error || 'Could not create the challenge.');
    }
  };

  loadChallenges();

  // ── Helpers ─────────────────────────────────────────────────────
  function esc(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
});
