import express from 'express';
import { nanoid } from 'nanoid';
import { db, sanitizeUser } from '../db.js';
import { requireAuth } from '../auth.js';
import { isUserOnline, getNotebookParticipants } from '../presence.js';

const router = express.Router();
router.use(requireAuth);

export function canAccessNotebook(notebook, userId) {
  if (!notebook) return false;
  return notebook.owner_id === userId || notebook.collaborator_id === userId;
}

function hydrateNotebook(nb, currentUserId) {
  const ownerRow = db.prepare('SELECT * FROM users WHERE id = ?').get(nb.owner_id);
  const collabRow = nb.collaborator_id
    ? db.prepare('SELECT * FROM users WHERE id = ?').get(nb.collaborator_id)
    : null;
  const countRow = db
    .prepare('SELECT COUNT(*) as count FROM canvas_elements WHERE notebook_id = ?')
    .get(nb.id);
  const pendingInvite = db
    .prepare(
      "SELECT id, invite_code, invitee_email, created_at FROM invitations WHERE notebook_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1"
    )
    .get(nb.id);

  const owner = ownerRow
    ? { ...sanitizeUser(ownerRow), isOnline: isUserOnline(ownerRow.id) }
    : null;
  const collaborator = collabRow
    ? { ...sanitizeUser(collabRow), isOnline: isUserOnline(collabRow.id) }
    : null;

  const myLastOpened =
    nb.owner_id === currentUserId ? nb.last_opened_owner_at : nb.last_opened_collab_at;

  return {
    ...nb,
    owner,
    collaborator,
    elementCount: countRow?.count || 0,
    pendingInvite: pendingInvite || null,
    myLastOpened,
    activeParticipants: getNotebookParticipants(nb.id),
  };
}

router.get('/', (req, res) => {
  const userId = req.user.id;
  const myRows = db
    .prepare('SELECT * FROM notebooks WHERE owner_id = ? ORDER BY updated_at DESC')
    .all(userId);
  const sharedRows = db
    .prepare('SELECT * FROM notebooks WHERE collaborator_id = ? ORDER BY updated_at DESC')
    .all(userId);

  const myNotebooks = myRows.map((nb) => hydrateNotebook(nb, userId));
  const sharedWithMe = sharedRows.map((nb) => hydrateNotebook(nb, userId));

  const all = [...myNotebooks, ...sharedWithMe];
  const recentlyOpened = [...all]
    .filter((nb) => nb.myLastOpened)
    .sort((a, b) => new Date(b.myLastOpened).getTime() - new Date(a.myLastOpened).getTime())
    .slice(0, 4);

  res.json({
    myNotebooks,
    sharedWithMe,
    recentlyOpened,
  });
});

router.post('/', (req, res) => {
  const { title, cover_color, paper_style } = req.body || {};
  const cleanTitle = String(title || '').trim() || 'Untitled Notebook';
  const color = String(cover_color || '#E07A5F');
  const paper = ['blank', 'dotted', 'lined', 'grid'].includes(paper_style)
    ? paper_style
    : 'dotted';

  const id = `nb_${nanoid(12)}`;
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO notebooks (id, title, cover_color, paper_style, owner_id, created_at, updated_at, last_opened_owner_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, cleanTitle, color, paper, req.user.id, now, now, now);

  const nb = db.prepare('SELECT * FROM notebooks WHERE id = ?').get(id);
  res.status(201).json({ notebook: hydrateNotebook(nb, req.user.id) });
});

router.get('/:id', (req, res) => {
  const nb = db.prepare('SELECT * FROM notebooks WHERE id = ?').get(req.params.id);
  if (!nb) {
    return res.status(404).json({ error: 'Notebook not found.' });
  }
  if (!canAccessNotebook(nb, req.user.id)) {
    return res.status(403).json({ error: 'You do not have access to this private notebook.' });
  }

  const now = new Date().toISOString();
  if (nb.owner_id === req.user.id) {
    db.prepare('UPDATE notebooks SET last_opened_owner_at = ? WHERE id = ?').run(now, nb.id);
  } else {
    db.prepare('UPDATE notebooks SET last_opened_collab_at = ? WHERE id = ?').run(now, nb.id);
  }

  const updatedNb = db.prepare('SELECT * FROM notebooks WHERE id = ?').get(nb.id);
  const rawElements = db
    .prepare('SELECT * FROM canvas_elements WHERE notebook_id = ? ORDER BY z_index ASC, created_at ASC')
    .all(nb.id);

  const elements = rawElements.map((el) => ({
    id: el.id,
    notebook_id: el.notebook_id,
    type: el.type,
    data: JSON.parse(el.data),
    z_index: el.z_index,
    created_by: el.created_by,
    created_at: el.created_at,
    updated_at: el.updated_at,
  }));

  res.json({
    notebook: hydrateNotebook(updatedNb, req.user.id),
    elements,
  });
});

router.patch('/:id', (req, res) => {
  const nb = db.prepare('SELECT * FROM notebooks WHERE id = ?').get(req.params.id);
  if (!nb) {
    return res.status(404).json({ error: 'Notebook not found.' });
  }
  if (!canAccessNotebook(nb, req.user.id)) {
    return res.status(403).json({ error: 'Access denied.' });
  }

  const { title, cover_color, paper_style } = req.body || {};
  const nextTitle = title !== undefined ? String(title).trim() || nb.title : nb.title;
  const nextColor = cover_color !== undefined ? String(cover_color) : nb.cover_color;
  const nextPaper =
    paper_style !== undefined && ['blank', 'dotted', 'lined', 'grid'].includes(paper_style)
      ? paper_style
      : nb.paper_style;

  const now = new Date().toISOString();
  db.prepare(
    'UPDATE notebooks SET title = ?, cover_color = ?, paper_style = ?, updated_at = ? WHERE id = ?'
  ).run(nextTitle, nextColor, nextPaper, now, nb.id);

  const updated = db.prepare('SELECT * FROM notebooks WHERE id = ?').get(nb.id);
  res.json({ notebook: hydrateNotebook(updated, req.user.id) });
});

router.delete('/:id', (req, res) => {
  const nb = db.prepare('SELECT * FROM notebooks WHERE id = ?').get(req.params.id);
  if (!nb) {
    return res.status(404).json({ error: 'Notebook not found.' });
  }
  if (nb.owner_id !== req.user.id) {
    return res.status(403).json({ error: 'Only the notebook owner can delete this notebook.' });
  }
  db.prepare('DELETE FROM notebooks WHERE id = ?').run(nb.id);
  res.json({ ok: true });
});

router.delete('/:id/collaborator', (req, res) => {
  const nb = db.prepare('SELECT * FROM notebooks WHERE id = ?').get(req.params.id);
  if (!nb) {
    return res.status(404).json({ error: 'Notebook not found.' });
  }
  if (nb.owner_id !== req.user.id && nb.collaborator_id !== req.user.id) {
    return res.status(403).json({ error: 'Access denied.' });
  }
  db.prepare('UPDATE notebooks SET collaborator_id = NULL, updated_at = ? WHERE id = ?').run(
    new Date().toISOString(),
    nb.id
  );
  const updated = db.prepare('SELECT * FROM notebooks WHERE id = ?').get(nb.id);
  res.json({ notebook: hydrateNotebook(updated, req.user.id) });
});

export default router;
