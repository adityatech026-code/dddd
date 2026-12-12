import express from 'express';
import crypto from 'node:crypto';
import { nanoid } from 'nanoid';
import { db, sanitizeUser } from '../db.js';
import { requireAuth } from '../auth.js';
import { broadcastToOnlineUsers } from '../presence.js';

const router = express.Router();

function generateInviteCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[crypto.randomInt(chars.length)];
  }
  return `JOIN-${code}`;
}

router.get('/pending', requireAuth, (req, res) => {
  const rows = db
    .prepare(
      `SELECT i.*, n.title as notebook_title, n.cover_color, u.name as inviter_name, u.avatar_color as inviter_avatar_color, u.avatar_url as inviter_avatar_url
       FROM invitations i
       JOIN notebooks n ON i.notebook_id = n.id
       JOIN users u ON i.inviter_id = u.id
       WHERE lower(i.invitee_email) = lower(?) AND i.status = 'pending'
       ORDER BY i.created_at DESC`
    )
    .all(req.user.email);

  res.json({ invitations: rows });
});

router.get('/:code', (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  const inv = db
    .prepare(
      `SELECT i.id, i.invite_code, i.status, i.invitee_email, i.created_at,
              n.id as notebook_id, n.title as notebook_title, n.cover_color, n.collaborator_id,
              u.name as inviter_name, u.avatar_color as inviter_avatar_color, u.avatar_url as inviter_avatar_url
       FROM invitations i
       JOIN notebooks n ON i.notebook_id = n.id
       JOIN users u ON i.inviter_id = u.id
       WHERE upper(i.invite_code) = ?`
    )
    .get(code);

  if (!inv) {
    return res.status(404).json({ error: 'Invitation not found or expired.' });
  }
  res.json({ invitation: inv });
});

router.post('/', requireAuth, (req, res) => {
  const { notebook_id, invitee_email } = req.body || {};
  const nb = db.prepare('SELECT * FROM notebooks WHERE id = ?').get(notebook_id);
  if (!nb) {
    return res.status(404).json({ error: 'Notebook not found.' });
  }
  if (nb.owner_id !== req.user.id) {
    return res.status(403).json({ error: 'Only the notebook owner can invite a collaborator.' });
  }
  if (nb.collaborator_id) {
    return res.status(409).json({
      error: 'This notebook already has a collaborator. TogetherSpace notebooks are private spaces for two people.',
    });
  }

  const cleanEmail = invitee_email ? String(invitee_email).trim().toLowerCase() : null;
  if (cleanEmail && cleanEmail === req.user.email.toLowerCase()) {
    return res.status(400).json({ error: 'You cannot invite yourself.' });
  }

  // Revoke previous pending invites for this notebook so there's one clean active link
  db.prepare(
    "UPDATE invitations SET status = 'revoked' WHERE notebook_id = ? AND status = 'pending'"
  ).run(nb.id);

  const id = `inv_${nanoid(10)}`;
  const inviteCode = generateInviteCode();
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO invitations (id, notebook_id, inviter_id, invite_code, invitee_email, status, created_at)
    VALUES (?, ?, ?, ?, ?, 'pending', ?)
  `).run(id, nb.id, req.user.id, inviteCode, cleanEmail, now);

  const invite = db.prepare('SELECT * FROM invitations WHERE id = ?').get(id);

  // If invitee is already registered and online, notify them in real time
  if (cleanEmail) {
    const invitee = db.prepare('SELECT id FROM users WHERE lower(email) = ?').get(cleanEmail);
    if (invitee) {
      broadcastToOnlineUsers([invitee.id], {
        type: 'invite:received',
        invitation: {
          ...invite,
          notebook_title: nb.title,
          cover_color: nb.cover_color,
          inviter_name: req.user.name,
        },
      });
    }
  }

  res.status(201).json({ invitation: invite });
});

router.post('/:code/accept', requireAuth, (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  const inv = db
    .prepare('SELECT * FROM invitations WHERE upper(invite_code) = ?')
    .get(code);

  if (!inv) {
    return res.status(404).json({ error: 'Invitation code not found.' });
  }
  if (inv.status !== 'pending') {
    return res.status(400).json({ error: `This invitation has already been ${inv.status}.` });
  }

  const nb = db.prepare('SELECT * FROM notebooks WHERE id = ?').get(inv.notebook_id);
  if (!nb) {
    return res.status(404).json({ error: 'Notebook no longer exists.' });
  }
  if (nb.owner_id === req.user.id) {
    return res.status(400).json({ error: 'You are already the owner of this notebook.' });
  }
  if (nb.collaborator_id && nb.collaborator_id !== req.user.id) {
    return res.status(409).json({
      error: 'This notebook already has a collaborator.',
    });
  }

  const now = new Date().toISOString();
  db.prepare(
    'UPDATE notebooks SET collaborator_id = ?, last_opened_collab_at = ?, updated_at = ? WHERE id = ?'
  ).run(req.user.id, now, now, nb.id);

  db.prepare(
    "UPDATE invitations SET status = 'accepted', accepted_by = ?, accepted_at = ? WHERE id = ?"
  ).run(req.user.id, now, inv.id);

  broadcastToOnlineUsers([nb.owner_id], {
    type: 'notebook:collaborator_joined',
    notebookId: nb.id,
    collaborator: sanitizeUser(req.user),
  });

  res.json({ ok: true, notebookId: nb.id });
});

router.delete('/:id', requireAuth, (req, res) => {
  const inv = db.prepare('SELECT * FROM invitations WHERE id = ?').get(req.params.id);
  if (!inv) {
    return res.status(404).json({ error: 'Invitation not found.' });
  }
  if (inv.inviter_id !== req.user.id) {
    return res.status(403).json({ error: 'Only the inviter can revoke this invitation.' });
  }
  db.prepare("UPDATE invitations SET status = 'revoked' WHERE id = ?").run(inv.id);
  res.json({ ok: true });
});

export default router;
