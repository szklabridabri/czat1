// app.js - Logika frontendu aplikacji "Światło".
// Bez frameworkow - czysty JS, aby caly projekt dalo sie pobrac i uruchomic bez etapu budowania.

(() => {
  const API = ''; // ten sam host co frontend

  const state = {
    token: localStorage.getItem('swiatlo_token') || null,
    me: JSON.parse(localStorage.getItem('swiatlo_me') || 'null'),
    chats: new Map(),      // chatId -> chat obj
    messages: new Map(),   // chatId -> array wiadomosci (cache)
    activeChatId: null,
    socket: null,
    selectedUsers: new Map(), // username -> user obj (dla modala nowej rozmowy)
    typingTimeout: null,
  };

  // ---------- Narzedzia ----------
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function toast(msg, isError = false) {
    const root = $('#toast-root');
    const el = document.createElement('div');
    el.className = 'toast' + (isError ? ' error' : '');
    el.textContent = msg;
    root.appendChild(el);
    setTimeout(() => el.remove(), 3800);
  }

  function initials(name) {
    return (name || '?').slice(0, 2).toUpperCase();
  }

  function colorFor(user) {
    return (user && user.avatarColor) || '#3b82f6';
  }

  function fmtTime(ts) {
    const d = new Date(ts);
    return d.toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });
  }

  function fmtDay(ts) {
    const d = new Date(ts);
    const today = new Date();
    const yesterday = new Date(); yesterday.setDate(today.getDate() - 1);
    const sameDay = (a, b) => a.toDateString() === b.toDateString();
    if (sameDay(d, today)) return 'Dzisiaj';
    if (sameDay(d, yesterday)) return 'Wczoraj';
    return d.toLocaleDateString('pl-PL', { day: 'numeric', month: 'long', year: 'numeric' });
  }

  async function api(path, { method = 'GET', body, isForm = false } = {}) {
    const headers = {};
    if (state.token) headers['Authorization'] = `Bearer ${state.token}`;
    if (!isForm && body) headers['Content-Type'] = 'application/json';
    const res = await fetch(API + path, {
      method,
      headers,
      body: isForm ? body : (body ? JSON.stringify(body) : undefined),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Wystapil nieoczekiwany blad.');
    return data;
  }

  // ============ AUTORYZACJA ============

  function showAuth() {
    $('#auth-screen').classList.remove('hidden');
    $('#app-screen').classList.add('hidden');
  }

  function showApp() {
    $('#auth-screen').classList.add('hidden');
    $('#app-screen').classList.remove('hidden');
    $('#me-username').textContent = state.me.username;
    const avatar = $('#me-avatar');
    avatar.textContent = initials(state.me.username);
    avatar.style.background = colorFor(state.me);
    connectSocket();
    loadChats();
  }

  $$('.auth-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      $$('.auth-tab').forEach(t => { t.classList.remove('active'); t.setAttribute('aria-selected', 'false'); });
      tab.classList.add('active'); tab.setAttribute('aria-selected', 'true');
      const isLogin = tab.dataset.tab === 'login';
      $('#login-form').classList.toggle('hidden', !isLogin);
      $('#register-form').classList.toggle('hidden', isLogin);
    });
  });

  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('#login-error'); errEl.textContent = '';
    const form = new FormData(e.target);
    try {
      const data = await api('/api/login', { method: 'POST', body: { username: form.get('username'), password: form.get('password') } });
      applySession(data);
    } catch (err) {
      errEl.textContent = err.message;
    }
  });

  $('#register-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('#register-error'); errEl.textContent = '';
    const form = new FormData(e.target);
    const password = form.get('password'), password2 = form.get('password2');
    if (password !== password2) { errEl.textContent = 'Hasla nie sa takie same.'; return; }
    try {
      const data = await api('/api/register', { method: 'POST', body: { username: form.get('username'), password } });
      applySession(data);
    } catch (err) {
      errEl.textContent = err.message;
    }
  });

  function applySession(data) {
    state.token = data.token;
    state.me = data.user;
    localStorage.setItem('swiatlo_token', state.token);
    localStorage.setItem('swiatlo_me', JSON.stringify(state.me));
    showApp();
  }

  $('#logout-btn').addEventListener('click', () => {
    localStorage.removeItem('swiatlo_token');
    localStorage.removeItem('swiatlo_me');
    if (state.socket) state.socket.disconnect();
    location.reload();
  });

  // ============ SOCKET.IO ============

  function connectSocket() {
    state.socket = io({ auth: { token: state.token } });

    state.socket.on('connect_error', (err) => {
      if (err.message.includes('Nieprawidlowy') || err.message.includes('Brak autoryzacji')) {
        toast('Sesja wygasla. Zaloguj sie ponownie.', true);
        $('#logout-btn').click();
      }
    });

    state.socket.on('message:new', (msg) => {
      const arr = state.messages.get(msg.chatId) || [];
      arr.push(msg);
      state.messages.set(msg.chatId, arr);
      if (state.activeChatId === msg.chatId) {
        renderMessages(msg.chatId);
      }
      bumpChatPreview(msg);
    });

    state.socket.on('chat:created', () => loadChats());

    state.socket.on('typing', ({ chatId, username, isTyping }) => {
      if (chatId !== state.activeChatId) return;
      const el = $('#typing-indicator');
      if (isTyping) {
        el.textContent = `${username} pisze…`;
        el.classList.remove('hidden');
      } else {
        el.classList.add('hidden');
      }
    });

    state.socket.on('presence:update', () => { /* miejsce na wskazniki obecnosci w przyszlosci */ });
  }

  // ============ LISTA ROZMOW ============

  async function loadChats() {
    try {
      const { chats } = await api('/api/chats');
      state.chats.clear();
      chats.forEach(c => state.chats.set(c.id, c));
      renderChatList();
    } catch (err) {
      toast(err.message, true);
    }
  }

  function bumpChatPreview(msg) {
    const chat = state.chats.get(msg.chatId);
    if (chat) {
      chat.lastMessage = {
        type: msg.type,
        content: msg.type === 'text' ? msg.content : (msg.type === 'image' ? 'Zdjęcie' : 'Film'),
        createdAt: msg.createdAt,
        senderId: msg.senderId,
      };
    }
    renderChatList();
  }

  function renderChatList() {
    const list = $('#chat-list');
    const sorted = Array.from(state.chats.values()).sort((a, b) =>
      (b.lastMessage?.createdAt || b.createdAt) - (a.lastMessage?.createdAt || a.createdAt)
    );
    list.innerHTML = '';
    $('#chat-list-empty').classList.toggle('hidden', sorted.length > 0);

    sorted.forEach(chat => {
      const item = document.createElement('div');
      item.className = 'chat-item' + (chat.id === state.activeChatId ? ' active' : '');
      const other = chat.members.find(m => m.id !== state.me.id) || chat.members[0];
      const avatarColor = chat.isGroup ? '#334' : colorFor(other);

      item.innerHTML = `
        <span class="avatar" style="background:${avatarColor}">${chat.isGroup ? '👥' : initials(chat.name)}</span>
        <div class="chat-item-body">
          <div class="chat-item-top">
            <span class="chat-item-name">${escapeHtml(chat.name)}</span>
            <span class="chat-item-time">${chat.lastMessage ? fmtTime(chat.lastMessage.createdAt) : ''}</span>
          </div>
          <div class="chat-item-preview">${chat.lastMessage ? previewText(chat) : 'Brak wiadomosci — napisz pierwszy!'}</div>
        </div>
      `;
      item.addEventListener('click', () => openChat(chat.id));
      list.appendChild(item);
    });
  }

  function previewText(chat) {
    const lm = chat.lastMessage;
    const prefix = lm.senderId === state.me.id ? 'Ty: ' : (chat.isGroup ? `${(chat.members.find(m => m.id === lm.senderId) || {}).username || ''}: ` : '');
    return escapeHtml(prefix + lm.content);
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str ?? '';
    return div.innerHTML;
  }

  // ============ OTWIERANIE ROZMOWY ============

  async function openChat(chatId) {
    state.activeChatId = chatId;
    document.getElementById('app-screen').classList.add('show-chat');
    renderChatList();

    const chat = state.chats.get(chatId);
    $('#empty-panel').classList.add('hidden');
    $('#active-chat').classList.remove('hidden');
    $('#chat-title').textContent = chat.name;
    $('#chat-subtitle').textContent = chat.isGroup
      ? `${chat.members.length} uczestnikow: ${chat.members.map(m => m.username).join(', ')}`
      : '@' + (chat.members.find(m => m.id !== state.me.id) || {}).username;

    state.socket.emit('chat:join', { chatId });

    if (!state.messages.has(chatId)) {
      try {
        const { messages } = await api(`/api/chats/${chatId}/messages`);
        state.messages.set(chatId, messages);
      } catch (err) {
        toast(err.message, true);
      }
    }
    renderMessages(chatId);
    $('#message-input').focus();
  }

  $('#back-btn').addEventListener('click', () => {
    document.getElementById('app-screen').classList.remove('show-chat');
  });

  function renderMessages(chatId) {
    const container = $('#messages');
    const messages = state.messages.get(chatId) || [];
    container.innerHTML = '';
    let lastDay = null;

    messages.forEach(msg => {
      const day = fmtDay(msg.createdAt);
      if (day !== lastDay) {
        const label = document.createElement('div');
        label.className = 'msg-group-label';
        label.textContent = day;
        container.appendChild(label);
        lastDay = day;
      }

      const chat = state.chats.get(chatId);
      const sender = chat?.members.find(m => m.id === msg.senderId);
      const mine = msg.senderId === state.me.id;

      const row = document.createElement('div');
      row.className = 'msg-row' + (mine ? ' mine' : '');

      const avatar = document.createElement('span');
      avatar.className = 'avatar sm';
      avatar.style.background = colorFor(sender);
      avatar.textContent = initials(sender?.username);

      const bubble = document.createElement('div');
      bubble.className = 'bubble' + (msg.type !== 'text' ? ' media' : '');

      let inner = '';
      if (chat?.isGroup && !mine) inner += `<span class="sender">${escapeHtml(sender?.username || '')}</span>`;
      if (msg.type === 'text') {
        inner += `<span class="text">${escapeHtml(msg.content)}</span>`;
      } else if (msg.type === 'image') {
        inner += `<img src="${msg.content}" alt="Zdjecie" loading="lazy" />`;
      } else if (msg.type === 'video') {
        inner += `<video src="${msg.content}" controls preload="metadata"></video>`;
      }
      inner += `<span class="time">${fmtTime(msg.createdAt)}</span>`;
      bubble.innerHTML = inner;

      const media = bubble.querySelector('img, video');
      if (media) {
        media.addEventListener('click', () => openLightbox(msg));
      }

      row.appendChild(avatar);
      row.appendChild(bubble);
      container.appendChild(row);
    });

    container.scrollTop = container.scrollHeight;
  }

  function openLightbox(msg) {
    const box = $('#lightbox');
    const content = $('#lightbox-content');
    content.innerHTML = msg.type === 'image'
      ? `<img src="${msg.content}" alt="Podglad zdjecia" />`
      : `<video src="${msg.content}" controls autoplay></video>`;
    box.classList.remove('hidden');
  }
  $('#lightbox-close').addEventListener('click', () => $('#lightbox').classList.add('hidden'));
  $('#lightbox').addEventListener('click', (e) => { if (e.target.id === 'lightbox') $('#lightbox').classList.add('hidden'); });

  // ============ WYSYLANIE WIADOMOSCI ============

  $('#message-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('#message-input');
    const text = input.value.trim();
    if (!text || !state.activeChatId) return;
    sendMessage({ chatId: state.activeChatId, type: 'text', content: text });
    input.value = '';
    emitTyping(false);
  });

  let typingActive = false;
  $('#message-input').addEventListener('input', () => {
    emitTyping(true);
    clearTimeout(state.typingTimeout);
    state.typingTimeout = setTimeout(() => emitTyping(false), 1500);
  });

  function emitTyping(isTyping) {
    if (!state.activeChatId || typingActive === isTyping) return;
    typingActive = isTyping;
    state.socket.emit('typing', { chatId: state.activeChatId, isTyping });
  }

  function sendMessage({ chatId, type, content, fileName }) {
    state.socket.emit('message:send', { chatId, type, content, fileName }, (ack) => {
      if (ack?.error) toast(ack.error, true);
    });
  }

  // ---------- Zalaczniki: zdjecia i filmy ----------
  $('#attach-btn').addEventListener('click', () => $('#file-input').click());

  $('#file-input').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file || !state.activeChatId) return;

    const maxMb = 50;
    if (file.size > maxMb * 1024 * 1024) {
      toast(`Plik jest za duzy (limit ${maxMb} MB).`, true);
      return;
    }

    const progressEl = $('#upload-progress');
    progressEl.classList.remove('hidden');
    progressEl.textContent = `Wysylanie: ${file.name}…`;

    try {
      const form = new FormData();
      form.append('file', file);
      const data = await api('/api/upload', { method: 'POST', body: form, isForm: true });
      sendMessage({ chatId: state.activeChatId, type: data.type, content: data.url, fileName: data.fileName });
    } catch (err) {
      toast(err.message, true);
    } finally {
      progressEl.classList.add('hidden');
    }
  });

  // ============ NOWA ROZMOWA (MODAL) ============

  const modal = $('#new-chat-modal');

  $('#new-chat-btn').addEventListener('click', () => {
    state.selectedUsers.clear();
    $('#user-search-input').value = '';
    $('#group-name-input').value = '';
    $('#user-search-results').innerHTML = '';
    renderSelectedChips();
    $('#modal-error').textContent = '';
    modal.classList.remove('hidden');
    $('#user-search-input').focus();
  });

  $('#modal-close').addEventListener('click', () => modal.classList.add('hidden'));
  modal.addEventListener('click', (e) => { if (e.target === modal) modal.classList.add('hidden'); });

  let searchDebounce = null;
  $('#user-search-input').addEventListener('input', (e) => {
    clearTimeout(searchDebounce);
    const q = e.target.value.trim();
    if (!q) { $('#user-search-results').innerHTML = ''; return; }
    searchDebounce = setTimeout(async () => {
      try {
        const { users } = await api(`/api/users/search?q=${encodeURIComponent(q)}`);
        renderSearchResults(users);
      } catch (err) {
        toast(err.message, true);
      }
    }, 250);
  });

  function renderSearchResults(users) {
    const box = $('#user-search-results');
    box.innerHTML = '';
    users
      .filter(u => !state.selectedUsers.has(u.username))
      .forEach(u => {
        const el = document.createElement('div');
        el.className = 'search-result-item';
        el.innerHTML = `<span class="avatar sm" style="background:${colorFor(u)}">${initials(u.username)}</span><span>${escapeHtml(u.username)}</span>`;
        el.addEventListener('click', () => {
          state.selectedUsers.set(u.username, u);
          $('#user-search-input').value = '';
          box.innerHTML = '';
          renderSelectedChips();
        });
        box.appendChild(el);
      });
  }

  function renderSelectedChips() {
    const row = $('#selected-users');
    row.innerHTML = '';
    state.selectedUsers.forEach((u, username) => {
      const chip = document.createElement('span');
      chip.className = 'chip';
      chip.innerHTML = `${escapeHtml(username)} <button aria-label="Usun ${escapeHtml(username)}">✕</button>`;
      chip.querySelector('button').addEventListener('click', () => {
        state.selectedUsers.delete(username);
        renderSelectedChips();
      });
      row.appendChild(chip);
    });
    $('#group-name-field').classList.toggle('hidden', state.selectedUsers.size < 2);
    $('#create-chat-btn').disabled = state.selectedUsers.size === 0;
  }

  $('#create-chat-btn').addEventListener('click', async () => {
    const errEl = $('#modal-error'); errEl.textContent = '';
    const usernames = Array.from(state.selectedUsers.keys());
    if (usernames.length === 0) return;
    try {
      const name = $('#group-name-input').value.trim();
      const { chatId } = await api('/api/chats', { method: 'POST', body: { usernames, name: name || undefined } });
      modal.classList.add('hidden');
      await loadChats();
      openChat(chatId);
    } catch (err) {
      errEl.textContent = err.message;
    }
  });

  // ============ START ============

  if (state.token && state.me) {
    showApp();
  } else {
    showAuth();
  }
})();
