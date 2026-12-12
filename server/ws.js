import { WebSocketServer } from 'ws';
import { db, sanitizeUser } from './db.js';
import { verifyToken, COOKIE_NAME } from './auth.js';
import { canAccessNotebook } from './routes/notebooks.js';
import {
  addUserConnection,
  removeUserConnection,
  joinNotebookRoom,
  leaveNotebookRoom,
  getNotebookRoom,
  getNotebookParticipants,
  broadcastToOnlineUsers,
} from './presence.js';

function parseCookies(cookieHeader = '') {
  const cookies = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    cookies[key] = val;
  }
  return cookies;
}

function getPartnerIds(userId) {
  const rows = db
    .prepare(
      'SELECT owner_id, collaborator_id FROM notebooks WHERE owner_id = ? OR collaborator_id = ?'
    )
    .all(userId, userId);
  const partners = new Set();
  for (const r of rows) {
    if (r.owner_id && r.owner_id !== userId) partners.add(r.owner_id);
    if (r.collaborator_id && r.collaborator_id !== userId) partners.add(r.collaborator_id);
  }
  return Array.from(partners);
}

function broadcastToRoom(notebookId, senderWs, payload) {
  const room = getNotebookRoom(notebookId);
  if (!room) return;
  const msg = JSON.stringify(payload);
  for (const entry of room.values()) {
    for (const client of entry.wsSet) {
      if (client !== senderWs && client.readyState === 1) {
        client.send(msg);
      }
    }
  }
}

