// Tracks active WebSocket connections for online status & notebook rooms
const onlineUsers = new Map(); // userId -> Set<ws>
const notebookRooms = new Map(); // notebookId -> Map<userId, { wsSet: Set<ws>, user, cursor }>

export function addUserConnection(userId, ws) {
  if (!onlineUsers.has(userId)) {
    onlineUsers.set(userId, new Set());
  }
  onlineUsers.get(userId).add(ws);
}

export function removeUserConnection(userId, ws) {
  const set = onlineUsers.get(userId);
  if (set) {
    set.delete(ws);
    if (set.size === 0) {
      onlineUsers.delete(userId);
    }
  }
}

export function isUserOnline(userId) {
  if (!userId) return false;
  const set = onlineUsers.get(userId);
  return Boolean(set && set.size > 0);
}

export function getOnlineUserIds() {
  return Array.from(onlineUsers.keys());
}

export function joinNotebookRoom(notebookId, user, ws) {
  if (!notebookRooms.has(notebookId)) {
    notebookRooms.set(notebookId, new Map());
  }
  const room = notebookRooms.get(notebookId);
  if (!room.has(user.id)) {
    room.set(user.id, {
      user: {
        id: user.id,
        name: user.name,
        avatar_color: user.avatar_color,
        avatar_url: user.avatar_url,
        user_code: user.user_code,
      },
      wsSet: new Set(),
      cursor: null,
      activity: 'idle',
    });
  }
  room.get(user.id).wsSet.add(ws);
  return room;
}

export function leaveNotebookRoom(notebookId, userId, ws) {
  const room = notebookRooms.get(notebookId);
  if (!room) return false;
  const entry = room.get(userId);
  if (!entry) return false;
  entry.wsSet.delete(ws);
  if (entry.wsSet.size === 0) {
    room.delete(userId);
    if (room.size === 0) {
      notebookRooms.delete(notebookId);
    }
    return true; // user completely left this notebook
  }
  return false;
}

export function getNotebookRoom(notebookId) {
  return notebookRooms.get(notebookId);
}

export function getNotebookParticipants(notebookId) {
  const room = notebookRooms.get(notebookId);
  if (!room) return [];
  return Array.from(room.values()).map((entry) => ({
    ...entry.user,
    cursor: entry.cursor,
    activity: entry.activity,
  }));
}

export function broadcastToOnlineUsers(userIds, payload) {
  const msg = JSON.stringify(payload);
  for (const uid of userIds) {
    const set = onlineUsers.get(uid);
    if (!set) continue;
    for (const client of set) {
      if (client.readyState === 1) {
        client.send(msg);
      }
    }
  }
}
