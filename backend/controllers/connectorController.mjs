import mongoose from 'mongoose';
import { getEnv } from '../configs/env.mjs';
import { Project } from '../models/Project.mjs';
import {
  GMAIL_STATE_COOKIE,
  createGmailAuthUrl,
  disconnectGmail,
  getGmailStatus,
  handleGmailOAuthCallback,
  listRecentGmailThreads,
  selectGmailThread,
  sendViaGmail,
  syncGmailThreadReplies,
  unlinkGmailThread,
} from '../services/gmailService.mjs';
import {
  createTelegramInvite,
  disconnectTelegram,
  getTelegramStatusInfo,
  sendViaTelegram,
} from '../services/telegramService.mjs';
import { AppError } from '../utils/AppError.mjs';

export async function telegramStatus(req, res, next) {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
    }
    const project = await Project.findOne({
      _id: req.params.id,
      owner: req.user.id,
    }).lean();
    if (!project) {
      throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
    }
    res.status(200).json({ telegram: getTelegramStatusInfo(project) });
  } catch (err) {
    next(err);
  }
}

export async function telegramInvite(req, res, next) {
  try {
    const invite = await createTelegramInvite(req.user.id, req.params.id);
    res.status(200).json(invite);
  } catch (err) {
    next(err);
  }
}

export async function telegramSend(req, res, next) {
  try {
    const result = await sendViaTelegram(req.user.id, req.params.id, req.body);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function telegramDisconnect(req, res, next) {
  try {
    const project = await disconnectTelegram(req.user.id, req.params.id);
    res.status(200).json({ project });
  } catch (err) {
    next(err);
  }
}

export async function gmailAuthUrl(req, res, next) {
  try {
    const env = getEnv();
    const projectId = req.query.projectId ? String(req.query.projectId) : null;
    if (projectId) {
      if (!mongoose.Types.ObjectId.isValid(projectId)) {
        throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
      }
      const owned = await Project.findOne({
        _id: projectId,
        owner: req.user.id,
      }).lean();
      if (!owned) {
        throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
      }
    }
    const { authUrl, state, nonce } = createGmailAuthUrl(req.user.id, projectId);
    res.cookie(GMAIL_STATE_COOKIE, nonce, {
      httpOnly: true,
      sameSite: 'lax',
      secure: env.NODE_ENV === 'production',
      path: '/',
      maxAge: 10 * 60 * 1000,
    });
    res.status(200).json({ authUrl, state });
  } catch (err) {
    next(err);
  }
}

export async function gmailOAuthCallback(req, res, next) {
  try {
    const cookieNonce = req.cookies?.[GMAIL_STATE_COOKIE];
    res.clearCookie(GMAIL_STATE_COOKIE, { path: '/' });

    const { redirectUrl } = await handleGmailOAuthCallback({
      code: req.query.code,
      state: req.query.state,
      cookieNonce,
      errorParam: req.query.error,
    });
    res.redirect(302, redirectUrl);
  } catch (err) {
    next(err);
  }
}

export async function gmailStatus(req, res, next) {
  try {
    const status = await getGmailStatus(req.user.id, req.params.id || null);
    res.status(200).json({ gmail: status });
  } catch (err) {
    next(err);
  }
}

export async function gmailDisconnect(req, res, next) {
  try {
    const result = await disconnectGmail(req.user.id);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function gmailListThreads(req, res, next) {
  try {
    const threads = await listRecentGmailThreads(req.user.id, req.params.id);
    res.status(200).json({ threads });
  } catch (err) {
    next(err);
  }
}

export async function gmailSelectThread(req, res, next) {
  try {
    const project = await selectGmailThread(
      req.user.id,
      req.params.id,
      req.body.threadId
    );
    res.status(200).json({ project });
  } catch (err) {
    next(err);
  }
}

export async function gmailUnlinkThread(req, res, next) {
  try {
    const project = await unlinkGmailThread(req.user.id, req.params.id);
    res.status(200).json({ project });
  } catch (err) {
    next(err);
  }
}

export async function gmailSync(req, res, next) {
  try {
    const result = await syncGmailThreadReplies(req.user.id, req.params.id);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function gmailSend(req, res, next) {
  try {
    const result = await sendViaGmail(req.user.id, req.params.id, req.body);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}