export function setupWebSocket(server) {
  const wss = new WebSocketServer({ server, path: '/ws' });

  // Heartbeat to detect dropped connections
  const heartbeatInterval = setInterval(() => {
    for (const client of wss.clients) {
      if (client.isAlive === false) {
        client.terminate();
        continue;
      }
      client.isAlive = false;
      client.ping();
    }
  }, 25000);

  wss.on('close', () => clearInterval(heartbeatInterval));

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[COOKIE_NAME] || url.searchParams.get('token');

    const payload = token ? verifyToken(token) : null;
    const userRow = payload?.sub
      ? db.prepare('SELECT * FROM users WHERE id = ?').get(payload.sub)
      : null;

    if (!userRow) {
      ws.close(4001, 'Unauthorized');
      return;
    }

    const user = sanitizeUser(userRow);
    ws.isAlive = true;
    ws.userId = user.id;
    ws.joinedNotebooks = new Set();

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    addUserConnection(user.id, ws);
    db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(
      new Date().toISOString(),
      user.id
    );

    // Notify partners that this user is now online
    const partners = getPartnerIds(user.id);
    if (partners.length > 0) {
      broadcastToOnlineUsers(partners, {
        type: 'presence:status',
        userId: user.id,
        isOnline: true,
      });
    }

    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }

      const { type, notebookId } = msg;

      if (type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong' }));
        return;
      }

      if (type === 'notebook:join' && notebookId) {
        const nb = db.prepare('SELECT * FROM notebooks WHERE id = ?').get(notebookId);
        if (!canAccessNotebook(nb, user.id)) {
          ws.send(JSON.stringify({ type: 'error', message: 'Access denied' }));
          return;
        }
        joinNotebookRoom(notebookId, user, ws);
        ws.joinedNotebooks.add(notebookId);

        ws.send(
          JSON.stringify({
            type: 'notebook:participants',
            notebookId,
            participants: getNotebookParticipants(notebookId),
          })
        );

        broadcastToRoom(notebookId, ws, {
          type: 'notebook:user_joined',
          notebookId,
          user: {
            id: user.id,
            name: user.name,
            avatar_color: user.avatar_color,
            avatar_url: user.avatar_url,
            user_code: user.user_code,
          },
        });
        return;
      }

      if (type === 'notebook:leave' && notebookId) {
        ws.joinedNotebooks.delete(notebookId);
        const fullyLeft = leaveNotebookRoom(notebookId, user.id, ws);
        if (fullyLeft) {
          broadcastToRoom(notebookId, ws, {
            type: 'notebook:user_left',
            notebookId,
            userId: user.id,
          });
        }
        return;
      }

      // All canvas messages require membership in the joined notebook
      if (!notebookId || !ws.joinedNotebooks.has(notebookId)) {
        return;
      }

      if (type === 'cursor:move') {
        const room = getNotebookRoom(notebookId);
        const entry = room?.get(user.id);
        if (entry) {
          entry.cursor = { x: msg.x, y: msg.y };
          entry.activity = msg.activity || 'idle';
        }
        broadcastToRoom(notebookId, ws, {
          type: 'cursor:move',
          notebookId,
          userId: user.id,
          name: user.name,
          avatar_color: user.avatar_color,
          x: msg.x,
          y: msg.y,
          activity: msg.activity || 'idle',
        });
        return;
      }

      if (type === 'stroke:stream') {
        broadcastToRoom(notebookId, ws, {
          type: 'stroke:stream',
          notebookId,
          userId: user.id,
          strokeId: msg.strokeId,
          elementType: msg.elementType,
          points: msg.points,
          style: msg.style,
        });
        return;
      }

      if (type === 'element:add' && msg.element) {
        const el = msg.element;
        const now = new Date().toISOString();
        db.prepare(`
          INSERT OR REPLACE INTO canvas_elements (id, notebook_id, type, data, z_index, created_by, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          el.id,
          notebookId,
          el.type,
          JSON.stringify(el.data),
          el.z_index ?? 0,
          el.created_by || user.id,
          el.created_at || now,
          now
        );
        db.prepare('UPDATE notebooks SET updated_at = ? WHERE id = ?').run(now, notebookId);

        broadcastToRoom(notebookId, ws, {
          type: 'element:added',
          notebookId,
          element: { ...el, updated_at: now },
          userId: user.id,
        });
        return;
      }

      if (type === 'element:update' && msg.element) {
        const el = msg.element;
        const now = new Date().toISOString();
        db.prepare(`
          UPDATE canvas_elements
          SET data = ?, z_index = ?, updated_at = ?
          WHERE id = ? AND notebook_id = ?
        `).run(JSON.stringify(el.data), el.z_index ?? 0, now, el.id, notebookId);
        db.prepare('UPDATE notebooks SET updated_at = ? WHERE id = ?').run(now, notebookId);

        broadcastToRoom(notebookId, ws, {
          type: 'element:updated',
          notebookId,
          element: { ...el, updated_at: now },
          userId: user.id,
        });
        return;
      }

      if (type === 'element:delete' && Array.isArray(msg.elementIds)) {
        const now = new Date().toISOString();
        const delStmt = db.prepare(
          'DELETE FROM canvas_elements WHERE id = ? AND notebook_id = ?'
        );
        for (const id of msg.elementIds) {
          delStmt.run(id, notebookId);
        }
        db.prepare('UPDATE notebooks SET updated_at = ? WHERE id = ?').run(now, notebookId);

        broadcastToRoom(notebookId, ws, {
          type: 'element:deleted',
          notebookId,
          elementIds: msg.elementIds,
          userId: user.id,
        });
        return;
      }

      if (type === 'notebook:meta') {
        const now = new Date().toISOString();
        const { title, cover_color, paper_style } = msg;
        if (title !== undefined) {
          db.prepare('UPDATE notebooks SET title = ?, updated_at = ? WHERE id = ?').run(
            String(title).trim() || 'Untitled Notebook',
            now,
            notebookId
          );
        }
        if (cover_color !== undefined) {
          db.prepare('UPDATE notebooks SET cover_color = ?, updated_at = ? WHERE id = ?').run(
            cover_color,
            now,
            notebookId
          );
        }
        if (paper_style !== undefined) {
          db.prepare('UPDATE notebooks SET paper_style = ?, updated_at = ? WHERE id = ?').run(
            paper_style,
            now,
            notebookId
          );
        }
        broadcastToRoom(notebookId, ws, {
          type: 'notebook:meta_updated',
          notebookId,
          title,
          cover_color,
          paper_style,
        });
      }
    });

    ws.on('close', () => {
      removeUserConnection(user.id, ws);
      for (const nbId of ws.joinedNotebooks) {
        const fullyLeft = leaveNotebookRoom(nbId, user.id, ws);
        if (fullyLeft) {
          broadcastToRoom(nbId, ws, {
            type: 'notebook:user_left',
            notebookId: nbId,
            userId: user.id,
          });
        }
      }
      const currentPartners = getPartnerIds(user.id);
      if (currentPartners.length > 0) {
        broadcastToOnlineUsers(currentPartners, {
          type: 'presence:status',
          userId: user.id,
          isOnline: false,
        });
      }
    });
  });

  return wss;
}
