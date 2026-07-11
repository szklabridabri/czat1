// server.js - Serwer aplikacji: REST API + WebSockety (Socket.IO) + statyczny frontend.
require('dotenv').config();
const path = require('path');
const fs = require('fs');
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const { v4: uuid } = require('uuid');
const http = require('http');
const { Server } = require('socket.io');

const db = require('./db');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'zmien-ten-sekret-na-wlasny-losowy-ciag-znakow';
const UPLOAD_DIR = path.join(__dirname, 'public', 'uploads');

if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ---------- Narzedzia pomocnicze ----------

const AVATAR_PALETTE = ['#3b82f6', '#ef4444', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899', '#14b8a6', '#f97316'];
function randomColor() {
  return AVATAR_PALETTE[Math.floor(Math.random() * AVATAR_PALETTE.length)];
}

function publicUser(row) {
  if (!row) return null;
  return { id: row.id, username: row.username, avatarColor: row.avatar_color, lastSeen: row.last_seen };
}

function signToken(user) {
  return jwt.sign({ id: user.id, username: user.username }, JWT_SECRET, { expiresIn: '30d' });
}

function authMiddleware(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Brak autoryzacji. Zaloguj sie ponownie.' });
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.userId = payload.id;
    req.username = payload.username;
    next();
  } catch (e) {
    return res.status(401).json({ error: 'Sesja wygasla. Zaloguj sie ponownie.' });
  }
}

function isMember(chatId, userId) {
  const row = db.prepare('SELECT 1 FROM chat_members WHERE chat_id = ? AND user_id = ?').get(chatId, userId);
  return !!row;
}

