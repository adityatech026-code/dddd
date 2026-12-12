import express from 'express';
import bcrypt from 'bcryptjs';
import { nanoid } from 'nanoid';
import { db, pickAvatarColor, sanitizeUser } from '../db.js';
import {
  signToken,
  setSessionCookie,
  clearSessionCookie,
  requireAuth,
  generateUserCode,
} from '../auth.js';

const router = express.Router();

const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || '';
const GOOGLE_REDIRECT_URI =
  process.env.GOOGLE_REDIRECT_URI || 'http://localhost:3001/api/auth/google/callback';

router.get('/providers', (req, res) => {
  res.json({
    google: Boolean(GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET),
  });
});

router.post('/signup', async (req, res) => {
  try {
    const { name, email, password } = req.body || {};
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanName = String(name || '').trim();

    if (!cleanName || cleanName.length < 2) {
      return res.status(400).json({ error: 'Please enter your name (at least 2 characters).' });
    }
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    if (!password || String(password).length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail);
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const passwordHash = await bcrypt.hash(String(password), 10);
    const now = new Date().toISOString();
    const id = `usr_${nanoid(12)}`;
    const userCode = generateUserCode();
    const avatarColor = pickAvatarColor(cleanEmail);

    db.prepare(`
      INSERT INTO users (id, user_code, email, name, password_hash, avatar_color, auth_provider, created_at, last_seen_at)
      VALUES (?, ?, ?, ?, ?, ?, 'local', ?, ?)
    `).run(id, userCode, cleanEmail, cleanName, passwordHash, avatarColor, now, now);

    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    const token = signToken(user);
    setSessionCookie(res, token);

    res.status(201).json({ user: sanitizeUser(user), token });
  } catch (err) {
    console.error('Signup error:', err);
    res.status(500).json({ error: 'Failed to create account.' });
  }
});

router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body || {};
    const cleanEmail = String(email || '').trim().toLowerCase();

    if (!cleanEmail || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(cleanEmail);
    if (!user || !user.password_hash) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const valid = await bcrypt.compare(String(password), user.password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const now = new Date().toISOString();
    db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(now, user.id);

    const token = signToken(user);
    setSessionCookie(res, token);

    res.json({ user: sanitizeUser({ ...user, last_seen_at: now }), token });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Failed to sign in.' });
  }
});

router.post('/logout', (req, res) => {
  clearSessionCookie(res);
  res.json({ ok: true });
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

router.patch('/profile', requireAuth, (req, res) => {
  try {
    const { name, avatar_color, avatar_url } = req.body || {};
    const cleanName = name !== undefined ? String(name).trim() : req.user.name;
    if (!cleanName || cleanName.length < 2) {
      return res.status(400).json({ error: 'Name must be at least 2 characters.' });
    }

    const color = avatar_color || req.user.avatar_color;
    const avatarUrl = avatar_url !== undefined ? avatar_url : req.user.avatar_url;

    db.prepare('UPDATE users SET name = ?, avatar_color = ?, avatar_url = ? WHERE id = ?').run(
      cleanName,
      color,
      avatarUrl,
      req.user.id
    );

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    res.json({ user: sanitizeUser(updated) });
  } catch (err) {
    console.error('Profile update error:', err);
    res.status(500).json({ error: 'Failed to update profile.' });
  }
});

// Google OAuth 2.0 (active when GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET are set)
router.get('/google', (req, res) => {
  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) {
    return res.status(501).json({
      error: 'Google authentication is not configured on this server. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.',
    });
  }
  const params = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: GOOGLE_REDIRECT_URI,
    response_type: 'code',
    scope: 'openid email profile',
    access_type: 'offline',
    prompt: 'select_account',
  });
  res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
});

router.get('/google/callback', async (req, res) => {
  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) {
    return res.redirect('/?auth_error=google_not_configured');
  }
  const { code } = req.query;
  if (!code) {
    return res.redirect('/?auth_error=google_cancelled');
  }
  try {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: String(code),
        client_id: GOOGLE_CLIENT_ID,
        client_secret: GOOGLE_CLIENT_SECRET,
        redirect_uri: GOOGLE_REDIRECT_URI,
        grant_type: 'authorization_code',
      }),
    });
    const tokenData = await tokenRes.json();
    if (!tokenData.access_token) {
      return res.redirect('/?auth_error=google_token_failed');
    }

    const profileRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    const profile = await profileRes.json();
    const email = String(profile.email || '').toLowerCase();
    if (!email) {
      return res.redirect('/?auth_error=google_no_email');
    }

    let user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    const now = new Date().toISOString();
    if (!user) {
      const id = `usr_${nanoid(12)}`;
      db.prepare(`
        INSERT INTO users (id, user_code, email, name, avatar_color, avatar_url, auth_provider, created_at, last_seen_at)
        VALUES (?, ?, ?, ?, ?, ?, 'google', ?, ?)
      `).run(
        id,
        generateUserCode(),
        email,
        profile.name || email.split('@')[0],
        pickAvatarColor(email),
        profile.picture || null,
        now,
        now
      );
      user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    } else {
      db.prepare('UPDATE users SET last_seen_at = ?, avatar_url = COALESCE(avatar_url, ?) WHERE id = ?').run(
        now,
        profile.picture || null,
        user.id
      );
      user = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    }

    const token = signToken(user);
    setSessionCookie(res, token);
    const clientOrigin = process.env.CLIENT_URL || '/';
    res.redirect(clientOrigin);
  } catch (err) {
    console.error('Google OAuth callback error:', err);
    res.redirect('/?auth_error=google_failed');
  }
});

export default router;