// ---------- Upload plikow (zdjecia / krotkie filmy) ----------

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${uuid()}${ext}`);
  }
});

const ALLOWED_MIME = new Set([
  'image/jpeg', 'image/png', 'image/gif', 'image/webp',
  'video/mp4', 'video/webm', 'video/quicktime'
]);

const upload = multer({
  storage,
  limits: { fileSize: 50 * 1024 * 1024 }, // 50 MB - wystarcza na krotkie filmy
  fileFilter: (req, file, cb) => {
    if (ALLOWED_MIME.has(file.mimetype)) cb(null, true);
    else cb(new Error('Niedozwolony typ pliku. Dozwolone sa zdjecia (jpg, png, gif, webp) i filmy (mp4, webm, mov).'));
  }
});

// ---------- AUTORYZACJA ----------

app.post('/api/register', (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ error: 'Podaj nazwe uzytkownika i haslo.' });
  }
  const cleanUsername = String(username).trim();
  if (!/^[a-zA-Z0-9_.-]{3,20}$/.test(cleanUsername)) {
    return res.status(400).json({ error: 'Nazwa uzytkownika: 3-20 znakow, litery/cyfry/._- bez spacji.' });
  }
  if (String(password).length < 6) {
    return res.status(400).json({ error: 'Haslo musi miec co najmniej 6 znakow.' });
  }
  const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(cleanUsername);
  if (existing) {
    return res.status(409).json({ error: 'Ta nazwa uzytkownika jest juz zajeta.' });
  }
  const id = uuid();
  const hash = bcrypt.hashSync(password, 10);
  const now = Date.now();
  db.prepare('INSERT INTO users (id, username, password_hash, avatar_color, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, cleanUsername, hash, randomColor(), now, now);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  res.json({ token: signToken(user), user: publicUser(user) });
});

app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: 'Podaj nazwe uzytkownika i haslo.' });
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(String(username).trim());
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: 'Nieprawidlowa nazwa uzytkownika lub haslo.' });
  }
  db.prepare('UPDATE users SET last_seen = ? WHERE id = ?').run(Date.now(), user.id);
  res.json({ token: signToken(user), user: publicUser(user) });
});

app.get('/api/me', authMiddleware, (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.userId);
  if (!user) return res.status(404).json({ error: 'Nie znaleziono uzytkownika.' });
  res.json({ user: publicUser(user) });
});

// ---------- WYSZUKIWANIE UZYTKOWNIKOW (do dodawania po nazwie) ----------

app.get('/api/users/search', authMiddleware, (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 1) return res.json({ users: [] });
  const rows = db.prepare(
    'SELECT * FROM users WHERE username LIKE ? AND id != ? ORDER BY username LIMIT 20'
  ).all(`%${q}%`, req.userId);
  res.json({ users: rows.map(publicUser) });
});

// ---------- CZATY ----------

app.get('/api/chats', authMiddleware, (req, res) => {
  const chats = db.prepare(`
    SELECT c.* FROM chats c
    JOIN chat_members cm ON cm.chat_id = c.id
    WHERE cm.user_id = ?
    ORDER BY c.created_at DESC
  `).all(req.userId);

  const result = chats.map(chat => {
    const members = db.prepare(`
      SELECT u.* FROM users u
      JOIN chat_members cm ON cm.user_id = u.id
      WHERE cm.chat_id = ?
    `).all(chat.id).map(publicUser);

    const lastMessage = db.prepare(
      'SELECT * FROM messages WHERE chat_id = ? ORDER BY created_at DESC LIMIT 1'
    ).get(chat.id);

    let displayName = chat.name;
    if (!displayName && !chat.is_group) {
      const other = members.find(m => m.id !== req.userId);
      displayName = other ? other.username : 'Czat';
    } else if (!displayName) {
      displayName = members.map(m => m.username).join(', ');
    }

    return {
      id: chat.id,
      name: displayName,
      isGroup: !!chat.is_group,
      members,
      createdAt: chat.created_at,
      lastMessage: lastMessage ? {
        type: lastMessage.type,
        content: lastMessage.type === 'text' ? lastMessage.content : (lastMessage.type === 'image' ? 'Zdjecie' : 'Film'),
        createdAt: lastMessage.created_at,
        senderId: lastMessage.sender_id
      } : null
    };
  });

  result.sort((a, b) => (b.lastMessage?.createdAt || b.createdAt) - (a.lastMessage?.createdAt || a.createdAt));
  res.json({ chats: result });
});

app.post('/api/chats', authMiddleware, (req, res) => {
  const { usernames, name } = req.body || {};
  if (!Array.isArray(usernames) || usernames.length === 0) {
    return res.status(400).json({ error: 'Podaj co najmniej jedna nazwe uzytkownika do dodania.' });
  }

  const memberRows = usernames.map(u => db.prepare('SELECT * FROM users WHERE username = ?').get(String(u).trim()));
  const notFound = usernames.filter((u, i) => !memberRows[i]);
  if (notFound.length > 0) {
    return res.status(404).json({ error: `Nie znaleziono uzytkownikow: ${notFound.join(', ')}` });
  }

  const uniqueIds = new Set(memberRows.map(m => m.id));
  uniqueIds.add(req.userId);
  const allIds = Array.from(uniqueIds);
  const isGroup = allIds.length > 2 ? 1 : 0;

  // Jesli to rozmowa 1-na-1 i juz istnieje - uzyj jej ponownie zamiast tworzyc duplikat.
  if (!isGroup) {
    const otherId = allIds.find(id => id !== req.userId);
    const existing = db.prepare(`
      SELECT c.id FROM chats c
      WHERE c.is_group = 0 AND (
        SELECT COUNT(*) FROM chat_members WHERE chat_id = c.id
      ) = 2
      AND EXISTS (SELECT 1 FROM chat_members WHERE chat_id = c.id AND user_id = ?)
      AND EXISTS (SELECT 1 FROM chat_members WHERE chat_id = c.id AND user_id = ?)
    `).get(req.userId, otherId);
    if (existing) {
      return res.json({ chatId: existing.id, reused: true });
    }
  }

  const chatId = uuid();
  const now = Date.now();
  db.prepare('INSERT INTO chats (id, name, is_group, created_by, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(chatId, name || null, isGroup, req.userId, now);

  const insertMember = db.prepare('INSERT INTO chat_members (chat_id, user_id, joined_at) VALUES (?, ?, ?)');
  allIds.forEach(id => insertMember.run(chatId, id, now));

  allIds.forEach(id => {
    const s = [...io.sockets.sockets.values()].find(s => s.userId === id);
    if (s) s.join(chatId);
  });

  io.to(chatId).emit('chat:created', { chatId });
  res.json({ chatId, reused: false });
});

app.get('/api/chats/:id/messages', authMiddleware, (req, res) => {
  const chatId = req.params.id;
  if (!isMember(chatId, req.userId)) return res.status(403).json({ error: 'Nie jestes uczestnikiem tego czatu.' });

  const before = req.query.before ? Number(req.query.before) : Date.now() + 1;
  const rows = db.prepare(
    'SELECT * FROM messages WHERE chat_id = ? AND created_at < ? ORDER BY created_at DESC LIMIT 50'
  ).all(chatId, before);

  const messages = rows.reverse().map(m => ({
    id: m.id, chatId: m.chat_id, senderId: m.sender_id, type: m.type,
    content: m.content, fileName: m.file_name, createdAt: m.created_at
  }));
  res.json({ messages });
});

app.post('/api/upload', authMiddleware, (req, res) => {
  upload.single('file')(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message });
    if (!req.file) return res.status(400).json({ error: 'Brak pliku.' });
    const isVideo = req.file.mimetype.startsWith('video/');
    res.json({
      url: `/uploads/${req.file.filename}`,
      type: isVideo ? 'video' : 'image',
      fileName: req.file.originalname
    });
  });
});

// ---------- SOCKET.IO (czat w czasie rzeczywistym) ----------

io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token) return next(new Error('Brak autoryzacji.'));
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    socket.userId = payload.id;
    socket.username = payload.username;
    next();
  } catch (e) {
    next(new Error('Nieprawidlowy token.'));
  }
});

io.on('connection', (socket) => {
  const myChats = db.prepare('SELECT chat_id FROM chat_members WHERE user_id = ?').all(socket.userId);
  myChats.forEach(row => socket.join(row.chat_id));

  db.prepare('UPDATE users SET last_seen = ? WHERE id = ?').run(Date.now(), socket.userId);
  socket.broadcast.emit('presence:update', { userId: socket.userId, online: true });

  socket.on('message:send', (data, ack) => {
    try {
      const { chatId, type, content, fileName } = data || {};
      if (!chatId || !content) return ack && ack({ error: 'Nieprawidlowa wiadomosc.' });
      if (!isMember(chatId, socket.userId)) return ack && ack({ error: 'Brak dostepu do tego czatu.' });

      const msgType = ['text', 'image', 'video'].includes(type) ? type : 'text';
      if (msgType === 'text' && String(content).trim().length === 0) return ack && ack({ error: 'Pusta wiadomosc.' });
      if (msgType === 'text' && String(content).length > 4000) return ack && ack({ error: 'Wiadomosc jest za dluga.' });

      const id = uuid();
      const now = Date.now();
      db.prepare('INSERT INTO messages (id, chat_id, sender_id, type, content, file_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, chatId, socket.userId, msgType, content, fileName || null, now);

      const message = { id, chatId, senderId: socket.userId, type: msgType, content, fileName: fileName || null, createdAt: now };
      io.to(chatId).emit('message:new', message);
      ack && ack({ ok: true, message });
    } catch (e) {
      ack && ack({ error: 'Nie udalo sie wyslac wiadomosci.' });
    }
  });

  socket.on('typing', ({ chatId, isTyping }) => {
    if (!chatId || !isMember(chatId, socket.userId)) return;
    socket.to(chatId).emit('typing', { chatId, userId: socket.userId, username: socket.username, isTyping: !!isTyping });
  });

  socket.on('chat:join', ({ chatId }) => {
    if (chatId && isMember(chatId, socket.userId)) socket.join(chatId);
  });

  socket.on('disconnect', () => {
    db.prepare('UPDATE users SET last_seen = ? WHERE id = ?').run(Date.now(), socket.userId);
    socket.broadcast.emit('presence:update', { userId: socket.userId, online: false, lastSeen: Date.now() });
  });
});

server.listen(PORT, () => {
  console.log(`Swiatlo Chat dziala na porcie ${PORT}`);
  console.log(`Otworz http://localhost:${PORT} w przegladarce.`);
});
